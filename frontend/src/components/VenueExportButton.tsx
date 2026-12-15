import { useEffect, useRef, useState } from "react";
import { VenueApiError, venuesApi, type ComparisonScenario } from "../api/venues";

export default function VenueExportButton({ weddingId, label, disabled, venueId, quoteId, scenario }: {
    weddingId: number; label: string; disabled?: boolean; venueId?: number; quoteId?: number;
    scenario?: ComparisonScenario;
}) {
    const request = useRef<AbortController | null>(null);
    const [status, setStatus] = useState<{ kind: "loading" | "done" | "error"; text: string }>();
    useEffect(() => () => request.current?.abort(), []);

    async function download() {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        setStatus({ kind: "loading", text: "מכינים קובץ Excel…" });
        try {
            const api = venuesApi(weddingId);
            if (scenario) await api.downloadComparison(scenario, controller.signal);
            else await api.downloadOffers(controller.signal, venueId, quoteId);
            if (!controller.signal.aborted) setStatus({ kind: "done", text: "ההורדה התחילה." });
        } catch (error) {
            if (!controller.signal.aborted) setStatus({ kind: "error", text: error instanceof VenueApiError
                ? error.message : "הורדת הקובץ נכשלה. בדקו את החיבור ונסו שוב." });
        } finally {
            if (request.current === controller) request.current = null;
        }
    }

    return <div className="venue-export-action">
        <button type="button" className="ui-button ui-button--secondary" disabled={disabled || status?.kind === "loading"}
            onClick={() => void download()}>{label}</button>
        {status && <p className={status.kind === "error" ? "ui-error" : "ui-status"}
            role={status.kind === "error" ? "alert" : "status"}>{status.text}</p>}
    </div>;
}
