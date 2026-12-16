import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createServer } from "vite";

const dom = new JSDOM("<div id='app'></div>", { url: "http://localhost:5173/" });
const container = dom.window.document.querySelector("#app");
const originalFormData = globalThis.FormData;
let server, createRoot, VenuesPage, root;
let venues, quotes, calls;

const venue = (id = 1, name = "אולם לבדיקה") => ({
    id, name, location: "חיפה", contact_name: "", phone: "", website: "", capacity: 250,
    notes: "", description: "", images: [], status: "interested", is_favorite: false,
    created_at: "2026-11-19T10:00:00Z", updated_at: "2026-11-19T10:00:00Z",
});
const quote = (id = 1) => ({
    id, event_date: null, price_per_guest: "350.10", minimum_guests: 200,
    additional_costs: "1000.09", notes: "",
    created_at: "2026-11-19T10:00:00Z", updated_at: "2026-11-19T10:00:00Z",
});
const website = "https://venue.example.com/";
const token = "A".repeat(43);
const candidate = (id) => ({ image_url: `${website}${id}.jpg`, source_url: website, alt_text: `תמונה ${id}` });
const savedImage = (id, is_primary = false) => ({
    ...candidate(id), id, is_primary, sort_order: id, created_at: "2026-11-19T10:00:00Z",
});
const preview = (count = 2) => ({
    preview_token: token, expires_in: 300, metadata: {
        source_url: website, name: "שם מהאתר", description: "תיאור מהאתר", address: "כתובת מהאתר",
        phone: "04-1234567", images: Array.from({ length: count }, (_, i) => candidate(i + 1)),
    },
});

function comparison(ids = [2, 1], guests = 280) {
    return {
        expected_guests: guests, cheapest_quote_id: ids[0], cheapest_quote_label: "Lowest known calculated cost",
        comparisons: ids.map((id, index) => ({
            quote_id: id, venue_id: 1, venue_name: "אולם לבדיקה", event_date: id === 1 ? "2027-05-02" : "2027-05-03",
            minimum_guests: 200, price_per_guest: "350.10", additional_costs: "12.34", notes: "",
            billable_guests: 300, meals_cost: "93.12", total_cost: index === 0 ? "12345678901234567.89" : "12345678901234569.06",
            difference_from_cheapest: index === 0 ? "0.00" : "1.17",
        })),
    };
}

const comparisonUrl = "/api/weddings/7/venues/compare/";
const offerSlots = () => [...container.querySelectorAll(".offer-slot")];

async function selectOption(select, value) {
    await act(() => {
        select.value = String(value);
        select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
}

async function selectOffer(index, offer, venue = 1) {
    await selectOption(offerSlots()[index].querySelectorAll("select")[0], venue);
    await selectOption(offerSlots()[index].querySelectorAll("select")[1], offer);
}

async function comparisonGuests(value) {
    const input = container.querySelector('[name="expected_guests"]');
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    await act(() => {
        setter.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
}

test("validates the inputs and compares up to four distinct quotes from the same venue", async (t) => {
    quotes = Array.from({ length: 5 }, (_, i) => ({ ...quote(i + 1), event_date: `2027-05-0${i + 2}` }));
    venues[0].images = [savedImage(1, true)];
    mockApi(t, (url, method, options) => {
        if (url !== comparisonUrl) return;
        assert.equal(method, "POST");
        assert.equal(options.credentials, "same-origin");
        assert.equal(options.headers["X-CSRFToken"], "venues-test");
        assert.deepEqual(JSON.parse(options.body), { expected_guests: 280, quote_ids: [1, 2, 3, 4], rate_scenario: true });
        return Response.json(comparison([2, 1, 3, 4]));
    });
    await render();
    await click("השוואת אולמות");
    assert.equal(document.activeElement.id, "comparison-title");
    for (const value of ["", "-2", "4.5", "9007199254740992"]) {
        await comparisonGuests(value);
        await click("השוו הצעות");
        assert.match(container.querySelector('[role="alert"]').textContent, /שלם וחיובי/);
    }
    await comparisonGuests("280");
    await selectOffer(0, 1);
    await click("השוו הצעות");
    assert.match(container.querySelector('[role="alert"]').textContent, /הצעות שונות/);
    assert.equal(calls.some(({ url }) => url === comparisonUrl), false);
    await selectOffer(1, 2);
    const secondOptions = offerSlots()[1].querySelectorAll("select")[1].options;
    assert.equal(secondOptions[1].disabled, true);
    assert.match(secondOptions[2].textContent, /מס׳ 2.*2027/);
    for (const index of [2, 3]) {
        await click("הוספת הצעה להשוואה");
        await selectOffer(index, index + 1);
    }
    assert.equal(offerSlots().length, 4);
    assert.ok(![...container.querySelectorAll("button")].some((button) => button.textContent === "הוספת הצעה להשוואה"));
    await click("השוו הצעות");
    const table = container.querySelector(".comparison-table");
    const cards = container.querySelector(".comparison-cards");
    assert.match(table.querySelector("thead .comparison-lowest-column").textContent, /מס׳ 2.*העלות המחושבת הנמוכה ביותר/);
    assert.equal(table.querySelector("img").src, candidate(1).image_url);
    for (const layout of [table, cards]) {
        assert.match(layout.textContent, /12,345,678,901,234,567\.89/);
        assert.match(layout.textContent, /93\.12/);
        assert.match(layout.textContent, /1\.17/);
        assert.match(layout.textContent, /אורחים לחיוב/);
    }
    assert.equal(cards.children.length, 4);
    await comparisonGuests("281");
    assert.equal(container.querySelector(".comparison-results"), null);
    await click("חזרה לניהול אולמות");
    assert.ok(container.querySelector(".venue-management-cards"));
});

test("shows an empty state when there are fewer than two quotes", async (t) => {
    mockApi(t);
    await render();
    await click("השוואת אולמות");
    assert.match(container.textContent, /יש לשמור לפחות שתי הצעות מחיר/);
    assert.equal(container.querySelector(".comparison-form"), null);
});

for (const [status, expected] of [[403, /לא ניתן לאמת/], [404, /אינם זמינים/], [503, /לא הצלחנו להשלים/]]) {
    test(`localizes comparison errors for HTTP ${status} without losing the selection`, async (t) => {
        quotes.push(quote(2));
        mockApi(t, (url) => url === comparisonUrl ? Response.json({ detail: "internal details" }, { status }) : undefined);
        await render();
        await click("השוואת אולמות");
        await comparisonGuests("280");
        await selectOffer(0, 1);
        await selectOffer(1, 2);
        await click("השוו הצעות");
        assert.match(container.querySelector('[role="alert"]').textContent, expected);
        assert.doesNotMatch(container.textContent, /internal details/);
        assert.deepEqual(offerSlots().map((slot) => slot.querySelectorAll("select")[1].value), ["1", "2"]);
    });
}

test("aborts comparisons after guest changes, selection changes, and wedding switches", async (t) => {
    quotes.push(quote(2), quote(3));
    const pending = [];
    mockApi(t, (url, _method, { signal }) => {
        if (url === comparisonUrl) {
            const request = { ...Promise.withResolvers(), signal };
            pending.push(request);
            return request.promise;
        }
        if (url === "/api/weddings/8/venues/") return Response.json([venue(8, "אולם בחתונה השנייה")]);
        if (url === "/api/weddings/8/venues/8/quotes/") return Response.json([quote(81), quote(82)]);
    });
    await render();
    await click("השוואת אולמות");
    await comparisonGuests("280");
    await selectOffer(0, 1);
    await selectOffer(1, 2);
    await click("השוו הצעות");
    assert.match(container.textContent, /מחשבים את עלויות ההצעות/);
    await comparisonGuests("285");
    assert.equal(pending[0].signal.aborted, true);
    await act(() => pending[0].resolve(Response.json(comparison())));
    assert.equal(container.querySelector(".comparison-results"), null);
    await click("השוו הצעות");
    await click("הוספת הצעה להשוואה");
    await selectOffer(2, 3);
    assert.equal(pending[1].signal.aborted, true);
    await act(() => pending[1].resolve(Response.json(comparison([2, 1], 285))));
    assert.equal(container.querySelector(".comparison-results"), null);
    await click("השוו הצעות");
    await render(8);
    assert.equal(pending[2].signal.aborted, true);
    await act(() => pending[2].resolve(Response.json(comparison([2, 1, 3], 285))));
    await click("השוואת אולמות");
    assert.ok(offerSlots().every((slot) => slot.querySelector("select").value === ""));
    await selectOption(offerSlots()[0].querySelector("select"), 8);
    assert.deepEqual([...offerSlots()[0].querySelectorAll("select")[1].options].map((option) => option.value), ["", "81", "82"]);
    assert.equal(container.querySelector(".comparison-results"), null);
});

test("downloads the four export scopes with the exact same-venue comparison scenario", async (t) => {
    quotes = [quote(1), { ...quote(2), title: "חלופה", pricing: { variants: [{ label: "אמצע שבוע", adult_price: "295.00" }] },
        service_items: [{ name: "תוספת", category: "בר", status: "optional", unit: "fixed", price: "200.00" }] }];
    const filename = "Knotiqo_Venue_Offers_2026-12-06.xlsx";
    const downloads = [];
    const file = new Blob(["fixture"]);
    t.mock.method(URL, "createObjectURL", () => "blob:venue-test");
    t.mock.method(dom.window.HTMLAnchorElement.prototype, "click", function () { downloads.push(this.download); });
    const pending = Promise.withResolvers();
    const exported = () => {
        const response = new Response(null, { headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": 'attachment; filename="' + filename + '"',
        } });
        response.blob = async () => file;
        return response;
    };
    mockApi(t, (url, _method, options) => {
        if (url === comparisonUrl) return Response.json(comparison());
        if (url.endsWith("/offers/export/")) return pending.promise;
        if (url.endsWith("/compare/export/")) {
            assert.equal(options.headers["X-CSRFToken"], "venues-test");
            assert.equal(options.credentials, "same-origin");
            assert.deepEqual(JSON.parse(options.body), {
                expected_guests: 280, quote_ids: [1, 2], variants: { 2: 0 }, rate_scenario: true, upgrades: { 2: [0] },
                revisions: { 1: quotes[0].updated_at, 2: quotes[1].updated_at },
            });
        }
        if (url.endsWith("/export/")) return exported();
    });
    await render();
    await click("ייצוא כל ההצעות לאקסל");
    assert.match(container.textContent, /מכינים קובץ/);
    assert.equal([...container.querySelectorAll("button")].find((button) => button.textContent === "ייצוא כל ההצעות לאקסל").disabled, true);
    await act(() => pending.resolve(exported()));
    assert.match(container.textContent, /ההורדה התחילה/);
    await click("פרטים והצעות מחיר");
    await click("ייצוא הצעות האולם לאקסל");
    await click("ייצוא הצעה לאקסל", container.querySelector(".venue-quote-list > li"));
    await click("השוואת הצעות");
    assert.doesNotMatch(container.textContent, /ייצוא השוואה לאקסל/);
    await comparisonGuests("280");
    await selectOffer(0, 1);
    await selectOffer(1, 2);
    await click("בחירת תעריף", offerSlots()[1].querySelector(".venue-rate-match"));
    await act(() => offerSlots()[1].querySelector('input[type="checkbox"]').click());
    await click("השוו הצעות");
    await click("ייצוא השוואה לאקסל");
    assert.deepEqual(downloads, Array(4).fill(filename));
    assert.deepEqual(calls.filter(({ url }) => url.endsWith("/export/")).map(({ url }) => url), [
        "/api/weddings/7/venues/offers/export/", "/api/weddings/7/venues/1/quotes/export/",
        "/api/weddings/7/venues/1/quotes/2/export/", "/api/weddings/7/venues/compare/export/",
    ]);
    await comparisonGuests("281");
    assert.doesNotMatch(container.textContent, /ייצוא השוואה לאקסל/);
});

test("explains a wedding with no offers and localizes export errors", async (t) => {
    quotes = [];
    mockApi(t, (url) => url.endsWith("/offers/export/") ?
        Response.json({ error: { code: "export_limit" } }, { status: 422 }) : undefined);
    await render();
    assert.match(container.textContent, /אפשר לייצא לאחר שמירת הצעת מחיר/);
    assert.equal([...container.querySelectorAll("button")].find((button) => button.textContent === "ייצוא כל ההצעות לאקסל").disabled, true);
    quotes = [quote()];
    await click("רענון הרשימה");
    await click("ייצוא כל ההצעות לאקסל");
    assert.match(container.querySelector('[role="alert"]').textContent, /חורג ממגבלות Excel/);
});

async function openImport() {
    await click("פרטים והצעות מחיר");
    await click("ייבוא פרטים ותמונות");
}

async function changeWebsite(value) {
    const input = container.querySelector('.venue-import input[name="website"]');
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    await act(() => {
        setValue.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
}

test("imports a preview from the saved website, limits selection, saves the exact contract, and refreshes the cover", async (t) => {
    venues[0].website = website;
    mockApi(t, (url, method, options) => {
        if (url.endsWith("/metadata-preview/")) {
            assert.equal(method, "POST");
            assert.equal(options.headers["X-CSRFToken"], "venues-test");
            assert.deepEqual(JSON.parse(options.body), {});
            return Response.json(preview(21));
        }
        if (url === "/api/weddings/7/venues/1/images/" && method === "POST") {
            assert.deepEqual(JSON.parse(options.body), {
                preview_token: token, images: Array.from({ length: 20 }, (_, i) => ({ image_url: candidate(i + 1).image_url })),
            });
            assert.equal(options.credentials, "same-origin");
            venues[0].images = [savedImage(1, true), savedImage(2)];
            return Response.json({ images: venues[0].images });
        }
        if (url === "/api/weddings/7/venues/1/" && method === "GET") {
            return Response.json({ ...venues[0], name: "שם מעודכן מהשרת" });
        }
    });
    await render();
    assert.match(container.querySelector(".venue-card-cover").textContent, /עדיין אין תמונות/);
    await openImport();
    assert.equal(container.querySelector('.venue-import input[name="website"]').value, website);
    await click("תצוגה מקדימה");
    assert.match(container.textContent, /שם מהאתר.*תיאור מהאתר.*כתובת מהאתר.*04-1234567/s);
    assert.match(container.querySelector("#venue-detail-title").textContent, /אולם לבדיקה/);
    const choices = [...container.querySelectorAll(".venue-candidate input")];
    assert.equal(choices.length, 21);
    for (const choice of choices.slice(0, 20)) await act(() => choice.click());
    assert.equal(choices[20].disabled, true);
    await act(() => choices[19].click());
    assert.equal(choices[20].disabled, false);
    await act(() => choices[19].click());
    await click("שמירת התמונות שנבחרו");
    assert.equal(container.querySelectorAll(".venue-media > .venue-gallery li").length, 2);
    assert.match(container.querySelector("#venue-detail-title").textContent, /שם מעודכן מהשרת/);
    assert.equal(calls.some(({ method }) => method === "PATCH"), false);
    await click("חזרה לאולמות");
    const cover = container.querySelector(".venue-card-cover img");
    assert.equal(cover.src, candidate(1).image_url);
    await act(() => cover.dispatchEvent(new dom.window.Event("error")));
    assert.match(container.querySelector(".venue-card-cover").textContent, /התמונה אינה זמינה/);
});

test("uses an override website and confirms image deletion before refreshing the gallery", async (t) => {
    const override = "https://different.example.com/";
    venues[0] = { ...venues[0], website, images: [savedImage(1, true), savedImage(2)] };
    mockApi(t, (url, method, options) => {
        if (url.endsWith("/metadata-preview/")) {
            assert.deepEqual(JSON.parse(options.body), { website: override });
            return Response.json(preview());
        }
        if (url.endsWith("/images/1/")) {
            assert.equal(method, "DELETE");
            assert.equal(options.headers["X-CSRFToken"], "venues-test");
            assert.equal(options.body, undefined);
            venues[0].images = [savedImage(2)];
            return new Response(null, { status: 204 });
        }
        if (url === "/api/weddings/7/venues/1/") return Response.json(venues[0]);
    });
    await render();
    await openImport();
    await changeWebsite(override);
    await click("תצוגה מקדימה");
    await click("מחיקת תמונה");
    assert.match(container.querySelector("dialog").textContent, /להסיר את התמונה/);
    await click("ביטול", container.querySelector("dialog"));
    assert.equal(calls.some(({ method }) => method === "DELETE"), false);
    await click("מחיקת תמונה");
    await click("אישור מחיקה", container.querySelector("dialog"));
    assert.deepEqual([...container.querySelectorAll(".venue-media > .venue-gallery img")].map(({ src }) => src), [candidate(2).image_url]);
    assert.match(container.textContent, /התמונה הוסרה מהגלריה/);
});

for (const [status, code, expected] of [
    [429, "preview_rate_limited", /יותר מדי ניסיונות/],
    [502, "inaccessible_website", /לא הצלחנו להגיע לאתר/],
    [403, "", /לא ניתן לאמת/],
    [0, "", /החיבור לשרת נכשל/],
]) {
    test(`shows a localized media error for ${status || "a failed connection"}`, async (t) => {
        venues[0].website = website;
        mockApi(t, (url) => url.endsWith("/metadata-preview/")
            ? status ? Response.json({ error: { code, message: "private detail" } }, { status })
                : Promise.reject(new TypeError("private detail"))
            : undefined);
        await render();
        await openImport();
        await click("תצוגה מקדימה");
        assert.match(container.querySelector('[role="alert"]').textContent, expected);
        assert.doesNotMatch(container.textContent, /private detail/);
    });
}

test("prevents double submits and asks for a fresh preview after token expiry", async (t) => {
    venues[0].website = website;
    const pending = Promise.withResolvers();
    mockApi(t, (url) => {
        if (url.endsWith("/metadata-preview/")) return Response.json(preview());
        if (url.endsWith("/images/")) return pending.promise;
    });
    await render();
    await openImport();
    await click("תצוגה מקדימה");
    await act(() => container.querySelector(".venue-candidate input").click());
    const saveButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "שמירת התמונות שנבחרו");
    await act(() => { saveButton.click(); saveButton.click(); });
    assert.equal(calls.filter(({ url, method }) => url.endsWith("/images/") && method === "POST").length, 1);
    await act(() => pending.resolve(Response.json({ error: { code: "invalid_preview" } }, { status: 400 })));
    assert.match(container.querySelector('[role="alert"]').textContent, /תוקף התצוגה המקדימה פג/);
    assert.equal(container.querySelector(".venue-candidate"), null);
});

test("aborts old preview and save responses when navigating between venues and weddings", async (t) => {
    venues[0].website = website;
    venues.push({ ...venue(2, "אולם שני"), website });
    const latePreview = Promise.withResolvers();
    const lateSave = Promise.withResolvers();
    let previewSignal, saveSignal;
    mockApi(t, (url, method, options) => {
        if (url === "/api/weddings/8/venues/") return Response.json([]);
        if (url.endsWith("/1/metadata-preview/")) { previewSignal = options.signal; return latePreview.promise; }
        if (url.endsWith("/2/metadata-preview/")) return Response.json(preview());
        if (url.endsWith("/2/images/") && method === "POST") { saveSignal = options.signal; return lateSave.promise; }
    });
    await render();
    await openImport();
    await click("תצוגה מקדימה");
    await click("חזרה לאולמות");
    assert.equal(previewSignal.aborted, true);
    await click("פרטים והצעות מחיר", container.querySelectorAll(".venue-management-cards li")[1]);
    await act(() => latePreview.resolve(Response.json(preview())));
    assert.doesNotMatch(container.textContent, /שם מהאתר/);
    await click("ייבוא פרטים ותמונות");
    await click("תצוגה מקדימה");
    await act(() => container.querySelector(".venue-candidate input").click());
    await click("שמירת התמונות שנבחרו");
    await render(8);
    assert.equal(saveSignal.aborted, true);
    await act(() => lateSave.resolve(Response.json({ images: [savedImage(1, true)] })));
    assert.doesNotMatch(container.textContent, /התמונות נשמרו/);
    assert.equal(calls.some(({ url }) => url === "/api/weddings/7/venues/2/"), false);
});

before(async () => {
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    globalThis.HTMLElement = dom.window.HTMLElement;
    globalThis.FormData = dom.window.FormData;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    ({ createRoot } = await import("react-dom/client"));
    server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false, watch: null } });
    ({ default: VenuesPage } = await server.ssrLoadModule("/src/VenuesPage.tsx"));
});

after(async () => {
    await server?.close();
    dom.window.close();
    globalThis.FormData = originalFormData;
    delete globalThis.HTMLElement;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    delete globalThis.document;
    delete globalThis.window;
});

beforeEach(() => {
    root = createRoot(container);
    venues = [venue()];
    quotes = [quote()];
    calls = [];
    document.cookie = "csrftoken=venues-test";
});
afterEach(async () => { await act(() => root.unmount()); });

function mockApi(t, override) {
    t.mock.method(globalThis, "fetch", async (url, options = {}) => {
        const method = options.method ?? "GET";
        calls.push({ url, method, options });
        if (url === "/api/auth/csrf/") return Response.json({});
        const custom = override?.(url, method, options);
        if (custom !== undefined) return custom;
        assert.match(url, /^\/api\/weddings\/7\/venues\//);
        if (method !== "GET") {
            assert.equal(options.credentials, "same-origin");
            assert.equal(options.headers["X-CSRFToken"], "venues-test");
        }
        const body = options.body ? JSON.parse(options.body) : undefined;
        if (method === "GET") return Response.json(url.includes("/quotes/") ? quotes : venues);
        if (url.includes("/quotes/")) {
            const id = Number(url.match(/quotes\/(\d+)\//)?.[1]);
            if (method === "DELETE") {
                quotes = quotes.filter((entry) => entry.id !== id);
                return new Response(null, { status: 204 });
            }
            const saved = url.endsWith("/duplicate/")
                ? { ...structuredClone(quotes.find((item) => item.id === id)), id: quotes.at(-1).id + 1, status: "draft" }
                : { ...quote(), ...quotes.find((item) => item.id === id), ...body, id: id || quotes.at(-1).id + 1 };
            quotes = method === "POST" ? [...quotes, saved] : quotes.map((item) => item.id === id ? saved : item);
            return Response.json(saved, { status: method === "POST" ? 201 : 200 });
        }
        if (method === "DELETE") { venues = []; return new Response(null, { status: 204 }); }
        const saved = { ...venue(), ...body };
        venues = method === "POST" ? [...venues, { ...saved, id: 2 }] : [saved];
        return Response.json(venues.at(-1), { status: method === "POST" ? 201 : 200 });
    });
}

async function render(weddingId = 7) {
    await act(() => root.render(createElement(VenuesPage, { weddingId, weddingName: "החתונה שלנו" })));
}
async function click(text, scope = container) {
    const button = [...scope.querySelectorAll("button")].find((node) => node.textContent === text);
    assert.ok(button, text);
    await act(() => button.click());
}
async function save(values) {
    const form = container.querySelector("form");
    for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = String(value);
    await act(() => form.requestSubmit());
}

test("loads actual data and supports venue create, edit, favorite and confirmed cascade deletion", async (t) => {
    mockApi(t);
    await render();
    assert.match(container.textContent, /350\.10/);
    assert.match(container.textContent, /חיפה/);
    await click("הוספת אולם");
    await save({ name: "אולם חדש", location: "תל אביב" });
    assert.match(container.textContent, /פרטי האולם נשמרו/);
    const post = calls.find(({ method }) => method === "POST");
    assert.equal(JSON.parse(post.options.body).name, "אולם חדש");
    assert.equal(JSON.parse(post.options.body).capacity, null);
    assert.equal("wedding_id" in JSON.parse(post.options.body), false);

    await click("עריכת אולם", container.querySelector(".venue-management-cards li"));
    await save({ name: "שם מעודכן" });
    assert.match(container.textContent, /שם מעודכן/);
    const favoriteButton = container.querySelector('[aria-pressed]');
    await act(() => favoriteButton.click());
    assert.equal(container.querySelector('[aria-pressed]').getAttribute("aria-pressed"), "true");
    assert.deepEqual(JSON.parse(calls.findLast(({ method }) => method === "PATCH").options.body), { is_favorite: true });

    await click("מחיקת אולם");
    assert.match(container.querySelector("dialog").textContent, /תמחק גם את כל הצעות המחיר/);
    await click("ביטול", container.querySelector("dialog"));
    assert.equal(calls.some(({ method }) => method === "DELETE"), false);
    await click("מחיקת אולם");
    await click("אישור מחיקה", container.querySelector("dialog"));
    assert.equal(container.querySelectorAll(".venue-management-cards > li").length, 1);
    assert.doesNotMatch(container.textContent, /שם מעודכן/);
});

test("validates venue and quote inputs before writing HTTP requests", async (t) => {
    mockApi(t);
    await render();
    await click("הוספת אולם");
    await save({ name: " ", capacity: "1.5", website: "invalid" });
    assert.equal(container.querySelectorAll('[aria-invalid="true"]').length, 3);
    assert.equal(calls.some(({ method }) => method === "POST"), false);
    await click("ביטול");
    await click("פרטים והצעות מחיר");
    await click("הוספת הצעת מחיר");
    await save({ price_per_guest: "-1", minimum_guests: "0", additional_costs: "0.001" });
    assert.equal(container.querySelectorAll("input:invalid").length, 3);
    assert.match(container.querySelector('[role="alert"]').textContent, /בדקו את השדה/);
    assert.equal(calls.some(({ method }) => method === "POST"), false);
});

test("shows all quotes and creates, edits and deletes a quote using exact decimal strings", async (t) => {
    mockApi(t);
    await render();
    await click("פרטים והצעות מחיר");
    assert.equal(container.querySelectorAll(".venue-quote-list > li").length, 1);
    await click("הוספת הצעת מחיר");
    await save({ event_date: "2027-06-15", price_per_guest: "351.23", minimum_guests: "201",
        additional_costs: "1000.09", notes: "הצעה נוספת" });
    const post = calls.find(({ method }) => method === "POST");
    assert.equal(post.url, "/api/weddings/7/venues/1/quotes/");
    const body = JSON.parse(post.options.body);
    assert.equal(body.event_date, "2027-06-15");
    assert.equal(body.price_per_guest, "351.23");
    assert.equal(body.minimum_guests, 201);
    assert.equal(body.additional_costs, "1000.09");
    assert.equal(body.notes, "הצעה נוספת");
    assert.equal(body.pricing.vat_mode, "unknown");
    assert.equal(container.querySelectorAll(".venue-quote-list > li").length, 2);
    await click("עריכת הצעה", container.querySelector(".venue-quote-list > li"));
    await save({ price_per_guest: "350.11", minimum_guests: "220" });
    assert.match(container.textContent, /350\.11/);
    await click("מחיקת הצעה", container.querySelector(".venue-quote-list > li"));
    await click("אישור מחיקה", container.querySelector("dialog"));
    assert.equal(calls.findLast(({ method }) => method === "DELETE").url, "/api/weddings/7/venues/1/quotes/2/");
    assert.match(container.textContent, /הצעת המחיר נמחקה/);
});

test("edits structured terms and copies, prefers and archives independent offers", async (t) => {
    mockApi(t);
    await render();
    await click("פרטים והצעות מחיר");
    await click("הוספת הצעת מחיר");
    await click("הוספת פריט");
    await click("הוספת שאלה");
    await click("הוספת תעריף");
    const form = container.querySelector("form");
    const setField = (suffix, value) => {
        const input = [...form.elements].find((item) => item.name?.endsWith(suffix));
        assert.ok(input, suffix);
        input.value = value;
    };
    setField(".category", "סאונד");
    setField(".name", "הגברה");
    setField("service.0.status", "extra_cost");
    setField(".question", "מה כלול?");
    setField(".label", "סוף שבוע");
    setField(".adult_price", "310.00");
    await save({ title: "מסלול לערב", "pricing.vat_mode": "included", "guarantee.basis": "event_total",
        "terms.cancellation": "נדרש אישור בכתב" });
    const payload = JSON.parse(calls.find(({ method }) => method === "POST").options.body);
    assert.equal(payload.price_per_guest, null);
    assert.equal(payload.service_items[0].status, "extra_cost");
    assert.equal(payload.service_items[0].price, null);
    assert.equal(payload.terms.open_questions[0].status, "open");
    assert.equal(payload.terms.guarantee.basis, "event_total");
    assert.equal(payload.pricing.variants[0].adult_price, "310.00");
    let first = container.querySelector(".venue-quote-list > li");
    await click("שכפול הצעה", first);
    assert.equal(container.querySelectorAll(".venue-quote-list > li").length, 3);
    first = container.querySelector(".venue-quote-list > li");
    await click("סימון כמועדפת", first);
    assert.match(container.textContent, /הצעה מועדפת/);
    await click("העברה לארכיון", first);
    assert.match(container.textContent, /בארכיון/);
});

test("reopens an incomplete draft after reload and compares its edited same-date copy", async (t) => {
    mockApi(t, (url, method, options) => {
        if (url !== comparisonUrl || method !== "POST") return;
        const ids = JSON.parse(options.body).quote_ids;
        assert.deepEqual(ids, [2, 3]);
        const data = comparison(ids);
        data.comparisons.forEach((result) => Object.assign(result, quotes.find(({ id }) => id === result.quote_id)));
        return Response.json(data);
    });
    await render();
    await click("פרטים והצעות מחיר");
    await click("הוספת הצעת מחיר");
    const form = container.querySelector("form");
    assert.equal(form.dir, "rtl");
    await click("הוספת שדה מותאם", form);
    await click("הוספת שדה מותאם", form);
    await save({ title: "טיוטת ערב", event_date: "2027-06-15", "terms.quoted_weekday": "שלישי",
        "custom.0.label": "שעת סיום", "custom.0.value": "01:30", "custom.1.label": "גישה לספקים",
        "terms.payment_conditions": "יתרה לאחר האירוע" });
    assert.equal(quotes.at(-1).status, "draft");
    assert.equal(quotes.at(-1).price_per_guest, null);
    assert.equal(quotes.at(-1).terms.custom_fields.length, 2);
    await click("שכפול הצעה", container.querySelector(".venue-quote-list > li"));
    await click("עריכת הצעה", container.querySelector(".venue-quote-list > li"));
    await save({ title: "חלופה לאותו ערב", "custom.0.value": "02:00", price_per_guest: "1,250.00" });
    assert.equal(quotes.at(-1).price_per_guest, "1250.00");
    assert.equal(quotes.at(-1).event_date, quotes[1].event_date);
    assert.equal(quotes[1].terms.custom_fields[0].value, "01:30");

    await act(() => root.unmount());
    root = createRoot(container);
    await render();
    await click("פרטים והצעות מחיר");
    await click("עריכת הצעה", container.querySelector(".venue-quote-list > li"));
    assert.equal(container.querySelector("form").elements.namedItem("custom.0.value").value, "02:00");
    await click("ביטול");
    await click("השוואת הצעות");
    await comparisonGuests("280");
    await selectOffer(0, 2);
    await selectOffer(1, 3);
    await click("השוו הצעות");
    assert.match(container.querySelector(".comparison-table").textContent, /02:00/);
});

test("keeps other venues usable and preserves editor input after a scoped 404", async (t) => {
    venues.push({ ...venue(), id: 2, name: "אולם אחר" });
    mockApi(t, (url, method) => {
        if (url.endsWith("/2/quotes/") || (method === "POST" && url.endsWith("/1/quotes/"))) {
            return Response.json({}, { status: 404 });
        }
    });
    await render();
    assert.equal(container.querySelectorAll(".venue-management-cards > li").length, 2);
    await click("פרטים והצעות מחיר", container.querySelector(".venue-management-cards > li:last-child"));
    assert.match(container.querySelector('[role="alert"]').textContent, /אינם זמינים בחתונה הזו/);
    assert.doesNotMatch(container.textContent, /עדיין אין הצעות מחיר/);
    await click("חזרה לאולמות");
    await click("פרטים והצעות מחיר");
    await click("הוספת הצעת מחיר");
    await save({ title: "טיוטה שנשארת פתוחה" });
    assert.match(container.querySelector('form [role="alert"]').textContent, /אינם זמינים בחתונה הזו/);
    assert.equal(container.querySelector("form").elements.namedItem("title").value, "טיוטה שנשארת פתוחה");
});

test("smart Excel requires consent, displays provenance and submits only reviewed edits", async (t) => {
    const endpoints = [];
    mockApi(t, (url, _method, options) => {
        if (!url.includes("/import/")) return;
        const endpoint = url.split("/").at(-2);
        endpoints.push(endpoint);
        if (endpoint === "inspect") return Response.json({ official: false, worksheets: [{ name: "Rates", columns: [], suggested: {}, wide: false }] });
        if (endpoint === "analyze") {
            assert.deepEqual(JSON.parse(options.body.get("selection")), { sheets: ["Rates"], consent: true });
            return Response.json({ schema: { "אולמות": { name: "שם האולם" } }, questions: [],
                rows: [{ table: "אולמות", venue_key: "v", offer_key: "", fields: {
                    name: { value: "Original", source: "Original", sheet: "Rates", cell: "A1", status: "direct", explanation: "" },
                } }] });
        }
        assert.equal(options.body.get("workbook"), null);
        const review = JSON.parse(options.body.get("review"));
        assert.equal(review.rows[0].fields.name, "Corrected");
        if (endpoint === "preview") return Response.json({ token: "signed", venues: [], issues: [], skipped_sheets: [], skipped_fields: [] });
        assert.equal(options.body.get("token"), "signed");
        return Response.json({ venues_created: 1, offers_created: 0, offers_updated: 0 });
    });
    await render();
    await click("ייבוא חכם עם AI");
    for (let attempt = 0; !container.querySelector(".venue-import-wizard") && attempt < 30; attempt += 1) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    const wizard = container.querySelector(".venue-import-wizard");
    const file = wizard.querySelector('input[type="file"]');
    Object.defineProperty(file, "files", { value: [new dom.window.File(["fixture"], "venues.xlsx")] });
    await act(() => file.dispatchEvent(new window.Event("change", { bubbles: true })));
    const submit = () => act(() => wizard.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await submit();
    await submit();
    assert.deepEqual(endpoints, ["inspect"]);
    const checks = wizard.querySelectorAll('input[type="checkbox"]');
    await act(() => checks[0].click());
    await act(() => checks[1].click());
    await submit();
    assert.match(wizard.textContent, /Rates!A1/);
    const field = [...wizard.querySelectorAll("input")].find((node) => node.value === "Original");
    await act(() => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(field, "Corrected");
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    const approval = [...wizard.querySelectorAll('input[type="checkbox"]')].at(-1);
    await act(() => approval.click());
    await submit();
    assert.deepEqual(endpoints, ["inspect", "analyze", "preview"]);
    await submit();
    assert.deepEqual(endpoints, ["inspect", "analyze", "preview", "confirm"]);
});

test("progressive shared and individual conditions preserve repeated tiers and intersect stored dates", async (t) => {
    venues = [venue(), { ...venue(), id: 2, name: "אולם שני" }];
    const summer = { label: "חלופה 1", season: "קיץ", weekdays: [0, 3], date_from: "2027-06-01", date_to: "2027-06-30" };
    quotes = [
        { ...quote(1), minimum_guests: 100, price_per_guest: null, pricing: { variants: [
            { ...summer, adult_price: "300.00", min_guests: 100 },
            { ...summer, adult_price: "280.00", min_guests: 150 },
            { label: "חלופה 3", weekdays: [4], adult_price: "500.00" },
        ] } },
        { ...quote(2), price_per_guest: null, pricing: { variants: [
            { ...summer, weekdays: [0], date_from: "2027-06-10", adult_price: "320.00" },
        ] } },
    ];
    const posts = [];
    mockApi(t, (url, method, options) => {
        if (url === comparisonUrl) { posts.push(JSON.parse(options.body)); return Response.json(comparison([1, 2])); }
        if (method === "GET" && url.includes("/quotes/")) return Response.json([quotes[url.includes("/venues/2/") ? 1 : 0]]);
    });
    await render();
    await click("השוואת אולמות");
    await comparisonGuests("155");
    await selectOffer(0, 1, 1);
    await selectOffer(1, 2, 2);
    assert.match(offerSlots()[0].textContent, /מינימום 100/);
    assert.match(offerSlots()[0].textContent, /מינימום 150/);
    assert.match(offerSlots()[0].textContent, /כמה תעריפים מתאימים/);
    await click("תנאים משותפים");
    const shared = container.querySelector(".comparison-form > fieldset .venue-rate-filters");
    assert.ok(shared);
    await click("קיץ", shared);
    await selectOption(shared.querySelector("select"), "2027-06-10|2027-06-30");
    await click("חמישי", shared);
    assert.match(offerSlots()[1].textContent, /אין תעריף/);
    await click("השוו הצעות");
    assert.equal(posts.length, 0);
    await click("שני", shared);
    await click("השוו הצעות");
    assert.equal(posts.length, 0);
    const tiers = offerSlots()[0].querySelectorAll(".venue-rate-match");
    assert.equal(tiers.length, 2);
    await click("בחירת תעריף", tiers[1]);
    await click("השוו הצעות");
    assert.deepEqual(posts[0].variants, { 1: 1, 2: 0 });
    assert.equal(posts[0].rate_scenario, true);
    await click("תנאים לכל הצעה");
    await click("שישי", offerSlots()[0]);
    assert.equal(offerSlots()[0].querySelectorAll(".venue-rate-match").length, 1);
    assert.doesNotMatch(offerSlots()[1].textContent, /אין תעריף/);
    await click("השוו הצעות");
    assert.deepEqual(posts[1].variants, { 1: 2, 2: 0 });
});

test("compares imported seasonal rates on the selected venue page", async (t) => {
    quotes = [{ ...quote(1), title: "הצעת בדיקה", pricing: { variants: [
        { label: "חלופה 1", season: "חורף", weekdays: [6, 0, 1, 2], adult_price: "300.00", min_guests: 120 },
        { label: "חלופה 2", season: "קיץ", weekdays: [3], adult_price: "350.00" },
    ] } }];
    mockApi(t, (url) => {
        if (!url.endsWith("/venues/1/rates/")) return;
        return Response.json({ expected_guests: 100, rates: [
            { quote_id: 1, variant_index: 0, minimum_guests: 120, below_minimum: true, price_per_guest: "300.00",
                applicable: true, estimated: false, issues: [], charges: [{ name: "חיוב עונתי", applicability: "required", amount: "500.00" }],
                total_cost: "36500.00", effective_cost: "365.00", difference: "0.00" },
            { quote_id: 1, variant_index: 1, minimum_guests: 100, below_minimum: false, price_per_guest: "350.00",
                applicable: true, estimated: false, issues: ["charge_scope"], charges: [], total_cost: null, known_subtotal: "35000.00" },
        ] });
    });
    await render();
    await click("פרטים והצעות מחיר");
    for (let attempt = 0; !container.querySelector('[aria-label="תמחור האולם"]') && attempt < 30; attempt += 1) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    const section = container.querySelector('[aria-label="תמחור האולם"]');
    assert.match(section.textContent, /חורף · ראשון–רביעי/);
    assert.doesNotMatch(section.textContent, /חלופה 1/);
    await click("השוואת תעריפים באולם", section);
    assert.equal(section.querySelector('input[type="number"]').value, "100");
    assert.match(section.textContent, /נמוך מהמינימום/);
    assert.match(section.textContent, /אומדן חלקי/);
    assert.match(section.textContent, /חיוב עונתי/);
    assert.match(section.textContent, /365\.00/);
    await click("קיץ", section);
    const results = section.querySelector("ul.venue-quote-list");
    assert.match(results.textContent, /קיץ · חמישי/);
    assert.doesNotMatch(results.textContent, /חורף/);
    assert.ok(container.querySelector("#venue-detail-title"));
});

test("maps an Excel worksheet, reviews choices, and confirms separately", async (t) => {
    const importUrl = "/api/weddings/7/venues/offers/import/";
    const venueKey = "venue-group";
    const offerKey = "offer-row";
    mockApi(t, (url, method, options) => {
        if (!url.startsWith(importUrl)) return;
        assert.equal(method, "POST");
        assert.equal(options.body.get("workbook").name, "venues.xlsx");
        if (url.endsWith("inspect/")) return Response.json({ official: false, worksheets: [{
            name: "הצעות", columns: [{ id: "1", label: "Venue" }, { id: "2", label: "מחיר מנה" }],
            suggested: { venue: "1", adult_price: "2" }, wide: false,
        }] });
        const config = JSON.parse(options.body.get("config"));
        assert.deepEqual(config.mapping, { venue: "1", adult_price: "2" });
        if (url.endsWith("preview/")) return Response.json({
            token: "read-only-preview", issues: [], skipped_sheets: ["אורחים"], skipped_fields: [],
            venues: [{ key: venueKey, source: { sheet: "הצעות", row: 2 }, data: { name: "אולם בדיקה" },
                choices: ["skip", "create"], default: "create", matches: [], offers: [{
                    key: offerKey, source: { sheet: "הצעות", row: 2 }, data: { title: "חבילת ערב", price_per_guest: "300.00" },
                    choices: ["skip", "create"], default: "create", matches: [], detail_sources: {},
                    details: [{ key: "rate-to-exclude", path: "pricing.variants", index: 0,
                        source: { sheet: "הצעות", row: 3 }, label: "חלופה לבדיקה" }],
                }] }],
        });
        assert.equal(options.body.get("token"), "read-only-preview");
        const decisions = JSON.parse(options.body.get("decisions"));
        assert.equal(decisions.offers[offerKey], "skip");
        assert.deepEqual(decisions.details, ["rate-to-exclude"]);
        return Response.json({ venues_created: 1, offers_created: 0, offers_updated: 0 });
    });
    await render();
    assert.equal(container.querySelector('a[download]').getAttribute("href"), "/api/weddings/7/venues/offers/template/");
    await click("ייבוא הצעות מאקסל");
    for (let attempt = 0; !container.querySelector(".venue-import-wizard") && attempt < 30; attempt += 1) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    }
    const file = container.querySelector('.venue-import-wizard input[type="file"]');
    assert.ok(file);
    Object.defineProperty(file, "files", { value: [new dom.window.File(["mock"], "venues.xlsx")] });
    await act(() => file.dispatchEvent(new window.Event("change", { bubbles: true })));
    const wizard = container.querySelector(".venue-import-wizard");
    await act(() => wizard.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await selectOption(wizard.querySelector("select"), "הצעות");
    await act(() => wizard.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    assert.match(wizard.textContent, /חבילת ערב/);
    assert.match(wizard.textContent, /גיליונות שדולגו.*אורחים/);
    assert.ok(!calls.some(({ url }) => url.endsWith("confirm/")));
    const detail = wizard.querySelector('.venue-import-offer input[type="checkbox"]');
    await act(() => detail.click());
    assert.equal(detail.checked, false);
    await selectOption(wizard.querySelector(".venue-import-offer select"), "skip");
    await act(() => wizard.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    assert.match(container.textContent, /הייבוא הסתיים/);
});

test("renders incomplete totals, rate selection and service differences for two offers", async (t) => {
    quotes = [
        { ...quote(1), title: "חבילה ראשונה", pricing: { variants: [{ label: "ערב", adult_price: "280.00" }] },
            service_items: [{ category: "בר", name: "משקאות", status: "included" }] },
        { ...quote(2), title: "חבילה שנייה", service_items: [{ category: "בר", name: "משקאות", status: "unknown" }] },
    ];
    mockApi(t, (url, _method, options) => {
        if (url !== comparisonUrl) return;
        assert.deepEqual(JSON.parse(options.body).variants, { 1: 0 });
        const data = comparison([2, 1]);
        Object.assign(data.comparisons[1], { total_cost: null, difference_from_cheapest: null, rate_label: "ערב",
            known_subtotal: "49000.00", pricing_issues: ["required_extra"] });
        return Response.json(data);
    });
    await render();
    await click("השוואת אולמות");
    await comparisonGuests("280");
    await selectOffer(0, 1);
    await selectOffer(1, 2);
    await click("בחירת תעריף", offerSlots()[0].querySelector(".venue-rate-match"));
    await click("השוו הצעות");
    const result = container.querySelector(".comparison-table");
    assert.match(result.textContent, /חלקי/);
    assert.match(result.textContent, /חיוב חובה שטרם תומחר/);
    assert.match(result.textContent, /כלול בהצעה זו בלבד לפי המידע שנרשם/);
    assert.match(result.textContent, /חבילה ראשונה/);
});

for (const [status, message] of [[400, /בדקו את השדות/], [401, /לא ניתן לאמת/],
    [403, /לא ניתן לאמת/], [404, /אינם זמינים/], [503, /לא הצלחנו להשלים/]]) {
    test(`shows safe HTTP ${status} mutation errors and preserves the form`, async (t) => {
        mockApi(t, (_url, method) => method === "POST"
            ? Response.json({ name: ["provider internal details"] }, { status }) : undefined);
        await render();
        await click("הוספת אולם");
        await save({ name: "שם תקין" });
        assert.match(container.querySelector('[role="alert"]').textContent, message);
        assert.ok(container.querySelector("form"));
        assert.doesNotMatch(container.textContent, /provider internal details/);
        assert.equal(container.querySelector('button[type="submit"]').disabled, false);
    });
}

test("aborts an old wedding load and ignores its late response", async (t) => {
    const pending = Promise.withResolvers();
    let oldSignal;
    t.mock.method(globalThis, "fetch", (url, options) => {
        if (url === "/api/weddings/7/venues/") { oldSignal = options.signal; return pending.promise; }
        assert.equal(url, "/api/weddings/8/venues/");
        return Promise.resolve(Response.json([]));
    });
    await render(7);
    assert.match(container.textContent, /טוענים אולמות/);
    await render(8);
    assert.equal(oldSignal.aborted, true);
    await act(() => pending.resolve(Response.json([venue(1, "אולם מהחתונה הקודמת")])));
    assert.doesNotMatch(container.textContent, /אולם מהחתונה הקודמת/);
    assert.match(container.textContent, /רשימת האולמות שלכם מתחילה כאן/);
});

test("filters by name, status and favorite state", async (t) => {
    venues.push({ ...venue(2, "אולם אחר"), location: "ירושלים", status: "booked", is_favorite: true });
    mockApi(t);
    await render();
    const search = container.querySelector('input[type="search"]');
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    await act(() => {
        setValue.call(search, "ירושלים");
        search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    assert.equal(container.querySelectorAll(".venue-management-cards li").length, 1);
    await act(() => {
        setValue.call(search, "");
        search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const favoriteFilter = container.querySelector(".venue-management-filters input[type=checkbox]");
    await act(() => favoriteFilter.click());
    assert.equal(container.querySelectorAll(".venue-management-cards li").length, 1);
    assert.match(container.querySelector(".venue-management-cards").textContent, /אולם אחר/);
    const select = container.querySelector(".venue-management-filters select");
    await act(() => { select.value = "interested"; select.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    assert.match(container.textContent, /לא נמצאו אולמות/);
});

test("keeps the confirmation dialog open when deletion fails", async (t) => {
    mockApi(t, (_url, method) => method === "DELETE" ? Response.json({}, { status: 404 }) : undefined);
    await render();
    await click("מחיקת אולם");
    await click("אישור מחיקה", container.querySelector("dialog"));
    assert.match(container.querySelector("dialog [role=alert]").textContent, /אינם זמינים/);
    assert.equal(container.querySelectorAll(".venue-management-cards li").length, 1);
});

test("loading prevents duplicate submission while the server is pending", async (t) => {
    const pending = Promise.withResolvers();
    mockApi(t, (_url, method) => method === "POST" ? pending.promise : undefined);
    await render();
    await click("הוספת אולם");
    const form = container.querySelector("form");
    form.elements.namedItem("name").value = "חדש";
    await act(() => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    assert.equal(calls.filter(({ method }) => method === "POST").length, 1);
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
    await act(() => pending.resolve(Response.json(venue(2, "חדש"), { status: 201 })));
    assert.match(container.textContent, /פרטי האולם נשמרו/);
});
