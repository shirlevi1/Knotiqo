import { certainties, offerStatuses, serviceSources, serviceStatuses, serviceUnits, vatModes, type VenueQuote } from "../api/venues";

export type Field = { name: string; label: string; kind?: "money" | "integer" | "date" | "notes" | "days" | "checkbox";
    options?: Record<string, string>; required?: boolean; suggestions?: string[] };
export const field = (name: string, label: string, kind?: Field["kind"]): Field => ({ name, label, kind });
const money = (name: string, label: string) => field(name, label, "money");
const certainty = { name: "certainty", label: "מידת ודאות", options: certainties };
export const weekdays = ["שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"];
export const categories = ["אוכל ותפריטים", "בר ואלכוהול", "תאורה, הגברה ומוזיקה", "עיצוב והקמה",
    "לוח זמנים ולוגיסטיקה", "תשלומים וחוזה"];
const serviceSuggestions = ["בחירות בקבלת הפנים", "מנות עיקריות", "דרישות תזונתיות", "מנות ילדים",
    "בר בסיסי", "אלכוהול חיצוני", "תאורה והגברה", "אקו״ם", "שעת סיום מוזיקה",
    "עיצוב בסיסי", "מפות ומפיות", "עיצוב חופה", "חניה", "מנהל אירוע", "חלופה למזג אוויר"];
const questionSuggestions = [
    "מה המחיר למנת ילד?", "מהי עלות ההגברה והתאורה?", "מה כלול בחבילת האלכוהול?",
    "האם אפשר להביא אלכוהול חיצוני ובאיזו עלות?", "מהם תנאי הפקדת צ׳ק הביטחון?",
    "על איזה סכום מחושבים דמי הביטול?", "מהם מועדי הביטול המדויקים?",
    "האם החוזה מאפשר להאריך את המוזיקה ומה העלות?", "מה קורה במקרה של מגבלות ביטחוניות?",
];
export const identity: Field[] = [
    field("title", "שם ההצעה"), field("proposal_date", "תאריך ההצעה", "date"),
    field("expires_on", "תוקף ההצעה", "date"),
    field("season", "עונה"),
    { name: "status", label: "סטטוס", options: offerStatuses },
];
export const eventDateField = field("event_date", "תאריך האירוע", "date");
export const quotedWeekdayField: Field = {
    name: "quoted_weekday", label: "יום בשבוע כפי שנמסר בהצעה",
    options: Object.fromEntries([weekdays[6], ...weekdays.slice(0, 6)].map((day) => [day, day])),
};
export const guestFields = [
    field("guest_count", "מספר מוזמנים בהצעה", "integer"),
    field("minimum_guests", "מינימום להתחייבות", "integer"),
];
export const basePrice = [money("price_per_guest", "מחיר מנה למבוגר (₪)")];
export const extraCosts = [money("additional_costs", "עלויות נוספות מרוכזות (₪)")];
export const paymentConditions = field("payment_conditions", "תנאי תשלום", "notes");
export const customFields: Field[] = [
    { ...field("label", "שם השדה"), required: true },
    field("value", "ערך מהגיליון", "notes"),
];
export const pricingFields: Field[] = [
    { name: "vat_mode", label: "מע״מ", options: vatModes }, money("vat_rate", "שיעור מע״מ (%)"),
    certainty, money("fixed_fee", "דמי אולם קבועים"), money("minimum_charge", "מינימום כספי לאירוע"),
    money("discount", "הנחה קבועה"), money("child_price", "מחיר מנת ילד"), money("infant_price", "מחיר לתינוק"),
    money("supplier_meal_price", "מנת ספק"), money("additional_guest_price", "תעריף מעבר לכמות בהצעה"),
    money("overtime_price", "תעריף שעות נוספות"), field("pricing_conditions", "כללי תמחור והסתייגויות", "notes"),
];
const guestTierFields = [
    field("min_guests", "מינימום למדרגה", "integer"), field("max_guests", "מקסימום למדרגה", "integer"),
];
export const variantFields: Field[] = [
    field("season", "עונת תעריף"), ...guestTierFields,
    field("label", "שם תעריף מותאם (רשות)"), field("weekdays", "ימי השבוע", "days"),
    field("event_date", "תאריך ספציפי", "date"), field("date_from", "תחילת טווח", "date"),
    field("date_to", "סוף טווח", "date"), certainty, money("adult_price", "מחיר לאורח מבוגר"),
    money("child_price", "מחיר מנת ילד"), money("infant_price", "מחיר לתינוק"), field("conditions", "תנאי התעריף", "notes"),
];
export const serviceFields: Field[] = [
    ...guestTierFields,
    { name: "category", label: "קטגוריה", required: true, suggestions: categories },
    { name: "name", label: "פריט או סעיף", required: true, suggestions: serviceSuggestions },
    { name: "status", label: "כלול או בתשלום", options: serviceStatuses, required: true }, certainty,
    money("quantity", "כמות או מספר בחירות"), money("price", "עלות"),
    { name: "unit", label: "יחידת תמחור", options: serviceUnits },
    { name: "vat_treatment", label: "מע״מ בשורה", options: { inherit: "לפי ההצעה", gross: "כבר כלול", exempt: "פטור" } },
    { name: "source", label: "מקור המידע", options: serviceSources },
    field("confirmation_required", "נדרש אישור נוסף", "checkbox"),
    field("description", "פירוט", "notes"), field("conditions", "תנאים והגבלות", "notes"),
];
export const installmentFields: Field[] = [
    { ...field("label", "שם התשלום"), required: true },
    { name: "kind", label: "סוג התשלום", options: { deposit: "מקדמה", installment: "תשלום" } },
    certainty, money("amount", "סכום"), field("due_date", "מועד תשלום", "date"), field("notes", "הערות", "notes"),
];
export const guaranteeFields: Field[] = [
    { name: "basis", label: "בסיס הערבות", options: { unconfirmed: "לא ידוע", fixed: "סכום קבוע", event_total: "שווי האירוע" } },
    money("amount", "סכום ערבות"), field("due_date", "מועד מסירת ערבות", "date"), certainty,
    field("conditions", "תנאי מסירה ופירעון", "notes"),
];
export const termFields = [
    field("conditions", "תנאי חוזה", "notes"), field("cancellation", "דמי ביטול ומועדים", "notes"),
    field("postponement", "דחייה ושינוי מועד", "notes"), field("force_majeure", "כוח עליון ומגבלות ביטחוניות", "notes"),
    field("guest_adjustment", "תנאים ומועד לעדכון כמות האורחים", "notes"), field("negotiations", "הערות משא ומתן", "notes"),
    field("questions", "שאלות כלליות", "notes"), field("outstanding", "אישורים חסרים", "notes"),
];
export const clauseFields: Field[] = [
    { ...field("title", "שם הסעיף"), required: true },
    { name: "category", label: "קטגוריה", suggestions: ["ביטול", "דחייה", "כוח עליון", "סיום מוזיקה", "התחייבות אורחים"] },
    certainty, { name: "source", label: "מקור המידע", options: serviceSources },
    money("amount", "סכום חיוב (₪)"), money("charge_percent", "שיעור חיוב (%)"), field("deadline", "מועד אחרון ידוע", "date"),
    field("conditions", "תנאי הסעיף ובסיס החיוב", "notes"),
];
export const questionFields: Field[] = [
    { name: "question", label: "שאלה", required: true, suggestions: questionSuggestions },
    { name: "category", label: "קטגוריה", suggestions: categories },
    { name: "status", label: "מצב השאלה", required: true, options: { open: "פתוחה", answered: "נענתה", confirmed: "אושרה" } },
    field("answer", "תשובה", "notes"), field("notes", "הערות", "notes"),
];

const dates = new Intl.DateTimeFormat("he-IL", { dateStyle: "full", timeZone: "UTC" });
export const offerDate = (date?: string | null) => date ? dates.format(new Date(date + "T00:00:00Z")) : "טרם נקבע";
export const offerName = (offer: VenueQuote) => offer.title || "הצעה מס׳ " + offer.id;


const issueLabels: Record<string, string> = {
    minimum_guests: "מינימום אורחים חסר", price_per_guest: "תעריף למבוגר חסר",
    additional_costs: "עלויות נוספות מרוכזות לא ידועות", vat: "מידע המע״מ חסר",
    required_extra: "יש חיוב חובה שטרם תומחר", additional_guest_threshold: "חסרה כמות הבסיס לתעריף אורחים נוספים",
    charge_scope: "תחולת אחד החיובים דורשת בירור",
    rate_selection: "נדרשת בחירה של תעריף", discount: "ההנחה גבוהה מהסכומים הידועים",
};
export const pricingIssue = (issue: string) => issueLabels[issue] ?? "נדרש אימות של פרטי התמחור";

