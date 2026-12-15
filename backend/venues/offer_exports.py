from itertools import chain

from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.response import Response

from weddings.guest_exports import file_response

from .models import VenueQuote
from .offer_workbook import MAX_OFFERS, build_offer_workbook
from .services import calculate_comparison, scoped_comparison_quotes
from .views import VenueComparison, VenueView


class VenueOfferExport(VenueView):
    http_method_names = ["get", "head", "options"]

    def get(self, request, wedding_id, venue_id=None, quote_id=None):
        venues = self.get_queryset().prefetch_related(None)
        offers = VenueQuote.objects.filter(venue__in=venues).select_related("venue").order_by("venue_id", "pk")
        if venue_id is not None:
            get_object_or_404(venues, pk=venue_id)
            offers = offers.filter(venue_id=venue_id)
        if quote_id is not None:
            offers = [get_object_or_404(offers, pk=quote_id)]
        else:
            count = offers.count()
            if not count:
                return Response({"error": {"code": "empty_export"}}, status=422)
            if count > MAX_OFFERS:
                return Response({"error": {"code": "export_limit"}}, status=422)
            iterator = offers[:MAX_OFFERS + 1].iterator(chunk_size=8)
            first = next(iterator, None)
            if first is None:
                return Response({"error": {"code": "empty_export"}}, status=422)
            offers = chain((first,), iterator)
        name = f"Knotiqo_Venue_Offers_{timezone.localdate().isoformat()}.xlsx"
        return file_response(build_offer_workbook(offers), name)


class VenueComparisonExport(VenueComparison):
    def post(self, request, wedding_id):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        scenario = dict(serializer.validated_data)
        ids = scenario.pop("quote_ids")
        offers = scoped_comparison_quotes(request.user, wedding_id, ids)
        by_id = {offer.pk: offer for offer in offers}
        offers = [by_id[quote_id] for quote_id in ids]
        comparison = calculate_comparison(offers, **scenario)
        name = f"Knotiqo_Venue_Comparison_{timezone.localdate().isoformat()}.xlsx"
        return file_response(build_offer_workbook(offers, comparison, scenario), name)
