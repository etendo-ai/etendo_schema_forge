"""The headless fresh demo of an Etendo GO target (ETP-6861).

@covers runner/fresh_env.py
"""

from __future__ import annotations

import json
import unittest
import urllib.parse
from unittest import mock

import httpx

from runner import fresh_env
from runner.mcp_client import AuthError

TARGET = {"name": "ci-prod", "url": "https://app.example.test/mcp", "redirect_port": 8768}
BASE = "https://app.example.test"
ACCOUNT = "0123456789ABCDEF0123456789ABCDEF"
AS_META = {
    "authorization_endpoint": f"{BASE}/etendo/oauth2/authorize",
    "token_endpoint": f"{BASE}/etendo/oauth2/token",
    "scopes_supported": ["etendo:read", "etendo:write"],
}


class FakeApp:
    """The signup API, the session endpoints and the authorize endpoint, as the server answers them."""

    def __init__(self, statuses=("provisioning", "ready"), replace_status=202, authorize_status=200,
                 inbox_status=200):
        self.statuses = list(statuses)
        self.replace_status = replace_status
        self.authorize_status = authorize_status
        self.inbox_status = inbox_status
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if path == "/sws/neo/invoice-inbox/upload":
            if self.inbox_status != 200:
                return httpx.Response(self.inbox_status, json={"error": "feature_disabled"})
            return httpx.Response(200, json={"accepted": 1, "rejected": 0, "results": []})
        body = json.loads(request.content or b"{}")
        if path.endswith("/demo/replace"):
            return httpx.Response(self.replace_status, json={"status": "provisioning"}
                                  if self.replace_status == 202 else
                                  {"error": {"code": "CHANNEL_NOT_ALLOWED"}})
        if path == f"/sws/go/signup/v1/accounts/{ACCOUNT}":
            status = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
            return httpx.Response(200, json={"status": status, "error": "boom" if status == "failed" else None})
        if path.endswith("/login-link"):
            return httpx.Response(200, json={"link": f"{BASE}/onboarding?loginToken=tok-1"})
        if path == "/sws/go/session/link":
            assert body == {"token": "tok-1"}
            return httpx.Response(200, json={"csrfToken": "csrf-1", "environment": {"userId": "U1"}},
                                  headers={"Set-Cookie": "go_session=s1; Path=/"})
        if path == "/sws/go/session/environment":
            return httpx.Response(200, json={"csrfToken": "csrf-2"},
                                  headers={"Set-Cookie": "go_session=s2; Path=/"})
        if path == "/etendo/oauth2/authorize":
            if self.authorize_status != 200:
                return httpx.Response(self.authorize_status, json={"error": "access_denied"})
            redirect = f"{body['redirect_uri']}?code=code-1&state={urllib.parse.quote(body['state'])}"
            return httpx.Response(200, json={"redirect_url": redirect})
        return httpx.Response(404)

    def find(self, suffix: str) -> httpx.Request:
        return next(r for r in self.requests if r.url.path.endswith(suffix))


class FreshDemoTest(unittest.TestCase):

    def setUp(self):
        patches = {
            "discover": mock.patch.object(fresh_env.mcp_client, "discover", return_value=({}, AS_META)),
            "cache": mock.patch.object(fresh_env.mcp_client, "_load_cache", return_value={}),
            "register": mock.patch.object(fresh_env.mcp_client, "_register_client", return_value={
                "client_id": "dcr-1", "redirect_uris": ["http://127.0.0.1:8768/callback"]}),
            "token": mock.patch.object(fresh_env.mcp_client, "_post_form",
                                       return_value={"access_token": "at", "refresh_token": "rt"}),
            "store": mock.patch.object(fresh_env.mcp_client, "_store_tokens", return_value="at"),
        }
        self.mocks = {name: p.start() for name, p in patches.items()}
        for p in patches.values():
            self.addCleanup(p.stop)

    def run_flow(self, app: FakeApp) -> str:
        with httpx.Client(transport=httpx.MockTransport(app)) as http:
            return fresh_env.fresh_demo(TARGET, ACCOUNT, "key-ci", company_name="CI 21-12",
                                        sample_data=True, http=http, poll=0,
                                        sleep=lambda _s: None)

    def test_replaces_the_demo_waits_for_it_and_stores_mcp_tokens_without_a_browser(self):
        app = FakeApp()

        ready_at = self.run_flow(app)

        self.assertRegex(ready_at, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        replace = app.find("/demo/replace")
        self.assertEqual("key-ci", replace.headers["X-Api-Key"])
        self.assertEqual({"companyName": "CI 21-12", "includeSampleData": True},
                         json.loads(replace.content))
        # The rotated session of the environment is the one that authorizes.
        authorize = app.find("/oauth2/authorize")
        self.assertEqual("csrf-2", authorize.headers["X-Go-CSRF"])
        self.assertEqual(BASE, authorize.headers["Origin"])
        self.assertIn("go_session=s2", authorize.headers["Cookie"])
        exchange = self.mocks["token"].call_args.args[1]
        self.assertEqual(("code-1", "authorization_code"), (exchange["code"], exchange["grant_type"]))
        self.assertEqual("ci-prod", self.mocks["store"].call_args.args[0])

    def test_the_inbox_document_is_uploaded_from_the_entered_session(self):
        app = FakeApp()
        self.run_flow(app)
        upload = app.find("/invoice-inbox/upload")
        self.assertEqual("csrf-2", upload.headers["X-Go-CSRF"])
        self.assertIn("go_session=s2", upload.headers["Cookie"])
        self.assertIn(b'name="files"; filename="supplier-invoice-photo.jpeg"', upload.content)

    def test_an_inbox_without_its_flag_fails_the_fresh_demo(self):
        with self.assertRaisesRegex(fresh_env.FreshEnvError, "invoice inbox document failed: 403"):
            self.run_flow(FakeApp(inbox_status=403))

    def test_the_session_calls_carry_the_apps_origin(self):
        app = FakeApp()
        self.run_flow(app)
        self.assertEqual(BASE, app.find("/session/link").headers["Origin"])
        self.assertEqual("csrf-1", app.find("/session/environment").headers["X-Go-CSRF"])

    def test_a_refused_replacement_stops_before_anything_else(self):
        app = FakeApp(replace_status=403)
        with self.assertRaisesRegex(fresh_env.FreshEnvError, "403"):
            self.run_flow(app)
        self.assertEqual(1, len(app.requests))
        self.mocks["store"].assert_not_called()

    def test_a_failed_new_demo_is_reported_with_its_reason(self):
        app = FakeApp(statuses=("provisioning", "failed"))
        with self.assertRaisesRegex(fresh_env.FreshEnvError, "boom"):
            self.run_flow(app)
        self.mocks["store"].assert_not_called()

    def test_a_demo_that_never_gets_ready_times_out(self):
        app = FakeApp(statuses=("provisioning",))
        with httpx.Client(transport=httpx.MockTransport(app)) as http, \
                mock.patch.object(fresh_env.time, "monotonic", side_effect=[0, 0, 1000]):
            with self.assertRaisesRegex(fresh_env.FreshEnvError, "not ready"):
                fresh_env.fresh_demo(TARGET, ACCOUNT, "key-ci", http=http, timeout=10, poll=0,
                                     sleep=lambda _s: None)

    def test_a_refused_authorization_stores_no_token(self):
        app = FakeApp(authorize_status=403)
        with self.assertRaisesRegex(fresh_env.FreshEnvError, "Authorizing the MCP failed: 403"):
            self.run_flow(app)
        self.mocks["token"].assert_not_called()
        self.mocks["store"].assert_not_called()

    def test_a_failed_code_exchange_is_a_fresh_env_error(self):
        self.mocks["token"].side_effect = AuthError("POST token failed: 400 invalid_grant")
        with self.assertRaisesRegex(fresh_env.FreshEnvError, "invalid_grant"):
            self.run_flow(FakeApp())

    def test_a_cached_client_for_the_same_redirect_is_reused(self):
        self.mocks["cache"].return_value = {"client": {
            "client_id": "cached", "redirect_uris": ["http://127.0.0.1:8768/callback"]}}
        app = FakeApp()
        self.run_flow(app)
        self.mocks["register"].assert_not_called()
        self.assertEqual("cached", json.loads(app.find("/oauth2/authorize").content)["client_id"])


class MainTest(unittest.TestCase):

    def test_without_a_signup_key_it_refuses(self):
        with mock.patch.dict(fresh_env.os.environ, {fresh_env.SIGNUP_KEY_ENV: ""}):
            self.assertEqual(2, fresh_env.main(["--target", "ci-prod", "--account-id", ACCOUNT]))


if __name__ == "__main__":
    unittest.main()
