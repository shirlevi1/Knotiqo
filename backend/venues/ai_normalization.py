from collections import Counter, defaultdict
import re

from openpyxl.utils.cell import coordinate_to_tuple, get_column_letter, range_boundaries

from weddings.guest_workbook import ImportIssue

from .import_template import EXTRAS, OFFERS, RATES, VENUES, WEEKDAYS
from .import_workbook import numeric, parse_weekdays

MAX_REVIEW_ROWS = 350
MATRIX_LINK = "שיוך לפי עמודת האולם וכותרות ממוזגות"
CHARGE_LABEL = re.compile(r"^(הגברה(?: ותאורה)?|תאורה(?: והגברה)?|עיצוב(?: בסיסי)?|חניה|בר(?: בסיסי)?|sound|lighting|decor|parking)$", re.I)
THRESHOLD_LABEL = re.compile(r"^(?:מתחת ל|מעל|עד|החל מ)\s*[־-]?\s*[0-9]+(?: אורחים)?$")
MINIMUM_HEADER = re.compile(r"^(מינימום(?: (?:אורחים|מוזמנים|התחייבות))?|minimum(?: guests)?|min guests)$", re.I)


def source_field(sheet, cell, source, value=None):
    return {"value": source if value is None else value, "source": source, "sheet": sheet, "cell": cell,
            "status": "context", "explanation": ""}


def coordinates(row):
    for item in row["fields"].values():
        if item["value"]:
            yield item["sheet"], *coordinate_to_tuple(item["cell"])


def header_columns(rows):
    headers = {}
    for row in rows:
        item = row["fields"].get("name")
        if row["table"] == VENUES and row["venue_key"] and item and item["value"]:
            r, c = coordinate_to_tuple(item["cell"])
            headers[item["sheet"], r, c] = row["venue_key"]
    return headers


def matrices(context, headers):
    """Recognize venue columns followed by vertically merged day groups and a minimum column."""
    for sheet, data in context.items():
        cells = data["cells"]
        merges = [range_boundaries(ref) for ref in data["merges"]]
        for coord, cell in cells.items():
            if cell["kind"] or not MINIMUM_HEADER.fullmatch(cell["value"].strip()):
                continue
            header, minimum_col = coordinate_to_tuple(coord)
            venues = {column: key for (name, row, column), key in headers.items()
                      if name == sheet and row == header and column > minimum_col}
            if not venues:
                continue
            weekday_groups = []
            for left, first, right, last in merges:
                anchor = f"{get_column_letter(left)}{first}"
                if left != right or right >= minimum_col or first <= header or first == last or anchor not in cells:
                    continue
                try:
                    days = parse_weekdays(cells[anchor]["value"])
                except ValueError:
                    continue
                weekday_groups.append((first, last, left, anchor, days))
            end = header
            label_column = None
            for first, last, col, anchor, days in sorted(weekday_groups):
                if first > end + 3:
                    break
                end = last
                label_column = col
                seasons = [(left, top, bottom) for left, top, right, bottom in merges
                           if left == right and right < col and top <= first <= bottom]
                season_cell = f"{get_column_letter(seasons[0][0])}{seasons[0][1]}" if len(seasons) == 1 else ""
                for row_number in range(first, last + 1):
                    minimum = f"{get_column_letter(minimum_col)}{row_number}"
                    if cells.get(minimum, {}).get("kind") != "numeric":
                        continue
                    try:
                        numeric(cells[minimum]["value"], "numeric", integer=True)
                    except ValueError:
                        continue
                    for column, venue_key in venues.items():
                        price = f"{get_column_letter(column)}{row_number}"
                        if cells.get(price, {}).get("kind") != "numeric":
                            continue
                        try:
                            numeric(cells[price]["value"], "numeric")
                        except ValueError:
                            continue
                        fields = {
                            "adult_price": source_field(sheet, price, cells[price]["value"]),
                            "weekdays": source_field(sheet, anchor, cells[anchor]["value"],
                                                     ", ".join(WEEKDAYS[day] for day in days)),
                            "min_guests": source_field(sheet, minimum, cells[minimum]["value"]),
                        }
                        if season_cell in cells and not cells[season_cell]["kind"]:
                            fields["season"] = source_field(sheet, season_cell, cells[season_cell]["value"])
                        yield {"table": RATES, "venue_key": venue_key, "offer_key": "", "fields": fields,
                               "relationship": MATRIX_LINK, "matrix_block": (sheet, header)}
            if label_column is not None:
                yield from matrix_charges(sheet, cells, header, end, label_column, minimum_col, venues)


def matrix_charges(sheet, cells, header, end, label_column, minimum_col, venues):
    label_cell = ""
    previous_threshold = False
    for row in range(end + 1, end + 7):
        label = f"{get_column_letter(label_column)}{row}"
        condition = f"{get_column_letter(minimum_col)}{row}"
        name = cells.get(label, {}).get("value", "")
        terms = cells.get(condition, {}).get("value", "")
        threshold = bool(THRESHOLD_LABEL.fullmatch(terms.strip()))
        if CHARGE_LABEL.fullmatch(name.strip()):
            label_cell = label
        elif name or not (label_cell and previous_threshold and threshold):
            label_cell = ""
        previous_threshold = threshold
        if not label_cell:
            continue
        for column, key in venues.items():
            price = f"{get_column_letter(column)}{row}"
            if cells.get(price, {}).get("kind") != "numeric":
                continue
            try:
                numeric(cells[price]["value"], "numeric")
            except ValueError:
                continue
            fields = {
                "name": source_field(sheet, label_cell, cells[label_cell]["value"]),
                "category": source_field(sheet, label_cell, cells[label_cell]["value"]),
                "price": source_field(sheet, price, cells[price]["value"]),
            }
            if threshold:
                fields["conditions"] = source_field(sheet, condition, terms)
            yield {"table": EXTRAS, "venue_key": key, "offer_key": "", "fields": fields,
                   "relationship": MATRIX_LINK, "matrix_block": (sheet, header)}


def normalize_rows(rows, context):
    extracted = len(rows)
    venue_keys = {row["venue_key"] for row in rows if row["venue_key"]}
    names_by_key = defaultdict(set)
    for row in rows:
        name = row["fields"].get("name", {}).get("value")
        if row["table"] == VENUES and name:
            names_by_key[row["venue_key"]].add(name.strip().casefold())
    for row in rows:
        key = row["venue_key"]
        if row["table"] == VENUES and row["fields"].get("name", {}).get("value") and (not key or len(names_by_key[key]) > 1):
            row["venue_key"] = next_key(venue_keys, "venue")
            row["relationship"] = "מזהה אולם זמני לפי תא המקור"
    headers = header_columns(rows)
    venues = set(headers.values())
    proposals = defaultdict(list)
    occupied = {row["offer_key"] for row in rows if row["offer_key"]}
    for row in rows:
        if row["table"] == OFFERS and row["venue_key"] in venues:
            if not row["offer_key"]:
                row["offer_key"] = next_key(occupied)
                row["relationship"] = "מזהה הצעה זמני"
            proposals[row["venue_key"]].append(row["offer_key"])

    verified_details = {}
    blocks_by_venue = defaultdict(set)
    for row in matrices(context, headers):
        price = row["fields"]["adult_price" if row["table"] == RATES else "price"]
        verified_details[row["table"], price["sheet"], price["cell"]] = row
        blocks_by_venue[row["venue_key"]].add(row["matrix_block"])
    anchors = defaultdict(list)
    for (sheet, header, col), key in headers.items():
        anchors[sheet, col].append((header, key))

    details = [row for row in rows if row["table"] not in {VENUES, OFFERS}]
    for row in details:
        key = "adult_price" if row["table"] == RATES else "price"
        item = row["fields"].get(key)
        source = (row["table"], item["sheet"], item["cell"]) if item and item["value"] else None
        supported = verified_details.pop(source, None)
        if supported:
            row["venue_key"] = supported["venue_key"]
            row["fields"].update(supported["fields"])
            row["relationship"] = supported["relationship"]
            row["matrix_block"] = supported["matrix_block"]
        item = row["fields"].get("weekdays")
        if item and item["value"]:
            try:
                value = ", ".join(WEEKDAYS[day] for day in parse_weekdays(item["value"]))
                if value != item["value"]:
                    item.update(value=value, status="context")
            except ValueError:
                item.update(status="uncertain", explanation="פורמט היום אינו חד משמעי. יש לתקן לפני השמירה.")
                row["needs_review"] = True

    rows.extend(verified_details.values())
    details.extend(verified_details.values())
    original = defaultdict(set)
    for row in details:
        if row["venue_key"] in venues and row["offer_key"]:
            original[row["venue_key"]].add(row["offer_key"])

    for row in details:
        venue = row["venue_key"]
        if row["table"] == EXTRAS and not row.get("relationship"):
            price = row["fields"].get("price")
            if price and price["value"]:
                r, c = coordinate_to_tuple(price["cell"])
                candidates = [(header, key) for header, key in anchors[price["sheet"], c] if header < r]
                if candidates and max(candidates)[1] == venue:
                    row["relationship"] = "שיוך התוספת לפי עמודת האולם"
        signals = {key for sheet, r, c in coordinates(row) for header, key in anchors[sheet, c] if header < r}
        if venue not in venues and len(signals) == 1:
            venue = row["venue_key"] = signals.pop()
            row["relationship"] = "שיוך משוער לפי עמודת האולם"
        options = proposals[venue]
        if venue in venues and row["offer_key"] and row["offer_key"] in options:
            continue
        if len(blocks_by_venue[venue]) > 1:
            row["offer_key"] = ""
            row["relationship"] = "נמצאו כמה טבלאות לאולם. בחרו לאיזו הצעה לשייך את השורה."
            row["needs_review"] = True
            continue
        verified_matrix = row.get("relationship") == MATRIX_LINK
        same_venue_column = signals == {venue}
        if (venue in venues and not options and (verified_matrix or same_venue_column)
                and (len(original[venue]) <= 1 or verified_matrix)):
            key = next_key(occupied)
            proposals[venue].append(key)
            rows.append({"table": OFFERS, "venue_key": venue, "offer_key": key, "fields": {},
                         "relationship": "הצעה זמנית לפי נתונים המשויכים לאולם"})
            options = proposals[venue]
        if venue in venues and len(options) == 1 and (row.get("relationship") or signals == {venue}):
            row["offer_key"] = options[0]
            row.setdefault("relationship", "שיוך משוער לפי עמודת האולם והצעה יחידה")
        else:
            row["offer_key"] = ""
            row["relationship"] = "שיוך לא פתור. בחרו מזהה הצעה או דלגו על השורה."
            row["needs_review"] = True

    for row in rows:
        row.pop("matrix_block", None)
    if len(rows) > MAX_REVIEW_ROWS:
        raise ImportIssue("ai_limit", 422)
    counts = Counter(row["table"] for row in rows if not row.get("needs_review"))
    return rows, {"extracted": extracted, "normalized": sum(counts.values()),
                  "needs_review": len(rows) - sum(counts.values())}


def next_key(occupied, prefix="draft"):
    for number in range(1, len(occupied) + 2):
        key = f"{prefix}-{number}"
        if key not in occupied:
            occupied.add(key)
            return key
    raise AssertionError("Could not allocate a temporary offer key")
