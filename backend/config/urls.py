"""Root URL configuration for the GenTree API."""
from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from accounts.views import (
    ForgotPasswordView,
    ResetPasswordView,
    UserDeleteViewSet,
)
from family.views import (
    LifeEventViewSet,
    MarriageViewSet,
    PersonViewSet,
    PhotoTagViewSet,
    RelationshipViewSet,
    TreeViewSet,
    search_people,
)
from sharing.views import (
    AcceptInviteView,
    InviteListCreateView,
    InvitePreviewView,
    MeView,
    MembershipListView,
    RegisterView,
    health,
)

router = DefaultRouter()
router.register("trees", TreeViewSet, basename="tree")
router.register("people", PersonViewSet, basename="person")
router.register("relationships", RelationshipViewSet, basename="relationship")
router.register("marriages", MarriageViewSet, basename="marriage")
router.register("events", LifeEventViewSet, basename="event")
router.register("photo-tags", PhotoTagViewSet, basename="photo-tag")
router.register("users", UserDeleteViewSet, basename="user")

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health, name="health"),
    path("api/auth/register/", RegisterView.as_view(), name="register"),
    path("api/auth/me/", MeView.as_view(), name="me"),
    path("api/auth/token/", TokenObtainPairView.as_view(), name="token"),
    path("api/auth/token/refresh/", TokenRefreshView.as_view(), name="token-refresh"),
    path(
        "api/auth/forgot-password/",
        ForgotPasswordView.as_view(),
        name="forgot-password",
    ),
    path(
        "api/auth/reset-password/<uuid:token>/",
        ResetPasswordView.as_view(),
        name="reset-password",
    ),
    path("api/invite/<uuid:token>/preview/", InvitePreviewView.as_view(), name="invite-preview"),
    path("api/invite/<uuid:token>/accept/", AcceptInviteView.as_view(), name="invite-accept"),
    path("api/trees/<int:tree_id>/members/", MembershipListView.as_view(), name="tree-members"),
    path("api/trees/<int:tree_id>/invites/", InviteListCreateView.as_view(), name="tree-invites"),
    path("api/search/people/", search_people, name="search-people"),
    path("api/", include(router.urls)),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
