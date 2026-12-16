import { rateLabel } from "./venueRateLabels";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { venueImport, type ImportConfig, type ImportDecisions, type ImportOffer, type ImportPreview,
    type ImportResult, type Inspection, type Source } from "../api/venueImport";
import VenueAIReview, { type AIAnalysis, type EditedRow } from "./VenueAIReview";
import { formatVenueMoney, serviceStatuses } from "../api/venues";

const fields = {
    venue: "שם האולם", title: "שם ההצעה", offer_key: "מזהה הצעה", event_date: "תאריך האירוע", season: "עונה",
    weekdays: "יום בשבוע", minimum_guests: "מינימום התחייבות", adult_price: "מחיר מנה",
    additional_costs: "סכום תוספות מרוכז", notes: "הערות",
};
const actions = { skip: "דילוג", create: "יצירה חדשה", match: "שימוש באולם הקיים", update: "עדכון ההצעה הקיימת" };
const issueLabels: Record<string, string> = {
    literal_value_required: "הדביקו ערך במקום נוסחה או תא שגיאה",
    invalid_number: "הסכום או הכמות אינם תקינים",
    invalid_choice: "בחרו ערך מהרשימה",
    invalid_date: "הזינו תאריך Excel או תאריך בפורמט YYYY-MM-DD",
    invalid_weekday: "הזינו ימי שבוע מוכרים והפרידו ביניהם בפסיקים",
    invalid_value: "הערך אינו תואם לשדה",
    missing_sheet: "גיליון נדרש חסר",
    invalid_template_headers: "כותרות התבנית השתנו או חוזרות על עצמן",
    missing_reference: "חסר אולם או מזהה הצעה",
    duplicate_venue_row: "לאולם הזה יש יותר ממזהה אחד. השתמשו באותו מזהה בכל ההצעות של האולם",
    invalid_venue_reference: "מזהה האולם חסר, כפול או ללא שם",
    invalid_offer_reference: "מזהה הצעה חסר או כפול, או שהאולם המקושר חסר",
    unknown_offer_reference: "מזהה ההצעה אינו מופיע בגיליון ההצעות",
    conflicting_offer_rows: "ערכים שונים עבור אותה הצעה. בדקו את מזהה ההצעה",
    duplicate_reference: "מזהה ההצעה חוזר. בחרו מצב תעריפים אם השורות שייכות להצעה אחת",
    unsupported_percentage: "אין שדה אחוז בסוג תשלום זה",
    ambiguous_guarantee: "אפשר להזין ערבות אחת בסכום קבוע לכל הצעה",
    unsupported_custom_columns: "בשדה מותאם הזינו ערך בעמודת תיאור התנאי",
};
const emptyConfig: ImportConfig = { sheet: "", layout: "offers", mapping: {}, unmapped: "ignore" };
const emptyDecisions: ImportDecisions = { venues: {}, offers: {}, details: [] };
const detailTypes: Record<string, string> = {
    "pricing.variants": "תעריף", service_items: "שירות או תוספת", installments: "תשלום",
    "terms.guarantee": "ערבות", "terms.clauses": "סעיף חוזה", "terms.open_questions": "שאלה פתוחה",
    "terms.custom_fields": "שדה מותאם",
};

function sourceLabel(source: Source) {
    return `${source.sheet}, שורה ${source.row}${source.column ? `, עמודה ${source.column}` : ""}`;
}

function OfferPreview({ offer }: { offer: ImportOffer }) {
    const { data } = offer;
    return <details className="offer-section">
        <summary><bdi>{data.title || "הצעה ללא שם"}</bdi> · {sourceLabel(offer.source)}</summary>
        <p>{data.event_date || "תאריך טרם נקבע"} · מינימום {data.minimum_guests ?? "לא ידוע"} · מחיר מנה {formatVenueMoney(data.price_per_guest)}</p>
        {data.additional_costs != null && <p>תוספות מרוכזות {formatVenueMoney(data.additional_costs)}</p>}
        {data.notes && <p>{data.notes}</p>}
        {data.pricing?.variants?.map((rate, index) => <p key={index}>
            {rateLabel(rate)} · {formatVenueMoney(rate.adult_price)}
            {rate.season && ` · ${rate.season}`}{rate.min_guests && ` · מ־${rate.min_guests} אורחים`}
            {rate.max_guests && ` · עד ${rate.max_guests} אורחים`}
            {offer.detail_sources["pricing.variants"]?.[index] && ` · ${sourceLabel(offer.detail_sources["pricing.variants"][index])}`}
        </p>)}
        {data.service_items?.map((service, index) => <p key={index}>
            {service.category} · {service.name} · {serviceStatuses[service.status as keyof typeof serviceStatuses]}
            {service.price != null && ` · ${formatVenueMoney(service.price)}`}
        </p>)}
        {data.installments?.map((payment, index) => <p key={index}>{payment.label} · {formatVenueMoney(payment.amount)}</p>)}
        {data.terms?.guarantee && <p>ערבות · {data.terms.guarantee.conditions}</p>}
        {data.terms?.clauses?.map((term, index) => <p key={index}>{term.title} · {term.conditions}</p>)}
        {data.terms?.custom_fields?.map((item, index) => <p key={index}>{item.label} · {item.value || "לא ידוע"}</p>)}
        {data.terms?.open_questions?.map((item, index) => <p key={index}>{item.question}</p>)}
    </details>;
}

export default function VenueImportWizard({ weddingId, onClose, onImported, smart = false, onManual }: {
    smart?: boolean; onManual?: () => void;
    weddingId: number; onClose: () => void; onImported: (result: ImportResult) => void;
}) {
    const [analysis, setAnalysis] = useState<AIAnalysis>();
    const [aiRows, setAiRows] = useState<EditedRow[]>([]);
    const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
    const [consent, setConsent] = useState(false);
    const [reviewed, setReviewed] = useState(false);
    const review = { rows: aiRows.filter(({ excluded }) => !excluded).map(({ table, venue_key, offer_key, fields }) =>
        ({ table, venue_key, offer_key, fields })) };
    function previewLocation(source: Source) {
        if (smart && analysis) {
            const index = aiRows.map((row, index) => ({ row, index }))
                .filter(({ row }) => !row.excluded && row.table === source.sheet)[source.row - 2]?.index;
            const original = index === undefined ? undefined : analysis.rows[index];
            const findings = original ? Object.values(original.fields) : [];
            if (findings.length) {
                return [...new Set(findings.map((finding) => `${finding.sheet}!${finding.cell}`))].join(", ");
            }
        }
        return sourceLabel(source);
    }
    const [file, setFile] = useState<File>();
    const [inspection, setInspection] = useState<Inspection>();
    const [config, setConfig] = useState(emptyConfig);
    const [preview, setPreview] = useState<ImportPreview>();
    const [decisions, setDecisions] = useState(emptyDecisions);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const action = useRef<AbortController>(null);
    const title = useRef<HTMLHeadingElement>(null);
    const sheet = inspection?.worksheets.find(({ name }) => name === config.sheet);
    useEffect(() => {
        title.current?.focus();
        return () => action.current?.abort();
    }, []);

    async function run<T>(step: Parameters<typeof venueImport>[1], apply: (value: T) => void,
        options: Record<string, unknown> = {}) {
        if (!file || action.current) return;
        const controller = new AbortController();
        action.current = controller;
        setBusy(true);
        setError("");
        try {
            const endpoint = smart && (step === "preview" || step === "confirm") ? `ai/${step}` as const : step;
            const value = await venueImport<T>(weddingId, endpoint, file, controller.signal,
                smart && (step === "preview" || step === "confirm") ? { ...options, review } : options);
            if (!controller.signal.aborted) apply(value);
        } catch (failure) {
            if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "הייבוא נכשל.");
        } finally {
            if (!controller.signal.aborted) {
                action.current = null;
                setBusy(false);
            }
        }
    }

    const venues = preview?.venues ?? [];
    const offers = venues.flatMap((venue) => venue.offers);
    const venueActions = new Map(venues.map((venue) => [venue.key, decisions.venues[venue.key] ?? venue.default]));
    const offerActions = new Map(venues.flatMap((venue) => venue.offers.map((offer) => [
        offer.key, decisions.offers[offer.key] ?? (venueActions.get(venue.key) === "create" ? "create" : offer.default),
    ] as const)));
    const isBlocking = (issue: ImportPreview["issues"][number]) =>
        venueActions.get(issue.venue_key ?? "") !== "skip" && offerActions.get(issue.offer_key ?? "") !== "skip"
        && !(issue.detail_key && decisions.details.includes(issue.detail_key));
    const blocking = preview?.issues.some(isBlocking);
    const total = (count: (data: ImportOffer["data"]) => number) => offers.reduce((sum, { data }) => sum + count(data), 0);

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!inspection) {
            void run<Inspection>("inspect", setInspection);
        } else if (smart && !analysis) {
            if (!consent || !selectedSheets.length) return;
            void run<AIAnalysis>("ai/analyze", (value) => {
                setAnalysis(value);
                setAiRows(value.rows.map((row) => ({ ...row, fields: Object.fromEntries(
                    Object.entries(row.fields).map(([key, finding]) => [key, finding.value]),
                ) })));
            }, { selection: { sheets: selectedSheets, consent } });
        } else if (!preview) {
            if (smart && !reviewed) return;
            void run<ImportPreview>("preview", setPreview, { config });
        } else if (!blocking) {
            void run<ImportResult>("confirm", onImported, { config, token: preview.token, decisions });
        }
    }

    return <form className="venue-management-form venue-import-wizard ui-panel" dir="rtl" onSubmit={submit} aria-busy={busy}>
        <h2 ref={title} tabIndex={-1}>{smart ? "ייבוא חכם עם AI" : "ייבוא הצעות מאקסל"}</h2>
        <fieldset className="ui-fieldset" disabled={busy}>
            <label className="ui-field">קובץ XLSX
                <input className="ui-input" type="file" accept=".xlsx" required onChange={(event) => {
                    setFile(event.target.files?.[0]);
                    setInspection(undefined);
                    setAnalysis(undefined);
                    setAiRows([]);
                    setSelectedSheets([]);
                    setConsent(false);
                    setReviewed(false);
                    setPreview(undefined);
                    setConfig(emptyConfig);
                    setDecisions(emptyDecisions);
                    setError("");
                }} />
            </label>
            {smart && inspection && !analysis && <fieldset className="ui-fieldset">
                <legend>בחירת גיליונות לניתוח</legend>
                <p>הנתונים מהגיליונות הנבחרים יישלחו ל־Google Gemini. בחרו גיליונות הצעות בלבד והסירו פרטים אישיים לפני השליחה.</p>
                {inspection.worksheets.map(({ name }) => <label className="venue-checkbox" key={name}>
                    <input type="checkbox" checked={selectedSheets.includes(name)}
                        disabled={!selectedSheets.includes(name) && selectedSheets.length >= 4}
                        onChange={(event) => {
                            setConsent(false);
                            setSelectedSheets(event.target.checked ? [...selectedSheets, name] : selectedSheets.filter((item) => item !== name));
                        }} /><bdi>{name}</bdi>
                </label>)}
                <label className="venue-checkbox"><input type="checkbox" checked={consent}
                    onChange={(event) => setConsent(event.target.checked)} /> אני מאשרת שליחה של הגיליונות הנבחרים ל־Google Gemini</label>
            </fieldset>}
            {smart && analysis && !preview && <>
                <VenueAIReview analysis={analysis} rows={aiRows} setRows={(rows) => { setAiRows(rows); setReviewed(false); }} />
                <label className="venue-checkbox"><input type="checkbox" checked={reviewed}
                    onChange={(event) => setReviewed(event.target.checked)} /> בדקתי את הערכים והשיוך להצעות</label>
                <button type="button" className="ui-button ui-button--text" onClick={() => {
                    setAnalysis(undefined); setReviewed(false); setConsent(false);
                }}>בחירת גיליונות מחדש</button>
            </>}
            {!smart && inspection && !inspection.official && !preview && <>
                <div className="venue-management-fields">
                    <label className="ui-field">גיליון לייבוא
                        <select className="ui-input" value={config.sheet} required onChange={(event) => {
                            const selected = inspection.worksheets.find(({ name }) => name === event.target.value);
                            setConfig({ ...emptyConfig, sheet: selected?.name ?? "", mapping: selected?.suggested ?? {} });
                        }}>
                            <option value="">בחירת גיליון</option>
                            {inspection.worksheets.map(({ name }) => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    {sheet && <label className="ui-field">מבנה הגיליון
                        <select className="ui-input" value={config.layout}
                            onChange={(event) => setConfig({ ...config, layout: event.target.value as ImportConfig["layout"] })}>
                            <option value="offers">שורה לכל הצעה</option>
                            <option value="rates">שורה לכל תעריף</option>
                            {sheet.wide && <option value="wide">טבלת השוואה עם אולם בכל עמודה</option>}
                        </select>
                    </label>}
                </div>
                {sheet && config.layout !== "wide" && <>
                    <h3>התאמת עמודות</h3>
                    <div className="venue-management-fields">
                        {Object.entries(fields).map(([key, label]) => <label className="ui-field" key={key}>{label}
                            <select className="ui-input" value={config.mapping[key] ?? ""}
                                required={key === "venue" || key === "adult_price" || (key === "offer_key" && config.layout === "rates")}
                                onChange={(event) => {
                                    const mapping = { ...config.mapping, [key]: event.target.value };
                                    if (!event.target.value) delete mapping[key];
                                    setConfig({ ...config, mapping });
                                }}>
                                <option value="">ללא התאמה</option>
                                {sheet.columns.map(({ id, label }) => <option key={id} value={id}
                                    disabled={Object.entries(config.mapping).some(([field, value]) => field !== key && value === id)}>
                                    {label} · {id}
                                </option>)}
                            </select>
                        </label>)}
                        <label className="ui-field">עמודות ללא התאמה
                            <select className="ui-input" value={config.unmapped}
                                onChange={(event) => setConfig({ ...config, unmapped: event.target.value as ImportConfig["unmapped"] })}>
                                <option value="ignore">דילוג</option>
                                <option value="custom">שמירה כשדות מותאמים</option>
                                <option value="notes">שמירה בהערות</option>
                            </select>
                        </label>
                    </div>
                </>}
            </>}
            {!smart && inspection?.official && !preview && <p>זוהתה תבנית Knotiqo. הכינו תצוגה מקדימה של הגיליונות המקושרים.</p>}
            {preview && <section aria-label="תצוגה מקדימה">
                <h3>תצוגה מקדימה</h3>
                <p>{venues.length} אולמות · {offers.length} הצעות · {total((data) => data.pricing?.variants?.length ?? 0)} תעריפים
                    · {total((data) => data.service_items?.filter((item) => item.status === "extra_cost" || item.status === "optional").length ?? 0)} תוספות
                    · {total((data) => data.service_items?.length ?? 0)} פריטי שירות ותוספות
                    · {total((data) => (data.terms?.clauses?.length ?? 0) + (data.installments?.length ?? 0) + Number(!!data.terms?.guarantee))} תנאי חוזה ותשלום
                </p>
                {!!preview.skipped_sheets.length && <p>גיליונות שדולגו — {preview.skipped_sheets.join(", ")}</p>}
                {!!preview.skipped_fields.length && <p>עמודות שדולגו — {preview.skipped_fields.join(", ")}</p>}
                {!!preview.issues.length && <ul className="ui-error" role="alert">
                    {preview.issues.map((issue, index) => <li key={index}>
                        {!isBlocking(issue) && "דולג · "}{previewLocation(issue)} · {issueLabels[issue.code] ?? "בדקו את הערך"}{issue.field && <> · <bdi>{fields[issue.field as keyof typeof fields] ?? issue.field}</bdi></>}
                    </li>)}
                </ul>}
                {venues.map((venue) => {
                    const venueAction = decisions.venues[venue.key] ?? venue.default;
                    return <section key={venue.key} className="venue-import-record">
                        <h4><bdi>{venue.data.name}</bdi>{venue.data.location && ` · ${venue.data.location}`}</h4>
                        <p>{sourceLabel(venue.source)} · {venue.matches.length === 0 ? "אולם חדש" :
                            venue.matched_id ? "נמצא אולם קיים" : "יש לבחור אם להשתמש באולם קיים או ליצור אולם חדש."}</p>
                        {(venue.matches.length > 1 || (venue.matches.length === 1 && !venue.matched_id)) && <label className="ui-field">בחירת אולם קיים
                            <select className="ui-input" value={venue.matched_id ?? ""} onChange={(event) => {
                                const selected = Number(event.target.value);
                                const matches = { ...config.venue_matches };
                                if (selected) matches[venue.key] = selected;
                                else delete matches[venue.key];
                                const next = { ...config, venue_matches: matches };
                                void run<ImportPreview>("preview", (value) => {
                                    setConfig(next);
                                    setPreview(value);
                                    setDecisions(emptyDecisions);
                                }, { config: next });
                            }}>
                                <option value="">בחירה ידנית לפי מיקום ומספר אולם</option>
                                {venue.matches.map(({ id, location }) =>
                                    <option key={id} value={id}>{location || "מיקום לא צוין"} · #{id}</option>)}
                            </select>
                        </label>}
                        <label className="ui-field">פעולה לאולם
                            <select className="ui-input" value={venueAction} onChange={(event) => {
                                const choice = event.target.value as typeof venueAction;
                                const nextOffers = { ...decisions.offers };
                                for (const offer of venue.offers) delete nextOffers[offer.key];
                                setDecisions({ ...decisions, venues: { ...decisions.venues, [venue.key]: choice }, offers: nextOffers });
                            }}>
                                {venue.choices.map((choice) => <option key={choice} value={choice}>{actions[choice]}</option>)}
                            </select>
                        </label>
                        {venue.offers.map((offer) => <div key={offer.key} className="venue-import-offer">
                            <OfferPreview offer={offer} />
                            {!!offer.details?.length && <details className="offer-section">
                                <summary>בחירת פרטי ההצעה לייבוא ({offer.details.length})</summary>
                                {offer.details.map((entry) => <label className="venue-checkbox" key={entry.key}>
                                    <input type="checkbox" checked={!decisions.details.includes(entry.key)}
                                        disabled={venueAction === "skip" || offerActions.get(offer.key) === "skip"}
                                        onChange={(event) => setDecisions({
                                            ...decisions,
                                            details: event.target.checked ? decisions.details.filter((key) => key !== entry.key)
                                                : [...decisions.details, entry.key],
                                        })} />
                                    <span>{detailTypes[entry.path]}{entry.path === "pricing.variants" && offer.data.pricing?.variants?.[entry.index]
                                        ? ` · ${rateLabel(offer.data.pricing.variants[entry.index])}` : entry.label && ` · ${entry.label}`} · {sourceLabel(entry.source)}</span>
                                </label>)}
                            </details>}
                            {!!offer.matches.length && <p>{offer.exact ? "נמצאה הצעה זהה." : "נמצאו הצעות שעשויות להתאים."}
                                {" "}{offer.matches.map(({ id, title }) => title ? `${title} (#${id})` : `#${id}`).join(", ")}</p>}
                            {!!offer.duplicate_rates && <p>{offer.duplicate_rates} תעריפים זהים כבר קיימים בהצעות התואמות.</p>}
                            {offer.overlapping_rates && <p>כמה תעריפים חולקים אותם תנאים. אפשר לבחור תעריף בהשוואה.</p>}
                            <label className="ui-field">פעולה להצעה
                                <select className="ui-input" disabled={venueAction === "skip"}
                                    value={decisions.offers[offer.key] ?? (venueAction === "create" ? "create" : offer.default)}
                                    onChange={(event) => setDecisions({ ...decisions, offers: {
                                        ...decisions.offers, [offer.key]: event.target.value as typeof offer.default,
                                    } })}>
                                    {offer.choices.filter((choice) => choice !== "update" || venueAction === "match")
                                        .map((choice) => <option key={choice} value={choice}>{actions[choice]}</option>)}
                                </select>
                            </label>
                            {decisions.offers[offer.key] === "update" && <p>שדות ורשימות שסופקו בגיליון יחליפו את הערכים באותה הצעה.</p>}
                        </div>)}
                    </section>;
                })}
            </section>}
            {error && <p className="ui-error" role="alert">{error}</p>}
            <div className="venue-management-actions">
                <button className="ui-button" type="submit" disabled={!file || blocking || (smart && !!inspection && !preview &&
                    (analysis ? !reviewed || !review.rows.length : !consent || !selectedSheets.length))}>
                    {busy ? (smart && inspection && !analysis ? "Gemini מנתח את הגיליונות…" : "מעבדים את הקובץ…")
                        : preview ? "אישור ושמירת הייבוא" : smart && inspection && !analysis ? "ניתוח הגיליונות עם AI"
                            : inspection ? "הצגת תצוגה מקדימה" : "בדיקת הקובץ"}
                </button>
                {preview && <button className="ui-button ui-button--secondary" type="button" onClick={() => {
                    setPreview(undefined); setDecisions(emptyDecisions); setError("");
                }}>{inspection?.official ? "חזרה לבדיקה" : "עריכת התאמה"}</button>}
                {smart && <button className="ui-button ui-button--secondary" type="button" onClick={onManual}>מעבר לייבוא רגיל</button>}
                <button className="ui-button ui-button--text" type="button" onClick={onClose}>ביטול</button>
            </div>
        </fieldset>
    </form>;
}
