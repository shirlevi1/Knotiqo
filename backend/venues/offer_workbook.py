from datetime import date, datetime
from decimal import Decimal

from django.utils import timezone
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from rest_framework.exceptions import APIException

from .rate_labels import rate_label
from .services import calculate_comparison, charge_applicability, find_variant, service_charge


MAX_OFFERS = 400
MAX_ROWS = 12000
MAX_TEXT = 4_000_000

MONEY = '"₪"#,##0.00;-"₪"#,##0.00'
DATE = 'dd/mm/yyyy'
TIMESTAMP = DATE + ' hh:mm'
PERCENT = '0.00%'
STATUS = dict(draft="טיוטה", received="התקבלה", negotiating="במשא ומתן", shortlisted="ברשימה הקצרה",
              selected="נבחרה", rejected="נדחתה", expired="פג תוקף")
CERTAINTY = dict(confirmed_written="אושר בכתב", stated_verbally="נאמר בעל פה", estimated="משוער",
                 needs_confirmation="דורש אישור", not_applicable="לא חל")
INCLUSION = dict(included="כלול", extra_cost="עלות חובה נפרדת", excluded="לא כלול", optional="רשות", unknown="לא ידוע")
SOURCES = dict(written_quote="הצעה כתובה", contract="חוזה", verbal="בעל פה", user_note="הערה אישית")
VAT = dict(unknown="לא ידוע", included="כלול", excluded="לא כלול", not_applicable="לא חל", legacy="לא תועד (הצעה קיימת)")
LINE_VAT = dict(inherit="לפי ההצעה", gross="כבר כלול", exempt="פטור")
UNITS = dict(fixed="קבוע", per_guest="לאורח לחיוב", per_unit="ליחידה", other="אחר")
QUESTION = dict(open="פתוחה", answered="נענתה", confirmed="אושרה")
GUARANTEE = dict(unconfirmed="בסיס לא ידוע", fixed="סכום קבוע", event_total="שווי האירוע")
DAYS = ("שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון")
ISSUES = dict(charge_scope="תחולת חיוב דורשת בירור", minimum_guests="חסר מינימום אורחים", price_per_guest="חסר תעריף מבוגר",
              additional_costs="חסר סכום עלויות מרוכז", rate_selection="נדרשת בחירת תעריף",
              required_extra="חיוב חובה ללא מחיר או כמות", vat="חסרים פרטי מע״מ",
              additional_guest_threshold="חסר סף לתעריף אורחים נוספים", discount="הנחה גבוהה מהסכום הידוע")
PRICES = dict(fixed_fee="דמי אולם קבועים", minimum_charge="סכום מינימום", discount="הנחה",
              child_price="מנת ילד", infant_price="מנת תינוק", supplier_meal_price="מנת ספק",
              additional_guest_price="אורחים מעבר לכמות בהצעה", overtime_price="שעות נוספות")
TERMS = dict(quoted_weekday="יום בשבוע כפי שנמסר", payment_conditions="תנאי תשלום", conditions="תנאי החוזה", cancellation="ביטול", postponement="דחייה",
             force_majeure="כוח עליון ומגבלות ביטחוניות", guest_adjustment="עדכון כמות אורחים",
             negotiations="משא ומתן", outstanding="אישורים חסרים", questions="שאלות כלליות")


class WorkbookLimit(APIException):
    status_code = 422
    default_detail = {"error": {"code": "export_limit"}}


def number(value):
    return Decimal(value) if value is not None else None


def percentage(value):
    return number(value) / 100 if value is not None else None


def iso_date(value):
    return date.fromisoformat(value) if value else None


def timestamp(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return timezone.localtime(value).replace(tzinfo=None) if value else None


def joined(*values):
    return "\n".join(str(value) for value in values if value is not None and value != "")


def certainty(item):
    return joined(CERTAINTY.get(item.get("certainty")), "דורש אישור נוסף" if item.get("confirmation_required") else None)


def tier(item):
    return joined(f'מ־{item["min_guests"]} אורחים' if item.get("min_guests") else None,
                  f'עד {item["max_guests"]} אורחים' if item.get("max_guests") else None)


def conditions(rate):
    return joined(rate.get("event_date"),
                  f'{rate["date_from"]} – {rate["date_to"]}' if rate.get("date_from") else None,
                  ", ".join(DAYS[day] for day in rate.get("weekdays", [])), rate.get("season"), tier(rate), rate.get("conditions"))


def quote_vat(offer):
    return VAT[offer.pricing.get("vat_mode", "unknown" if offer.pricing else "legacy")]


def offer_label(offer):
    return offer.title or f"הצעה מס׳ {offer.pk}"


def deposit_value(offer):
    deposits = [number(item.get("amount")) for item in offer.installments if item.get("kind") == "deposit"]
    return sum(deposits, Decimal(0)) if deposits and None not in deposits else None


class OfferWorkbook:
    def __init__(self):
        self.workbook = Workbook()
        self.workbook.remove(self.workbook.active)
        self.workbook.properties.creator = "Knotiqo"
        self.rows = self.text = 0
        self.sheet_rows = {}
        self.header = PatternFill("solid", fgColor="38566F")
        self.stripe = PatternFill("solid", fgColor="EEF4F8")
        self.wrap = Alignment(horizontal="right", vertical="top", wrap_text=True, readingOrder=2)

    def sheet(self, name, headings, widths):
        sheet = self.workbook.create_sheet(name)
        self.sheet_rows[sheet] = 1
        sheet.sheet_view.rightToLeft = True
        sheet.sheet_view.showGridLines = False
        sheet.freeze_panes = "A2"
        sheet.sheet_properties.tabColor = "7796AF"
        sheet.row_dimensions[1].height = 31
        for index, (heading, width) in enumerate(zip(headings, widths, strict=True), 1):
            sheet.column_dimensions[get_column_letter(index)].width = width
            cell = sheet.cell(1, index, heading)
            cell.font = Font(name="Arial", bold=True, color="FFFFFF")
            cell.fill = self.header
            cell.alignment = self.wrap
        return sheet

    def row(self, sheet, values, formats=None):
        self.rows += 1
        self.text += sum(len(value) for value in values if isinstance(value, str))
        if self.rows > MAX_ROWS or self.text > MAX_TEXT:
            raise WorkbookLimit()
        self.sheet_rows[sheet] += 1
        index = self.sheet_rows[sheet]
        for column, value in enumerate(values, 1):
            if isinstance(value, str):
                if len(value) > 32767:
                    raise WorkbookLimit()
                value = ILLEGAL_CHARACTERS_RE.sub("\uFFFD", value).replace("\uFFFE", "\uFFFD").replace("\uFFFF", "\uFFFD")
            cell = sheet.cell(index, column, value)
            if isinstance(value, str):
                cell.data_type = "s"
            fmt = (formats or {}).get(column)
            if isinstance(value, (Decimal, int)) and not isinstance(value, bool):
                if abs(value) >= (10**13 if fmt == MONEY else 10**15):
                    raise WorkbookLimit()
            if fmt:
                cell.number_format = fmt
            cell.alignment = self.wrap
            if index % 2 == 0:
                cell.fill = self.stripe

    def finish(self):
        for sheet in self.workbook:
            sheet.auto_filter.ref = sheet.dimensions
        return self.workbook


def build_offer_workbook(offers, comparison=None, scenario=None):
    writer = OfferWorkbook()
    summary = writer.sheet("סיכום הצעות", (
        "אולם", "מזהה הצעה", "הצעה", "סטטוס", "תאריך הצעה", "תאריך אירוע", "תעריפים", "מינימום אורחים",
        "מחיר מבוגר", "מחיר ילד", "מע״מ", "אורחים בתרחיש", "עלות מחושבת", "סכום חלקי", "מצב החישוב",
        "מקדמות מוצעות", "עלויות מרוכזות", "מועדפת", "בארכיון", "עודכן", "תוקף", "עונה", "כמות בהצעה", "הערות",
    ), (24, 12, 24, 16, 15, 15, 32, 15, 16, 16, 22, 15, 18, 18, 34, 18, 18, 12, 12, 22, 15, 14, 15, 45))
    costs = writer.sheet("פירוט עלויות", (
        "אולם", "מזהה הצעה", "הצעה", "קטגוריה", "תיאור", "כלל תמחור", "ימים ותאריכים",
        "כמות", "מחיר יחידה", "סכום בתרחיש לפני התאמת מע״מ", "מע״מ", "כלול או בתוספת", "ודאות", "הערות",
    ), (24, 12, 24, 22, 28, 20, 33, 13, 16, 24, 22, 20, 23, 42))
    services = writer.sheet("מה כלול בהצעה", (
        "אולם", "מזהה הצעה", "הצעה", "קטגוריה", "פריט", "הכללה", "מחיר יחידה", "יחידה", "כמות או בחירות", "פירוט",
        "תנאים", "מקור", "ודאות",
    ), (24, 12, 24, 22, 26, 20, 16, 16, 16, 42, 42, 19, 22))
    terms = writer.sheet("תנאי חוזה", (
        "אולם", "מזהה הצעה", "הצעה", "קטגוריה", "תיאור", "סכום מוצע", "שיעור", "תאריך או מועד אחרון",
        "מקור", "ודאות", "הערות ותנאים",
    ), (24, 12, 24, 21, 32, 18, 14, 24, 17, 22, 52))
    compare = writer.sheet("השוואת הצעות", ("מדד", *(f"הצעה {letter}" for letter in "אבגד"[:len(offers)])),
                           (33, *(42 for _ in offers))) if comparison else None
    questions = writer.sheet("שאלות פתוחות", (
        "אולם", "מזהה הצעה", "הצעה", "קטגוריה", "שאלה", "תשובה", "מצב", "עודכן", "הערות",
    ), (24, 12, 24, 20, 43, 42, 18, 23, 43))

    results = {row["quote_id"]: row for row in comparison["comparisons"]} if comparison else {}
    for index, offer in enumerate(offers, 1):
        if index > MAX_OFFERS:
            raise WorkbookLimit()
        guests = comparison["expected_guests"] if comparison else offer.guest_count
        result = results.get(offer.pk)
        if not comparison and guests is not None:
            result = calculate_comparison([offer], guests)["comparisons"][0]
        result = result or {}
        prefix = offer.venue.name, offer.pk, offer_label(offer)
        variants = offer.pricing.get("variants", [])
        chosen = (scenario or {}).get("variants", {}).get(str(offer.pk))
        selected_rate = scenario_rate(offer, chosen, result, scenario or {})
        child = selected_rate.get("child_price") if selected_rate else offer.pricing.get("child_price")
        adult = selected_rate.get("adult_price") if selected_rate else offer.price_per_guest
        writer.row(summary, (*prefix, STATUS[offer.status], offer.proposal_date, offer.event_date,
            joined(*(joined(rate_label(rate), conditions(rate)) for rate in variants)), result.get("minimum_guests", offer.minimum_guests),
            number(result.get("price_per_guest", adult)), number(child), quote_vat(offer), guests,
            number(result.get("total_cost")), number(result.get("known_subtotal")), status_text(result),
            deposit_value(offer), offer.additional_costs, "כן" if offer.is_preferred else "לא",
            "כן" if offer.is_archived else "לא", timestamp(offer.updated_at), offer.expires_on, offer.season,
            offer.guest_count, offer.notes),
            {5: DATE, 6: DATE, 9: MONEY, 10: MONEY, 13: MONEY, 14: MONEY, 16: MONEY, 17: MONEY, 20: TIMESTAMP, 21: DATE})
        selected = (scenario or {}).get("upgrades", {}).get(str(offer.pk), [])
        write_cost_rows(writer, costs, prefix, offer, result, selected, (scenario or {}).get("rate_scenario", False))
        write_detail_rows(writer, services, terms, questions, prefix, offer)
    if compare is not None:
        write_comparison(writer, compare, offers, results, comparison["expected_guests"], scenario or {})
    return writer.finish()


def status_text(result):
    if not result:
        return "ללא תרחיש אורחים"
    if result.get("pricing_issues"):
        return joined("חישוב חלקי", "כולל מחירים משוערים" if result.get("estimated") else None,
                      *(ISSUES[issue] for issue in result["pricing_issues"]))
    return "סכום משוער" if result.get("estimated") else "חישוב לפי פרטי ההצעה"


def write_cost_rows(writer, sheet, prefix, offer, result, selected, rate_scenario=False):
    vat = quote_vat(offer)
    billable = result.get("billable_guests")

    def row(category, name, rule=None, dates=None, qty=None, price=None, total=None, tax=vat, inclusion=None, cert=None, notes=None):
        writer.row(sheet, (*prefix, category, name, rule, dates, qty, number(price), number(total), tax,
                           inclusion, cert, notes), {9: MONEY, 10: MONEY})

    row("מנות", "תעריף בסיס למבוגר", "לאורח", price=offer.price_per_guest, cert=certainty(offer.pricing),
        notes=offer.pricing.get("pricing_conditions"))
    for rate in offer.pricing.get("variants", []):
        for key, label in (("adult_price", "מבוגר"), ("child_price", "ילד"), ("infant_price", "תינוק")):
            if key == "adult_price" or rate.get(key) is not None:
                row("תעריף", f'{rate_label(rate)} · {label}', "לאורח", conditions(rate),
                    price=rate.get(key), cert=certainty(rate))
    row("עלויות מרוכזות", "עלויות נוספות", "קבוע", price=offer.additional_costs,
        total=offer.additional_costs, inclusion="עלות חובה נפרדת")
    for key, label in PRICES.items():
        if offer.pricing.get(key) is not None:
            fixed = key in {"fixed_fee", "minimum_charge", "discount"}
            row("תמחור", label, "קבוע" if fixed else "תעריף נפרד",
                price=offer.pricing[key], total=offer.pricing[key] if key == "fixed_fee" else None,
                cert=certainty(offer.pricing))
    if result.get("meals_cost") is not None:
        row("תרחיש", "עלות מנות בתרחיש", "לאורח לחיוב", qty=billable, price=result.get("price_per_guest"),
            total=result["meals_cost"], cert="משוער" if result.get("estimated") else None)
    for index, item in enumerate(offer.service_items):
        if item["status"] in {"extra_cost", "optional"} or item.get("price") is not None:
            effective = item["status"] == "extra_cost" or index in selected
            if rate_scenario and (charge_applicability(item, billable) in {"unknown", "outside"}
                                  or item.get("conditions", "").strip()):
                effective = False
            row(item["category"], item["name"], UNITS.get(item.get("unit")), qty=number(item.get("quantity")),
                price=item.get("price"), total=service_charge(item, billable) if effective else None,
                tax=LINE_VAT.get(item.get("vat_treatment"), vat), inclusion=INCLUSION[item["status"]],
                cert=certainty(item), notes=joined(item.get("description"), item.get("conditions"), tier(item),
                    "נבחר בתרחיש" if index in selected else None))


def write_detail_rows(writer, services, terms, questions, prefix, offer):
    for item in offer.service_items:
        writer.row(services, (*prefix, item["category"], item["name"], INCLUSION[item["status"]],
            number(item.get("price")), UNITS.get(item.get("unit")), number(item.get("quantity")),
            item.get("description"), joined(item.get("conditions"), tier(item)), SOURCES.get(item.get("source")), certainty(item)), {7: MONEY})
    for item in offer.installments:
        writer.row(terms, (*prefix, "מקדמה" if item.get("kind") == "deposit" else "תשלום מוצע",
            item["label"], number(item.get("amount")), None, iso_date(item.get("due_date")), None,
            certainty(item), item.get("notes")), {6: MONEY, 8: DATE})
    guarantee = offer.terms.get("guarantee")
    if guarantee:
        writer.row(terms, (*prefix, "צ׳ק ביטחון או ערבות", GUARANTEE.get(guarantee.get("basis")),
            number(guarantee.get("amount")), None, iso_date(guarantee.get("due_date")), None,
            certainty(guarantee), guarantee.get("conditions")), {6: MONEY, 8: DATE})
    for key, label in TERMS.items():
        if offer.terms.get(key):
            writer.row(terms, (*prefix, label, offer.terms[key]))
    for item in offer.terms.get("custom_fields", []):
        writer.row(terms, (*prefix, "שדה מותאם", item["label"], None, None, None, None, None, item.get("value")))
    for item in offer.terms.get("clauses", []):
        writer.row(terms, (*prefix, item.get("category") or "סעיף מסחרי", item["title"], number(item.get("amount")),
            percentage(item.get("charge_percent")), iso_date(item.get("deadline")), SOURCES.get(item.get("source")),
            certainty(item), item.get("conditions")), {6: MONEY, 7: PERCENT, 8: DATE})
    for item in offer.terms.get("open_questions", []):
        writer.row(questions, (*prefix, item.get("category"), item["question"], item.get("answer"),
            QUESTION[item["status"]], timestamp(item.get("updated_at")), item.get("notes")), {8: TIMESTAMP})


def write_comparison(writer, sheet, offers, results, guests, scenario):
    def row(label, value, fmt=None):
        writer.row(sheet, (label, *(value(offer, results[offer.pk]) for offer in offers)),
                   {column: fmt for column in range(2, len(offers) + 2)} if fmt else None)

    def priced(label, key):
        row(label, lambda _, result: number(result.get(key)), MONEY)

    row("מזהה הצעה", lambda offer, _: offer.pk)
    row("הצעה", lambda offer, _: offer_label(offer))
    row("אולם", lambda offer, _: offer.venue.name)
    row("תאריך האירוע", lambda offer, _: offer.event_date, DATE)
    row("יום האירוע השמור", lambda offer, _: DAYS[offer.event_date.weekday()] if offer.event_date else None)
    row("תעריף", lambda _, result: result.get("rate_label"))
    row("תרחיש אורחים (תעריף מבוגר)", lambda *_: guests)
    row("מינימום אורחים", lambda offer, result: result.get("minimum_guests", offer.minimum_guests))
    row("אורחים לחיוב", lambda _, result: result["billable_guests"])
    priced("תעריף מבוגר", "price_per_guest")
    priced("עלות בסיס למנות", "meals_cost")
    priced("עלויות מרוכזות", "additional_costs")
    row("דמי אולם קבועים", lambda offer, _: number(offer.pricing.get("fixed_fee")), MONEY)
    row("חיובי חובה מתומחרים לפני התאמת מע״מ", lambda offer, result: known_extras(offer, result, scenario.get("rate_scenario", False)), MONEY)
    row("תוספות שנבחרו", lambda offer, _: joined(*(offer.service_items[index]["name"]
        for index in scenario.get("upgrades", {}).get(str(offer.pk), []))))
    def child_price(offer, result):
        index = scenario.get("variants", {}).get(str(offer.pk))
        variant = scenario_rate(offer, index, result, scenario)
        return number((variant or offer.pricing).get("child_price"))

    row("תעריף ילד כפי שנמסר (מחוץ לתרחיש)", child_price, MONEY)
    row("מע״מ", lambda offer, _: quote_vat(offer))
    row("שיעור מע״מ שנמסר", lambda offer, _: percentage(offer.pricing.get("vat_rate")), PERCENT)
    priced("עלות מחושבת", "total_cost")
    priced("חישוב חלקי", "known_subtotal")
    row("מצב החישוב", lambda _, result: status_text(result))
    row("מקדמות מוצעות", lambda offer, _: deposit_value(offer), MONEY)
    row("צ׳ק ביטחון או ערבות", lambda offer, _: guarantee_text(offer.terms.get("guarantee", {})))
    for key in ("quoted_weekday", "payment_conditions", "cancellation", "postponement", "force_majeure"):
        row(TERMS[key], lambda offer, _, key=key: offer.terms.get(key))
    row("סעיפים מסחריים", lambda offer, _: joined(*(joined(item.get("category"), item["title"], item.get("conditions"), certainty(item))
        for item in offer.terms.get("clauses", []))))
    row("שאלות פתוחות ואישורים חסרים", lambda offer, _: joined(
        offer.terms.get("outstanding"), *(item["question"] for item in offer.terms.get("open_questions", []) if item["status"] != "confirmed")))
    groups = {}
    for offer in offers:
        for item in offer.service_items:
            key = item["category"].strip(), item["name"].strip()
            groups.setdefault(key, {}).setdefault(offer.pk, []).append(item)
    for (category, name), by_offer in groups.items():
        states = {tuple(sorted(item["status"] for item in by_offer.get(offer.pk, []))) for offer in offers}
        row(f"{category} · {name}" + (" (הבדל בהכללה)" if len(states) > 1 else ""),
            lambda offer, _: joined(*(joined(INCLUSION[item["status"]], certainty(item),
                f'מחיר יחידה: ₪{item["price"]}' if item.get("price") is not None else None,
                f'כמות: {item["quantity"]}' if item.get("quantity") is not None else None,
                item.get("description"), item.get("conditions"))
                for item in by_offer.get(offer.pk, []))) or "לא תועד")


def scenario_rate(offer, index, result, scenario):
    if scenario.get("rate_scenario") and index is None:
        return None
    return find_variant(offer, index, [], result.get("billable_guests"))


def known_extras(offer, result, rate_scenario=False):
    required = [service_charge(item, result.get("billable_guests"))
                for item in offer.service_items if item["status"] == "extra_cost"
                and (not rate_scenario or charge_applicability(item, result.get("billable_guests")) == "required")]
    known = [cost for cost in required if cost is not None]
    return sum(known, Decimal(0)) if known else None


def guarantee_text(item):
    return joined(GUARANTEE.get(item.get("basis")), f'₪{item["amount"]}' if item.get("amount") is not None else None,
                  item.get("due_date"), certainty(item), item.get("conditions"))
