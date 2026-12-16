from unittest.mock import patch

import httpx
from django.test import SimpleTestCase
from google.genai import errors, types

from weddings.guest_workbook import ImportIssue
from .gemini_import import generate_json_response


def api_error(code, status, reason=None, retry=None):
    details = [{"reason": reason}] if reason else []
    response = httpx.Response(code, headers={"Retry-After": retry}) if retry else None
    return errors.APIError(code, {"error": {"status": status, "details": details,
                                            "message": "private workbook or credential"}}, response)


class GeminiReliabilityTests(SimpleTestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", {
            "GEMINI_API_KEY": "synthetic-secret", "GEMINI_VENUE_IMPORT_MODEL": "gemini-test-model",
        }))
        client = self.enterContext(patch("venues.gemini_import.genai.Client"))
        self.generate = client.return_value.__enter__.return_value.models.generate_content
        self.sleep = self.enterContext(patch("venues.gemini_import.sleep"))
        self.jitter = self.enterContext(patch("venues.gemini_import.uniform", return_value=0.5))
        self.config = types.GenerateContentConfig(response_mime_type="application/json")

    def request(self):
        return generate_json_response("synthetic workbook", self.config)

    def test_retries_transient_failures_with_exponential_jitter_then_succeeds(self):
        self.generate.side_effect = [api_error(503, "UNAVAILABLE"), httpx.ReadTimeout("private"), "success"]
        with self.assertLogs("venues.gemini_import", "WARNING") as logs:
            self.assertEqual(self.request(), "success")
        self.assertEqual([call.args[0] for call in self.sleep.call_args_list], [0.5, 1.0])
        self.assertEqual(self.jitter.call_count, 2)
        self.assertEqual(self.generate.call_args.kwargs["model"], "gemini-test-model")
        self.assertEqual(self.generate.call_args.kwargs["config"].http_options.retry_options.attempts, 1)
        self.assertNotIn("private", " ".join(logs.output))

    def test_stops_after_three_attempts(self):
        self.generate.side_effect = httpx.ReadTimeout("private")
        with self.assertRaises(ImportIssue) as result:
            self.request()
        self.assertEqual((result.exception.code, result.exception.status), ("ai_timeout", 504))
        self.assertEqual(self.generate.call_count, 3)
        self.assertEqual(self.sleep.call_count, 2)

    def test_permanent_failures_are_classified_without_retries(self):
        cases = [
            (api_error(400, "INVALID_ARGUMENT", "API_KEY_INVALID"), "ai_auth"),
            (api_error(403, "PERMISSION_DENIED"), "ai_auth"),
            (api_error(404, "NOT_FOUND"), "ai_model"),
            (api_error(429, "RESOURCE_EXHAUSTED"), "ai_quota"),
            (api_error(400, "INVALID_ARGUMENT"), "ai_provider"),
        ]
        for failure, expected in cases:
            with self.subTest(code=expected):
                self.generate.reset_mock()
                self.generate.side_effect = failure
                with self.assertRaises(ImportIssue) as result:
                    self.request()
                self.assertEqual(result.exception.code, expected)
                self.generate.assert_called_once()
        self.sleep.assert_not_called()

    def test_honors_short_retry_after_and_declines_delay_outside_budget(self):
        self.generate.side_effect = [api_error(429, "RESOURCE_EXHAUSTED", retry="2"), "success"]
        self.assertEqual(self.request(), "success")
        self.sleep.assert_called_once_with(2)
        self.sleep.reset_mock()
        self.generate.side_effect = api_error(429, "RESOURCE_EXHAUSTED", retry="60")
        with self.assertRaises(ImportIssue) as result:
            self.request()
        self.assertEqual(result.exception.code, "ai_quota")
        self.sleep.assert_not_called()

    def test_missing_key_is_reported_before_provider_calls(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}):
            with self.assertRaises(ImportIssue) as result:
                self.request()
        self.assertEqual(result.exception.code, "ai_config")
        self.generate.assert_not_called()
