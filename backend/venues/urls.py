from django.urls import path

from .offer_import_views import VenueImportTemplate, venue_import_confirm, venue_import_inspect, venue_import_preview
from .offer_exports import VenueComparisonExport, VenueOfferExport
from .views import (
    VenueComparison, VenueDetail, VenueImageDetail, VenueImageList, VenueList, VenueMetadataPreview,
    VenueQuoteDetail, VenueQuoteDuplicate, VenueQuoteList,
)


urlpatterns = [
    path("<int:wedding_id>/venues/offers/template/", VenueImportTemplate.as_view(), name="venue-offers-template"),
    path("<int:wedding_id>/venues/offers/import/inspect/", venue_import_inspect, name="venue-import-inspect"),
    path("<int:wedding_id>/venues/offers/import/preview/", venue_import_preview, name="venue-import-preview"),
    path("<int:wedding_id>/venues/offers/import/confirm/", venue_import_confirm, name="venue-import-confirm"),
    path("<int:wedding_id>/venues/", VenueList.as_view(), name="venue-list"),
    path("<int:wedding_id>/venues/offers/export/", VenueOfferExport.as_view(), name="venue-offers-export"),
    path("<int:wedding_id>/venues/compare/export/", VenueComparisonExport.as_view(), name="venue-comparison-export"),
    path("<int:wedding_id>/venues/<int:venue_id>/quotes/export/", VenueOfferExport.as_view(), name="venue-offer-list-export"),
    path("<int:wedding_id>/venues/<int:venue_id>/quotes/<int:quote_id>/export/", VenueOfferExport.as_view(), name="venue-offer-export"),
    path("<int:wedding_id>/venues/compare/", VenueComparison.as_view(), name="venue-compare"),
    path("<int:wedding_id>/venues/<int:venue_id>/", VenueDetail.as_view(), name="venue-detail"),
    path("<int:wedding_id>/venues/<int:venue_id>/metadata-preview/", VenueMetadataPreview.as_view(), name="venue-metadata-preview"),
    path("<int:wedding_id>/venues/<int:venue_id>/images/", VenueImageList.as_view(), name="venue-image-list"),
    path("<int:wedding_id>/venues/<int:venue_id>/images/<int:image_id>/", VenueImageDetail.as_view(), name="venue-image-detail"),
    path("<int:wedding_id>/venues/<int:venue_id>/quotes/", VenueQuoteList.as_view(), name="venue-quote-list"),
    path("<int:wedding_id>/venues/<int:venue_id>/quotes/<int:quote_id>/duplicate/", VenueQuoteDuplicate.as_view(), name="venue-quote-duplicate"),
    path("<int:wedding_id>/venues/<int:venue_id>/quotes/<int:quote_id>/", VenueQuoteDetail.as_view(), name="venue-quote-detail"),
]
