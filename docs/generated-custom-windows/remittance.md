# Remittance

"Remesas" in Spanish. Epic ETP-3504; this guide covers ETP-6148 (SEPA remittances foundation).
Backend: `com.etendoerp.go`, the remittance handlers bound by `@NeoExtension(spec = "remittance", …)`
and the feature flag `sepa-remittances` (`docs/feature-flags.md`).

## Intent

A remittance groups customer collections (SEPA CORE direct debit) or vendor payments (SEPA credit
transfer) that the company sends to its bank in one file. The window reuses the Classic remittance
model and processes of `org.openbravo.module.remittance` (REM): AD window "Remittance"
(`FF8080812E71F7C7012E71FD0499001B`), header tab `REM_Remittance`, lines tab `REM_RemittanceLine`.

The design rule is to reuse the Classic columns and add as little as possible. Etendo GO adds no
column to the remittance tables. The status is the remittance module's own column
`REM_REMITTANCE.REMITTANCE_STATUS` (AD column `Remittance_Status`, DAL property `remittanceStatus`).
It was added in ETP-6148 on `feature/ETP-6148` of `org.openbravo.module.remittance` and is set by
REM's own processes. The module version is bumped when the module is published, not in the feature
branch. `com.etendoerp.go`'s `module.remittance` floor is raised to that version in the same
release. The full order is the `release-order` item of `flags-registry.json`.

This task ships the list, the header form and the read-only lines, with the status that REM's
processes maintain. Lines are added only through «Seleccionar desde factura» (see below).

Not in this task:
- selecting payments or orders into a remittance;
- returns (the Classic buttons are hidden; confirming and reactivating are Etendo GO actions, see
  «Confirmar» / «Reactivar» below; ETP-6247 added confirming with settlement and the SEPA XML file,
  see «Confirmar» y fichero SEPA);
- the structured address.

## Access gate

The window is behind the per-account flag `sepa-remittances`, published to the SPA as the
capability `sepaRemittances` (`SEPA_REMITTANCES_CAPABILITY` in `lib/capabilityVisibility.js`):

| Axis | Source | Where it is checked |
|---|---|---|
| Rollout (per account) | `capabilities.sepaRemittances` from `SFWindowAccessMap`, the backend evaluation of the flag | menu entry `capability`, route guard `windows/custom/remittance/index.jsx` |
| Role | `windowAccess['FF8080812E71F7C7012E71FD0499001B']` | menu entry `accessWindowId`, route guard |
| API | the remittance handlers | `403 feature_disabled` with the flag off, on REST, batch and MCP |

The Financiero role template gets the window through `TemplateRoleWindowAccess`.

Wiring:
- **Menu** (`menu.json`): group Treasury (Tesorería), right after Pago (`payment-out`): Cobro,
  Pago, Remesas, Cuentas, Condiciones de pago, Informes. It sat first in Finanzas until ETP-6247
  moved it next to the other treasury entries (ETP-6389 had created Tesorería). The breadcrumb
  follows (`window.breadcrumb: "Treasury / Remittance"` in `decisions.json`, as payment-in/out).
  Item `remittance`, label `Remittance` (menu label «Remesas» in Spanish),
  `accessWindowId: "FF8080812E71F7C7012E71FD0499001B"`, `capability: "sepaRemittances"`. The
  sidebar shows it only when both are granted. The reviewed navigation baseline
  (`windows/__tests__/navigationExpectations.js`) lists it with the same two gates.
- **Registry** (`windows/registry.js`): `customLoaders.remittance` loads the route guard, so
  `sf-validate-pipeline` F3 is satisfied.
- **Route guard** (`windows/custom/remittance/index.jsx`, `RemittanceRoute`): a copy of the
  invoice-inbox guard. It shows `ListProgressBar` (`data-testid="remittance-access-loading"`)
  while the access maps load (`accessLoaded === false`). It shows `AccessDeniedMessage` when the
  capability is missing or the window tier is `none`; that screen does not reveal whether the
  feature exists. Otherwise it mounts the generated window
  (`@generated/remittance/generated/web/remittance/index.jsx`). The generated page still applies
  its own `useWindowAccess` check (read-only tier, `WindowAccessGuard`).

## Data architecture

- NEO spec `remittance` (`artifacts/remittance/decisions.json`, `category: "finance"`, default
  layout), registered in `cli/config/regen-windows.json`. Agent prompt:
  `agent-prompts/remittance/spec.md`.
- Entity `remittance` (header, `REM_Remittance`): every method.
- Entity `lines` (`REM_RemittanceLine`): `methods: ["GET", "GETBYID"]` and `readOnly: true`. Create,
  update and delete answer 405, from NEO and from the lines handler.
- Tabs `Bank Instructions`, `Settled` and `Protested` are `exclude: true`, so their
  `ETGO_SF_ENTITY` rows have `ISINCLUDED = 'N'`. The window has no Accounting tab.
- `discardPatterns: ["EM_*"]`. No remittance field is an exception: the status is a REM column, not an `EM_*` one.

### List

| Order | Key | Column | Label (es_ES) | Notes |
|---|---|---|---|---|
| 1 | `documentNo` | `DocumentNo` | Nº documento | first column, by user decision (2026-11-06); no `columnWidth`: a title-only `multiField`, so its width is the 224px string basis; bold: `multiField: {parts: [{field: "documentNo"}]}` (a title-only composite column, so the title renders bold with no core change); `searchable: true` (validator rule F18 requires it for the sort part), so the number is also found by the list quick search. Sort key and advanced filter are unchanged (`ListView.expandMultiFieldColumns`) |
| 2 | `name` | `Name` | Nombre | `columnWidth: 200`, `display: "singleLine"` |
| 3 | `remittanceType` | `REM_Remittance_Type_ID` | Tipo de remesa | its name ("Remesa de cobro" / "Remesa de pago") gives both the direction and the SEPA scheme; `columnWidth: 240`, `display: "singleLine"` |
| 4 | `financialAccount` | `FIN_Financial_Account_ID` | Cuenta | `grow: true`, absorbs the leftover width (product-owner decision 2026-12-01; it replaces the 2026-11-06 choice of Nombre, so the account identifier stays on one line), `display: "singleLine"` |
| 5 | `transactionDate` | `Datetrx` | Fecha | `columnWidth: 120` (minWidth); default order `transactionDate desc` |
| 6 | `dueDate` | `Duedate` | Fecha esperada | `columnWidth: 120` (minWidth) |
| 7 | `remittanceStatus` | `Remittance_Status` | Estado | `columnType: "status"`, `columnWidth: 170` (minWidth) |
| 8 | `etgoLineCount` | `EM_Etgo_Line_Count` | Documentos | ETP-6148 CP-8: stored computed column of com.etendoerp.go (`Computation_Mode` S, `Refresh_Mode` S), the number of lines; 0 when none; `columnWidth: 110` (minWidth) |
| 9 | `etgoTotalAmt` | `EM_Etgo_Total_Amt` | Total | ETP-6148 CP-8: stored computed column, the sum of the lines' `Amount`; 0 when none. `columnType: "amount"` (the grid's amount cell, `formatCurrency`), `columnWidth: 120` (minWidth), `summable: false` (a total of remittances that mix collections and payments means nothing). No currency column on `REM_Remittance`: the cell falls back to the session currency (`resolveRowCurrency`, step 4); the account currency is part of the currency decision on hold |

**CP-8 columns in the AD cache.** After `update.database` the two columns were added to the AD cache by
hand (no re-extract): their rows, read from the DB, in the three remittance-window queries of
`cli/cache/ad-snapshot/` (`d68e740d…` columns without an AD_Field, `e2ccbb82…`, `8f0fec65…`), with the
version checksums recomputed by the CLI's `ad-cache.js` (`upsertVersion`). Then
`make regen ONLY=remittance FROM_CACHE=1` and `npx sf-push-neo remittance`; `./gradlew export.database` makes the
new `ETGO_SF_FIELD` rows and the agent prompt durable.

Column order and widths are a user decision (2026-11-06, Holded-inspired). Order reviewed 2026-12-09: Estado sits before Documentos and Total.
- A plain list gives exactly one column the leftover width (`withImplicitGrowColumn`,
  `lib/linesColumnWidth.js`). Undeclared, that was the first descriptive non-code column,
  `remittanceType`: it grew to about 520px while the account was cut at its 192px selector default.
- `grow` on `financialAccount` (Cuenta) makes it the absorber. `columnWidth` is emitted as the column's `minWidth` in `RemittanceTable.jsx`: Fecha 120, Fecha esperada 120, Estado 170, Documentos 110, Total 120, Nombre 200, Tipo 240; Nº documento declares none (224px string basis).
- **Single-line cells (ETP-6516).** Nombre, Tipo de remesa and Cuenta declare `display: "singleLine"` in `decisions.json`: the cell stays on one line with an ellipsis, and the tooltip shows only when the text is actually clipped. The default cell (the 30-character wrap and the 200px cap of non-`grow` columns in `renderDefaultCell`, `DataTable.cellRenderers.jsx`) applies only to columns without it.

Every column is a real AD column, so it sorts and filters on the server. Labels come from
`window.labelOverrides` (`es_ES`, `es_AR`, `en_US`).

**Row menu (⋮).** Each row's menu has ONE «Cambiar estado» entry (clock icon) whose submenu replaces the
menu in place (ETP-6516: «‹ Atrás», «Seleccionar estado», declared per action with `submenuTitleKey: 'selectStatus'`; the current status checked) and lists the flow's statuses as chips (the detail's standard `DocumentStatusPill`: same 14px text, padding, radius and tone icon as every window's header chip and as the plain pill of the other statuses, so the chip does not change size between PR/SB and CT), labelled and toned like the status chip:
Pendiente de envío (`PR`), Enviada al banco (`SB`), Cobrada (`CT`) — «Pagada» (`PT`) on a payment row
(`RemittanceFlowChip`, which reads the row's direction). The steps are the header selector's own
(`remittanceStatusFlow.js`): from `PR` → «Enviada al banco» (`RemittanceSentDialog`) and «Cobrada/Pagada»
(`RemittanceCollectDialog`); from `SB` → «Pendiente de envío» (`RemittancePendingSendDialog`, the way back)
and «Cobrada/Pagada». The current status stays listed (dimmed, with a check), never hidden. The entry is hidden on a row
with no transition (`PE`, `CT`, `PT`, `CP`, `PP`, `AN`). Visibility reads the three process overrides' own
`displayLogicRaw` on the row, so the grid and the detail cannot drift. «Devolver» and «Reactivar» are not in
the row menu.

Below it, **«Descargar fichero»** (download icon) is offered on a confirmed row (`PR`, `SB`, `CT`, `PT`,
`CP`, `PP`; not `PE`, which has no file yet, nor `AN`). It reuses the detail button's download,
`downloadRemittanceFileNotifying` in `remittanceFileApi.js`: the read-only `downloadFile` action generates the
file on the fly (nothing is attached to the remittance, like Classic). It only downloads: nothing opens. A file
that still carries returned receipts adds an informative toast (`remittanceFileIncludesReturnedLines`), and a
refusal toasts the translated `remittanceFileDownloadError`.

The shared `RowQuickActions` kebab gained generic, backwards-compatible **submenu** support: a `menuActions`
entry with `submenu: [{ key, label | labelKey, content?, selected?, disabled?, onClick }]` renders as a row with a
chevron that drills in place (Back / title / items, current one checked; Esc, ←, Back return); `content` replaces the text (here a `StatusTag` chip), a `disabled` item is dimmed and not
clickable, and a click closes the kebab and calls `item.onClick({ row, ... })`. Entries without `submenu`
are unchanged. The route (`tools/app-shell/src/windows/custom/remittance/index.jsx`) passes `menuActions`
as a function of the row (the existing function form), keeps the open step, hands the row to the dialog as
its `record` and refreshes the grid through `refreshTrigger` when the dialog finishes. It re-states
`decisions.window.rowQuickActions` (duplicate and email hidden) because the props it passes replace the
generated page's `rowQuickActions` as a whole. No `decisions.json` change was needed.

**Tabs «Todas / Cobros / Pagos».** `window.subsetFilters`, the segmented control above the list:

| Tab (key) | es_ES / en_US | Criteria |
|---|---|---|
| `remittanceTabAll` | Todas / All | none (default) |
| `remittanceTabCollections` | Cobros / Collections | `remittanceType$paymentMethod$payinAllow equals true` |
| `remittanceTabPayments` | Pagos / Payments | `remittanceType$paymentMethod$payoutAllow equals true` |

- `REM_Remittance` has no direction column; the direction is the remittance type's payment method.
  No new column is added.
- NEO passes `criteria` through to core's `AdvancedQueryBuilder`, which resolves the two-step `$`
  path into joins. developer-1 confirmed this by reading the code; the live check is still pending.
- The value is a real boolean `true`. NEO's `Y`/`N` rewrite does not resolve dotted paths.
- A Classic payment method with both directions on would make its remittances show under both
  tabs. The provisioned SEPA methods have one direction each.

### Header form

**Layout (round 3, user decision):** `window.noHeaderBorder: true`, the option Sales Invoice
declares. DetailView drops its default rounded, bordered card around the header fields, so they
sit flush on the page between the blue status banner and the Líneas tab. The banner is unchanged.

| Key | Visibility | Notes |
|---|---|---|
| `financialAccount` | editable, required | first editable field (after `documentNo`). The handler's selector offers active Bank accounts **in euros** (ETP-6247: SEPA remittances are EUR only) with the remittance payment methods linked (Bank accounts in euros get them when created; there is no «Admite remesas» switch). Accounts without a valid IBAN are offered too, with a «Sin IBAN» badge (`optionBadge`); their IBAN is entered in «Datos para el fichero SEPA». A header write with another account is refused with 422: `ETGO_RemittanceAccountNotBank`, `ETGO_RemittanceAccountNotEur` (not in euros), `ETGO_RemittanceAccountIbanRequired` or `ETGO_RemittanceAccountNotAllowed` (no remittance methods: an account created before the feature or with the flag off; no backfill), mapped in `backendErrors.js` |
| `remittanceType` | editable, required | `dependsOn: { field: "financialAccount", filterKey: "FIN_Financial_Account_ID" }`. The selector request carries the chosen account, and the handler only offers the types whose payment method is linked to it |
| `dueDate` | editable, required | the date the bank charges or credits the remittance. `"minDate": "today"`: the picker disables past days, and a typed past date is refused with «La fecha no puede ser anterior a hoy.» (`fieldMinDateError`); the save is blocked too. Only a new value is checked, so a saved remittance with a past date still opens. The backend refuses the same with 422 `ETGO_RemittanceDueDatePast`, translated through `backendErrors.js` (`backendError.remittanceDueDatePast`) |
| `name` | editable, required (asterisk, ETP-6516) | starts empty; the suggestion («Cobros diciembre 2026») is the grey placeholder (see «New remittance defaults»); left empty it still counts as filled, because the server stores the suggestion on create. At most 60 characters, checked by the handler. The AD field has no read-only logic, so `decisions.json` adds `readOnlyLogic: "@Processed@='Y'"`, the same lock as the other header fields; the handler already refuses the edit (422 `ETGO_RemittanceProcessedNotEditable`) |
| `transactionDate` | readOnly | mandatory. `NeoMandatoryDefaultsService` injects the AD default `@#Date@` on create |
| `documentNo` | readOnly, first field | «Nº documento», from the `REM_REM` document type sequence |
| `remittanceStatus` | readOnly, `form: false` | set by REM's processes, never written by the user. Not a form field: the header shows it only as the top-bar status pill (`statusField`, auto-detected by the generator from the entity fields, so it does not need the form). It is still served by NEO and shown as the list column |
| `documentType` | system | `C_Doctype_ID`, the client's `REM_REM` document type (AD default or handler) |
| `processed` | readOnly, `form: false` | stays in the payload because every editable header field has `readOnlyLogic` `@Processed@='Y'` (`financialAccount`, `remittanceType` and `dueDate` from the AD, `name` from `decisions.json`) |

Discarded: `chargedate` (discount date), `singlePayment`, `payment`, `posted`, and the Classic
buttons `selectpayments`, `createLinesFrom`, `getFile`, `processRemittance` and
`selectInvoicesAndOrders`. A discarded field has `ISINCLUDED = 'N'`, so NEO and MCP answer 404 for
its action. `processOverrides` also excludes those buttons from the detail view, so the generated
`processes` array is empty. Print, Send document, and the Duplicate / Email row actions are off.
`summaryFields: []` stops the summary strip from repeating the read-only fields.

### Lines (no add; «A remesar» editable and delete while pending)

| Order | Key | Column | Label (es_ES) |
|---|---|---|---|
| 1 | `invoiceDocumentNo` | path `paymentScheduleDetail.invoicePaymentSchedule.invoice.documentNo` | Factura (`grow: true`) |
| 2 | `invoiceDate` | path `….invoice.invoiceDate` (`yyyy-MM-dd`) | Fecha factura |
| 3 | `dueDate` | path `paymentScheduleDetail.invoicePaymentSchedule.expectedDate` (`yyyy-MM-dd`) | Vencimiento |
| 4 | `businessPartner` | path `paymentScheduleDetail.businessPartner` (FK, shown as its identifier) | Cliente |
| 5 | `status` | Classic path `payment.status` | Estado del recibo (status badge) |
| 6 | `invoiceGrandTotal` | path `….invoice.grandTotalAmount` | Total factura (line currency) |
| 7 | `dueOutstanding` | path `paymentScheduleDetail.amount` | Pendiente: what is still free on THIS due, the same value as the picker dialog's maximum (line currency). ETP-6247: it replaced `invoiceOutstanding` (the whole invoice's outstanding, wrong for an invoice with several dues), which is no longer a grid column. ETP-6247 CP-45: computed by the backend per status, see «Pendiente of the lines» below |
| 8 | `amount` | `Amount` | A remesar (line currency) |

**Dates (ETP-6247).** Every `type: 'date'` cell of an inline lines grid (this one and every other window's) renders as dd/mm/yyyy (2-digit day and month, locale-aware) through `formatCalendarDate` in `InlineLinesPanel.renderDateCell`, so the day never shifts with the timezone.

ETP-6516: the order above is the current one (`gridOrder` in `decisions.json`): «Estado del recibo» sits before the money columns. **Deviation from Figma, product-owner decision (2026-12-02):** Figma keeps «Total factura» last, but the lines footer «Total» row sums «A remesar» (not the invoice total), so «A remesar» is the LAST column and the footer amount sits under it. `RemittanceBottomPanel` insets that amount to the «A remesar» number: 12px cell padding + 48px grid spacer when read-only (the trailing amount takes the action slot's place), and 36px input chrome (3px cell padding + 1px border + `pr-8` clearing the reset icon) + 158px action slot + 48px spacer while editable.

The column set is a user decision (2026-11-06).
- **Factura, Fecha factura, Vencimiento, Cliente, Total factura and Pendiente are property-path fields** (`propertyPath` in `decisions.json`,
  see `docs/decisions-reference.md`). They are declared only in decisions, with no REM column.
  - They are read through many-to-one steps from the line, served by NEO under their key and
    always read-only.
  - Their headers come from per-field `labels`, because the target column `DocumentNo` would
    otherwise take the window's «Nº documento» override.
  - Vencimiento is `expectedDate`, the same date «Seleccionar desde factura» shows and filters
    on, not the Classic identifier's `Duedate`.
  - They need the `ETGO_SF_FIELD.PROPERTY_PATH` column in the database before the push.
  - On the lines entity they are seven `ETGO_SF_FIELD` rows, counting `payment.status`: `AD_COLUMN_ID` NULL,
    `PROPERTY_PATH` set, `JAVA_QUALIFIER` = the key, `ISREADONLY = 'Y'`, visibility `readOnly`. The
    other Classic property fields of the tab (`invoice`, `order`, `displayedAccount`, …) do not opt
    in, so they keep the legacy treatment and stay discarded.
  - The amounts (Total factura, Pendiente, A remesar) use `currencyField: "currency"`, the
    line's currency, and are right-aligned as `amount` columns. The column order follows Holded
    (user decision 2026-11-06).
  - Check: `SELECT property_path, java_qualifier, isreadonly FROM etgo_sf_field WHERE
    property_path IS NOT NULL` (joined to the `remittance` spec).
- `paymentScheduleDetail` (the due item) is no longer a column (`grid: false`). It is still
  served, because the API and the picker rely on it.
- **Estado del recibo** is the Classic property field `payment.status`, opted in per field with
  `"propertyPath": "payment.status"` and `"visibility": "readOnly"` in its decision. As a path
  field it is never required and has no default, so it stays out of `addLineFields`. It is a status badge: the
  labels are the payment status keys (`statusRpap`, `statusRpr`, `statusRemSent` «Remesado»,
  `statusRemCancel` «Liquidado en remesa», …) and the tone comes from `getStatusTone`. It is empty
  while the remittance is pending, because the line has no payment yet.
- **Grid only.** `window.hideDetailForm: true`, so the generated page passes no `DetailForm` and
  clicking a line opens nothing. Before, it opened a nearly empty side panel with only the amount.
  The generator still emits `LinesForm.jsx` and its import; both are unused.
- **Only «A remesar» is editable** (round 3, user decision, Holded pattern), so a due can be
  remitted in part.
  - `entities.lines.rowEdit: false` makes the generated `LinesTable.jsx` pass `rowEditDisabled`
    to `InlineLinesPanel`. There is no Edit (pencil) and no row edit mode.
  - `amount.editInPlace: { resetToField: "dueOutstanding", maxField: "dueOutstanding" }` makes the
    column an always-visible amount input (`ResettableAmountInput`). It has a ↻ button that
    restores the due's outstanding. The button is disabled while the amount already equals it, so
    the number stays in place on every row.
  - The input refuses inline an empty amount, 0, a sign different from the due's, or an amount
    over the due's outstanding (`lib/boundedAmount.js`). The refusal shows a red border, the
    message as tooltip and a toast, and nothing is sent.
  - **Pasting an amount (CP-20).** A paste that replaces the whole value is read with the instance's
    decimal separator (the shared `MaskedAmountInput` paste path, `parseAmountInput(text, { decimalSeparator })`):
    on a comma-decimal instance «10.5» is 10,5, and «1.234,56» and «1,234.56» are 1.234,56. Rounding is opt-in
    per field (`pasteMaxDecimals`, default none, because price fields accept 4 decimals): the two «A remesar»
    inputs pass 2. Those are the in-place cell (`InlineLinesPanel` passes it for an `editInPlace` column of
    type `amount`, through `ResettableAmountInput`) and the picker's amount column (`SelectDueItemsModal`'s
    `amount.pasteMaxDecimals`, through `DocumentPickerModal`). So «10,555» pasted there is 10,56. Typing is unchanged: the strict amount mask keeps only the
    configured decimal separator while typing, so a typed «.» is still dropped (it cannot be told from
    grouping mid-typing).
  - A valid amount is committed on blur or Enter through the generic inline handler:
    `PATCH /lines/{id}` with the whole row. NEO writes only `amount`, the one line field with
    `ISREADONLY = 'N'`, and drops the read-only and path keys.
  - RemittanceLinesHandler (com.etendoerp.go) enforces the same rule with 422s:
    - `ETGO_RemittanceLineAmountInvalid` for an amount out of range;
    - `ETGO_RemittanceProcessedNotEditable` on a processed remittance;
    - `ETGO_RemittanceLineAmountNotEditable` for a line without a due.
  - Once the remittance is processed, the document lock (`isDocumentReadOnly`) turns the column
    into plain read-only text.
  - `entities.lines.methods` is `["GET","GETBYID","PATCH","DELETE"]`. The trash icon (line
    delete) and «Seleccionar desde factura» stay.
- **No «+ Añadir línea».** `window.maxDetailLines: 0` (the import-only lines pattern, as in
  return-material-receipt) makes the generated page pass an `addLineGuard` that is always false.
  Without it the editable `amount` lands in `addLineFields.entry`, and DetailView's add-line area
  (gated by «has entry fields» and `canAddLines`) showed an «+ Añadir línea» that could only fail
  (lines have no POST).
- **`dueOutstanding`** is a decisions-only path field (since ETP-6247 also the lines grid's «Pendiente» column), `paymentScheduleDetail.amount`: the
  amount of the payment schedule detail the line points to, i.e. the due's outstanding. It is the
  bound REM itself checks (`REM_OutOfRangeAmount`), and the reset value and maximum of «A
  remesar». It is not `invoiceOutstanding`, which is the whole invoice's outstanding and is wrong
  for an invoice with several dues.
- **Factura opens the invoice** (round 3). `invoiceDocumentNo.link` renders the number underlined
  with ↗, like «Pago» in Financial Account › Movimientos.
  - The target id is `invoice`, the Classic property field
    `paymentScheduleDetail.invoicePaymentSchedule.invoice`, opted in as a hidden read-only path
    field.
  - The target window comes from the invoice itself: `invoiceSalesTransaction`
    (`….invoice.salesTransaction`, a hidden decisions-only path field). `true` opens
    `/sales-invoice/<id>`, `false` opens `/purchase-invoice/<id>`.
  - A line with no invoice keeps a plain cell. See `docs/ui-customization.md` → *Per-column
    link*.
  - **It previews, it does not leave (ETP-6516).** The click opens the invoice as a side drawer over
    the remittance (see «Invoice preview drawer»); «Abrir factura» in the drawer is the way to the
    full invoice window (the old behaviour of the link).
- **Importe carries the currency** («53,24 €»). `amount.currencyField: "currency"` names REM's
  virtual SQL-logic column `REM_GETREMLINECURRENCY(REM_RemittanceLine_ID)`. NEO serves it as a
  plain text code, and `resolveRowCurrency` (`lib/rowCurrency.js`, opt-in through
  `currencyField`) accepts that 3-letter code when the field has no `$_identifier` twin. Moneda
  (`currency`) is therefore no longer a column (`grid: false`), but it is still served.
- **Pago is hidden** (`payment`, `grid: false`, still served). A line created from an invoice due
  amount has no payment until the remittance is processed. The lines grid cannot hide a column
  based on the header's `processed` state: it only hides the accounting-dimension keys
  (`lineHiddenColumns`).
- `lineNo` (`Line`) is not shown (`grid: false`, `form: false`), but it is still served. Lines are
  ordered by `window.detailSortBy: "lineNo asc"`. The AD Lines tab declares no
  `HQL_OrderBy_Clause`, so without it NEO would order by id.
- The Lines tab offers no column sort or filter for any column: DetailView passes no `onSort` to
  the lines table. The MCP list path does handle computed columns (ETP-5705).
- **Footer.** A «Fila Total» row at the end of the table (ETP-6516, Figma): see «Lines total» below.
  It no longer uses `--border-subtle` (the old `var(--color-border-tertiary, …)` fell back to a
  near-black line, because that token is not defined).

Discarded:
- the Classic AD_Field property-path fields (see below). They now arrive with their path, but the
  Lines tab uses its own path fields above instead;
- the SQL-logic column `orderPaymentInPlan` (order payment plan);
- `origstatus`.

#### Classic property-path fields

The Classic Lines tab shows the invoice, the payment plan and the payment status through AD_Field
`Property` paths. These are not columns of `REM_RemittanceLine`. Since ETP-6148 the extractor emits
them with `propertyPath` (keyed by the last segment, read-only), and the pipeline can serve them
through `ETGO_SF_FIELD.PROPERTY_PATH`. This window keeps all of them discarded, so no row is
written for them:

| Field | `AD_Field.Property` |
|---|---|
| `invoice` | `paymentScheduleDetail.invoicePaymentSchedule.invoice` |
| `invoicePaymentSchedule` | `paymentScheduleDetail.invoicePaymentSchedule` (due date + amount) |
| `order` | `paymentScheduleDetail.orderPaymentSchedule.order` |
| `status` | `payment.status` |
| `displayedAccount`, `displayedAccount2` | `…eTABAMBankaccount.displayedAccount` |

The Lines tab shows the document number, the business partner and the expected date through its
own decisions-only paths (the table above the «Discarded» list). The AD has no property-path field
for the business partner.

### «Confirmar» / «Reactivar», status banner and lines total

**«¿Reactivar esta remesa?» dialog** (ETP-6516: `RemittanceReactivateDialog`, routed by `RemittanceProcessConfirmModal` when the process is `reactivate`; any other danger process still gets the generic `ConfirmDialog`). Built on `ActionChoiceModal` with no options, a red primary (`primaryTone="danger"`, no `primaryIcon`, so the default icon) and `width={600}`. It does NOT use the `RemittanceStatusChange` panel: the body is only the base text (`remittanceReactivateConfirmBody`: the payments created on confirm are deleted and the remittance is editable again). **Only when the status is SB** (read
from the record's `remittanceStatus`) an amber warning `InfoBanner` (`remittanceReactivateSentWarningTitle` + `remittanceReactivateSentWarning`, rendered by `RemittanceBannerText`) is added: reactivating does not cancel the order already sent to the bank, so the user must warn the bank or void the order before sending a new file. In PR only the base text shows. Confirming still runs the same `reactivate` process through `onConfirm` (`hook.handleProcess`); no functional change.

**Header actions**, declared in `window.processOverrides` as `add` entries. They are the generic
header process buttons (DetailView `processes`), running `hook.handleProcess`, which POSTs
`/remittance/{id}/action/<name>` with `{ fieldValues }`.

**Order (round 3):** trash · Guardar · Confirmar (or Reactivar). The primary action is the
right-most button, as in Sales Invoice. Sales Invoice gets that order because its Confirmar is the
draftMode button that follows Guardar. Here Confirmar is a declared process, which DetailView puts
before the save actions. So the route wrapper `windows/custom/remittance/index.jsx` passes
`saveActionsFirst`, the same DetailView opt-in payment-in and payment-out use. It changes the
order only, not `saveBeforeProcesses`.

| Entry | Button | Visible | Asks | Backend |
|---|---|---|---|---|
| `confirm` (ETP-6247, was `process`) | «Confirmar», primary (`positive`) | `@Processed@='N'` and `requiresLines` | `confirmModal: true` routes it to `customComponents.processConfirmModal` → `RemittanceProcessConfirmModal` → `RemittanceConfirmDialog` (see «Confirmar y fichero SEPA» below). The dialog reads the grouping from the entry's `params` (default `P` «Sin agrupar», `GGP` «Agrupar por cliente» or `GGPD` «Agrupar por cliente y vencimiento») | `confirm`, posted by the dialog itself → `{ status, fileName }` (nothing attached; the file is downloaded with `downloadFile`) |
| `markSent` (ETP-6247) | none: not a header button. The step is chosen from the status chip (`RemittanceStatusSelector`) or the grid's row menu | `@RemittanceStatus@='PR'` in `decisions.json` (`exclude: true` + `add: true`: declared, not emitted) | `RemittanceSentDialog` (the chips «Pendiente de envío → Enviada al banco» and what it does), which posts the action itself | `markSent` → `{ status: 'SB' }` |
| `markPendingSend` (ETP-6247) | none: same as `markSent` | `@RemittanceStatus@='SB'` | `RemittancePendingSendDialog` (the chips «Enviada al banco → Pendiente de envío», titled «¿Volver a Pendiente de envío?», and the note «…Podrás marcarla como «Cobrada» cuando el banco realice el cobro» — «Pagada» / «las transferencias» on a payment remittance, key `remittancePendingSendEffectPayment`; only the status changes), which posts the action itself | `markPendingSend` → `{ status: 'PR' }`; any other status 422 `ETGO_RemittanceMarkPendingSendNotAllowed` |
| `markCollected` (ETP-6247) | none: same as `markSent` | PR or SB, written «not PE/CT/PT/CP/PP/AN» (the evaluator has no OR) | `RemittanceCollectDialog` (the chips «<current status> → Cobrada/Pagada» and the settlement warning, worded by direction), which posts the action itself | `markCollected` → `{ status: 'CT'\|'PT', settledOn }` |
| `reactivate` | «Reactivar», `primary-danger` | PR or SB (same clause as `markCollected`): once collected, partial or voided it is refused (422 `ETGO_RemittanceReactivateNotAllowed`) | a confirmation, because it deletes the payments the process created: `customComponents.processConfirmModal` → `RemittanceProcessConfirmModal` | `reactivate` → `{ status: 'PE' }` |

The gates name the data key (`remittanceStatus`), not the column. `evalDisplayLogicRaw`
lower-cases only the first letter of `@X@`, and a key that is not in the record counts as visible,
so a column-named gate such as `@EM_ETAR_AUTOMATICPROCESS@` would always pass. No gate reads
`eTARAutomaticprocess` (`EM_Etar_Automaticprocess`, module `com.etendoerp.automated.remittance`):
it is `readOnly` with `form`/`grid` false, like `processed`, only so `RemittanceStatusBanner` can
read it. A remittance created through GO keeps it **N** (create leaves it N, and `confirm` resets
it to N before REM processes the remittance, so nothing is settled automatically); it becomes **Y**
only on `markCollected` («Cobrada»), which settles the payments.

- **Success (Reactivar):** `handleProcessSuccess` toasts (`reactivateCompleted`) and
  force-reads the header and the lines. Processed makes the document read-only, which hides line
  delete and «Seleccionar desde factura»; reactivating restores them.
- **Refusals** are translated through `backendErrors.js`: `ETGO_RemittanceAlreadyProcessed`,
  `ETGO_RemittanceNoLines`, `ETGO_RemittanceProcessFailed`, `ETGO_RemittanceNotProcessed` and
  `ETGO_RemittanceReactivateFailed`. The two `*Failed` sentences take `{detail}`; without
  `messageParams` the key route yields and REM's text is shown.
- **Body shape:** both contracts must be `withFieldValuesBody()`, so that `grouping` is read from
  `fieldValues` and `{fieldValues:{}}` is accepted. This was requested from developer-1.

**Status banner.** `window.customComponents.subHeader: "RemittanceStatusBanner"` in `decisions.json`.
The generator turns it into DetailView's `headerContent` prop,
`headerContent={(data) => <RemittanceStatusBanner data={data} />}` in `RemittancePage.jsx`, so
the banner renders as the first child of the detail content, under the top bar. It is the shared
`InfoBanner`. It is not dismissible, and it shows one sentence per status:

| Status | Tone | Message key |
|---|---|---|
| `PE` | info | `remittanceBannerPending` |
| `PR` | info | `remittanceBannerProcessed` (Pendiente de envío: file generated, payments in Remesado, invoices uncollected; download the file, send it to the bank and move the remittance to Enviada al banco; reactivable). Payment remittance: `remittanceBannerProcessedPayment` (supplier invoices unpaid) |
| `SB` | info | `remittanceBannerSent` (Enviada al banco: waiting for the bank; move it to Cobrada, reactivable). Payment remittance: `remittanceBannerSentPayment` (waiting for the transfers; move it to Pagada) |

The `PR` / `SB` direction is read by `useRemittanceDirection` (see «Collection or payment» below); the banner
only receives the record, so it reads the remittance spec on its own (`${getApiBase()}/sws/neo/remittance`).
| `CT` / `PT` | success | `remittanceBannerCollected` / `remittanceBannerPaid`; on a remittance settled by GO's «Cobrada» (`eTARAutomaticprocess` Y, set by `markCollected`, ETP-6247), `remittanceBannerCollectedFile` / `remittanceBannerPaidFile`: the payments are settled and the SEPA file is generated, download it with the «Descargar fichero SEPA» button (ETP-6247: the text names the real button) |
| `CP` / `PP` | warning (banner; the status chip/badge uses `caution`, see ETP-6516) | `remittanceBannerPartiallyCollected` / `remittanceBannerPartiallyPaid` |
| `AN` | danger | `remittanceBannerVoided` |

**Lines total (ETP-6516, Figma «Fila Total»).** The total is the last row of the lines table: full
width, 36px, `hsl(var(--muted))` band with a 1px `hsl(var(--sf-border-input))` top border. On the left
«Total» (`total`, 14/20, 600) and a neutral `Tag` badge with the count (`remittanceLinesCountOne` «1
Línea» / `remittanceLinesCount` «{count} Líneas», 12/16, letter-spacing -0.5%); on the right the amount
(14/20, 600, `formatCurrency` in the lines' `currency`, the session currency as fallback). The
group's `aria-label` keeps the old full wording (`remittanceLinesTotalOne` «Total · 1 Línea» /
`remittanceLinesTotal`). Test ids: `remittance-lines-total` (the row), `-label` (word + badge),
`-title`, `-count`, `-amount`. The row lives in `bottomSection`, outside the grid, so its insets mirror
the grid: 8px on the left (the checkbox column's `px-2`) and, on the right, 12px (last cell padding) +
48px (the grid's right spacer, `LINE_RIGHT_SPACER_PX`) + the 158px action slot (`ACTION_SLOT_WIDTH_PX`)
that an editable table reserves past its last column (a read-only one has none), so the amount sits
under «Total factura» (`totalRowRightInset`; a test pins the 48 against InlineLinesPanel). When the
grid scrolls horizontally the two no longer line up (accepted).
- `fetchLinesTotal` reads every line, not just the loaded page: `GET /lines?parentId={id}&_summary={"amount":"sum","id":"count"}`.
- That is core's grid summary, answering one `response.data[0]` row `{ amount, id, isGridSummary }`.
- If that row is missing or unreadable, it sums the loaded lines.
- It is re-read whenever the lines change.
- The footer is a column: the total row, then (editable remittances with type and account) the blue «+ Añadir facturas» text link under it, left aligned (14/20, no outline; the empty-state button stays the filled primary one). The total row is full width whether or not the link shows.

### «Confirmar» y fichero SEPA (ETP-6247)

Confirming a remittance does everything in one atomic backend action (`RemittanceHeaderHandler`,
action `confirm`):
1. it checks the file data (`fileReadiness`);
2. it processes it with REM WITHOUT the automatic settlement (backend, step-by-step flow): the
   payments are created Remitted, the invoices stay unpaid and the remittance ends **PR** (shown
   «Pendiente de envío»). The remittance keeps `EM_Etar_Automaticprocess = N`; an earlier version
   created it `Y`, so `confirm` resets it. «Enviada al banco» (`markSent`, `PR -> SB`, informational)
   and «Cobrada» (`markCollected`, from `PR`/`SB`: settles every payment on the fecha
   esperada with the automated-remittance module's `settleOnDueDate`, ends `CT`/`PT` and flags
   the remittance automated) are the later steps; see `neo-headless.md` §4.6c;
   While the remittance is confirmed but not collected/paid, its invoices keep their full
   outstanding (totals and KPIs unchanged), but the invoice UI shows the remitted part: «En remesa»
   instead of the pending amount when the whole due is remitted, only the free part as the pending
   amount when part of it is (the split En remesa / Pendiente is in the payments modal), the
   payment as «Remesado» with a «Ver remesa» link back here, and no payment can be
   registered for the remitted part (the backend refuses it with `ETGO_InvoiceInRemittance`). A draft
   remittance changes nothing on the invoice. Details: `sales-invoice.md` / `purchase-invoice.md`,
   *Invoices in a confirmed remittance — ETP-6247*;
4. it generates the SEPA file (`pain.008.001.08` for CORE collections, `pain.001.001.09` for SCT payments).
   For CORE, GO checks the bank identifications and party names, and reconciles the number and
   amount of the debits against each payment group and the file header. If one of these checks
   fails, the error identifies the XML element to review.
5. it does **not** store the file: like Classic, the SEPA file is generated on the fly at every download
   (`downloadFile`), so nothing is attached to the remittance.

Any failure rolls everything back. **It cannot be undone**: going back is a matter of returns, which
are out of scope. The SPA pieces live in `artifacts/remittance/custom/`. The contract is in
`remittanceFileApi.js`.

| Action | Body | Response |
|---|---|---|
| `POST <spec>/remittance/{id}/action/fileReadiness` | `{}` | `{ ready, scheme, problems: [{ scope: org\|account\|line, code, message, params, organizationId?, accountId?, lineId?, lineIds?, businessPartnerId?, businessPartnerName?, invoiceId?, documentNo? }], summary: { invoiceCount, lineCount, totalAmount, currency, dueDate }, returnedCount }` (`returnedCount`: the returned receipts the file still carries; the SPA does not read it here). `message` is already localized by the backend, params substituted; the SPA shows it and uses `code` + positional `params` only as a fallback |
| `POST …/action/confirm` | `{ fieldValues: { grouping } }` | `{ status, fileName }` (nothing attached). A refusal is a 422 with `error.message` (localized) and `messageKeys`; `ETGO_RemittanceFileNotReady` also carries `error.problems` |
| `POST …/action/downloadFile` (or GET) | `{}` | read-only, processed remittances: `{ fileName, contentType: "application/xml", content, returnedCount }`, the XML (UTF-8 text) generated on the fly, saved as `Blob(content, { type: contentType })` with `downloadBlobAsFile` under `fileName` (e.g. `1000016_Cobros_nandu_enero.xml`). Never refused because of returns. 422 refusals: `ETGO_RemittanceFileNotProcessed` («…todavía no se puede descargar su fichero SEPA.»), `ETGO_RemittanceFileNotReady` (with `error.problems`), and the generator / XSD / EPC ones (`ETGO_RemittanceFileGenerationFailed`, `…Invalid`, `…SchemaMissing`), shown as the backend's localized sentence |

**Refresh a line paid after it was added** (ETP-6516). If a payment is registered on an invoice in Classic after its line was added to a pending remittance, Etendo splits the invoice's payment schedule: the line keeps pointing to the paid part, and the rest is free. The file check then says «La factura … recibió un cobro después de añadirla a la remesa. Usa la flecha ↺ de «A remesar» en su línea para tomar su nuevo pendiente (…)» (`ETGO_RemittanceFileLineDueSettled`) and an inline edit of «A remesar» is refused (`ETGO_RemittanceLineDueSettled`, same pointer to the ↺ arrow). The panel and the confirm dialog only name the problem: there is no button next to the sentence. The refresh is done only with the ↺ inside the line's «A remesar» input: «Antes de confirmar» writes the flagged line ids into `dueSettledLinesStore.js`, the remittance route reads them, and for a flagged line the ↺ (tooltip «Actualizar con el pendiente actual (…)») calls `refreshLineAndUpdate` (exported by `RemittanceFileCard.jsx`): `refreshLine` with the line id (the due's lines are replaced, new ids at the end of the list, with the amount they had capped at the free part); on success the page does NOT reload: `refreshRemittanceInPlace` (also in `dueSettledLinesStore.js`) runs the record + lines refetch that `RemittanceStatusSelector` registered from the `onRefresh` DetailView hands to `topbarExtra` (grid rows, «Total · N Líneas» and the «Líneas» tab count) and the readiness re-check that `RemittanceFileCard` registered (as «Volver a comprobar»), and the success toast «Línea actualizada.» shows at once, so scroll and form state survive. Only when no refresh is registered (no detail view mounted) does it fall back to parking the toast (`notifyAfterReload`) and reloading the page; an error is a toast with the translated backend message and nothing is refreshed. With nothing free left the old «el importe … como máximo su pendiente (0)» message stays and the line can only be removed.

**«Antes de confirmar»** (`RemittanceFileCard`, rendered by `RemittanceSepaFileData` right under
«Datos para el fichero SEPA»). It is deliberately light: no card or title strip. A warning strip (the app's notice tokens: left accent, warning colors) with the problems and «Volver a comprobar», only when there are
problems; nothing otherwise. On a saved remittance that is not
processed, it shows the result of `fileReadiness`. It is re-read when the header changes (its `updated` token or account), on «Volver a
comprobar», and after lines are added, refreshed with ↺ or deleted (those do not move `updated`):
- **Header «Confirmar» follows this card.** While the card lists problems, the header «Confirmar» (the route's draftMode button) is DISABLED with the tooltip «Resuelve los problemas indicados abajo para poder confirmar.» (`remittanceConfirmBlockedByReadiness`), so the confirm dialog is not opened just to repeat the same list. The card publishes its state to `dueSettledLinesStore` (`setConfirmBlockedByReadiness`) and the route reads it through `REMITTANCE_DRAFT_MODE.useConfirmBlock` (`useConfirmBlockedByReadiness`); it re-enables as soon as «Volver a comprobar» or a record refresh clears the problems. While the check has never answered, or when it failed to load, the button stays enabled (the dialog's own check remains the safety net). During a re-check the previous result is kept, so the button does not flicker.
- nothing at all when there is nothing to fix (no «Todo listo» line: with no lines it would mislead, and the server refuses «Confirmar» then); or
- the problems, grouped: the organization's, the bank account's, then one group per contact. Each
  group is titled with a ↗ link to where it is fixed: the contact (`/contacts/{id}`, for its IBAN,
  mandate or address), the account's edit modal (`/financial-account/{id}?edit=true`) or the
  organization (`/organization/{id}`). Each problem is the backend's sentence as is: it already names
  the contact or the invoice. A contact problem comes once for all the contact's lines (`lineIds`);
  the amount problem comes per line.

The card re-checks when the record's `updated` or its account change, and on «Volver a comprobar»,
since a contact fixed in another tab does not touch the remittance.

**«Confirmar» dialog** (`RemittanceConfirmDialog`). It is built on `ActionChoiceModal`, the Figma
«PopUps» confirm that the follow-up document modal also uses (same overlay, title with close icon,
summary strip, choice cards, footer with Cancelar left and the primary button right), rendered in a
portal on `document.body`. Esc, the close icon, the backdrop and Cancelar close it (never while
confirming).
- **Shows:** a summary strip with the number of invoices (`summary.invoiceCount`; without a summary,
  the lines count labelled «Recibos»), the total (`formatCurrency`) and the fecha esperada
  (`formatCalendarDate`); «Agrupación» as three choice cards (radio group, arrow keys), in this
  order: «Sin agrupar» (`P`), «Agrupar por cliente» (`GGP`, ETP-6247: «Un único cobro por cliente con todas las facturas, aunque venzan en fechas distintas.», «Un único pago por proveedor…» for transfers; one payment per business
  partner with all its invoices whatever their due dates, icon `UserIcon`) and «Agrupar por cliente y
  vencimiento» (`GGPD`, icon `UsersIcon`). Each has a one-line description
  (`remittanceGroupingNoneDescription`, `remittanceGroupingByBpDescription`,
  `remittanceGroupingByBpAndDueDateDescription`). The wording says «cliente»/«cobro» for both
  directions, like the existing GGPD card. The order and values come from `processOverrides.confirm.params`
  in `decisions.json`. With no grouping param there is a single static
  «Sin agrupar» card; and ONE neutral info `InfoBanner` (`remittanceConfirmInfo`, `remittance-confirm-info`): «Se generará el fichero SEPA y los pagos quedarán en «Remesado». Las facturas siguen sin cobrar hasta que pases la remesa a «Cobrada»; puedes reactivarla hasta entonces.» No separate file note and no «Todo listo» line: while checking, only a minimal «Comprobando…»; problems, when there are any, are ONE warning banner with the list (`remittance-confirm-problems-banner`). The selected card is the grouping posted. Enter on a card confirms with it, but only
  when Confirmar would be enabled.
- **Problems** use `ReadinessProblemsBlock`, exported by `RemittanceFileCard.jsx` and shared with «Antes de confirmar», so the heading,
  grouping and links are the same in both. The success step uses the same info banner for its one-line instruction.
- **Re-checks** `fileReadiness` on open and lists any problem. Its Confirmar is disabled while
  checking, on a failed check and while there are problems.
- **Confirming** posts `confirm` itself instead of using `handleProcess`, which drops the
  response. It does **not** close the modal and downloads nothing by itself: it switches, in the same
  modal and without a toast, to the success step **«¡Remesa confirmada!»**, always: the file is generated
  on the fly, so there is always one to offer.
- **The success step** (`ConfirmedStep`, `ActionChoiceModal` with zero options and `cancelLabel` «Cerrar»):
  - a subtitle: «Descarga el fichero SEPA y súbelo a la banca online de tu banco. Después, pasa la
    remesa a Enviada al banco.» (one neutral text: the response status is `PR` for collections and
    payments alike);
  - a summary card: remittance (number and name), status chip (`PR` «Pendiente de envío»), invoices (or receipts), total (`formatCurrency`), remittance type, fecha esperada
    (`formatCalendarDate`), the account with its IBAN masked as `ES91 •••• •••• 1332` (from
    `sepaFileData`, best effort: without it the account's own identifier or nothing), with the bank mark
    next to it. The file name is not shown (the button is the way to the file);
  - **«Descargar fichero»** is the primary button and uses the same path as the detail's top-bar button
    (`downloadRemittanceFile` through `useApiFetch(getApiBase())`); a failure shows the translated
    `remittanceFileDownloadError` inside the modal and the button stays usable;
  - **Refresh (CP-13).** The page behind is refreshed (`onRefresh`) as soon as `confirm` succeeds, so it
    shows «Pendiente de envío» under the success step instead of «Pendiente». The host keeps the dialog
    mounted: `ConfirmHost` (`RemittanceStatusSelector.jsx`) gates only the OPENING on a pending remittance;
    once open, the dialog stays until it closes itself, even though the record turns processed under it.
  - **«Cerrar»**, the ×, Esc and the backdrop all go through one handler that calls `onClose`, once
    (no second refresh).
  - **Bank mark:** the shared `AccountLogoAvatar` (the one the financial-account rows and summary strip
    use). Its logo is the connected bank's `providerLogoUrl` (persisted from the PSD2 provider catalog),
    read from the financial account record (`fetchAccountLogo`, `useApiFetch(getApiBase())`); an account
    without a logo, or a logo that fails to load, gets the same generic bank icon in the rounded tile.
    No image is fetched from anywhere but the URL already stored on the account.
  - **Spacing:** the card rows copy `DocumentPickerModal`'s rhythm (`min-h-14`, `px-3 py-2`) with
    `divide-y` `border-subtle` separators, label left and muted, value right (`justify-end`, the chip
    and the avatar included); the body uses the shared modal's section gap (`gap-5`, 20 px).
  The detail has the same download in its top bar (see «Fichero SEPA» below): the labelled «Descargar fichero SEPA» button with the download icon (`topbarSecondary` slot, left of the kebab and Guardar) on every status where it shows, never icon-only (ETP-6516), a spinner while it downloads.
- **A refusal** keeps the dialog open; `ETGO_RemittanceFileNotReady` lists `error.problems`.

**The header button itself is not disabled** when there are problems: DetailView has no hook for
that, and the gate lives in the dialog. This is registered as debt in `flags-registry.json`
(`confirm-button-not-disabled`).

**«Fichero SEPA»: generated on the fly, not stored.** Like Classic, the SEPA file is not attached to the
remittance: the read-only `downloadFile` action generates it at every download. There is no «Regenerar fichero»
any more (every download is a fresh generation) and no file name to show. «Datos para el fichero SEPA» and the
pending «Antes de confirmar» card stay.
- **«¡Remesa confirmada!» dialog** (`RemittanceConfirmDialog.jsx`, `ConfirmedStep`): its primary «Descargar fichero» is the blue primary pill (`primaryTone="primary"`) with the 20px `DownloadSimpleIcon` before the label (`primaryIcon`; the spinner replaces the icon while it downloads). `ActionChoiceModal` keeps the icon-left padding when a label-only pill has a `primaryIcon` (default unchanged for the others). The other step dialogs already follow Figma: Sent, Collect, PendingSend and Confirm are blue (`primaryTone="primary"`), Return and Reactivate red (`danger`); none is black.
- **Tooltips on cut text** (ETP-6516): in the confirmed dialog (account name, IBAN / scheme sub-line), the return dialog (invoice number(s), client, note) and the invoices picker (document, client) the text uses the shared `TruncatedText` (ellipsis + tooltip with the full text only when it is actually clipped), replacing plain `truncate` and the `title` attribute. The step dialogs' status-change chips do not truncate.
- **«Descargar fichero SEPA»** is an outline button with the label and the download icon in the detail's top action bar
  (`artifacts/remittance/custom/RemittanceDownloadButton.jsx`, injected by the route as the DetailView
  `topbarSecondary` slot, left of Reactivar / Guardar). It is visible on a confirmed remittance (`PR`,
  `SB`, `CT`, `PT`, `CP`, `PP`; the same rule as the row menu's item, `FILE_STATUSES`). It calls
  `downloadRemittanceFileNotifying` (`downloadFile`, the XML saved with `downloadBlobAsFile`). A spinner shows
  while it runs; a refusal toasts the translated `remittanceFileDownloadError`.
- **Returned receipts.** The file is the one sent to the bank, so it still includes receipts returned since.
  When the download's `returnedCount > 0` it adds an informative, non-blocking toast with no number:
  «El fichero incluye también las líneas devueltas, tal como se envió al banco.»
  (`remittanceFileIncludesReturnedLines`). It carries no count on purpose: `returnedCount` counts payments,
  so with «Agrupar por cliente» two returned invoices of one customer would read «1 recibo». A processed
  remittance shows no notice in the detail (`RemittanceFileCard` renders nothing once processed): the
  «Cobrada parcialmente…» banner and the lines' «Estado del recibo = Devuelto» already say it.
- The Cobrada/Pagada banners (`remittanceBannerCollectedFile` / `PaidFile`) and the Pendiente de envío one say
  the file is downloaded with «Descargar fichero», without implying it is stored.

**Errors.** Every `ETGO_RemittanceFile*` text is localized by the backend in the request language,
with its positional params substituted, and the 422s carry no `messageParams`. So `backendErrors.js`
maps only the parameter-free `ETGO_RemittanceFileNotProcessed`. A mapped parametric key would leave
`{0}` unfilled, and `translateByMessageKey` falls back to the backend text in that case anyway.

### Header buttons, title and «Nueva remesa» (ETP-6247)

- **List button:** «Nueva remesa» (`windows.Remittance.newLabel` in the three locales, the same mechanism as «Nuevo pedido»).
- **Title and last breadcrumb:** the document number (`titleField: "documentNo"`, e.g. 1000013), as Sales Order shows PV1000001.
  A new remittance still reads «Nuevo».
- **Guardar / Confirmar (as Sales Order):** «Guardar» is neutral (outline) and the primary «Confirmar» is always offered while the
  remittance is pending, new or saved: the generic draftMode pair, passed by the route (`REMITTANCE_DRAFT_MODE` in
  `windows/custom/remittance/index.jsx`) with `disableWhenEmpty` and a custom `onConfirm`. «Confirmar» is **disabled while the
  remittance has no lines** (a new one has none) with the tooltip «Guarda la remesa y añade líneas para confirmar»
  (`draftMode.disabledEmptyTitleKey`). A pending edit is saved first (the draftMode `onConfirm` contract), then
  `remittance:open-confirm-modal` opens the same `RemittanceConfirmDialog`, hosted by `RemittanceStatusSelector` (the `topbarExtra`
  slot), which re-checks `fileReadiness` and runs the atomic `confirm`. The declared `confirm` process is now `exclude`d (no header
  process button; its params still feed the dialog's grouping). From PR on, the buttons per status are unchanged.

### «Datos para el fichero SEPA» (IBAN and creditor identifier)

A block below the header form (`window.headerExtra.customForm` →
`artifacts/remittance/custom/RemittanceSepaFileData.jsx`, rendered by DetailView as its
`formFooter`). It follows the chosen Cuenta, on a new, unsaved remittance too, and shows two values.
There is no BIC (user decision).

Layout (Holded reference):
- a compact, subtle card (`rounded-xl`, `border-subtle`) spanning the form grid's full row (`col-span-full`,
  spliced into the grid, so the grid's own gap separates it from the field rows);
- a light header strip with the title;
- below it the header form's own grid and tokens (EntityForm's `Label`, `Input`, `FIELD_HEIGHT`,
  `ROW_GAP_Y`, 4 columns): IBAN in columns 1–2, «Identificador del acreedor» in columns 3–4.
  Each label is inline, left of its value (it wraps above on a narrow screen), so the read-only
  body is a single row. Values use the app font. «IBAN *» is an input with one help line below
  (the inline error, or the empty-account hint).

- **IBAN (of the remittance, never of the account).** `REM_REMITTANCE.IBAN`, property `iBAN`. The server
  (`RemittanceHeaderWrites`) writes the account's IBAN into the remittance on create when none is sent and,
  before processing, when an update changes the account or switches between collection and payment
  (overwriting what was stored); the database copies nothing. The remittance's own IBAN is what its SEPA file carries.
  - The input opens on the **effective** IBAN (the remittance's own, else the account's copy) . With a value
    (typed, copied from the account or the remittance's own) **nothing is shown under it**: no «De la remesa» / «De la
    cuenta». Only while the field is **empty** and the account has no valid IBAN, a neutral grey hint says «Esta cuenta no
    tiene IBAN. Escribe uno: solo se usará en esta remesa y no se guardará en la cuenta.» No red warning and no «Falta». It is validated inline with the
    Edit-account rules (`validateIbanForCountry`, same error keys). There is **no «Guardar IBAN»
    button and no note about saving on the account**; the account is never written from the remittance.
  - **How it is saved.** A valid value is handed to the header form as the field `iBAN`
    (`onChange('iBAN', normalized)`, the `formFooter` slot's callback), so it travels in the body of the
    header's create (it can be given before the first save) or update, with the header's «Guardar». The
    server normalizes (upper case, no separators) and validates length 15–34 and mod 97 (422
    `ETGO_RemittanceIbanInvalid`); a blank value is ignored (the server then writes the account's, on create and when the account or the kind of type changes). While
    typing an invalid or empty value the form field is left empty.
  - **Save gate.** While the effective IBAN is not valid, the block registers a required, never-filled
    field (`sepaFileIban`) with the header form, so «Guardar» stays disabled. It is presented like any other
    required field: the red asterisk on «IBAN», and the field's error state («Obligatorio») only once the form
    reports it (after trying to save), with no extra banner or «Falta». A typed but invalid IBAN shows the inline
    format error. The server refuses an IBAN-less save with 422 `ETGO_RemittanceAccountIbanRequired` («La remesa
    necesita un IBAN válido»).
  - **CP-19 — a saved remittance blocks too.** On a saved record the save gate only blocks on a key the user
    changed (`useFormValidity`'s `skipUnchangedInvalid`), and no form ever writes the gate keys, so an invalid
    typed IBAN or creditor identifier used to leave «Guardar» and «Confirmar» enabled (and the value went out
    empty, keeping the old one). Now an invalid or cleared typed IBAN, and an invalid typed creditor
    identifier, mark their gate key (`sepaFileIban` / `sepaFileCreditorId`) as changed through the hook's
    `onLocalChange` (the `formFooter` prop), with no value: the key stays missing, so `saveGate.blocked`
    disables both buttons, and an `undefined` value is never in the PATCH diff. A cleared IBAN also shows
    «Obligatorio» under the field at once.
  - Changing the account drops an IBAN the user had typed (the form field is cleared), because the
    server resolves a blank value into the new account's IBAN and a new remittance would otherwise still send the typed one.
  - On a processed remittance the IBAN is read-only (the value only).
- **Collection option** (the scheme) sits above this card. See «Collection options» below.
- **Creditor identifier (AT-02).** A plain input like the IBAN, for a collection type (hidden on payment). A
  collection holds its **own copy** (REM column `Creditor_Identifier`, property `creditorIdentifier`), taken from
  the bank account's default when it is created; the file always uses it, so editing the account later does not
  change an existing remittance nor a generated file. The input opens on the **effective** value: the remittance's
  own, else the account's, else the one computed from the organization (tax ID + country), with no origin caption; the only
  note is «Propuesto a partir de la organización» while the shown value is the computed one and not saved yet.
  - A valid typed value is handed to the header form (`onChange('creditorIdentifier', normalized)`) and saved with
    the header's «Guardar», on create too. Format and mod 97 are checked inline (`lib/sepaCreditorId.js`) and by the
    server (422 `ETGO_SepaCreditorIdInvalidFormat` / `…InvalidCheckDigits` with `error.expectedCheckDigits`); a
    blank value is discarded. An invalid typed value blocks the header's «Guardar» (a required, never-filled gate
    field `sepaFileCreditorId`) instead of being dropped.
  - There are **no** «Guardar» or «Usar el calculado» buttons and no «also save as account default» option: the
    account's default is edited only in «Editar cuenta».
  - On confirm the server uses the computed value and copies it to the remittance when there is no own one nor the
    account's. A **processed** remittance shows the copy read-only (locked).
  - **Payment** remittances: the server refuses `creditorIdentifier` and `directDebitScheme = B2B`
    (422 `ETGO_RemittanceOptionsCollectionOnly`), so the block never sends them: choosing a
    payment type after touching them puts both fields back to the values the record had.
  - **«Antes de confirmar»** only reports `ETGO_RemittanceFileAccountNoCreditorId` (no valid or computable
    identifier, e.g. organization without tax ID or country) or `…InvalidCreditorId` (an invalid own one) as a plain
    sentence with a pointer to the field, and the card **drops** those problems while the field holds a valid value
    (typed, the account's or the computed one), whatever `fileReadiness` still says.

  A **processed** remittance shows the copy read-only (locked). A **payment** remittance shows nothing
  (it has no creditor identifier; `saveCreditorId` on it answers 422). On a remittance that is **not
  saved yet** (record `new`) the value (the account's, or the proposal) is read-only with the note that
  it can be edited once the remittance is saved: the server has nothing to store a copy on until then, and
  the server writes the account's value on create.

**Contract (confirmed by the backend, isolated in `sepaFileDataApi.js`):**

| Call | Body | Answer |
|---|---|---|
| `POST <spec>/remittance/{id or new}/action/sepaFileData` | `{ accountId, organizationId? }` (the header's organization when set; a saved remittance's record id counts as its id) | `{ accountId, accountName, iban, ibanValid, organizationId, country, collection (true/false with a remittance, null without), remittanceCreditorId (the copy; null when none, invalid or of another account), remittanceCreditorIdValid, accountCreditorId, accountCreditorIdValid, suggestedCreditorId, creditorIdSource ('remittance'\|'account'\|'suggested'\|'missing'), creditorId (effective), creditorIdAvailable, missing: ["iban"\|"orgTaxId"\|"country"\|"creditorBusinessCode"] }`. NEO actions need a record segment, so an unsaved remittance sends `new` (never loaded). `country` is the organization's country, the one inside the creditor id. `orgTaxId` is also missing when the tax ID cannot form an identifier. Refusals: 404 (account or organization not found), 422 `ETGO_RemittanceAccountNotBank` / `…NotEur` / `…NotAllowed`, 403 `feature_disabled` |
| `POST <spec>/remittance/{id or new}/action/saveCreditorId` | `{ accountId, creditorId, saveToAccount?, organizationId? }` | On a saved remittance it saves the copy **only on that remittance**; `saveToAccount: true` also saves the account default. On `new` (no remittance) `saveToAccount: true` is required (else 422 `ETGO_RemittanceCreditorIdNeedsAccount`). 422 refusals (`error.messageKeys[0]`): `ETGO_SepaCreditorIdRequired`, `…InvalidFormat`, `…InvalidCheckDigits` (with `error.expectedCheckDigits`), `ETGO_RemittanceAccountNotBank`, `…AccountNotEur` (not in euros, ETP-6247), `…AccountNotAllowed`, `ETGO_RemittanceProcessedNotEditable` (frozen after processing), `ETGO_RemittanceCreditorIdNotApplicable` (payment remittance or another account); 404 not found; 403 flag off. All map to `backendError.*` keys. The account editor uses `new` and explicitly sets this option; it reads only `accountCreditorId` (never the suggestion) and saves it with its own «Guardar cambios», only when changed and not empty (see [financial-account-management.md](financial-account-management.md)). |
| `GET /sws/neo/financial-account/account/{id}` then `PATCH` the same | `{ iBAN, updated }` | the existing account update. `updated` is mandatory on every NEO update, hence the read first. The body carries only the IBAN; the account must already have a country (set in Edit account). Without one the backend answers 400 `ETGO_FinAccIbanRequiresCountry`, shown as «La cuenta no tiene país. Indícalo primero en Editar cuenta para poder guardar el IBAN.» (`remittanceSepaIbanNeedsAccountCountry`, also when an older backend sends only the English literal). The other refusals (the IBAN/country pair texts) go through `translateBackendError` |
| `financialAccount` selector items | — | `{ id, label, iban, ibanValid }`; accounts without a valid IBAN are offered too. DEFAULTS never prefills an IBAN-less account |

### «Seleccionar desde factura» (adding lines)

**Part of an invoice already remitted (CP-16 of ETP-6247).** The picker only offers the free part
of a due (its schedule details without a payment and not in another draft remittance). The
backend also checks what REM actually wrote: if a line lands on a detail already linked to a payment
or held by another draft remittance (REM up to 5.2.0 could do that when the amount asked equalled
the due's pending amount), `selectDueItems` / `syncDueItems` roll everything back and answer 422
`ETGO_RemittanceDueDetailAlreadyTaken`. Confirmation readiness compares the line amounts with that
free part too, never with the due's outstanding amount. Example: an invoice of 100 with 60 in a
confirmed remittance offers 40 to the next one, and forcing 100 through the MCP answers 422.
GO requires REM 5.2.1 or later. In the SPA the refusal is translated through `backendErrors.js`
(`backendError.remittanceDueDetailAlreadyTaken`, `{invoices}`): the backend sends the invoice numbers as
`{0}` with no `messageParams`, so the key route yields and the backend's own sentence, already localized
and carrying the numbers, is shown.

**Empty list (ETP-6247).** The picker only offers dues expiring on or before the remittance's expected date (Fecha esperada). When nothing is offered, the empty state says so instead of the bare «No hay facturas pendientes para esta remesa.»: `remittanceNoDueItemsLater` («Solo se muestran las facturas que vencen hasta el dd/mm/aaaa (Fecha esperada). Hay N que vencen después: cambia la Fecha esperada.») when `availableDueItems` answers `laterDues` > 0, otherwise `remittanceNoDueItemsUntil`. The date is the remittance's `dueDate` (passed by `RemittanceBottomPanel` as `expectedDate`, formatted with `formatCalendarDate`). A search with no match keeps the generic sentence. `DocumentPickerModal` takes an optional `emptyMessage` for this.

**Delete visibility (ETP-6247, CP-30).** The trash icon, in the form and in the list row, shows only while the remittance is Pending (PE): `hideDeleteWhenComplete` in `decisions.json` (form: the route `tools/app-shell/src/windows/custom/remittance/index.jsx` passes `deletableStatuses={['PE']}` (`REMITTANCE_DELETABLE_STATUSES`) to DetailView, which adds it to the shared `DELETABLE_DOC_STATUSES`; `PE` is not in that shared list because it means «Accounting Error» in every other window's document status, and the `processed` flag also hides the form trash) plus `rowQuickActions.actions.delete.visibleWhen = "@RemittanceStatus@='PE'"` for the list row. It stays hidden on PR, SB, CT, PT, CP, PP and AN.

**Removing a line** uses the generic lines delete, the same as other windows: a trash icon on the row,
or row selection plus the delete bar (the floating `SelectionToolbar`, which the window's `addLineGuard`
does not hide). `entities.lines.methods` is `["GET","GETBYID","PATCH","DELETE"]`, so
the contract has `delete: true` and `ETGO_SF_ENTITY.ISDELETE = 'Y'`. DetailView hides it on a
processed remittance: `isDocumentReadOnly` derives from `processed` (`lockWhenProcessed`), and
RemittanceLinesHandler refuses the DELETE there too. There is no custom per-line «×» (user
decision). POST and PUT stay off, so DetailView shows no add-line area; PATCH carries only the «A
remesar» edit (see the Lines section). The custom empty state passes `canAddLine={false}`, so no
«+ Añadir línea» appears.

Lines cannot be created directly, and only their amount can be changed. They come from
the invoice due items, one row per installment, picked in a modal. This replaces Classic's OBUIAPP
process «Select Invoices and Orders» (`REMSelectInvoicesAndOrders`) for invoices only.

**Where.** `window.customComponents.bottomSection` → `artifacts/remittance/custom/RemittanceBottomPanel.jsx`:
- **No lines yet:** the panel's static `linesEmptyState` shows the button inside the lines empty
  state (`action-select-due-items-empty-state`). A new remittance is saved first (`onSave`), and the
  picker re-opens after the save through `forceOpen`. An already saved, unedited remittance is not
  saved again (`skipSaveWhenClean`), and if saving the header edits fails the picker stays closed
  (`abortOnFailedSave`). On success it refreshes exactly as the with-lines trigger does (below).
- **With lines:** DetailView hides its add-line area because lines are read-only, so the panel draws
  the trigger itself (`remittance-lines-footer` / `action-select-due-items`), following the
  panel-rendered pattern in `docs/ui-customization.md`. The slot's `onSave` saves unsaved header
  edits before the picker opens (it stays closed if the save fails). On success the remittance is
  refreshed in place with `refreshRemittanceInPlace(id)` (record, lines and SEPA readiness check),
  falling back to the slot's `onRefresh` (the readiness check is still re-run); the toast shows at once
  and the page does not reload.
- **Double click:** on both buttons a second click while the save is pending is ignored.
- **Deleting lines** (single or bulk) re-runs the SEPA readiness check once, the last line included.
  A deletion does not move the remittance's `updated`, the only header change the card re-reads on, so
  `RemittanceBottomPanel`, which receives the lines, watches for line ids disappearing
  (`recheckReadiness`). It does not ask again when a record is loaded or switched.
- **When it shows:** both entry points require the remittance to be not processed and to have a
  remittance type and a financial account (`canSelectDueItems`). The with-lines trigger also
  requires a saved record and is hidden on a read-only window or document.

**Picker (round 3).** `SelectDueItemsModal.jsx` renders the generic
`components/contract-ui/DocumentPickerModal.jsx`, modelled on the sales invoice «Importar desde
pedido» popup but without its per-line sub-selection. That popup itself is unchanged; only its
exported `ImportNotice` is reused. The columns follow Holded's «Añade los documentos»:

| Column | Content |
|---|---|
| Factura (the generic `invoice` key; «Documento» before) | the invoice number only, as a link (`RecordLink` + `resolveColumnLink`, `/sales-invoice/<invoiceId>` or `/purchase-invoice/<invoiceId>` by `salesTransaction`). The click opens the invoice preview drawer above the modal (ETP-6516, see «Invoice preview drawer»); the modal stays open with its selection. No document type line under it (user decision) |
| Fecha factura | `invoiceDate` (`formatCalendarDate`) |
| Vencimiento | `dueDate` and, under it, the due status (`dueStatus`: Vencido / Vence hoy / Sin vencer) |
| Cliente/Proveedor | `businessPartner` |
| Total / Pendiente | `grandTotalAmount` / `outstandingAmount` (`formatCurrency`, the due's currency) |
| A remesar | the same `ResettableAmountInput` as the grid, capped at `outstandingAmount`, reset to it |

- Dues already in the remittance (`alreadyInRemittance`) open checked and `aria-selected`
  (`committedIdSet` in `selectorSelection.js`), with their current `lineAmount`. New ones start at
  their outstanding.
- Unchecking an included due marks it for removal; changing an amount marks it for update.
- The footer shows the selected count and their total.
- The primary «Importar seleccionados» is disabled while nothing changed or any selected amount is
  invalid.
- Confirming sends the difference (`diffSelection`) in ONE `syncDueItems` call. Removal is
  explicit: the list is paged and searchable, so a due that was never loaded is never touched.
- The subtitle is the remittance (`documentNo · name`).

**Backend contract.** `remittanceDueItemsApi.js` calls the actions through `useApiFetch(apiBaseUrl)`,
and RemittanceHeaderHandler serves them:

| Action | Body | Answer (`response.data`) |
|---|---|---|
| `POST /remittance/{id}/action/availableDueItems` | `{ search, page, pageSize }`, with `page` 1-based (`FIRST_PAGE`; the action defaults to 1) and `pageSize` 20 (the action defaults to 50, max 200) | `{ items: [{ id, documentNo, invoiceId, salesTransaction, invoiceDate, dueDate, dueStatus, businessPartner, businessPartnerId, grandTotalAmount, outstandingAmount, currency, alreadyInRemittance, lineAmount, lineIds }], total }`. Included dues always come back |
| `POST /remittance/{id}/action/syncDueItems` | `{ items: [{ id, amount }], remove: [id] }` | `{ created, updated, removed, message }`, in one transaction. 422s: `ETGO_RemittanceLineAmountInvalid`, `ETGO_RemittanceDueItemNotAvailable`, `ETGO_RemittanceDueItemNotIncluded` (each with `invalidIds`), `ETGO_RemittanceDueItemsSelectionFailed`, `ETGO_RemittanceProcessedNotEditable` |
| `POST /remittance/{id}/action/refreshLine` | `{ lineId }` | `{ refreshed, amount, message }` (ETP-6516, the ↺ of «A remesar»): re-links a line whose detail received a payment after it was added to the free part of its due, in one transaction; the due's lines are replaced (new ids). 422s: `ETGO_RemittanceLineRefreshNotFound`, `ETGO_RemittanceLineRefreshNoDue`, `ETGO_RemittanceLineRefreshNothingFree`, `ETGO_RemittanceProcessedNotEditable`, `ETGO_RemittanceDueItemsSelectionFailed` |
| `POST /remittance/{id}/action/selectDueItems` | `{ ids }` | `{ created, message }`. Kept, no longer used by the SPA |

Which due items are offered (direction, account, organization, outstanding amount, not already in an
open remittance) is decided by the backend, following Classic's `REMSelectInvoicesAndOrders`.

**Messages.** On success a toast shows `remittanceDueItemsSyncedTitle` + `remittanceDueItemsSyncedContent` (`{created}`, `{updated}`,
`{removed}`); a refusal falls back to `remittanceDueItemsSyncError`. Round 3 keys: the column
labels `invoice` and `remittanceCol*`, `remittanceDueStatus*`, `remittanceDueItemsNoticeTitle/Body` (the note shows only when a listed row is already included in the remittance — never with an empty list or when none is),
`remittanceDueItemsFooter`, `remittanceDueItemsConfirm`, and the generic `boundedAmount*` /
`resetAmountTo`. A refusal is translated through `backendErrors.js`, using `messageKeys` first
and falling back to `remittanceDueItemsSyncError` / `remittanceDueItemsLoadError`. The three
round-3 refusals (`backendError.remittanceLineAmountInvalid`, `…LineAmountNotEditable`,
`…DueItemNotIncluded`) use the backend catalog's wording. The amount refusal leaves out the
maximum, because the backend sends it with no `messageParams` and the field already shows it
inline. Other keys of the window: `remittanceSelectFromInvoices`, `remittanceSelectDueItemsTitle`,
`remittanceSearchDueItems`, `remittanceNoDueItems`, `remittanceDueItemsLoadError` and
`remittanceLinesEmptyDescription`. The old picker's `remittanceDueItemsSelectedCount`,
`remittanceAddDueItems`, `remittanceDueItemsAdded` and `remittanceDueItemsAddError` were removed
in round 3.

### Invoice preview drawer (ETP-6516)

An invoice link in the window (the lines' Factura column, the picker's Factura column) no longer
navigates to the invoice window: it opens the same preview Facturas de venta shows when a row is
clicked, as a right-hand drawer over the remittance (title «Factura de Venta FV…» and contact, header
actions, summary card with Total / Contacto / Fecha / Estado / Entregado, Cobros, Emails, Documentos
relacionados, and the PDF on the left).

- **Mechanism.** The route `windows/custom/remittance/index.jsx` provides `RecordPreviewContext`
  around the generated page. The shared `RecordLink` asks it before navigating; the route previews
  only `/sales-invoice/<id>` and `/purchase-invoice/<id>` and declines every other route, so the
  contact and account links of «Antes de confirmar» (RemittanceFileCard) still navigate. No
  `decisions.json`, generator or `InlineLinesPanel`/`DetailView` change: no other window is affected.
- **Collections remittances** list sales invoices (PDF preview, `useInvoicePdf`); **payments
  remittances** list purchase invoices, which have no generated report: the left panel is the
  supplier's own document (attachment slot), with the same summary and sections.
- **Picker.** The drawer opens above «Seleccionar desde factura» (z-60 over z-50). The picker keeps
  its state and selection, Escape closes only the drawer, and focus returns to the link.
- **«Abrir factura»** closes the drawer and navigates to the invoice window.
- A failed PDF shows «No se pudo generar el PDF de la factura» in the left panel and the rest of
  the drawer keeps working. A record that cannot be read shows «No se pudo cargar la factura» with
  the same «Abrir factura» button.
- The drawer is lazy-loaded (it carries the PDF viewer). It follows the access tier of the invoice
  windows (read-only hides Send / Add collection).

### Status (`Remittance_Status`, reference `REM_RemittanceStatus`)

| Code | en_US | es_ES |
|---|---|---|
| `PE` | Pending | Pendiente |
| `PR` | Processed | Procesada (Pendiente de envío) |
| `SB` | Sent to bank | Enviada al banco |
| `CT` / `PT` | Fully collected / Fully paid | Cobrada total / Pagada total |
| `CP` / `PP` | Partially collected / Partially paid | Cobrada parcial / Pagada parcial |
| `AN` | Voided | Anulada |

REM's own processes set the value (`org.openbravo.module.remittance`, `feature/ETP-6148`). Etendo GO has no observer for it and never writes it. Settlement and return rows update it through `REM_SettleProtest`. A writer that inserts `REM_REMITTANCELINE_CANCEL` / `REM_REMITTANCELINE_RETURN` rows without going through it leaves the status stale (see the `status-bypassed-by-sql` item in `flags-registry.json`).

**Existing remittances are not backfilled** (accepted by the user on 2026-11-06). A remittance that
existed before the column gets the default `PE` and keeps it until one of REM's processes (process,
reactivate, settle, return or their undo) refreshes it.
- It shows «Pendiente» in the list, the detail pill and the status filter.
- If its type is one Etendo GO provisioned, it counts as open (`PE`, `PR`, `SB`, `CP`, `PP`).

Tracked as `existing-remittances-not-backfilled` in `flags-registry.json`.

**Labels.** The AD list ships English names only, so `decisions.json` points every code at an i18n
key: `remittanceStatus.enumValues` (`{ value, name: "remittanceStatusPe" }` … `remittanceStatusAn`) and
`window.statusEnumLabels` (same map). The keys live in `genericLabels` of `en_US`, `es_ES` and
`es_AR`. They reach the grid badge, the status quick filter, the advanced filter and the detail
status pill. The status is not a form field (`form: false`). Without the override the detail pill
showed the raw code.

**Tones.** `remittanceStatus.enumVariants` declares the per-code tones:

| Code | Tone |
|---|---|
| `PE` | neutral |
| `PR` | warning |
| `SB` | info |
| `CT`, `PT` | success |
| `CP`, `PP` | caution (ETP-6516; was warning, now distinct from AN `destructive`) |
| `AN` | destructive |

The generator already emits `enumVariants` on the column. A `status` column honours it through
`resolveStatusTone(code, col.enumVariants)` (`lib/statusToneOverride.js`), in the grid cell
(`DataTable.cellRenderers.jsx`) and in the "All statuses" quick-filter pill (`ListFilterBar.jsx`).
These codes are ambiguous across windows (`PR`, `AN`, `CP`), so they are not added to the global
`getStatusTone` catalog.

**Detail status pill.** `DetailView` takes a `statusEnumVariants` prop (`{ code: tone }`) and hands it to
`DocumentStatusPill` as `enumVariants`, which resolves the tone with the same `resolveStatusTone`, so
the pill matches the grid chip. A code the map does not declare keeps the global tone; a window
without the prop is unchanged. The generated page does not emit the prop, so the window's route
(`tools/app-shell/src/windows/custom/remittance/index.jsx`) passes `statusEnumVariants` itself, read
from `decisions.json` (`entities.remittance.fields.remittanceStatus.enumVariants`, the same map the
grid column uses), and the page spreads it onto `DetailView`. A regeneration keeps it, and the
caller's own props win. It needs no `schema_forge_core` change; a future generator that emits the
prop from the status field would make the route's line redundant.

Not covered, needs `schema_forge_core`:
- **Filter order.** None of the codes is in `STATUS_ORDER`, so the status filter lists them
  alphabetically (AN, CP, CT, PE, PP, PR, PT). That catalog must stay identical to the core copy
  (`statusBadge.coreParity.test.js`).

### Flujo por pasos (ETP-6247, UI)

`PE` → **Confirmar** → `PR` Pendiente de envío → **Enviada al banco** → `SB` → **Cobrada/Pagada** → `CT`/`PT`.
Also `PR` → **Cobrada/Pagada** directly, and `SB` → **Volver a pendiente de envío** → `PR` (the way back, then
`PR` → `SB` again). There is no way back from `CT`/`PT`.
The advance is not a header button: **the status chip itself is the selector** (the Linear / Jira / Holded
pattern). The backend rules (what each step creates and settles) are in `neo-headless.md`; this is what
the SPA shows:

| Status | Chip (tone) | Header actions | File actions |
|---|---|---|---|
| `PE` | Pendiente (neutral) | Confirmar | «Antes de confirmar» |
| `PR` | Pendiente de envío (warning), selector | Reactivar, **Descargar fichero** (top bar) | none |
| `SB` | Enviada al banco (info), selector | Reactivar, **Descargar fichero** (top bar) | none |
| `CT` / `PT` | Cobrada / Pagada (success) | Devolver (CT), **Descargar fichero** (top bar) | none |
| `CP` | Cobrada parcial (caution) | Devolver (what is left), **Descargar fichero** (top bar) | none |

**Status chip selector** (`artifacts/remittance/custom/RemittanceStatusSelector.jsx`, declared as
`window.customComponents.topbarExtra`). On a `PR` or `SB` remittance the plain status pill is hidden
(`WINDOW_HIDE_STATUS_PILL_FOR.remittance` in `detailViewHelpers.jsx`, the existing per-window hook, so
`DetailView.jsx` does not grow) and the selector takes its place: the same chip with a small chevron, a
hover state and a pointer cursor. Clicking it opens a popover with the three flow statuses as chips
(`RemittanceStatusChip`, the same one as the row menu's submenu): the current one dimmed and marked
(`aria-current`), the valid transitions clickable — from `PR` «Enviada al banco» and «Cobrada/Pagada», from
`SB` «Pendiente de envío» and «Cobrada/Pagada». The steps, their dialogs and their visibility (each
process override's `displayLogicRaw`, evaluated on the record) live in ONE module,
`artifacts/remittance/custom/remittanceStatusFlow.js`, shared with the row menu. `isStepAllowed` refuses
every step on a record without a status (the `markCollected` gate is a negative list, which an empty
status would pass). Choosing one opens the same
dialog as the grid. On `PE`, `CT`, `PT`, `CP`, `PP` and `AN` the selector renders nothing and the plain pill stays.
`markSent`, `markPendingSend` and `markCollected` stay declared in `processOverrides` (`exclude: true`)
because the selector, the row menu and their drift test read their `displayLogicRaw`; the backend actions
are reachable from MCP/NEO as before.

The three step dialogs (`RemittanceSentDialog`, `RemittancePendingSendDialog`, `RemittanceCollectDialog`,
`ActionChoiceModal` with no options) open with `RemittanceStatusChange`: the shared `StatusTag` twice,
labelled as the header chip, with an arrow («Pendiente de envío → Enviada al banco», «Enviada al banco →
Pendiente de envío», «<current status> → Cobrada/Pagada»: the collect dialog's «from» chip is the
remittance's current status, `PR` or `SB`), then one sentence of what the step does. «Pasar a Enviada al
banco» and «Volver a pendiente de envío» are informational (only the status changes; payments and invoices
are untouched). «Pasar a Cobrada/Pagada» shows the receipts, the total and the fecha esperada (the
settlement date) and warns that the payments are settled at that date and the invoices become collected
(paid). Each posts its action itself, toasts, refreshes and closes; a refusal (422
`ETGO_RemittanceMarkSentNotAllowed`, `…MarkPendingSendNotAllowed`, `…MarkCollectedNotAllowed` / `…Failed`)
is toasted translated (`backendErrors.js`) and the dialog stays open.

**Collection or payment (CP-14).** `artifacts/remittance/custom/remittanceDirection.js` is the one place
that answers it: the settled status (`CT`/`CP` collection, `PT`/`PP` payment), else the type's `direction`
from the type selector (asked once per account and type for the whole page), else
`sepaFileData.collection`, else the readiness `scheme` (`CORE` / `SCT`). `directionalKey(key, direction)`
picks the payment variant (`<key>Payment`) and `settledStatusFor` the `PT` chip. A payment remittance
reads: «Pagada» in the selector, the row menu and the collect dialog's chip; the collect dialog's title,
date label, warning, primary, success and error (`remittanceCollect*Payment`, `…Payment`); the sent
dialog's effect (`remittanceSentEffectPayment`); the confirm dialog's info banner
(`remittanceConfirmInfoPayment`) and its grouping cards («Agrupar por proveedor», «Una única transferencia
por proveedor…», `remittanceGrouping*Payment`); and the PR/SB status banners. The lines' partner column
reads «Cliente/Proveedor» (`decisions.json`, `lines.businessPartner.labels`). Unknown direction keeps the
collection wording.

### Returns (ETP-6247)

The case where the bank does NOT collect one invoice of a confirmed remittance. First version: it is
registered manually, per line, and only on a **collection** remittance (a payment remittance shows
nothing). Importing the bank's return file, undoing a settlement and voiding are out.

**Backend contract** (spec `remittance`, same `sepa-remittances` flag, 403 when off):
- `POST …/action/returnState` `{}` → `{ collection, hasReturns, lines: { <lineId>: { state, returnable, reasonCode, returnDate, paymentId, paymentLineIds } } }`.
  `state` is PENDING, PROCESSED, SETTLED or RETURNED. `returnable` is true only for a settled line
  nothing blocks; otherwise `reasonCode` is NOT_PROCESSED, NOT_SETTLED, ALREADY_RETURNED,
  NOT_A_COLLECTION, POSTED or RECONCILED. `paymentLineIds` are the lines that share the payment
  (grouping GGP or GGPD): a return takes them all.
- `POST …/action/returnLines` `{ fieldValues: { lineIds, returnDate? } }` → `{ status, returned, returnPaymentId, returnPaymentDocumentNo }`.
  All or nothing. `returnDate` defaults to today and cannot be in the future. The status afterwards is
  `CP`, even if every line is returned. Refusals are 422 with a localized `error.message`:
  `ETGO_RemittanceReturnNotAllowed` (also `error.problems: [{ lineId, reasonCode, documentNo, message }]`,
  the codes above plus SHARED_PAYMENT), `…ReturnLineNotFound`, `…ReturnDateInvalid`, `…ReturnFailed`.
  No `backendErrors` mapping: the message is already localized.

**UI**
- **«Devolver»** is a header process declared in `decisions.json` (`processOverrides.returnLines`:
  `add`, `primary-danger`, `confirmModal`, `requiresLines`, `displayLogicRaw`
  «not PE/PR/SB/PT/PP/AN» on the data key `remittanceStatus`, i.e. only on Cobrada `CT` or partially collected `CP`, never before it is collected). Its
  click goes to `customComponents.processConfirmModal` → `RemittanceProcessConfirmModal` →
  `RemittanceReturnDialog`, the same routing as «Confirmar». A payment remittance cannot be told
  apart from the record, so the button shows on it too; the dialog then says that only collection
  remittances accept returns (from `returnState.collection`) and offers no list.
- **`RemittanceReturnDialog`** is built on `ActionChoiceModal` with ZERO options (the modal now allows
  it: no question, no choice card, just the summary strip, the body and the footer). It reads
  `returnState` and the lines (`GET /lines?parentId=…`) on open and uses the shared controls, copied
  from `DocumentPickerModal`, the sibling picker:
  - the search box (`Search` icon + the picker's input classes);
  - «Seleccionar todo» / «Deseleccionar todo» (`SquareCheck` button, the `selectAll` / `deselectAll`
    keys; it takes the visible returnable lines);
  - the shared `Checkbox`, and `role="option"` rows (hover, selected state, spacing, a row click toggles);
  - the shared `DateField` for the return date (locale order, default today).
  It lists **one row per bank instruction** (payment), not per line (ETP-6247): with a grouping
  (GGP / GGPD) several lines (invoices) share one payment, one instruction to the bank, and a return
  always takes the whole payment. `groupReturnLines` groups the lines by `returnState.lines[id].paymentId`
  (a line without a payment is its own row); `returnGroupSummary` builds the row from
  `returnLineSummary` of each line. A one-line payment reads as before («FV1000091 · Cliente»); a
  grouped one reads «Cliente · N facturas» (`remittanceReturnInvoiceCount`, or «Varios clientes»,
  `remittanceReturnSeveralPartners`, when the partners differ) with the invoice numbers below,
  truncated with the full list in `title`, and the `formatCurrency` sum as the amount. A returnable row
  is enabled; the others are dimmed, `aria-disabled`, and show why (`remittanceReturnReason*`, or
  «Devuelta el {date}»), from the first line of the payment that cannot be returned. Ticking a row
  selects every line of its payment (`toggleReturnSelection` takes the row's line ids, plus their
  `paymentLineIds`); «Seleccionar todo» takes every line of the visible returnable rows
  (`selectAllReturnable`). The search matches the invoice or partner of ANY line of a row. The POST is
  unchanged: `returnLines` still receives the ids of every line of the selected payments. The summary's
  KPI is labelled «Facturas» (`remittanceConfirmInvoices`) and counts the selected invoice lines (`selectedLines.length`; display only, the payload is unchanged). The list scrolls (`max-h-56`). `DateField` has no `maxDate`
  (only `minDate`), so a later day is accepted by the field and refused by the dialog:
  `remittanceReturnDateFuture` under the field and the primary disabled; a `maxDate` would need
  `schema_forge_core`. A danger `InfoBanner` says each selected collection is voided with all its
  invoices, which are pending again, and the remittance ends partially collected. A 422 `ETGO_RemittanceReturnNotAllowed` lists
  `error.problems` and keeps the dialog open.
- **After success:** toast, `onRefresh` (re-reads the header and the lines, so the chip and banner show
  `CP`) and close.
- **Lines grid:** the «Estado del recibo» column shows `payment.status`. A return voids the payment
  (`RPVOID`), which read «Anulado»; `lines.status.enumValues` in `decisions.json` now names `RPVOID`
  «Devuelto» (`remittanceReceiptReturned`), so a returned receipt reads as returned. The other codes
  keep their existing labels. It needs a regeneration (done by `make regen`).
- There is no extra section on the page: an earlier «Devoluciones» card under the lines was removed.

Testids: `remittance-return-dialog`, `-count`, `-total`, `-date-label`, `-loading`, `-load-error`,
`-not-collection`, `-search`, `-select-all`, `-lines`, `-line` (`data-state`, `data-code`), `-check` (the Checkbox label),
`-note`, `-date` (the DateField input), `-date-error`, `-warning`, `-problems`, and the dialog's primary button `action-confirm-modal`.

**One label for the remittance date (ETP-6247).** `Duedate` is labelled «Fecha esperada» / "Expected date"
(`window.labelOverrides`, Classic's own name for it) in the list, the header form and the dialogs, for
collection and payment remittances alike: the date the remittance is expected to be executed. In GO it does
two things: (a) it limits which due items are offered (expected date on or before it, Classic's rule,
`RemittanceDueItems`); (b) it is the date «Marcar como cobrada/pagada» (`markCollected`) settles on, i.e. the
date and accounting date of the financial account transaction (`RemittanceProcessHookImpl.settleOnDueDate`),
and its warning says «a su fecha esperada». It is NOT the date written in the SEPA file: the file takes the
date of each bank instruction (`REM_Instruction.DueDate`), which is the due item's expected date, or the
remittance's transaction date when that is later (REM moves overdue ones); grouping by business partner uses
the latest date of the group, and the payment carries that same date. The «Confirmar» dialog and its
«¡Remesa confirmada!» card use the same label (`remittanceConfirmDueDate`), and the backend refusals
(`ETGO_RemittanceDueDatePast`, `ETGO_RemittanceTypeOrAccountMissing`) say «fecha esperada». The «Marcar como
cobrada/pagada» dialog's own date row keeps its CP-14 wording («Fecha de cobro» / «Fecha de pago»): it shows
the settlement date.

**Info icon on «Fecha esperada» (ETP-6247).** On the header form, `dueDate` declares
`"customRenderer": "RemittanceDueDateInfo"` (`artifacts/remittance/custom/RemittanceDueDateInfo.jsx`, a
`labelAdornment` component): an `InfoIcon` button beside the label, outside the `<label>` so the date input
keeps the accessible name «Fecha esperada». One text for both directions (`remittanceDueDateInfo`: invoices
due up to the date are offered; it is the date of the account transaction when the remittance is marked as
collected or paid; the SEPA file normally carries each invoice's due date). It is the shared `InfoTooltipButton` (`openOnClick`, the same icon as «Esquema de adeudo» and «Identificador del acreedor»), a real `type="button"`
with `aria-label` (`remittanceDueDateInfoLabel`): keyboard focus opens the tooltip, Escape closes it, a click
or tap opens it, and it never submits the form. It is also shown on a confirmed (read-only) remittance. It
is not in the list column header nor in the dialogs.

**Date columns, no overdue dot (ETP-6247).** The list's «Fecha» (`transactionDate`) and «Fecha esperada»
(`dueDate`), and the lines' «Fecha factura» (`invoiceDate`) and «Vencimiento» (`dueDate`), declare `"dot": false`
in `decisions.json`: a remittance date is not a due date, so the generic red/green overdue dot is not shown. (Figma shows a red overdue dot on the list date; ETP-6516 keeps it out on purpose.)

### Figma restyle (ETP-6516)

Visual restyle of the list, header and popups to the Figma design (file «Etendo AI 2026», key `6cMWBbmrAt65GwZCT5YIF1`, page SaaS, row «Remesas»). **No functional change**: same actions, endpoints and processes.

- **List:** the status tone of `CP` / `PP` is `caution` (red-orange), distinct from `AN` `destructive` (`enumVariants` in `decisions.json`; the `PR` tone is `warning`, `SB` `blue`, the Figma Badge Blue #2B48BC on #EBEFFF, ETP-6516). Lines column order: see the Lines table.
- **Status banners** (`RemittanceStatusBanner.jsx`): each status has TWO keys, `remittanceBanner*Title` (the title) and `remittanceBanner*` (the description), both read by `RemittanceStatusBanner.jsx` (`titleKey` + `key`) and rendered by `RemittanceBannerText` (title on its own line, description under it in normal weight). The Payment and File variants (`…ProcessedPayment`, `…SentPayment`, `…CollectedFile`, `…PaidFile`) swap only the description and reuse the base title. The draft (`PE`) banner is `inline`: title and description on one line.
- **Download button** (`RemittanceDownloadButton.jsx`): always the labelled «Descargar fichero SEPA» button with the download icon (`data-labelled="true"`) on PR / SB / CT / PT / CP / PP; the icon-only square and its tooltip were removed.
- **«Datos para el fichero SEPA»** (`RemittanceSepaFileData.jsx`): the read-only IBAN and creditor identifier are drawn as disabled inputs (grey box, `VALUE_BOX`).
- **Empty lines state** (`RemittanceBottomPanel.jsx`): a primary «+ Añadir facturas» button (`remittanceSelectFromInvoices`; es_AR «Agregar facturas»; previously «Seleccionar desde factura»); the picker popup (`SelectDueItemsModal`, on `DocumentPickerModal` with `selectAllPlacement: 'header'`, `footerCountKey: 'remittanceDueItemsFooterCount'` and `footerCountOneKey: 'remittanceDueItemsFooterCountOne'`: «1 seleccionada» / «N seleccionadas», then « · 243,21 €» with a middle dot so the amount cannot be read as negative; the confirm button is «Importar seleccionadas (N)», feminine after the rename vencimientos → facturas, on purpose different from Figma) is titled «Seleccionar facturas» (`remittanceSelectDueItemsTitle`), and what is picked is worded «facturas» everywhere. The footer trigger next to the total stays an outline button with the same label.
- **Lines empty state** (`RemittanceBottomPanel.jsx`): passes `title={ui('remittanceLinesEmptyTitle')}` and `appearance="figma"` to `LinesEmptyState` (optional props, the defaults keep every other window unchanged): no grey card and no file icon, a centred Plus Jakarta Sans 600 20/28 title, a 12/20 description (`#282833`) in a 340px column (two lines), and the primary button 16px below it (`BUTTON_PRIMARY`: `bg-primary` blue, white text 14/24 medium, `h-8`, `px-3`, `rounded-lg`, plus icon; label «Añadir facturas», a deliberate deviation from Figma's «Añadir vencimientos»), on the plain white tab area.
- **Status chips without the tone icon** (as Figma): the remittance route passes `statusShowIcon={false}` to `DetailView` (header pill) and `RemittanceStatusChip` renders `DocumentStatusPill` with `showIcon={false}`; tones are kept. In the step dialogs `RemittanceStatusChange` draws its chips larger (`text-sm`, `LARGE_CHIP`).
- **`RemittanceStatusChange`** is the shared «Estado actual → Nuevo estado» panel of the step dialogs (Sent, Collect, PendingSend). The Reactivate dialog does not use it. `RemittanceBannerText` (title + description) also lives in that file and is shared by the banners and the dialogs' info/warning banners.
- **Confirm dialog** (`RemittanceConfirmDialog.jsx`): `width={920}` (wide enough for the «Agrupar por cliente y vencimiento» title on one line, as in Figma; capped at `100vw - 32px`) (the confirmed step 700); the info banner goes through `ActionChoiceModal`'s `aboveOptions` slot, before «Agrupación»; `optionTone="primary"` paints the selected grouping card blue. The success step is a «Resumen de remesa» summary grid (`ConfirmedCell`). It keeps the 3 grouping cards (`P`, `GGP`, `GGPD`) although Figma shows only `P` and `GGPD`.
- **Collect dialog:** the warning banner is blue info. **Return dialog** (`RemittanceReturnDialog.jsx`): a table (checkbox, Recibo, Cliente, Importe) with a select-all; its «Facturas» KPI counts the selected invoice lines (display only, the payload is unchanged).
- **Shared `ActionChoiceModal`** gained three optional props, defaults unchanged: `primaryTone` (`'danger'` = destructive token), `primaryIcon` (`'check'` or a node, shown instead of the arrow) and `width` (px, replaces the 720px width, still capped at `100vw - 32px`). Reactivate uses `primaryTone` and `width` (600); Return uses `primaryTone` and `width` (632).
- **Lines tab type scale (Figma, remittance-only).** `windows/custom/remittance/remittance-lines.css`, imported by `index.jsx` and scoped under `.remittance-lines-figma` (a `display: contents` wrapper the route puts around the window), sets the generic grid's missing metrics: header cells `line-height: 16px` + `letter-spacing: -0.005em` (12px / 600 come from the panel), body rows `line-height: 20px` (14px / 400 from the panel), and the invoice link underline in the text colour with a gray ↗ (`--sf-icon-outline-secondary`). Before, the page's 24px line-height leaked into both. Row and header heights (41px) are fixed by the panel, so only the text changes. Opt-in by scope: no shared component changed, every other window renders as before. A generic `decisions.json` option would need the core generator and a new DetailView prop (DetailView may not grow), so the window owns it.
- **Notifications as the design-system Alert** (Figma «Alert · Inline», centred at the bottom): `RemittanceRoute` calls `useNotificationStyle('centered')` and the window's files import `toast` from `@/lib/notify.jsx` (a sonner-compatible facade) instead of `sonner`, so its toasts are `AppToast` strips (hugs its content, 417px minimum, 2px accent on the left, icon + one line + ✕, `position: 'bottom-center'`) while every other window keeps the plain bottom-right toast (`docs/ui-customization.md`, «AppToast and `notify`»). Texts (Figma wording): create `recordCreated.remittance` «Remesa creada correctamente.» (a spec-specific entry that `useEntity`'s `getSaveSuccessMessage` prefers over the generic «Registro creado»; a plain save keeps «Registro guardado»); status change (`remittanceSentSuccess`, `remittancePendingSendSuccess`, `remittanceCollectedSuccess` / `…Payment`) «Estado actualizado correctamente.»; adding / removing invoices a title `remittanceDueItemsSyncedTitle` «Remesa actualizada.» plus, on the same line, `remittanceDueItemsSyncedContent` «N añadidos, N modificados, N quitados.» (`{created}` / `{updated}` / `{removed}`; `toast.success(title, { content })`, title in 600 and content in 400). Both «Añadir facturas → Importar» triggers (empty state and bottom panel) refresh without a reload and toast at once; returns (`remittanceReturnSuccess` / `…One`) «Devoluciones registradas correctamente.» (no count).
- **Deviations from Figma, kept on purpose (decided with the product owner):**
  - the return button still reads «Devolver» (Figma «Devolver recibos», decision 2026-12-01); the return dialog keeps «recibos» for the table and «Facturas» in the KPI;
  - the field keeps the name «Fecha esperada» (Figma: «Fecha de cargo/abono»);
  - the list keeps the «Documentos» and «Total» columns (the designer will add them to Figma);
  - the 3rd grouping option (`GGP`) and the «Volver a pendiente de envío» dialog are not in Figma;
  - «Remesa financiada» (in Figma) is not implemented: there is no data for it;
  - the red overdue date dot in Figma is not implemented (see «Date columns, no overdue dot»);
  - the generic top bar (Cancel / delete / kebab) is not restyled.

### Collection option: «Esquema de adeudo»

One header field that fills a free column of the header form's own grid, in the row of «Nombre» and «Fecha» (the footer is `inlineInHeaderCard`, so its fragment is spliced into that grid; the cards below span the full row)
(`artifacts/remittance/custom/RemittanceAdvancedOptions.jsx`, rendered by the same `formFooter`), **before the first
save**, only when the selected remittance type is a **collection**. The type is known from `direction`
(`'collection' | 'payment'`) on each item of the type selector
(`GET remittance/selectors/remittanceType?FIN_Financial_Account_ID=<id>`), which the block reads itself; if the
backend does not send it, the block degrades to `sepaFileData.collection === true` (a saved remittance).

| Option | Column / field | Values |
|---|---|---|
| «Esquema de adeudo» (select, with an (i) help) | `REM_REMITTANCE.DD_SCHEME` / `directDebitScheme` | «Core» (default), «B2B (interempresas)» |

- It travels in the header's create/update (`onChange('directDebitScheme', …)`, saved by «Guardar»), like the IBAN.
  It is `editable`, `form: false` in `decisions.json`. Untouched, nothing is sent (the server defaults to Core).
- Editable only before processing; afterwards read-only as the same disabled grey input the other read-only header
  fields use, holding «Core» / «B2B (interempresas)» (422 `ETGO_RemittanceProcessedNotEditable`).
- **Collection only.** On a **payment** remittance the scheme is **hidden**, not disabled, in every state (new,
  editable, processed); an unknown direction keeps it hidden too. When the type turns out to be a payment while the
  form still carries `B2B` from a collection, `RemittanceSepaFileData` resets it to `CORE`, which the server
  accepts and drops.
- Financed remittances (Classic Remit for Discount) are not supported in GO.
- 422 `ETGO_RemittanceSchemeInvalid` and `ETGO_RemittanceOptionsCollectionOnly` map to
  `backendError.remittanceSchemeInvalid` / `backendError.remittanceOptionsCollectionOnly`.
- `sepaFileData` also answers `directDebitScheme` (`null` on a payment remittance).

### SEPA creditor identifier

REM stores the bank account default and the collection's own identifier separately. A collection
gets the account default from the server when it is created (the database copies nothing); older collections without a copy take the account's
first value on confirmation. The file uses the remittance's copy, so later changes
to the bank account apply to future collections only. The UI is described under «Datos para el fichero
SEPA» above; the account's field in [financial-account-management.md](financial-account-management.md).

## Ticket fields not covered by a Classic column

These need a new column, which the scope rules out, or a later task. None was invented:

| Ticket field | Status |
|---|---|
| List "Tipo" (collection / payment) | covered by the `remittanceType` name |
| List "Nº de documentos" and "Total" | **not covered**. Both are aggregates of the lines; there is no Classic column |
| Header SEPA scheme | covered by the `remittanceType` name. There is no separate field |
| Header creditor identifier | stored on the collection header in REM |
| Line due date | covered: «Vencimiento», property path `paymentScheduleDetail.invoicePaymentSchedule.expectedDate` |
| Line invoice number | covered: «Factura», property path `….invoice.documentNo` |
| Line business partner | covered: «Cliente/Proveedor», property path `paymentScheduleDetail.businessPartner` (declared in decisions; Classic has no field for it) |
| Line status | **not covered**. The Classic `payment.status` property-path field could now be served, but it is not shown: the payment is empty until the remittance is processed |

## New remittance defaults (ETP-6516)

A new remittance opens with **Cuenta, Tipo de remesa and Nombre empty** (Figma «Remesas Nuevo»). The
generic first-combo-option fallback (`NeoMandatoryDefaultsService`, Classic parity) is unchanged and
other windows keep it; `RemittanceHeaderHandler#afterHandle` (DEFAULTS surface, every channel)
drops `financialAccount` and `remittanceType` (and their `$_identifier`) for this entity only. Until an
account is chosen the type selector stays disabled and the SEPA panel shows «Elige una cuenta…». **The user chooses the type:** the type selector answers `autoSelect: "single"`, and the SPA's `DependentSelect` (generic, opt-in by that response key) fills the type only when the account offers exactly ONE; with two or more it is cleared and left empty. An account change also resets the name placeholder to the generic wording until a type is chosen. **API clients must send both:** a create (REST, batch, MCP) without `financialAccount` or `remittanceType` is refused with 422 `ETGO_RemittanceAccountRequired` / `ETGO_RemittanceTypeRequired` («Elige la cuenta de la remesa.» / «Elige el tipo de remesa.», `backendError.remittanceAccountRequired` / `remittanceTypeRequired`); the form already requires both. Updates are unaffected.
Fecha and Fecha esperada keep their `@#Date@` defaults. IBAN and creditor identifier follow the
account the user picks (`RemittanceHeaderWrites`).

**Nombre is a suggestion (option A).** The field starts empty and the suggestion is its placeholder.
It travels as the display-only companion key `name$_placeholder`: in the defaults response (generic
wording, no type yet: «Remesa diciembre 2026») and in the answer to the `dueDate` / `remittanceType`
callouts (`updates["name$_placeholder"] = {value}`: «Cobros / Pagos diciembre 2026»). `EntityForm` shows
`data["<field>$_placeholder"]` as the placeholder of a plain text input (generic, opt-in by data;
`lib/fieldPlaceholder.js`), and `useEntity` never sends that key (`shouldSkipPayloadField`,
`buildPatchPayload`, like `$_identifier`). `decisions.json` keeps `name.required: true` (the AD column
is NOT NULL; the form shows the asterisk): the generic required-field validation
(`lib/requiredFields.js`, also the «Añadir líneas» guard) treats an EMPTY required field that carries a
non-blank `<field>$_placeholder` as satisfied, because that companion is the server's promise to store
the suggestion. The suggestion is never copied into the value, so the payload still omits the empty name;
on create the server stores the suggestion when the body has a `dueDate` and no name
(`RemittanceNameCallout.fillSuggestedName`), so a remittance never has no name.
A name the user typed is never overwritten (the callout never writes the value of `name`).

## Selectors and callout

- `financialAccount`: `GET /sws/neo/remittance/remittance/selectors/financialAccount`, filtered in
  the remittance header handler's `handle()`. It does not use a `SelectorContextPolicy`, because
  that would also filter every other financial-account selector.
- `remittanceType`: `GET /sws/neo/remittance/remittance/selectors/remittanceType?FIN_Financial_Account_ID=<id>`
  (`dependsOn.filterKey`). The account also travels in the selector context
  (`source: field, field: financialAccount`).
- **Older Bank accounts (CP-16 of ETP-6148).** A Bank account created before the
  `sepa-remittances` flag was on (or with it off) never got the two remittance payment methods, so
  it used to be missing from the account selector. Both selectors are pure reads:
  - `financialAccount` lists it next to the linked accounts (a Bank account with no
    remittance-method link at all);
  - `remittanceType` offers it the client's remittance types, the ones it will be linked to. A
    client that was never set up for remittances has none, so nothing is offered yet.

  Picking an account calls the header action `prepareRemittanceAccount` (POST `{accountId}`,
  record id `new` or the remittance). It sets the account up: the client's remittance setup when
  it has none, then the account's two links. It answers `{status: NOT_NEEDED | PROVISIONED,
  accountId}`, after which the type selector offers the types. It answers 422
  `ETGO_RemittanceAccountNotBank` for a Cash or Card account, 422
  `ETGO_RemittanceAccountNotEur` for an account not in euros (nothing is set up) and 422
  `ETGO_RemittanceAccountNotAllowed` when the account cannot be set up; nothing is kept then.
  The header save does the same as a fallback, with the same 422. EUR only (see the next bullet). An account whose
  links were deactivated when it stopped being Bank is neither offered nor set up again. Backend:
  `RemittanceSepaProvisioning.isNeverLinkedBankAccount` / `provisionIfNeverLinked`,
  `RemittanceAccountPreparation`, `RemittanceHeaderWrites.provisionNamedAccount` (`com.etendoerp.go` `docs/neo-headless.md` §4.6c).

  **In the SPA** (`RemittanceSepaFileData.jsx`, the header's `formFooter`, which already watches the
  account): every account pick runs `prepareRemittanceAccount` (`sepaFileDataApi.js`), because nothing on
  the selector item says whether the account was ever set up, and NOT_NEEDED is one cheap query. It does
  not run on load, on a processed remittance or when the account is cleared, and only the latest pick's
  answer counts.
  - **PROVISIONED:** the type selector read its options as soon as the account changed, before the account
    was set up. The block dispatches `requestDependentSelectorRefresh(<field>)`
    (`tools/app-shell/src/lib/dependentSelectorRefresh.js`) for every header field whose
    `dependsOn.field` is `financialAccount` in `decisions.json` (today `remittanceType`). The shared `DependentSelect` (EntityForm)
    listens for its own field key and re-reads its options with the same parent value, then auto-selects
    the first type as on any parent change. A generic, opt-in hook: a field nobody dispatches for is
    unchanged. A request overtaken by the refresh no longer writes its stale options.
  - **422 `ETGO_RemittanceAccountNotAllowed` / `ETGO_RemittanceAccountNotBank` /
    `ETGO_RemittanceAccountNotEur`:** toasted through `backendErrors.js`
    (`backendError.remittanceAccountNotAllowed`, reworded: «No se ha podido preparar esta cuenta bancaria
    para remesas. Elige otra cuenta.»; `backendError.remittanceAccountNotEur`: «La cuenta de la remesa debe
    estar en euros.») and the account is cleared (`financialAccount` and its `$_identifier`).
  - **Any other failure** (403, 404, network) is not shown: the header save provisions too and reports it.
- **EUR-only accounts (ETP-6247, product decision 2026-11-30).** Only a financial account in euros can be
  used for a SEPA remittance. The `financialAccount` selector lists only EUR Bank accounts; the
  `remittanceType` selector offers no type for an account in another currency; the header save,
  `prepareRemittanceAccount` and `sepaFileData` answer 422 `ETGO_RemittanceAccountNotEur` (no remittance
  methods are ever set up on such an account, neither lazily nor when the account is created with the flag
  on); and «Confirmar» / `process` of a draft saved on a non-EUR account before the rule answer the same 422
  before any payment is created. Invoices already follow the account currency (`availableDueItems` only
  offers invoices in the account's currency); there is no currency conversion. Backend:
  `RemittanceSepaProvisioning.isEurAccount` (one predicate), `com.etendoerp.go` `docs/neo-headless.md` §4.6c.
- The Classic callout `REM_RemittanceType_FinAccount` runs when `REM_Remittance_Type_ID` changes.
  It re-lists the accounts that carry the type's payment method (a combo result with entries and no
  selected value), sets `isdiscount`, and then runs `RemittanceSepaDefaultsCallout` (see
  *Regeneration* below). In GO it does not overwrite the chosen account.
  In the Classic form it can: `FIN_Financial_Account_ID` is mandatory, so for a combo without a
  selected value core picks the first entry (`SimpleCalloutInformationProvider.manageComboData`),
  `FormInitializationComponent` treats it as changed and re-runs the account's callout, and the
  list has no `ORDER BY`, so a type change may switch the account to any account carrying the
  payment method (pre-existing, not changed by ETP-6463).

## Files

- `artifacts/remittance/decisions.json`, generated output under `artifacts/remittance/generated/web/remittance/`.
- ETP-6516 invoice preview drawer: `components/contract-ui/InvoicePreviewDrawer.jsx`,
  `invoicePreviewTarget.js`, `RecordPreviewContext.js` and the `RecordLink.jsx` opt-in (see «Invoice
  preview drawer»); provided by the route `windows/custom/remittance/index.jsx`.
- `agent-prompts/remittance/spec.md`.
- `cli/config/regen-windows.json` (entry `remittance`).
- `tools/app-shell/src/windows/custom/remittance/index.jsx` (route guard), `windows/registry.js`
  (`customLoaders.remittance`), `menu.json` (Treasury, after `payment-out`).
- `tools/app-shell/src/lib/statusToneOverride.js` (per-column status tones).
- `artifacts/remittance/custom/RemittanceBottomPanel.jsx`, `SelectDueItemsModal.jsx` and
  `remittanceDueItemsApi.js` («Seleccionar desde factura»), on the generic
  `components/contract-ui/DocumentPickerModal.jsx`, `ResettableAmountInput.jsx`, `RecordLink.jsx`
  and `lib/boundedAmount.js`. The shared `InvoicePickerModal.jsx` is back to its pre-ETP-6148
  shape: the optional row props round 2 added for remittance were removed in round 3.
- ETP-6247: `artifacts/remittance/custom/remittanceFileApi.js` (fileReadiness / confirm /
  downloadFile, generated on the fly), `RemittanceFileCard.jsx` («Antes de confirmar» / the returned-receipts
  notice, rendered by `RemittanceSepaFileData.jsx`), `RemittanceConfirmDialog.jsx` (routed from
  `RemittanceProcessConfirmModal.jsx`), and the CT/PT file texts in `RemittanceStatusBanner.jsx`.
- ETP-6247 status flow: `remittanceStatusFlow.js` (the steps, their dialogs and visibility, shared by
  `RemittanceStatusSelector.jsx` and the route's row menu), `RemittanceReactivateDialog.jsx` (ETP-6516), `RemittancePendingSendDialog.jsx` (SB → PR,
  `markRemittancePendingSend` in `remittanceFileApi.js`) and `remittanceDirection.js` (collection or
  payment, CP-14; `RemittanceFlowChip` in `RemittanceStatusChange.jsx` for the row menu).
- i18n: `genericLabels.remittanceStatusPe` … `remittanceStatusAn` in `locales/{en_US,es_ES,es_AR}.json`;
  ETP-6247 adds `remittanceFile*`, `remittanceConfirm*`, `remittanceBannerCollectedFile` /
  `remittanceBannerPaidFile` and `backendError.remittanceFileNotProcessed`.

### Test ids

| Element | `data-testid` |
|---|---|
| Access maps loading (route guard) | `remittance-access-loading` |
| Access-denied screen | the shared `AccessDeniedMessage` |
| Status badge in the grid | `StatusTag__eb5261`, with `data-tone` carrying the tone |
| Status options in the quick filter | `StatusTag__filter-option` |
| «Seleccionar desde factura», empty state / with lines | `action-select-due-items-empty-state` / `action-select-due-items` |
| Lines footer (trigger + total) | `remittance-lines-footer` |
| Lines total | `remittance-lines-total`, `-label`, `-amount` |
| Status banner | `remittance-status-banner` (`data-status` = the code) |
| «Antes de confirmar» | `remittance-file-readiness`, `-loading`, `-ready`, `-problems`, `-error`, `-recheck`; problem list `remittance-file-problems` with groups `remittance-file-problems-org` / `-account` / `-partner-{bpId}` (their links add `-link`) and each sentence `remittance-file-problem` (`data-code`) (a `ETGO_RemittanceFileLineDueSettled` sentence has no button: the refresh is the ↺ of «A remesar») |
| «Confirmar» dialog | `remittance-confirm-dialog`, `remittance-confirm-count`, `-total`, `-due-date` (the summary values), `remittance-confirm-grouping-P` / `-GGP` / `-GGPD` (the cards), `remittance-confirm-info`, `remittance-confirm-problems-banner`, `remittance-confirmed-dialog` (the success step: `-subtitle`, `-summary`, `-name`, `-status`, `-count`, `-total`, `-type`, `-due-date`, `-account`), `remittance-confirm-irreversible`, `remittance-confirm-checking`, `-check-failed`, `-problems`; the buttons are ActionChoiceModal's: `action-confirm-modal` (primary) and Cancelar (by text) |
| Status selector (header chip) | `remittance-status-selector`, menu `remittance-status-menu`, options `remittance-status-option-PR` / `-SB` / `-CT` (the CT option shows the `PT` chip on a payment) |
| Step dialogs | `remittance-sent-dialog`, `remittance-pending-send-dialog` (`remittance-pending-send-effect`), `remittance-collect-dialog`; the chips `remittance-status-change` (`data-from`, `data-to`) |
| File actions | `remittance-file-download` (the top-bar button) |
| «Confirmar» / «Reactivar» | the generic process buttons; the reactivate confirmation is `RemittanceReactivateDialog` (ETP-6516): `remittance-reactivate-dialog` (the dialog), `remittance-reactivate-body`, `remittance-reactivate-sent-warning` (SB only); the buttons are ActionChoiceModal's (`action-confirm-modal`, Cancelar by text). Any other danger process still uses the shared `ConfirmDialog` |
| Due-item picker | `document-picker-modal`, `-search`, `-select-all`, `-list`, `-row-{id}` (`aria-selected`), `-check-{id}`, `-amount-{id}` (`-input`, `-reset`), `-amount-error-{id}`, `-status`, `-confirm`, `-cancel`; the document link `remittance-due-item-link-{id}`, the due status `remittance-due-status-{id}` |
| «A remesar» in the grid | `line-in-place-amount-{lineId}` (`-input`, `-reset`) |

## Regeneration

```bash
make regen ONLY=financial-account,remittance PUSH_TO_NEO=1
# then, in the Etendo root:
./gradlew export.database
```

Push only to a database whose `org.openbravo.module.remittance` already has `REM_REMITTANCE.REMITTANCE_STATUS` (the merged and built ETP-6148 change), and whose `REM_*` tables carry no `EM_ETGO_*` column.

ETP-6247: `eTARAutomaticprocess` became `readOnly`, so the push opened its `ETGO_SF_FIELD` row
`7F6A3B65CE804149AE7C87D6E905CF3D` (`ISINCLUDED`/`ISREADONLY` Y, already pushed and exported). NEO
serves the key only for `RemittanceStatusBanner`; «Reactivar» is gated on `remittanceStatus`.

ETP-6247: the AD declares the Classic callout `RemittanceSepaDefaultsCallout` on
`FIN_Financial_Account_ID`, so the contract lists it on `financialAccount` (plus its `rule-declared`
test). It changes nothing in GO and needs no push: the SPA posts a callout for every ID-valued
change anyway (it never reads the contract's `callout`), and `RemittanceHeaderHandler` answers
every header callout itself through `RemittanceNameCallout`, which returns nothing for the account.
In GO the IBAN, creditor identifier and scheme come from `RemittanceHeaderWrites` instead (on
create, and when the account changes or the type switches between collection and payment).
A push creates `ETGO_SF_FIELD` rows that point to the `AD_COLUMN` rows of the spec's tables.

The Classic callouts still run server-side on a NEO create: the post-create callout cascade
(`NeoCrudHandler.executePostCalloutCascade`) fires `REM_RemittanceType_FinAccount` for
`remittanceType`, which runs `RemittanceSepaDefaultsCallout` nested, and then the account's
callout. Until ETP-6463 the nested call read the account through
`CalloutInfo.getStringParameter`, which prefers the parent's result: the account combo the type
callout had just rebuilt with no selected value. Core then logged
`JSONException: JSONObject["classicValue"] not found` (from `RemittanceSepaDefaultsCallout.execute`)
on every NEO remittance creation and on every type change in the Classic form, and the nested call
proposed an empty IBAN and creditor identifier as an intermediate result. The final values were not
empty: the account's callout runs afterwards in both (in GO through the cascade; in Classic because
the re-selected account re-fires it) and fills IBAN and creditor identifier from the account, except
for a payment method no account carries. The callout now reads the account from the request
(`formAccountId`), so the error is gone and the intermediate proposal already uses the account.

## Manual verification

Prerequisites: the `sepa-remittances` flag on, the spec pushed, and at least one Bank account with a
valid IBAN created while the flag was on (so it has the remittance payment methods).

1. With the flag off, there is no menu entry, `/remittance` shows the access-denied screen, and
   `GET /sws/neo/remittance/remittance` answers 403. With the flag on, «Remesas» appears in
   Tesorería right after Pago, and the breadcrumb reads «Tesorería / Remesas». A role without the Remittance window grant sees neither the entry
   nor the page.
2. The list shows Fecha, Tipo de remesa, Nombre, Cuenta, Fecha esperada and Estado. Every
   column sorts and appears in "Filtro por condicionales".
3. In a new remittance, Cuenta only offers Bank accounts with a valid IBAN and the remittance
   payment methods. Tipo de remesa is empty
   until an account is chosen, and then only offers the types linked to that account.
4. After saving, Fecha is today, Nº documento is filled in (first field, and first list column) and Estado is Pendiente (a neutral
   badge in the grid; «Pendiente» in the form and the detail pill).
   In Fecha esperada, past days are disabled in the calendar. A typed past date reverts
   and shows the message «La fecha no puede ser anterior a hoy».
5. There are no Classic process buttons in the detail view. A pending remittance with lines shows
   «Confirmar». A Pendiente de envío remittance (PR) shows «Reactivar» and its status chip is a selector that offers «Enviada al banco»; an Enviada al banco one (SB) shows «Reactivar» and a selector that offers «Cobrada»; a Cobrada (CT)
   shows only «Devolver», and a Pagada (PT) shows none.
5a. (ETP-6247) Under «Datos para el fichero SEPA», «Antes de confirmar» lists what the file needs:
   remove a customer's IBAN or mandate date and «Volver a comprobar» shows it under that customer,
   with a link to the contact. Confirmar opens a dialog with the invoices, the total and the fecha
   esperada, the grouping and the warning; with a problem its Confirmar is disabled. With
   everything right, confirming attaches nothing, the remittance turns Pendiente de envío, a «¡Remesa confirmada!» step offers the file,
   the banner says what is pending, and the top bar offers «Descargar fichero» (the `.xml` is generated at every
   download; there is no «Regenerar fichero» and nothing appears in «Adjuntos»). After a return, the download
   adds a notice that the file includes the returned receipts, and the detail shows the same notice.
6. On a processed remittance, the header fields are locked.
7. The Líneas tab has no add or edit. While the remittance is pending, a line can be deleted with
   the trash icon or by selecting it; once processed, delete is gone. «Seleccionar desde factura» opens
   the due-item picker. Rows already in the remittance are checked and disabled. Confirming adds
   the lines, shows a toast with the count, and refreshes the lines.
7a. (ETP-6516) Clicking an invoice link (a line's Factura, or one in the picker) opens the invoice
   preview drawer over the remittance without leaving it: in a collections remittance a sales
   invoice with its PDF, in a payments remittance a purchase invoice (supplier document panel).
   Esc, ✕ and the backdrop close it (the picker underneath stays open with its selection); «Abrir
   factura» opens the full invoice window.
8. English and Spanish: no untranslated text.

**List toolbar and columns (ETP-6516).** `listViewOptions.filterButtonVariant: "icon"` renders the advanced-filter button as a 40x40 funnel-only square (accessible name «Filtros»). Column widths (minWidth): Fecha 120, Fecha esperada 120, Documentos 110, Total 120, Nombre 200, Tipo de remesa 240, Estado 170; Nº documento has none (224px string basis); Cuenta is the `grow` column. Nombre, Tipo and Cuenta are single-line (`display: "singleLine"`: ellipsis, tooltip only when clipped); Nº documento is bold through its `multiField` (see the columns table).

## «Pendiente» of the lines — ETP-6247 CP-45

`dueOutstanding` (the lines grid's «Pendiente») is a plain decisions-only path field, `paymentScheduleDetail.amount`. On a
Cobrada / Pagada remittance that amount keeps what was just collected, so the grid used to show it as still pending. The
**backend** now computes the value the line returns for `dueOutstanding`; the SPA draws it as it comes (no per-cell
override, no `invoicePaid` field):

- **Pendiente (`PE`):** the free amount of the due, i.e. the same value as the picker dialog's maximum and the maximum /
  reset value of «A remesar» (`amount.editInPlace: { resetToField: "dueOutstanding", maxField: "dueOutstanding" }`, unchanged).
- **Confirmed remittances (any other status):** what of the due is neither remitted nor collected, so it matches the
  invoice's pending pill: 143,21 € on a 243,21 € due after remitting 100 €; 0,00 € once the due is fully remitted and
  collected.

The earlier SPA approach (a hidden `invoicePaid` path field plus a read-cell override through a generic
`LineReadCellOverrideContext` in `InlineLinesPanel`) was reverted once the backend rule existed; neither exists any more.
The regenerated spec needs `make regen ONLY=remittance PUSH_TO_NEO=1` and `export.database` only when the backend change
also adds config.

**Banner of a Pendiente remittance (`PE`).** The blue banner title (`remittanceBannerPendingTitle`) now reads «Remesa
pendiente de confirmar» («Remittance pending confirmation»): the old «pendiente de envío» is the `PR` status, which a
`PE` remittance has not reached.

**Remittance-block toast.** The toast shown when an invoice cannot be reactivated because it is in a remittance
(`DetailMoreActionsMenu`, with «Ver remesa») stays until the user closes it (`duration: Infinity`, `closeButton`).

**Payments and invoices tied to a remittance line (ETP-6247 CP-61).** A receipt or payment referenced by a remittance line cannot be reactivated or removed from Receipts/Payments, whatever the remittance status: the buttons stay, and the click is refused with `ETGO_PaymentInRemittance` (naming the remittance and its status, with «Ver remesa» in the grid flow). A returned line voids its receipt and no longer holds the invoice for the remittance reason, but the invoice still cannot be reactivated while it has voided or returned payments (`ETGO_InvoiceReactivateVoidedPayments`, same as Classic's «pagos relacionados», with the correct reason and no «Ver remesa»).
