import { isGenericRateLabel, rateLabel } from "./venueRateLabels";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
    VenueApiError, type OfferClause, type OfferInstallment, type OfferPricing, type OfferQuestion, type OfferService, type OfferTerms,
    type OfferVariant, type QuoteInput,
} from "../api/venues";

import {
    basePrice, categories, clauseFields, customFields, eventDateField, extraCosts, field, guaranteeFields,
    guestFields, identity, installmentFields, pricingFields, questionFields, quotedWeekdayField,
    paymentConditions, serviceFields, termFields, variantFields, weekdays, type Field,
} from "./venueOfferFields";

function Inputs({ fields, prefix = "", values }: { fields: Field[]; prefix?: string; values?: object }) {
    const id = useId();
    return <div className="venue-management-fields">{fields.map(({ name, label, kind, required, options, suggestions }) => {
        const value = (values as Record<string, unknown> | undefined)?.[name];
        const props = { id: id + name, name: prefix + name, className: "ui-input", required };
        if (kind === "days") return <fieldset className="offer-days ui-fieldset" key={name}>
            <legend>{label}</legend>
            {[6, 0, 1, 2, 3, 4, 5].map((day) => <label key={day}>
                <input name={prefix + name} type="checkbox" value={day}
                    defaultChecked={Array.isArray(value) && value.includes(day)} /> {weekdays[day]}
            </label>)}
        </fieldset>;
        return <label key={name} className="ui-field">{label}
            {kind === "checkbox" ? <input {...props} type="checkbox" defaultChecked={value === true} />
                : options ? <select {...props} defaultValue={String(value ?? "")}>
                <option value="">לא צוין</option>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select> : kind === "notes" ? <textarea {...props} rows={3} defaultValue={String(value ?? "")} />
                : <input {...props} defaultValue={String(value ?? "")} type={kind === "date" ? "date" : "text"}
                    list={suggestions ? id + name + "-suggestions" : undefined}
                    pattern={kind === "money" ? "(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[.][0-9]{1,2})?" : kind === "integer" ? "[1-9][0-9]*" : undefined}
                    inputMode={kind === "money" ? "decimal" : kind === "integer" ? "numeric" : undefined} />}
            {suggestions && <datalist id={id + name + "-suggestions"}>{suggestions.map((text) => <option key={text} value={text} />)}</datalist>}
        </label>;
    })}</div>;
}

type ServiceGroup = "extras" | "inclusions" | "menu" | "sound";
type Row = { id: number; value?: object; group?: ServiceGroup };
function Collection({ title, prefix, fields, rows, setRows, next, defaults, group, show, quickFields }: {
    title: string; prefix: string; fields: Field[]; rows: Row[]; setRows: (rows: Row[]) => void;
    next: () => number; defaults?: object; group?: ServiceGroup; show?: (row: Row) => boolean; quickFields?: string[];
}) {
    const basic = quickFields ? fields.filter(({ name }) => quickFields.includes(name)) : fields;
    const [labels, setLabels] = useState<Record<number, string>>({});
    const isRate = prefix === "variant.";
    return <>
        {(show ? rows.filter(show) : rows).map(({ id, value }, index) => <fieldset className="offer-entry ui-fieldset" key={id}
            onChange={isRate ? (event) => {
                const form = event.currentTarget.form;
                if (!form) return;
                const label = rateLabel(readFields(new FormData(form), fields, prefix + id + ".") as Partial<OfferVariant>);
                setLabels((current) => ({ ...current, [id]: label }));
            } : undefined}>
            <legend>{isRate ? labels[id] ?? rateLabel(value as Partial<OfferVariant> ?? {}) : `${title} ${index + 1}`}</legend>
            <Inputs fields={basic} prefix={prefix + id + "."} values={isRate
                ? { ...value, label: isGenericRateLabel((value as OfferVariant | undefined)?.label ?? "")
                    ? "" : (value as OfferVariant | undefined)?.label }
                : value} />
            {quickFields && <details className="offer-section">
                <summary>פרטים נוספים לפריט</summary>
                <Inputs fields={fields.filter(({ name }) => !quickFields.includes(name))}
                    prefix={prefix + id + "."} values={value} />
            </details>}
            <button type="button" className="ui-button ui-button--text"
                onClick={() => setRows(rows.filter((row) => row.id !== id))}>הסרת {title} {index + 1}</button>
        </fieldset>)}
        <button type="button" className="ui-button ui-button--secondary"
            onClick={() => setRows([...rows, { id: next(), value: defaults, group }])}>הוספת {title}</button>
    </>;
}

function serviceGroup(row: Row): ServiceGroup {
    if (row.group) return row.group;
    const item = row.value as OfferService | undefined;
    if (item?.category === categories[2]) return "sound";
    if (item && [categories[0], categories[1], categories[3]].includes(item.category)) return "menu";
    if (item?.status === "extra_cost" || item?.status === "optional") return "extras";
    return "inclusions";
}
const quickServiceFields = ["category", "name", "status", "price", "unit", "description"];
const weekday = new Intl.DateTimeFormat("he-IL", { weekday: "long", timeZone: "UTC" });

function readFields(data: FormData, fields: Field[], prefix = "") {
    return Object.fromEntries(fields.flatMap(({ name, kind }): [string, unknown][] => {
        const key = prefix + name;
        if (kind === "checkbox") return [[name, data.has(key)]];
        if (kind === "days") return [[name, data.getAll(key).map(Number)]];
        const value = String(data.get(key) ?? "").trim();
        if (!value && (name === "min_guests" || name === "max_guests")) return [];
        if (!value && (kind === "money" || kind === "date" || kind === "integer")) return [[name, null]];
        if (!value && (prefix || name === "status")) return [];
        return [[name, kind === "integer" ? Number(value) : kind === "money" ? value.replaceAll(",", "") : value]];
    }));
}

function initialRows(values?: object[]): Row[] {
    return values?.map((value, id) => ({ id, value })) ?? [];
}

export default function VenueOfferForm({ initial, onSave, onCancel }: {
    initial?: QuoteInput; onSave: (input: QuoteInput) => Promise<void>; onCancel: () => void;
}) {
    const [variants, setVariants] = useState(() => initialRows(initial?.pricing?.variants));
    const [services, setServices] = useState(() => initialRows(initial?.service_items));
    const [installments, setInstallments] = useState(() => initialRows(initial?.installments));
    const [questions, setQuestions] = useState(() => initialRows(initial?.terms?.open_questions));
    const [clauses, setClauses] = useState(() => initialRows(initial?.terms?.clauses));
    const [custom, setCustom] = useState(() => initialRows(initial?.terms?.custom_fields));
    const [eventDate, setEventDate] = useState(initial?.event_date ?? "");
    const serial = useRef(Math.max(variants.length, services.length, installments.length, questions.length, clauses.length, custom.length));
    const next = () => serial.current++;
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => heading.current?.focus(), []);
    const saving = useRef(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (saving.current) return;
        const data = new FormData(event.currentTarget);
        const readRows = (rows: Row[], fields: Field[], prefix: string) => rows.map(({ id }) =>
            readFields(data, fields, prefix + id + "."));
        const pricing = readFields(data, pricingFields, "pricing.") as OfferPricing;
        const pricingVariants = (readRows(variants, variantFields, "variant.") as OfferVariant[])
            .map((rate) => ({ ...rate, label: rate.label || "תעריף" }));
        if (pricingVariants.length) pricing.variants = pricingVariants;
        const hasPricing = Object.values(pricing).some((value) => value != null);
        const terms = readFields(data, [...termFields, quotedWeekdayField, paymentConditions], "terms.") as OfferTerms;
        const guarantee = readFields(data, guaranteeFields, "guarantee.") as OfferTerms["guarantee"];
        if (guarantee && Object.values(guarantee).some((value) => value != null)) terms.guarantee = guarantee;
        terms.clauses = readRows(clauses, clauseFields, "clause.") as OfferClause[];
        terms.open_questions = readRows(questions, questionFields, "question.") as OfferQuestion[];
        terms.custom_fields = readRows(custom, customFields, "custom.") as OfferTerms["custom_fields"];
        const input = {
            ...readFields(data, [...identity, eventDateField, ...guestFields, ...basePrice, ...extraCosts]),
            notes: String(data.get("notes") ?? "").trim(),
            pricing: hasPricing ? pricing : initial && !Object.keys(initial.pricing ?? {}).length ? {} : { vat_mode: "unknown" },
            installments: readRows(installments, installmentFields, "payment.") as OfferInstallment[],
            service_items: readRows(services, serviceFields, "service.") as OfferService[],
            terms,
        } as QuoteInput;
        saving.current = true;
        setBusy(true);
        setError("");
        try { await onSave(input); }
        catch (failure) {
            if (failure instanceof VenueApiError) {
                const names = failure.fields.map((name) =>
                    [...identity, eventDateField, ...guestFields, ...basePrice, ...extraCosts]
                        .find((input) => input.name === name)?.label
                    ?? ({ pricing: "מחירים ותעריפים", service_items: "פריטים ותוספות",
                        installments: "תשלומים", terms: "תנאים ושדות מותאמים" } as Record<string, string>)[name])
                    .filter(Boolean);
                setError(names.length ? `בדקו את הפרטים בשדות הבאים ונסו שוב. ${names.join(", ")}.` : failure.message);
            } else {
                setError("לא הצלחנו לשמור את ההצעה. בדקו את החיבור ונסו שוב.");
            }
        } finally {
            saving.current = false;
            setBusy(false);
        }
    }

    const serviceRows = (group: ServiceGroup, title: string, defaults: Partial<OfferService>) =>
        <Collection title={title} prefix="service." rows={services} setRows={setServices} fields={serviceFields}
            next={next} group={group} defaults={{ category: "כללי", status: "unknown", ...defaults }} show={(row) => serviceGroup(row) === group}
            quickFields={quickServiceFields} />;

    return <form className="venue-management-form venue-offer-form ui-panel" dir="rtl"
        onSubmit={(event) => void submit(event)} aria-busy={busy}
        onInvalid={(event) => {
            for (let node = (event.target as HTMLElement).parentElement; node && node !== event.currentTarget; node = node.parentElement) {
                if (node.matches("details")) node.setAttribute("open", "");
            }
            setError("בדקו את השדה המסומן. לסכום אפשר להזין עד שתי ספרות אחרי הנקודה.");
        }}>
        <h3 tabIndex={-1} ref={heading}>
            {initial ? "עריכת הצעת מחיר" : "הוספת הצעת מחיר"}
        </h3>
        <p>אפשר לשמור טיוטה בכל שלב. השאירו ערכים חסרים ריקים והזינו 0 רק כשאין חיוב.</p>
        <fieldset className="ui-fieldset" disabled={busy}>
            <details open className="offer-section"><summary>פרטי ההצעה</summary>
                <Inputs fields={identity} values={{ status: "draft", ...initial }} />
            </details>
            <details open className="offer-section"><summary>תאריך האירוע ויום בשבוע</summary>
                <div onChange={(event) => setEventDate((event.target as HTMLInputElement).value)}>
                    <Inputs fields={[eventDateField]} values={initial} />
                </div>
                {eventDate && <p>יום לפי התאריך: <strong>{weekday.format(new Date(eventDate + "T00:00:00Z"))}</strong></p>}
                <Inputs fields={[quotedWeekdayField]} prefix="terms." values={initial?.terms} />
            </details>
            <details open className="offer-section"><summary>מספר מוזמנים ומינימום התחייבות</summary>
                <Inputs fields={guestFields} values={initial} />
                <Inputs fields={termFields.filter(({ name }) => name === "guest_adjustment")} prefix="terms." values={initial?.terms} />
            </details>
            <details open className="offer-section"><summary>מחיר מנה ומחירים לפי ימים</summary>
                <Inputs fields={basePrice} values={initial} />
                <Collection title="תעריף" prefix="variant." rows={variants} setRows={setVariants}
                    fields={variantFields} next={next} />
                <details className="offer-section"><summary>מע״מ, הנחות ותעריפים נוספים</summary>
                    <Inputs fields={pricingFields} prefix="pricing." values={initial?.pricing} />
                </details>
            </details>
            <details className="offer-section"><summary>תוספות ועלויות נוספות</summary>
                <p>רשמו כל חיוב פעם אחת. השתמשו בסכום מרוכז או בשורת חיוב נפרדת.</p>
                <Inputs fields={extraCosts} values={initial} />
                {serviceRows("extras", "תוספת", {})}
            </details>
            <details className="offer-section"><summary>מה כלול במחיר</summary>
                {serviceRows("inclusions", "פריט", {})}
            </details>
            <details className="offer-section"><summary>תפריט, בר ועיצוב</summary>
                {serviceRows("menu", "פריט תפריט, בר או עיצוב", { category: categories[0] })}
            </details>
            <details className="offer-section"><summary>תאורה והגברה</summary>
                {serviceRows("sound", "פריט תאורה או הגברה", { category: categories[2] })}
            </details>
            <details className="offer-section"><summary>תנאי תשלום ומקדמה</summary>
                <Inputs fields={[paymentConditions]} prefix="terms." values={initial?.terms} />
                <Collection title="תשלום" prefix="payment." rows={installments} setRows={setInstallments}
                    fields={installmentFields} next={next} defaults={{ kind: "installment" }} />
                <h4>צ׳ק ביטחון או ערבות</h4>
                <Inputs fields={guaranteeFields} prefix="guarantee." values={initial?.terms?.guarantee} />
            </details>
            <details className="offer-section"><summary>תנאי ביטול ודחייה</summary>
                <Inputs fields={termFields.filter(({ name }) => ["conditions", "cancellation", "postponement", "force_majeure"].includes(name))}
                    prefix="terms." values={initial?.terms} />
                <Collection title="סעיף מסחרי" prefix="clause." rows={clauses} setRows={setClauses}
                    fields={clauseFields} next={next} />
            </details>
            <details className="offer-section"><summary>הערות ושאלות פתוחות</summary>
                <Inputs fields={[field("notes", "הערות כלליות", "notes")]} values={initial} />
                <Inputs fields={termFields.filter(({ name }) => ["negotiations", "questions", "outstanding"].includes(name))}
                    prefix="terms." values={initial?.terms} />
                <Collection title="שאלה" prefix="question." rows={questions} setRows={setQuestions}
                    fields={questionFields} next={next} defaults={{ status: "open" }} />
            </details>
            <details className="offer-section"><summary>שדות מותאמים מהגיליון</summary>
                <Collection title="שדה מותאם" prefix="custom." rows={custom} setRows={setCustom}
                    fields={customFields} next={next} />
            </details>
            {error && <p className="ui-error" role="alert">{error}</p>}
            <div className="venue-management-actions offer-save-actions">
                <button className="ui-button" type="submit">{busy ? "שומרים…" : "שמירה"}</button>
                <button className="ui-button ui-button--text" type="button" onClick={onCancel}>ביטול</button>
            </div>
        </fieldset>
    </form>;
}
