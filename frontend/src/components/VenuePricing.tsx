import { useEffect, useRef, useState } from "react";
import { formatVenueMoney, serviceStatuses, serviceUnits, venuesApi, type OfferVariant, type VenueQuote, type VenueRateComparison } from "../api/venues";
import { offerName, pricingIssue } from "./venueOfferFields";
import { rateLabel, ratePeriod } from "./venueRateLabels";
import { emptyRateFilters, matchingOptions, optionDays, rateOptions } from "./venueRateOptions";
import { RateFacts, RateFilterControls } from "./VenueRateSelector";

const chargeLabels = {
    required: "חיוב חל", outside: "מחוץ למדרגת האורחים", unknown: "התחולה או החיוב דורשים בירור",
    optional: "רשות", included: "כלול", excluded: "לא כלול",
};

function firstDay(option: ReturnType<typeof rateOptions>[number]) {
    return Math.min(7, ...optionDays(option).map((day) => (day + 1) % 7));
}

function minimumFor(quote: VenueQuote, index: number | null) {
    const rateMinimum = index === null ? undefined : quote.pricing?.variants?.[index]?.min_guests;
    return Math.max(rateMinimum ?? 0, quote.minimum_guests ?? 0) || null;
}

export default function VenuePricing({ weddingId, venueId, quotes, edit }: {
    weddingId: number; venueId: number; quotes: VenueQuote[]; edit: (quote: VenueQuote) => void;
}) {
    const [open, setOpen] = useState(false);
    const [result, setResult] = useState<VenueRateComparison>();
    const [guests, setGuests] = useState("");
    const [proposal, setProposal] = useState("");
    const [filters, setFilters] = useState(emptyRateFilters);
    const [priceLimit, setPriceLimit] = useState("");
    const [totalLimit, setTotalLimit] = useState("");
    const [sort, setSort] = useState("total");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const action = useRef<AbortController>(null);

    useEffect(() => () => action.current?.abort(), []);

    async function compare(expected: string) {
        action.current?.abort();
        const controller = new AbortController();
        action.current = controller;
        setError("");
        setResult(undefined);
        setLoading(true);
        try {
            const data = await venuesApi(weddingId).compareRates(venueId, expected, controller.signal);
            if (!controller.signal.aborted) {
                setResult(data);
                if (!expected && data.expected_guests !== null) setGuests(String(data.expected_guests));
            }
        } catch (error) {
            if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "טעינת התעריפים נכשלה.");
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }

    const active = quotes.filter((quote) => !quote.is_archived);
    const proposals = new Map(active.map((quote) => [quote.id, quote]));
    const available = active.filter((quote) => !proposal || proposal === String(quote.id)).flatMap(rateOptions);
    const candidates = matchingOptions(available, filters);
    const matching = new Set(candidates.map((option) => `${option.quote.id}:${option.key}`));
    const rows = (result?.rates ?? []).flatMap((row) => {
        const quote = proposals.get(row.quote_id);
        if (!quote) return [];
        const variant = row.variant_index === null ? undefined : quote.pricing?.variants?.[row.variant_index];
        return [{ row, quote, variant, season: variant?.season || (variant ? "" : quote.season) || "" }];
    }).filter(({ row }) =>
        matching.has(`${row.quote_id}:${row.variant_index ?? "base"}`)
        && (!priceLimit || row.price_per_guest !== null && Number(row.price_per_guest) <= Number(priceLimit))
        && (!totalLimit || row.total_cost !== null && Number(row.total_cost) <= Number(totalLimit)))
        .sort((a, b) => {
            if (sort === "season") return a.season.localeCompare(b.season, "he");
            if (sort === "day") return firstDay({ quote: a.quote, variant: a.variant, key: "" }) - firstDay({ quote: b.quote, variant: b.variant, key: "" });
            const field = sort === "price" ? "price_per_guest" : "total_cost";
            if (a.row[field] === null) return b.row[field] === null ? 0 : 1;
            return b.row[field] === null ? -1 : Number(a.row[field]) - Number(b.row[field]);
        });

    return <section className="offer-section venue-pricing" aria-label="תמחור האולם" dir="rtl">
        <h3>תמחור האולם</h3>
        {active.map((quote) => {
            const groups = new Map<string, { rate: OfferVariant; index: number }[]>();
            const variants = quote.pricing?.variants ?? [];
            for (const [index, rate] of variants.entries()) {
                const heading = [rate.season, ratePeriod(rate)].filter(Boolean).join(" · ") || "ללא עונה או טווח תאריכים";
                const group = groups.get(heading) ?? [];
                group.push({ rate, index });
                groups.set(heading, group);
            }
            return <details className="offer-section" key={quote.id}>
                <summary><bdi>{offerName(quote)}</bdi> · #{quote.id}</summary>
                {(quote.price_per_guest != null || !variants.length) && <p>תעריף בסיס · {formatVenueMoney(quote.price_per_guest)}
                    {" · "}מינימום {quote.minimum_guests ?? "לא ידוע"}</p>}
                {[...groups].map(([heading, rates]) => <section key={heading}>
                    <h5>{heading}</h5>
                    <ul>{rates.map(({ rate, index }) => <li key={index}>
                        {rateLabel(rate)} · {formatVenueMoney(rate.adult_price)} לאורח · מינימום {minimumFor(quote, index) ?? "לא ידוע"}
                        {rate.max_guests && ` · עד ${rate.max_guests} אורחים`}{rate.conditions && <> · {rate.conditions}</>}
                    </li>)}</ul>
                </section>)}
                <p>סכום תוספות מרוכז לכל ההצעה · {formatVenueMoney(quote.additional_costs)}</p>
                {quote.pricing?.fixed_fee != null && <p>דמי אולם לכל ההצעה · {formatVenueMoney(quote.pricing.fixed_fee)}</p>}
                {quote.service_items?.filter((item) => item.status !== "included" && item.status !== "excluded").map((item, index) =>
                    <p key={index}>{item.name} · {formatVenueMoney(item.price)} {item.unit && serviceUnits[item.unit]} · {serviceStatuses[item.status]} · {
                        item.conditions ? item.conditions : item.min_guests || item.max_guests
                            ? [item.min_guests && `מ־${item.min_guests} אורחים`, item.max_guests && `עד ${item.max_guests} אורחים`].filter(Boolean).join(" · ")
                            : item.status === "unknown" ? "תחולה לא ידועה" : "לכל ההצעה"
                    }</p>)}
                <button className="ui-button ui-button--secondary" type="button" onClick={() => edit(quote)}>עריכת תעריפים בהצעה</button>
            </details>;
        })}
        {!open && <button type="button" className="ui-button ui-button--secondary" onClick={() => {
            setOpen(true); void compare("");
        }}>השוואת תעריפים באולם</button>}
        {open && <>
            <form onSubmit={(event) => { event.preventDefault(); void compare(guests); }}>
                <label className="ui-field">מספר אורחים צפוי<input className="ui-input" type="number" min="1"
                    max="999999999" required disabled={loading} value={guests} onChange={(event) => { setGuests(event.target.value); setResult(undefined); }} /></label>
                <button className="ui-button" type="submit" disabled={loading}>חישוב תעריפים</button>
            </form>
            {loading && <p role="status">מחשבים תעריפים…</p>}
            {error && <p role="alert" className="ui-error">{error}</p>}
            {result?.expected_guests === null && <p>הזינו מספר אורחים להשוואה.</p>}
            {active.length > 1 && <label className="ui-field">הצעת מחיר
                <select className="ui-input" value={proposal} onChange={(event) => {
                    setProposal(event.target.value); setFilters(emptyRateFilters);
                }}>
                    <option value="">כל ההצעות</option>
                    {active.map((quote) => <option key={quote.id} value={quote.id}>{offerName(quote)} · #{quote.id}</option>)}
                </select>
            </label>}
            <RateFilterControls options={available} filters={filters} change={setFilters} />
            {!result?.expected_guests && candidates.length > 0 && <div className="venue-rate-matches" aria-label="תעריפים מתאימים">
                {candidates.map((option) => <article className="ui-panel venue-rate-match" key={`${option.quote.id}:${option.key}`}>
                    <p>{offerName(option.quote)} · #{option.quote.id}</p>
                    <RateFacts option={option} />
                </article>)}
            </div>}
            {!result?.expected_guests && !candidates.length && <p>אין תעריפים שמתאימים לסינון.</p>}
            {result?.expected_guests && <>
                <div className="venue-management-fields">
                    <label className="ui-field">עד מחיר לאורח<input className="ui-input" type="number" min="0" value={priceLimit} onChange={(event) => setPriceLimit(event.target.value)} /></label>
                    <label className="ui-field">עד עלות כוללת<input className="ui-input" type="number" min="0" value={totalLimit} onChange={(event) => setTotalLimit(event.target.value)} /></label>
                    <label className="ui-field">מיון תעריפים<select className="ui-input" value={sort} onChange={(event) => setSort(event.target.value)}>
                        <option value="total">עלות כוללת</option><option value="price">מחיר לאורח</option>
                        <option value="season">עונה</option><option value="day">יום בשבוע</option>
                    </select></label>
                </div>
                {!rows.length && <p>אין תעריפים שמתאימים לסינון.</p>}
                <ul className="venue-quote-list">{rows.map(({ row, quote, variant }) => <li className="ui-panel" key={`${quote.id}:${row.variant_index}`}>
                    <h5>{offerName(quote)} · #{quote.id} · {variant ? rateLabel(variant) : "תעריף בסיס"}</h5>
                    <p>מחיר לאורח {formatVenueMoney(row.price_per_guest)} · מינימום {row.minimum_guests ?? "לא ידוע"}</p>
                    {row.below_minimum && <p className="ui-status">מספר האורחים נמוך מהמינימום. החישוב מבוסס על ההתחייבות.</p>}
                    {!row.applicable ? <p>התעריף מחוץ למדרגת האורחים.</p> : <>
                        <p>{row.total_cost !== null ? (row.estimated ? "אומדן מלא" : "עלות לפי ההצעה") : "אומדן חלקי"} · {
                            formatVenueMoney(row.total_cost ?? row.known_subtotal)
                        }</p>
                        {row.total_cost !== null && <p>עלות אפקטיבית לאורח צפוי {formatVenueMoney(row.effective_cost)} · הפרש מהתעריף הזול ביותר {formatVenueMoney(row.difference)}</p>}
                        <p>תוספות מרוכזות {formatVenueMoney(quote.additional_costs)}
                            {quote.pricing?.fixed_fee != null && <> · דמי אולם {formatVenueMoney(quote.pricing.fixed_fee)}</>}
                        </p>
                        {row.issues.length > 0 && <p>{row.issues.map(pricingIssue).join(" · ")}</p>}
                        {row.charges.filter(({ applicability }) => applicability !== "included" && applicability !== "excluded")
                            .map((charge, index) => <p key={index}>{charge.name} · {chargeLabels[charge.applicability]}
                                {charge.applicability === "required" && <> · {formatVenueMoney(charge.amount)}</>}</p>)}
                    </>}
                </li>)}</ul>
            </>}
        </>}
    </section>;
}
