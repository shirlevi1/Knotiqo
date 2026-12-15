from django.test import TestCase
from rest_framework.test import APIClient

from weddings.models import BudgetCategory, BudgetExpense, ScheduledBudgetPayment, WeddingBudget
from venues.models import VenueQuote

from . import test_comparison


class DetailedOfferTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        test_comparison.VenueComparisonTests.setUpTestData.__func__(cls)

    def setUp(self):
        self.client = APIClient(enforce_csrf_checks=True)
        self.login(self.owner)
        self.base = f"/api/weddings/{self.wedding.id}/"
        self.list_url = f"{self.base}venues/{self.venue.id}/quotes/"
        self.compare_url = f"{self.base}venues/compare/"
        self.payload = {
            "title": "Reception package", "event_date": "2027-11-02",
            "guest_count": 180, "minimum_guests": 170, "additional_costs": "0",
            "pricing": {
                "vat_mode": "included",
                "variants": [
                    {"label": "Early week", "weekdays": [0, 1, 6], "adult_price": "280", "certainty": "confirmed_written"},
                    {"label": "Thursday", "weekdays": [3], "adult_price": "325", "certainty": "estimated"},
                ],
            },
            "service_items": [
                {"category": "Menu", "name": "Reception selections", "status": "included", "quantity": "6",
                 "source": "written_quote", "certainty": "confirmed_written"},
                {"category": "Custom logistics", "name": "Lighting", "status": "extra_cost", "unit": "fixed",
                 "certainty": "needs_confirmation"},
                {"category": "Bar", "name": "Upgrade", "status": "optional", "price": "10", "unit": "per_guest"},
                {"category": "Design", "name": "Flowers", "status": "excluded"},
                {"category": "Weather", "name": "Roof", "status": "unknown"},
            ],
            "installments": [{"label": "Booking", "kind": "deposit", "amount": "4500", "certainty": "estimated"}],
            "terms": {
                "guarantee": {"basis": "event_total", "conditions": "Confirm terms before signing"},
                "cancellation": "Ask for exact dates and fee basis.",
                "quoted_weekday": "שלישי",
                "payment_conditions": "Balance after the event",
                "custom_fields": [{"label": "Last shuttle", "value": "01:30"}, {"label": "Parking spaces"}],
                "clauses": [{"title": "Late cancellation", "category": "Cancellation", "charge_percent": "45",
                             "certainty": "stated_verbally", "conditions": "Confirm deadline in writing"}],
                "open_questions": [{"question": "Confirm lighting price?", "status": "open"}],
            },
        }

    def login(self, user):
        self.client.force_login(user)
        self.client.get("/api/auth/csrf/")
        self.csrf = {"HTTP_X_CSRFTOKEN": self.client.cookies["csrftoken"].value}

    def write(self, method, url, payload=None):
        return getattr(self.client, method)(url, payload, format="json", **self.csrf)

    def create(self, payload=None):
        result = self.write("post", self.list_url, payload or self.payload)
        self.assertEqual(result.status_code, 201, result.data)
        return result.json()

    def compare(self, ids, **scenario):
        return self.write("post", self.compare_url, {"quote_ids": ids, "expected_guests": 165, **scenario})

    def test_partner_copies_and_edits_without_changing_original(self):
        original = self.create()
        other = self.create({**self.payload, "title": "Alternative package"})
        self.assertEqual(other["event_date"], original["event_date"])
        self.assertNotEqual(other["id"], original["id"])
        self.login(self.partner)
        url = f"{self.list_url}{original['id']}/"
        copy = self.write("post", f"{url}duplicate/").json()
        self.assertEqual(copy["service_items"], original["service_items"])
        self.assertEqual(copy["terms"]["custom_fields"], self.payload["terms"]["custom_fields"])
        self.assertEqual(copy["terms"]["quoted_weekday"], "שלישי")
        self.assertEqual(copy["terms"]["payment_conditions"], "Balance after the event")
        self.assertEqual(copy["installments"][0]["kind"], "deposit")
        self.assertEqual(copy["terms"]["clauses"][0]["charge_percent"], "45.00")
        self.assertEqual(copy["terms"]["clauses"][0]["certainty"], "stated_verbally")
        self.assertEqual(copy["terms"]["guarantee"]["basis"], "event_total")
        self.assertEqual(copy["terms"]["cancellation"], self.payload["terms"]["cancellation"])
        self.assertEqual(copy["service_items"][0]["quantity"], "6.00")
        self.assertEqual(copy["service_items"][1]["certainty"], "needs_confirmation")
        self.assertEqual(len(self.client.get(self.list_url).json()), 5)
        patch = self.write("patch", f"{self.list_url}{copy['id']}/", {
            "service_items": [], "terms": {"open_questions": [{"question": "Lighting?", "status": "answered", "answer": "In writing"}]},
            "is_preferred": True, "is_archived": True,
        })
        self.assertEqual(patch.status_code, 200, patch.data)
        self.assertEqual(patch.json()["terms"]["open_questions"][0]["status"], "answered")
        self.assertTrue(patch.json()["terms"]["open_questions"][0]["updated_at"])
        self.assertEqual(self.client.get(url).json(), original)
        self.assertFalse(BudgetExpense.objects.exists())
        self.assertFalse(ScheduledBudgetPayment.objects.exists())

    def test_day_rates_minimum_vat_and_unknown_required_cost(self):
        first = self.create()
        second = self.create({**self.payload, "service_items": [
            {"category": "Technical", "name": "AV", "status": "extra_cost", "price": "900", "unit": "fixed"},
            {"category": "Bar", "name": "Upgrade", "status": "optional", "price": "10", "unit": "per_guest"},
        ]})
        response = self.compare([first["id"], second["id"]], variants={str(second["id"]): 1},
                                upgrades={str(second["id"]): [1]})
        self.assertEqual(response.status_code, 200, response.data)
        full, partial = response.json()["comparisons"]
        self.assertEqual(full["quote_id"], second["id"])
        self.assertEqual(full["billable_guests"], 170)
        self.assertEqual(full["meals_cost"], "55250.00")
        self.assertEqual(full["total_cost"], "57850.00")
        self.assertTrue(full["estimated"])
        self.assertEqual(partial["price_per_guest"], "280.00")
        self.assertIsNone(partial["total_cost"])
        self.assertEqual(partial["known_subtotal"], "47600.00")
        self.assertEqual(partial["pricing_issues"], ["required_extra"])
        self.assertEqual(self.compare([first["id"], first["id"]]).status_code, 400)
        self.assertEqual(self.compare([first["id"], self.foreign_quote.pk]).status_code, 404)

    def test_date_rate_overrides_weekday_and_does_not_double_tax_gross_lines(self):
        offer = self.create({**self.payload, "pricing": {
            "vat_mode": "excluded", "vat_rate": "18.00", "minimum_charge": "50000.00", "discount": "100.00",
            "variants": [
                *self.payload["pricing"]["variants"],
                {"label": "Specific date", "event_date": self.payload["event_date"], "adult_price": "260.00"},
            ],
        }, "service_items": [
            {"category": "Licensing", "name": "Separate fee", "status": "extra_cost", "unit": "fixed",
             "price": "300", "vat_treatment": "gross"},
        ]})
        rows = self.compare([offer["id"], self.above_minimum.pk]).json()["comparisons"]
        row = next(row for row in rows if row["quote_id"] == offer["id"])
        self.assertEqual(row["rate_label"], "Specific date")
        self.assertEqual(row["meals_cost"], "44200.00")
        self.assertEqual(row["price_breakdown"]["vat_added"], "8982.00")
        self.assertEqual(row["total_cost"], "59182.00")
        stale = self.compare([offer["id"], self.above_minimum.pk], revisions={str(offer["id"]): "2020-01-01T00:00:00Z"})
        self.assertEqual(stale.status_code, 400)

    def test_wrong_venue_and_nonmember_cannot_duplicate(self):
        original = self.create()
        self.assertEqual(self.write("post", f"{self.base}venues/{self.above_minimum.venue_id}/quotes/{original['id']}/duplicate/").status_code, 404)
        self.login(self.outsider)
        self.assertEqual(self.write("post", f"{self.list_url}{original['id']}/duplicate/").status_code, 404)

    def test_explicit_budget_link_preserves_cost_and_payment_schedule(self):
        offer = self.create()
        budget, _ = WeddingBudget.objects.get_or_create(wedding=self.wedding)
        category = BudgetCategory.objects.create(budget=budget, name="Venue", planned_amount=8000, position=0)
        expense = BudgetExpense.objects.create(category=category, name="Venue agreement", committed_cost=7000,
                                               venue=self.venue)
        payment = expense.payments.create(phase="deposit", amount=500, paid_amount=0)
        url = f"{self.base}budget/expenses/{expense.pk}/"
        self.login(self.partner)
        response = self.write("patch", url, {"venue_quote_id": offer["id"]})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.json()["expenses"][0]["venue_quote_id"], offer["id"])
        self.assertEqual(response.json()["expenses"][0]["payments"][0]["id"], payment.pk)
        self.assertEqual(response.json()["totals"]["paid_amount"], "0.00")
        self.assertEqual(response.json()["totals"]["committed_cost"], "7000.00")
        self.assertEqual(self.write("patch", url, {"venue_quote_id": self.foreign_quote.pk}).status_code, 404)
        VenueQuote.objects.get(pk=offer["id"]).delete()
        expense.refresh_from_db()
        self.assertIsNone(expense.venue_quote_id)
        self.assertTrue(expense.payments.filter(pk=payment.pk).exists())
