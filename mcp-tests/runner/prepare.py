"""What the `okr` suite needs on an Etendo GO demo beyond its sample data (ETP-6861).

A freshly created demo (``runner.fresh_env``) brings the sample data — Agua, Fernet, Cerveza, the two
warehouses, "Caja" and "Cuenta de Banco" — but not what the suite header asks to be created once:

- the service "Hora de instalación" (searchKey INSTALACION) at 50 € on the default sales price list
  (``f-order-direct-invoice``);
- the subaccount 55500001 "Traspasos internos", whose G/L item the server creates with it
  (``f-bank-account-transfer``).

Both are created through the target's own MCP, like the seed, and only when missing, so running it
on a prepared tenant changes nothing. The invoice inbox document is not here: the MCP cannot upload
one, so ``runner.fresh_env`` sends it over REST from the session it already holds.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import webbrowser
from typing import Any, Awaitable, Callable

from . import config as cfg
from .mcp_client import AuthError, call_tool, is_headless, mcp_session, preflight

Call = Callable[[str, dict[str, Any]], Awaitable[Any]]

SERVICE = {"name": "Hora de instalación", "searchKey": "INSTALACION", "price": 50}
SUBACCOUNT = {"searchKey": "55500001", "name": "Traspasos internos", "accountType": "A"}


def _rows(result: Any) -> list[dict[str, Any]]:
    return (result or {}).get("data") or [] if isinstance(result, dict) else []


def _created_id(result: Any) -> str:
    data = (result or {}).get("data") if isinstance(result, dict) else None
    record = data[0] if isinstance(data, list) and data else data
    if not isinstance(record, dict) or not record.get("id"):
        raise RuntimeError(f"the create answered no id: {result!r}"[:300])
    return record["id"]


async def ensure_service(call: Call, out: Callable[[str], None] = print) -> str:
    """The installation service and its 50 € sales price; returns the product id."""
    found = _rows(await call("etendo_list", {
        "spec": "product", "entity": "product",
        "filters": {"searchKey": SERVICE["searchKey"]}, "fields": ["id", "name"]}))
    if found:
        product_id = found[0]["id"]
        out(f"  service {SERVICE['searchKey']}: already there")
    else:
        product_id = _created_id(await call("etendo_create", {
            "spec": "product", "entity": "product",
            "fields": {"name": SERVICE["name"], "searchKey": SERVICE["searchKey"], "productType": "S"}}))
        out(f"  service {SERVICE['searchKey']}: created")
    await _ensure_sales_price(call, product_id, SERVICE["price"], out)
    return product_id


async def _ensure_sales_price(call: Call, product_id: str, price: float,
                              out: Callable[[str], None]) -> None:
    """The product's price on the default sales list's version, as the app's product form sets it."""
    lists = _rows(await call("etendo_list", {
        "spec": "price-list", "entity": "priceList",
        "filters": {"salesPriceList": True, "default": True}, "fields": ["id"]}))
    if not lists:
        raise RuntimeError("the tenant has no default sales price list")
    versions = _rows(await call("etendo_list", {
        "spec": "price-list", "entity": "priceListVersion", "parentId": lists[0]["id"],
        "fields": ["id"]}))
    if not versions:
        raise RuntimeError("the default sales price list has no version")
    prices = _rows(await call("etendo_list", {
        "spec": "price-list", "entity": "productPrice", "parentId": versions[0]["id"],
        "filters": {"product": product_id}, "fields": ["id", "updated", "listPrice", "standardPrice"]}))
    if not prices:
        await call("etendo_create", {
            "spec": "price-list", "entity": "productPrice", "parentId": versions[0]["id"],
            "fields": {"product": product_id, "listPrice": price, "standardPrice": price}})
        out(f"  sales price: {price} created")
        return
    row = prices[0]
    if row.get("listPrice") == price and row.get("standardPrice") == price:
        out(f"  sales price: already {price}")
        return
    await call("etendo_update", {
        "spec": "price-list", "entity": "productPrice", "id": row["id"],
        "fields": {"listPrice": price, "standardPrice": price}, "updated": row.get("updated")})
    out(f"  sales price: set to {price}")


async def ensure_subaccount(call: Call, out: Callable[[str], None] = print) -> str:
    """The subaccount for internal transfers; returns its id."""
    found = _rows(await call("etendo_list", {
        "spec": "chart-of-accounts", "entity": "elementValue",
        "filters": {"searchKey": SUBACCOUNT["searchKey"]}, "fields": ["id", "name"]}))
    if found:
        out(f"  subaccount {SUBACCOUNT['searchKey']}: already there")
        return found[0]["id"]
    account_id = _created_id(await call("etendo_create", {
        "spec": "chart-of-accounts", "entity": "elementValue", "fields": dict(SUBACCOUNT)}))
    out(f"  subaccount {SUBACCOUNT['searchKey']}: created")
    return account_id


async def prepare_okr(call: Call, out: Callable[[str], None] = print) -> None:
    await ensure_service(call, out)
    await ensure_subaccount(call, out)


async def _run(target: dict[str, Any]) -> None:
    async with mcp_session(target) as session:
        async def call(tool: str, args: dict[str, Any]) -> Any:
            return await call_tool(session, tool, args)

        await prepare_okr(call)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="mcp-prepare", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", required=True, help="An etendo-go target from config.toml")
    parser.add_argument("--config", help="Path to config.toml (default: mcp-tests/config.toml)")
    parser.add_argument("--no-interactive", action="store_true", help="Never open a browser for OAuth.")
    args = parser.parse_args(argv)
    try:
        target = cfg.target_settings(cfg.load_config(args.config), args.target)
        if cfg.target_platform(target) != "etendo-go":
            print(f"{args.target!r} is not an etendo-go target.", file=sys.stderr)
            return 2
        preflight(target, interactive=not (args.no_interactive or is_headless()),
                  on_authorize_url=webbrowser.open)
        print(f"{args.target}: preparing for okr")
        asyncio.run(_run(target))
    except (ValueError, KeyError, AuthError) as exc:
        print(exc.args[0] if exc.args else exc, file=sys.stderr)
        return 2
    except RuntimeError as exc:
        print(f"Preparation failed for {args.target!r}: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
