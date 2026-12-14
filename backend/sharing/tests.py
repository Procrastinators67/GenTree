from django.test import TestCase


class HealthEndpointTests(TestCase):
    """The hosting platform only treats a 2xx/3xx as healthy.

    Render polls `healthCheckPath` and fails the deploy when it does not
    return 200, so the probe must be public and must not need a token.
    """

    def test_health_returns_200_without_authentication(self):
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_health_does_not_require_a_session_or_token(self):
        # No credentials are sent, so a 200 proves the endpoint is public.
        response = self.client.get("/api/health/")

        self.assertEqual(response.status_code, 200)
        self.assertNotIn("detail", response.json())

    def test_auth_me_still_requires_authentication(self):
        # Guards against weakening /api/auth/me/ to make the health check pass.
        response = self.client.get("/api/auth/me/")

        self.assertEqual(response.status_code, 401)
