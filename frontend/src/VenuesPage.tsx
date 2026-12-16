import { AppointmentLink, MeetingTime } from "./MeetingSummaries";
import { useUpcomingMeetings } from "./useUpcomingMeetings";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { formatVenueMoney, venuesApi, VenueApiError, venueStatuses, offerStatuses, type QuoteInput, type Venue, type VenueQuote } from "./api/venues";
import { VenueForm } from "./components/VenueForms";
import VenueExportButton from "./components/VenueExportButton";
import VenueOfferForm from "./components/VenueOfferForm";
import VenueOfferDetails from "./components/VenueOfferDetails";
import { offerDate, offerName } from "./components/venueOfferFields";
import VenueComparison from "./components/VenueComparison";
import VenueGallery, { VenuePhoto } from "./components/VenueGallery";
import "./VenuesPage.css";

const VenuePricing = lazy(() => import("./components/VenuePricing"));
const VenueImportWizard = lazy(() => import("./components/VenueImportWizard"));

type Entry = { venue: Venue; quotes: VenueQuote[]; quoteError?: string };
type Editor = { kind: "venue"; venue?: Venue } | { kind: "quote"; venueId: number; quote?: VenueQuote };
type Removal = { venue: Venue; quote?: VenueQuote };

function message(error: unknown) {
    return error instanceof VenueApiError ? error.message : "לא הצלחנו להשלים את הבקשה. בדקו את החיבור ונסו שוב.";
}

function DeleteDialog({ removal, busy, error, onConfirm, onClose }: {
    removal: Removal; busy: boolean; error: string; onConfirm: () => void; onClose: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const opener = document.activeElement;
        dialog.current?.showModal();
        return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); };
    }, []);
    return (
        <dialog className="venue-delete-dialog ui-card" ref={dialog} dir="rtl"
            aria-labelledby="venue-delete-title" aria-describedby="venue-delete-description"
            onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
            <h2 id="venue-delete-title">{removal.quote ? "מחיקת הצעת מחיר" : "מחיקת אולם"}</h2>
            <p id="venue-delete-description">
                {removal.quote
                    ? `למחוק את הצעת המחיר של ${removal.venue.name}?`
                    : `למחוק את ${removal.venue.name}? מחיקת האולם תמחק גם את כל הצעות המחיר שלו. לא ניתן לשחזר את המחיקה.`}
            </p>
            {error && <p className="ui-error" role="alert">{error}</p>}
            <div className="venue-management-actions">
                <button className="ui-button ui-button--secondary" type="button" autoFocus disabled={busy} onClick={onClose}>ביטול</button>
                <button className="ui-button" type="button" disabled={busy} onClick={onConfirm}>{busy ? "מוחקים…" : "אישור מחיקה"}</button>
            </div>
        </dialog>
    );
}

type VenuePageProps = { weddingId: number; weddingName: string; initialVenueId?: number; initialComparison?: boolean };

export default function VenuesPage(props: VenuePageProps) {
    return <WeddingVenues key={props.weddingId} {...props} />;
}

function WeddingVenues({ weddingId, weddingName, initialVenueId, initialComparison = false }: VenuePageProps) {
    const [rows, setRows] = useState<Entry[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [importing, setImporting] = useState<"manual" | "smart" | null>(null);
    const [selectedId, setSelectedId] = useState<number | null>(initialVenueId ?? null);
    const [comparing, setComparing] = useState(initialComparison);
    const [editor, setEditor] = useState<Editor | null>(null);
    const [removal, setRemoval] = useState<Removal | null>(null);
    const [busy, setBusy] = useState(false);
    const [search, setSearch] = useState("");
    const [status, setStatus] = useState("");
    const [favoritesOnly, setFavoritesOnly] = useState(false);
    const action = useRef<AbortController | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const upcoming = useUpcomingMeetings(weddingId, "venues");
    const nextByVenue = new Map(upcoming?.records.map((meeting) => [meeting.venue_id, meeting]));
    const detailHeading = useRef<HTMLHeadingElement>(null);
    const api = venuesApi(weddingId);
    const selected = rows.find(({ venue }) => venue.id === selectedId);

    useEffect(() => {
        heading.current?.focus();
        return () => action.current?.abort();
    }, []);

    useEffect(() => {
        if (!editor && !removal && !comparing && !importing) {
            (selectedId === null ? heading.current : detailHeading.current)?.focus();
        }
    }, [selectedId, editor, removal, comparing, importing]);

    useEffect(() => {
        const controller = new AbortController();
        const scopedApi = venuesApi(weddingId);
        async function load() {
            setLoading(true);
            setError("");
            try {
                const venues = await scopedApi.list(controller.signal);
                const entries = await Promise.all(venues.map(async (venue): Promise<Entry> => {
                    try {
                        return { venue, quotes: await scopedApi.quotes(venue.id, controller.signal) };
                    } catch (failure) {
                        return { venue, quotes: [], quoteError: message(failure) };
                    }
                }));
                if (!controller.signal.aborted) setRows(entries);
            } catch (failure) {
                if (!controller.signal.aborted) {
                    setRows([]);
                    setError(message(failure));
                }
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        }
        void load();
        return () => controller.abort();
    }, [weddingId, attempt]);

    async function mutate<T>(operation: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void) {
        if (action.current) throw new VenueApiError("בקשה קודמת עדיין מתבצעת.");
        const controller = new AbortController();
        action.current = controller;
        setBusy(true);
        setError("");
        setSuccess("");
        try {
            const result = await operation(controller.signal);
            if (!controller.signal.aborted) apply(result);
        } finally {
            if (!controller.signal.aborted) { action.current = null; setBusy(false); }
        }
    }

    function closeEditor() {
        setEditor(null);
    }

    async function toggleFavorite(venue: Venue) {
        try {
            await mutate((signal) => api.save({ is_favorite: !venue.is_favorite }, signal, venue.id), (saved) => {
                setRows((current) => current.map((row) => row.venue.id === saved.id ? { ...row, venue: saved } : row));
                setSuccess(saved.is_favorite ? "האולם נוסף למועדפים." : "האולם הוסר מהמועדפים.");
            });
        } catch (failure) { if (!action.current?.signal.aborted) setError(message(failure)); }
    }

    async function confirmRemoval() {
        if (!removal) return;
        const { venue, quote } = removal;
        try {
            await mutate((signal) => quote ? api.removeQuote(venue.id, quote.id, signal) : api.remove(venue.id, signal), () => {
                setRows((current) => quote
                    ? current.map((row) => row.venue.id === venue.id ? { ...row, quotes: row.quotes.filter(({ id }) => id !== quote.id) } : row)
                    : current.filter((row) => row.venue.id !== venue.id));
                if (!quote) setSelectedId(null);
                setRemoval(null);
                setSuccess(quote ? "הצעת המחיר נמחקה." : "האולם והצעות המחיר שלו נמחקו.");
            });
        } catch (failure) { setError(message(failure)); }
    }

    async function changeOffer(venueId: number, quoteId: number, changes?: Partial<QuoteInput>) {
        try {
            await mutate((signal) => changes
                ? api.saveQuote(venueId, changes, signal, quoteId)
                : api.duplicateQuote(venueId, quoteId, signal), (saved) => {
                setRows((current) => current.map((row) => row.venue.id !== venueId ? row : {
                    ...row, quotes: changes ? row.quotes.map((item) => item.id === saved.id ? saved : item)
                        : [...row.quotes, saved],
                }));
                setSuccess(changes ? "ההצעה עודכנה." : "נוצר עותק עצמאי של ההצעה.");
            });
        } catch (failure) { setError(message(failure)); }
    }

    const filtered = rows.filter(({ venue }) => (!status || venue.status === status)
        && (!favoritesOnly || venue.is_favorite)
        && `${venue.name} ${venue.location}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));

    return (
        <section className="venues-page" dir="rtl" aria-labelledby="venues-title">
            <a className="ui-button ui-button--text" href="#workspace">חזרה למרחב החתונה</a>
            <header className="venues-page-header ui-card">
                <p className="eyebrow">אולמות וגני אירועים · <bdi>{weddingName}</bdi></p>
                <h1 id="venues-title" ref={heading} tabIndex={-1}>המקום שבו הסיפור שלכם מתחיל.</h1>
                <p>האולמות, הפגישות והצעות המחיר שלכם, במקום אחד.</p>
            </header>
            {success && <p className="ui-panel ui-state ui-status" role="status">{success}</p>}
            {error && !removal && <p className="ui-error" role="alert">{error}</p>}
            {!loading && selectedId !== null && !selected && !error &&
                <p className="ui-error" role="alert">האולם אינו זמין בחתונה הזו. רעננו את הרשימה.</p>}
            {comparing && rows.some(({ quoteError }) => quoteError) &&
                <p className="ui-error" role="alert">חלק מההצעות לא נטענו. חזרו לרשימת האולמות ורעננו אותה.</p>}
            {!comparing && !importing && <div className="venue-management-actions">
                <button className="ui-button" type="button" disabled={busy || loading || !!editor} onClick={() => {
                    setEditor({ kind: "venue" }); setSuccess("");
                }}>הוספת אולם</button>
                <button className="ui-button ui-button--secondary" type="button" disabled={busy || loading}
                    onClick={() => { closeEditor(); setAttempt((value) => value + 1); }}>רענון הרשימה</button>
                <button className="ui-button ui-button--secondary" type="button" disabled={busy || loading || !!editor}
                    onClick={() => setComparing(true)}>השוואת אולמות</button>
                <a className="ui-button ui-button--secondary" href={api.offerTemplateUrl} download>
                    הורדת תבנית הצעות מחיר
                </a>
                <button className="ui-button ui-button--secondary" type="button" disabled={busy || loading || !!editor}
                    onClick={() => { setError(""); setSuccess(""); setImporting("manual"); }}>ייבוא הצעות מאקסל</button>
                <button className="ui-button ui-button--secondary" type="button" disabled={busy || loading || !!editor}
                    onClick={() => { setError(""); setSuccess(""); setImporting("smart"); }}>ייבוא חכם עם AI</button>
                <VenueExportButton weddingId={weddingId} label="ייצוא כל ההצעות לאקסל"
                    disabled={loading || !rows.some(({ quotes }) => quotes.length)} />
                {!loading && !rows.some(({ quotes, quoteError }) => quotes.length || quoteError) && <p>אפשר לייצא לאחר שמירת הצעת מחיר.</p>}
            </div>}

            {importing ? <Suspense fallback={<p className="ui-status" role="status">טוענים את הייבוא…</p>}>
                <VenueImportWizard key={importing} weddingId={weddingId} smart={importing === "smart"}
                    onManual={() => setImporting("manual")} onClose={() => setImporting(null)}
                onImported={(result) => {
                    setImporting(null);
                    setAttempt((value) => value + 1);
                    setSuccess(`הייבוא הסתיים. נוצרו ${result.venues_created} אולמות ו־${result.offers_created} הצעות. עודכנו ${result.offers_updated} הצעות.`);
                }} /></Suspense> : loading ? <p className="ui-status ui-status--loading" role="status">טוענים אולמות והצעות מחיר…</p>
                : comparing ? <VenueComparison weddingId={weddingId} entries={rows} onClose={() => {
                    if (initialComparison) window.location.hash = `/weddings/${weddingId}/venues`;
                    setComparing(false);
                }} /> : (
                <>
                    {editor?.kind === "venue" && <VenueForm key={`venue-${editor.venue?.id ?? "new"}`} initial={editor.venue}
                        onCancel={closeEditor} onSave={async (input) => {
                            await mutate((signal) => api.save(input, signal, editor.venue?.id), (saved) => {
                                setRows((current) => editor.venue
                                    ? current.map((row) => row.venue.id === saved.id ? { ...row, venue: saved } : row)
                                    : [...current, { venue: saved, quotes: [] }]);
                                closeEditor(); setSuccess("פרטי האולם נשמרו.");
                            });
                        }} />}

                    {selected && editor?.kind !== "venue" ? (
                        <section className="venue-detail ui-card" aria-labelledby="venue-detail-title">
                            <button className="ui-button ui-button--text" type="button" disabled={busy} onClick={() => { closeEditor(); if (initialVenueId) window.location.assign(`#/weddings/${weddingId}/venues`); setSelectedId(null); }}>חזרה לאולמות</button>
                            <h2 id="venue-detail-title" ref={detailHeading} tabIndex={-1}><bdi>{selected.venue.name}</bdi></h2>
                            <dl className="venue-management-facts">
                                <dt>מיקום</dt><dd>{selected.venue.location || "לא הוזן"}</dd>
                                <dt>סטטוס</dt><dd>{venueStatuses[selected.venue.status]}</dd>
                                <dt>קיבולת</dt><dd>{selected.venue.capacity ?? "לא הוזנה"}</dd>
                                <dt>איש או אשת קשר</dt><dd>{selected.venue.contact_name || "לא הוזן"}</dd>
                                <dt>טלפון</dt><dd><bdi>{selected.venue.phone || "לא הוזן"}</bdi></dd>
                                <dt>אתר</dt><dd><bdi>{selected.venue.website || "לא הוזן"}</bdi></dd>
                            </dl>
                            {selected.venue.description && <p className="venue-notes">{selected.venue.description}</p>}
                            {selected.venue.notes && <p className="venue-notes">{selected.venue.notes}</p>}
                            {editor?.kind !== "quote" && <VenueGallery key={selected.venue.id} weddingId={weddingId} venue={selected.venue}
                                onUpdate={(venue) => setRows((current) => current.map((row) =>
                                    row.venue.id === venue.id ? { ...row, venue } : row))} />}
                            <AppointmentLink weddingId={weddingId} kind="venue" id={selected.venue.id}
                                state={upcoming} upcoming={nextByVenue.get(selected.venue.id)} />
                            <div className="venue-management-actions">
                                <h3>הצעות מחיר</h3>
                                <button className="ui-button" type="button" disabled={busy || !!editor || !!selected.quoteError} onClick={() => {
                                    setSuccess("");
                                    setEditor({ kind: "quote", venueId: selected.venue.id });
                                }}>הוספת הצעת מחיר</button>
                                <button className="ui-button ui-button--secondary" type="button" disabled={busy || !!editor}
                                    onClick={() => setComparing(true)}>השוואת הצעות</button>
                                <VenueExportButton key={selected.venue.id} weddingId={weddingId} venueId={selected.venue.id}
                                    disabled={!selected.quotes.length} label="ייצוא הצעות האולם לאקסל" />
                            </div>
                            {selected.quoteError && <p className="ui-error" role="alert">{selected.quoteError}</p>}
                            {!selected.quoteError && !selected.quotes.length && <p>עדיין אין הצעות מחיר לאולם הזה.</p>}
                            {editor?.kind === "quote" && editor.venueId === selected.venue.id && <VenueOfferForm key={`quote-${editor.venueId}-${editor.quote?.id ?? "new"}`}
                                initial={editor.quote} onCancel={closeEditor} onSave={async (input) => {
                                    await mutate((signal) => api.saveQuote(editor.venueId, input, signal, editor.quote?.id), (saved) => {
                                        setRows((current) => current.map((row) => row.venue.id === editor.venueId ? {
                                            ...row, quotes: editor.quote
                                                ? row.quotes.map((quote) => quote.id === saved.id ? saved : quote)
                                                : [...row.quotes, saved],
                                        } : row));
                                        closeEditor(); setSuccess("הצעת המחיר נשמרה.");
                                    });
                                }} />}
                            {!editor && selected.quotes.some((quote) => !quote.is_archived) &&
                                <Suspense key={`pricing-${selected.venue.id}`} fallback={<p role="status">טוענים תמחור…</p>}>
                                    <VenuePricing weddingId={weddingId} venueId={selected.venue.id} quotes={selected.quotes}
                                        edit={(quote) => setEditor({ kind: "quote", venueId: selected.venue.id, quote })} />
                                </Suspense>}
                            <ul className="venue-quote-list" hidden={editor?.kind === "quote"}>
                                {[...selected.quotes].sort((a, b) => Number(!!a.is_archived) - Number(!!b.is_archived)
                                    || Number(!!b.is_preferred) - Number(!!a.is_preferred) || b.id - a.id).map((quote) => (
                                    <li className="ui-panel" key={quote.id}>
                                        <h4><bdi>{offerName(quote)}</bdi></h4>
                                        <p>{quote.is_archived ? "בארכיון" : offerStatuses[quote.status ?? "draft"]}
                                            {quote.is_preferred && " · הצעה מועדפת"}</p>
                                        <dl className="venue-management-facts">
                                            <dt>תאריך האירוע</dt><dd>{offerDate(quote.event_date)}</dd>
                                            <dt>מחיר לאורח</dt><dd><bdi>{formatVenueMoney(quote.price_per_guest)}</bdi></dd>
                                            <dt>מינימום אורחים</dt><dd>{quote.minimum_guests ?? "לא ידוע"}</dd>
                                            <dt>עלויות נוספות</dt><dd><bdi>{formatVenueMoney(quote.additional_costs)}</bdi></dd>
                                        </dl>
                                        {!!quote.service_items?.length && <p>
                                            {quote.service_items.filter(({ status }) => status === "included").length} פריטים כלולים ·{" "}
                                            {quote.service_items.filter(({ status }) => status === "extra_cost").length} חיובים נפרדים
                                        </p>}
                                        <VenueOfferDetails offer={quote} />
                                        <div className="venue-management-actions">
                                            <button className="ui-button ui-button--secondary" type="button" disabled={busy || !!editor} onClick={() => {
                                                setEditor({ kind: "quote", venueId: selected.venue.id, quote });
                                            }}>עריכת הצעה</button>
                                            <VenueExportButton weddingId={weddingId} venueId={selected.venue.id} quoteId={quote.id}
                                                label="ייצוא הצעה לאקסל" />
                                            <button className="ui-button ui-button--secondary" type="button" disabled={busy}
                                                onClick={() => void changeOffer(selected.venue.id, quote.id)}>שכפול הצעה</button>
                                            <button className="ui-button ui-button--text" type="button" disabled={busy}
                                                aria-pressed={!!quote.is_preferred}
                                                onClick={() => void changeOffer(selected.venue.id, quote.id, { is_preferred: !quote.is_preferred })}>
                                                {quote.is_preferred ? "הסרה מהמועדפות" : "סימון כמועדפת"}</button>
                                            <button className="ui-button ui-button--text" type="button" disabled={busy}
                                                onClick={() => void changeOffer(selected.venue.id, quote.id, { is_archived: !quote.is_archived })}>
                                                {quote.is_archived ? "החזרה מהארכיון" : "העברה לארכיון"}</button>
                                            <button className="ui-button ui-button--text" type="button" disabled={busy}
                                                onClick={() => { setError(""); setRemoval({ venue: selected.venue, quote }); }}>מחיקת הצעה</button>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : !editor && (
                        <>
                            <div className="venue-management-filters ui-panel">
                                <label>חיפוש לפי שם או מיקום<input className="ui-input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                                <label>סינון לפי סטטוס<select className="ui-input" value={status} onChange={(event) => setStatus(event.target.value)}>
                                    <option value="">כל הסטטוסים</option>
                                    {Object.entries(venueStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                </select></label>
                                <label className="venue-checkbox"><input type="checkbox" checked={favoritesOnly} onChange={(event) => setFavoritesOnly(event.target.checked)} />מועדפים בלבד</label>
                            </div>
                            {!filtered.length && <div className="ui-card ui-state">
                                <h2>{rows.length ? "לא נמצאו אולמות התואמים לחיפוש" : "רשימת האולמות שלכם מתחילה כאן"}</h2>
                                <p>{rows.length ? "נסו לשנות את החיפוש או הסינון." : "הוסיפו אולם כדי לשמור פרטים והצעות מחיר ולתכנן יחד."}</p>
                            </div>}
                            <ul className="venue-management-cards">
                                {filtered.map(({ venue, quotes, quoteError }) => {
                                    const upcomingMeeting = nextByVenue.get(venue.id);
                                    const cover = venue.images.find((image) => image.is_primary) ?? venue.images[0];
                                    return (
                                    <li className="ui-card" key={venue.id}>
                                        <div className="venue-card-cover"><VenuePhoto url={cover?.image_url} alt={cover?.alt_text} /></div>
                                        <p className="eyebrow">{venueStatuses[venue.status]}</p>
                                        <h2><bdi>{venue.name}</bdi></h2>
                                        {upcomingMeeting && <p className="venue-card-meeting">פגישה קרובה · <MeetingTime meeting={upcomingMeeting} /></p>}
                                        {venue.location && <p>{venue.location}</p>}
                                        {venue.capacity !== null && <p>קיבולת · {venue.capacity.toLocaleString("he-IL")} אורחים</p>}
                                        {quoteError && <p className="ui-error">{quoteError}</p>}
                                        {quotes.length > 0 && <p>{quotes.length} הצעות מחיר שמורות</p>}
                                        {quotes.at(-1)?.price_per_guest != null &&
                                            <p>תעריף בסיס בהצעה האחרונה · <bdi>{formatVenueMoney(quotes.at(-1)?.price_per_guest)}</bdi> לאורח</p>}
                                        <div className="venue-management-actions">
                                            <button className="ui-button ui-button--secondary" type="button" disabled={busy}
                                                aria-pressed={venue.is_favorite} aria-label={`מועדף: ${venue.name}`}
                                                onClick={() => void toggleFavorite(venue)}>{venue.is_favorite ? "♥ מועדף" : "♡ הוספה למועדפים"}</button>
                                            <button className="ui-button" type="button" disabled={busy} onClick={() => setSelectedId(venue.id)}>פרטים והצעות מחיר</button>
                                            <button className="ui-button ui-button--text" type="button" disabled={busy} onClick={() => {
                                                setEditor({ kind: "venue", venue });
                                            }}>עריכת אולם</button>
                                            <button className="ui-button ui-button--text" type="button" disabled={busy}
                                                onClick={() => { setError(""); setRemoval({ venue }); }}>מחיקת אולם</button>
                                        </div>
                                    </li>
                                    );
                                })}
                            </ul>
                        </>
                    )}

                </>
            )}
            {removal && <DeleteDialog removal={removal} busy={busy} error={error} onClose={() => { setRemoval(null); setError(""); }}
                onConfirm={() => void confirmRemoval()} />}
        </section>
    );
}
