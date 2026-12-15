# Detailed venue offers

A venue can have multiple proposals, including proposals with the same event date and guest commitment. Each offer remains a separate `VenueQuote` with its own ID. The migration preserves existing quote IDs, dates, prices, notes and venue associations. It does not insert example offers.

## Wedding-scoped endpoints

All routes use the signed-in Django session, require CSRF for writes, and enforce wedding membership and parent ownership.

| Method | Path relative to `/api/weddings/{wedding_id}/venues/` | Result |
| --- | --- | --- |
| GET, POST | `{venue_id}/quotes/` | List offers or create a new offer (201) |
| GET, PATCH, DELETE | `{venue_id}/quotes/{quote_id}/` | Read, edit or explicitly delete one offer (204 on deletion) |
| POST | `{venue_id}/quotes/{quote_id}/duplicate/` | Copy the saved offer to a new draft (201), clearing its preferred and archived flags |
| POST | `compare/` | Compare 2–4 distinct offers, including from the same venue |

The quote response includes `id`, `created_at` and `updated_at`, plus the writable fields below. Use `is_archived` to archive or restore without removing the record and `is_preferred` to mark alternatives for consideration. Offer status values are `draft`, `received`, `negotiating`, `shortlisted`, `selected`, `rejected` and `expired`. None of these actions records a payment or creates a budget commitment.

| Writable field | Value |
| --- | --- |
| `title`, `season`, `notes` | Text |
| `proposal_date`, `event_date`, `expires_on` | ISO date or null |
| `guest_count`, `minimum_guests` | Positive integer or null |
| `price_per_guest`, `additional_costs` | ILS decimal string or null |
| `status`, `is_archived`, `is_preferred` | Status enum, booleans |
| `pricing`, `terms` | Validated JSON object |
| `service_items`, `installments` | Ordered list of validated objects |

A PATCH leaves omitted top-level fields unchanged. A supplied object or list replaces that field, so submit the complete new field value. Quote writes accept up to 2 MiB of JSON. A blank price is unknown, while `"0.00"` represents a known zero. Baseline fields from the legacy quote contract continue to support the original calculation.

### Pricing, services, and commercial terms

- `pricing` can include `vat_mode` (`unknown`, `included`, `excluded`, `not_applicable`), `vat_rate`, `certainty`, `fixed_fee`, `discount`, `minimum_charge`, `child_price`, `infant_price`, `supplier_meal_price`, `additional_guest_price`, `overtime_price`, `pricing_conditions`, and `variants`. Each variant requires a `label` and can specify `weekdays` (0 Monday through 6 Sunday), an `event_date` or an inclusive `date_from` / `date_to` range, `adult_price`, `child_price`, `infant_price`, `certainty` and `conditions`.
- Each `service_items` entry requires `category`, `name` and `status` (`included`, `extra_cost`, `excluded`, `optional`, `unknown`). Optional fields include `quantity`, `price`, `unit` (`fixed`, `per_guest`, `per_unit`, `other`), `vat_treatment` (`inherit`, `gross`, `exempt`), `description`, `conditions`, `source`, `certainty` and `confirmation_required`. A menu selection count can use `quantity`. Enter charges exactly once, either in an aggregate amount or as a separate charge.
- Each `installments` entry requires `label` and can include `kind` (`deposit`, `installment`), `amount`, `due_date`, `certainty` and `notes`. A separate `terms.guarantee` can store `basis` (`unconfirmed`, `fixed`, `event_total`), `amount`, `due_date`, `certainty` and `conditions`. Recording an installment or guarantee here has no effect on the budget ledger.
- `terms` also accepts `conditions`, `cancellation`, `postponement`, `force_majeure`, `guest_adjustment`, `negotiations`, `questions`, `outstanding`, and `clauses`. Each clause requires a `title` and can include `category`, `certainty`, `source`, `charge_percent`, `deadline` and `conditions`. Use separate clauses for cancellation tiers or terms conveyed by different sources.
- `terms.quoted_weekday` records the weekday as quoted, independently of the calendar date. `terms.payment_conditions` records free-text payment terms. `terms.custom_fields` stores ordered label/value rows, including labels whose values are still unknown. These fields appear in the offer summary and XLSX contract sheet.
- Each `terms.open_questions` entry requires `question` and `status` (`open`, `answered`, `confirmed`). It can include `category`, `answer` and `notes`. The API adds a server-controlled `updated_at` on the response. Omit this timestamp from writes.
- Certainty values are `confirmed_written`, `stated_verbally`, `estimated`, `needs_confirmation` and `not_applicable`. Sources are `written_quote`, `contract`, `verbal` and `user_note`. Inclusion and certainty are independent. Users can add custom categories and items. Suggestions do not create entries.

## Comparison and budget

The [export API](OFFER_EXPORT_API.md) downloads wedding, venue, individual offer or comparison workbooks. The [comparison API](COMPARISON_API.md) documents rate selection and pricing. The [budget workflow](../weddings/BUDGET_API.md) supports explicitly linking a saved offer to a commitment associated with that venue. Linking changes the association only. Changes to the offer do not synchronize committed costs or scheduled payments. Deleting an offer clears the link and preserves the commitment.

The current scenario uses one total guest count, priced at the adult rate. Child, infant, staff and overtime rates can be recorded for review. They are outside this scenario unless a known charge is entered separately. File uploads and full negotiation revision history are outside this release.
