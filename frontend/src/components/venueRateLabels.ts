export const rateDays = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const months = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

export type RateConditions = {
    label?: string; season?: string; weekdays?: number[] | string; event_date?: string | null;
    date_from?: string | null; date_to?: string | null; conditions?: string;
};

export function weekdayLabel(days: RateConditions["weekdays"]) {
    if (typeof days === "string") return days.trim();
    const groups: number[][] = [];
    for (const day of [...new Set((days ?? []).map((value) => (value + 1) % 7))].sort((a, b) => a - b)) {
        const last = groups.at(-1);
        if (last && day === last[last.length - 1] + 1) last.push(day);
        else groups.push([day]);
    }
    return groups.map((group) => group.length > 2 ? rateDays[group[0]] + "–" + rateDays[group[group.length - 1]]
        : group.map((day) => rateDays[day]).join(", ")).join(", ");
}

export function ratePeriod(rate: RateConditions) {
    const short = (value: string) => value.split("-").reverse().join("/");
    if (rate.event_date) return short(rate.event_date);
    if (!rate.date_from || !rate.date_to) return "";
    const [year, month, first] = rate.date_from.split("-").map(Number);
    const [endYear, endMonth, last] = rate.date_to.split("-").map(Number);
    if (year === endYear && first === 1 && last === new Date(Date.UTC(year, endMonth, 0)).getUTCDate()) {
        return months[month - 1] + (month === endMonth ? "" : "–" + months[endMonth - 1]) + " " + year;
    }
    return short(rate.date_from) + "–" + short(rate.date_to);
}

export const isGenericRateLabel = (label: string) => /^(?:חלופה|תעריף|variant|rate)(?:\s+\d+)?$/i.test(label.trim());

export function rateLabel(rate: RateConditions) {
    const derived = [rate.season?.trim(), ratePeriod(rate), weekdayLabel(rate.weekdays)].filter(Boolean).join(" · ");
    const name = rate.label?.trim();
    return derived || (name && !isGenericRateLabel(name) ? name : "")
        || rate.conditions?.trim() || "תעריף ללא תנאי מועד";
}
