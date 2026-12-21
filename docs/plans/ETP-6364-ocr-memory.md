# ETP-6364 · OCR product memory for Invoice Inbox

Design proposal for [ETP-6364](https://etendoproject.atlassian.net/browse/ETP-6364) within the [Invoice Inbox epic](https://etendoproject.atlassian.net/browse/ETP-6046). Core and GO implementation and integrated validation are in progress.

## Decision

Make OCR memory optional per line entity. For Invoice Inbox, persist the original text extracted from each OCR line in a dedicated internal column on `C_InvoiceLine`. Keep the reviewed description in `Description` and the selected product in the existing product column. Editing the displayed description then leaves the source text available for future lookup.

Purchase invoice configuration in `artifacts/purchase-invoice/decisions.json`.

```json
{
  "entities": {
    "lines": {
      "ocrMemory": {
        "sourceTextColumn": "EM_Etgo_OcrMemory"
      }
    }
  }
}
```

Entities without the option skip both memory reads and writes and continue catalog matching. Only purchase invoice lines opt in in this delivery. Future order or shipment flows can use the same option and supply their own document relationships and eligibility rules. Historical invoice lines without the new value continue catalog matching. Backfill, a fallback to the visible description and changes to the standalone purchase invoice OCR flow are outside the initial scope.

### Shared product decision

The Invoice Inbox and the MCP tool `etendo_extract_invoice_document` take the same product decision (`InboxProductDecision`) when a vendor is chosen and the line entity has `ocrMemory`. The inbox renders it in its `product` block (`InboxLineMatcher`), the MCP in its review states (`OcrLineReview`). Order of evaluation, first rule that applies wins:

| # | Condition | Decision | Inbox `product` | MCP `product` decision |
|---|-----------|----------|-----------------|------------------------|
| 1 | The identical normalized text was booked to exactly one product | `HISTORY` | `linked`, `matchedBy: history` | `auto_matched`, `matchedBy: history` |
| 2 | Exactly one catalog product has the same normalized name | `EXACT` | `linked`, `matchedBy: exact` | `auto_matched`, `matchedBy: exact` |
| 3 | Identical history is EMPTY and the vendor booked exactly one product for a near text (see *History by proximity*) | `HISTORY_SIMILAR` | `linked`, `matchedBy: history` + `historyMatch: "similar"` | `auto_matched`, `matchedBy: history` + `historyMatch: "similar"` |
| 3b | Same, with several products for near texts | `HISTORY_CHOICE` | `ambiguous`, the booked products as candidates | `none`, `candidatesFrom: "history"`, `historyMatch: "similar"` |
| 4 | Best catalog candidate at 70 % or more of whole-string similarity AND the number guard accepts it | `SUGGESTED` | `linked`, `matchedBy: suggested`, `similarity`, preselected and collapsed ("Elegido por Copilot") | `suggested`, `matchedBy: suggested`, `similarityPercent`, blocking |
| 4b | Same candidate, but the number guard says the numbers or codes differ | `DOUBTFUL` | `ambiguous`, candidates listed, nothing chosen | `none`, candidates listed |
| 5 | Best candidate from 50 % to under 70 % | `DOUBTFUL` | `ambiguous` ("Elige uno") | `none`, candidates listed |
| 6 | The identical text was booked to several products | `HISTORY_CHOICE` | `ambiguous`, the booked products as candidates | `none`, `candidatesFrom: "history"` |
| 7 | Ranking found NO candidate from 50 % and exactly one catalog product is a typo of the text (see *Typo fallback*) | `TYPO` | `linked`, `matchedBy: suggested`, no percentage | `suggested`, `matchedBy: "typo"`, no `similarityPercent`, blocking |
| 8 | Nothing | `NEW` | `new` | `none`, no candidates |

Rows 3 and 3b come before row 4 because what the vendor really bought beats a catalog suggestion. Row 6 comes after rows 4 and 5 on purpose: several products for the identical text only decide when the catalog offers nothing. Nothing links by similarity alone: the 70 % rows are always a suggestion the user can replace, which is why the MCP keeps them blocking (see the channel divergence note in `neo-headless.md` section 4.12.9).

**Floors.** The UI ranking (`InboxProductRanking`) keeps candidates from 50 % of whole-string similarity (inclusive: a candidate at exactly 50.0 is now listed as `DOUBTFUL`, because the search feeding it is no longer gated at 50). The search itself is asked for scores over 39 (`TYPO_FEED_MIN_SIMILARITY = "39"`, a strict `>` gate, so 40.0 passes) for the typo rule; it is the ranking that applies the 50 floor, so nothing under 50 % is ever listed. The one-argument `productCandidates` (the legacy catalog policy without memory) keeps its own floor of 50.

**MCP without `vendor_id` (QA CP-13).** The vendor review suggests a vendor when exactly one vendor has the same normalized name as the printed one (`matchedBy: exact`). In that single case, and only for entities with memory, the MCP applies the same shared decision with that vendor's id and marks EVERY product decision of the document `basedOnSuggestedVendor: true`, as the tax decisions already are (the whole product block is provisional until the user accepts the vendor and the agent calls again with `vendor_id`, which recomputes it without the flag). A `contains` suggestion, several candidates, no suggestion or an entity without memory keep the legacy catalog policy; a call with `vendor_id` applies the shared decision directly. The Invoice Inbox has its own vendor flow and is not affected. The `batchTemplate` then carries the placeholder `{product of line N: call again with vendor_id once the user chose the vendor}` instead of a literal product id (as for taxes); with a chosen vendor the ids stay literal. The legacy policy (`OcrProductMatch.classify`) is: a unique same-name product, else one candidate whose search score is 90 or more (behind the number guard), else only a suggestion. The earlier 85 % plus 10-point gap rule and the edit-distance rule of the dormant three-argument `classify` no longer exist; the edit-distance idea lives on, with a budget of exactly 1, in `InboxProductTypo`.

**Accent folding (opt-in).** `SimSearch` folds accents (`foldAccents`, so "Cérveza" scores like "Cerveza") only when asked: the webhook parameter and the Java overloads default to off, which leaves the SQL and the `upper(col)` trigram indexes serving every other caller exactly as before. Only the OCR product search (`PurchaseInvoiceOcrProductSearch`) opts in. The folded form compares `upper(translate(col, ...))`, which the `upper(col)` indexes cannot serve, so on a large product table it needs a matching expression index (follow-up ticket, see open points). The `etcotp_sim_search` fallback path never folds.

**Number guard on the 70 % preselection (QA CP-9/CP-10).** The best catalog candidate from 70 % is not preselected when its numbers or codes differ from the line (`InboxNumberGuard.compatible`); it becomes the "choose one" case with the candidates listed (row 4b). After normalizing both texts (case and accents), the candidate is blocked when:

- the tokens that mix letters and digits (`a4`, `500ml`, `j629`) differ as a multiset; a code on ONE side only counts as a difference ("etiquetas 500ml" against "etiquetas"); or
- BOTH sides have digit-only tokens and those differ as a multiset ("74 x 76" against "76 x 76"; `0,5` is the tokens `0` and `5`); or
- BOTH sides have single-letter tokens and those differ ("talla m" against "talla l").

A plain number or single letter on one side only ("cerveza pack 12" against "cerveza") does NOT block: the other text just does not state it. Known false positives, accepted as the conservative direction: "0,5" against "0,50" (different digit tokens) and "500ml" against "500 ml" (a code on one side only). Exact name, history (identical or by proximity) and the typo rule are untouched; the same helper also guards the legacy MCP 90 % auto-match, which falls back to `suggested`.

**Typo fallback.** Only when the ranking returned no candidate (nothing from 50 %) and the identical history does not hold several products, exactly one catalog product that is a single edit away from the printed text (optimal string alignment, a transposition counts 1; at least 5 characters, or 4 when the one edit is a swap of two adjacent letters ("Agau" for "Agua"; a transposition rarely yields another real word, 0.01-0.3 % false suggestions on a dictionary simulation against 0.4-7.9 % for 5-letter any-edit); same numbers, same single-letter tokens, same n-tildes; accents and case ignored; two edits never qualify) is proposed as a suggestion, never an automatic link: the inbox shows it preselected as `linked` / `matchedBy: suggested` without a percentage, the MCP as `suggested` with `matchedBy: "typo"` and no `similarityPercent`. It reads the search's unfiltered candidates (see *Floors*). The rule lives in `InboxProductTypo`; the dormant three-argument `OcrProductMatch.classify` that carried an earlier version of it was removed.

### History by proximity

 The identical-text history needs the normalized texts to be equal, so "Alquiler equipo de medida (13 días)" booked last month did not help with "(30 días)" this month (and the catalog search compares against product names, so it found nothing either). When the identical-text history is empty for a line, the vendor's booked texts are also compared by proximity (`InboxHistoryProximity`):

1. **Mask period noise** on both sides: a number directly followed by a time unit (`día(s)`, `mes(es)`, `semana(s)`, `año(s)`) becomes `#` and the unit stays ("(13 dias)" gives "(# dias)"). Month names, years such as "2026", standalone numbers and alphanumeric codes are not masked.
2. **Strict threshold:** the masked texts must be at least 90 % similar (`InboxHistoryProximity.MIN_PERCENT`, the pg_trgm measure the catalog search uses, compared in integers so exactly 90 qualifies).
3. **Guards:** the multiset of code tokens (letters and digits mixed, "p1", "j629") and the remaining standalone numbers must be identical on both sides. That is what keeps "Término de potencia P1" vs "P2", "lote J629" vs "J630", "lote 12" vs "13" and "enero" vs "febrero 2026" apart, which a plain threshold cannot do (the trigram similarity of those pairs is 78 to 87 %).

The qualifying history lines are grouped by product (most frequent first, then most recent, at most 3): exactly one product links like an identical-text history (`matchedBy: history`, the user can change it); several are a choice listing them. The place of this step in the order is rows 3 and 3b of *Shared product decision*. Scope: same population and filters as the identical history (vendor-scoped, completed or closed purchase invoices, active lines and products, session client and readable organizations, entities with `ocrMemory` only), asked only for the lines whose identical-text history is empty and only when a vendor is known. Cost: one vendor-scoped query per document reads the vendor's 2000 most recently invoiced distinct normalized texts (`PurchaseInvoiceProductHistory.MAX_PROXIMITY_TEXTS`) and the comparison runs in Java, at most `lines x 2000` trigram comparisons; older texts are not considered. Both channels mark it with the additive `historyMatch: "similar"`: the inbox puts it on `product` ONLY for a link (`HISTORY_SIMILAR`; an identical-text history link and a several-product choice carry no key), the MCP also on the several-product choice. The review shows the origin next to the product, like "Coincidencia exacta": "· Según compras anteriores" (identical text, `matchedBy: history`) and "· Similar a compras anteriores" (`historyMatch: similar`); en_US reads "Based on previous purchases" and "Similar to previous purchases", es_ES and es_AR carry the Spanish texts; the keys are `invoiceInboxReviewProductMatchHistory` and `invoiceInboxReviewProductMatchHistorySimilar`. A product the user changes turns `manual` and the server drops `historyMatch`.

## Implementation

1. **Schema Forge Core.** Accept the optional property in the decisions schema and carry it through `resolve-curated.js`, `generate-contract.js` and `push-to-neo.js`. Entity-level `namedFilters` already follows that route into `ETGO_SF_ENTITY`. Persist the nullable `ETGO_SF_ENTITY.OCR_MEMORY_COLUMN_ID` reference to `AD_COLUMN`. Resolve the column within the entity's table, validate that it is writable text and clear the persisted mapping when the option is removed.
2. **GO and module dictionary.** Define the internal text column on `C_InvoiceLine`. Keep it outside generic API reads and writes and omit a visible `AD_Field`. Resolve the configured column through metadata before using it in persistence or queries. Review text size and normalization against the extraction limits.
3. **Save during Invoice Inbox confirmation.** `InvoiceInboxWorkStore.storeExtracted` already retains `extracted_data`. `InvoiceInboxApply` can edit line descriptions, remove OCR lines and add manual lines. Trace the relationship between the original extraction index and the reviewed line identity before choosing the join. Use stable identity and leave manual lines without source memory. If the index can be reused after removal, carry explicit immutable OCR provenance. `InvoiceInboxConfirmWork.createInvoice` builds NEO operations from the reviewed lines. Verify how to write the source text through an internal path before completion, in the same transaction, with rollback on failure. Keep the value out of the editable line payload.
4. **Read from GO during matching.** Compare the current GO and functional `origin/develop` bases against Valentín's preserved branches to identify the minimal changes to port. In Valentín's GO branch, `PurchaseInvoiceProductHistory` reads historical invoice descriptions, and `InboxLineMatcher` applies the result. Adapt that lookup to the configured source-text column and preserve supplier, tenant, completed or closed purchase invoice and active product eligibility. Normalize the current OCR text and stored text consistently. Auto-assign by history only when eligible entries resolve to one product. Otherwise continue through the catalog matcher and leave ambiguous catalog results for review.
5. **Package and integrate.** Agree the Core working branch from its current `origin/develop`, preserving Valentín's existing branch. Once Core checks pass, push the working branch and open its PR toward `develop`. Consume the version published by `.github/workflows/publish-preview.yml` in the functional repo and regenerate the purchase invoice configuration against the GO schema in the isolated environment. Run the integration checks with that preview. The official release follows the existing Core release workflow. Retain Toolpack at the `etendo-ai` branch for the integration run. Opening a Toolpack PR is outside this plan.

## Verification

Initial local verification used
`0.3.142-preview.feature-ETP-6364-ocr-memory.20261204131159.c6094f4`. The worktree then
updated to `develop` and kept its official `0.3.148` packages.
With the official CLI, `make regen ONLY=purchase-invoice FROM_CACHE=1` produced only the
backend OCR memory registration and its contract metadata changes. The cache retains the
baseline query results and adds the internal AD column to the purchase invoice metadata.
The generated UI files match the baseline. The offline check reproduced all three XML files
against the predicted canonical snapshot. That check does not validate a live database export.

From `tools/app-shell`, the affected suites passed with the published dependencies:

- `npm run test:vitest -- src/windows/custom/invoice-inbox src/windows/custom/purchase-invoice --maxWorkers=3 --testTimeout=30000`
  passed 1,135 tests in 35 files, including the linked history result.
- `node --test src/windows/custom/invoice-inbox/__tests__/*.test.js` passed 357 tests.

The purchase invoice pipeline validator reported zero blockers against the predicted canonical
snapshot and one existing warning about property-path field visibility. Live exported NEO
configuration and the complete two-invoice journey require separate verification.

- Core tests cover a valid mapping, missing or invalid columns, columns on the wrong table, entity configuration omitted and clearing a previous mapping on regeneration.
- GO tests cover source text surviving a description edit, source text attached to the right line after removal or manual additions, rollback on confirmation failure and omission from generic UI and API surfaces.
- Matching tests cover conflicting history, different suppliers and clients, inactive products, non-eligible documents and empty memory. Check the existing catalog behavior, including exact-first ranking, whole-string similarity and unique typo candidates, with the selected Toolpack revision.
- In the isolated Invoice Inbox, upload a first supplier invoice, edit its description and select a product, then confirm it. Upload another invoice from the same supplier with the same original OCR text. Verify the product is selected from history while the first invoice displays the edited description and the memory value remains internal.

## Open points

| # | Point | Note |
|---|-------|------|
| 1 | Folded expression index | Accent-folded search bypasses the `upper(col)` trigram indexes; a large product table needs a GIN expression index on `upper(translate(col, ...))`. Follow-up ticket, not part of this change |
| 2 | Bare product codes such as `SK-001` are not searched | Reported open point; the OCR product search ranks by the product name, so a code printed alone is not matched. Not verified in code by the docs pass |
| 3 | QA CP-8 | A candidate at 70 % or more being preselected is the documented rule (row 4), not a defect |
| 4 | Known number guard false positives | "0,5" against "0,50" and "500ml" against "500 ml" fall to "choose one" (see *Number guard*) |
