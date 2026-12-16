import "../VenueRateSelector.css";
import { formatVenueMoney, type VenueRateResult } from "../api/venues";
import { pricingIssue } from "./venueOfferFields";
import { rateDays, rateLabel, ratePeriod } from "./venueRateLabels";

import { daysInPeriod, emptyRateFilters, matchesRate, optionDays, periodOptions, seasonOf, type RateFilters, type RateOption } from "./venueRateOptions";

export function RateFilterControls({ options, filters, change, shared = false }: {
    options: RateOption[]; filters: RateFilters; change: (filters: RateFilters) => void; shared?: boolean;
}) {
    const seasons = [...new Set(options.map(seasonOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
    const seasonal = options.filter((option) => matchesRate(option, { ...emptyRateFilters, season: filters.season }));
    const periods = periodOptions(seasonal, shared);
    const dated = seasonal.filter((option) => matchesRate(option, { ...filters, day: "" }));
    const days = new Set(dated.flatMap((option) => daysInPeriod(optionDays(option), filters.period)));
    const set = (next: Partial<RateFilters>) => change({ ...filters, ...next });
    return <div className="venue-rate-filters" dir="rtl">
        {(seasons.length > 0 || filters.season) && <fieldset className="ui-fieldset">
            <legend>עונה</legend>
            <div className="venue-rate-buttons">
                <button type="button" className="ui-button ui-button--secondary" aria-pressed={!filters.season}
                    onClick={() => set({ season: "", period: "", day: "" })}>כל העונות</button>
                {seasons.map((season) => <button type="button" key={season} className="ui-button ui-button--secondary"
                    aria-pressed={filters.season === season} onClick={() => set({ season, period: "", day: "" })}>{season}</button>)}
            </div>
        </fieldset>}
        {(periods.length > 0 || filters.period) && <label className="ui-field">חודש או טווח תאריכים
            <select className="ui-input" value={filters.period} onChange={(event) => set({ period: event.target.value, day: "" })}>
                <option value="">כל המועדים</option>
                {periods.map((period) => {
                    const [start, end] = period.split("|");
                    return <option key={period} value={period}>{ratePeriod(start === end ? { event_date: start } : { date_from: start, date_to: end })}</option>;
                })}
            </select>
        </label>}
        {(days.size > 0 || filters.day) && <fieldset className="ui-fieldset">
            <legend>יום מועדף</legend>
            <div className="venue-rate-buttons">
                <button type="button" className="ui-button ui-button--secondary" aria-pressed={!filters.day}
                    onClick={() => set({ day: "" })}>כל הימים</button>
                {rateDays.flatMap((label, index) => {
                    const day = (index + 6) % 7;
                    return days.has(day) ? [<button type="button" key={day} className="ui-button ui-button--secondary"
                        aria-pressed={filters.day === String(day)} onClick={() => set({ day: String(day) })}>{label}</button>] : [];
                })}
            </div>
        </fieldset>}
    </div>;
}

export function RateFacts({ option, result }: { option: RateOption; result?: VenueRateResult }) {
    const { quote, variant } = option;
    const minimum = Math.max(quote.minimum_guests ?? 0, variant?.min_guests ?? 0);
    const conditions = variant?.conditions || (!variant ? quote.pricing?.pricing_conditions : "");
    return <>
        <strong>{variant ? rateLabel(variant) : [quote.season, quote.event_date && ratePeriod({ event_date: quote.event_date })]
            .filter(Boolean).join(" · ") || "תעריף בסיס"}</strong>
        {variant?.label && !/^(?:חלופה|תעריף|variant|rate)(?:\s+\d+)?$/i.test(variant.label) && variant.label !== rateLabel(variant)
            && <span> · {variant.label}</span>}
        <p>{formatVenueMoney(variant ? variant.adult_price : quote.price_per_guest)} לאורח · מינימום {minimum || "לא ידוע"}
            {variant?.max_guests && <> · עד {variant.max_guests} אורחים</>}</p>
        {variant?.min_guests != null && variant.min_guests !== minimum && <p>מדרגת התעריף מתחילה ב־{variant.min_guests} אורחים.</p>}
        {conditions && <p>{conditions}</p>}
        {result && <>
            {result.below_minimum && <p>מספר האורחים נמוך מההתחייבות.</p>}
            <p>{!result.applicable ? "מחוץ למדרגת האורחים" : result.total_cost != null
                ? <>עלות משוערת · {formatVenueMoney(result.total_cost)}</>
                : <>אומדן חלקי · {formatVenueMoney(result.known_subtotal)}</>}</p>
            {result.issues.length > 0 && <p>{result.issues.map(pricingIssue).join(" · ")}</p>}
            {result.charges.filter((item) => item.applicability === "required" || item.applicability === "unknown").map((item, index) =>
                <p key={index}>{item.name} · {item.applicability === "unknown" ? "תחולה דורשת בירור" : formatVenueMoney(item.amount)}</p>)}
        </>}
        {quote.additional_costs != null && <p>תוספות מרוכזות · {formatVenueMoney(quote.additional_costs)}</p>}
    </>;
}
