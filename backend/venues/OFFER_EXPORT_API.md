# Venue offer XLSX exports

All exports use the existing signed-in session and wedding membership. The GET endpoints are read-only. The comparison download uses POST with the usual CSRF header because it sends a scenario body. No export changes offers, commitments, or payments.

| Method | Route relative to `/api/weddings/{wedding_id}/venues/` | Scope |
| --- | --- | --- |
| GET | `offers/export/` | Every offer in the wedding, including archived offers |
| GET | `{venue_id}/quotes/export/` | Every offer for the venue, including archived offers |
| GET | `{venue_id}/quotes/{quote_id}/export/` | One offer belonging to the venue |
| POST | `compare/export/` | Two to four distinct offers in the order submitted, even when they share a venue |

The comparison request uses the [comparison API](COMPARISON_API.md) body, including optional `variants`, `upgrades`, and `revisions`. The UI downloads the last successful simulation and sends revisions so changed offers prompt a fresh comparison.

Successful responses are XLSX attachments. Names are `Knotiqo_Venue_Offers_YYYY-MM-DD.xlsx` and `Knotiqo_Venue_Comparison_YYYY-MM-DD.xlsx`, dated using the application's timezone. Missing or out-of-scope resources return 404. Empty collections return HTTP 422 with `{"error":{"code":"empty_export"}}`. Exports above 400 offers, 12,000 data rows, 4 million characters, or Excel's supported cell size and numeric precision return HTTP 422 with code `export_limit`. Exporting a smaller scope can help.

## Worksheets

- **סיכום הצעות** — Offer identification, dates, rates, status, guest scenario, totals, deposit and update time.
- **פירוט עלויות** — Pricing variants, base rates, fixed prices, required and optional charges, and applicable scenario amounts.
- **מה כלול בהצעה** — Services, inclusion status, quantity or menu choices, source, certainty and conditions.
- **תנאי חוזה** — Proposed payments, separate guarantees, structured clauses and other recorded conditions.
- **השוואת הצעות** — Comparison exports only. The columns follow the submitted offer IDs. Service differences use the saved category and item names.
- **שאלות פתוחות** — Follow-up questions, answers, statuses, and updates. Archived offers are included in scoped collections.

Monetary cells contain numeric ILS amounts. Unknown values are blank and known zero amounts are numeric zero. Required unknown fees produce a partial subtotal when one can be calculated. The summary for a collection uses each offer's saved guest count and the matching rate if available. An offer without a saved guest count retains its rates and terms but has no simulated total. Comparison export uses the shared guest scenario, its rate selections, and its explicitly selected upgrades. Child and infant rates are quoted terms. The simulation still applies the adult rate to the shared guest count.

Worksheet money values come from server calculations, so editing a workbook does not re-run a simulation or change Knotiqo data. User-entered text is explicitly serialized as text, including formula-like prefixes. Incompatible XML control characters are replaced.
