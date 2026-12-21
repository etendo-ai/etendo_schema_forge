# ETP-5977 Configurable Attributes POC PRD Review

- **Reviewed document:** `etp-5977-configurable-attributes-poc-prd.md`
- **Review date:** 2026-10-27
- **Reviewer:** Sol (independent static review)
- **Verdict:** Needs changes before approval
- **Evidence level:** Static repository and PRD review. No runtime validation or tests were performed.
- **Additional review:** Fable is pending; the Claude CLI invocation `--agent Fable` reported that no such agent is available. Fable did not participate in this review.

## Summary

The proposed model—shared attribute definitions with a typed value table per entity—looks suitable for a Product pilot where values need a real foreign key. The PRD needs to tighten its acceptance criteria and state which guarantees it actually demonstrates. In particular, its “no platform changes” objective is not matched by the optional NEO query integration test, and several statements about tenant isolation, future references, and query performance are broader than the evidence requested.

## Findings

### Blocker: NEO filter and sort integration is optional

**References:** §1, lines 11–17; H7–H9, lines 114–117; exit criteria, lines 175–177.

The objective says the model should work without platform changes and says filtering and sorting should be reachable later. H7 and H8 test HQL feasibility, but H9 asks only for a design, makes the prototype optional, and is not part of the exit criteria. Therefore the POC could pass its stated exit criteria without showing that NEO can safely expose attribute filtering and sorting through its list-query path.

**Recommendation:** Either require a minimal NEO prototype for filtering and sorting through the intended extension point, or narrow the objective to say that the POC proves only HQL feasibility and explicitly leaves NEO integration unresolved.

### High: H3 overstates automatic tenant isolation

**Reference:** H3, lines 105–106.

H3 states that values are isolated by client “with no extra code.” Sol found that `OBQuery` adds readable-client and readable-organization filters conditionally, while `OBDal.get()` does not automatically add tenant predicates. The requested evidence covers a list and one cross-client create attempt, but not reads, updates, or deletes by foreign record ID, foreign `parentId`, or the attribute-definition/category endpoints.

**Recommendation:** Qualify the automatic-isolation claim to the specific DAL/NEO paths being tested. Add negative tests for foreign IDs and parent references across read, update, and delete operations, plus definition/category reads and writes. Where automatic filtering does not apply, require explicit ownership checks.

### High: Mandatory and definition-change behavior is underspecified

**References:** model and event handler, lines 53–90; H4–H6, lines 106–108; open questions, line 185.

`ISMANDATORY` is part of the definition, but a value-row handler cannot detect a required attribute whose value row is missing. The PRD also leaves unclear what happens to existing values when an attribute changes type, category scope, or active state. Enforcing mandatory values while creating a Product and its values in one batch may conflict with the order in which the batch persists those records. The handler rules should also explicitly require that `AD_TABLE_ID` identifies `M_Product` for this pilot.

**Recommendation:** Define these lifecycle rules or explicitly exclude them from the POC. If mandatory enforcement is out of scope, state that `ISMANDATORY` is informational in this prototype. Document the expected result when category or definition metadata changes, including whether values are retained, hidden, deleted, or block the change.

### High: H10 does not demonstrate references “without migration”

**Reference:** H10, line 117.

H10 proposes adding `VALUE_BPARTNER_ID`, a physical foreign key, and a check constraint. That is an additive schema migration and demonstrates one known reference target; it does not show that arbitrary reference types can be added without schema changes.

**Recommendation:** Reword the hypothesis as “reference types can be added through an additive migration without rewriting existing values.” State that each new target needing a real FK may require an additional typed column or table and schema export.

### Medium: EAV and JSON performance controls are not comparable yet

**References:** value-table indexes, lines 80–86; performance method, lines 121–140.

The EAV design specifies partial B-tree indexes over typed values, while the JSON control only says it has a GIN index. That does not establish equivalent support for numeric range predicates and sorting. Ten warm runs also provide only an exploratory estimate of p95. The method should distinguish query execution time from end-to-end HTTP/NEO latency.

**Recommendation:** Specify the exact equivalent query and index strategy for each design before measurement, including expression indexes needed for JSON range/sort queries. Record SQL-plan timing separately from API timing. Treat p95 from ten runs as exploratory, or increase the sample size and document the calculation method.

### Medium: Clarify `EXISTS` and count semantics

**References:** NEO list findings, lines 44–45; out of scope, lines 161–162; risk table, line 184; H7, line 114.

The PRD says there is no client-side `EXISTS` path, while also noting that an `existsQuery` criteria operator exists but may allow client-supplied HQL. Describe this as an unsafe/unapproved public query path rather than an absent operator. The risk note about `_noCount` also calls the returned total an estimate; that behavior is not equivalent to the exact `count` requested by H7.

**Recommendation:** Clarify that arbitrary client-provided HQL is excluded for safety, and state exactly how H7 obtains and verifies a correct count. Do not present `_noCount` as an exact or generally reliable estimated-count substitute.

## Suggested approval gate

Before approving the PRD, resolve the blocker by aligning the no-platform-change objective, H9, and the exit criteria. Then scope the tenant-isolation, definition lifecycle, and H10 claims to the guarantees the POC will actually test. The performance methodology can be tightened before the benchmark is run.
