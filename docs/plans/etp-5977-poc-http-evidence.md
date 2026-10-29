# ETP-5977 POC: HTTP evidence

Run against the local Tomcat on 2026-10-28 (America/Argentina/Cordoba). Authentication used the local SWS login endpoint; the JWT is intentionally not recorded.

## NEO Product list

Request: `GET /etendo/sws/neo/product/product`

Query parameters:

```text
attrFilterDef=281D55AC46A441DE9BE6DD7760BB7602
attrFilterPrefix=CRUD_
attrSortDef=281D55AC46A441DE9BE6DD7760BB7602
attrSortDir=desc
_startRow=0
_endRow=49
_noCount=false
```

Observed result:

- HTTP status: `200`
- NEO response status: `0`
- `response.totalRows`: `1`
- Returned Product ID: `DA7FC1BB3BA44EC48EC1AB9C74168CED`
- The ID matches the Product referenced by the existing value whose text starts with `CRUD_` for this definition.

The local database had one matching value, so this HTTP call proves the filter, sort request path, and exact count wiring, but does not demonstrate relative ordering among multiple matches.

## Multi-row ordering and count

`ProductAttributeQueryIntegrationTest.neoProductListPageFiltersSortsAndReturnsExactCount` calls `ProductDefaultsHandler.listPage` with a numeric range filter and descending sort. With an isolated fixture of 200 matching Products, it compares the returned first page against SQL ordered by value descending and Product ID ascending, and asserts `totalRows=200`. The test passed as part of `./gradlew test --tests 'com.etendoerp.go.attributes.*'` (attribute suite: 48 tests, 0 failures).

## Scope

This is local backend evidence. It does not measure the PRD's 50-run p50/p95 targets or complete the schema export/update gates.
