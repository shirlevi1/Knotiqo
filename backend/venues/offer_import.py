from collections import defaultdict
from copy import deepcopy
from hashlib import sha256
import json
import unicodedata

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.shortcuts import get_object_or_404

from weddings.guest_workbook import ImportIssue
from weddings.services import weddings_for_user

from .import_template import EXTRAS, INSTRUCTIONS, OFFERS, QUESTIONS, RATES, SERVICES, TERMS, VENUES, WEEKDAYS
from .import_workbook import canonical_rows, flex_rows
from .models import Venue, VenueQuote
from .serializers import VenueQuoteSerializer, VenueSerializer


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, cls=DjangoJSONEncoder).encode()).hexdigest()


def match_text(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def record(location, data):
    return {"source": location, "data": data, "offers": {}}


def issue(issues, location, code, field=None):
    issues.append({**location, "code": code, "field": field})


def collect_template(sheets, issues):
    venues, offers = {}, {}
    names = set()
    for name, location, data in canonical_rows(sheets, issues):
        ref = data.pop("offer_key", None)
        venue_ref = data.pop("venue_key", None)
        if name == VENUES:
            if not venue_ref or not data.get("name") or venue_ref in venues:
                issue(issues, location, "invalid_venue_reference", "venue_key")
            else:
                identity = match_text(data["name"]), match_text(data.get("location", ""))
                if identity in names:
                    issue(issues, location, "duplicate_venue_row", "venue_key")
                names.add(identity)
                venues[venue_ref] = record(location, data)
            continue
        if name == OFFERS:
            if not ref or ref in offers or venue_ref not in venues:
                issue(issues, location, "invalid_offer_reference", "offer_key")
            else:
                pricing = {key: data.pop(key) for key in ("vat_mode", "vat_rate") if key in data}
                if pricing:
                    data["pricing"] = pricing
                offer = {"source": location, "data": data, "sources": defaultdict(list)}
                offers[ref] = offer
                venues[venue_ref]["offers"][ref] = offer
            continue
        if ref not in offers:
            issue(issues, location, "unknown_offer_reference", "offer_key")
            continue
        add_detail(offers[ref], name, location, data, issues)
    return venues


def detail(offer, path, location, data):
    target = offer["data"]
    for key in path[:-1]:
        target = target.setdefault(key, {})
    target.setdefault(path[-1], []).append(data)
    offer["sources"][".".join(path)].append(location)


def lines(*values):
    return "\n".join(value for value in values if value)


def add_detail(offer, sheet, location, data, issues):
    if sheet == RATES:
        data["label"] = data.get("label") or f"חלופה {location['row']}"
        if "notes" in data:
            data["conditions"] = data.pop("notes")
        detail(offer, ("pricing", "variants"), location, data)
    elif sheet in {EXTRAS, SERVICES}:
        if "notes" in data:
            data["description"] = lines(data.get("description"), data.pop("notes"))
        data.setdefault("status", "unknown")
        detail(offer, ("service_items",), location, data)
    elif sheet == QUESTIONS:
        data.setdefault("status", "open")
        detail(offer, ("terms", "open_questions"), location, data)
    elif sheet == TERMS:
        kind = data.pop("kind", "clause")
        if kind in {"deposit", "installment"}:
            if "charge_percent" in data:
                issue(issues, location, "unsupported_percentage", "charge_percent")
            item = {key: data[key] for key in ("amount", "certainty") if key in data}
            item.update(label=data.get("title") or "", kind=kind, due_date=data.get("deadline"),
                        notes=lines(data.get("category"), data.get("conditions"), data.get("notes")))
            detail(offer, ("installments",), location, item)
        elif kind == "guarantee":
            terms = offer["data"].setdefault("terms", {})
            if "guarantee" in terms or "charge_percent" in data:
                issue(issues, location, "ambiguous_guarantee", "kind")
                return
            guarantee = {key: data[key] for key in ("amount", "certainty") if key in data}
            guarantee.update(due_date=data.get("deadline"), basis="fixed" if "amount" in data else "unconfirmed",
                             conditions=lines(data.get("category"), data.get("title"), data.get("conditions"), data.get("notes")))
            terms["guarantee"] = guarantee
            offer["sources"]["terms.guarantee"].append(location)
        elif kind == "custom":
            if any(key in data for key in ("amount", "charge_percent", "deadline", "certainty")):
                issue(issues, location, "unsupported_custom_columns", "kind")
            detail(offer, ("terms", "custom_fields"), location, {
                "label": data.get("title") or "",
                "value": lines(data.get("category"), data.get("conditions"), data.get("notes")),
            })
        else:
            if "notes" in data:
                data["conditions"] = lines(data.get("conditions"), data.pop("notes"))
            detail(offer, ("terms", "clauses"), location, data)


def collect_flexible(sheet, config, issues):
    venues = {}
    for location, data, extra in flex_rows(sheet, config, issues):
        name = data.pop("venue")
        venue_key = match_text(name)
        venue = venues.setdefault(venue_key, record(location, {"name": name}))
        ref = data.pop("offer_key", None)
        offer_key = ref or str(location["row"])
        rates = config.get("layout") == "rates"
        rate = {key: data.pop(key) for key in ("adult_price", "weekdays", "season")
                if key in data and (key != "season" or rates)}
        offer = venue["offers"].setdefault(offer_key, {"source": location, "data": {}, "sources": defaultdict(list)})
        offer["sources"]["rows"].append(location)
        if rates:
            for key, value in data.items():
                if key == "notes":
                    rate["conditions"] = value
                elif key in offer["data"] and offer["data"][key] != value:
                    issue(issues, location, "conflicting_offer_rows", key)
                else:
                    offer["data"][key] = value
            rate["label"] = f"חלופה {location['row']}"
            detail(offer, ("pricing", "variants"), location, rate)
        else:
            if offer["data"]:
                issue(issues, location, "duplicate_reference", "offer_key")
                continue
            offer["data"].update(data)
            if "adult_price" in rate:
                offer["data"]["price_per_guest"] = rate["adult_price"]
            if rate.get("weekdays"):
                if len(rate["weekdays"]) == 1:
                    offer["data"].setdefault("terms", {})["quoted_weekday"] = WEEKDAYS[rate["weekdays"][0]]
                else:
                    detail(offer, ("terms", "custom_fields"), location, {
                        "label": "ימי השבוע", "value": ", ".join(WEEKDAYS[day] for day in rate["weekdays"]),
                    })
        if config.get("unmapped") == "notes":
            field = "conditions" if rates else "notes"
            target = rate if rates else offer["data"]
            if extra:
                target[field] = lines(target.get(field), *(f"{item['label']}: {item['value']}" for item in extra))
        else:
            for item in extra:
                detail(offer, ("terms", "custom_fields"), location, item)
    return venues


def detail_entries(offer_key, data, detail_sources):
    entries = []
    for path, locations in detail_sources.items():
        if path == "rows":
            continue
        target = data
        for part in path.split("."):
            target = target[part]
        values = target if isinstance(target, list) else [target]
        for index, (location, value) in enumerate(zip(locations, values, strict=True)):
            title = next((value[key] for key in ("label", "name", "title", "question", "conditions")
                          if value.get(key)), "")
            entries.append({"key": digest([offer_key, path, index]), "path": path, "index": index,
                            "source": location, "label": title})
    return entries


def excluding_details(data, entries, excluded):
    removals = defaultdict(set)
    for entry in entries:
        if entry["key"] in excluded:
            removals[entry["path"]].add(entry["index"])
    if not removals:
        return data
    edited = deepcopy(data)
    for path, indices in removals.items():
        *parents, field = path.split(".")
        target = edited
        for part in parents:
            target = target[part]
        original = target.pop(field)
        if isinstance(original, list):
            keep = [value for index, value in enumerate(original) if index not in indices]
            if keep:
                target[field] = keep
    # Missing detail fields on an explicit update preserve the corresponding existing values.
    return {key: value for key, value in edited.items() if key not in {"pricing", "terms"} or value}


def validation_errors(errors, issues, location, detail_sources=None, path=""):
    if isinstance(errors, dict):
        for key, value in errors.items():
            nested = f"{path}.{key}" if path else str(key)
            sources = (detail_sources or {}).get(nested)
            if sources and isinstance(value, dict) and all(isinstance(index, int) for index in value):
                for index, item in value.items():
                    validation_errors(item, issues, sources[index] if 0 <= index < len(sources) else location, path=nested)
            elif sources and isinstance(value, list) and len(value) == len(sources):
                for source_location, item in zip(sources, value, strict=True):
                    validation_errors(item, issues, source_location, path=nested)
            else:
                validation_errors(value, issues, sources[0] if sources else location, detail_sources, nested)
    elif isinstance(errors, list):
        for value in errors:
            validation_errors(value, issues, location, detail_sources, path)
    else:
        issue(issues, location, "invalid_value", path)


def comparable(key, value):
    if key == "terms":
        value = deepcopy(value)
        for question in value.get("open_questions", []):
            question.pop("updated_at", None)
    return value


def same_offer(candidate, validated):
    return all(comparable(key, getattr(candidate, key)) == comparable(key, value)
               for key, value in validated.items())


def offer_candidates(venue, title, event_date, proposal_date):
    if venue is None:
        return []
    title = match_text(title or "")
    return [quote for quote in venue.import_quotes
            if match_text(quote.title) == title and (
                quote.event_date == event_date or quote.event_date is None or event_date is None
            ) and (
                quote.proposal_date == proposal_date or quote.proposal_date is None or proposal_date is None
            )]


def prepare_import(wedding_id, sheets, official, config, *, lock=False):
    issues = []
    if official:
        venues = collect_template(sheets, issues)
        skipped = [sheet["name"] for sheet in sheets if sheet["name"] not in
                   {VENUES, OFFERS, RATES, EXTRAS, SERVICES, TERMS, QUESTIONS, INSTRUCTIONS}]
        skipped_fields = []
    else:
        sheet = next((sheet for sheet in sheets if sheet["name"] == config.get("sheet")), None)
        if not sheet:
            raise ImportIssue("select_worksheet", 422)
        venues = collect_flexible(sheet, config, issues)
        skipped = [other["name"] for other in sheets if other is not sheet]
        skipped_fields = [value for col, (value, kind) in dict(sheet["rows"]).get(1, {}).items()
                          if not kind and col not in config.get("mapping", {}).values()
                          and config.get("layout") != "wide" and config.get("unmapped") == "ignore"]
    if not venues and not issues:
        raise ImportIssue("empty_import", 422)
    matches = defaultdict(list)
    venue_query = Venue.objects.filter(wedding_id=wedding_id).order_by("pk")
    if lock:
        venue_query = venue_query.select_for_update()
    wanted_names = {match_text(venue["data"]["name"]) for venue in venues.values()}
    for venue in venue_query:
        name = match_text(venue.name)
        if name in wanted_names:
            matches[name].append(venue)
            venue.import_quotes = []
    by_id = {venue.pk: venue for group in matches.values() for venue in group}
    quotes = VenueQuote.objects.filter(venue_id__in=by_id).order_by("pk")
    if lock:
        quotes = quotes.select_for_update()
    for quote in quotes:
        by_id[quote.venue_id].import_quotes.append(quote)
    rows = []
    plan = {}
    for key, venue in venues.items():
        venue_sources = matches.get(match_text(venue["data"]["name"]), [])
        requested = config.get("venue_matches", {}).get(digest(key))
        if requested is not None:
            existing = next((item for item in venue_sources if item.pk == requested), None)
            if existing is None:
                raise ImportIssue("stale_preview", 409)
        else:
            location = match_text(venue["data"].get("location", ""))
            matching_location = [item for item in venue_sources if location and match_text(item.location) == location]
            if len(matching_location) == 1:
                existing = matching_location[0]
            elif len(venue_sources) == 1 and (not location or not venue_sources[0].location):
                existing = venue_sources[0]
            else:
                existing = None
        serializer = VenueSerializer(data=venue["data"])
        if not serializer.is_valid():
            start = len(issues)
            validation_errors(serializer.errors, issues, venue["source"])
            for problem in issues[start:]:
                problem["venue_key"] = digest(key)
        choices = ["skip", "create"] if not existing else ["skip", "match", "create"]
        entry = {"key": digest(key), "source": venue["source"], "data": venue["data"], "choices": choices, "offers": [],
                 "matches": [{"id": item.pk, "location": item.location, "revision": item.updated_at.isoformat()} for item in venue_sources],
                 "default": "match" if existing else "skip" if venue_sources else "create",
                 "matched_id": existing.pk if existing else None}
        plan[entry["key"]] = (serializer, existing, {})
        for offer_key, offer in venue["offers"].items():
            data = offer["data"]
            writer = VenueQuoteSerializer(data=data)
            valid = writer.is_valid()
            if not valid:
                validation_errors(writer.errors, issues, offer["source"], offer["sources"])
            normalized = writer.validated_data
            candidates = offer_candidates(existing, data.get("title"), normalized.get("event_date"), normalized.get("proposal_date"))
            exact = next((item for item in candidates if same_offer(item, normalized)), None) if valid else None
            options = ["skip", "create"]
            if len(candidates) == 1 and not exact:
                options.append("update")
            rates = normalized.get("pricing", {}).get("variants", [])
            prior_rates = [rate for candidate in candidates for rate in candidate.pricing.get("variants", [])]
            duplicate_rates = sum(any(rate == prior for prior in prior_rates) for rate in rates)
            rate_keys = [digest({key: rate.get(key) for key in (
                "event_date", "date_from", "date_to", "weekdays", "season", "min_guests", "max_guests",
            )}) for rate in rates]
            row_key = digest([key, offer_key])
            row = {
                "key": row_key, "source": offer["source"], "data": data,
                "detail_sources": dict(offer["sources"]), "details": detail_entries(row_key, data, offer["sources"]),
                "choices": options,
                "default": "skip" if candidates else "create",
                "matches": [{"id": item.pk, "title": item.title, "revision": item.updated_at.isoformat()} for item in candidates],
                "exact": bool(exact), "duplicate_rates": duplicate_rates,
                "overlapping_rates": len(rate_keys) != len(set(rate_keys)),
            }
            entry["offers"].append(row)
            plan[entry["key"]][2][row["key"]] = (data, candidates[0] if len(candidates) == 1 else None)
        rows.append(entry)
    owners = defaultdict(set)
    detail_owners = defaultdict(list)
    for venue in rows:
        location = venue["source"]
        owners[location["sheet"], location["row"], location.get("column")].add((venue["key"], None))
        for offer in venue["offers"]:
            for entry in offer["details"]:
                location = entry["source"]
                detail_owners[location["sheet"], location["row"], location.get("column")].append(entry)
            locations = [offer["source"], *(location for values in offer["detail_sources"].values() for location in values)]
            for location in locations:
                for row in {location["row"], *location.get("field_rows", {}).values()}:
                    owners[location["sheet"], row, location.get("column")].add((venue["key"], offer["key"]))
    for item in issues:
        if "venue_key" in item:
            continue
        coordinate = item["sheet"], item["row"], item.get("column")
        details = detail_owners[coordinate]
        field = item.get("field") or ""
        typed = [entry for entry in details if field == entry["path"] or field.startswith(entry["path"] + ".")]
        attributable = typed or (details if official and item["sheet"] in {RATES, EXTRAS, SERVICES, TERMS, QUESTIONS} else [])
        if len(attributable) == 1:
            item["detail_key"] = attributable[0]["key"]
        affected = owners[coordinate]
        offer_owners = {owner for owner in affected if owner[1]}
        # A flexible source row can identify both its venue and its offer. Only a
        # uniquely attributable offer issue can be excluded independently.
        if len(offer_owners or affected) == 1:
            item["venue_key"], item["offer_key"] = next(iter(offer_owners or affected))
    preview = {"venues": rows, "issues": issues, "skipped_sheets": skipped, "skipped_fields": skipped_fields}
    return preview, plan


@transaction.atomic
def commit_import(user, wedding_id, sheets, official, config, decisions, expected):
    get_object_or_404(weddings_for_user(user=user).select_for_update(of=("self",)), pk=wedding_id)
    preview, plan = prepare_import(wedding_id, sheets, official, config, lock=True)
    if digest(preview) != expected:
        raise ImportIssue("stale_preview", 409)
    venues_created = offers_created = offers_updated = 0
    venues_choices = decisions.get("venues", {})
    offers_choices = decisions.get("offers", {})
    excluded = set(decisions.get("details", []))
    allowed_details = {entry["key"] for venue in preview["venues"] for offer in venue["offers"] for entry in offer["details"]}
    allowed_venues = {venue["key"] for venue in preview["venues"]}
    allowed_offers = {offer["key"] for venue in preview["venues"] for offer in venue["offers"]}
    if (not venues_choices.keys() <= allowed_venues or not offers_choices.keys() <= allowed_offers
            or not excluded <= allowed_details):
        raise ImportIssue("invalid_decisions", 422)
    effective_venues = {row["key"]: venues_choices.get(row["key"], row["default"]) for row in preview["venues"]}
    effective_offers = {
        offer["key"]: offers_choices.get(offer["key"], "create" if effective_venues[row["key"]] == "create" else offer["default"])
        for row in preview["venues"] for offer in row["offers"]
    }
    if any(effective_venues.get(item.get("venue_key")) != "skip"
           and effective_offers.get(item.get("offer_key")) != "skip"
           and item.get("detail_key") not in excluded for item in preview["issues"]):
        raise ImportIssue("invalid_preview", 422)
    for venue in preview["venues"]:
        key = venue["key"]
        action = effective_venues[key]
        if action not in venue["choices"]:
            raise ImportIssue("invalid_decisions", 422)
        if action == "skip":
            continue
        serializer, target, offers = plan[key]
        if action == "create":
            target = serializer.save(wedding_id=wedding_id)
            venues_created += 1
        for offer in venue["offers"]:
            key = offer["key"]
            decision = effective_offers[key]
            if decision not in offer["choices"] or (decision == "update" and action != "match"):
                raise ImportIssue("invalid_decisions", 422)
            if decision == "skip":
                continue
            data, instance = offers[key]
            data = excluding_details(data, offer["details"], excluded)
            if decision == "update":
                # Keep unmentioned data, including nested terms and existing service rows.
                data = deepcopy(data)
                for field in ("terms", "pricing"):
                    if field in data:
                        before = deepcopy(getattr(instance, field))
                        for item in before.get("open_questions", []):
                            item.pop("updated_at", None)
                        data[field] = {**before, **data[field]}
                writer = VenueQuoteSerializer(instance, data=data, partial=True)
            else:
                writer = VenueQuoteSerializer(data=data)
            writer.is_valid(raise_exception=True)
            if decision == "update":
                writer.save()
                offers_updated += 1
            else:
                writer.save(venue=target)
                offers_created += 1
    return {"venues_created": venues_created, "offers_created": offers_created, "offers_updated": offers_updated}
