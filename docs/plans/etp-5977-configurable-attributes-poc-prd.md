# ETP-5977 — Configurable attributes POC PRD

> **Design update (2026-10-30):** this PRD records the original Product pilot investigation below. The implementation
> direction for the current PoC is now generic `AD_TABLE_ID + RECORD_ID`: one typed value table serves any validated
> DAL entity; supported types are T/N/D/L. `RECORD_ID` is polymorphic and deliberately has no business-record FK or
> delete cascade. Writes and grid reads resolve the entity via AD/ModelProvider metadata and enforce client/org scope.
> The workbench discovers targets from backend NEO metadata and reads each grid in one `attrGrid=true` list request.
> Business Partner is the required second target for definition, value CRUD, filter and sort. Old Product-specific
> schema alternatives and measurements below are historical and do not describe the selected implementation.

- **Date:** 2026-10-27
- **Status:** POC requirements. Nothing is implemented by this document.
- **Review:** independent static review on 2026-10-27; its six findings are applied in this version.
- **Task:** ETP-5977.
- **Environment:** local-env worktree `ETP-5977` (core `feature/ETP-5977`, `com.etendoerp.go`,
  `schema-forge`, `schema_forge_core`), PostgreSQL only.

## 1. Purpose

Prove, with evidence, that one storage model lets each client define extra attributes for Product,
optionally scoped through table-level categorizer metadata, and read and write them from Etendo Go,
without Etendo core, DBSM or Hibernate changes and with a clean `export.database`.

"Platform changes" means changes to Etendo core, DBSM or Hibernate. Changes inside
`com.etendoerp.go` (tables, handlers, NEO customizations or a NEO list-path extension) are allowed
and are what the POC is expected to produce.

The baseline is generic attribute metadata per `AD_Table`; categorizer metadata is optional per
table. Product is the first categorizer case and uses the Product Category reference (`M_Product`'s
`M_Product_Category_ID`, exposed as `productCategory`). An attribute has no intrinsic category. `ISGLOBAL=Y` means global and must have no scope rows;
`ISGLOBAL=N` means scoped, including when there are zero scope rows (no categorizer values currently
apply). Product values remain in a typed, Product-specific table so they retain a real FK to
`M_Product`.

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
| Categorizer metadata | Optional per `AD_Table`; Product / `productCategory` is the first configured case. |
| Attribute scope | Explicit `ISGLOBAL`: global definitions have no scope rows; scoped definitions may have one or more `valueId`s, and zero values means none currently apply. |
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
| `ISGLOBAL` | CHAR(1) | `Y` global, `N` scoped. Global definitions must have no scope rows; scoped definitions may have zero rows. |
| `SEQNO` | NUMERIC | Display order |

Definitions are table-scoped by `AD_TABLE_ID`, not category-scoped. `DATA_TYPE` describes the
attribute's value type; it does not encode its categorizer or scope.

**`ETGO_ATTR_TABLE_CONFIG`** — optional categorizer metadata, at most one registration per target
table in this POC. The configuration is table-level; the Product baseline row is system-owned and
points to `M_Product.M_Product_Category_ID`.

| Column | Type | Notes |
| --- | --- | --- |
| `ETGO_ATTR_TABLE_CONFIG_ID` | VARCHAR(32) | PK |
| `AD_CLIENT_ID`, `AD_ORG_ID`, active and audit columns | | Standard Etendo ownership and audit fields; the baseline configuration is system-owned. |
| `AD_TABLE_ID` | VARCHAR(32) | Unique target table; FK to `AD_TABLE`. |
| `AD_COLUMN_ID` | VARCHAR(32) | FK to the categorizer column on that table. Product uses `M_Product.M_Product_Category_ID` (`productCategory`). |

The metadata is optional. Backend enumeration of active target-table options must respect client
and organization visibility. The generic reader resolves the configured `AD_Column`, verifies that
it belongs to the registered `AD_Table`, and resolves its reference target from AD metadata. The
POC supports one single-valued reference categorizer per table; multi-categorizer, computed and
multi-select categorization are out of scope.

The current scope editor returns at most 500 visible categorizer options and includes
`optionsTruncated` to signal that more exist. Users can assign scopes only from the returned
options; the POC does not support searching for or assigning omitted values. Before using this
selector for a high-cardinality categorizer or generalizing it beyond the POC, add a searchable,
paginated lookup and support selecting values outside the initial page.

**`ETGO_ATTR_DEF_CATEGORY`** (NEO entity `categoryScope`) — which categorizer values an attribute
applies to. Keep this physical table and NEO identity for compatibility; the table's `VALUE_ID`
column makes scope values generic rather than Product-Category-specific.

| Column | Notes |
| --- | --- |
| `ETGO_ATTR_DEF_CATEGORY_ID` | VARCHAR(32) | PK |
| `ETGO_ATTR_DEF_ID` | FK, cascade, `IsParent=Y` |
| `AD_CLIENT_ID`, `AD_ORG_ID`, standard audit columns | Scope row's owner; must agree with the definition and satisfy current-context access. |
| `M_PRODUCT_CATEGORY_ID` | Existing nullable Product-specific column and FK; retained during the compatibility period and removed only after verified migration. |
| `VALUE_ID` | Nullable VARCHAR(32) categorizer record ID. Polymorphic: its target table comes from the associated attribute definition's `AD_TABLE_ID` and registered categorizer column; it has no database FK. IDs are opaque strings up to 32 characters, not necessarily UUIDs. |
| Unique | (`ETGO_ATTR_DEF_ID`, `VALUE_ID`); preserve/check legacy uniqueness while both columns coexist. |

The NEO child entity remains named `categoryScope` during the POC. The name is legacy API identity;
the generic semantics are `VALUE_ID` scoped by the table configuration, not a hard-coded Product
Category relation. New writes populate `VALUE_ID` only. While legacy rows remain, reads use
`VALUE_ID` when present and fall back to `M_PRODUCT_CATEGORY_ID` when it is null; if both are set,
they must match.

Scope semantics are explicit: `ISGLOBAL=Y` means the attribute applies to every record for its
`AD_TABLE` and must have zero scope rows. `ISGLOBAL=N` means it applies only when the record's
configured categorizer value matches a `VALUE_ID` scope row; zero scope rows means it currently
applies to no values. Creating or updating a scope row sets `ISGLOBAL=N`. Deleting the last scope
row leaves it `N`; to make it global, remove all scopes and then explicitly set `ISGLOBAL=Y`.
A table without categorizer metadata supports global attributes only; any non-empty scope is
rejected until a valid categorizer is registered. Supporting a new table with
scopes requires one valid AD reference column, a value entity compatible with client visibility,
and write-time validation described below. The POC implements Product only and does not claim to
validate another table's categorizer.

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
or with both value columns set; resolve the Product categorizer through the registered
`AD_Column`; reject a definition whose scope does not include the Product's categorizer `valueId`
(unless the definition is global); and reject a definition, product or scope value that the
current client is not allowed to access. Before using categorizer metadata, verify the
`AD_Column.AD_Table_ID` matches the definition's `AD_TABLE_ID`, the column is a supported
single-valued reference, and its reference target matches the scope `valueId`. `VALUE_ID` has no
database FK, so these checks are mandatory application-level integrity rules on writes.

**Lifecycle rules in the POC**

| Event | Rule under test |
| --- | --- |
| `ISMANDATORY` | Informational in the POC: returned by the definitions query for the UI, not enforced by the server. A value-row handler cannot see a missing row, and enforcing it on product save conflicts with the batch persisting the product before its values. Server enforcement is a v1 design item. |
| Definition type change | Blocked when the definition already has values. |
| Scope created or updated | Set `ISGLOBAL=N`; validate each value against configured categorizer metadata and tenant visibility. |
| Last scope removed | Keep `ISGLOBAL=N`; the definition applies to no categorizer values until scopes are added or it is explicitly changed to global. |
| Scoped to global | Remove all scope rows, then explicitly set `ISGLOBAL=Y`; reject `ISGLOBAL=Y` while scope rows remain. |
| Categorizer value removed from a definition's scope | Existing values are kept. They are no longer returned by the definitions query, and new writes are refused. |
| Product moved to another category | Values of attributes not scoped to the new `productCategory` value are kept, hidden and write-protected, as above. |
| Definition deactivated | Values kept and read-only; not returned by the definitions query. |
| Definition deleted | Blocked by the FK while values exist. |

**NEO exposure**: a child spec `productAttributeValue` under the Product window (same pattern as
`productCharacteristic`), plus an `attributeDefinition` spec for configuration. The Product
categorizer metadata is resolved server-side; requests cannot choose an arbitrary `AD_Column` or
target table.

### Legacy scope migration

Keep the physical table `ETGO_ATTR_DEF_CATEGORY` and NEO entity `categoryScope`; migrate the legacy
Product-specific category column in place to generic `VALUE_ID` without changing its entity or row
identity. During compatibility, keep the legacy column nullable and retain its FK; use dual-read fallback,
and write new rows only through `VALUE_ID`. The migration must preserve every
`(ETGO_ATTR_DEF_ID, M_PRODUCT_CATEGORY_ID)` scope pair:

1. Ensure the optional Product row exists in `ETGO_ATTR_TABLE_CONFIG`, pointing `AD_TABLE_ID` to
   `M_Product` and `AD_COLUMN_ID` to `M_Product.M_Product_Category_ID`. Resolve these from AD
   metadata; do not embed guessed IDs in the migration instructions.
2. Add `ISGLOBAL` to `ETGO_ATTR_DEF` with model default `Y`. `update.database` can initialize
   existing definitions to `Y`, including definitions that already have legacy scope rows. In the
   same migration rollout, backfill `ISGLOBAL=N` for every definition with one or more rows in
   `ETGO_ATTR_DEF_CATEGORY` before application logic treats the default as authoritative. Keep
   definitions with no legacy scopes `Y` unless another explicit migration rule applies. Verify
   there is no `ISGLOBAL=Y` definition with any scope row. Record the exact `update.database` order
   and prove the default/backfill behavior on populated data; running the steps out of order can
   misclassify legacy scoped definitions as global.
3. Expand the existing `ETGO_ATTR_DEF_CATEGORY` model with nullable `VALUE_ID` (VARCHAR(32)); retain
   the nullable `M_PRODUCT_CATEGORY_ID` column and FK during the backfill. For each legacy row where
   `VALUE_ID` is null, set it to the same category ID. Keep the existing row ID, client, org, audit
   fields and attribute definition. Make the backfill idempotent and reject definitions whose
   `AD_TABLE_ID` is not `M_Product`.
4. Verify that every legacy pair has exactly one matching `(ETGO_ATTR_DEF_ID, VALUE_ID)` pair and
   that no unexpected scope pair exists. Check duplicates, definition ownership and category
   visibility for the row's client. Every definition with one or more legacy scope rows must be
   `ISGLOBAL=N`, even if the new column's default initialized it to `Y`; definitions with no legacy
   scope rows may remain `ISGLOBAL=Y` and global. Do not infer globality from scope-row count alone.
5. After verification, switch reads to `VALUE_ID` only and remove `M_PRODUCT_CATEGORY_ID` and its FK
   in the same schema migration. Preserve `categoryScope` as the NEO entity name throughout. If
   verification fails, retain dual-read fallback and the legacy column/FK; do not drop source data.

The evidence log must include source/target row counts and the pair-set comparison. A failed check
leaves legacy rows and values available so migration can be corrected and rerun without losing
scope.

## 5. What we expect to validate

Each hypothesis passes only with the listed evidence.

### Must pass (v1 viability)

| ID | Hypothesis | Evidence required |
| --- | --- | --- |
| H1 | The four target tables, FKs, unique constraints and partial indexes are declared in the module and survive the round trip; legacy scopes migrate without loss. | `update.database` applies; `export.database` produces no diff against the committed model; a second `update.database` is a no-op; the legacy-scope pair-set checks in section 4 pass. |
| H2 | DAL generates the entities, and the Product → values collection deletes in cascade. | Deleting a product through DAL removes its values; a direct SQL delete is cascaded by the FK; no orphan rows (SQL count). |
| H3 | Values, definitions, scopes and categorizer IDs are tenant-safe on every NEO path the POC uses. List reads rely on `OBQuery`'s readable-client filter; reads by id, updates, deletes and references rely on NEO's guards (`NeoActionRecordGuard`, `NeoReferenceOwnership`) or the handler. Any path where neither applies gets an explicit ownership check. | Logged in as client A, each of these returns no client B data or is refused: list values; list values with a client B product as `parentId`; get, update and delete a client B value by id; create a value for a client A product with a client B definition; create a value with a client B product; create/update a scope with a client B categorizer `valueId`; list, get, update and delete client B definitions and scope rows. |
| H4 | Go can read and write attributes through NEO. | `GET` values of one product with `parentId`; `POST`/`PUT`/`DELETE` single value; one `/sws/neo/batch` call creates a product plus its values atomically, and a wrong value rolls the whole batch back. |
| H5 | Type, categorizer scope and lifecycle rules hold. | Each rule in the handler and lifecycle tables of section 4 has a passing positive and negative case, including `ISGLOBAL=Y` with zero scope rows, `ISGLOBAL=N` with zero scope rows, matching `productCategory` scope, and non-matching scope. |
| H6 | The frontend can learn at runtime which attributes apply. | A query or endpoint returns active `ISGLOBAL=Y` definitions plus scoped definitions matching one Product `productCategory` `valueId` (code, label, type, mandatory flag, effective `global` flag, order) in under 50 ms; a spike renders them with `EntityForm` by passing `fields` built at runtime (screenshot). The scope editor returns at most 500 visible options and exposes `optionsTruncated`; it cannot assign omitted options. |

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
| Definitions for one Product `productCategory` value (H6) | < 50 ms |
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
| Product categorizer values | 2 per client (for example "Wine", "Electronics") |
| Scoped attribute assignments | 8 applicable definitions per Product categorizer value: 4 text, 4 number; scope membership lives in `ETGO_ATTR_DEF_CATEGORY.VALUE_ID`, not on the attribute definition. |
| Products | 200,000 per client, split across the two categories |
| Values | about 3.2 million rows (every product has all 8 values) |
| Sparse variant | 30% fill rate on 4 attributes, to check null handling in sort |

Data is generated by SQL scripts kept with the POC, so anyone can rebuild it. Record the PostgreSQL
version, machine, and table and index sizes.

## 7. Out of scope

- Go UI beyond the H6 spike; Schema Forge generator changes.
- Date, list and reference types in v1 (only H10 for reference).
- Entities other than Product.
- Runtime validation of scoped attributes on a second entity. The baseline contract for an
  unregistered table is still defined: global attributes are supported; any non-empty scope is
  refused until a valid table categorizer is registered and target-value type and client checks are
  implemented.
- Fixing the `existsQuery` criteria operator in `AdvancedQueryBuilder`, which may allow client-supplied
  HQL. It is reported separately.

## 8. Deliverables

1. Module objects and handler for section 4 on a POC branch, with the generated data scripts.
2. Evidence log: per hypothesis, the commands, outputs, plans and timings.
3. Updated comparison matrix of the four alternatives, with measured numbers.
4. Architecture recommendation: `record_id` decision, integrity, queries, portability, optional
   categorizer registration, and the no-categorizer/global-only contract.
5. Verified legacy-scope migration plan/evidence for `ETGO_ATTR_DEF_CATEGORY`.
6. Risk list and the work needed to support more entities (one typed value table per entity from a
   template, optional categorizer metadata, specs, handler reuse).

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
| Lifecycle rules in section 4 (hide vs delete values on scope changes) may not match product expectations. | Validate them with product before v1; the POC only proves they can be enforced. |
| `ETGO_ATTR_DEF_CATEGORY.VALUE_ID` is polymorphic and has no database FK. | Validate the configured AD column/table, referenced value record, and current-client visibility on every write; IDs are opaque strings up to 32 characters. |
| Legacy `ETGO_ATTR_DEF_CATEGORY` rows may be dropped or mis-scoped during conversion. | Keep the legacy column/FK and dual-read fallback until idempotent backfill, pair-set comparison, duplicate and tenant checks pass; drop them only in the verified migration. |
| A table has no configured categorizer. | Permit only definitions with `ISGLOBAL=Y` and zero scope rows; refuse scoped definitions until valid single-valued AD reference metadata is registered. |
| The categorizer has more than 500 selectable values. | Expose `optionsTruncated`; do not allow selecting values outside the returned options. Add searchable, paginated lookup before supporting high-cardinality categorization or generalizing the selector. |
| Server-side enforcement of `ISMANDATORY`. | Out of the POC. v1 needs a design, for example a check at the end of the batch or on product completion. |
| A new entity needs a new value table. | Accepted cost for real FKs; measure the effort of a second entity in the risk list. |
| Who configures attributes (role, window). | Product decision, outside the POC. |
