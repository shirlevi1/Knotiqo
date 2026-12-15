from io import BytesIO
import json
from zipfile import ZipFile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from weddings.models import BudgetExpense
from . import test_comparison
from .import_template import EXTRAS, OFFERS, QUESTIONS, RATES, SCHEMA, SERVICES, TERMS, VENUES
from .models import Venue, VenueQuote


class VenueOfferImportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        test_comparison.VenueComparisonTests.setUpTestData.__func__(cls)

    def setUp(self):
        self.client = APIClient(enforce_csrf_checks=True)
        self.client.force_login(self.owner)
        self.client.get("/api/auth/csrf/")
        self.csrf = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}
        self.url = f"/api/weddings/{self.wedding.pk}/venues/offers/"

    def post(self, step, content, *, name="offers.xlsx", url=None, **options):
        return self.client.post((url or self.url) + f"import/{step}/", {
            "workbook": SimpleUploadedFile(name, content),
            **{key: value if isinstance(value, str) else json.dumps(value) for key, value in options.items()},
        }, format="multipart", **self.csrf)

    def template(self):
        response = self.client.get(self.url + "template/")
        self.assertEqual(response.status_code, 200)
        return load_workbook(BytesIO(response.content))

    def encode(self, book):
        output = BytesIO()
        book.save(output)
        book.close()
        return output.getvalue()

    def fill(self, book, sheet, row, **values):
        columns = {key: index for index, (key, *_) in enumerate(SCHEMA[sheet], 1)}
        for key, value in values.items():
            book[sheet].cell(row, columns[key], value)

    def canonical(self):
        book = self.template()
        self.fill(book, VENUES, 2, venue_key="venue-a", name="אולם בדיקה", location="Haifa")
        self.fill(book, OFFERS, 2, venue_key="venue-a", offer_key="one", title="Evening",
                  event_date="2027-05-18", minimum_guests=100, status="טיוטה", vat_mode="כלול", additional_costs=0)
        self.fill(book, OFFERS, 3, venue_key="venue-a", offer_key="two", title="Afternoon",
                  event_date="2027-05-18", minimum_guests=100, price_per_guest=400, vat_mode="included", additional_costs=0)
        self.fill(book, RATES, 2, offer_key="one", label="עד 149", weekdays="Tuesday", adult_price=345, max_guests=149)
        self.fill(book, RATES, 3, offer_key="one", label="150+", weekdays="שלישי", adult_price=310, min_guests=150)
        self.fill(book, EXTRAS, 2, offer_key="one", category="השכרה", name="תאורה", status="חיוב חובה",
                  price=500, unit="סכום קבוע", min_guests=150)
        self.fill(book, SERVICES, 2, offer_key="one", category="בר", name="בר בסיסי", status="כלול", quantity=2)
        self.fill(book, TERMS, 2, offer_key="one", kind="סעיף", title="תנאי ביטול", amount=2000, charge_percent=.25)
        self.fill(book, TERMS, 3, offer_key="one", kind="שדה מותאם", title="שעת סיום", conditions="01:30")
        self.fill(book, TERMS, 4, offer_key="one", kind="מקדמה", title="שריון", amount=450)
        self.fill(book, QUESTIONS, 2, offer_key="one", question="מתי הסיור?", status="פתוחה")
        return book

    def preview(self, content, **options):
        response = self.post("preview", content, **options)
        self.assertEqual(response.status_code, 200, response.data)
        return response.json()

    def confirm(self, content, preview, **options):
        return self.post("confirm", content, token=preview["token"], **options)

    def test_blank_template_layout_and_official_signature(self):
        book = self.template()
        self.addCleanup(book.close)
        self.assertEqual(set(book.sheetnames), {*SCHEMA, "הנחיות"})
        self.assertEqual(book["הנחיות"]["B2"].value, "1")
        for name, columns in SCHEMA.items():
            sheet = book[name]
            self.assertTrue(sheet.sheet_view.rightToLeft)
            self.assertEqual(sheet.freeze_panes, "A2")
            self.assertTrue(sheet.auto_filter.ref.endswith("501"))
            self.assertTrue(all(cell.value is None for row in sheet.iter_rows(min_row=2) for cell in row))
            self.assertEqual([item.value for item in sheet[1]], [field[1] for field in columns])
        self.assertTrue(book[OFFERS].data_validations.dataValidation)
        self.assertIn("%", book[OFFERS]["M2"].number_format)
        book["הנחיות"]["B2"] = "99"
        self.assertEqual(self.post("inspect", self.encode(book)).json()["error"]["code"], "template_version")

    def test_round_trip_preview_replay_comparison_and_export(self):
        content = self.encode(self.canonical())
        initial_venues = Venue.objects.count()
        initial_offers = VenueQuote.objects.count()
        self.assertTrue(self.post("inspect", content).json()["official"])
        preview = self.preview(content)
        self.assertEqual(preview["issues"], [])
        self.assertEqual(len(preview["venues"][0]["offers"]), 2)
        self.assertEqual(Venue.objects.count(), initial_venues)
        self.assertEqual(VenueQuote.objects.count(), initial_offers)
        response = self.confirm(content, preview)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.json(), {"venues_created": 1, "offers_created": 2, "offers_updated": 0})
        self.assertEqual(self.confirm(content, preview).status_code, 409)
        repeat = self.preview(content)
        self.assertTrue(all(offer["exact"] for offer in repeat["venues"][0]["offers"]))
        self.assertEqual(self.confirm(content, repeat).json()["offers_created"], 0)
        first, second = VenueQuote.objects.filter(venue__name="אולם בדיקה").order_by("pk")
        self.assertEqual(first.event_date, second.event_date)
        self.assertEqual(first.terms["clauses"][0]["charge_percent"], "25.00")
        self.assertEqual(first.terms["custom_fields"][0]["value"], "01:30")
        self.assertEqual(first.installments[0]["kind"], "deposit")
        self.assertEqual(first.service_items[1]["name"], "בר בסיסי")
        self.assertFalse(BudgetExpense.objects.exists())
        base = self.url.removesuffix("offers/")
        for expected, total in [(120, "41400.00"), (150, "47000.00")]:
            result = self.client.post(base + "compare/", {"expected_guests": expected, "quote_ids": [first.pk, second.pk]},
                                      format="json", **self.csrf)
            self.assertEqual(result.status_code, 200, result.data)
            row = next(row for row in result.json()["comparisons"] if row["quote_id"] == first.pk)
            self.assertEqual(row["total_cost"], total)
        response = self.client.get(f"{base}{first.venue_id}/quotes/{first.pk}/export/")
        self.assertEqual(response.status_code, 200)
        book = load_workbook(BytesIO(response.content))
        self.addCleanup(book.close)
        self.assertTrue(any(cell.value == 2000 for row in book[TERMS] for cell in row))

    def test_invalid_rows_with_source_and_no_partial_commit(self):
        book = self.canonical()
        self.fill(book, RATES, 3, adult_price="=20+30")
        self.fill(book, SERVICES, 2, name="")
        content = self.encode(book)
        preview = self.preview(content)
        self.assertTrue(any((item["sheet"], item["row"], item["code"]) == (RATES, 3, "literal_value_required")
                            for item in preview["issues"]))
        self.assertTrue(any((item["sheet"], item["row"]) == (SERVICES, 2) for item in preview["issues"]))
        self.assertEqual(self.confirm(content, preview).status_code, 422)
        self.assertFalse(Venue.objects.filter(name="אולם בדיקה").exists())
        first = preview["venues"][0]["offers"][0]
        result = self.confirm(content, preview, decisions={"offers": {first["key"]: "skip"}})
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.json()["offers_created"], 1)
        self.assertTrue(VenueQuote.objects.filter(title="Afternoon").exists())

    def test_excludes_detail_rows_without_dropping_the_proposal(self):
        book = self.canonical()
        self.fill(book, EXTRAS, 2, price="=2+2")
        content = self.encode(book)
        preview = self.preview(content)
        extra = next(problem for problem in preview["issues"] if problem["sheet"] == EXTRAS)
        self.assertTrue(extra["detail_key"])
        result = self.confirm(content, preview, decisions={"details": [extra["detail_key"]]})
        self.assertEqual(result.status_code, 200, result.data)
        offer = VenueQuote.objects.get(title="Evening")
        self.assertEqual([item["name"] for item in offer.service_items], ["בר בסיסי"])
        self.assertEqual(len(offer.pricing["variants"]), 2)

    def test_mapped_hebrew_english_and_wide(self):
        book = Workbook()
        sheet = book.active
        sheet.title = "Rates"
        sheet.append(["שם האולם", "offer id", "weekday", "מחיר מנה", "uncategorized", "guest minimum"])
        sheet.append(["Venue flexible", "proposal-a", "Thursday", 380, "late setting", 120])
        sheet.append(["Venue flexible", "proposal-a", "רביעי", 340, None, 120])
        matrix = book.create_sheet("Matrix")
        matrix.append(["metric", "Venue A", "Venue B"])
        matrix.append(["מחיר מנה", 345, 390])
        matrix.append(["guest minimum", 100, 110])
        guests = book.create_sheet("Guests")
        guests.append(["Name", "Phone"])
        guests.append(["Unrelated Guest Only", "555555"])
        content = self.encode(book)
        report = self.post("inspect", content).json()
        self.assertFalse(report["official"])
        self.assertTrue(report["worksheets"][1]["wide"])
        mapping = report["worksheets"][0]["suggested"]
        config = {"sheet": "Rates", "layout": "rates", "mapping": mapping, "unmapped": "custom"}
        preview = self.preview(content, config=config)
        self.assertEqual(preview["issues"], [])
        self.assertEqual(preview["skipped_sheets"], ["Matrix", "Guests"])
        self.assertNotIn("555555", json.dumps(preview))
        self.assertEqual(self.confirm(content, preview, config=config).status_code, 200)
        offer = VenueQuote.objects.get(venue__name="Venue flexible")
        self.assertEqual(len(offer.pricing["variants"]), 2)
        self.assertEqual(offer.terms["custom_fields"][0]["value"], "late setting")
        config = {"sheet": "Matrix", "layout": "wide", "mapping": {}, "unmapped": "ignore"}
        preview = self.preview(content, config=config)
        self.assertEqual(len(preview["venues"]), 2)
        self.assertEqual(self.confirm(content, preview, config=config).status_code, 200)
        self.assertFalse(Venue.objects.filter(name="Unrelated Guest Only").exists())

    def test_confirm_rolls_back_invalid_decisions_and_explicit_update(self):
        content = self.encode(self.canonical())
        preview = self.preview(content)
        second = preview["venues"][0]["offers"][1]["key"]
        failed = self.confirm(content, preview, decisions={"offers": {second: "update"}})
        self.assertEqual(failed.status_code, 422)
        self.assertFalse(Venue.objects.filter(name="אולם בדיקה").exists())
        self.assertEqual(self.confirm(content, preview).status_code, 200)
        book = self.canonical()
        self.fill(book, RATES, 2, adult_price=355)
        changed = self.encode(book)
        preview = self.preview(changed)
        offer = preview["venues"][0]["offers"][0]
        self.assertEqual(offer["default"], "skip")
        self.assertIn("update", offer["choices"])
        self.assertEqual(self.confirm(changed, preview, decisions={"offers": {offer["key"]: "update"}}).status_code, 200)
        self.assertEqual(VenueQuote.objects.filter(venue__name="אולם בדיקה").count(), 2)
        self.assertEqual(VenueQuote.objects.get(title="Evening").pricing["variants"][0]["adult_price"], "355.00")

    def test_ambiguous_venue_requires_explicit_in_wedding_selection(self):
        a = Venue.objects.create(wedding=self.wedding, name="אולם בדיקה", location="North")
        b = Venue.objects.create(wedding=self.wedding, name="אולם בדיקה", location="South")
        content = self.encode(self.canonical())
        preview = self.preview(content)
        group = preview["venues"][0]
        self.assertEqual(group["default"], "skip")
        self.assertEqual(self.confirm(content, preview).json()["offers_created"], 0)
        foreign = {"venue_matches": {group["key"]: self.foreign_quote.venue_id}}
        self.assertEqual(self.post("preview", content, config=foreign).status_code, 409)
        config = {"venue_matches": {group["key"]: a.pk}}
        preview = self.preview(content, config=config)
        self.assertEqual(preview["venues"][0]["matched_id"], a.pk)
        self.assertEqual(self.confirm(content, preview, config=config).json()["offers_created"], 2)
        self.assertEqual(VenueQuote.objects.filter(venue=a).count(), 2)
        self.assertFalse(VenueQuote.objects.filter(venue=b).exists())

    def test_ambiguous_matrix_and_wedding_isolation_and_package_guards(self):
        book = Workbook()
        sheet = book.active
        sheet.append(["metric", "Venue A", "Venue B"])
        sheet.append(["adult rate", 300, 400])
        sheet.append(["adult rate", 600, 700])
        content = self.encode(book)
        config = {"sheet": "Sheet", "layout": "wide", "mapping": {}, "unmapped": "ignore"}
        self.assertEqual(self.post("preview", content, config=config).json()["error"]["code"], "ambiguous_matrix")
        self.assertEqual(self.post("inspect", b"not a zip").json()["error"]["code"], "invalid_workbook")
        self.assertEqual(self.post("inspect", b"x" * (2 * 1024 * 1024 + 1)).status_code, 413)
        with_link = BytesIO(content)
        with ZipFile(with_link, "a") as archive:
            archive.writestr("xl/externalLinks/externalLink1.xml", "<link/>")
        self.assertEqual(self.post("inspect", with_link.getvalue()).json()["error"]["code"], "unsupported_workbook")
        content = self.encode(self.canonical())
        preview = self.preview(content)
        foreign_url = f"/api/weddings/{self.foreign_quote.venue.wedding_id}/venues/offers/"
        self.assertEqual(self.post("confirm", content, url=foreign_url, token=preview["token"]).status_code, 404)
        self.assertEqual(self.client.get(foreign_url + "template/").status_code, 404)
        self.assertFalse(Venue.objects.filter(name="אולם בדיקה").exists())
