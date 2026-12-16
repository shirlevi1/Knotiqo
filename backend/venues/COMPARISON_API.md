# Venue quote comparison

`POST /api/weddings/<wedding_id>/venues/compare/`

Send JSON with the authenticated session cookie and the usual Django CSRF
header. The request has a 4 KiB body limit.

```json
{"expected_guests": 280, "quote_ids": [1, 2]}
```

`expected_guests` must be a positive JSON integer. `quote_ids` must contain
2–4 distinct positive integer IDs within the signed PostgreSQL bigint range.
Each quote must belong to the wedding in the URL. Multiple quotes for the
same venue are allowed.

Optional scenario objects use quote IDs as string keys.

| Key | Value for a selected quote |
| --- | --- |
| `variants` | Zero-based index of an explicitly selected pricing variant |
| `upgrades` | Distinct zero-based indices of selected optional services, up to 100 per quote within the body limit |
| `revisions` | Offer `updated_at` timestamp from the last read. A stale timestamp returns 400. Send it when selecting variants or services by position. |

## HTTP 200 response

```json
{
  "expected_guests": 280,
  "comparisons": [
    {
      "quote_id": 2,
      "venue_id": 8,
      "venue_name": "Orchard",
      "event_date": "2027-05-03",
      "minimum_guests": 280,
      "price_per_guest": "100.25",
      "additional_costs": "0.05",
      "notes": "",
      "billable_guests": 280,
      "meals_cost": "28070.00",
      "total_cost": "28070.05",
      "difference_from_cheapest": "0.00"
    },
    {
      "quote_id": 1,
      "venue_id": 8,
      "venue_name": "Orchard",
      "event_date": "2027-05-02",
      "minimum_guests": 300,
      "price_per_guest": "100.10",
      "additional_costs": "12.34",
      "notes": "",
      "billable_guests": 300,
      "meals_cost": "30030.00",
      "total_cost": "30042.34",
      "difference_from_cheapest": "1972.29"
    }
  ],
  "cheapest_quote_id": 2,
  "cheapest_quote_label": "Lowest known calculated cost"
}
```

Dates use `YYYY-MM-DD` or `null`. Monetary fields are decimal strings
with two fractional digits or `null` when unavailable. The response preserves
the legacy shape for complete quotes that use the original calculation.

An explicit variant overrides date matching. Otherwise matching variants are considered in order of specificity for the saved event date: an exact date, then an inclusive date range, then a weekday group. A range can optionally be restricted by weekday. Ambiguous variants require an explicit choice. When none match, the base
price is used if the event date and base price are known. A scenario uses a
single adult rate for all guests.

1. Billable guests are the greater of the scenario count and minimum commitment.
2. Multiply billable guests by the selected adult rate. If an additional-guest
   rate is recorded, substitute it for guests beyond the offer's `guest_count`.
3. Add aggregate additional costs and the fixed venue fee. Apply the minimum
   event charge as a floor. Add explicitly priced required services and selected
   optional upgrades, then subtract the discount. Fixed services count once,
   per-guest services use billable guests, and per-unit services use the saved
   quantity. Included and excluded service rows do not add cost.
4. For VAT-exclusive offers, add the supplied rate to the taxable subtotal,
   rounded half up to agorot. VAT-inclusive or VAT-not-applicable offers have no
   additional VAT. Separate service lines marked gross or exempt are added
   after this step. The final amount is rounded half up.

Detailed offers can return `rate_label`, `price_breakdown` and `estimated`.
The breakdown uses `fixed_fee`, `minimum_charge`, `discount`, `extras_before_vat`,
`tax_final_extras` and `vat_added`. Estimated, verbal or unconfirmed amounts
used in the calculation produce an estimate. Insufficient inputs, such as a
required service without a price, produce `pricing_issues`, a nullable
`known_subtotal`, and null `total_cost` and `difference_from_cheapest`.

Complete totals sort ascending, then by quote ID. Incomplete offers sort last
and have no rank. `cheapest_quote_id` is null if every offer is incomplete.
The calculated cost is one input to the decision. The comparison is read-only.
See [detailed venue offers](OFFER_API.md) for the quote data contract and [XLSX exports](OFFER_EXPORT_API.md) to download the same scenario.

## Errors

- `400` for invalid fields, malformed JSON, or an oversized body.
- `403` for missing authentication or failed CSRF.
- `404` with `{"detail":"Not found."}` if the wedding or any requested quote
  is missing or outside the permitted scope.
- `415` for unsupported content types.

Session CSRF handling can reject malformed JSON before the wedding lookup.

## Rates within one venue

GET `/api/weddings/{wedding_id}/venues/{venue_id}/rates/?guests=120` compares the saved rates of active offers in one venue. Without the query parameter, the scenario uses the sum of party sizes from the wedding's active guest list. An empty guest list requires a manual count.

The calculation uses the greater of the offer commitment and the rate minimum, when supplied. A rate above its maximum is marked inapplicable. Optional services are listed separately. Guest-tier charges use the billable count. A charge with unresolved applicability leaves the estimate partial and is excluded from the ranking. Effective price divides the complete estimate by expected guests. The cheapest comparison uses only complete, applicable totals.

## Progressive rate comparison

The comparison and comparison report accept `rate_scenario: true` for explicit rate selection. Within that scenario a `variants` value of `null` selects the base rate. The pricing engine applies the same billable minimum and charge applicability rules as the individual venue rate comparison. Shared conditions are calculated client-side from stored season labels, dated intervals and weekdays. The request submits the selected quote and rate indices so the comparison and export use the same choices.
