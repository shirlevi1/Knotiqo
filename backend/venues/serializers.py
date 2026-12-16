

from django.core.validators import URLValidator
from django.utils import timezone
from rest_framework import serializers
from rest_framework.fields import empty

from .models import Venue, VenueImage, VenueQuote


class EditableFieldsMixin:
    def to_internal_value(self, data):
        if isinstance(data, dict):
            writable = {name for name, field in self.fields.items() if not field.read_only}
            if set(data) - writable:
                raise serializers.ValidationError({
                    "non_field_errors": ["Only editable resource fields are accepted."],
                })
        return super().to_internal_value(data)


class ScopedResourceSerializer(EditableFieldsMixin, serializers.ModelSerializer):
    pass


class JSONIntegerField(serializers.IntegerField):
    def to_internal_value(self, data):
        if type(data) is not int:
            self.fail("invalid")
        return data


class VenueComparisonSerializer(EditableFieldsMixin, serializers.Serializer):
    rate_scenario = serializers.BooleanField(required=False)
    expected_guests = JSONIntegerField(min_value=1)
    quote_ids = serializers.ListField(
        child=JSONIntegerField(min_value=1, max_value=2**63 - 1), min_length=2, max_length=4,
    )

    revisions = serializers.DictField(
        child=serializers.CharField(max_length=40), required=False,
    )
    variants = serializers.DictField(
        child=JSONIntegerField(min_value=0, allow_null=True), required=False,
    )
    upgrades = serializers.DictField(
        child=serializers.ListField(child=JSONIntegerField(min_value=0), max_length=100),
        required=False,
    )

    def validate(self, attrs):
        selected = {str(id) for id in attrs["quote_ids"]}
        if (set(attrs.get("variants", {})) | set(attrs.get("revisions", {}))) - selected:
            raise serializers.ValidationError({"variants": "Select variants for the requested offers."})
        for key, indices in attrs.get("upgrades", {}).items():
            if key not in selected or len(indices) != len(set(indices)):
                raise serializers.ValidationError({"upgrades": "Select distinct upgrades for the requested offers."})
        if not attrs.get("rate_scenario") and None in attrs.get("variants", {}).values():
            raise serializers.ValidationError({"variants": "An explicit base rate requires a rate scenario."})
        return attrs

    def validate_quote_ids(self, quote_ids):
        if len(set(quote_ids)) != len(quote_ids):
            raise serializers.ValidationError("Select distinct quote IDs.")
        return quote_ids


class VenueMetadataPreviewSerializer(EditableFieldsMixin, serializers.Serializer):
    website = serializers.CharField(required=False, max_length=4096, trim_whitespace=False)


http_url = URLValidator(schemes=["http", "https"])


class VenueImageSelectionSerializer(EditableFieldsMixin, serializers.Serializer):
    image_url = serializers.CharField(max_length=500, trim_whitespace=False, validators=[http_url])
    source_url = serializers.CharField(
        required=False, allow_blank=True, max_length=500, trim_whitespace=False, validators=[http_url],
    )
    alt_text = serializers.CharField(required=False, max_length=255, allow_blank=True)


class SaveVenueImagesSerializer(EditableFieldsMixin, serializers.Serializer):
    preview_token = serializers.RegexField(r"\A[A-Za-z0-9_-]{43}\Z", max_length=43, trim_whitespace=False)
    images = VenueImageSelectionSerializer(many=True, allow_empty=False, max_length=20)


class VenueImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = VenueImage
        fields = ["id", "image_url", "source_url", "alt_text", "is_primary", "sort_order", "created_at"]
        read_only_fields = fields


class VenueSerializer(ScopedResourceSerializer):
    images = VenueImageSerializer(many=True, read_only=True)

    class Meta:
        model = Venue

        fields = [
            "id",
            "name",
            "description",
            "images",
            "location",
            "contact_name",
            "phone",
            "website",
            "capacity",
            "notes",
            "status",
            "is_favorite",
            "created_at",
            "updated_at",
        ]

        read_only_fields = [
            "id",
            "images",
            "created_at",
            "updated_at",
        ]


class StringDecimalField(serializers.DecimalField):
    """Validate precise money and keep JSON-backed amounts as decimal strings."""

    def run_validation(self, data=empty):
        value = super().run_validation(data)
        return format(value, ".2f") if value is not None else None


def amount_field(**kwargs):
    return StringDecimalField(max_digits=12, decimal_places=2, min_value=0,
                              required=False, allow_null=True, **kwargs)


CERTAINTIES = ["confirmed_written", "stated_verbally", "estimated", "needs_confirmation", "not_applicable"]


class GuestTierSerializer(EditableFieldsMixin, serializers.Serializer):
    min_guests = JSONIntegerField(min_value=1, max_value=2147483647, required=False)
    max_guests = JSONIntegerField(min_value=1, max_value=2147483647, required=False)

    def validate(self, attrs):
        if "min_guests" in attrs and "max_guests" in attrs and attrs["min_guests"] > attrs["max_guests"]:
            raise serializers.ValidationError({"max_guests": "The maximum must be at least the minimum."})
        return attrs


class OfferVariantSerializer(GuestTierSerializer):
    season = serializers.CharField(max_length=80, required=False, allow_blank=True)
    label = serializers.CharField(max_length=150)
    weekdays = serializers.ListField(child=JSONIntegerField(min_value=0, max_value=6), max_length=7, required=False)
    event_date = serializers.DateField(required=False, allow_null=True)
    date_from = serializers.DateField(required=False, allow_null=True)
    date_to = serializers.DateField(required=False, allow_null=True)
    adult_price = amount_field()
    child_price = amount_field()
    infant_price = amount_field()
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    conditions = serializers.CharField(max_length=2000, required=False, allow_blank=True)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        start, end = attrs.get("date_from"), attrs.get("date_to")
        if (start is None) != (end is None) or (start and (start > end or attrs.get("event_date"))):
            raise serializers.ValidationError({"date_to": "Provide an ordered date range or a single event date."})
        for field in ("event_date", "date_from", "date_to"):
            if attrs.get(field):
                attrs[field] = attrs[field].isoformat()
        return attrs


class OfferPricingSerializer(EditableFieldsMixin, serializers.Serializer):
    variants = OfferVariantSerializer(many=True, required=False)
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    infant_price = amount_field()
    fixed_fee = amount_field()
    discount = amount_field()
    minimum_charge = amount_field()
    child_price = amount_field()
    supplier_meal_price = amount_field()
    additional_guest_price = amount_field()
    overtime_price = amount_field()
    vat_mode = serializers.ChoiceField(
        choices=["unknown", "included", "excluded", "not_applicable"], required=False,
    )
    vat_rate = StringDecimalField(
        max_digits=5, decimal_places=2, min_value=0, max_value=100, required=False, allow_null=True,
    )
    pricing_conditions = serializers.CharField(max_length=4000, required=False, allow_blank=True)


class OfferServiceSerializer(GuestTierSerializer):
    category = serializers.CharField(max_length=100)
    name = serializers.CharField(max_length=150)
    status = serializers.ChoiceField(choices=["included", "extra_cost", "excluded", "optional", "unknown"])
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    quantity = StringDecimalField(max_digits=10, decimal_places=2, min_value=0, required=False, allow_null=True)
    price = amount_field()
    vat_treatment = serializers.ChoiceField(choices=["inherit", "gross", "exempt"], required=False)
    unit = serializers.ChoiceField(choices=["fixed", "per_guest", "per_unit", "other"], required=False)
    description = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    conditions = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    source = serializers.ChoiceField(choices=["written_quote", "contract", "verbal", "user_note"], required=False)
    confirmation_required = serializers.BooleanField(required=False)


class StringDateField(serializers.DateField):
    def to_internal_value(self, value):
        return super().to_internal_value(value).isoformat()


class OfferInstallmentSerializer(EditableFieldsMixin, serializers.Serializer):
    label = serializers.CharField(max_length=150)
    kind = serializers.ChoiceField(choices=["deposit", "installment"], required=False)
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    amount = amount_field()
    due_date = StringDateField(required=False, allow_null=True)
    notes = serializers.CharField(max_length=1500, required=False, allow_blank=True)


class OfferGuaranteeSerializer(EditableFieldsMixin, serializers.Serializer):
    amount = amount_field()
    basis = serializers.ChoiceField(choices=["unconfirmed", "fixed", "event_total"], required=False)
    due_date = StringDateField(required=False, allow_null=True)
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    conditions = serializers.CharField(max_length=4000, required=False, allow_blank=True)


class OfferQuestionSerializer(EditableFieldsMixin, serializers.Serializer):
    question = serializers.CharField(max_length=500)
    category = serializers.CharField(max_length=100, required=False, allow_blank=True)
    answer = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    notes = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    status = serializers.ChoiceField(choices=["open", "answered", "confirmed"])


class OfferClauseSerializer(EditableFieldsMixin, serializers.Serializer):
    title = serializers.CharField(max_length=150)
    category = serializers.CharField(max_length=100, required=False, allow_blank=True)
    certainty = serializers.ChoiceField(choices=CERTAINTIES, required=False)
    source = serializers.ChoiceField(choices=["written_quote", "contract", "verbal", "user_note"], required=False)
    amount = amount_field()
    charge_percent = StringDecimalField(
        max_digits=5, decimal_places=2, min_value=0, max_value=100, required=False, allow_null=True,
    )
    deadline = StringDateField(required=False, allow_null=True)
    conditions = serializers.CharField(max_length=4000, required=False, allow_blank=True)


class OfferCustomFieldSerializer(EditableFieldsMixin, serializers.Serializer):
    label = serializers.CharField(max_length=150)
    value = serializers.CharField(max_length=6000, required=False, allow_blank=True)


class OfferTermsSerializer(EditableFieldsMixin, serializers.Serializer):
    guarantee = OfferGuaranteeSerializer(required=False)
    custom_fields = OfferCustomFieldSerializer(many=True, required=False)
    quoted_weekday = serializers.ChoiceField(
        choices=("ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"), required=False,
    )
    payment_conditions = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    clauses = OfferClauseSerializer(many=True, required=False)
    open_questions = OfferQuestionSerializer(many=True, required=False)
    force_majeure = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    guest_adjustment = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    conditions = serializers.CharField(max_length=6000, required=False, allow_blank=True)
    cancellation = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    postponement = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    questions = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    outstanding = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    negotiations = serializers.CharField(max_length=6000, required=False, allow_blank=True)


class VenueQuoteSerializer(ScopedResourceSerializer):
    # Validate nested input but expose stored JSON directly so omitted keys stay omitted.
    def to_internal_value(self, data):
        result = super().to_internal_value(data)
        nested = {
            "pricing": OfferPricingSerializer,
            "service_items": OfferServiceSerializer,
            "installments": OfferInstallmentSerializer,
            "terms": OfferTermsSerializer,
        }
        for field, serializer_class in nested.items():
            if field in result:
                serializer = serializer_class(
                    data=result[field], many=field in {"service_items", "installments"},
                )
                if not serializer.is_valid():
                    raise serializers.ValidationError({field: serializer.errors})
                result[field] = serializer.validated_data
        if "open_questions" in result.get("terms", {}):
            previous = self.instance.terms.get("open_questions", []) if self.instance else []
            timestamps = {
                tuple(sorted((key, value) for key, value in question.items() if key != "updated_at")):
                    question.get("updated_at")
                for question in previous
            }
            now = timezone.now().isoformat()
            for question in result["terms"]["open_questions"]:
                question["updated_at"] = timestamps.get(tuple(sorted(question.items()))) or now
        if self.instance is None:
            legacy_fields = {"event_date", "price_per_guest", "minimum_guests", "additional_costs", "notes"}
            legacy = set(result) <= legacy_fields and all(
                result.get(field) is not None for field in ("price_per_guest", "minimum_guests")
            )
            if not legacy:
                result.setdefault("additional_costs", None)
                result.setdefault("pricing", {}).setdefault("vat_mode", "unknown")
        return result

    def update(self, instance, validated_data):
        for key, value in validated_data.items():
            setattr(instance, key, value)
        if validated_data:
            instance.save(update_fields=[*validated_data, "updated_at"])
        return instance

    def validate(self, attrs):
        def value(key):
            return attrs.get(key, getattr(self.instance, key, None))

        if value("proposal_date") and value("expires_on") and value("expires_on") < value("proposal_date"):
            raise serializers.ValidationError({"expires_on": "Expiration cannot precede the proposal date."})
        return attrs

    class Meta:
        model = VenueQuote
        fields = [
            "id", "title", "proposal_date", "expires_on", "season", "guest_count",
            "status", "is_preferred", "is_archived", "event_date", "price_per_guest",
            "minimum_guests", "additional_costs", "pricing", "service_items", "installments",
            "terms", "notes", "created_at", "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]
