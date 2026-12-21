"""The okr preparation of a fresh Etendo GO demo (ETP-6861).

@covers runner/prepare.py
"""

from __future__ import annotations

import asyncio
import unittest

from runner import prepare


class FakeTenant:
    """Answers the MCP calls the preparation makes, keeping what it creates."""

    def __init__(self, products=(), accounts=(), price=None, has_price_row=True):
        self.products = list(products)
        self.accounts = list(accounts)
        self.price = price
        self.has_price_row = has_price_row
        self.calls: list[tuple[str, dict]] = []

    async def __call__(self, tool, args):
        self.calls.append((tool, args))
        entity = args.get("entity")
        if tool == "etendo_list":
            return {"data": {
                "product": self.products,
                "elementValue": self.accounts,
                "priceList": [{"id": "PL"}],
                "priceListVersion": [{"id": "PLV"}],
                "productPrice": ([{"id": "PP", "updated": "u1", "listPrice": self.price,
                                   "standardPrice": self.price}] if self.has_price_row else []),
            }[entity]}
        if tool == "etendo_create":
            new = {"id": f"NEW-{entity}"}
            if entity == "product":
                self.products.append(new)
            if entity == "elementValue":
                self.accounts.append(new)
            return {"data": new}
        if tool == "etendo_update":
            self.price = args["fields"]["listPrice"]
            return {"data": {"id": args["id"]}}
        raise AssertionError(tool)

    def writes(self):
        return [(tool, args["entity"]) for tool, args in self.calls if tool != "etendo_list"]


def run(tenant):
    asyncio.run(prepare.prepare_okr(tenant, out=lambda _line: None))


class PrepareOkrTest(unittest.TestCase):

    def test_a_fresh_demo_gets_the_service_its_price_and_the_subaccount(self):
        tenant = FakeTenant(price=0)

        run(tenant)

        created = {args["entity"]: args["fields"] for tool, args in tenant.calls if tool == "etendo_create"}
        self.assertEqual({"name": "Hora de instalación", "searchKey": "INSTALACION", "productType": "S"},
                         created["product"])
        self.assertEqual({"searchKey": "55500001", "name": "Traspasos internos", "accountType": "A"},
                         created["elementValue"])
        update = next(args for tool, args in tenant.calls if tool == "etendo_update")
        self.assertEqual(("PP", "u1", 50), (update["id"], update["updated"], update["fields"]["listPrice"]))

    def test_a_prepared_tenant_is_left_as_it_is(self):
        tenant = FakeTenant(products=[{"id": "P1"}], accounts=[{"id": "A1"}], price=50)

        run(tenant)

        self.assertEqual([], tenant.writes())

    def test_a_service_without_a_price_row_gets_one(self):
        tenant = FakeTenant(products=[{"id": "P1"}], accounts=[{"id": "A1"}], has_price_row=False)

        run(tenant)

        self.assertEqual([("etendo_create", "productPrice")], tenant.writes())
        create = next(args for tool, args in tenant.calls if tool == "etendo_create")
        self.assertEqual(("PLV", "P1"), (create["parentId"], create["fields"]["product"]))

    def test_a_create_that_answers_no_id_stops_the_preparation(self):
        tenant = FakeTenant(price=50)

        async def no_id(tool, args):
            return {"data": {}} if tool == "etendo_create" else await tenant(tool, args)

        with self.assertRaisesRegex(RuntimeError, "no id"):
            asyncio.run(prepare.prepare_okr(no_id, out=lambda _line: None))


if __name__ == "__main__":
    unittest.main()
