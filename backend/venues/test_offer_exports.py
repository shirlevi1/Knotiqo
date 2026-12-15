from io import BytesIO

from django.test import TestCase
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from weddings.models import BudgetExpense, ScheduledBudgetPayment

from . import test_comparison
from .models import Venue, VenueQuote


class VenueOfferExportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        test_comparison.VenueComparisonTests.setUpTestData.__func__(cls)
        cls.empty_venue = Venue.objects.create(wedding=cls.wedding, name="Empty")
        cls.offer = VenueQuote.objects.create(
            venue=cls.venue, title="=1+1", event_date="2027-11-02",
            minimum_guests=170, guest_count=165, additional_costs=0, is_archived=True,
            pricing={"vat_mode": "included", "vat_rate": "18.00", "variants": [
                {"label": "Range", "date_from": "2027-11-01", "date_to": "2027-11-15", "adult_price": "280.00",
                 "child_price": "100.00", "certainty": "estimated"},
                {"label": "Tuesday", "weekdays": [1], "adult_price": "300.00"},
            ]},
            service_items=[
                {"category": "Menu", "name": "@Menu", "quantity": "6.00", "status": "included"},
                {"category": "AV", "name": "Lighting", "status": "extra_cost", "unit": "fixed"},
                {"category": "Bar", "name": "Upgrade", "status": "optional", "price": "15.00", "unit": "per_guest"},
            ],
            installments=[{"label": "Booking", "kind": "deposit", "amount": "4000.00", "due_date": "2027-07-01"}],
            terms={"clauses": [{"title": "+Cancel", "charge_percent": "25.00"}],
                   "guarantee": {"basis": "event_total", "conditions": "-Check"},
                   "open_questions": [{"question": "\x01=Follow up?", "status": "open", "notes": "@note"}]},
        )

    def setUp(self):
        self.client = APIClient(enforce_csrf_checks=True)
        self.client.force_login(self.owner)
        self.client.get("/api/auth/csrf/")
        self.csrf = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}
        self.base = f"/api/weddings/{self.wedding.pk}/venues/"
        self.venue_quotes = f"{self.base}{self.venue.pk}/quotes/"

    def workbook(self, response, kind="Offers"):
        self.assertEqual(response.status_code, 200, getattr(response, "data", None))
        self.assertIn(f"Knotiqo_Venue_{kind}_{timezone.localdate()}.xlsx", response["Content-Disposition"])
        self.assertIn("no-store", response["Cache-Control"])
        workbook = load_workbook(BytesIO(response.content))
        self.addCleanup(workbook.close)
        for sheet in workbook:
            self.assertTrue(sheet.sheet_view.rightToLeft)
            self.assertEqual(sheet.freeze_panes, "A2")
            self.assertIsNotNone(sheet.auto_filter.ref)
            self.assertTrue(sheet["A1"].font.bold)
            self.assertTrue(all(cell.data_type != "f" for row in sheet for cell in row))
        return workbook

    def test_scopes_and_typed_cells_include_archived_offer(self):
        full = self.workbook(self.client.get(self.base + "offers/export/"))
        self.assertEqual(full.sheetnames, ["סיכום הצעות", "פירוט עלויות", "מה כלול בהצעה", "תנאי חוזה", "שאלות פתוחות"])
        ids = {row[1].value for row in list(full["סיכום הצעות"].rows)[1:]}
        self.assertEqual(ids, {self.offer.pk, self.above_minimum.pk, self.below_minimum.pk, self.equal_minimum.pk})
        venue = self.workbook(self.client.get(self.venue_quotes + "export/"))
        self.assertEqual(venue["סיכום הצעות"].max_row, 4)
        single = self.workbook(self.client.get(f"{self.venue_quotes}{self.offer.pk}/export/"))
        row = single["סיכום הצעות"][2]
        self.assertEqual(row[2].value, "=1+1")
        self.assertEqual(row[2].data_type, "s")
        self.assertEqual(row[8].value, 280)
        self.assertEqual(row[8].data_type, "n")
        self.assertEqual(row[9].value, 100)
        self.assertEqual(row[11].value, 165)
        self.assertIsNone(row[12].value)
        self.assertEqual(row[13].value, 47600)
        self.assertIn("חישוב חלקי", row[14].value)
        self.assertIn("כולל מחירים משוערים", row[14].value)
        self.assertEqual(row[15].value, 4000)
        self.assertEqual(row[16].value, 0)
        self.assertEqual(row[16].data_type, "n")
        self.assertEqual(row[18].value, "כן")
        self.assertTrue(row[19].is_date)
        self.assertEqual(single["מה כלול בהצעה"]["I2"].value, 6)
        self.assertEqual(single["תנאי חוזה"]["E4"].value, "+Cancel")
        self.assertEqual(single["תנאי חוזה"]["G4"].number_format, "0.00%")
        self.assertEqual(single["תנאי חוזה"]["G4"].value, 0.25)
        self.assertEqual(single["שאלות פתוחות"]["E2"].value, "�=Follow up?")

    def test_custom_fields_export_as_text(self):
        self.offer.terms["custom_fields"] = [
            {"label": "Pickup time", "value": "=1+2"},
            {"label": "Parking count"},
        ]
        self.offer.save(update_fields=["terms"])
        book = self.workbook(self.client.get(f"{self.venue_quotes}{self.offer.pk}/export/"))
        rows = {row[4].value: row[10] for row in book["תנאי חוזה"] if row[3].value == "שדה מותאם"}
        self.assertEqual(rows["Pickup time"].value, "=1+2")
        self.assertEqual(rows["Pickup time"].data_type, "s")
        self.assertIsNone(rows["Parking count"].value)

    def test_comparison_exports_exact_same_venue_scenario_and_preserves_records(self):
        snapshot = list(VenueQuote.objects.order_by("pk").values())
        url = self.base + "compare/export/"
        payload = {"expected_guests": 170, "quote_ids": [self.offer.pk, self.equal_minimum.pk],
                   "variants": {str(self.offer.pk): 1}, "upgrades": {str(self.offer.pk): [2]}}
        self.assertEqual(self.client.post(url, payload, format="json").status_code, 403)
        response = self.client.post(url, payload, format="json", **self.csrf)
        book = self.workbook(response, "Comparison")
        rows = {label: (a, b) for label, a, b in list(book["השוואת הצעות"].values)[1:]}
        self.assertEqual(rows["מזהה הצעה"], (self.offer.pk, self.equal_minimum.pk))
        self.assertEqual(rows["תעריף מבוגר"][0], 300)
        self.assertEqual(rows["חישוב חלקי"][0], 53550)
        self.assertEqual(rows["תוספות שנבחרו"][0], "Upgrade")
        self.assertEqual(rows["אולם"][0], rows["אולם"][1])
        self.assertTrue(any("הבדל בהכללה" in label for label in rows))
        self.assertEqual(snapshot, list(VenueQuote.objects.order_by("pk").values()))
        self.assertFalse(BudgetExpense.objects.exists())
        self.assertFalse(ScheduledBudgetPayment.objects.exists())
        response = self.client.post(url, {**payload, "revisions": {str(self.offer.pk): "2020-01-01T00:00:00Z"}},
                                    format="json", **self.csrf)
        self.assertEqual(response.status_code, 400)

    def test_empty_inaccessible_and_invalid_exports(self):
        wedding_export = self.base + "offers/export/"
        empty = self.client.get(f"{self.base}{self.empty_venue.pk}/quotes/export/")
        self.assertEqual(empty.json(), {"error": {"code": "empty_export"}})
        self.assertEqual(empty.status_code, 422)
        failure = self.client.get(f"{self.venue_quotes}{self.above_minimum.pk}/export/")
        self.assertEqual(failure.status_code, 404)
        self.assertEqual(self.client.get(f"{self.base}{self.foreign_quote.venue_id}/quotes/export/").status_code, 404)
        for ids, status in (([self.offer.pk, self.offer.pk], 400), ([self.offer.pk, self.foreign_quote.pk], 404)):
            self.assertEqual(self.client.post(self.base + "compare/export/", {"expected_guests": 170, "quote_ids": ids},
                                             format="json", **self.csrf).status_code, status)
        self.client.force_login(self.partner)
        self.assertEqual(self.client.get(wedding_export).status_code, 200)
        self.client.force_login(self.outsider)
        self.assertEqual(self.client.get(wedding_export).status_code, 404)
        self.client.logout()
        self.assertEqual(self.client.get(wedding_export).status_code, 403)

    def test_date_range_validation(self):
        make = lambda rates: {"title": "Range offer", "pricing": {"vat_mode": "included", "variants": rates}}
        invalid = make([{"label": "Invalid", "date_from": "2027-12-01", "date_to": "2027-11-01"}])
        self.assertEqual(self.client.post(self.venue_quotes, invalid, format="json", **self.csrf).status_code, 400)
        valid = make([{"label": "Valid", "date_from": "2027-11-01", "date_to": "2027-11-30", "adult_price": "300"}])
        result = self.client.post(self.venue_quotes, valid, format="json", **self.csrf)
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(result.json()["pricing"]["variants"][0]["date_to"], "2027-11-30")
