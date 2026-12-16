import logging
import os
import re
from random import uniform
from time import monotonic, sleep

import httpx
from google import genai
from google.genai import errors, types

from ai_assistant.services import MODEL
from weddings.guest_workbook import ImportIssue

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 3
TIME_BUDGET = 55
ATTEMPT_TIMEOUT = 25


def provider_failure(error):
    if isinstance(error, httpx.TimeoutException):
        return "ai_timeout", 504, True
    if isinstance(error, httpx.TransportError):
        return "ai_network", 503, True

    status = error.status
    code = error.code
    body = error.details.get("error") if isinstance(error.details, dict) else None
    details = body.get("details") if isinstance(body, dict) else None
    reasons = {item.get("reason") for item in details
               if isinstance(item, dict) and isinstance(item.get("reason"), str)} if isinstance(details, list) else set()
    if code in (401, 403) or reasons & {"API_KEY_INVALID", "API_KEY_EXPIRED", "API_KEY_SERVICE_BLOCKED"}:
        return "ai_auth", 503, False
    if code == 404 or status == "NOT_FOUND":
        return "ai_model", 503, False
    if code == 429:
        return "ai_quota", 429, retry_after(error) is not None
    if code in (408, 504):
        return "ai_timeout", 504, True
    return "ai_provider", 503, code in (500, 502, 503)


def retry_after(error):
    response = getattr(error, "response", None)
    value = response.headers.get("Retry-After", "") if response is not None else ""
    return int(value) if re.fullmatch(r"[0-9]{1,5}", value) else None


def generate_json_response(contents, config):
    key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_VENUE_IMPORT_MODEL", MODEL).strip()
    if not key or not re.fullmatch(r"(?:models/)?gemini-[a-zA-Z0-9._-]{1,100}", model):
        logger.warning("Gemini venue import configuration missing or invalid")
        raise ImportIssue("ai_config", 503)

    deadline = monotonic() + TIME_BUDGET
    with genai.Client(api_key=key, vertexai=False, http_options=types.HttpOptions(
        retry_options=types.HttpRetryOptions(attempts=1),
    )) as client:
        for attempt in range(1, MAX_ATTEMPTS + 1):
            remaining = deadline - monotonic()
            try:
                request_config = config.model_copy(update={"http_options": types.HttpOptions(
                    timeout=max(1, int(min(ATTEMPT_TIMEOUT, remaining) * 1000)),
                    retry_options=types.HttpRetryOptions(attempts=1),
                )})
                return client.models.generate_content(model=model, contents=contents, config=request_config)
            except (errors.APIError, httpx.TransportError) as error:
                issue, status, transient = provider_failure(error)
                pause = max(retry_after(error) or 0, uniform(0.25, 0.75) * 2 ** (attempt - 1))
                retry = transient and attempt < MAX_ATTEMPTS and monotonic() + pause + 1 < deadline
                # The provider message, request, response body and exception can contain private data.
                rpc_status = getattr(error, "status", None)
                if not isinstance(rpc_status, str) or not re.fullmatch(r"[A-Z_]{1,32}", rpc_status):
                    rpc_status = None
                logger.warning("Gemini venue import %s HTTP=%s RPC=%s attempt=%d retry=%s",
                               issue, getattr(error, "code", None), rpc_status, attempt, retry)
                if not retry:
                    raise ImportIssue(issue, status) from None
                sleep(pause)
