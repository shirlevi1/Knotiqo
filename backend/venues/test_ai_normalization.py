from io import BytesIO
from unittest.mock import patch
from types import SimpleNamespace
import json

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase
from openpyxl import Workbook

from .ai_import import interpret, reviewed_sheets, workbook_context
from .import_template import EXTRAS, OFFERS, RATES, VENUES
from .import_workbook import parse_weekdays
from .offer_import import collect_template


def finding(key, value, cell):
    return {"key": key, "value": value, "cell": cell, "sheet": "מחירים",
            "certainty": "direct", "explanation": ""}


def extracted(table, venue, offer, *fields):
    return {"table": table, "venue_key": venue, "offer_key": offer, "fields": list(fields)}


class VenueNormalizationTests(SimpleTestCase):
    def test_hebrew_day_names_abbreviations_lists_and_ranges(self):
        for text, expected in {
            "יום ב": [0], "ימים ב׳–ד׳": [0, 1, 2], "ראשון עד שלישי": [0, 1, 6],
            "שלישי, חמישי / Saturday": [1, 3, 5], "שני וחמישי": [0, 3],
        }.items():
            with self.subTest(text=text):
                self.assertEqual(parse_weekdays(text), expected)
        with self.assertRaisesRegex(ValueError, "invalid_weekday"):
            parse_weekdays("אמצע שבוע")

    def test_real_layout_shape_repairs_missing_proposals_and_preserves_ambiguous_charge(self):
        book = Workbook()
        sheet = book.active
        sheet.title = "מחירים"
        sheet.append(["", "", "מינימום", "אולם בדיקה א", "אולם בדיקה ב"])
        sheet.append(["קיץ", "יום ב", 123, 345, 378])
        sheet.append([None, None, 234, 310, "=E2+1"])
        sheet.merge_cells("A2:A3")
        sheet.merge_cells("B2:B3")
        sheet.append(["חורף", "ימים ג׳–ה׳", 145, 270, None])
        sheet.append([None, None, 175, 230, None])
        sheet.merge_cells("A4:A5")
        sheet.merge_cells("B4:B5")
        sheet.append([])
        sheet.append(["", "עיצוב", None, 400, 420, 500])
        buffer = BytesIO()
        book.save(buffer)
        book.close()
        context = workbook_context(SimpleUploadedFile("synthetic.xlsx", buffer.getvalue()), ["מחירים"])
        response = {"rows": [
            extracted(VENUES, "first", "", finding("name", "אולם בדיקה א", "D1")),
            extracted(VENUES, "second", "", finding("name", "אולם בדיקה ב", "E1")),
            extracted(RATES, "first", "nonexistent", finding("adult_price", "345", "D2"),
                      finding("weekdays", "יום ב", "B2")),
            extracted(EXTRAS, "first", "nonexistent", finding("price", "400", "D7"),
                      finding("name", "עיצוב", "B7"), finding("category", "עיצוב", "B7")),
            extracted(EXTRAS, "", "another", finding("price", "500", "F7"), finding("name", "עיצוב", "B7")),
        ], "questions": []}
        cache.clear()
        with patch("venues.ai_import.generate_json_response", return_value=SimpleNamespace(text=json.dumps(response))):
            result = interpret(context, 1, 1)
        self.assertEqual(result["stats"]["extracted"], 5)
        self.assertEqual(result["stats"]["needs_review"], 1)
        self.assertEqual(len([row for row in result["rows"] if row["table"] == OFFERS]), 2)
        rates = [row for row in result["rows"] if row["table"] == RATES]
        self.assertEqual(len(rates), 5)
        winter = next(row for row in rates if row["fields"]["adult_price"]["cell"] == "D5")
        self.assertEqual(winter["fields"]["weekdays"]["cell"], "B4")
        self.assertEqual(winter["fields"]["weekdays"]["source"], "ימים ג׳–ה׳")
        self.assertEqual(winter["fields"]["weekdays"]["value"], "שלישי, רביעי, חמישי")
        self.assertNotIn("E3", [row["fields"]["adult_price"]["cell"] for row in rates])

        review = {"rows": [{**{key: row[key] for key in ("table", "venue_key", "offer_key")},
                            "fields": {key: field["value"] for key, field in row["fields"].items()}}
                           for row in result["rows"] if not row.get("needs_review")]}
        issues = []
        venues = collect_template(reviewed_sheets(review), issues)
        self.assertEqual(issues, [])
        first = next(iter(venues["first"]["offers"].values()))["data"]
        self.assertEqual(len(first["pricing"]["variants"]), 4)
        self.assertEqual(first["service_items"][0]["price"], "400.00")
        self.assertEqual(len(first["service_items"]), 1)
        second = next(iter(venues["second"]["offers"].values()))["data"]
        self.assertEqual(second["service_items"][0]["price"], "420.00")
        self.assertEqual(second["service_items"][0]["status"], "unknown")
