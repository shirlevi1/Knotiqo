from collections import Counter
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import re
import unicodedata

from weddings.guest_workbook import ImportIssue, cell_value, read_workbook

from .import_template import (
    CERTAINTY, EXTRAS, INSTRUCTIONS, MARKER, OFFERS, QUESTIONS, RATES, SCHEMA, SERVICES,
    TERMS, VENUES, VERSION, WEEKDAYS,
)


def venue_cell(cell):
    if isinstance(cell.value, datetime):
        if cell.value.time() == datetime.min.time():
            return [cell.value.date().isoformat(), "date"]
    elif isinstance(cell.value, date):
        return [cell.value.isoformat(), "date"]
    value, kind = cell_value(cell)
    if kind == "numeric" and "%" in cell.number_format:
        return [value, "percent"]
    return [value, kind]


def folded(value):
    normalized = unicodedata.normalize("NFKC", value)
    return " ".join(re.findall(r"[^\W_]+", normalized.casefold()))


ALIASES = {
    "venue": ("אולם", "שם האולם", "שם אולם", "venue", "venue name", "hall"),
    "title": ("שם ההצעה", "הצעה", "offer", "offer title", "proposal"),
    "offer_key": ("מזהה הצעה", "offer id", "offer key", "proposal id"),
    "event_date": ("תאריך אירוע", "event date", "wedding date"),
    "season": ("עונה", "season"),
    "weekdays": ("יום", "יום בשבוע", "ימי השבוע", "weekday", "day", "weekdays"),
    "minimum_guests": ("מינימום התחייבות", "מינימום מוזמנים", "מינימום אורחים", "minimum guests", "guest minimum", "guaranteed guests"),
    "adult_price": ("מחיר מנה", "מחיר למנה", "מחיר מבוגר", "adult rate", "price per guest", "meal price"),
    "additional_costs": ("תוספות", "עלויות נוספות", "extras", "extra costs"),
    "notes": ("הערות", "notes", "comments"),
}
FIELD_BY_ALIAS = {folded(alias): key for key, aliases in ALIASES.items() for alias in aliases}
WIDE_FIELDS = set(ALIASES) - {"venue", "title", "offer_key"}
WIDE_HEADERS = {"מדד", "פריט", "סעיף", "metric", "field", "item", "parameter"}


def read_source(upload):
    sheets = read_workbook(upload, convert_cell=venue_cell)
    guide = next((sheet for sheet in sheets if sheet["name"] == INSTRUCTIONS), None)
    marker = dict(guide["rows"]).get(2, {}) if guide else {}
    official = marker.get("1", [""])[0] == MARKER
    if official and marker.get("2", [""])[0] != VERSION:
        raise ImportIssue("template_version", 422)
    return sheets, official


def header(sheet):
    return dict(sheet["rows"]).get(1, {})


def suggestions(sheet):
    headings = header(sheet)
    guessed = [(FIELD_BY_ALIAS.get(folded(value)), column) for column, (value, kind) in headings.items()
               if not kind]
    count = Counter(key for key, _ in guessed)
    return {key: column for key, column in guessed if key and count[key] == 1}


def wide_supported(sheet):
    headings = header(sheet)
    names = [folded(value) for column, (value, kind) in headings.items() if column != "1" and not kind]
    labels = [FIELD_BY_ALIAS.get(folded(row.get("1", [""])[0])) for idx, row in sheet["rows"] if idx > 1]
    return (folded(headings.get("1", [""])[0]) in WIDE_HEADERS and len(names) >= 2
            and len(names) == len(set(names)) == len(headings) - 1
            and "adult_price" in labels and all(key in WIDE_FIELDS for key in labels)
            and len(labels) == len(set(labels)) and all(names))


def inspect(sheets, official):
    return {
        "official": official,
        "fields": list(ALIASES),
        "worksheets": [
            {"name": sheet["name"], "columns": [
                {"id": column, "label": value} for column, (value, kind) in header(sheet).items()
                if kind != "formula"
            ], "suggested": suggestions(sheet), "wide": wide_supported(sheet)}
            for sheet in sheets
        ],
    }


def source(sheet, row):
    return {"sheet": sheet, "row": row}


def clean(cell):
    value, kind = cell
    if kind in {"formula", "unsupported"}:
        raise ValueError("literal_value_required")
    return value.strip(), kind


def numeric(value, kind, *, percent=False, integer=False):
    try:
        if percent and value.endswith("%"):
            value = value[:-1].strip()
        if not integer and not percent:
            value = value.removeprefix("₪").removesuffix("₪").strip()
        if re.fullmatch(r"[0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]+)?", value):
            value = value.replace(",", "")
        result = Decimal(value)
        if percent and kind == "percent":
            result *= 100
        if not result.is_finite() or result < 0 or result >= 10**12 or (percent and result > 100):
            raise ValueError("invalid_number")
        if integer:
            if result != result.to_integral_value() or not 1 <= result <= 2147483647:
                raise ValueError("invalid_number")
            return int(result)
        if result != result.quantize(Decimal(".01")):
            raise ValueError("invalid_number")
        return format(result, ".2f")
    except InvalidOperation as error:
        raise ValueError("invalid_number") from error


DAY_ALIASES = {folded(label): day for day, label in WEEKDAYS.items()}
DAY_ALIASES.update({f"יום {label}": day for day, label in WEEKDAYS.items()})
DAY_ALIASES.update(zip(("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"), range(7), strict=True))
DAY_ALIASES.update(zip(("mon", "tue", "wed", "thu", "fri", "sat", "sun"), range(7), strict=True))


def parse_weekdays(value):
    aliases = {**DAY_ALIASES, **dict(zip("בגדהושא", range(7), strict=True))}
    value = re.sub(r"[׳'״\x22.]", "", value)
    value = re.sub(r"\b(?:בימים|ימים|ימי|ביום|יום)\b", "", value)
    parts = re.split(r"[,;/&+]|\s+and\s+|\s+ו(?=\S)|\s+ו\s+", value, flags=re.I)
    days = set()
    for part in parts:
        bounds = re.split(r"[-‐‑–—־]|\s+(?:עד|to)\s+", part)
        values = [aliases.get(folded(bound)) for bound in bounds]
        if None in values or len(values) > 2:
            raise ValueError("invalid_weekday")
        first = values[0]
        if len(values) == 1:
            days.add(first)
        else:
            days.update((first + step) % 7 for step in range((values[1] - first) % 7 + 1))
    return sorted(days)


def convert(key, cell, options=None):
    value, kind = clean(cell)
    if isinstance(options, dict):
        choices = {folded(label): code for code, label in options.items()}
        choices.update({folded(code): code for code in options})
        if folded(value) not in choices:
            raise ValueError("invalid_choice")
        return choices[folded(value)]
    if key == "weekdays":
        return parse_weekdays(value)
    if key in {"proposal_date", "event_date", "date_from", "date_to", "deadline"}:
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError as error:
            raise ValueError("invalid_date") from error
    if key in {"guest_count", "minimum_guests", "min_guests", "max_guests"}:
        return numeric(value, kind, integer=True)
    if key in {"charge_percent", "vat_rate"}:
        return numeric(value, kind, percent=True)
    if key in {"price_per_guest", "additional_costs", "adult_price", "child_price", "infant_price",
               "price", "quantity", "amount"}:
        return numeric(value, kind)
    return value


def read_cells(cells, columns, issue):
    data = {}
    for column, (key, options) in columns.items():
        if column not in cells:
            continue
        try:
            data[key] = convert(key, cells[column], options)
        except ValueError as error:
            issue(str(error), key)
    return data


def canonical_rows(sheets, issues):
    by_name = {sheet["name"]: sheet for sheet in sheets}
    for name, fields in SCHEMA.items():
        columns = {}
        sheet = by_name.get(name)
        if sheet is None:
            issues.append({**source(name, 1), "code": "missing_sheet"})
            continue
        expected = {label: (key, extra[0] if extra else None) for key, label, *extra in fields}
        headings = header(sheet)
        titles = [value for value, kind in headings.values() if not kind]
        if any(titles.count(label) != 1 for label in expected):
            issues.append({**source(name, 1), "code": "invalid_template_headers"})
            continue
        for col, (label, kind) in headings.items():
            if not kind and label in expected:
                columns[col] = expected[label]
        for row, cells in sheet["rows"]:
            if row <= 1:
                continue
            location = source(name, row)
            def add_issue(code, field):
                issues.append({**location, "code": code, "field": field})
            data = read_cells(cells, columns, add_issue)
            if data:
                yield name, location, data


def flex_rows(sheet, config, issues):
    layout = config.get("layout", "offers")
    headings = header(sheet)
    if layout == "wide":
        if not wide_supported(sheet):
            raise ImportIssue("ambiguous_matrix", 422)
        for column, (venue, _) in headings.items():
            if column == "1":
                continue
            result = {"venue": venue}
            for row, cells in sheet["rows"]:
                if row <= 1:
                    continue
                key = FIELD_BY_ALIAS[folded(cells["1"][0])]
                def issue(code, field):
                    issues.append({**source(sheet["name"], row), "column": column, "code": code, "field": field})
                result.update(read_cells(cells, {column: (key, None)}, issue))
            yield {**source(sheet["name"], 1), "column": column,
                   "field_rows": {FIELD_BY_ALIAS[folded(row["1"][0])]: index
                                  for index, row in sheet["rows"] if index > 1 and column in row}}, result, []
        return
    mapping = config.get("mapping", {})
    required = {"venue", "adult_price"} if layout == "offers" else {"venue", "offer_key", "adult_price"}
    if (not isinstance(mapping, dict) or not required <= mapping.keys() <= ALIASES.keys()
            or any(not isinstance(col, str) or col not in headings for col in mapping.values())
            or len(set(mapping.values())) != len(mapping)):
        raise ImportIssue("invalid_mapping", 422)
    columns = {col: (key, None) for key, col in mapping.items()}
    for row, cells in sheet["rows"]:
        if row <= 1:
            continue
        location = source(sheet["name"], row)
        def issue(code, field):
            issues.append({**location, "code": code, "field": field})
        data = read_cells(cells, columns, issue)
        if not data:
            continue
        if not data.get("venue") or (layout == "rates" and not data.get("offer_key")):
            issue("missing_reference", "venue" if not data.get("venue") else "offer_key")
            continue
        extra = []
        if config.get("unmapped") in {"custom", "notes"}:
            for column in sorted(cells.keys() - columns.keys(), key=int):
                if column not in headings:
                    continue
                try:
                    value, _ = clean(cells[column])
                    label, _ = clean(headings[column])
                    if label and value:
                        extra.append({"label": label, "value": value})
                except ValueError as error:
                    issue(str(error), column)
        yield location, data, extra
