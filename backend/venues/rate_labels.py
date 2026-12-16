import calendar
from datetime import date
import re

DAYS = ("ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת")
MONTHS = ("ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר")
GENERIC = re.compile(r"^(?:חלופה|תעריף|variant|rate)(?:\s+\d+)?$", re.I)


def weekday_label(days):
    groups = []
    for day in sorted({(day + 1) % 7 for day in days}):
        if groups and day == groups[-1][-1] + 1:
            groups[-1].append(day)
        else:
            groups.append([day])
    return ", ".join(DAYS[group[0]] if len(group) == 1 else f"{DAYS[group[0]]}–{DAYS[group[-1]]}"
                     if len(group) > 2 else ", ".join(DAYS[day] for day in group) for group in groups)


def rate_period(rate):
    event = rate.get("event_date")
    start, end = rate.get("date_from"), rate.get("date_to")
    if event:
        return date.fromisoformat(event).strftime("%d/%m/%Y")
    if start and end:
        first, last = date.fromisoformat(start), date.fromisoformat(end)
        if first.year == last.year and first.day == 1 and last.day == calendar.monthrange(last.year, last.month)[1]:
            months = MONTHS[first.month - 1]
            if first.month != last.month:
                months += "–" + MONTHS[last.month - 1]
            return f"{months} {first.year}"
        return f"{first:%d/%m/%Y}–{last:%d/%m/%Y}"
    return ""


def rate_label(rate):
    parts = [rate.get("season", ""), rate_period(rate), weekday_label(rate.get("weekdays", []))]
    label = (rate.get("label") or "").strip()
    return (" · ".join(part for part in parts if part)
            or (label if label and not GENERIC.fullmatch(label) else "")
            or (rate.get("conditions") or "").strip() or "תעריף ללא תנאי מועד")
