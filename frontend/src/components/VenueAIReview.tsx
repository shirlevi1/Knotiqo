import { isGenericRateLabel, rateLabel } from "./venueRateLabels";
type Finding = {
    value: string; source: string; sheet: string; cell: string;
    status: "direct" | "context" | "uncertain" | "missing"; explanation: string;
};
export type AIAnalysis = {
    schema: Record<string, Record<string, string>>;
    rows: { table: string; venue_key: string; offer_key: string; fields: Record<string, Finding>; relationship?: string; needs_review?: boolean }[];
    stats?: { extracted: number; normalized: number; needs_review: number };
    questions: string[];
};
export type EditedRow = { table: string; venue_key: string; offer_key: string; fields: Record<string, string>; excluded?: boolean };

const labels = {
    direct: "נמצא באקסל", context: "זוהה לפי ההקשר", uncertain: "דורש אישור", missing: "לא אומת במקור",
};

export default function VenueAIReview({ analysis, rows, setRows }: {
    analysis: AIAnalysis; rows: EditedRow[]; setRows: (rows: EditedRow[]) => void;
}) {
    function update(index: number, changes: Partial<EditedRow>) {
        setRows(rows.map((row, position) => position === index ? { ...row, ...changes } : row));
    }
    return <section aria-label="בדיקת ממצאי AI">
        <h3>בדיקת הממצאים מול האקסל</h3>
        {analysis.stats && <p>{analysis.stats.extracted} שורות מתשובת Gemini · {analysis.stats.normalized} שורות לאחר עיבוד · {analysis.stats.needs_review} שיוכים לבדיקה</p>}
        <p>בדקו את השיוך של כל מחיר והצעה. אותו מזהה הצעה מקשר תעריפים ותוספות להצעה אחת. אפשר לתקן מזהים, להשאיר ערך לא ידוע ריק או לדלג על שורה.</p>
        {analysis.questions.length > 0 && <details open className="offer-section">
            <summary>שאלות לבירור</summary>
            <ul>{analysis.questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
        </details>}
        {!rows.length && <p>לא נמצאו רשומות. אפשר לבחור גיליונות אחרים או לעבור לייבוא רגיל.</p>}
        {rows.map((row, index) => <details className="venue-import-record" key={index}>
            <summary>{row.table} · {row.table === "מחירים לפי תנאים" ? rateLabel({ ...row.fields, conditions: row.fields.notes }) : (row.fields.name || row.fields.title || row.fields.label || row.offer_key || index + 1)}
                {row.excluded && " · דולג"}{analysis.rows[index]?.needs_review && " · דורש שיוך"}</summary>
            {analysis.rows[index]?.relationship && <p>{analysis.rows[index].relationship}</p>}
            <label className="venue-checkbox"><input type="checkbox" checked={!row.excluded}
                onChange={(event) => update(index, { excluded: !event.target.checked })} /> לכלול את השורה</label>
            <fieldset className="ui-fieldset" disabled={row.excluded}>
                <label className="ui-field">סוג רשומה
                    <select className="ui-input" value={row.table} onChange={(event) => update(index, {
                        table: event.target.value,
                        fields: Object.fromEntries(Object.entries(row.fields)
                            .filter(([key]) => Object.hasOwn(analysis.schema[event.target.value], key))),
                    })}>
                        {Object.keys(analysis.schema).map((table) => <option key={table}>{table}</option>)}
                    </select>
                </label>
                <div className="venue-management-fields">
                    <label className="ui-field">מזהה אולם<input className="ui-input" value={row.venue_key}
                        maxLength={100} dir="auto" onChange={(event) => update(index, { venue_key: event.target.value })} /></label>
                    {row.table !== "אולמות" && <label className="ui-field">מזהה הצעה<input className="ui-input" value={row.offer_key}
                        maxLength={100} dir="auto" onChange={(event) => update(index, { offer_key: event.target.value })} /></label>}
                    {Object.entries(analysis.schema[row.table]).map(([key, label]) => {
                        const finding = analysis.rows[index]?.table === row.table ? analysis.rows[index].fields[key] : undefined;
                        const value = row.fields[key] ?? "";
                        const isRateName = row.table === "מחירים לפי תנאים" && key === "label";
                        const displayedValue = isRateName && isGenericRateLabel(value) ? "" : value;
                        return <label className="ui-field" key={key}>{isRateName ? "שם תעריף מותאם (רשות)" : label}
                            {key === "notes" || key === "conditions" || key === "description" ? <textarea className="ui-input"
                                value={value} dir="auto" maxLength={2000}
                                onChange={(event) => update(index, { fields: { ...row.fields, [key]: event.target.value } })} />
                                : <input className="ui-input" value={displayedValue} dir="auto" maxLength={2000}
                                    onChange={(event) => update(index, { fields: { ...row.fields, [key]: event.target.value } })} />}
                            <small>{value !== (finding?.value ?? "") ? "נערך ידנית" : finding ? labels[finding.status] : "לא נמצא במקור"}</small>
                            {finding && <small><bdi>{finding.sheet}!{finding.cell}</bdi>
                                {finding.source && <> · <bdi>{finding.source}</bdi></>}
                                {finding.explanation && <> · {finding.explanation}</>}</small>}
                        </label>;
                    })}
                </div>
            </fieldset>
        </details>)}
        <button type="button" className="ui-button ui-button--secondary" disabled={rows.length >= 350}
            onClick={() => setRows([...rows, { table: "אולמות", venue_key: "", offer_key: "", fields: {} }])}>
            הוספת שורה ידנית
        </button>
    </section>;
}
