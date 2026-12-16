import json

from django.core import signing
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response

from weddings.guest_exports import file_response
from weddings.guest_import_views import guard_body
from weddings.guest_workbook import MAX_UPLOAD, ImportIssue

from .ai_import import SENSITIVE, interpret, reviewed_sheets, workbook_context
from .import_template import SCHEMA, venue_template
from .import_workbook import inspect, read_source
from .offer_import import commit_import, digest, prepare_import
from .views import VenueView

SALT = "venues.excel-import.v1"
MAX_BODY = MAX_UPLOAD + 200 * 1024


class VenueImportTemplate(VenueView):
    def get(self, request, wedding_id):
        return file_response(venue_template(), "Knotiqo_Venue_Offer_Template_v1.xlsx")


class VenueImportView(VenueView):
    parser_classes = [MultiPartParser]
    http_method_names = ["post", "options"]

    def handle_exception(self, exc):
        if isinstance(exc, ImportIssue):
            return Response({"error": {"code": exc.code}}, status=exc.status, exception=True)
        return super().handle_exception(exc)

    def upload(self, request, allowed):
        files = request.FILES.getlist("workbook")
        if set(request.data) - allowed - {"workbook"} or len(files) != 1 or any(
            len(request.data.getlist(key)) != 1 for key in request.data
        ):
            raise ImportIssue("invalid_upload")
        return files[0]

    def workbook(self, request, allowed):
        return read_source(self.upload(request, allowed))

    def object(self, request, name):
        text = request.data.get(name, "{}")
        try:
            value = json.loads(text)
        except (ValueError, TypeError, RecursionError) as error:
            raise ImportIssue("invalid_options") from error
        if not isinstance(value, dict):
            raise ImportIssue("invalid_options")
        return value

    def config(self, request, official):
        config = self.object(request, "config")
        matches = config.get("venue_matches", {})
        if not isinstance(matches, dict) or len(matches) > 500 or any(
            type(value) is not int or not 0 < value <= 2**63 - 1 for value in matches.values()
        ):
            raise ImportIssue("invalid_options")
        if official:
            return {"venue_matches": matches}
        if (set(config) - {"sheet", "layout", "mapping", "unmapped", "venue_matches"}
                or not isinstance(config.get("sheet"), str)
                or config.get("layout") not in ("offers", "rates", "wide")
                or config.get("unmapped") not in ("ignore", "custom", "notes")
                or not isinstance(config.get("mapping"), dict)
                or len(config["mapping"]) > 32):
            raise ImportIssue("invalid_options")
        return config


class VenueAIAnalyze(VenueImportView):
    def post(self, request, wedding_id):
        upload = self.upload(request, {"selection"})
        selection = self.object(request, "selection")
        sheets = selection.get("sheets")
        if (selection.get("consent") is not True or not isinstance(sheets, list) or not 0 < len(sheets) <= 4
                or any(not isinstance(name, str) or not name or SENSITIVE.search(name) for name in sheets)
                or len(set(sheets)) != len(sheets)):
            raise ImportIssue("ai_sheet", 422)
        if not upload.name.lower().endswith(".xlsx") or not 0 < upload.size <= MAX_UPLOAD:
            raise ImportIssue("unsupported_file", 422)
        result = interpret(workbook_context(upload, sheets), request.user.pk, wedding_id)
        return Response({**result, "schema": {
            table: {key: label for key, label, *_ in columns if key not in {"venue_key", "offer_key"}}
            for table, columns in SCHEMA.items()
        }})


class VenueImportInspect(VenueImportView):
    def post(self, request, wedding_id):
        sheets, official = self.workbook(request, set())
        return Response(inspect(sheets, official))


class VenueImportPreview(VenueImportView):
    def post(self, request, wedding_id):
        sheets, official = self.workbook(request, {"config", "review"})
        config = self.config(request, official)
        preview, _ = prepare_import(wedding_id, sheets, official, config)
        token = signing.dumps({
            "user": request.user.pk, "wedding": wedding_id, "config": digest(config),
            "source": digest(sheets), "preview": digest(preview),
        }, salt=SALT)
        return Response({**preview, "token": token})


class VenueImportConfirm(VenueImportView):
    def post(self, request, wedding_id):
        sheets, official = self.workbook(request, {"config", "token", "decisions", "review"})
        config = self.config(request, official)
        decisions = self.object(request, "decisions")
        if set(decisions) - {"venues", "offers", "details"} or any(
            not isinstance(group, dict) or any(not isinstance(action, str) for action in group.values())
            for key, group in decisions.items() if key != "details"
        ):
            raise ImportIssue("invalid_decisions")
        excluded = decisions.get("details", [])
        if not isinstance(excluded, list) or any(not isinstance(key, str) for key in excluded):
            raise ImportIssue("invalid_decisions")
        try:
            token = signing.loads(request.data.get("token", ""), salt=SALT, max_age=30 * 60)
        except (signing.BadSignature, TypeError, ValueError) as error:
            raise ImportIssue("stale_preview", 409) from error
        if (token["user"] != request.user.pk or token["wedding"] != wedding_id
                or token["config"] != digest(config) or token["source"] != digest(sheets)):
            raise ImportIssue("stale_preview", 409)
        return Response(commit_import(request.user, wedding_id, sheets, official, config, decisions, token["preview"]))


class VenueAIReview:
    def workbook(self, request, allowed):
        if set(request.data) - allowed or any(len(request.data.getlist(key)) != 1 for key in request.data):
            raise ImportIssue("invalid_options")
        return reviewed_sheets(self.object(request, "review")), True


class VenueAIPreview(VenueAIReview, VenueImportPreview):
    pass


class VenueAIConfirm(VenueAIReview, VenueImportConfirm):
    pass


venue_ai_analyze = guard_body(VenueAIAnalyze.as_view(), MAX_BODY)
venue_ai_preview = guard_body(VenueAIPreview.as_view(), MAX_BODY)
venue_ai_confirm = guard_body(VenueAIConfirm.as_view(), MAX_BODY)
venue_import_inspect = guard_body(VenueImportInspect.as_view(), MAX_BODY)
venue_import_preview = guard_body(VenueImportPreview.as_view(), MAX_BODY)
venue_import_confirm = guard_body(VenueImportConfirm.as_view(), MAX_BODY)
