# Tax Category

## Intent
Define reusable tax-category records that group related tax-rate definitions under a named category, so that transactional documents can reference a category rather than individual rates.

## What this window should allow
The window is **read-only** (ETP-6759, `window.readOnly: true`): users can list and view tax categories but cannot create, edit or delete them, neither in the UI nor through NEO (REST, batch, MCP). Tax categories are provisioned outside this window (setup dataset and data-fixes). The form shows:

- the tax-category name
- an optional description
- whether the category is the system default
- the tax type (enum)
- the transaction type (enum)
- the rate type (enum)
- whether the category is SII-declarable (`SII declarable` / `aeatsiiDeclarable`)

## Interaction model
- **Route:** `/tax-category` and `/tax-category/:recordId`.
- **Visibility:** visible from the `Taxes` (Impuestos) group in `tools/app-shell/src/menu.json` (window ID `138`, ETP-6380). Breadcrumb `Impuestos / Categoría de impuesto` (`window.breadcrumb: "Taxes / Tax Category"`).
- **Implementation type:** generated window loaded through `tools/app-shell/src/windows/registry.js`.
- **Window shape:** single-entity window (`taxCategory`) with no child entities and no declared process endpoints. The AD `translation` tab is excluded (`entities.translation.exclude: true`), so there is no secondary tab.
- **Read-only:** `window.readOnly: true` sets `readOnly` on `windowMeta` and on `api.window`; `ListView`/`DetailView` read it as `windowReadOnly`, so every form field is locked and no Save action is shown.
- **Screen chrome:** print and the generic More menu are hidden (`hidePrint: true`, `hideMoreMenu: true`). The list toolbar hides the generic Create/New button (`hideCreate: true`) and the Delete affordance is hidden in both the list-row hover actions and the detail toolbar (`hideDeleteButton: true`), with delete also disabled at the contract/API level (`hideDelete: true`).

## Reactive behavior and dependencies
This is a standalone definition window. No parent/child behavior is visible in the current implementation. The visible fields are independent — changing one does not trigger callouts or defaults on others.

The `default` boolean marks one category as the system-wide default for new documents. Only one category should carry this flag in practice, but no UI-level guard enforces uniqueness; enforcement happens at the database or application layer.

## Gap assessment
- The window captures category classification inputs, but the current evidence does not show how tax types, transaction types, and rate types feed into downstream documents or tax-calculation logic.
- No validation rules are visible that prevent invalid combinations of tax type, transaction type, and rate type.
- The SII-declarable flag links to the Spanish e-invoicing submission system, but no in-app guidance is shown for when to set it.

## Manual verification
1. Open `/tax-category` from the Impuestos menu and confirm the list view loads.
2. Confirm the list shows the `Name` and `Default` columns.
3. Open `/tax-category/<recordId>` and confirm the form exposes: `Name`, `Description`, `Default`, `Tax type`, `Transaction type`, `Rate type`, and `SII declarable`, all read-only, with no Save button.
4. Confirm the list toolbar does NOT show a Create/New (`+`) button.
5. Hover a list row and confirm the Delete (trash) icon is NOT present in the row quick actions.
6. Open `/tax-category/<recordId>` and confirm the detail toolbar does NOT show a Delete button.
7. Confirm print and More actions are not present in the detail view chrome.
8. Confirm a `POST`, `PUT` or `PATCH` to `/sws/neo/tax-category/taxCategory` answers `405` while `GET` works.

## Create/Delete disabled — ETP-4464

Applied the same combo used on the `tax` window to Tax Category:

- `window.hideCreate: true` — removes the Create/New button from the list toolbar.
- `window.hideDeleteButton: true` — hides the Delete button/icon in BOTH the detail toolbar (`DetailView.jsx`) and the list-row hover actions (`RowQuickActions.jsx`, via `DataTable`'s `rowQuickActions.hideDeleteButton`), for every record regardless of status.
- `window.hideDelete: true` — disables the CRUD delete capability at the contract/API level (defense in depth).

Generator support ships in `@etendo-ai/schema-forge-cli@0.3.6` (already installed). Regenerated via `make regen ONLY=tax-category SKIP_EXTRACT=1`. `artifacts/tax-category/generated/web/tax-category/TaxCategoryPage.jsx` now emits `hideCreate` and `hideDeleteButton` on `ListView`, `rowQuickActions={{"hideDeleteButton":true}}` on the list table, and `hideDeleteButton` on `DetailView`; `contract.json` exposes `apiPrediction.crud.taxCategory.delete: false`. `sf-validate-pipeline --scope=tax-category` reports 0 violations.

## Public API — read-only `tax-category` — ETP-6174

The public API publishes the window as `GET`/`LIST` only (`/api/v1/tax-category`), declared with
`entities.taxCategory.publicApi.readOnly: true` in `decisions.json`. The window's category
(`configuration`) is excluded by default; the window is published because it is listed in the
generator's V1 allowlist. Every field is read-only (`out`); a write answers `404`. `tax.tax_category`
links here.

The window itself is unchanged: entity-level `publicApi` only affects the public API manifest.
Contract: `docs/public-api.md` §3.

## Read-only window — ETP-6759

User decision: Tax Category is a view-only window in Etendo GO. `decisions.json` adds
`window.readOnly: true` on top of the existing `hideCreate`/`hideDelete`/`hideDeleteButton`.

- **UI:** the contract carries `frontendContract.window.readOnly`, `apiPrediction.window.readOnly`
  and `windowMeta.readOnly`; `ListView` and `DetailView` read it as `windowReadOnly`, so the form
  fields are locked and Save is not offered. Create and Delete stay hidden as before.
- **NEO:** `apiPrediction.crud.taxCategory` is now `get`/`getById` only (`post`, `put`, `patch`
  and `delete` false). After the push, `ETGO_SF_ENTITY` has `ISPOST`/`ISPUT`/`ISPATCH`/`ISDELETE`
  = `N` for both entities of the spec (`taxCategory` and the excluded `translation`), so a write
  answers `405` on REST, batch and MCP, and MCP stops advertising it. Precedence rules:
  `docs/agentic-validation/agentic-write-exposure-criteria.md`.
- **Dependencies:** nothing in GO writes tax categories through this spec. The product window,
  the contact billing preferences, the OCR product resolver, the product import and the Tax
  Report pick tax categories through selectors and lookups (reads only); the tax-category
  data-fixes (`R50`, `R53`) write with SQL, not through NEO.

The push needs `./gradlew export.database` in the Etendo root to survive a rebuild.
