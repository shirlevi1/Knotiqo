import { rateLabel } from "./venueRateLabels";
import { certainties, formatVenueMoney, serviceSources, serviceStatuses, serviceUnits, type VenueQuote } from "../api/venues";
import { clauseFields, guaranteeFields, offerDate, paymentConditions, pricingFields, quotedWeekdayField, termFields, weekdays } from "./venueOfferFields";

function Facts({ fields, value }: { fields: typeof pricingFields; value?: object }) {
    const record = value as Record<string, string | null> | undefined;
    const populated = fields.filter(({ name }) => record?.[name] != null && record[name] !== "");
    return populated.length > 0 ? <dl className="offer-facts">
        {populated.map(({ name, label, kind, options }) => {
            const text = record?.[name] ?? "";
            return <div key={name}><dt>{label}</dt><dd>{options?.[text] ?? (kind === "money" && !["vat_rate", "charge_percent"].includes(name)
                ? formatVenueMoney(text) : kind === "date" ? offerDate(text) : text)}</dd></div>;
        })}
    </dl> : <p>לא נמסרו פרטים.</p>;
}

export default function VenueOfferDetails({ offer, alternatives }: { offer: VenueQuote; alternatives?: VenueQuote[] }) {
    const { pricing, terms, service_items: services, installments } = offer;
    const distinct = (key: keyof VenueQuote) => alternatives?.some((other) =>
        JSON.stringify(other[key]) !== JSON.stringify(offer[key]));
    const difference = (key: keyof VenueQuote) => distinct(key) ? " · שונה בין ההצעות" : "";
    return <div className="offer-detail">
        <details className="offer-section"><summary>פרטי הצעה ותמחור{difference("pricing")}</summary>
            <dl className="offer-facts">
                <div><dt>תאריך ההצעה</dt><dd>{offerDate(offer.proposal_date)}</dd></div>
                <div><dt>תוקף</dt><dd>{offerDate(offer.expires_on)}</dd></div>
                <div><dt>כמות בהצעה</dt><dd>{offer.guest_count ?? "לא ידועה"}</dd></div>
                {terms?.quoted_weekday && <div><dt>{quotedWeekdayField.label}</dt><dd>{terms.quoted_weekday}</dd></div>}
                <div><dt>עונה</dt><dd>{offer.season || "לא צוינה"}</dd></div>
            </dl>
            <Facts fields={pricingFields} value={pricing} />
            {pricing?.variants?.map((variant, index) => <p key={index}>
                <strong>{rateLabel(variant)}</strong> · {formatVenueMoney(variant.adult_price)} · {variant.certainty ? certainties[variant.certainty] : "ודאות לא צוינה"}
                {variant.event_date && <> · {offerDate(variant.event_date)}</>}
                {variant.date_from && variant.date_to && <> · {offerDate(variant.date_from)} – {offerDate(variant.date_to)}</>}
                {!!variant.weekdays?.length && <> · {variant.weekdays.map((day) => weekdays[day]).join(", ")}</>}
                {variant.child_price != null && <> · ילד {formatVenueMoney(variant.child_price)}</>}
                {variant.infant_price != null && <> · תינוק {formatVenueMoney(variant.infant_price)}</>}
                {variant.season && <> · {variant.season}</>}
                {variant.min_guests && <> · מ־{variant.min_guests} אורחים</>}
                {variant.max_guests && <> · עד {variant.max_guests} אורחים</>}
                {variant.conditions && <> · {variant.conditions}</>}
            </p>)}
        </details>
        <details open className="offer-section"><summary>מה כלול, תוספות ופרטים לבירור{difference("service_items")}</summary>
            {services?.length ? <ul className="offer-lines">{services.map((item, index) => {
                const presentElsewhere = (other: VenueQuote) => other.service_items?.some((line) =>
                    line.category.trim() === item.category.trim() && line.name.trim() === item.name.trim() && line.status === item.status);
                const uniqueInclusion = item.status === "included" && alternatives?.length &&
                    !alternatives.some(presentElsewhere);
                return <li key={index}>
                    <strong>{item.category} · {item.name}</strong> · {serviceStatuses[item.status]}
                    {uniqueInclusion ? <strong className="comparison-lowest"> כלול בהצעה זו בלבד לפי המידע שנרשם</strong> : null}
                    {item.min_guests && <> · מ־{item.min_guests} אורחים</>}
                    {item.max_guests && <> · עד {item.max_guests} אורחים</>}
                    {item.quantity != null && <> · כמות/בחירות {item.quantity}</>}
                    {(item.price != null || item.status === "extra_cost" || item.status === "optional") &&
                        <> · {formatVenueMoney(item.price)} {item.unit && serviceUnits[item.unit]}</>}
                    {(item.certainty || item.confirmation_required || item.source) && <p>
                        {item.certainty && certainties[item.certainty]} {item.confirmation_required && "דורש אישור"}
                        {item.source && <> · {serviceSources[item.source]}</>}
                    </p>}
                    {item.description && <p>{item.description}</p>}{item.conditions && <p>{item.conditions}</p>}
                </li>;
            })}</ul> : <p>לא נמסר מה כלול או מחויב בנפרד.</p>}
        </details>
        <details open className="offer-section"><summary>תשלומים, ערבות ותנאי חוזה{difference("terms") || difference("installments")}</summary>
            <p>תנאי תשלום מההצעה. תשלום בפועל מופיע בתקציב.</p>
            {installments?.map((payment, index) => <p key={index}>
                <strong>{payment.kind === "deposit" ? "מקדמה · " : ""}{payment.label}</strong> · {formatVenueMoney(payment.amount)}
                {payment.due_date && <> · {offerDate(payment.due_date)}</>}
                {payment.certainty && <> · {certainties[payment.certainty]}</>}
                {payment.notes && <> · {payment.notes}</>}
            </p>)}
            <h5>צ׳ק ביטחון או ערבות</h5><Facts fields={guaranteeFields} value={terms?.guarantee} />
            <Facts fields={[paymentConditions, ...termFields]} value={terms} />
            {terms?.clauses?.map((clause, index) => <div key={index} className="offer-entry">
                <Facts fields={clauseFields} value={clause} />
            </div>)}
            {offer.notes && <p className="venue-notes">{offer.notes}</p>}
        </details>
        {!!terms?.custom_fields?.length && <details open className="offer-section">
            <summary>שדות מותאמים מהגיליון{difference("terms")}</summary>
            <dl className="offer-facts">{terms.custom_fields.map(({ label, value }, index) =>
                <div key={index}><dt>{label}</dt><dd dir="auto">{value || "לא ידוע"}</dd></div>
            )}</dl>
        </details>}
        <details className="offer-section"><summary>שאלות פתוחות{difference("terms")}</summary>
            {terms?.open_questions?.length ? <ul className="offer-lines">{terms.open_questions.map((question, index) => <li key={index}>
                <strong>{question.question}</strong> · {{ open: "פתוחה", answered: "נענתה", confirmed: "אושרה" }[question.status]}
                {question.category && <> · {question.category}</>}
                {question.updated_at && <small> · עודכן {offerDate(question.updated_at.slice(0, 10))}</small>}
                {question.answer && <p>{question.answer}</p>}{question.notes && <p>{question.notes}</p>}
            </li>)}</ul> : <p>טרם נרשמו שאלות.</p>}
        </details>
    </div>;
}
