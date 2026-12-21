# ETP-5977 — Configurable attributes POC PRD

> **Design update (2026-10-30):** this PRD records the original Product pilot investigation below. The implementation
> direction for the current PoC is now generic `AD_TABLE_ID + RECORD_ID`: one typed value table serves any validated
> DAL entity; supported types are T/N/D/L. `RECORD_ID` is polymorphic and deliberately has no business-record FK or
> delete cascade. Writes and grid reads resolve the entity via AD/ModelProvider metadata and enforce client/org scope.
> The workbench discovers targets from backend NEO metadata and reads each grid in one `attrGrid=true` list request.
> Business Partner is the required second target for definition, value CRUD, filter and sort. Old Product-specific
> schema alternatives and measurements below are historical and do not describe the selected implementation.
>
> **Scope update:** custom fields V1 dropped per-category scoping (decision 2026-12-03): a definition applies to every record of its target table. The PoC's categorizer scoping (`ETGO_ATTR_TABLE_CONFIG`,
> `ETGO_ATTR_DEF_CATEGORY`, `ETGO_ATTR_DEF.ISGLOBAL`, NEO entity `categoryScope`) was removed and is no longer
> described below.
>
> **Ownership update (decision 2026-12-04, ETP-6587):** a custom field belongs to the window (NEO spec) where it was
> created, not to the table. `ETGO_ATTR_DEF.ETGO_SF_SPEC_ID` is mandatory; `AD_TABLE_ID` is kept for the value/query
> code but derived from the spec's header entity, never sent. `VALUE` is unique per `(client, spec)`. Only the windows
> of the explicit allowlist (`CustomFieldTargets` in com.etendoerp.go) accept custom fields; `?attrTable=` became
> `?attrSpec=`. Where this PRD says "target table" for definitions, read "window". Current contract:
> `modules/com.etendoerp.go/docs/product-attributes.md`.

- **Date:** 2026-10-27
- **Status:** POC requirements. Nothing is implemented by this document.
- **Review:** independent static review on 2026-10-27; its six findings are applied in this version.
- **Task:** ETP-5977.
- **Environment:** local-env worktree `ETP-5977` (core `feature/ETP-5977`, `com.etendoerp.go`,
  `schema-forge`, `schema_forge_core`), PostgreSQL only.

## 1. Purpose

Prove, with evidence, that one storage model lets each client define extra attributes for Product
and read and write them from Etendo Go,
without Etendo core, DBSM or Hibernate changes and with a clean `export.database`.

"Platform changes" means changes to Etendo core, DBSM or Hibernate. Changes inside
`com.etendoerp.go` (tables, handlers, NEO customizations or a NEO list-path extension) are allowed
and are what the POC is expected to produce.

The baseline is generic attribute metadata per window (NEO spec, decision 2026-12-04; the target table is derived
from the window's header tab). Custom fields V1 dropped per-category scoping (decision 2026-12-03): a definition applies
to every record of its window. Values live in one generic typed table, `ETGO_ATTR_RECORD_VALUE`, keyed by `RECORD_ID`
with no foreign key to the business record (see `modules/com.etendoerp.go/docs/product-attributes.md`).

The POC validates the recommended model (section 4). It also proves that two capabilities left out
of v1 are reachable later without re-modelling: filtering and sorting lists by attribute, shown
through NEO and not only in HQL, and reference-type attributes, added with an additive migration.

## 2. Decisions taken before the POC

| Topic | Decision |
| --- | --- |
| Databases | PostgreSQL only. Oracle is not a requirement. |
| Reference-type attributes (FK to another entity) | Not in v1. The POC must show they are possible. |
| Filter and sort by attribute in Go lists | Not in v1. The POC must show they are possible. |
| Attribute metadata | Generic per `AD_Table`; attributes have no category field of their own. |
| Attribute scope | None: a definition applies to every record of its target table. |
| Value storage | Per-entity typed value table with a real FK; Product uses its own table (section 4). |
| Rejected as source of truth | JSON column (DBSM has no JSON/JSONB type, so it cannot be declared in the module model); stored computed column (the EPL-1807 engine is on `epic/ETP-3504`, not in this core checkout, and it needs columns fixed at design time, not attributes defined per client at runtime). |
| Rejected as default | Generic EAV with polymorphic `record_id` (no FK, orphans on delete, like `C_FILE`). |

## 3. Findings this PRD builds on

Facts from reading the code on 2026-10-27; the POC confirms them at runtime.

- **DBSM** (`dbsm-1.2.x`): no JSON/JSONB column type. Partial indexes (`whereClause`), function-based
  indexes, `operatorClass`, trigram (`containsSearch`), `unique` and `check` are supported.
- **DAL**: a child column with `IsParent=Y` makes DAL map the parent's collection as
  `cascade="all,delete-orphan"` (`src/org/openbravo/dal/core/DalMappingGenerator.java:396-398`).
  Product characteristics already rely on it.
- **Client isolation**: `OBQuery` always adds readable-client and readable-org filters
  (`src/org/openbravo/dal/service/OBQuery.java:420-445`), also under NEO's admin mode.
- **NEO writes**: body filtered against `ETGO_SF_FIELD` (AD columns of the tab's table); nested
  writes refused; child tabs are separate specs addressed with `parentId`; `/sws/neo/batch` is atomic
  and supports `$ref`/`parentRef`.
- **NEO lists**: HQL via `AdvancedQueryBuilder`. No filter path through one-to-many collections;
  sort only by property or `fn(property)`.
  - Server-side restrictions come from a customization's `readPredicates`: HQL over alias `e`,
    spliced verbatim with no bind parameters, so it may only be built from server-validated values
    (`com.etendoerp.go/.../schemaforge/NeoHandler.java:117`). There is no hook for extra joins or
    sort expressions.
  - Core's criteria operator `exists` with `existsQuery` splices client-supplied HQL into the where
    clause (`AdvancedQueryBuilder.java:472-484`), and NEO does not strip it. It is an unsafe,
    unapproved query path. The POC must not use it, and it is reported separately.
  - Core runs an exact `count` only when the request sends `_noCount=false`. Otherwise the total is
    inferred from the page (rows + start, plus 1 if a page is full), which is not a count.
- **Existing precedent**: core `M_Product_Ch` is already exposed in NEO as `productCharacteristic`.
- **Hibernate** 5.6.15, PostgreSQL JDBC 42.7.8.

## 4. Model under test

All objects live in `com.etendoerp.go` (prefix `ETGO_`) and are declared in the module model.

**`ETGO_ATTR_DEF`** — one attribute definition per client.

| Column | Type | Notes |
| --- | --- | --- |
| `ETGO_ATTR_DEF_ID` | VARCHAR(32) | PK |
| `AD_CLIENT_ID`, `AD_ORG_ID`, standard audit columns | | Standard |
| `AD_TABLE_ID` | VARCHAR(32) | Target entity (`M_Product` in the pilot). FK to `AD_TABLE`. |
| `VALUE` | VARCHAR(60) | Stable code. Unique per (client, table, value). |
| `NAME` | NVARCHAR(60) | Label |
| `DATA_TYPE` | VARCHAR(60) | List: `T` text, `N` number. Reserved for later: `D` date, `L` list, `R` reference. |
| `ISMANDATORY` | CHAR(1) | |
| `SEQNO` | NUMERIC | Display order |

Definitions are table-scoped by `AD_TABLE_ID`. `DATA_TYPE` describes the attribute's value type.
Custom fields V1 dropped per-category scoping (decision 2026-12-03): a definition applies to every record of its target table.

**`ETGO_PRODUCT_ATTR_VAL`** — values, one row per (product, attribute).

| Column | Type | Notes |
| --- | --- | --- |
| `ETGO_PRODUCT_ATTR_VAL_ID` | VARCHAR(32) | PK |
| `AD_CLIENT_ID`, `AD_ORG_ID`, audit | | Standard |
| `M_PRODUCT_ID` | VARCHAR(32) | FK `onDelete=cascade`, `IsParent=Y` |
| `ETGO_ATTR_DEF_ID` | VARCHAR(32) | FK |
| `VALUE_TEXT` | NVARCHAR(2000) | Set when type `T` |
| `VALUE_NUMBER` | DECIMAL | Set when type `N` |
| Unique | | (`M_PRODUCT_ID`, `ETGO_ATTR_DEF_ID`) |
| Index | | (`ETGO_ATTR_DEF_ID`, `VALUE_NUMBER`) with `whereClause VALUE_NUMBER IS NOT NULL` |
| Index | | (`ETGO_ATTR_DEF_ID`, `VALUE_TEXT`) with `whereClause VALUE_TEXT IS NOT NULL` |

**Event handler** on `ETGO_PRODUCT_ATTR_VAL` (save and update): reject a definition whose
`AD_TABLE_ID` is not `M_Product`; reject a value whose column does not match the definition type,
or with both value columns set; and reject a definition or product that the current client is not
allowed to access.

**Lifecycle rules in the POC**

| Event | Rule under test |
| --- | --- |
| `ISMANDATORY` | Informational in the POC: returned by the definitions query for the UI, not enforced by the server. A value-row handler cannot see a missing row, and enforcing it on product save conflicts with the batch persisting the product before its values. Server enforcement is a v1 design item. |
| Definition type change | Blocked when the definition already has values. |
| Definition deactivated | Values kept and read-only; not returned by the definitions query. |
| Definition deleted | Blocked by the FK while values exist. |

**NEO exposure**: a child spec `productAttributeValue` under the Product window (same pattern as
`productCharacteristic`), plus an `attributeDefinition` spec for configuration.

## 5. What we expect to validate

Each hypothesis passes only with the listed evidence.

### Must pass (v1 viability)

| ID | Hypothesis | Evidence required |
| --- | --- | --- |
| H1 | The four target tables, FKs, unique constraints and partial indexes are declared in the module and survive the round trip. | `update.database` applies; `export.database` produces no diff against the committed model; a second `update.database` is a no-op. |
| H2 | DAL generates the entities, and the Product → values collection deletes in cascade. | Deleting a product through DAL removes its values; a direct SQL delete is cascaded by the FK; no orphan rows (SQL count). |
| H3 | Values and definitions are tenant-safe on every NEO path the POC uses. List reads rely on `OBQuery`'s readable-client filter; reads by id, updates, deletes and references rely on NEO's guards (`NeoActionRecordGuard`, `NeoReferenceOwnership`) or the handler. Any path where neither applies gets an explicit ownership check. | Logged in as client A, each of these returns no client B data or is refused: list values; list values with a client B product as `parentId`; get, update and delete a client B value by id; create a value for a client A product with a client B definition; create a value with a client B product; list, get, update and delete client B definitions. |
| H4 | Go can read and write attributes through NEO. | `GET` values of one product with `parentId`; `POST`/`PUT`/`DELETE` single value; one `/sws/neo/batch` call creates a product plus its values atomically, and a wrong value rolls the whole batch back. |
| H5 | Type and lifecycle rules hold. | Each rule in the handler and lifecycle tables of section 4 has a passing positive and negative case. |
| H6 | The frontend can learn at runtime which attributes apply. | A query or endpoint returns the active definitions of the target table (code, label, type, mandatory flag, order) in under 50 ms; a spike renders them with `EntityForm` by passing `fields` built at runtime (screenshot). |

### Must show possible (not v1)

| ID | Hypothesis | Evidence required |
| --- | --- | --- |
| H7 | Filter by attribute works with HQL and pagination. | An `OBQuery` with `exists (select 1 from ETGO_ProductAttrVal v where v.product = e and v.attributeDefinition.id = :d and v.valueNumber between :a and :b)` returns the expected rows for each page. An exact `OBQuery.count()` on the same where clause matches a SQL `count(*)` of the expected set. The plan uses the partial index. |
| H8 | Sort by attribute works with HQL and pagination. | `left join e.<valuesCollection> v with v.attributeDefinition.id = :d order by v.valueNumber, e.id` is accepted by Hibernate 5.6. Walking every page returns each product exactly once, without gaps or duplicates. Products without the value are placed consistently (first or last, documented). |
| H9 | NEO serves H7 and H8 to clients without accepting client HQL. | A working prototype inside `com.etendoerp.go`, no core changes: a list request on the product spec with an attribute filter and an attribute sort returns the same rows, order and exact count (`_noCount=false`) as H7 and H8. The filter may use `readPredicates` built only from validated values (definition id checked as an existing client-owned id, bounds parsed as numbers). Sort needs a list-path extension point, which the prototype adds. Requests using `existsQuery` are not part of the solution. |
| H10 | Reference attributes can be added later with an additive migration, without rewriting existing values. | Add `VALUE_BPARTNER_ID` (FK to `C_BPARTNER`) and a `check` that at most one value column is set. `update.database` applies on populated tables with no data rewrite. Deleting a referenced partner is blocked by the FK. `export.database` is clean. Each further target entity that needs a real FK requires its own typed column (or table) and schema export; the POC records that cost. |

### Performance targets (initial, to calibrate)

Measured on the local environment with the dataset in section 6.

- **SQL timing:** `EXPLAIN (ANALYZE, BUFFERS)` of the exact SQL Hibernate emits (captured from the
  log), after one warm-up run.
- **API timing:** end-to-end NEO request time for the same query (H4, H6, H9), measured separately.
- **Sample:** 50 runs per query. p50 and p95 by nearest rank. Fewer runs make the result
  exploratory and must be labelled so.

| Query | Target p95 |
| --- | --- |
| Values of one product (H4) | < 20 ms |
| Definitions of the Product table (H6) | < 50 ms |
| Filter by numeric range, page of 50 (H7) | < 300 ms |
| Filter by text prefix, page of 50 (H7) | < 300 ms |
| Sort by numeric attribute, page of 50, deep page (offset 10,000) (H8) | < 500 ms |
| `count` of a filtered list (H7) | < 1 s |

Missing a target does not fail the model by itself; it must be explained by the plan and come with a
mitigation (index, keyset pagination, count estimate).

### Control measurement

To keep the comparison matrix evidence-based, the same filter and sort queries run in plain SQL
against a control table: one row per product with the values as a `jsonb` document keyed by
attribute code. It is a measurement only: no DAL, no NEO, no module objects.

Equivalent query and index per case, fixed before measuring:

| Case | Model under test | JSON control |
| --- | --- | --- |
| Numeric range | `EXISTS` on value table; partial index (`def_id`, `value_number`) | `(attrs->>'code')::numeric between :a and :b`; expression index on `((attrs->>'code')::numeric)` |
| Text prefix | `EXISTS`; partial index (`def_id`, `value_text`) with `text_pattern_ops` | `attrs->>'code' like :p`; expression index on `(attrs->>'code') text_pattern_ops` |
| Sort | `left join … with` on value table | `order by (attrs->>'code')::numeric`; same expression index |
| Equality, any attribute | `EXISTS` | `attrs @> :doc`; GIN `jsonb_path_ops` |

The JSON control needs one expression index per attribute code, created when a client defines an
attribute. That runtime DDL cannot be declared in the module model, and the report must state it.

## 6. Dataset

| Item | Volume |
| --- | --- |
| Clients | 3: A and B with full data, C empty (isolation checks) |
| Attribute definitions | 8 per client on `M_Product`: 4 text, 4 number |
| Products | 200,000 per client |
| Values | about 3.2 million rows (every product has all 8 values) |
| Sparse variant | 30% fill rate on 4 attributes, to check null handling in sort |

Data is generated by SQL scripts kept with the POC, so anyone can rebuild it. Record the PostgreSQL
version, machine, and table and index sizes.

## 7. Out of scope

- Go UI beyond the H6 spike; Schema Forge generator changes.
- Date, list and reference types in v1 (only H10 for reference).
- Entities other than Product.
- Fixing the `existsQuery` criteria operator in `AdvancedQueryBuilder`, which may allow client-supplied
  HQL. It is reported separately.

## 8. Deliverables

1. Module objects and handler for section 4 on a POC branch, with the generated data scripts.
2. Evidence log: per hypothesis, the commands, outputs, plans and timings.
3. Updated comparison matrix of the four alternatives, with measured numbers.
4. Architecture recommendation: `record_id` decision, integrity, queries, portability.
5. Risk list and the work needed to support more entities (one typed value table per entity from a
   template, specs, handler reuse).

## 9. Exit criteria

The POC is done when H1–H10 pass with the evidence listed for each. H9 is required: HQL
feasibility alone does not show that Go can offer filter and sort. It also ends if
the evidence shows that no model meets the requirements without platform changes; the report then
names the missing capability (for example DBSM JSON support or a NEO query extension).

## 10. Risks and open questions

| Risk or question | Mitigation or owner |
| --- | --- |
| Hibernate 5.6 may reject `with` on the generated collection join, or produce duplicates. | Fall back to a correlated subquery in the select list and sort by its alias, or a handler-built query. |
| Exact `count` over filtered `EXISTS` is slow at volume. | Measure it (H7, H9). If it misses the target, whether lists may show an inferred total instead of an exact count is a product decision; the inferred total is not a count. |
| Lifecycle rules in section 4 may not match product expectations. | Validate them with product before v1; the POC only proves they can be enforced. |
| Server-side enforcement of `ISMANDATORY`. | Out of the POC. v1 needs a design, for example a check at the end of the batch or on product completion. |
| A new entity needs a new value table. | Accepted cost for real FKs; measure the effort of a second entity in the risk list. |
| Who configures attributes (role, window). | Product decision, outside the POC. |
