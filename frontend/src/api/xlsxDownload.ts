export const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function saveXlsx(response: Response, fallback: string, signal: AbortSignal) {
    const name = /filename="?([\w.-]+\.xlsx)"?(?:;|$)/i.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    const blob = await response.blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name ?? fallback;
    document.body.append(link);
    try { link.click(); }
    finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}
