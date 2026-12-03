# ETP-6360 — Payment terms and due dates in the Invoice Inbox

**Status:** Implemented; review, QA and docs done; pending PRs (see Decisions log).

The [story](https://etendoproject.atlassian.net/browse/ETP-6360) adds Payment terms and Due date to the review header. Both participate in automatic persistence, confirmation eligibility, and the confirmation summary. The feature uses the existing `invoice-inbox` flag and window access checks. See the [review plan](ETP-6050-invoice-inbox-review-panel.md) and [confirmation plan](ETP-6051-invoice-inbox-confirm.md) for the existing flows.

## Baseline

In the ETP-6360 environment, the fictitious PDF `01_factura_layout_invertido.pdf` reached Pending review with five lines and a total of EUR 2,202.20. The header displayed number, invoice date, and currency. After the period opened, direct confirmation produced completed invoice `FC1000000`. The invoice dated 2026-10-05 got the default term “1 Día” and one schedule entry due 2026-10-06. The new supplier had an empty purchase term. This document provides the before-and-after case for a new supplier without printed payment evidence.

## 1. Extend the OCR contract first

Invoice Inbox uses the `purchase-invoice` entry in the runtime module's `ocr-config.json`. It requests structured output, sanitizes against the schema, and stores `EXTRACTED_DATA` before matching. The current schema has `invoice_date` and lacks payment terms and due dates. Extra keys are discarded by `OcrSanitizer`.

Follow the line discount precedent in runtime commit `a24472d55` (ETP-6050, exercised by ETP-6051). The strict schema added nullable `discount_percent` and `discount_amount` properties to each line and included them in the required list. It asks for the printed values and their context. `InboxLineMatcher.discountPercent` converts an amount into a percentage in Java. Use the same approach for payment evidence, then derive a payable date in Java.

- Extend the extraction instruction and strict schema together. Proposed fields are nullable `payment_terms_raw` for the printed wording and nullable `payment_deadlines` for all discernible deadlines. Each list entry carries the source wording, an explicit calendar date when available, and a relative count of days when explicitly printed and unambiguous. Represent missing values with null. Require declared keys in strict objects and bound the array size. Use structured objects because the existing sanitizer walks object properties inside arrays. Extend the existing OCR config, sanitizer, matcher, and config endpoint tests.
- Capture all installments, including patterns such as “30/60 days,” and preserve their original wording. Explicit dates take precedence when printed evidence disagrees. Parse dates using date-only semantics, derive dates from unambiguous relative installments using the invoice date, deduplicate equivalent deadlines, order them chronologically, and choose the earliest. Keep evidence of an unsupported mixed schedule even when parts of it cannot be resolved (mixed detection: see D21). If a mixed schedule has no determinable deadline, show the warning and require a manual term or due date.
- Store the evidence with the extraction and map it to the review document separately from the editable term and due date. Existing extracted data may omit the new keys. Load it as having no captured payment evidence and apply the normal review rules. Check other consumers of the shared purchase-invoice OCR contract for additive compatibility. Only Invoice Inbox should turn the new evidence into payment defaults or writes in this story. The processor reuses stored extraction, so verify the new contract with newly uploaded PDFs. Automatic re-extraction of historical documents is outside this plan.
- Test the contract and mapping before connecting the UI. Upload a new synthetic PDF containing two explicit dates in reverse order. Also cover a single explicit date with conflicting printed net days, relative installments, and no printed data. Verify the actual sanitized extraction and the Java decision.

## 2. Resolve, display, and save payment choices

| Trigger | Behavior |
| --- | --- |
| Initial review with a printed deadline | Use the earliest printed deadline when there are multiple. Resolve a compatible condition for the invoice date, or propose a new simple net-days term (superseded by D3, D5 and D13 for how a term is matched and created). |
| Initial review with printed terms only | Resolve the printed term or derive the earliest determinate deadline from the printed terms. Preserve unresolved evidence for review. |
| Initial review without printed payment evidence | An existing supplier supplies its purchase term or the native default. A new supplier starts with both fields empty and confirmation blocked (an existing supplier without a term: see D16). |
| Supplier changes | Re-apply the newly selected supplier's purchase term or the native purchase-invoice fallback only when the document carried no printed payment data (D1); with printed data keep the term and due date and recompute only the native date. A new supplier never gets the default (D2). The original OCR evidence stays available for comparison. |
| Term or invoice date changes | Recalculate the due date from the current term and invoice date. |
| Due date changes | Find a compatible term or propose a new simple term. Reject a date earlier than the invoice date. |

- Use the supplier-change behavior in `SE_Invoice_BPartner` and `BpartnerMiscData.selectPaymentTerm` as the reference. The purchase term takes precedence. The fallback searches for a default term in the same client and applicable organization. Verify behavior when no default is available. Keep validation mandatory when the field is empty.
- Use the purchase invoice's payment term selector and existing date input. Support a deferred Create payment term option. The review save records the selection or proposal and the calculated date together through the existing document operation and concurrency check. Show the original date when it differs from the effective date (see D4 and D17). Show a separate mixed-schedule warning explaining the earliest deadline choice. Keep the warning as evidence about the original document after manual edits or supplier changes and distinguish the originally proposed date from the current date.
- A compatible term must produce the selected date in the native purchase invoice payment schedule. Before wiring the selector, verify the native rules for fixed dates, next-business-day settings, and terms with installments. A term requiring multiple schedule entries cannot represent the single-deadline outcome (decided in D8: not offered). Validate tenant and organization access when resolving terms.
- Record effective edits in the document history with the old and new values, actor, and time (superseded by D9 and D10: no append-only log, history derived from the stored AI proposal; the History tab is out of scope). Keep Adjusted set after the first effective edit, even after a return to the OCR interpretation. Automatic initialization and equivalent saves do not count as edits. Showing the history in the review panel can be decided separately. Reuse existing history storage where available.

## 3. Confirm with the existing transaction

- Add an individual confirmation summary to the review flow and extend the existing batch summary. Both show the number of payment terms expected to be created. Count distinct proposals that need creation, reusing an equivalent accessible term when available. Validate again during each confirmation so a stale preview cannot cause an invalid or duplicate term.
- Reuse the payment-term create defaults and validation in `PaymentTermHandler` or their supported entry point. Resolve or create the term within the same invoice confirmation transaction. Recheck under concurrent confirmation and reuse the committed equivalent term. Repeated confirmation of the same document must return the existing invoice.
- Set the chosen condition on the purchase invoice before native completion. For a new supplier, set it as the purchase term during supplier creation. For an existing supplier, preserve the master data. Under a mixed schedule append a localized explanation (language rule: D18) to the purchase invoice description, preserving any existing description. Record that the original had multiple deadlines and identify the effective due date used at confirmation, including after a manual edit or supplier change.
- Check that native completion generates the intended due date in the payment schedule. Verify the existing transaction and completion boundaries before adding the write so a failure rolls back the term, supplier, products, invoice, and associated writes for that document. Preserve partial success across batch documents and current retry behavior.

## 4. Verify and document delivery

- Runtime coverage in `com.etendoerp.go` covers strict extraction and historical payloads, deadlines in different orders, native default and tenant scope, all edit triggers, history, exact schedule matching, deferred creation, concurrent reuse, and rollback. Use a real database test for native schedule and rollback behavior.
- Functional coverage in `etendo_schema_forge` covers the selector and date controls, original-date hint, mixed-schedule warning, Adjusted behavior, both confirmation summaries, and an enabled and disabled feature flag. Extend existing tests first under the repository's test reuse policy.
- In the isolated environment, use an open period for the purchase invoice date and organization. Reuse the fictitious document above and add examples with a linked supplier and with multiple printed deadlines. Verify the captured evidence, saved review, history, purchase condition on the invoice and new supplier, due date and amount in the actual payment schedule, and description. Confirm one successful and one failing document in a batch.
- Update the functional invoice inbox guide and the runtime documentation for the OCR and review contract when implementation lands. Keep changes in the two owning repos. Shared tooling changes are only necessary if the implementation uncovers a dependency that the existing extension points cannot support.

## Decisions log

Decisions taken after the code review of 2026-11-30, checked against the story's acceptance criteria and the design prototype linked from the story (`project/bf/review.jsx`, `project/bf/data.jsx`). They supersede the parts of sections 1–3 they contradict. QA should test against this list.

| # | Topic | Decision | Source |
|---|---|---|---|
| D1 | Supplier change (AC5) | Re-apply the supplier/default logic **only when the document carried no printed payment data** (no printed due date, no printed terms, no mixed schedule). With printed data, keep the term and due date. Manual edits are recalculated like the design does; they are not specially protected. | AC5; prototype `if (!x.docDue)` |
| D2 | New supplier (AC4) | A new (unlinked) supplier never gets the system default term: term and due date stay empty and confirmation is blocked until filled, also after switching to a new supplier. | AC4; prototype `term = null, due = ''` |
| D3 | Term identity | A term is identified by its **days**. Editing the due date reuses an existing **simple** term (days only, no fixed day, no month offset) with those days in the client, whatever its next-business-day setting. Fixed-day terms never win a due-date match. | Prototype `bfTermForDays`; review B3/W3 |
| D4 | Effective due date | The due date shown is the one native Etendo will generate (`c_paymentduedate`, including next business day and supplier fixed pay days). If it differs from the printed one, the hint «El documento indica dd/mm/aaaa» shows. No "calendar days" duplicate terms are created. | AC hint; review B3 |
| D5 | Term creation | A term that does not exist is created at confirmation through the same defaults and validation as the regular payment-term creation (`PaymentTermHandler`: one simple term per day count per client). | Plan §3; review B3 |
| D6 | Inactive terms | If the matching term exists but is inactive, it is **reactivated** at confirmation instead of creating a duplicate. | Review B3 |
| D7 | Unreachable due date | If the supplier's fixed pay days make a due date impossible for an "N days" term, the user is told on the field at edit time, not at confirmation. | Review W1 |
| D8 | Installment terms | Terms with installment lines are not offered in the selector. If the supplier's own term has installments, the default term is used and a notice explains why. | Review W2 |
| D9 | Adjusted and history | Only explicit user edits of term or due date mark **Ajustado** and are recorded. Automatic recalculation (invoice date or supplier change) does not. | Plan §2; review W4 |
| D10 | History model | No append-only log inside the document. The original AI proposal is stored and the history is derived as field / AI value / final value, as in the prototype. Showing the History tab is **out of scope** for this story. | Prototype `bfAudit`; review W5 |
| D11 | Batch preview | A row whose confirmation preview fails is marked blocked; the rest of the batch can still be confirmed. | Review W7 |
| D12 | Texts | All new texts go through the message catalogs; the new-term notice reads «Nueva condición: se creará al confirmar». Created terms follow the existing naming ("N Días"). | AC; review N1–N3 |
| D13 | Term outside the organization tree | A simple term of those days that exists in the client but outside the document's organization tree is not reused (reuse stays scoped to the tree) and no creation is proposed for it: an explicit due-date or days edit is refused at edit time with a specific field error that names the term and its organization. | Review W2 |
| D14 | Real payment schedule | The real `fin_payment_schedule.duedate` of the completed invoice is verified in the live test, not in the JUnit integration test, because real completion is mocked there (it commits). The JUnit test recomputes the native `c_paymentduedate` from the invoice's term. | Review W6 |
| D15 | Stale new-term proposal (live finding F1) | When a review is read and its stored choice is a proposal (no id), the proposal is re-resolved against the existing simple terms. If another document's confirmation has meanwhile created a matching term, the document switches to that term. This is not a user edit: it does not set Ajustado and adds no history entry. Verified live 2026-12-01: doc 01's stored «10 Días» proposal now reads as the existing term. This keeps the review notice and the batch dialog's «Se creará N condición(es)» count correct. Confirmation already re-resolved the proposal, so no term was ever duplicated. | Live test 2026-11-30: doc 01 kept «10 Días · se creará» after FC1000001 created it |
| D16 | Fallback for a supplier without a term (live finding F2, refines AC3) | The inbox shows the same term that the purchase-invoice header would show for that supplier: first the supplier's PO term, then the term resolved by the NEO header defaults (the `isdefault` term if there is one, otherwise the generic first-selector-option fallback). It reuses the NEO defaults resolution so the two never diverge. A new supplier still gets no default (D2), and installment and out-of-organization terms are still excluded (D8, D13): if the header's fallback lands on such a term, the field stays empty and confirmation is blocked (the inbox does not re-implement the selector ordering to skip to the next one). The `isdefault` step mirrors what the supplier-change callout does in the header. Verified live 2026-12-01: doc 01 → Lúmina shows «1 Día» (same id as the header), Blanquiceleste shows its own «30 Días». | Live check 2026-12-01: in the purchase-invoice header, Lúmina (no PO term, no `isdefault` term in the tenant) gets «1 Día» from `NeoDefaultsService` combo fallback; the inbox left it empty. Optional follow-up: Remedy could mark a meaningful default term in the GO onboarding so the fallback is not just «the first in the list». |
| D17 | Explain a moved due date (live finding F3) | When the native due date differs from the date the user typed (or the printed one) because that date is not a business day and the term moves to the next business day, an informational notice under the field explains it: «El {date} no es día hábil; la condición «{term}» lo pasa al siguiente día hábil.» The typed date is stored so the notice survives a reload. Other differences keep «El documento indica {date}.» | Live test: typed Saturday 31/10 showed Monday 02/11 with no explanation. Verified live 2026-12-01 after the fix: doc 01, typed 10/10 → proposal «5 Días», shows 12/10 with the notice, which survives a reload. |
| D18 | Spanish backend texts | The 7 texts added by this story (the description notes for a mixed schedule, earliest and applied due date, and the payment-term refusals) are `AD_MESSAGE` rows in `com.etendoerp.go` with the English text. Their Spanish text lives in `messages/neo_hints_es.properties` and wins for a Spanish request. `com.etendoerp.go` is not a translation module, so no `AD_MESSAGE_TRL` is exported, and `com.etendoerp.go.localization.es.data` only holds fiscal data. The description note is therefore written in Spanish for a Spanish user. Older inbox refusals stay translated by the SPA from their error code. | Earlier the mixed note was English-only; user asked to translate it (2026-12-01) |
| D19 | Confirming a re-resolved proposal (review W1) | When the stored choice is a proposal, confirmation applies the same re-resolution as the review read before comparing due dates, so it accepts the date the user saw. A stored real term whose date changed since it was saved is still refused with `payment_term_mismatch`. | Alex re-review 2026-12-01, W1 |
| D20 | Sibling organizations (review W2) | Only one simple term per days value can exist per client. So the batch dialog counts terms to create per client and days, not per organization. When a review is read and a term of those days now exists outside the document's organization tree, the review shows the out-of-organization refusal (D13) instead of «se creará». | Alex re-review 2026-12-01, W2 |
| D21 | Mixed schedule with mixed forms (QA BUG-1) | Any two distinct installments make the schedule mixed, whether each one prints a date or relative days. Before, one printed date plus one «a N días» entry counted as a single installment, and the second one was dropped without a warning. A single entry that carries both a date and days is still one installment. The `payment_deadlines` extraction schema is bounded to 32 items, matching the Java cap. | QA 2026-12-01, BUG-1 |
| D22 | Unreachable printed due date (live finding F9) | At initialization, a printed due date that the supplier's fixed pay days cannot produce gets no new-term proposal. The supplier chain applies instead (vendor PO term, then the default, then the header default; D16). A notice says what happened: «El documento indica {printed}, pero el proveedor tiene días de pago fijos: el vencimiento queda el {due}.» A typed date is still refused at edit (D7). | Live test round 2, P13 |
| D23 | Unresolvable printed terms (live finding F4) | The OCR maps «al contado», «contado», «pago inmediato» and similar wording to 0 days, so the «Inmediato» term is used. When printed terms exist but resolve to neither a date nor days, the panel shows the printed text: «El documento indica: {text}». | Live test round 2, P10 |
| D24 | Reactivating an inactive term (live finding F5) | A proposal that an inactive term will satisfy reads «Se reactivará la condición «{name}» al confirmar», not «se creará». The batch dialog counts reactivations apart from creations. | Live test round 2, P08 |
| D25 | Printed due date before the invoice date (live finding F6) | The hint explains it: «El documento indica {date}, anterior a la fecha de factura.» The fields stay empty and confirmation stays blocked. | Live test round 2, P09 |
| D26 | Dates in the description note (live finding F7) | The note's dates use the instance's configured display date format, not ISO. | Live test round 2, P05/P06 |
| — | Duplicate products in a batch (live finding F8) | Out of scope: it belongs to product creation (story 5). It goes to a separate ticket. | User decision 2026-12-01 |

## Manual QA script (for the story's QA)

The automated tests cannot cover these: no sample PDF prints payment data, and the real SQL for D7, D8 and D13 runs only partly in JUnit. Setup: a local environment with an open period, a user with the Spanish UI, and the `invoice-inbox` flag on. Build the test PDFs in any word processor, with one line each, in EUR, from a recognisable vendor:
- A: invoice date 03/11/2026, «Vencimiento: 03/12/2026».
- B: «Condiciones de pago: 30 días», with no date.
- C: «Vencimientos: 30/12/2026 y 30/11/2026».
- D: «50% a 30 días y 50% a 60 días».
- E: «03/12/2026 (50%) y a 60 días (50%)».
- F: no payment data.

1. **AC1/D1:** upload A for a vendor whose PO term is «60 Días».
   - Expect due date 03/12/2026, with day and month not swapped.
   - Expect term «30 Días», or «Nueva condición: se creará al confirmar».
   - Confirm: the invoice carries that term and date, and the vendor's PO term is still «60 Días».
2. **Printed terms only:** upload B.
   - Expect «30 Días» with 03/12/2026, or both fields empty with confirmation blocked.
   - Never a wrong term. Record which of the two happens.
3. **Mixed schedule (D1, D18, D21):** upload C, then D.
   - Expect the earliest due date (C: 30/11, D: 03/12) and the amber mixed-schedule warning.
   - Edit the due date, then change the vendor: the warning, the term and the date are all kept.
   - Confirm: the invoice description holds the Spanish note («El documento indica varios vencimientos… Vencimiento más próximo… Vencimiento aplicado…»), and the payment schedule has one entry.
   - Repeat with the user in English: the note is in English.
4. **D21:** upload E. Expect the mixed-schedule warning.
5. **D7:** give a vendor fixed pay day 15, upload F for that vendor, and type a due date that is not the 15th.
   - Expect «El proveedor tiene días de pago fijos…» at edit time.
   - A date that lands on the 15th is accepted.
6. **D8:** make a term with installments the vendor's PO term and upload F for that vendor.
   - Expect the header-default term plus the installments notice.
   - The selector does not list the installment term.
7. **D13/D20:** with two sibling organizations A and B, create «45 Días» only in B. Upload a document into A with due date = invoice date + 45.
   - Expect a field error naming «45 Días» and organization B, and no «se creará».
   - Then two documents in sibling organizations that both propose «20 Días»: the batch dialog says «Se creará 1 condición».
8. **D6:** deactivate «N Días», then edit a due date to N days and confirm.
   - The term is reactivated, with no duplicate.
9. **D15/D17 regression:**
   - A stale proposal reads as the existing term.
   - A typed Saturday shows the next-business-day notice, which survives a reload.

## Live test round 2 (2026-12-01, generated PDFs with printed payment data)

These 14 generated invoices close the "never tested live" gap. «OK» means the shown value, the confirmed invoice and `fin_payment_schedule` agree.

| Case | Printed | Result |
|---|---|---|
| P01 | Due 18/11, vendor term 30 Días | OK: 15 Días (printed wins, AC1). Invoice date → 05/11 recalculates to 20/11 with «El documento indica 18/11/2026», and the document is Adjusted. A supplier change keeps 15 Días (D1). «+ Crear condición» with 30 reuses the existing 30 Días. |
| P02 | «60 días» only, vendor term 10 Días | OK: 60 Días, Saturday shifted to 04/01/2027 with the D17 notice. The vendor master keeps 10 Días. Schedule 2027-01-04. |
| P03 | Due Saturday, no term | OK: proposal 25 Días, 30/11 with the notice. Created at confirmation; schedule 2026-11-30. |
| P04 | Due Sunday, 20 Días exists | OK: 23/11 with the notice. Schedule 2026-11-23. |
| P05 / P06 / P07 | Mixed: two dates / a date plus relative days (D21) / 30-60-90 | OK: earliest 03/12 and the mixed warning. The Spanish note is in the invoice description (see F7). |
| P08 | New supplier, «45 días»; 45 Días inactive | OK: confirmation reactivates 45 Días (D6) with no duplicate, and the new supplier's PO term is 45 Días (see F5). |
| P09 | Due before the invoice date | Fields empty, confirmation blocked, hint «El documento indica 01/10/2026» (see F6). |
| P10 | «al contado» | Fields empty, no hint (see F4). |
| P11 | «3 de diciembre de 2026» | OK: 30 Días, 03/12. |
| P12 | Due + 365 days | OK: proposal 365 Días, created at confirmation. |
| P13 | Due 20/11, vendor fixed pay day 15 | See F9. |
| P14 | Nothing printed, vendor term with installments | OK: header default 1 Día plus the installments notice (D8). The selector lists neither the installment term nor the inactive one. |

Batch dialog for 7 documents: «Se crearán 3 condiciones de pago» (25, 45 and 365 days; see F5).

**Findings (decided 2026-12-01: F4–F7 and F9 fixed in this story as D22–D26; F8 goes to a separate ticket):**
- **F4** «al contado» is not resolved, and the printed terms text is not shown when it cannot be resolved.
- **F5** A reactivated term reads as «Nueva condición: se creará» and is counted as created.
- **F6** A printed due date before the invoice date is not explained.
- **F7** The Spanish description note prints dates as ISO (`2026-12-03`).
- **F8** (outside this story) A batch creates duplicate products with the same name: 7 «Servicio de mantenimiento mensual».
- **F9** A printed due date unreachable by fixed pay days is silently turned into a new «17 Días» proposal with 15/12 at initialization, while the same date typed at edit is refused (D7).

## Live test round 3 (2026-12-01, after D22–D26)

| Case | Result |
|---|---|
| R10 «al contado» | «Inmediato», due on the invoice date. Confirmed: schedule 2026-11-03 (D23). |
| R15 «según contrato marco» | Fields empty, plus «El documento indica: Forma de pago: según contrato marco» (D23). |
| R13 printed 20/11, vendor fixed pay day 15 | No proposal. Supplier term «30 Días», 15/12, with the D22 notice. Confirmed: schedule 2026-12-15. |
| R08 due + 20 days, 20 Días inactive | «Se reactivará la condición «20 Días» al confirmar». The batch dialog reads «Se reactivará 1 condición de pago», with no creation line. Confirmed: 20 Días is reactivated and not duplicated (D24). |
| P09 due before the invoice date | «El documento indica 01/10/2026, anterior a la fecha de factura.» (D25) |
| R05 mixed | The note uses the instance date format: «Vencimiento más próximo: 03-12-2026» (D26). |

Gate: unit, `goIsolatedDalTest`, `check-test-cells`, vitest 852 and node 357 are all green. The local test data was restored.
