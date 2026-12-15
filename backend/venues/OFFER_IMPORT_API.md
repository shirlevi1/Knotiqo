# Venue offer XLSX import

The venue page offers a blank versioned template and a three-step upload. All routes require a signed-in member of the wedding. Writes require the usual CSRF token.

| Method and path under `/api/weddings/{wedding_id}/venues/offers/` | Multipart input | Result |
| --- | --- | --- |
| GET `template/` | — | Blank RTL XLSX |
| POST `import/inspect/` | `workbook` | Template detection, sheet headers, suggested column mappings, matrix eligibility |
| POST `import/preview/` | `workbook`, `config` JSON | Read-only grouped preview, source locations, skipped sheets and fields, issues, matching records, signed token |
| POST `import/confirm/` | `workbook`, same `config`, `token`, `decisions` JSON | Atomic save and counts of new venues, new offers and updated offers |

The template marks its version in the instructions tab. It contains seven linked input sheets for venues, offers, rate variants, extras, services, contract terms, and open questions. Supply unique venue and offer keys within a workbook. Put every variant of a given offer on a separate line linked by the offer key. Blank inputs remain unknown. Set optional costs or required charges in their own rows and avoid counting them again in aggregate extras.

For assisted mapping, send `config.sheet`, `config.layout` (`offers`, `rates`, or `wide`), `config.mapping` (semantic field name to 1-based column number as a string), and `config.unmapped` (`ignore`, `notes`, or `custom`). Offer and rate tables use row 1 as a header and require mapped venue name and adult price columns. A rates table additionally requires an explicit offer key. Conflicting values between its rows require correction. A wide sheet needs a first-column metric header, unique venue names across row 1, and recognized, unique metric labels down column A, including adult rate. It represents one offer per venue column. Only the selected sheet contributes records.

Venues are matched by normalized name and, when available, matching location. For ambiguous matches the client can set `config.venue_matches` from the preview group key to an explicitly chosen wedding-scoped venue ID and request another preview. Existing venue details are preserved. Offers are matched by title and compatible event and proposal dates within the resolved venue. Potential duplicates default to skip. Explicit update is available for one match where the imported data differs. Update replaces supplied values and supplied detail lists within an offer, preserving unspecified fields and existing budget links. An exact match is skipped by default on re-import. An intentional create-new choice can still create duplicates. Venue, offer and individual linked detail rows can be excluded. Rows with errors can be excluded when the errors are attributable to those records. Invalid headers and unresolved references must be fixed in the workbook.

`decisions.venues` and `decisions.offers` map preview keys to their selected actions. `decisions.details` lists the detail keys to exclude. Missing decisions use the preview defaults.

The confirmation token is tied to the user, wedding, uploaded cell data, mapping, and preview snapshot for 30 minutes. Re-upload the same file at confirmation. The application does not retain workbook data during preview. Confirm revalidates under transaction locks, rejects stale previews, and performs no partial import. Neither operation creates commitments or payments.

The reader caps uploads at 2 MB, expanded ZIP contents at 8 MB, sheets at eight, and each input sheet at 500 populated rows and 32 columns. It rejects unsupported package parts and malformed XML. Formula cells and Excel error cells cannot supply imported values. Convert formulas to values first. The mapper does not infer stacked or merged table headers, multiple metrics per cell, repeated metric groups, or arbitrary multi-sheet relationships in outside spreadsheets. Use the official template for complex relationships. Existing XLSX reports remain report exports. The canonical template is the structured import format.
