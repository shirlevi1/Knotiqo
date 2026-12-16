import { getCsrfToken } from "./csrf";

export type ImportColumn = { id: string; label: string };
export type ImportSheet = { name: string; columns: ImportColumn[]; suggested: Record<string, string>; wide: boolean };
export type Inspection = { official: boolean; worksheets: ImportSheet[] };
export type ImportConfig = {
    sheet: string;
    layout: "offers" | "rates" | "wide";
    mapping: Record<string, string>;
    unmapped: "ignore" | "notes" | "custom";
    venue_matches?: Record<string, number>;
};
export type Source = { sheet: string; row: number; column?: string };
type Action = "skip" | "create" | "match" | "update";
type ImportRecord = {
    key: string;
    source: Source;
    choices: Action[];
    default: Action;
    matches: { id: number; title?: string; location?: string }[];
};
export type ImportOffer = ImportRecord & {
    data: {
        title?: string; event_date?: string; proposal_date?: string; minimum_guests?: number; season?: string;
        price_per_guest?: string; additional_costs?: string; notes?: string;
        pricing?: { variants?: { label: string; adult_price?: string; season?: string; weekdays?: number[]; date_from?: string; date_to?: string; event_date?: string; conditions?: string; min_guests?: number; max_guests?: number }[] };
        service_items?: { name: string; category: string; status: string; price?: string }[];
        installments?: { label: string; amount?: string }[];
        terms?: {
            clauses?: { title: string; conditions?: string }[];
            guarantee?: { conditions?: string };
            open_questions?: { question: string }[];
            custom_fields?: { label: string; value?: string }[];
        };
    };
    exact: boolean;
    duplicate_rates: number;
    overlapping_rates: boolean;
    detail_sources: Record<string, Source[]>;
    details?: { key: string; path: string; index: number; source: Source; label: string }[];
};
export type ImportVenue = ImportRecord & {
    data: { name: string; location?: string };
    matched_id?: number;
    offers: ImportOffer[];
};
export type ImportPreview = {
    token: string;
    venues: ImportVenue[];
    issues: (Source & { code: string; field?: string; venue_key?: string; offer_key?: string | null; detail_key?: string })[];
    skipped_sheets: string[];
    skipped_fields: string[];
};
export type ImportDecisions = { venues: Record<string, Action>; offers: Record<string, Action>; details: string[] };
export type ImportResult = { venues_created: number; offers_created: number; offers_updated: number };

const messages: Record<string, string> = {
    ai_sheet: "בחרו גיליונות של הצעות מחיר ואשרו שליחה ל־Google Gemini.",
    ai_limit: "הגיליון גדול מדי לניתוח או שמכסת הניתוחים מוצתה. אפשר לבחור פחות גיליונות או להשתמש בייבוא רגיל.",
    ai_config: "החיבור ל־Gemini עדיין אינו מוגדר. פנו למנהלי המערכת או המשיכו בייבוא רגיל.",
    ai_auth: "Gemini דחה את פרטי הגישה. פנו למנהלי המערכת או המשיכו בייבוא רגיל.",
    ai_model: "מודל Gemini שהוגדר אינו זמין לחשבון. פנו למנהלי המערכת או המשיכו בייבוא רגיל.",
    ai_quota: "מכסת הבקשות של Gemini מוצתה כרגע. נסו שוב מאוחר יותר או המשיכו בייבוא רגיל.",
    ai_timeout: "ניתוח הגיליון חרג מזמן ההמתנה. נסו שוב עם פחות גיליונות או המשיכו בייבוא רגיל.",
    ai_network: "השרת לא הצליח להתחבר ל־Gemini. נסו שוב בעוד רגע או המשיכו בייבוא רגיל.",
    ai_provider: "Gemini לא הצליח להשלים את הניתוח. נסו שוב בעוד רגע או המשיכו בייבוא רגיל.",
    ai_invalid_output: "לא התקבל מבנה תקין מהניתוח. נסו גיליון מצומצם יותר או ייבוא רגיל.",
    ai_review: "בדקו את הרשומות והמזהים לפני הכנת התצוגה המקדימה.",
    request_size: "הקובץ גדול מדי. אפשר להעלות עד 2 MB.",
    file_size: "יש לבחור קובץ XLSX שגודלו עד 2 MB.",
    unsupported_file: "יש לבחור קובץ XLSX.",
    unsupported_workbook: "הקובץ מכיל רכיבים שאינם נתמכים, כגון פקודות מאקרו או קישורים חיצוניים.",
    invalid_workbook: "לא ניתן לקרוא את חוברת העבודה.",
    template_version: "גרסת התבנית אינה נתמכת. הורידו תבנית חדשה.",
    stale_preview: "התצוגה המקדימה פגה או שנתוני האולמות השתנו. הכינו תצוגה מקדימה חדשה.",
    invalid_mapping: "בחרו עמודות נפרדות לשם האולם ולמחיר המנה. במצב חלופות מחיר נדרש גם מזהה הצעה.",
    ambiguous_matrix: "מבנה הטבלה אינו חד משמעי. אפשר לבחור גיליון אחר או להעביר את הנתונים לתבנית.",
    empty_import: "אין בגיליון רשומות לייבוא.",
    workbook_sheet_limit: "יש לצמצם את החוברת לעד שמונה גיליונות.",
    workbook_row_limit: "יש לצמצם כל גיליון לעד 500 שורות נתונים.",
    workbook_column_limit: "יש לצמצם את הגיליון לעד 32 עמודות.",
};

const path = (wedding: number) => `/api/weddings/${wedding}/venues/offers/`;

export async function venueImport<T>(wedding: number, step: "inspect" | "preview" | "confirm" | "ai/analyze" | "ai/preview" | "ai/confirm",
    file: File, signal: AbortSignal, options: Record<string, unknown> = {}): Promise<T> {
    const csrf = await fetch("/api/auth/csrf/", { signal, credentials: "same-origin" });
    const token = getCsrfToken();
    if (!csrf.ok || !token) throw new Error("יש להתחבר מחדש כדי לייבא הצעות.");
    const body = new FormData();
    if (step !== "ai/preview" && step !== "ai/confirm") body.set("workbook", file);
    for (const [key, value] of Object.entries(options)) {
        body.set(key, typeof value === "string" ? value : JSON.stringify(value));
    }
    const response = await fetch(path(wedding) + "import/" + step + "/", {
        method: "POST", body, signal, credentials: "same-origin", headers: { "X-CSRFToken": token },
    });
    const result = await response.json().catch(() => null);
    if (response.ok && result && typeof result === "object") return result as T;
    const code = result?.error?.code;
    if (typeof code === "string" && Object.hasOwn(messages, code)) throw new Error(messages[code]);
    if (response.status === 401 || response.status === 403 || response.status === 404) {
        throw new Error("הייבוא אינו זמין בחתונה הזו. בדקו את ההרשאות והחיבור.");
    }
    if (response.status === 400 && step === "confirm") {
        throw new Error("השינויים לא נשמרו. בדקו את נתוני ההצעה והכינו תצוגה מקדימה חדשה.");
    }
    throw new Error("לא ניתן להשלים את הבקשה. בדקו את הקובץ ונסו שוב.");
}
