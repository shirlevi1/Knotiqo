import {
    eligibleRate, emptyRateFilters, matchingOptions, rateOptions, type RateFilters,
} from "./venueRateOptions";
import { RateFacts, RateFilterControls } from "./VenueRateSelector";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
    formatVenueMoney, venuesApi, VenueApiError, type ComparedQuote, type ComparisonScenario, type Venue,
    type VenueComparison as Comparison, type VenueQuote, type VenueRateResult,
} from "../api/venues";
import VenueExportButton from "./VenueExportButton";
import VenueOfferDetails from "./VenueOfferDetails";
import { offerDate, offerName, pricingIssue } from "./venueOfferFields";
import { VenuePhoto } from "./VenueGallery";
import "./VenueComparison.css";

const minQuotes = 2;
const maxQuotes = 4;
const countFormatter = new Intl.NumberFormat("he-IL");
const formatCount = (count: number | null) => count === null ? "לא ידוע" : countFormatter.format(count);

const metrics: { label: string; value: (quote: ComparedQuote) => string; total?: boolean }[] = [
    { label: "מחיר לאורח", value: (quote) => formatVenueMoney(quote.price_per_guest) },
    { label: "מינימום אורחים", value: (quote) => formatCount(quote.minimum_guests) },
    { label: "אורחים לחיוב", value: (quote) => formatCount(quote.billable_guests) },
    { label: "עלות מנות", value: (quote) => formatVenueMoney(quote.meals_cost) },
    { label: "עלויות נוספות מרוכזות", value: (quote) => formatVenueMoney(quote.additional_costs) },
    { label: "דמי אולם קבועים", value: (quote) => formatVenueMoney(quote.price_breakdown?.fixed_fee) },
    { label: "תוספות לפי כללי המע״מ של ההצעה", value: (quote) => formatVenueMoney(quote.price_breakdown?.extras_before_vat) },
    { label: "תוספות עם מע״מ כלול או פטור", value: (quote) => formatVenueMoney(quote.price_breakdown?.tax_final_extras) },
    { label: "הנחה", value: (quote) => formatVenueMoney(quote.price_breakdown?.discount) },
    { label: "מע״מ שנוסף בחישוב", value: (quote) => quote.price_breakdown?.vat_added != null
        ? formatVenueMoney(quote.price_breakdown.vat_added) : "לא נוסף בחישוב" },
    { label: "עלות כוללת", value: (quote) => quote.total_cost !== null
        ? (quote.estimated ? "כ־" : "") + formatVenueMoney(quote.total_cost)
        : quote.known_subtotal != null ? "חלקי · " + formatVenueMoney(quote.known_subtotal) : "אין די מידע", total: true },
    { label: "פער מהעלות הנמוכה ביותר", value: (quote) => formatVenueMoney(quote.difference_from_cheapest) },
];

type Entry = { venue: Venue; quotes: VenueQuote[] };

function QuoteSummary({ quote, entries, cheapest }: { quote: ComparedQuote; entries: Entry[]; cheapest: boolean }) {
    const image = entries.find(({ venue }) => venue.id === quote.venue_id)?.venue.images.find((item) => item.is_primary);
    const offer = savedOffer(quote, entries);
    return (
        <div className="comparison-quote-summary">
            <VenuePhoto url={image?.image_url} alt={image?.alt_text} />
            <h4><bdi>{quote.venue_name}</bdi></h4>
            <p><bdi>{offer ? offerName(offer) : "הצעה מס׳ " + quote.quote_id}</bdi> · <bdi>{offerDate(quote.event_date)}</bdi></p>
            {quote.rate_label && <p>תעריף · {quote.rate_label}</p>}
            {quote.estimated && <p>החישוב מבוסס גם על סכומים משוערים או טרם מאושרים.</p>}
            {!!quote.pricing_issues?.length && <p>{quote.pricing_issues.map(pricingIssue).join(" · ")}</p>}
            {cheapest && <span className="comparison-lowest">העלות המחושבת הנמוכה ביותר</span>}
        </div>
    );
}

function savedOffer(quote: ComparedQuote, entries: Entry[]) {
    return entries.find(({ venue }) => venue.id === quote.venue_id)?.quotes.find(({ id }) => id === quote.quote_id);
}

function ComparisonResults({ result, entries }: { result: Comparison; entries: Entry[] }) {
    const offers = result.comparisons.flatMap((quote) => {
        const offer = savedOffer(quote, entries);
        return offer ? [offer] : [];
    });
    return (
        <section className="comparison-results" aria-labelledby="comparison-results-title">
            <h3 id="comparison-results-title">תוצאות ההשוואה</h3>
            <p role="status">החישוב מבוסס על {countFormatter.format(result.expected_guests)} אורחים. הסימון מציין עלות בלבד. התאמת האולם ואיכותו אינן חלק מההשוואה.</p>
            <p>כל אורח מחושב לפי תעריף מבוגר. סכומים חלקיים אינם מדורגים. תוספות לבחירה נכללות רק אם סימנתם אותן.</p>
            <table className="comparison-table" aria-labelledby="comparison-results-title">
                <thead><tr>
                    <th scope="col">נתוני ההצעה</th>
                    {result.comparisons.map((quote) => (
                        <th scope="col" key={quote.quote_id} className={quote.quote_id === result.cheapest_quote_id ? "comparison-lowest-column" : undefined}>
                            <QuoteSummary quote={quote} entries={entries} cheapest={quote.quote_id === result.cheapest_quote_id} />
                        </th>
                    ))}
                </tr></thead>
                <tbody>
                    {metrics.map(({ label, value, total }) => (

                        <tr className={total ? "comparison-total" : undefined} key={label}>
                            <th scope="row">{label}</th>
                            {result.comparisons.map((quote) => (
                                <td className={quote.quote_id === result.cheapest_quote_id ? "comparison-lowest-column" : undefined}
                                    key={quote.quote_id}><bdi>{value(quote)}</bdi>
                                    {result.comparisons.some((other) => value(other) !== value(quote)) &&
                                        <small className="offer-difference">שונה בין ההצעות</small>}
                                </td>
                            ))}
                        </tr>
                    ))}
                    <tr><th scope="row">מה כלול ותנאי ההצעה</th>
                        {result.comparisons.map((quote) => {
                            const offer = savedOffer(quote, entries);
                            return <td key={quote.quote_id}>{offer && <VenueOfferDetails offer={offer}
                                alternatives={offers.filter(({ id }) => id !== offer.id)} />}</td>;
                        })}
                    </tr>
                </tbody>
            </table>
            <ul className="comparison-cards">
                {result.comparisons.map((quote) => {
                    const offer = savedOffer(quote, entries);
                    return <li className={quote.quote_id === result.cheapest_quote_id ? "comparison-lowest-column" : undefined} key={quote.quote_id}>
                        <QuoteSummary quote={quote} entries={entries} cheapest={quote.quote_id === result.cheapest_quote_id} />
                        <dl>
                            {metrics.map(({ label, value, total }) => (
                                <div className={total ? "comparison-total" : undefined} key={label}>
                                    <dt>{label}</dt><dd><bdi>{value(quote)}</bdi>
                                        {result.comparisons.some((other) => value(other) !== value(quote)) &&
                                            <small className="offer-difference">שונה בין ההצעות</small>}</dd>
                                </div>
                            ))}
                        </dl>
                        {offer && <VenueOfferDetails offer={offer} alternatives={offers.filter(({ id }) => id !== offer.id)} />}
                    </li>;
                })}
            </ul>
        </section>
    );
}

export default function VenueComparison({ weddingId, entries, onClose }: {
    weddingId: number; entries: Entry[]; onClose: () => void;
}) {
    const [guests, setGuests] = useState("");
    type Slot = { venueId: string; quoteId: string; rate: string; upgrades: number[]; filters: RateFilters };
    const empty: Slot = { venueId: "", quoteId: "", rate: "", upgrades: [], filters: emptyRateFilters };
    const [mode, setMode] = useState<"shared" | "individual">("individual");
    const [shared, setShared] = useState(emptyRateFilters);
    const [estimate, setEstimate] = useState<{ guests: string; venues: Record<string, VenueRateResult[]> }>();
    const [rateError, setRateError] = useState(false);
    const [slots, setSlots] = useState<Slot[]>([empty, empty]);
    const selected = slots.flatMap(({ quoteId }) => quoteId ? [Number(quoteId)] : []);
    const [invalid, setInvalid] = useState<"guests" | "quotes" | null>(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [result, setResult] = useState<Comparison | null>(null);
    const [exportScenario, setExportScenario] = useState<ComparisonScenario | null>(null);
    const request = useRef<AbortController | null>(null);
    const title = useRef<HTMLHeadingElement>(null);
    const guestsField = useRef<HTMLInputElement>(null);
    const options = useRef<HTMLFieldSetElement>(null);
    const quoteCount = entries.reduce((count, entry) => count + entry.quotes.length, 0);

    const offerFor = (slot: Slot) => entries.find(({ venue }) => String(venue.id) === slot.venueId)?.quotes
        .find(({ id }) => String(id) === slot.quoteId);
    const chosenOffers = slots.map(offerFor);
    const sharedOptions = chosenOffers.flatMap((offer) => offer ? rateOptions(offer) : []);
    const estimateVenues = [...new Set(slots.filter((slot) => slot.quoteId).map(({ venueId }) => venueId))].join(",");
    useEffect(() => {
        if (!/^[1-9][0-9]{0,8}$/.test(guests) || !estimateVenues) return;
        const controller = new AbortController();
        const api = venuesApi(weddingId);
        const timer = window.setTimeout(() => {
            const ids = estimateVenues.split(",");
            void Promise.allSettled(ids.map((id) => api.compareRates(Number(id), guests, controller.signal)))
                .then((responses) => {
                    if (controller.signal.aborted) return;
                    setEstimate({ guests, venues: Object.fromEntries(responses.flatMap((response, index) =>
                        response.status === "fulfilled" ? [[ids[index], response.value.rates]] : [])) });
                });
        }, 180);
        return () => { window.clearTimeout(timer); controller.abort(); };
    }, [estimateVenues, guests, weddingId]);

    useEffect(() => {
        title.current?.focus();
        return () => request.current?.abort();
    }, []);

    function invalidate() {
        request.current?.abort();
        request.current = null;
        setLoading(false);
        setResult(null);
        setExportScenario(null);
        setError("");
        setInvalid(null);
        setRateError(false);
    }

    function tierAvailable(item: { min_guests?: number; max_guests?: number }, minimum: number | null, count: string) {
        const billable = minimum && Number(count) > 0 ? Math.max(minimum, Number(count)) : null;
        return billable === null || ((!item.min_guests || billable >= item.min_guests)
            && (!item.max_guests || billable <= item.max_guests));
    }

    function changeGuests(value: string) {
        invalidate();
        setGuests(value);
        setSlots((current) => current.map((slot) => {
            const offer = entries.find(({ venue }) => String(venue.id) === slot.venueId)?.quotes
                .find(({ id }) => String(id) === slot.quoteId);
            if (!offer) return slot;
            const rate = rateOptions(offer).find((option) => option.key === slot.rate);
            return {
                ...slot,
                rate: rate && !eligibleRate(rate, value) ? "" : slot.rate,
                upgrades: slot.upgrades.filter((index) => {
                    const item = offer.service_items?.[index];
                    return item && tierAvailable(item, Math.max(offer.minimum_guests ?? 0, rate?.variant?.min_guests ?? 0) || null, value);
                }),
            };
        }));
    }

    function updateSlot(index: number, changes: Partial<Slot>) {
        invalidate();
        const parentChanged = changes.quoteId !== undefined || changes.venueId !== undefined;
        if (parentChanged && mode === "shared") setShared(emptyRateFilters);
        setSlots((current) => current.map((slot, position) => position === index ? { ...slot, ...changes }
            : parentChanged && mode === "shared" ? { ...slot, rate: "", upgrades: [] } : slot));
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (request.current) return;
        invalidate();
        const expected = Number(guests);
        if (!/^\d+$/.test(guests) || !Number.isSafeInteger(expected) || expected < 1) {
            setInvalid("guests");
            guestsField.current?.focus();
            return;
        }
        if (selected.length < minQuotes || selected.length > maxQuotes || new Set(selected).size !== selected.length) {
            setInvalid("quotes");
            options.current?.querySelector("select")?.focus();
            return;
        }
        const choices = slots.flatMap((slot, index) => {
            const offer = chosenOffers[index];
            if (!offer) return [];
            const filters = mode === "shared" ? shared : slot.filters;
            const matches = matchingOptions(rateOptions(offer), filters).filter((rate) => eligibleRate(rate, guests));
            return [{ slot, offer, rate: matches.find((rate) => rate.key === slot.rate)
                ?? (matches.length === 1 ? matches[0] : undefined) }];
        });
        if (choices.some(({ rate }) => !rate)) {
            setRateError(true);
            return;
        }
        const controller = new AbortController();
        request.current = controller;
        setLoading(true);
        try {
            const upgrades = Object.fromEntries(slots.filter((slot) => slot.quoteId && slot.upgrades.length)
                .map((slot) => [slot.quoteId, slot.upgrades]));
            const variants = Object.fromEntries(choices.filter(({ offer }) => offer.pricing?.variants?.length)
                .map(({ slot, rate }) => [slot.quoteId, rate?.key === "base" ? null : Number(rate?.key)]));
            const selectedOffers = entries.flatMap(({ quotes }) => quotes.filter(({ id }) => selected.includes(id)));
            const revisions = Object.fromEntries(selectedOffers
                .filter((quote) => quote.title || Object.keys(quote.pricing ?? {}).length || quote.service_items?.length)
                .map((quote) => [quote.id, quote.updated_at]));
            const scenario: ComparisonScenario = {
                expected_guests: expected, quote_ids: selected,
                ...(Object.keys(upgrades).length ? { upgrades } : {}),
                ...(Object.keys(variants).length ? { variants } : {}),
                rate_scenario: true,
                ...(Object.keys(revisions).length ? { revisions } : {}),
            };
            const comparison = await venuesApi(weddingId).compare(scenario, controller.signal);
            if (!controller.signal.aborted) {
                setResult(comparison);
                setExportScenario({ ...scenario, revisions: Object.fromEntries(selectedOffers.map(({ id, updated_at }) => [id, updated_at])) });
            }
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof VenueApiError
                ? failure.message : "החיבור לשרת נכשל. בדקו את החיבור ונסו שוב.");
        } finally {
            if (!controller.signal.aborted) {
                request.current = null;
                setLoading(false);
            }
        }
    }

    return (
        <section className="venue-comparison ui-card" dir="rtl" aria-labelledby="comparison-title">
            <button type="button" className="ui-button ui-button--text" onClick={onClose}>חזרה לניהול אולמות</button>
            <h2 id="comparison-title" ref={title} tabIndex={-1}>השוואת אולמות</h2>
            {quoteCount < minQuotes ? <p role="status">יש לשמור לפחות שתי הצעות מחיר כדי להתחיל השוואה.</p> : (
                <form className="comparison-form" noValidate onSubmit={(event) => void submit(event)}>
                    <label className="ui-field">מספר אורחים צפוי
                        <input ref={guestsField} className="ui-input" name="expected_guests"
                            type="number" min="1" step="1" inputMode="numeric" required dir="ltr" value={guests}
                            aria-invalid={invalid === "guests"} aria-describedby={invalid === "guests" ? "comparison-guests-error" : undefined}
                            onChange={(event) => changeGuests(event.target.value)} />
                    </label>
                    {invalid === "guests" && <p className="ui-error" id="comparison-guests-error" role="alert">הזינו מספר אורחים שלם וחיובי.</p>}
                    <fieldset className="ui-fieldset">
                        <legend>תנאי ההשוואה</legend>
                        <div className="venue-rate-buttons">
                            {(["individual", "shared"] as const).map((value) => <button type="button" key={value}
                                className="ui-button ui-button--secondary" aria-pressed={mode === value} onClick={() => {
                                    invalidate(); setMode(value); setShared(emptyRateFilters);
                                    setSlots((current) => current.map((slot) => ({ ...slot, filters: emptyRateFilters, rate: "", upgrades: [] })));
                                }}>{value === "shared" ? "תנאים משותפים" : "תנאים לכל הצעה"}</button>)}
                        </div>
                        {mode === "shared" && sharedOptions.length > 0 && <RateFilterControls shared options={sharedOptions}
                            filters={shared} change={(filters) => {
                                invalidate(); setShared(filters);
                                setSlots((current) => current.map((slot) => ({ ...slot, rate: "", upgrades: [] })));
                            }} />}
                    </fieldset>
                    <fieldset ref={options} className="comparison-options" aria-describedby="comparison-selection">
                        <legend>בחרו בין 2 ל-4 הצעות מחיר</legend>
                        <p id="comparison-selection" role="status">נבחרו {selected.length} מתוך {maxQuotes}</p>
                        <div className="comparison-options-grid">
                            {slots.map((slot, index) => {
                                const entry = entries.find(({ venue }) => String(venue.id) === slot.venueId);
                                const offer = entry?.quotes.find(({ id }) => String(id) === slot.quoteId);
                                const filters = mode === "shared" ? shared : slot.filters;
                                const available = offer ? rateOptions(offer) : [];
                                const matching = matchingOptions(available, filters);
                                const eligible = matching.filter((rate) => eligibleRate(rate, guests));
                                const picked = eligible.find((rate) => rate.key === slot.rate) ?? (eligible.length === 1 ? eligible[0] : undefined);
                                const title = "הצעה " + ["א׳", "ב׳", "ג׳", "ד׳"][index];
                                return <fieldset className="comparison-option offer-slot" key={index}>
                                    <legend>{title}</legend>
                                    <label className="ui-field">אולם · {title}
                                        <select className="ui-input" value={slot.venueId}
                                            onChange={(event) => {
                                                const id = event.target.value;
                                                const choices = entries.find(({ venue }) => String(venue.id) === id)?.quotes.filter(
                                                    ({ id: quoteId }) => !slots.some((other, position) =>
                                                        position !== index && other.quoteId === String(quoteId)),
                                                );
                                                updateSlot(index, { ...empty, venueId: id, quoteId: choices?.length === 1 ? String(choices[0].id) : "" });
                                            }}>
                                            <option value="">בחירת אולם</option>
                                            {entries.filter(({ quotes }) => quotes.length).map(({ venue }) =>
                                                <option key={venue.id} value={venue.id}>{venue.name}</option>)}
                                        </select>
                                    </label>
                                    <label className="ui-field">בחירת {title}
                                        <select className="ui-input" disabled={!entry} value={slot.quoteId}
                                            onChange={(event) => updateSlot(index, { quoteId: event.target.value, rate: "", upgrades: [], filters: emptyRateFilters })}>
                                            <option value="">בחירת הצעה</option>
                                            {entry?.quotes.map((quote) => <option key={quote.id} value={quote.id}
                                                disabled={slots.some((other, position) => position !== index && other.quoteId === String(quote.id))}>
                                                {offerName(quote)} · #{quote.id} · {offerDate(quote.event_date)}{quote.is_archived ? " · ארכיון" : ""}
                                            </option>)}
                                        </select>
                                    </label>
                                    {offer && mode === "individual" && <RateFilterControls options={available} filters={filters}
                                        change={(value) => updateSlot(index, { filters: value, rate: "", upgrades: [] })} />}
                                    {offer && !matching.length && <p role="status">אין תעריף להצעה בתנאים שנבחרו.</p>}
                                    {matching.length > 0 && !eligible.length && <p role="status">התעריפים אינם מתאימים למספר האורחים.</p>}
                                    {eligible.length > 1 && !picked && <p role="status">יש כמה תעריפים מתאימים. בחרו תעריף להשוואה.</p>}
                                    {!!matching.length && <div className="venue-rate-matches" aria-label="תעריפים מתאימים">
                                        {matching.map((option) => {
                                            const result = estimate?.guests === guests ? estimate.venues[slot.venueId]?.find((row) =>
                                                row.quote_id === offer?.id && (row.variant_index === null ? "base" : String(row.variant_index)) === option.key) : undefined;
                                            return <article key={option.key} className="ui-panel venue-rate-match">
                                                <RateFacts option={option} result={result} />
                                                {eligible.length !== 1 && <button className="ui-button ui-button--secondary" type="button"
                                                    aria-pressed={picked?.key === option.key} disabled={!eligible.includes(option)}
                                                    onClick={() => updateSlot(index, { rate: option.key, upgrades: [] })}>
                                                    {picked?.key === option.key ? "התעריף נבחר" : "בחירת תעריף"}
                                                </button>}
                                            </article>;
                                        })}
                                    </div>}
                                    {offer?.service_items?.map((item, position) => item.status === "optional" && item.price != null
                                        && (item.unit === "fixed" || item.unit === "per_guest" || (item.unit === "per_unit" && item.quantity != null))
                                        && <label key={position}><input type="checkbox" checked={slot.upgrades.includes(position)}
                                            disabled={!tierAvailable(item, Math.max(offer.minimum_guests ?? 0, picked?.variant?.min_guests ?? 0) || null, guests)}
                                            onChange={(event) => updateSlot(index, { upgrades: event.target.checked
                                                ? [...slot.upgrades, position] : slot.upgrades.filter((value) => value !== position) })} />
                                            {item.name} · {formatVenueMoney(item.price)}</label>)}
                                    {slot.upgrades.length > 0 && <p>התוספות שנבחרו יחושבו בתוצאות ההשוואה.</p>}
                                    {index >= minQuotes && <button className="ui-button ui-button--text" type="button"
                                        onClick={() => { invalidate(); setSlots(slots.filter((_, position) => position !== index)); }}>
                                        הסרת {title}</button>}
                                </fieldset>;
                            })}
                        </div>
                        {slots.length < maxQuotes && slots.length < quoteCount && <button type="button" className="ui-button ui-button--text"
                            onClick={() => { invalidate(); setSlots([...slots, empty]); }}>הוספת הצעה להשוואה</button>}
                    </fieldset>
                    {invalid === "quotes" && <p className="ui-error" role="alert">בחרו בין 2 ל־4 הצעות שונות.</p>}
                    {rateError && <p className="ui-error" role="alert">בחרו תעריף מתאים לכל הצעה לפני ההשוואה.</p>}
                    <button type="submit" className="ui-button" disabled={loading}>השוו הצעות</button>
                    {loading && <p className="ui-status ui-status--loading" role="status">מחשבים את עלויות ההצעות…</p>}
                    {error && <p className="ui-error" role="alert">{error}</p>}
                </form>
            )}
            {result && exportScenario && <>
                <div className="venue-management-actions">
                    <VenueExportButton weddingId={weddingId} scenario={exportScenario} label="ייצוא השוואה לאקסל" />
                </div>
                <ComparisonResults result={result} entries={entries} />
            </>}
        </section>
    );
}
