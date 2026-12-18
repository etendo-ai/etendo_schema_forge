"""A fresh Etendo GO demo for a target, with no human (ETP-6861, stage 3).

The KR2.1 comparison is official only on freshly initialized environments. On Holded that stays a
manual reset; on Etendo GO the signup API can do it:

1. ``POST /sws/go/signup/v1/accounts/{id}/demo/replace`` (key of a channel allowed to replace
   demos) and poll ``GET /accounts/{id}`` until ``ready``;
2. ``POST /accounts/{id}/login-link`` for a one-time link to the new demo;
3. spend it with ``POST /sws/go/session/link`` (a cookie session) and enter the demo with
   ``POST /sws/go/session/environment``;
4. authorize the MCP from that session: ``POST /oauth2/authorize`` takes JSON and answers JSON with
   the redirect URL, so the authorization code is read off it and exchanged as usual. No browser.

The tokens land in the target's ``.auth`` cache, exactly where ``make mcp-login`` puts them, and the
instant the demo became ready is printed for the seed manifest. From the same session it uploads the
supplier document ``okr`` reads from the invoice inbox (the MCP cannot); the rest of the suite's
preparation is ``runner.prepare``. The account must be one the signup API created, internal and
verified, with the ``invoice-inbox`` flag; see ``docs/signup-api.md`` in com.etendoerp.go.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import os
import secrets
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import httpx

from . import config as cfg
from . import mcp_client
from .mcp_client import AuthError

#: Environment variable holding the signup API key of a channel allowed to replace demos.
SIGNUP_KEY_ENV = "ETGO_SIGNUP_API_KEY"
SIGNUP_PATH = "/sws/go/signup/v1"

DEFAULT_READY_TIMEOUT = 600
DEFAULT_POLL_SECONDS = 5

#: The supplier document `q-invoice-inbox` needs in the inbox; the MCP cannot upload one.
INBOX_DOCUMENT = Path(__file__).resolve().parent.parent / "fixtures" / "files" / "supplier-invoice-photo.jpeg"


class FreshEnvError(RuntimeError):
    """The demo could not be replaced or authorized; nothing about the comparison is decided."""


def app_base(target: dict[str, Any]) -> str:
    """``https://app.etendo.ai`` for ``https://app.etendo.ai/mcp``: the MCP is served by the app."""
    parts = urllib.parse.urlsplit(target["url"])
    return f"{parts.scheme}://{parts.netloc}"


def _fail(response: httpx.Response, what: str) -> FreshEnvError:
    detail = response.text[:400]
    return FreshEnvError(f"{what} failed: {response.status_code} {detail}")


def replace_demo(http: httpx.Client, base: str, key: str, account_id: str,
                 company_name: str | None = None, *, sample_data: bool | None = None,
                 timeout: int = DEFAULT_READY_TIMEOUT, poll: float = DEFAULT_POLL_SECONDS,
                 sleep: Callable[[float], None] = time.sleep) -> None:
    """Replace the account's demo and wait until the new one is its environment.

    ``company_name`` / ``sample_data`` left as ``None`` keep the account's current values.
    """
    headers = {"X-Api-Key": key, "Accept": "application/json"}
    body: dict[str, Any] = {}
    if company_name:
        body["companyName"] = company_name
    if sample_data is not None:
        body["includeSampleData"] = sample_data
    accounts = f"{base}{SIGNUP_PATH}/accounts/{account_id}"
    response = http.post(f"{accounts}/demo/replace", headers=headers, json=body)
    if response.status_code != 202:
        raise _fail(response, "Replacing the demo")
    deadline = time.monotonic() + timeout
    while True:
        response = http.get(accounts, headers=headers)
        if response.status_code != 200:
            raise _fail(response, "Reading the account")
        state = response.json()
        if state.get("status") == "ready":
            return
        if state.get("status") == "failed":
            raise FreshEnvError(f"The new demo failed to be created: {state.get('error')}")
        if time.monotonic() >= deadline:
            raise FreshEnvError(f"The new demo was not ready after {timeout}s")
        sleep(poll)


def login_token(http: httpx.Client, base: str, key: str, account_id: str) -> str:
    """A fresh one-time login link for the account, reduced to its token."""
    response = http.post(f"{base}{SIGNUP_PATH}/accounts/{account_id}/login-link",
                         headers={"X-Api-Key": key, "Accept": "application/json"}, json={})
    if response.status_code != 200:
        raise _fail(response, "Issuing a login link")
    link = response.json().get("link") or ""
    token = urllib.parse.parse_qs(urllib.parse.urlsplit(link).query).get("loginToken", [""])[0]
    if not token:
        raise FreshEnvError("The login link carries no loginToken")
    return token


def open_session(http: httpx.Client, base: str, token: str) -> str:
    """Spend the link and enter the account's environment; returns the session's CSRF token.

    The session is the cookie ``http`` now carries. ``Origin`` is the app's own: the session
    endpoints refuse unsafe requests from any other origin (they guard browsers, and say so).
    """
    origin = {"Origin": base, "Accept": "application/json"}
    response = http.post(f"{base}/sws/go/session/link", headers=origin, json={"token": token})
    if response.status_code != 200:
        raise _fail(response, "Signing in with the login link")
    signed_in = response.json()
    csrf = signed_in.get("csrfToken")
    user_id = (signed_in.get("environment") or {}).get("userId")
    if not csrf or not user_id:
        raise FreshEnvError("The login link opened no session on an environment")
    response = http.post(f"{base}/sws/go/session/environment",
                         headers={**origin, "X-Go-CSRF": csrf}, json={"userId": user_id})
    if response.status_code != 200:
        raise _fail(response, "Entering the demo")
    return response.json().get("csrfToken") or csrf


def upload_inbox_document(http: httpx.Client, base: str, csrf: str,
                          document: Path = INBOX_DOCUMENT) -> None:
    """Put one supplier document in the demo's invoice inbox, as the app's upload does.

    Needs the account's ``invoice-inbox`` flag (``403 feature_disabled`` otherwise). The file is
    read in the background afterwards; ``q-invoice-inbox`` accepts it pending, ready or in error.
    """
    with document.open("rb") as fh:
        response = http.post(
            f"{base}/sws/neo/invoice-inbox/upload",
            headers={"Origin": base, "X-Go-CSRF": csrf, "Accept": "application/json"},
            files=[("files", (document.name, fh, "image/jpeg"))])
    if response.status_code != 200 or not response.json().get("accepted"):
        raise _fail(response, "Uploading the invoice inbox document")


def authorize(http: httpx.Client, target: dict[str, Any], base: str, csrf: str) -> str:
    """Authorize the target's MCP from the open session and cache its tokens; returns the access token."""
    name = target["name"]
    port = int(target.get("redirect_port", mcp_client.DEFAULT_REDIRECT_PORT))
    redirect_uri = f"http://127.0.0.1:{port}/callback"
    _resource_meta, as_meta = mcp_client.discover(target["url"])
    scopes = target.get("scopes") or " ".join(
        as_meta.get("scopes_supported", ["etendo:read", "etendo:write"]))
    cache = mcp_client._load_cache(name)
    client = cache.get("client") or {}
    if not client.get("client_id") or redirect_uri not in client.get("redirect_uris", []):
        client = mcp_client._register_client(as_meta, redirect_uri, scopes)

    verifier = base64.urlsafe_b64encode(secrets.token_bytes(64)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(24)
    response = http.post(
        as_meta["authorization_endpoint"],
        headers={"Origin": base, "X-Go-CSRF": csrf, "Accept": "application/json"},
        json={"response_type": "code", "client_id": client["client_id"],
              "redirect_uri": redirect_uri, "code_challenge": challenge,
              "code_challenge_method": "S256", "state": state, "scope": scopes})
    if response.status_code != 200:
        raise _fail(response, "Authorizing the MCP")
    query = urllib.parse.parse_qs(
        urllib.parse.urlsplit(response.json().get("redirect_url") or "").query)
    if query.get("state", [""])[0] != state or not query.get("code"):
        raise FreshEnvError("The authorization answered no code for this request")
    try:
        tokens = mcp_client._post_form(as_meta["token_endpoint"], {
            "grant_type": "authorization_code", "code": query["code"][0],
            "redirect_uri": redirect_uri, "client_id": client["client_id"],
            "code_verifier": verifier, "resource": ""})
    except AuthError as exc:
        raise FreshEnvError(f"Exchanging the authorization code failed: {exc}") from exc
    return mcp_client._store_tokens(name, client, as_meta, tokens)


def fresh_demo(target: dict[str, Any], account_id: str, key: str, *,
               company_name: str | None = None, sample_data: bool | None = None,
               http: httpx.Client | None = None,
               timeout: int = DEFAULT_READY_TIMEOUT, poll: float = DEFAULT_POLL_SECONDS,
               sleep: Callable[[float], None] = time.sleep) -> str:
    """The whole flow; returns the ISO instant the new demo became ready (for ``--initialized-at``)."""
    base = app_base(target)
    owned = http is None
    http = http or httpx.Client(timeout=60, follow_redirects=False)
    try:
        replace_demo(http, base, key, account_id, company_name, sample_data=sample_data,
                     timeout=timeout, poll=poll, sleep=sleep)
        ready_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        csrf = open_session(http, base, login_token(http, base, key, account_id))
        authorize(http, target, base, csrf)
        upload_inbox_document(http, base, csrf)
        return ready_at
    finally:
        if owned:
            http.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mcp-fresh-env", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", required=True, help="An etendo-go target from config.toml")
    parser.add_argument("--account-id", required=True, help="The signup API account of the target")
    parser.add_argument("--company-name", help="Name of the new demo (default: the current one)")
    parser.add_argument("--sample-data", action=argparse.BooleanOptionalAction, default=None,
                        help="Whether the new demo carries sample data (default: as the current one)")
    parser.add_argument("--config", help="Path to config.toml (default: mcp-tests/config.toml)")
    parser.add_argument("--timeout", type=int, default=DEFAULT_READY_TIMEOUT,
                        help="Seconds to wait for the new demo")
    args = parser.parse_args(argv)

    key = os.environ.get(SIGNUP_KEY_ENV, "").strip()
    if not key:
        print(f"{SIGNUP_KEY_ENV} is empty: no signup API key to replace the demo with.",
              file=sys.stderr)
        return 2
    try:
        target = cfg.target_settings(cfg.load_config(args.config), args.target)
        if cfg.target_platform(target) != "etendo-go":
            print(f"{args.target!r} is not an etendo-go target.", file=sys.stderr)
            return 2
        ready_at = fresh_demo(target, args.account_id, key, company_name=args.company_name,
                              sample_data=args.sample_data, timeout=args.timeout)
    except (ValueError, KeyError) as exc:
        print(exc.args[0] if exc.args else exc, file=sys.stderr)
        return 2
    except (FreshEnvError, AuthError, httpx.HTTPError) as exc:
        print(f"Fresh demo failed for {args.target!r}: {exc}", file=sys.stderr)
        return 1
    print(ready_at)
    return 0


if __name__ == "__main__":
    sys.exit(main())
