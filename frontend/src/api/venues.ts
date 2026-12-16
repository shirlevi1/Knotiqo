import { saveXlsx, xlsxType } from "./xlsxDownload";
import { getCsrfToken } from "./csrf";

export const venueStatuses = {
    interested: "מתעניינים",
    meeting_scheduled: "נקבעה פגישה",
    quote_received: "התקבלה הצעה",
    booked: "הוזמן",
    rejected: "לא מתאים",
};
export type VenueStatus = keyof typeof venueStatuses;
export type VenueInput = {
    name: string; location: string; contact_name: string; phone: string; website: string;
    capacity: number | null; notes: string; status: VenueStatus; is_favorite: boolean;
};
export const offerStatuses = {
    draft: "טיוטה", received: "התקבלה", negotiating: "במשא ומתן", shortlisted: "ברשימה הקצרה",
    selected: "נבחרה", rejected: "נדחתה", expired: "פג תוקף",
};
export const serviceStatuses = { included: "כלול", extra_cost: "עלות חובה נפרדת", excluded: "לא כלול", optional: "בתוספת", unknown: "לא ידוע" };
export const serviceUnits = { fixed: "סכום קבוע", per_guest: "לאורח לחיוב", per_unit: "ליחידה", other: "אחר" };
export const serviceSources = { written_quote: "הצעה כתובה", contract: "חוזה", verbal: "בעל פה", user_note: "הערה אישית" };
export const vatModes = { unknown: "לא ידוע", included: "כלול", excluded: "לא כלול", not_applicable: "לא חל" };
export const certainties = {
    confirmed_written: "אושר בכתב", stated_verbally: "נאמר בעל פה", estimated: "משוער",
    needs_confirmation: "דורש אישור", not_applicable: "לא חל",
};
export type Certainty = keyof typeof certainties;
type GuestTier = { min_guests?: number; max_guests?: number };
export type OfferVariant = GuestTier & {
    season?: string;
    label: string; weekdays?: number[]; event_date?: string | null; date_from?: string | null; date_to?: string | null;
    adult_price?: string | null; child_price?: string | null; infant_price?: string | null;
    certainty?: Certainty; conditions?: string;
};
export type OfferQuestion = {
    question: string; category?: string; status: "open" | "answered" | "confirmed";
    answer?: string; notes?: string; updated_at?: string;
};
export type OfferService = GuestTier & {
    category: string; name: string; status: keyof typeof serviceStatuses;
    vat_treatment?: "inherit" | "gross" | "exempt"; quantity?: string | null; price?: string | null; unit?: keyof typeof serviceUnits;
    description?: string; conditions?: string; source?: keyof typeof serviceSources; confirmation_required?: boolean; certainty?: Certainty;
};
export type OfferInstallment = { label: string; amount?: string | null; due_date?: string | null; notes?: string; kind?: "deposit" | "installment"; certainty?: Certainty };
export type OfferPricing = {
    variants?: OfferVariant[]; certainty?: Certainty; infant_price?: string | null;
    fixed_fee?: string | null; discount?: string | null; minimum_charge?: string | null;
    child_price?: string | null; supplier_meal_price?: string | null; additional_guest_price?: string | null;
    overtime_price?: string | null; vat_mode?: keyof typeof vatModes; vat_rate?: string | null; pricing_conditions?: string;
};
export type OfferClause = {
    title: string; category?: string; certainty?: Certainty; source?: keyof typeof serviceSources;
    amount?: string | null; charge_percent?: string | null; deadline?: string | null; conditions?: string;
};
export type OfferTerms = Partial<Record<"conditions" | "cancellation" | "postponement" | "questions" | "outstanding" | "negotiations" | "force_majeure" | "guest_adjustment", string>> & {
    guarantee?: { amount?: string | null; due_date?: string | null; basis?: "unconfirmed" | "fixed" | "event_total";
        certainty?: Certainty; conditions?: string };
    quoted_weekday?: string;
    payment_conditions?: string;
    custom_fields?: { label: string; value?: string }[];
    open_questions?: OfferQuestion[];
    clauses?: OfferClause[];
};
export type QuoteInput = { title?: string; proposal_date?: string | null; expires_on?: string | null; season?: string;
    guest_count?: number | null; status?: keyof typeof offerStatuses; is_preferred?: boolean; is_archived?: boolean;
    pricing?: OfferPricing; service_items?: OfferService[]; installments?: OfferInstallment[]; terms?: OfferTerms;
    event_date: string | null; price_per_guest: string | null; minimum_guests: number | null;
    additional_costs: string | null; notes: string;
};
export type VenueImage = {
    id: number; image_url: string; source_url: string; alt_text: string;
    is_primary: boolean; sort_order: number; created_at: string;
};
export type ImageCandidate = Pick<VenueImage, "image_url" | "source_url" | "alt_text">;
export type VenuePreview = {
    preview_token: string;
    expires_in: number;
    metadata: {
        source_url: string; name: string; description: string; address: string;
        phone: string; images: ImageCandidate[];
    };
};
export type Venue = VenueInput & {
    id: number; description: string; images: VenueImage[]; created_at: string; updated_at: string;
};
export type VenueQuote = QuoteInput & { id: number; created_at: string; updated_at: string };
export type ComparedQuote = QuoteInput & {
    quote_id: number; venue_id: number; venue_name: string; billable_guests: number | null;
    meals_cost: string | null; total_cost: string | null; difference_from_cheapest: string | null; pricing_issues?: string[]; known_subtotal?: string | null; rate_label?: string; estimated?: boolean;
    price_breakdown?: Partial<Record<"fixed_fee" | "minimum_charge" | "discount" | "extras_before_vat" | "tax_final_extras" | "vat_added", string | null>>;
};
export type VenueRateResult = {
    quote_id: number; variant_index: number | null; minimum_guests: number | null; below_minimum: boolean;
    price_per_guest: string | null; applicable: boolean; estimated: boolean; issues: string[];
    total_cost: string | null; known_subtotal: string | null; effective_cost: string | null; difference: string | null;
    charges: { name: string; applicability: "required" | "outside" | "unknown" | "optional" | "included" | "excluded"; amount: string | null }[];
};
export type VenueRateComparison = { expected_guests: number | null; rates: VenueRateResult[] };
export type VenueComparison = {
    expected_guests: number; comparisons: ComparedQuote[];
    cheapest_quote_id: number | null; cheapest_quote_label: "Lowest known calculated cost";
};

export class VenueApiError extends Error {
    readonly fields: string[];
    readonly code?: string;
    constructor(message: string, fields: string[] = [], code?: string) {
        super(message);
        this.fields = fields;
        this.code = code;
    }
}

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function resource(value: unknown): value is Record<string, unknown> {
    return record(value) && Number.isSafeInteger(value.id) && Number(value.id) > 0
        && typeof value.created_at === "string" && typeof value.updated_at === "string";
}
function isCandidate(value: unknown): value is ImageCandidate {
    return record(value) && typeof value.image_url === "string"
        && /^https?:\/\//i.test(value.image_url)
        && typeof value.source_url === "string" && typeof value.alt_text === "string";
}
function isImage(value: unknown): value is VenueImage {
    return record(value) && Number.isSafeInteger(value.id) && Number(value.id) > 0
        && Number.isSafeInteger(value.sort_order) && Number(value.sort_order) >= 0
        && typeof value.is_primary === "boolean" && typeof value.created_at === "string" && isCandidate(value);
}
function isPreview(value: unknown): value is VenuePreview {
    if (!record(value) || typeof value.preview_token !== "string" || !/^[\w-]{43}$/.test(value.preview_token)
        || !Number.isSafeInteger(value.expires_in) || Number(value.expires_in) <= 0 || !record(value.metadata)) return false;
    const metadata = value.metadata;
    return ["source_url", "name", "description", "address", "phone"].every((key) => typeof metadata[key] === "string")
        && Array.isArray(metadata.images) && metadata.images.every(isCandidate);
}
function isVenue(value: unknown): value is Venue {
    return resource(value)
        && ["name", "description", "location", "contact_name", "phone", "website", "notes"].every((key) => typeof value[key] === "string")
        && Array.isArray(value.images) && value.images.every(isImage)
        && (value.capacity === null || (Number.isInteger(value.capacity) && Number(value.capacity) > 0))
        && typeof value.status === "string" && Object.hasOwn(venueStatuses, value.status)
        && typeof value.is_favorite === "boolean";
}
function nullableMoney(value: unknown) {
    return value === null || (typeof value === "string" && /^\d+\.\d{2}$/.test(value));
}

function positiveCount(value: unknown) {
    return Number.isSafeInteger(value) && Number(value) > 0;
}

function isQuote(value: unknown): value is VenueQuote {
    return resource(value)
        && (value.event_date === null || (typeof value.event_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.event_date)))
        && nullableMoney(value.price_per_guest) && nullableMoney(value.additional_costs)
        && (value.minimum_guests === null || positiveCount(value.minimum_guests))
        && (value.pricing === undefined || record(value.pricing))
        && (value.terms === undefined || record(value.terms))
        && (value.service_items === undefined || Array.isArray(value.service_items))
        && (value.installments === undefined || Array.isArray(value.installments))
        && typeof value.notes === "string";
}

function isComparedQuote(value: unknown): value is ComparedQuote {
    return record(value)
        && ["quote_id", "venue_id"].every((key) => positiveCount(value[key]))
        && ["minimum_guests", "billable_guests"].every((key) => value[key] === null || positiveCount(value[key]))
        && (value.event_date === null || (typeof value.event_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.event_date)))
        && ["price_per_guest", "meals_cost", "additional_costs", "total_cost", "difference_from_cheapest"].every((key) =>
            nullableMoney(value[key]))
        && typeof value.venue_name === "string" && typeof value.notes === "string";
}

function isComparison(value: unknown): value is VenueComparison {
    return record(value) && Number.isSafeInteger(value.expected_guests) && Number(value.expected_guests) > 0
        && value.cheapest_quote_label === "Lowest known calculated cost"
        && Array.isArray(value.comparisons) && value.comparisons.length >= 2 && value.comparisons.length <= 4
        && value.comparisons.every(isComparedQuote) && value.cheapest_quote_id === (value.comparisons[0].total_cost === null ? null : value.comparisons[0].quote_id);
}

const mediaErrors: Record<string, string> = {
    invalid_preview: "תוקף התצוגה המקדימה פג או שהיא אינה זמינה. בקשו תצוגה חדשה ובחרו שוב תמונות.",
    preview_rate_limited: "בוצעו יותר מדי ניסיונות ייבוא. המתינו רגע ונסו שוב.",
    invalid_url: "הזינו כתובת אתר תקינה שמתחילה ב־https:// או ב־http://.",
    blocked_destination: "אפשר לייבא רק מאתר ציבורי זמין.",
    inaccessible_website: "לא הצלחנו להגיע לאתר האולם. בדקו את הכתובת ונסו שוב.",
    timeout: "אתר האולם לא הגיב בזמן. נסו שוב מאוחר יותר.",
    missing_metadata: "לא נמצאו באתר פרטי אולם או תמונות לייבוא.",
    unsupported_response: "לא ניתן לייבא פרטים מהעמוד הזה.",
    response_too_large: "עמוד האתר גדול מדי לייבוא. נסו כתובת של עמוד אחר באתר.",
    too_many_redirects: "האתר מפנה בין יותר מדי כתובות. נסו כתובת אחרת.",
    preview_unavailable: "שירות הייבוא אינו זמין כרגע. נסו שוב מאוחר יותר.",
    unverified_image: "לא ניתן לאמת את התמונות שנבחרו. בקשו תצוגה מקדימה חדשה.",
    image_conflict: "גלריית האולם השתנתה. נסו שוב.",
};

async function fetchVenue(url: string, signal: AbortSignal, method: string, body?: unknown) {
    const options = { credentials: "same-origin", signal, cache: "no-store" } as const;
    const headers: Record<string, string> = {};
    if (method !== "GET") {
        const csrf = await fetch("/api/auth/csrf/", options);
        const token = getCsrfToken();
        if (!csrf.ok || !token) throw new VenueApiError("לא ניתן לאמת את הבקשה. רעננו את העמוד והתחברו שוב במידת הצורך.");
        headers["X-CSRFToken"] = token;
        headers["Content-Type"] = "application/json";
    }
    return fetch(url, {
        ...options, method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
}

async function request(url: string, signal: AbortSignal, method = "GET", body?: unknown, media = false) {
    return readResponse(await fetchVenue(url, signal, method, body), media);
}

async function readResponse(response: Response, media = false): Promise<unknown> {
    if (response.status === 204) return null;
    const data: unknown = await response.json().catch(() => null);
    if (media && !response.ok) {
        const code = record(data) && record(data.error) && typeof data.error.code === "string" ? data.error.code : "";
        if (Object.hasOwn(mediaErrors, code)) throw new VenueApiError(mediaErrors[code], [], code);
        if (response.status === 429) throw new VenueApiError(mediaErrors.preview_rate_limited);
        if (response.status === 404) throw new VenueApiError("האולם או התמונה אינם זמינים בחתונה הזו.");
    }
    if (response.status === 422 && record(data) && record(data.error)) {
        if (data.error.code === "empty_export") throw new VenueApiError("אין הצעות מחיר לייצוא.");
        if (data.error.code === "export_limit") throw new VenueApiError("הייצוא חורג ממגבלות Excel. נסו לייצא אולם אחד או הצעה אחת.");
    }
    if (response.status === 400) {
        if (record(data) && Object.hasOwn(data, "revisions")) {
            throw new VenueApiError("אחת ההצעות עודכנה. חזרו לרשימת האולמות, רעננו אותה ונסו שוב.");
        }
        throw new VenueApiError("בדקו את השדות המסומנים ונסו שוב.", record(data) ? Object.keys(data) : []);
    }
    if (response.status === 401 || response.status === 403) {
        throw new VenueApiError("לא ניתן לאמת את הבקשה. רעננו את העמוד והתחברו שוב במידת הצורך.");
    }
    if (response.status === 404) throw new VenueApiError("האולם או ההצעה אינם זמינים בחתונה הזו. רעננו את הרשימה.", [], "not_found");
    if (!response.ok) throw new VenueApiError("לא הצלחנו להשלים את הבקשה. נסו שוב בעוד רגע.");
    return data;
}

function checked<T>(value: unknown, guard: (value: unknown) => value is T): T {
    if (!guard(value)) throw new VenueApiError("התקבלה תשובה לא תקינה מהשרת. רעננו את הרשימה.");
    return value;
}
function list<T>(value: unknown, guard: (value: unknown) => value is T): T[] {
    if (!Array.isArray(value)) throw new VenueApiError("התקבלה תשובה לא תקינה מהשרת.");
    return value.map((item) => checked(item, guard));
}

export type ComparisonScenario = {
    expected_guests: number; quote_ids: number[];
    upgrades?: Record<string, number[]>; variants?: Record<string, number | null>; rate_scenario?: boolean; revisions?: Record<string, string>;
};

async function downloadXlsx(url: string, signal: AbortSignal, scenario?: ComparisonScenario) {
    const response = await fetchVenue(url, signal, scenario ? "POST" : "GET", scenario);
    if (!response.ok) await readResponse(response);
    if (response.headers.get("Content-Type")?.split(";")[0] !== xlsxType) {
        throw new VenueApiError("השרת לא החזיר קובץ Excel תקין.");
    }
    await saveXlsx(response, scenario ? "Knotiqo_Venue_Comparison.xlsx" : "Knotiqo_Venue_Offers.xlsx", signal);
}

export function venuesApi(weddingId: number) {
    const base = `/api/weddings/${weddingId}/venues/`;
    const quoteBase = (venueId: number) => `${base}${venueId}/quotes/`;
    return {
        compareRates: async (venueId: number, guests: string, signal: AbortSignal) => {
            const query = guests ? `?guests=${encodeURIComponent(guests)}` : "";
            const data = await request(`${base}${venueId}/rates/${query}`, signal);
            if (!record(data) || !Array.isArray(data.rates)
                || (data.expected_guests !== null && !Number.isSafeInteger(data.expected_guests))) {
                throw new VenueApiError("לא התקבלה תוצאת תמחור תקינה.");
            }
            return data as VenueRateComparison;
        },
        offerTemplateUrl: base + "offers/template/",
        async list(signal: AbortSignal) { return list(await request(base, signal), isVenue); },
        async compare(scenario: ComparisonScenario, signal: AbortSignal) {
            const { expected_guests, quote_ids } = scenario;
            const result = checked(await request(base + "compare/", signal, "POST", scenario), isComparison);
            const returned = new Set(result.comparisons.map(({ quote_id }) => quote_id));
            if (result.expected_guests !== expected_guests || returned.size !== quote_ids.length
                || result.comparisons.length !== quote_ids.length || quote_ids.some((id) => !returned.has(id))) {
                throw new VenueApiError("תוצאות ההשוואה אינן תואמות לבחירה. נסו שוב.");
            }
            return result;
        },
        downloadOffers(signal: AbortSignal, venueId?: number, quoteId?: number) {
            const url = venueId == null ? base + "offers/export/" :
                quoteBase(venueId) + (quoteId == null ? "" : quoteId + "/") + "export/";
            return downloadXlsx(url, signal);
        },
        downloadComparison(scenario: ComparisonScenario, signal: AbortSignal) {
            return downloadXlsx(base + "compare/export/", signal, scenario);
        },
        async detail(venueId: number, signal: AbortSignal) {
            return checked(await request(`${base}${venueId}/`, signal), isVenue);
        },
        async preview(venueId: number, website: string | undefined, signal: AbortSignal) {
            return checked(await request(`${base}${venueId}/metadata-preview/`,
                signal, "POST", website ? { website } : {}, true), isPreview);
        },
        async saveImages(venueId: number, token: string, urls: string[], signal: AbortSignal) {
            const payload = { preview_token: token, images: urls.map((image_url) => ({ image_url })) };
            const result = await request(`${base}${venueId}/images/`, signal, "POST", payload, true);
            return list(record(result) ? result.images : null, isImage);
        },
        async removeImage(venueId: number, id: number, signal: AbortSignal) {
            await request(`${base}${venueId}/images/${id}/`, signal, "DELETE", undefined, true);
        },
        async save(input: VenueInput | Partial<VenueInput>, signal: AbortSignal, id?: number) {
            return checked(await request(id ? `${base}${id}/` : base, signal, id ? "PATCH" : "POST", input), isVenue);
        },
        async remove(id: number, signal: AbortSignal) { await request(`${base}${id}/`, signal, "DELETE"); },
        async quotes(venueId: number, signal: AbortSignal) {
            return list(await request(quoteBase(venueId), signal), isQuote);
        },
        async saveQuote(venueId: number, input: Partial<QuoteInput>, signal: AbortSignal, id?: number) {
            return checked(await request(id ? `${quoteBase(venueId)}${id}/` : quoteBase(venueId),
                signal, id ? "PATCH" : "POST", input), isQuote);
        },
        async duplicateQuote(venueId: number, id: number, signal: AbortSignal) {
            return checked(await request(quoteBase(venueId) + id + "/duplicate/", signal, "POST"), isQuote);
        },
        async removeQuote(venueId: number, id: number, signal: AbortSignal) {
            await request(`${quoteBase(venueId)}${id}/`, signal, "DELETE");
        },
    };
}

const ils = new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS" });
export function formatVenueMoney(amount: string | null | undefined): string {
    if (amount == null) return "לא ידוע";
    const [whole, cents] = amount.split(".");
    return ils.formatToParts(BigInt(whole)).map((part) => part.type === "fraction" ? cents : part.value).join("");
}
