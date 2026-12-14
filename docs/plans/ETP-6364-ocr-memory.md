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
