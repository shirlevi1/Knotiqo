from io import BytesIO
import json
from unittest.mock import patch

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from openpyxl import Workbook
from rest_framework.test import APIClient

from .ai_import import ground, provider_context, workbook_context
from .import_template import OFFERS, RATES, VENUES, venue_template
from .models import VenueQuote
from . import test_comparison


def upload(book):
    data = BytesIO()
    book.save(data)
    book.close()
    return SimpleUploadedFile("synthetic.xlsx", data.getvalue())


def field(key, value, cell, certainty="direct", sheet="Rates"):
    return dict(key=key, value=value, cell=cell, sheet=sheet, certainty=certainty, explanation="")


def row(table, fields, offer="o1"):
    return dict(table=table, venue_key="v1", offer_key=offer, fields=fields)


class AIVenueImportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        test_comparison.VenueComparisonTests.setUpTestData.__func__(cls)

    def setUp(self):
        cache.clear()
        self.client = APIClient(enforce_csrf_checks=True)
        self.client.force_login(self.owner)
        self.client.get("/api/auth/csrf/")
        self.csrf = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}
        self.url = f"/api/weddings/{self.wedding.pk}/venues/offers/import/ai/"

    def workbook(self):
        book = Workbook()
        sheet = book.active
        sheet.title = "Rates"
        sheet.append(["Season", "Synthetic Hall"])
        sheet.merge_cells("B1:C1")
        sheet.append(["Summer", "Monday", 320])
        sheet.append(["Winter", "Tuesday", 280])
        sheet.append(["Total", None, 32000])
        sheet.append(["Derived", None, "=C2*100"])
        sheet.append(["Ambiguous fees", "maybe included"])
        guest = book.create_sheet("Guest List")
        guest.append(["Guest name", "Phone"])
        guest.append(["Private Example", "0501234567"])
        return book

    def analyze(self, consent=True, sheets=None):
        return self.client.post(self.url + "analyze/", {
            "workbook": upload(self.workbook()),
            "selection": json.dumps({"consent": consent, "sheets": sheets or ["Rates"]}),
        }, format="multipart", **self.csrf)

    def test_package_context_templates_tables_merges_formulas_and_private_sheets(self):
        book = venue_template()
        self.assertIn(VENUES, workbook_context(upload(book), [VENUES]))
        for data in [
            [["Venue", "Offer", "Price"], ["Synthetic Hall", "Evening", 320]],
            [["Venue", "Offer ID", "Weekday", "Price"], ["Synthetic Hall", "o1", "Monday", 320]],
            [["Metric", "Hall One", "Hall Two"], ["Adult price", 320, 280]],
        ]:
            book = Workbook()
            for values in data:
                book.active.append(values)
            result = workbook_context(upload(book), ["Sheet"])
            self.assertEqual(len(result["Sheet"]["cells"]), sum(map(len, data)))
        context = workbook_context(upload(self.workbook()), ["Rates"])
        self.assertEqual(context["Rates"]["merges"], ["B1:C1"])
        self.assertEqual(context["Rates"]["cells"]["C5"]["value"], "=C2*100")
        sent = provider_context(context)
        self.assertEqual(sent["Rates"]["cells"]["C5"], {"kind": "formula"})
        self.assertNotIn("Private Example", json.dumps(sent))

    def test_drops_invented_values_formula_totals_and_ambiguous_fields(self):
        context = workbook_context(upload(self.workbook()), ["Rates"])
        data = ground({"rows": [
            row(RATES, [field("adult_price", "32000", "C4"), field("child_price", "50", "C5"),
                        field("infant_price", "100", "A99"), field("notes", "maybe included", "B6", "uncertain")]),
            row(RATES, [field("adult_price", "320", "C2"), field("season", "Summer", "A2")]),
        ], "questions": []}, context)
        first, second = data["rows"]
        self.assertEqual([item["value"] for item in first["fields"].values()], ["", "", "", ""])
        self.assertEqual(second["fields"]["adult_price"]["value"], "320")
        self.assertEqual(second["fields"]["adult_price"]["cell"], "C2")

    def test_consent_grounding_preview_confirm_replay_and_scope(self):
        proposal = {"rows": [
            row(VENUES, [field("name", "Synthetic Hall", "B1")]),
            row(OFFERS, []),
            row(RATES, [field("adult_price", "320", "C2"), field("weekdays", "Monday", "B2")]),
            row(RATES, [field("adult_price", "280", "C3"), field("weekdays", "Tuesday", "B3")]),
        ], "questions": ["Which rate applies to a holiday?"]}
        before = VenueQuote.objects.count()
        with patch.dict("os.environ", {"GEMINI_API_KEY": "synthetic-key"}), patch("google.genai.Client") as provider:
            generate = provider.return_value.__enter__.return_value.models.generate_content
            generate.return_value.text = json.dumps(proposal)
            self.assertEqual(self.analyze(consent=False).status_code, 422)
            self.assertEqual(self.analyze(sheets=["Guest List"]).status_code, 422)
            generate.assert_not_called()
            analysis = self.analyze()
            self.assertEqual(analysis.status_code, 200, analysis.data)
            self.assertNotIn("Private Example", generate.call_args.kwargs["contents"])
            self.assertNotIn("synthetic-key", generate.call_args.kwargs["contents"])
        result = analysis.json()
        self.assertEqual(len([item for item in result["rows"] if item["table"] == VENUES]), 1)
        self.assertEqual(len([item for item in result["rows"] if item["table"] == RATES]), 2)
        review = {"rows": [{**item, "fields": {key: info["value"] for key, info in item["fields"].items()}}
                           for item in result["rows"]]}
        body = {"review": json.dumps(review)}
        preview = self.client.post(self.url + "preview/", body, format="multipart", **self.csrf)
        self.assertEqual(preview.status_code, 200, preview.data)
        self.assertEqual(preview.json()["issues"], [])
        self.assertEqual(VenueQuote.objects.count(), before)
        token = preview.json()["token"]
        foreign_url = self.url.replace(f"/{self.wedding.pk}/", f"/{self.foreign_quote.venue.wedding_id}/")
        self.assertEqual(self.client.post(foreign_url + "confirm/", {**body, "token": token},
                                         format="multipart", **self.csrf).status_code, 404)
        changed = {"review": json.dumps({"rows": review["rows"][:-1]}), "token": token}
        self.assertEqual(self.client.post(self.url + "confirm/", changed, format="multipart", **self.csrf).status_code, 409)
        confirmed = self.client.post(self.url + "confirm/", {**body, "token": token}, format="multipart", **self.csrf)
        self.assertEqual(confirmed.status_code, 200, confirmed.data)
        self.assertEqual(len(VenueQuote.objects.get(venue__name="Synthetic Hall").pricing["variants"]), 2)
        replay = self.client.post(self.url + "confirm/", {**body, "token": token}, format="multipart", **self.csrf)
        self.assertEqual(replay.status_code, 409)
