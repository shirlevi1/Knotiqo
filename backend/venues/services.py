from decimal import Context, Decimal, ROUND_HALF_UP, localcontext

from django.http import Http404
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError

from weddings.services import weddings_for_user

from .models import Venue, VenueImage, VenueQuote
from .rate_labels import rate_label


def venues_for_user(*, user, wedding_id):
    if not weddings_for_user(user=user).filter(pk=wedding_id).exists():
        raise Http404
    return Venue.objects.filter(wedding_id=wedding_id).prefetch_related("images").order_by("id")


def quotes_for_user(*, user, wedding_id, venue_id):
    if not venues_for_user(user=user, wedding_id=wedding_id).filter(pk=venue_id).exists():
        raise Http404
    return VenueQuote.objects.filter(venue_id=venue_id, venue__wedding_id=wedding_id).order_by("id")


UNCERTAIN = {"estimated", "stated_verbally", "needs_confirmation"}


def guest_tier_applies(item, billable):
    minimum, maximum = item.get("min_guests"), item.get("max_guests")
    if minimum is None and maximum is None:
        return True
    if billable is None:
        return None
    return (minimum is None or minimum <= billable) and (maximum is None or billable <= maximum)


def find_variant(quote, index, issues, billable=None):
    variants = quote.pricing.get("variants", [])
    if index is not None:
        if index >= len(variants):
            raise ValidationError({"variants": "The selected rate is unavailable."})
        rate = variants[index]
        if guest_tier_applies(rate, billable) is False:
            raise ValidationError({"variants": "The selected rate does not apply to this guest count."})
        return rate
    if not variants:
        return None
    eligible = [rate for rate in variants if guest_tier_applies(rate, billable) is True
                and (not rate.get("season") or rate["season"].casefold() == quote.season.casefold())]
    conditional = [rate for rate in eligible if not any(rate.get(key) for key in ("event_date", "date_from", "weekdays"))
                   and any(rate.get(key) for key in ("season", "min_guests", "max_guests"))]
    event_date = quote.event_date
    if event_date:
        dated = [rate for rate in eligible if rate.get("event_date") == event_date.isoformat()]
        day = event_date.isoformat()
        ranges = [rate for rate in eligible if not rate.get("event_date")
                  and rate.get("date_from") and rate["date_from"] <= day <= rate["date_to"]
                  and (not rate.get("weekdays") or event_date.weekday() in rate["weekdays"])]
        matches = dated or ranges or [
            rate for rate in eligible if not rate.get("event_date") and not rate.get("date_from")
            and event_date.weekday() in rate.get("weekdays", [])
        ]
        if matches:
            if len(matches) == 1:
                return matches[0]
            issues.append("rate_selection")
            return None
    if len(conditional) == 1:
        return conditional[0]
    if not conditional and event_date and quote.price_per_guest is not None:
        return None
    issues.append("rate_selection")
    return None


def service_charge(item, billable):
    if guest_tier_applies(item, billable) is not True:
        return None
    factor = {"fixed": 1, "per_guest": billable, "per_unit": item.get("quantity")}.get(item.get("unit"))
    if item.get("price") is None or factor is None:
        return None
    return Decimal(item["price"]) * Decimal(factor)


def estimate_offer(quote, expected_guests, selected_indices, variant_index=None, *, rate_comparison=False):
    pricing = quote.pricing
    issues = []
    minimum = comparison_minimum(quote, variant_index) if rate_comparison else quote.minimum_guests
    billable = max(expected_guests, minimum) if minimum is not None else None
    variant = None if rate_comparison and variant_index is None else find_variant(quote, variant_index, issues, billable)
    rate = Decimal(variant["adult_price"]) if variant and variant.get("adult_price") is not None else (
        quote.price_per_guest if variant is None and "rate_selection" not in issues else None
    )
    rate_certainty = variant.get("certainty") if variant else pricing.get("certainty")
    estimated = rate_certainty in UNCERTAIN
    if billable is None:
        issues.append("minimum_guests")
    if rate is None:
        issues.append("price_per_guest")
    if quote.additional_costs is None:
        issues.append("additional_costs")

    def amount(key):
        value = pricing.get(key)
        return Decimal(value) if value is not None else Decimal(0)

    if any(index >= len(quote.service_items) for index in selected_indices):
        raise ValidationError({"upgrades": "The selected upgrade is unavailable."})
    extras = Decimal(0)
    tax_final_extras = Decimal(0)
    for index, item in enumerate(quote.service_items):
        selected = index in selected_indices
        if selected and item["status"] != "optional":
            raise ValidationError({"upgrades": "Only optional services can be selected."})
        required = item["status"] == "extra_cost"
        if rate_comparison and (charge_applicability(item, billable) == "unknown"
                                or selected and item.get("conditions", "").strip()):
            if "charge_scope" not in issues:
                issues.append("charge_scope")
            continue
        if not (selected or required):
            continue
        if not selected and guest_tier_applies(item, billable) is False:
            continue
        cost = service_charge(item, billable)
        if cost is None:
            if selected:
                raise ValidationError({"upgrades": "The optional service must have an applicable price."})
            if "required_extra" not in issues:
                issues.append("required_extra")
            continue
        if item.get("vat_treatment") in {"gross", "exempt"}:
            tax_final_extras += cost
        else:
            extras += cost
        estimated |= item.get("confirmation_required", False) or item.get("certainty") in UNCERTAIN

    meals = rate * billable if rate is not None and billable is not None else None
    if meals is not None and pricing.get("additional_guest_price") is not None:
        if quote.guest_count is None:
            issues.append("additional_guest_threshold")
        else:
            meals += max(0, billable - quote.guest_count) * (amount("additional_guest_price") - rate)

    vat_mode = pricing.get("vat_mode", "legacy" if not pricing else "unknown")
    if vat_mode == "unknown" or (vat_mode == "excluded" and pricing.get("vat_rate") is None):
        issues.append("vat")

    subtotal = None
    vat_added = None
    if meals is not None:
        base = meals + (quote.additional_costs or Decimal(0)) + amount("fixed_fee")
        known_amount = max(base, amount("minimum_charge")) + extras - amount("discount")
        if known_amount < 0:
            issues.append("discount")
        else:
            if vat_mode == "excluded" and pricing.get("vat_rate") is not None:
                vat_added = (known_amount * amount("vat_rate") / 100).quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP,
                )
                known_amount += vat_added
            subtotal = (known_amount + tax_final_extras).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    breakdown = {
        "fixed_fee": amount("fixed_fee") if pricing.get("fixed_fee") is not None else None,
        "minimum_charge": amount("minimum_charge") if pricing.get("minimum_charge") is not None else None,
        "discount": amount("discount") if pricing.get("discount") is not None else None,
        "extras_before_vat": extras,
        "tax_final_extras": tax_final_extras,
        "vat_added": vat_added,
    }
    return rate, billable, meals, subtotal, issues, estimated, variant, breakdown


def comparison_minimum(quote, index):
    variant = quote.pricing.get("variants", [])[index] if index is not None else {}
    values = [value for value in (quote.minimum_guests, variant.get("min_guests")) if value is not None]
    return max(values) if values else None


def charge_applicability(item, billable):
    applicability = guest_tier_applies(item, billable)
    if applicability is False:
        return "outside"
    if item["status"] in {"included", "excluded", "optional"}:
        return item["status"]
    if applicability is None or item.get("conditions", "").strip() or item["status"] == "unknown":
        return "unknown"
    return "required"


def compare_venue_rates(quotes, guests):
    def money(value):
        return format(value.quantize(Decimal(".01"), rounding=ROUND_HALF_UP), ".2f") if value is not None else None

    rows = []
    with localcontext(Context(prec=40)):
        for quote in quotes:
            variants = quote.pricing.get("variants", [])
            indices = list(range(len(variants)))
            if not variants or quote.price_per_guest is not None:
                indices.insert(0, None)
            for index in indices:
                variant = variants[index] if index is not None else None
                minimum = comparison_minimum(quote, index)
                billable = max(guests, minimum) if minimum is not None else None
                applicable = variant is None or guest_tier_applies(variant, billable) is not False
                row = {
                    "quote_id": quote.pk, "variant_index": index, "minimum_guests": minimum,
                    "below_minimum": minimum is not None and guests < minimum,
                    "price_per_guest": money(Decimal(variant["adult_price"]) if variant and variant.get("adult_price") is not None
                                             else quote.price_per_guest if variant is None else None),
                    "applicable": applicable, "charges": [], "issues": [], "estimated": False,
                    "total_cost": None, "known_subtotal": None, "effective_cost": None, "difference": None,
                }
                if applicable:
                    _, _, _, subtotal, issues, estimated, _, _ = estimate_offer(
                        quote, guests, [], index, rate_comparison=True,
                    )
                    row.update(issues=issues, estimated=estimated)
                    if issues:
                        row["known_subtotal"] = money(subtotal)
                    else:
                        row["total_cost"] = money(subtotal)
                        if subtotal is not None:
                            row["effective_cost"] = money(subtotal / guests)
                    for item in quote.service_items:
                        scope = charge_applicability(item, billable)
                        row["charges"].append({"name": item["name"], "applicability": scope,
                                               "amount": money(service_charge(item, billable)) if scope == "required" else None})
                rows.append(row)
        totals = [Decimal(row["total_cost"]) for row in rows if row["total_cost"] is not None]
        if totals:
            cheapest = min(totals)
            for row in rows:
                if row["total_cost"] is not None:
                    row["difference"] = money(Decimal(row["total_cost"]) - cheapest)
    return rows


def compare_quotes_for_user(*, user, wedding_id, expected_guests, quote_ids, upgrades=None, variants=None, revisions=None, rate_scenario=False):
    """Compare saved offers in one wedding without writing quote or budget data."""
    quotes = scoped_comparison_quotes(user, wedding_id, quote_ids)
    return calculate_comparison(quotes, expected_guests, upgrades, variants, revisions, rate_scenario)


def scoped_comparison_quotes(user, wedding_id, quote_ids):
    quotes = list(VenueQuote.objects.filter(
        pk__in=quote_ids, venue__wedding__in=weddings_for_user(user=user).filter(pk=wedding_id),
    ).select_related("venue"))
    if len(quotes) != len(quote_ids):
        raise Http404()
    return quotes


def calculate_comparison(quotes, expected_guests, upgrades=None, variants=None, revisions=None, rate_scenario=False):
    def money(value):
        return format(value, ".2f") if value is not None else None

    guest_digits = max(10, len(Decimal(expected_guests).as_tuple().digits))
    with localcontext(Context(prec=guest_digits + 24)):
        priced = []
        for quote in quotes:
            selected_indices = (upgrades or {}).get(str(quote.pk), [])
            revision = (revisions or {}).get(str(quote.pk))
            if revision:
                try:
                    matches = parse_datetime(revision) == quote.updated_at
                except ValueError:
                    matches = False
                if not matches:
                    raise ValidationError({"revisions": "An offer changed. Reload it before comparing."})
            variant_index = (variants or {}).get(str(quote.pk))
            rate, billable, meals, subtotal, issues, estimated, variant, breakdown = estimate_offer(
                quote, expected_guests, selected_indices, variant_index, rate_comparison=rate_scenario,
            )
            total = None if issues else subtotal
            row = {
                "quote_id": quote.pk,
                "venue_id": quote.venue_id,
                "venue_name": quote.venue.name,
                "event_date": quote.event_date.isoformat() if quote.event_date else None,
                "minimum_guests": comparison_minimum(quote, variant_index) if rate_scenario else quote.minimum_guests,
                "price_per_guest": money(rate),
                "additional_costs": money(quote.additional_costs),
                "notes": quote.notes,
                "billable_guests": billable,
                "meals_cost": money(meals),
                "total_cost": money(total),
            }
            if quote.pricing or quote.service_items:
                row["price_breakdown"] = {key: money(value) for key, value in breakdown.items()}
            if issues:
                row["pricing_issues"] = issues
                row["known_subtotal"] = money(subtotal)
            if estimated:
                row["estimated"] = True
            if variant:
                row["rate_label"] = rate_label(variant)
            priced.append((total, quote.pk, row))
        priced.sort(key=lambda entry: (entry[0] is None, entry[0], entry[1]))
        cheapest_total, cheapest_id, _ = priced[0]
        for total, _, row in priced:
            row["difference_from_cheapest"] = money(total - cheapest_total) if total is not None else None

    return {
        "expected_guests": expected_guests,
        "comparisons": [row for _, _, row in priced],
        "cheapest_quote_id": cheapest_id if cheapest_total is not None else None,
        "cheapest_quote_label": "Lowest known calculated cost",
    }


def append_images(venue, selected):
    """Append verified selections while the caller holds a lock on the venue."""
    existing = list(venue.images.all())
    urls = {image.image_url for image in existing}
    start = max((image.sort_order for image in existing), default=-1) + 1
    new_images = []
    for image in selected:
        if image["image_url"] not in urls:
            new_images.append(VenueImage(
                venue=venue, **image, sort_order=start + len(new_images),
                is_primary=not existing and not new_images,
            ))
    VenueImage.objects.bulk_create(new_images)
    return existing + new_images
