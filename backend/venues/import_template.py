from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from .offer_workbook import DATE, MONEY, PERCENT, OfferWorkbook

INSTRUCTIONS = "הנחיות"
MARKER = "Knotiqo Venue Offers"
VERSION = "1"
VENUES = "אולמות"
OFFERS = "הצעות מחיר"
RATES = "מחירים לפי תנאים"
EXTRAS = "תוספות ועלויות"
SERVICES = "מה כלול"
TERMS = "תנאי חוזה"
QUESTIONS = "שאלות פתוחות"

STATUS = dict(draft="טיוטה", received="התקבלה", negotiating="במשא ומתן",
              shortlisted="ברשימה הקצרה", selected="נבחרה", rejected="נדחתה", expired="פג תוקף")
VAT = dict(unknown="לא ידוע", included="כלול", excluded="לא כלול", not_applicable="לא חל")
INCLUSION = dict(included="כלול", excluded="לא כלול", optional="בתוספת", unknown="לא ידוע")
CHARGES = dict(extra_cost="חיוב חובה", **INCLUSION)
UNITS = dict(fixed="סכום קבוע", per_guest="לאורח", per_unit="ליחידה", other="אחר")
CERTAINTY = dict(confirmed_written="אושר בכתב", stated_verbally="נאמר בעל פה", estimated="משוער",
                 needs_confirmation="דורש אישור", not_applicable="לא חל")
QUESTION_STATUS = dict(open="פתוחה", answered="נענתה", confirmed="אושרה")
TERM_KIND = dict(clause="סעיף", deposit="מקדמה", installment="תשלום", guarantee="ערבות", custom="שדה מותאם")
WEEKDAYS = dict(zip(range(7), ("שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת", "ראשון"), strict=True))

VENUE_KEY = ("venue_key", "מזהה אולם")
OFFER_KEY = ("offer_key", "מזהה הצעה")
NOTES = ("notes", "הערות")
CATEGORY = ("category", "קטגוריה")
CERT = ("certainty", "רמת ודאות", CERTAINTY)
GUEST_TIERS = (("min_guests", "מדרגת אורחים מינימלית", "0"), ("max_guests", "מדרגת אורחים מקסימלית", "0"))
CHARGE_FIELDS = (("price", "עלות", MONEY), ("unit", "יחידת תמחור", UNITS))
SCHEMA = {
    VENUES: (VENUE_KEY, ("name", "שם האולם"), ("location", "עיר או מיקום"),
             ("contact_name", "איש קשר"), ("phone", "טלפון", "@"), ("website", "אתר"), NOTES),
    OFFERS: (OFFER_KEY, VENUE_KEY, ("title", "שם ההצעה"), ("proposal_date", "תאריך הצעה", DATE),
             ("event_date", "תאריך אירוע", DATE), ("status", "סטטוס", STATUS),
             ("guest_count", "מספר מוזמנים", "0"), ("minimum_guests", "מינימום התחייבות", "0"),
             ("price_per_guest", "מחיר מנה בסיסי", MONEY), ("additional_costs", "סכום תוספות מרוכז", MONEY),
             ("season", "עונה"), ("vat_mode", "מע״מ", VAT), ("vat_rate", "שיעור מע״מ", PERCENT), NOTES),
    RATES: (OFFER_KEY, ("label", "שם חלופת מחיר"), ("season", "עונה"), ("weekdays", "ימי השבוע"),
            ("date_from", "תחילת טווח", DATE), ("date_to", "סוף טווח", DATE), *GUEST_TIERS,
            ("adult_price", "מחיר מבוגר", MONEY), ("child_price", "מחיר ילד", MONEY),
            ("infant_price", "מחיר תינוק", MONEY), CERT, NOTES),
    EXTRAS: (OFFER_KEY, CATEGORY, ("name", "שם התוספת"), ("description", "תיאור"), *CHARGE_FIELDS,
             ("status", "סטטוס חיוב", CHARGES), ("conditions", "תנאים"), *GUEST_TIERS,
             ("quantity", "כמות", "0.00"), CERT, NOTES),
    SERVICES: (OFFER_KEY, CATEGORY, ("name", "שם השירות"), ("status", "סטטוס הכללה", INCLUSION),
               ("quantity", "כמות או מספר בחירות", "0.00"), *CHARGE_FIELDS, CERT, NOTES),
    TERMS: (OFFER_KEY, ("kind", "סוג תנאי", TERM_KIND), CATEGORY, ("title", "שם הסעיף"),
            ("conditions", "תיאור התנאי"), ("amount", "סכום", MONEY),
            ("charge_percent", "אחוז", PERCENT), ("deadline", "תאריך או מועד אחרון", DATE), CERT, NOTES),
    QUESTIONS: (OFFER_KEY, CATEGORY, ("question", "שאלה"), ("answer", "תשובה"),
                ("status", "סטטוס", QUESTION_STATUS), NOTES),
}


def venue_template():
    writer = OfferWorkbook()
    guide = writer.sheet(INSTRUCTIONS, ("תבנית הצעות אולמות", "גרסה"), (90, 14))
    writer.row(guide, (MARKER, VERSION))
    for line in (
        "מלאו שורה אחת לכל אולם ולכל הצעה והשתמשו במזהים ייחודיים. חזרו על המזהים בגיליונות המקושרים.",
        "לדוגמה, מזהה אולם V-01 יכול להופיע בהצעות O-01 ו־O-02. אלו מזהי המחשה בלבד.",
        "כל חלופת מחיר היא שורה נפרדת עם אותו מזהה הצעה. הפרידו ימי שבוע בפסיקים.",
        "אפשר להשאיר שדות חסרים ריקים. הזינו 0 רק כאשר הסכום ידוע כאפס.",
        "הזינו תאריכים כתאריכי Excel או YYYY-MM-DD ואחוזים למשל כ־18%. הדביקו ערכים במקום נוסחאות.",
        "רשמו כל חיוב פעם אחת, כסכום מרוכז או כשורה נפרדת.",
    ):
        writer.row(guide, (line,))
    for name, fields in SCHEMA.items():
        sheet = writer.sheet(name, [field[1] for field in fields], [
            34 if field[0] in {"notes", "conditions", "description", "answer", "question"} else 22 for field in fields
        ])
        for column, (_, _, *options) in enumerate(fields, 1):
            letter = get_column_letter(column)
            if not options:
                continue
            fmt = options[0]
            if isinstance(fmt, dict):
                validation = DataValidation(type="list", formula1='"' + ",".join(fmt.values()) + '"',
                                            allow_blank=True, showErrorMessage=True, errorTitle="ערך לא מוכר",
                                            error="בחרו ערך מהרשימה.")
                sheet.add_data_validation(validation)
                validation.add(f"{letter}2:{letter}501")
            else:
                sheet.column_dimensions[letter].number_format = fmt
                # A preformatted entry area keeps formatting when typing into the blank sheet.
                for row in range(2, 502):
                    sheet.cell(row, column).number_format = fmt
    book = writer.finish()
    for name, fields in SCHEMA.items():
        book[name].auto_filter.ref = f"A1:{get_column_letter(len(fields))}501"
    book.active = book[VENUES]
    return book
