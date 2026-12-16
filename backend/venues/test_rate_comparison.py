from django.test import TestCase
from rest_framework.test import APIClient

from weddings.models import Guest

from . import test_comparison
from .models import VenueQuote
from .rate_labels import rate_label


class VenueRateComparisonTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        test_comparison.VenueComparisonTests.setUpTestData.__func__(cls)

    def setUp(self):
        self.client = APIClient()
        self.client.force_login(self.owner)
        self.url = f"/api/weddings/{self.wedding.pk}/venues/{self.venue.pk}/rates/"

    def test_labels_follow_imported_conditions(self):
        rate = {"label": "חלופה 1", "season": "חורף", "weekdays": [6, 0, 1, 2]}
        self.assertEqual(rate_label(rate), "חורף · ראשון–רביעי")
        rate.update(season="קיץ", weekdays=[3])
        self.assertEqual(rate_label(rate), "קיץ · חמישי")
        self.assertEqual(rate_label({"date_from": "2027-05-01", "date_to": "2027-06-30", "weekdays": [4]}),
                         "מאי–יוני 2027 · שישי")
        self.assertEqual(rate_label({"label": "חלופה 2"}), "תעריף ללא תנאי מועד")

    def test_same_proposal_rates_default_guests_tiers_and_charges(self):
        Guest.objects.create(wedding=self.wedding, full_name="Family", party_size=100)
        Guest.objects.create(wedding=self.wedding, full_name="Archived", party_size=40, is_archived=True)
        quote = VenueQuote.objects.create(
            venue=self.venue, minimum_guests=100, additional_costs="100",
            pricing={"vat_mode": "included", "variants": [
                {"label": "חלופה 1", "season": "חורף", "adult_price": "90.00", "min_guests": 120},
                {"label": "חלופה 2", "season": "קיץ", "adult_price": "100.00", "max_guests": 110},
            ]},
            service_items=[
                {"name": "Tier fee", "status": "extra_cost", "unit": "fixed", "price": "500", "min_guests": 115},
                {"name": "Optional", "status": "optional", "unit": "fixed", "price": "1000"},
            ],
        )
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["expected_guests"], 100)
        winter, summer = [row for row in response.json()["rates"] if row["quote_id"] == quote.pk]
        self.assertTrue(winter["below_minimum"])
        self.assertEqual(winter["minimum_guests"], 120)
        self.assertEqual(winter["total_cost"], "11400.00")
        self.assertEqual(winter["effective_cost"], "114.00")
        self.assertEqual(winter["difference"], "1300.00")
        self.assertEqual(summer["total_cost"], "10100.00")
        self.assertEqual(summer["charges"][0]["applicability"], "outside")
        changed = self.client.get(self.url, {"guests": 120}).json()
        self.assertFalse(next(row for row in changed["rates"] if row["quote_id"] == quote.pk
                              and row["variant_index"] == 1)["applicable"])

    def test_unknown_scope_is_partial_and_wedding_isolation(self):
        quote = VenueQuote.objects.create(venue=self.venue, minimum_guests=100, price_per_guest="100",
            additional_costs=None, service_items=[{"name": "Conditional fee", "status": "extra_cost",
                                                  "unit": "fixed", "price": "500", "conditions": "Thursday only"}])
        result = self.client.get(self.url, {"guests": 100})
        row = next(row for row in result.json()["rates"] if row["quote_id"] == quote.pk)
        self.assertIn("charge_scope", row["issues"])
        self.assertIn("additional_costs", row["issues"])
        self.assertIsNone(row["total_cost"])
        self.assertIsNone(row["difference"])
        self.assertEqual(row["known_subtotal"], "10000.00")
        self.assertEqual(self.client.get(self.url, {"guests": 0}).status_code, 400)
        self.assertEqual(self.client.get(self.url.replace(f"/venues/{self.venue.pk}/",
            f"/venues/{self.foreign_quote.venue_id}/")).status_code, 404)

    def test_cross_rate_scenario_matches_internal_pricing_and_supports_explicit_base(self):
        quote = VenueQuote.objects.create(venue=self.venue, minimum_guests=100, price_per_guest="110",
            additional_costs=0, pricing={"vat_mode": "included", "variants": [
                {"label": "Winter", "adult_price": "90.00", "min_guests": 120},
            ]})
        endpoint = f"/api/weddings/{self.wedding.pk}/venues/compare/"
        payload = {"expected_guests": 100, "quote_ids": [quote.pk, self.foreign_quote.pk], "rate_scenario": True,
                   "variants": {str(quote.pk): 0}}
        payload["quote_ids"][1] = self.equal_minimum.pk
        response = self.client.post(endpoint, payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        row = next(row for row in response.json()["comparisons"] if row["quote_id"] == quote.pk)
        self.assertEqual((row["minimum_guests"], row["total_cost"]), (120, "10800.00"))
        payload["variants"][str(quote.pk)] = None
        response = self.client.post(endpoint, payload, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        row = next(row for row in response.json()["comparisons"] if row["quote_id"] == quote.pk)
        self.assertEqual(row["total_cost"], "11000.00")
