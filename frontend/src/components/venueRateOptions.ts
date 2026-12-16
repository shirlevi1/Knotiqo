import type { OfferVariant, VenueQuote } from "../api/venues";

export type RateFilters = { season: string; period: string; day: string };
export const emptyRateFilters: RateFilters = { season: "", period: "", day: "" };
export type RateOption = { key: string; quote: VenueQuote; variant?: OfferVariant };

export function rateOptions(quote: VenueQuote): RateOption[] {
    const variants = (quote.pricing?.variants ?? []).map((variant, index) => ({ key: String(index), quote, variant }));
    const base = quote.price_per_guest != null || !variants.length ? [{ key: "base", quote }] : [];
    return [...variants, ...base];
}

function dates({ quote, variant }: RateOption) {
    const date = variant ? variant.event_date : quote.event_date;
    const start = date || variant?.date_from;
    const end = date || variant?.date_to;
    return start && end ? [start, end] as const : undefined;
}

export function seasonOf({ quote, variant }: RateOption) {
    return (variant ? variant.season : quote.season)?.trim() ?? "";
}

export function optionDays(option: RateOption) {
    const date = option.variant ? option.variant.event_date : option.quote.event_date;
    if (date) {
        const day = (new Date(date + "T00:00:00Z").getUTCDay() + 6) % 7;
        return !option.variant?.weekdays?.length || option.variant.weekdays.includes(day) ? [day] : [];
    }
    const explicit = option.variant?.weekdays ?? [];
    const bounds = dates(option);
    if (bounds) {
        return daysInPeriod(explicit.length ? explicit : [0, 1, 2, 3, 4, 5, 6], bounds.join("|"));
    }
    return explicit;
}

export function matchesRate(option: RateOption, filters: RateFilters) {
    if (filters.season && seasonOf(option) !== filters.season) return false;
    if (filters.period) {
        const [start, end] = filters.period.split("|");
        const stored = dates(option);
        if (!stored || start < stored[0] || end > stored[1]) return false;
    }
    return !filters.day || optionDays(option).includes(Number(filters.day));
}

export function daysInPeriod(days: number[], period: string) {
    if (!period) return days;
    const [start, end] = period.split("|").map((value) => Date.parse(value + "T00:00:00Z"));
    const length = (end - start) / 86400000 + 1;
    if (length >= 7) return days;
    const first = (new Date(start).getUTCDay() + 6) % 7;
    return days.filter((day) => (day - first + 7) % 7 < length);
}

export function periodOptions(options: RateOption[], shared: boolean) {
    const periods = new Set(options.flatMap((option) => {
        const bounds = dates(option);
        return bounds ? [bounds.join("|")] : [];
    }));
    if (shared) {
        // Also offer the exact overlap when saved date ranges have different boundaries.
        const ranges = [...periods].map((period) => period.split("|"));
        for (const [index, [start, end]] of ranges.entries()) {
            for (const [otherStart, otherEnd] of ranges.slice(index + 1)) {
                const first = start > otherStart ? start : otherStart;
                const last = end < otherEnd ? end : otherEnd;
                if (first <= last) periods.add(first + "|" + last);
            }
        }
    }
    return [...periods].sort();
}

export function eligibleRate(option: RateOption, guests: string) {
    const expected = Number(guests);
    const billable = Math.max(expected || 0, option.quote.minimum_guests ?? 0, option.variant?.min_guests ?? 0);
    return !option.variant?.max_guests || billable <= option.variant.max_guests;
}

export function matchingOptions(options: RateOption[], filters: RateFilters) {
    return options.filter((option) => matchesRate(option, filters)
        && (!filters.day || daysInPeriod(optionDays(option), filters.period).includes(Number(filters.day))));
}

