# Purchase invoice auto-matching on confirm — implementation plan

Status: implemented and verified live on the local environment (2026-12-14) with the flag ON and OFF; pending merge (this plan stays in `docs/plans/` until then). The ungated rollback and the two declared preconditions (section 9) are pending user acceptance of the debt. Jira: ETP-6520 (follows the Invoice Inbox, ETP-6046/6051). Sections 1 to 8 are the design as approved; where review changed it, section 2 (rows marked review round 1) and section 9 are the final word, and the code and `neo-headless.md` (Invoice Inbox, *Purchase invoice auto-matching*) are the reference for details.
Repos touched: `com.etendoerp.go` (backend) and `schema_forge` (SPA + docs). **No change in `etendo_core` or `schema_forge_core`.**

## 1. Goal

When a purchase invoice is confirmed, link every eligible line to the vendor receipt lines (`M_InOutLine`) and
purchase order lines (`C_OrderLine`) that still have quantity to invoice. Deterministic rules, no AI, no user
review. Same outcome whether the invoice enters through the Invoice Inbox, the invoices window or MCP.

## 2. Decisions taken (with the product owner)

| # | Decision |
|---|---|
| Org | Candidates in the invoice org's natural tree, intersected with the organizations the role can read. The readable-org filter must be explicit in SQL (the Inbox confirms in admin mode, where the DAL does not filter). |
| Split | A line that consumes several sources is split into one invoice line per source (GO already does this in `importOrderLines`). |
| Order of candidates | `m_inout.movementdate`, then `created`, then `documentno`, then line, then id (deterministic; GO's UUID tie-break is arbitrary). |
| Status | Completed (`CO`) receipts and orders only. |
| Pending | `effective pending = min(receipt pending, order-line pending)`, see 4.3. Drafts of other documents do NOT reserve quantity: the first to confirm wins. |
| Extension point | A Java `ProcessInvoiceHook.preProcess` in `com.etendoerp.go`, plus explicit rollback in `InvoiceCompletionService` on any non-success. |
| Failure | An unexpected matching failure aborts and rolls back the whole confirm (Inbox: row goes to `CONFIRM_FAILED`, retryable). One automatic retry on deadlock / lock timeout. "No candidates" is not a failure. |
| Numbering | Added lines take the next free number right after the original line; renumber if there is no gap. Revisit after the first tests. |
| Result | Per invoice line: links (document, line, qty) and the unlinked remainder. Shown only in the Inbox for now. |
| Currency | Receipts and orders in another currency than the invoice are excluded (a receipt without order is compared with its own `etgoCurrency`). |
| Scope | Services and charge lines are excluded, and so are return / rectificative documents. Final word (live battery): the engine applies only to a target document type with `DocBaseType = 'API'`; a purchase credit memo (`APC`) or any other base type is never matched (see section 9). |
| Feature flag (review round 1) | Born behind the backend-only, account-scoped flag `purchase-invoice-auto-matching`, OFF by default (repo policy `docs/technical-debt-playbook.md`; the ticket itself does not ask for it). Flag off: the hook does nothing and the Inbox answer carries `matching: []`. |
| Non-splittable lines (review round 1) | A line is never split when one of its taxes has `DocTaxAmount = 'L'` (per-line tax rounding moves the invoice total by one cent in ~27% of random splits, measured) or when it has accounting-dimension / offer child rows (`DalUtil.copy(.., false)` does not copy them; none exist from GO today). Such a line is linked whole (exact match, or one candidate that takes all of it) or left unlinked. |
| Result dialog (review round 1) | Opens only when at least one line got a link; otherwise only the toast with the unlinked count. The report lists stocked-item lines only. |
| Split rounding (review round 1) | Cumulative rounding per piece (never negative, totals exact); the Inbox OCR memory column is cleared on split copies. |

## 3. Evidence (live test in the isolated environment, 2026-12-14)

- Setting `c_invoiceline.m_inoutline_id` and/or `c_orderline_id` on a DRAFT purchase line before completion makes
  `C_INVOICE_POST` create `M_MATCHINV(inoutline, invoiceline, qty)` and `M_MATCHPO(orderline, NULL, invoiceline, qty)`
  and move `C_ORDERLINE.QtyInvoiced` / `M_INOUTLINE.QtyInvoiced`. Works for one line, for a 60 + 40 split, and for an
  order-only link. **We write only the two columns; we never insert match rows.**
- The standard completion does not cap anything: a receipt of 100 ended with 130 matched, and two invoices forced
  onto the same receipt line both completed. Declared limit, see 7.
- GO's import pending reader reserves per order line (a draft of 60 on R1 also shows R2 as 0) and ignores completed
  order-only invoices: a receipt covered by an order-only invoice is offered with its full pending and importing it
  double-invoices the order line. We do not reuse that reader.
- `importOrderLines` splits into one invoice line per receipt line (10, 20, ...), each with the order price and both
  columns set.
- Core completes a receipt after an order-only invoice by linking that invoice line to the receipt (`M_INOUT_POST`);
  the "late receipt" flow already exists and is out of scope.

## 4. Design

### 4.1 Hook

`ProcessInvoiceHook` bean (pattern of `InvoiceCompletionQuotaHook` / `InvoiceCompletionRateHook`). `preProcess` acts
only when `strDocAction == "CO"`, the invoice is a purchase (`!isSalesTransaction()`), and the target document type
has `DocBaseType = 'API'` (final rule, section 9: not return, not rectificative, not a credit memo `APC`, no other base type). It delegates to a dedicated service and writes nothing else. It branches on
structure, never on a spec or table name (NEO rule).

### 4.2 Matching service (new class, package `com.etendoerp.go.schemaforge`)

1. Eligible lines: active, product and UOM set, `qtyinvoiced > 0`, no `m_inoutline_id` and no `c_orderline_id`, not
   the discount product, no charge. A line that already has either link is never touched (this is the idempotency
   guard for a second run in the same transaction).
2. Load candidates for all lines (unlocked): receipts first, orders second, with the filters of section 2.
3. Lock `m_inoutline` then `c_orderline`, ids in ascending order, `FOR NO KEY UPDATE`, reusing
   `DocumentLineImport.lockInOutLines` / `lockOrderLines`, under `SET LOCAL lock_timeout = 5s` for the lock phase only
   (restored afterwards); a deadlock, serialization failure or lock timeout (`55P03`) is retried once inside a savepoint.
   Then re-read the pending after the lock.
4. Allocate in invoice-line order against one in-memory ledger shared by all lines:
   - exact quantity among receipt candidates: link to it (several exact: equal price first, else oldest);
   - otherwise consume receipts oldest first, splitting the line;
   - if no receipt candidate has pending, repeat the same criteria on order lines;
   - quantity above everything pending: consume what exists, the remainder stays an unlinked line (rule 3);
   - no candidates: nothing is written (rule 4).
   Price (`il.priceactual` vs the order line's) only breaks ties; a receipt is priced through its order line.
   A line that is not splittable (section 2, review round 1) skips the split: exact-fit candidate if any, else the FIRST
   candidate in age order whose effective pending takes the whole quantity, else it stays unlinked and nothing is written.
5. Write: set `m_inoutline_id` and `c_orderline_id` (the receipt line's order line, when it has one) on each segment;
   segment 1 stays on the original line (it keeps its identity, e.g. the Inbox OCR memory); every other segment is a
   copy created through the DAL (`DalUtil.copy`), never native SQL, with the OCR memory column cleared on the copy. Amounts: first N-1 segments `round(net * q / Q)`,
   the last takes the exact remainder so the invoice total still equals the verified supplier total.
6. Flush and return. `C_INVOICE_POST` generates `M_MATCHINV` / `M_MATCHPO`.

### 4.3 Effective pending

- Receipt line: `abs(MovementQty) - sum(M_MATCHINV.Qty)` over non-draft invoices.
- Order line: `QtyOrdered - QtyInvoiced`.
- A receipt line that has an order line: `min(receipt pending, order-line pending)`. A receipt without order uses its
  own pending only.
- Both are reduced by what the same invoice already consumed (the shared ledger).

### 4.4 Rollback

`InvoiceCompletionService` must call `NeoErrorResponses.rollbackUnlessBatchOwned()` on any non-200 result. Core hooks
have no order or priority mechanism and a `preProcess` error (or the core BP-currency check that runs after all
`preProcess` hooks) returns without rollback, so a refusal after our write would otherwise leave split lines and links
on a draft completed through REST / MCP. The Classic window keeps that residual risk; it is outside the ticket scope.

### 4.5 Result and idempotency

- `PurchaseInvoiceMatchingReport.forInvoice(invoiceId)` reads the persisted `c_invoiceline`, `m_matchinv`, `m_matchpo`
  and returns per line `{lineNo, product, invoicedQty, links[{kind, documentNo, lineNo, qty}], unlinkedQty}`.
  Deterministic across channels and valid for the `alreadyConfirmed` replay.
- Attach it to `InvoiceInboxConfirmWork.Done` and `InvoiceInboxConfirm.answer()` / `answerAlready`. Other channels are
  unchanged for now: declared in `neo-headless.md` section 4.12.9. With the flag off the report is `[]`
  (`forInvoiceOrEmpty`), also on replay; it lists stocked items only.
- A failed confirm leaves nothing (single transaction); a retry cannot duplicate invoice or matches.

### 4.6 SPA (`schema_forge`)

Per-line result view in the Invoice Inbox (`tools/app-shell/src/windows/custom/invoice-inbox/`: `invoiceInboxApi.js`,
`useInvoiceInboxConfirm.js`, `invoiceInboxConfirmModel.js`, `InvoiceInboxPage.jsx`, confirm dialog), keys in
`en_US.json`, `es_ES.json` and `es_AR.json` (voseo written separately), locales test updated.

## 5. Test plan (reuse-first: `make find-tests FILE=...`, `@covers`, no ticket-named files)

- Unit (Mockito, tester-go): hook gating (sales, return, rectificative, non-CO), allocation (exact, tie by price, tie
  by date, partial split, remainder, no candidates, charge/service skip, other currency, unreadable org), ledger shared
  across lines, idempotent second run, rollback on non-success in `InvoiceCompletionService`.
- Integration (`WeldBaseTest`, tester-go): the evidence scenarios on a real DB (single link, 60 + 40 split, order-only,
  late draft, two sessions on one receipt line, retry). Setup traps: complete receipts in an OPEN period, pass a unique
  `documentNo` on create.
- Document-type gate (unit + real DB, tester-go): `DocBaseType` `API` applies; `APC`, `APP`, `ARI`, `ARC`, lowercase,
  empty and null category do not. On the real DB, two identical drafts: the `API` one links, the `APC` one does not.
- Concurrency (real DB, tester-go): two real sessions completing on one receipt, using committed fixtures with cleanup.
- Restricted-organizations role tests: candidates outside the role's readable organizations are never linked.
- State tests: flag off (engine inert, `matching: []`) and refused completion (rollback leaves identical state).
- The rollback assertions of the two return-invoice handler tests were relaxed to `atLeastOnce`, since the
  rollback now also runs on any non-200 completion.
- SPA (tester-functional): model, hook, dialog, locales; mocked Playwright flow per `docs/e2e-testing-guide.md`.
- Pipeline: `sf-validate-pipeline` for any touched window artifact; docs updated in the same change.

## 6. Documentation to update

`modules/com.etendoerp.go/docs/neo-headless.md` (Invoice Inbox section, plus 4.12.9 for the declared divergences),
`docs/generated-custom-windows/invoice-inbox.md`, `purchase-invoice.md`.

## 7. Declared limits and risks

- The standard completion does not validate over-matching across invoices (core, unchanged). Our locks serialize our
  own writes; a concurrent standard completion on the same receipt line is not refused.
- Hook order is not guaranteed; handled by section 4.4.
- Invoice lines created through CRUD with links already set bypass the engine by design.
- A credit memo or any other non-`API` base type is never matched (section 9.1).
- No engine timing log; only the `[PURCHASE-MATCHING]` info line when a plan exists.
- A credit note created through `importOriginInvoiceLines` releases nothing.
- GO has no void action, only `CO` and `RE`. `documentAction` `VO` / `XX` on a completed invoice answers the generic
  processed-record error instead of the 422 listing the allowed values (pre-existing, noted).
- BOM parent lines are not specially handled.
- Interpretation to confirm with the product owner: orders are used only when no receipt candidate has pending for
  the line; any remainder after receipts stays unlinked.

## 8. Delivery routing

| Block | Agent | Model / effort |
|---|---|---|
| Backend: hook, service, report, `InvoiceCompletionService`, Inbox answer | `schema-forge-developer` (writes its own repro test) | Sonnet, high |
| SPA result view + i18n + docs | `schema-forge-developer` (second slot, disjoint files) | Sonnet, medium |
| Java unit + integration tests | `tester-go` | Sonnet, high |
| SPA tests + E2E | `tester-functional` | Sonnet, medium |
| Review, QA, docs | Alex, Sentinel, Sage | per pipeline |

## 9. Final record (review rounds and live verification)

**Review round 1** produced the flag, the non-splittable guard, the dialog rule and the split rounding rows of section 2.
Corrections that changed the design: flag off is fully inert (hook does nothing, `matching: []`); the lock phase got a
5 s `lock_timeout` with one retry; the OCR memory is cleared on copies; the report lists stocked items only (a service,
charge or total-discount line has nothing to match).

**Ungated change (declared).** The rollback of section 4.4 is NOT behind the flag: `InvoiceCompletionService` now
rolls back on any non-200 completion of ANY invoice (sales included) on REST, MCP and the Inbox; batches keep owning
their transaction. Turning the flag off does not restore the old commit-on-refusal behaviour. Registry item
`ungated-completion-rollback`, `neo-headless.md` section 4.12.9. Unverified: whether anything relied on those
pre-refusal writes surviving, the Verifactu `GenerateRF` / `AccountingAdjuster` `preProcess` writes, and that the MCP
route shares the DAL filter.

**Live verification (local environment, flag on).** All passed: REST completion with a 60/40 split across two
receipts; 30 + 100 receipts, oldest first (splittable line); the non-splittable guard (a line with per-line tax `L`
is linked whole to the first candidate that fits, or left unlinked); a refused completion rolled back (no split
lines, no links left); the Inbox confirm answering `matching` with links and the dialog opening only when something
was linked; the `alreadyConfirmed` replay answering the same `matching` from the persisted rows. Flag off was
verified inert (`matching: []`, nothing linked).

**Declared limits (unchanged by verification):** cross-invoice over-matching is not capped (core); Classic window
keeps the hook-order risk; the result is returned only by the Inbox; non-splittable lines and BOM parents with
exploded children are not split; no feature-level access check beyond organization access; a younger candidate can
be chosen over an older one with less pending for a non-splittable line. The product-owner confirmation in
section 7 (orders only when no receipt candidate has pending) stands as implemented.

### 9.1 Document-type gate (found by the live battery)

Forcing an `APC` document type on a draft purchase invoice made the engine run: the original gate excluded returns and
rectificatives but not every non-`API` base type. Fixed in `InvoiceCompletionMatchingHook.applies`, which now requires
a target document type with `DocBaseType = 'API'`. Covered by unit and real-DB tests and verified live (an `APC` draft
completes untouched). `neo-headless.md` (Invoice Inbox, *Purchase invoice auto-matching*, ~line 3121) already states
the rule, so no change was needed there.

### 9.2 Live battery (local environment, flag on unless noted)

All cases passed.

| Group | Case | Result |
|---|---|---|
| 1 Engine | Three-way split with unlinked remainder | OK |
| 1 Engine | Over-quantity (more than everything pending) | OK, remainder unlinked |
| 1 Engine | Fractional quantities with 21% tax | OK, exact to the cent |
| 1 Engine | Several products in one invoice | OK |
| 1 Engine | Exact fit and price tie | OK |
| 1 Engine | Order-only link, then a second invoice | OK |
| 1 Engine | Draft and reversed receipts | Excluded |
| 1 Engine | Other vendor, other currency | Excluded |
| 1 Engine | Hand-linked lines | Counted as consumed |
| 1 Engine | Draft save | Never runs the engine |
| 1 Engine | Sales and rectificative invoices | Untouched |
| 1 Engine | Two simultaneous completions on one receipt (3 rounds x 2 variants) | Exactly one links, no deadlock |
| 1 Engine | 30-line invoice | About 0.4 to 0.6 s |
| 2 Lifecycle | Reactivate | Frees the receipts; re-completion does not double-split |
| 2 Lifecycle | Delete a draft | OK |
| 2 Lifecycle | Credit note (`importOriginInvoiceLines`) | Releases nothing (declared) |
| 2 Inbox | Confirm: 3 products, one split | OK |
| 2 Inbox | Confirm: new vendor, new product | OK |
| 2 Inbox | Confirm: total mismatch adjusted | OK |
| 2 Inbox | Replay | Identical answer |
| 2 Inbox | Refusal after the engine wrote | Row `CONFIRM_FAILED`, retryable, nothing left |
| 2 Inbox | Discard | OK |
| 2 UI | Result dialog, window grid with split lines, create-and-confirm from the UI | OK |
| Flag OFF | Engine | Inert |
| Flag OFF | Inbox | Answers `matching: []`, also on replay of a row confirmed with the flag ON, without touching its stored links |
| Ungated rollback | Refused completion | Identical row hashes before and after |

### 9.3 Known non-issues and caveats

- A purchase invoice has no printable: its PDF is the supplier attachment.
- No engine timing log; only the `[PURCHASE-MATCHING]` info line when a plan exists.
- `AcctServerBatch` `DocMatchInv` "No standard cost" accounting error is pre-existing environment costing
  (`CostingBackground`, product Fernet), not caused by the engine.
- Receipts made through the NEO goods-receipt spec have an empty `documentno` in the local environment, so the result
  dialog uses its `NoNumber` wording.
- GO has no void action (only `CO` and `RE`).

## Flag and declared debt

The feature ships behind the backend-only, per-account flag `purchase-invoice-auto-matching` (off by default).
Its registry entry (`flags-registry.json`, feature id `purchase-invoice-auto-matching`, Jira ETP-6520) holds the
owner, the TTL placeholder, the owned SPA paths, the test specs and the declared limits as `deferredItems`
(Classic hook order, cross-invoice over-matching, result only in the Invoice Inbox, lines never split, no
feature-level access check). The Java paths and JUnit specs live in the `com.etendoerp.go` contribution.

## Result dialog: navigable links (follow-up)

Each link of the `matching` answer also carries `documentId` (the receipt or order header id). The Inbox result dialog
renders every link as the related-documents pill (`DocChip`): click goes to `/goods-receipt/{id}` or `/purchase-order/{id}`
(same tab, dialog closed), Ctrl/Cmd click opens a new tab; a footer "Ver factura" goes to `/purchase-invoice/{id}`.
A link without `documentId` stays a plain pill. The dialog pills say "Albarán" with their own keys; the related-documents chip label `receiptDoc` ("Recibo") is unchanged.
