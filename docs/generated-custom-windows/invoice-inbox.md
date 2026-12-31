# Invoice Inbox

"Bandeja de facturas" in Spanish. Epic ETP-6046; this guide covers ETP-6049 (list, upload and
discard) and ETP-6050 (the review panel: read in S1; editing, autosave, `ADJUSTED`, line discount,
supplier / product resolution and mark-as-reviewed in S2). ETP-6361 (list improvements and review) adds server-side
ordering, filters (Proveedor, Fecha de carga, Origen), reprocess, the global discount, the 90-day purge of discarded documents and several
review-panel refinements (sections tagged "ETP-6361"; the backend contract is `docs/plans/ETP-6361-api-contract.md`
and `docs/neo-headless.md` in `com.etendoerp.go`).
Backend: ETP-6047 (table, flag, upload endpoint) and ETP-6048 (background reading) in
`com.etendoerp.go`, `docs/neo-headless.md` §4.6b.

## Intent

A single place where supplier invoices arrive before they become purchase invoices. The user
drops or picks PDF/JPG/PNG files, the server stores each one as an `ETGO_INCOMING_DOCUMENT` row in
status `PROCESSING` and reads it in the background (OCR, vendor and line matching, validation).
The list shows every document with its status, the vendor and the data read, and refreshes the
rows that are still being read. A document that is not wanted is discarded: it moves to
"Descartadas", read-only, and nothing is created in Etendo.

A valid document is confirmed (ETP-6051): the server creates the new supplier and products, the
purchase invoice (completed, with the original file attached) and links it; the document becomes
"Confirmada". See "Confirm (ETP-6051)".

Not in this story:
- there is no row menu (the design's hover state has no kebab): Confirm exists in the batch bar and in the review panel's header;
- "Mark for review" batch action — logic not in this story. The button is in the batch bar, shown
  disabled ("Próximamente"), as in the design;
- purge of discarded documents — ETP-6361 adds the 90-day purge on the server (Log Clean Up); this SPA only shows the
  expiry (see "Discard"). The purge runs ONLY when an administrator has scheduled the "Log Clean Up" process (Process
  Request, any recurrence, e.g. daily); until then discarded documents are never deleted and the "Se eliminará el ..."
  date is only an expectation. The purge deletes the whole row and its attachments and keeps NO audit record (owner
  decision, a deliberate deviation from the task text). See "Discard" for the server side.

## Organization email (ETP-6522)

The backend `invoice-inbox` flag controls both the window and its email settings API.
The email card, the **Email history** menu entry and the direct route require Invoice Inbox
window access, `invoiceInbox` and `isAdminOrClientAdmin`. Without permission the inbox skips
the mail settings request. Revoking access removes the card and cancels any pending settings read.

The **Receive invoices by email** card beside Upload places **Configure** and **Email history**
to the right of the title. Both use the same background as **Refresh** at rest and on hover.
The actions wrap on narrow screens. When intake is enabled, the next line shows only the saved
address and **Copy**.

**Copy** passes the exact saved address to `navigator.clipboard.writeText`. The card waits for
the write to finish before showing a single dismissible Inbox toast. Success shows “Email address
copied.” for 6 seconds. Failure shows “Could not copy the email address.” for 10 seconds.
Each result replaces the previous copy toast and leaves the card free of status text about copying.
Only the latest click can report a result. The card ignores a late response if the address changes
or the card unmounts.

**Configure** shows the active organization's name and lets an administrator enable intake,
edit the alias and manage allowed senders.
The server determines the organization for every read. Save includes its ID to reject stale edits after a session switch.
The domain is fixed. Existing addresses remain in place until Save. Only organizations without an address get a prefilled alias. A saved rename retires the old address.
Settings → Email History (`/invoice-mail-history`) opens a dedicated administrator page.
The inbox card links to it. Both locations open the same configuration dialog.
The independent Settings page provides a refresh action and 50-row table pages. Each receipt lists sender, date, delivery state and attachment outcomes. The server
checks organization access.

The card prompts the administrator to contact support only when intake is enabled and the
settings API explicitly returns `deliveryReady: false`. After Platform assigns the organization's
active technical user, **Check status** refreshes the settings and clears the notice.
Accepted attachments enter the same OCR and review
flow as manual uploads. See the [email pilot](../ops/invoice-inbox-email-pilot.md).

## Access gate

Two independent axes, both required, checked by the menu AND by the page:

| Axis | Source | Menu (`menu.json`) | Page (`windows/custom/invoice-inbox/index.jsx`) |
|---|---|---|---|
| Rollout (per account) | `capabilities.invoiceInbox` from `SFWindowAccessMap`, the backend evaluation of the `invoice-inbox` flag | `"capability": "invoiceInbox"` | `isCapabilityVisible(useCapabilitiesSafe(), INVOICE_INBOX_CAPABILITY)` |
| Role | `windowAccess['81AC659E93504927B459E0CAE80CE923']` from the same access map | `"windowId"`: membership in the role menu (`SFListMenu`), which already lets admins and client admins through | `useWindowAccess(INVOICE_INBOX_WINDOW_ID) !== 'none'` |

- While the access maps are still loading (`accessLoaded === false`, reload or deep link) the page
  shows a progress bar (`invoice-inbox-access-loading`), not the denied screen; once loaded it fails
  closed.
- Either axis missing → `AccessDeniedMessage` (`window-access-denied`), which does not reveal whether
  the feature exists.
- The browser never evaluates the flag: there is no key in `flag-keys.js`. The backend is the one
  evaluator, for the capability and for the upload endpoint (`docs/feature-flags.md`, backend-only flags).
- The capability is NOT access control, but the API is gated too (ETP-6049): with the flag off the
  read of the spec (`GET /sws/neo/invoice-inbox/header`, list and by id, and MCP `etendo_list` /
  `etendo_get`), the upload, the `discard` action and the review read all refuse with `403 feature_disabled`
  (`InvoiceInboxHeaderHandler`).
- Roles: Compras and Financiero get the window through their template grant
  (`TemplateRoleWindowAccess`); admins through the admin bypass of `SFWindowAccessMap`; automatic roles
  through `NeoAccessStartup` (standard for every Etendo GO window). Ventas and Almacén have no grant.
- Known gap (pre-existing, also Smart Scan): `CommandPalette` filters items by `capability` but not by
  window access, so a role without the window but with the capability sees the entry in the
  palette and then lands on the access-denied screen.

## Menu entry, breadcrumb & i18n

- A second entry point: the Purchase Invoice list toolbar has an outlined "Bandeja de facturas" button (`purchase-invoice-go-to-inbox`, `window.listViewOptions.toolbarLinks`) that navigates here. It reads the same two axes as this page (the `invoiceInbox` capability and the role's window access) from this menu entry, so it is shown only to a user who can open the inbox.
- Last item of the existing Purchases ("Compras") group, after "Relación albarán-factura"
  (`menu-item-invoice-inbox`). Like its siblings it has no icon of its own.
- The item uses `windowId` (and no `accessWindowId`). The window has an active `AD_Menu` node
  (`Invoice Inbox`, Procurement Management > Transactions, right after Purchase Invoice), shipped by
  com.etendoerp.go in `AD_MENU.xml` / `AD_TREENODE.xml` (ETP-6051). `windowId` is checked against the
  role's `SFListMenu` tree, so the entry shows for admins, client admins and the roles holding the
  window grant (Compras, Financiero), and the Roles screen (`useRolesOverviewData.js` resolves rows
  through `windowId`) places the window under Compras instead of "Otros". `accessWindowId` would be a
  redundant second check on the same grant. **Both halves ship together**: if the `AD_Menu` node is
  inactive or missing, `windowId` hides the entry from every role (ETP-5240), and the Roles screen
  falls back to "Otros". The node is also visible in the Classic menu, under Procurement Management > Transactions, for the roles that hold the window grant (`AD_Window_Access`), gated by the same grant as in GO. Do not deactivate or remove it.
- Title `tMenu('Invoice Inbox')` → "Bandeja de facturas"; breadcrumb "Compras / Bandeja de facturas"
  (`tMenu('Purchases') / title`, as the other Purchases windows). The TopBar count next to the
  title is Pendientes + Con errores (what still needs work); hidden until the counters load.
- Every text is in `genericLabels` (`invoiceInbox*` keys) of `en_US`, `es_ES` and `es_AR`. Backend codes
  are translated in the SPA by code (`invoiceInboxMessages.js`): the `Status` reference list
  translations are English in every language, `Error_Code` has no identifier, and the upload messages
  (`ETGO_InvoiceInbox*`) are English only.

## Data architecture

- NEO spec `invoice-inbox` (`artifacts/invoice-inbox/decisions.json`, `layoutType: "custom"`), entity
  `header` over `ETGO_INCOMING_DOCUMENT`, methods `GET` / `GETBYID` only: every CRUD write (POST,
  PATCH, DELETE on the entity) still answers 405 on REST, batch and MCP. `currentData` and
  `extractedData` (JSON up to 1 MB) are `discarded`, so they never travel in the list.
- Discard is a NEO **action**, not a CRUD write: `POST /sws/neo/invoice-inbox/header/{id}/action/discard`
  (no body), served by `InvoiceInboxHeaderHandler` (`@NeoExtension`). Actions are not gated by the
  spec's methods, so the spec stays read-only. It is kept for people only: MCP `etendo_action`
  answers 405 for it (`agentExcludedActions`), together with `confirm` (ETP-6051).
- The review panel reads one document through the NEO **GET action**
  `GET /sws/neo/invoice-inbox/header/{id}/action/review` (ETP-6050; `fetchReview` in
  `invoiceInboxApi.js`, always through `apiFetch`): the document (`CURRENT_DATA` v1 plus the review
  enrichment), its recomputed validation, `status`, `reviewed`, `adjusted`, `updated`, `editable`,
  the currency and the invoice identifier. A document still being read answers 409
  `processing`. `currentData` / `extractedData` stay `discarded` in the spec: they never travel in
  the list.
- The upload is a NEO built-in endpoint (`POST /sws/neo/invoice-inbox/upload`), dispatched before the
  spec router; the read-only spec does not affect it.
- Processing-time columns (ETP-6615), all `system` in the contract and never shown in the list or the panel:
  `extractionSeconds` (sum of every PROCESSING pass of the document), `reviewSeconds` (panel time plus the upload
  and confirm shares), `processingSeconds` (extraction + review, written once when the document is confirmed) and
  `extractionStarted` (internal clock of the current pass). NULL means "not measured" (rows that predate the
  feature), never 0. The browser only feeds `reviewSeconds`, through `POST /sws/neo/invoice-inbox/review-time` and
  the confirm `timing` key (see "Review time (ETP-6615)" below); the other three are server side.
- `apiBaseUrl` of the window is the spec (`/sws/neo/invoice-inbox`): the list is `apiFetch('/header?…')`,
  the upload `apiFetch('/upload', …)`, the discard `apiFetch('/header/{id}/action/discard', …)`. Every
  call goes through `useApiFetch`.
- Row keys used: `fileName`, `source`, `created` (reception INSTANT, serialized with the server's offset; shown in the viewer's zone, see "Time zones"; there is no `creationDate`
  key), `businessPartner` + `businessPartner$_identifier` + `businessPartner$taxID`
  (`_extraProperties=businessPartner.taxID,invoice.documentNo,duplicateOfInvoice.documentNo`), `extractedName`, `extractedTaxID`, `orderReference`,
  `invoiceDate` (date-only), `grandTotalAmount`, `status`, `errorCode`, `invoice$documentNo` (+ `invoice$_identifier` as fallback), `duplicateOfInvoice`
  (+ `duplicateOfInvoice$documentNo`, `$_identifier` as fallback), `discardedAt` (timestamp; served in the list as a `readOnly` field).
- Columns are real AD columns (`File_Name`, `C_BPartner_ID`, `POReference`, `DateInvoiced`,
  `GrandTotal`, `Status`), `filterable: false` (the page filters by status tabs), on the shared
  `DataTable`. Nothing is injected in `afterHandle`.

## Filters, counters and order

| Tab | Criteria |
|---|---|
| Todas | every status except `DISCARDED` |
| Pendientes | `PROCESSING`, `PENDING_REVIEW`, `READY` |
| Con errores (tab label, ETP-6361; the row's tag stays "Con error") | `ERROR` |
| Confirmadas | `CONFIRMED` |
| Descartadas | `DISCARDED` |

Definitions live in `invoiceInboxFilters.js` (pure).

- Two different numbers on purpose (checked in ETP-6361): the TopBar badge next to the title is `workCount` = Pendientes + Con errores
  (what still needs work, `recordCount` in `useInboxPageMeta`), while the "Todas" tab adds Confirmadas, so with 3 confirmed documents the badge reads 27
  and Todas 30. The Figma's own frames show the same gap in one frame (badge 22, Todas 23) and none in another (25 / 25), so this is a design point to
  confirm with Alexandra, not a defect.
- Counters: four requests in parallel (`pending`, `error`, `confirmed`, `discarded`) with
  `_startRow=0&_endRow=1&_noCount=false`, reading `response.totalRows`. `_noCount=false` is required:
  without it core estimates `totalRows` as rows read + 1. Todas = Pendientes + Con errores + Confirmadas.
  A counter shows only once known (never a placeholder 0). As in the design (read from the Figma frame "Bandeja de facturas"), EVERY tab carries its counter as a FILLED pill: 12 px / 400 #40465C on the container's own fill (`bg-muted`; the design's #F3F5F9), no border, fully rounded, 8 / 4 px padding. On the selected white tab it shows as a gray pill; on the others it blends into the container and reads as plain text. The shared `SegmentedTabs` badge is a 1 px bordered box, so the pill is drawn in the tab label (`InvoiceInboxToolbar.jsx`; same `invoice-inbox-filter-count-{key}` test id and the same screen-reader text). Tab labels: selected 14 px / 500 #1B1A1F on the raised white tab, the others 14 px / 400 #40465C. The view-bar filters (vendor, upload date, origin) and "Actualizar" are 40 px high with a 1 px #C7CBD3 border (Figma "outline normal"; no app token has that value, dark mode keeps `border-control`), radius 8, white fill, the xs shadow and a 14 px / 500 #1B1A1F label (the vendor placeholder included), styled from `InvoiceInboxViewBar.jsx` without touching the shared fields (the shared select trigger, combobox and button are 36 px by default, so `h-10` is set explicitly; the range trigger is already 40). Widths: vendor 209, origin 183 (the design's), the range trigger at least 255.
- Order (ETP-6361): ALL server side; the SPA never sorts. `_sortBy` is the column's API key, `-` for
  descending (`SORT_KEYS`, `sortParam`, `nextSort` in `invoiceInboxFilters.js`). Default `-created`
  (newest first). The server always puts `PROCESSING` rows first and rows with an EMPTY sort value last (both
  directions), and `ERROR` is no longer first: Todas is ONE request, `status inSet [PROCESSING,
  PENDING_REVIEW, READY, CONFIRMED, ERROR]` (`ALL_STATUSES`), so `fetchNextPage` walks a single stream.
  Sortable columns (header click, shared `DataTable` `sortColumn/sortDirection/onSort`; the arrow shows in the header for any order EXCEPT the default, newest upload first, where the design draws none: `InvoiceInboxTable.jsx` passes no `sortColumn` for it, the server still sorts and every header still sorts on click):
  Fecha de carga (`created`), Documento (`fileName`), Proveedor (`businessPartner`), Nº factura (`orderReference`),
  Fecha factura (`invoiceDate`), Estado (`status`), Total (`grandTotalAmount`). A column starts descending for
  `created` / `invoiceDate` / `grandTotalAmount`, ascending for the rest; a second click flips it. The Anterior /
  Siguiente buttons of the review panel walk the rows as listed, so they follow the filter and the sort.
- View bar (ETP-6361, `InvoiceInboxViewBar.jsx`, under the tabs, `view` state of the page; `composeCriteria`, one flat
  criteria array, implicit AND with the tab's status filter). There is NO free-text search box here (removed by decision:
  the shell's top-bar search is expected to cover it, and no funnel / advanced-filters button until the designer defines
  it): Proveedor (`CreatableSearchSelect` over the
  purchase-invoice vendor selector with `isVendor=Y`: rows "name / NIF · city", the selector answering `taxId` and `city` per item for `isVendor=Y` since ETP-6361; `businessPartner equals <id>`),
  Fecha de carga (`DateRangePopover`; closed it reads "Todas las fechas de carga" (`invoiceInboxFilterUploadDateAll`) while no range is picked, like "Todos los proveedores" / "Todos los orígenes", and the range once one is; `creationDate greaterOrEqual / lessOrEqual`, date
  only, each bound with `minutesTimezoneOffset` = the browser's UTC offset on that day, so the picked day is the user's: see "Time zones") and Origen (`source equals UPLOAD|EMAIL`), then "Actualizar" on the right. With any of them active: "N resultado(s) · Limpiar" (N =
  `totalRows` of the same list read, exact). An empty result with a view active shows "Ninguna factura coincide
  con los filtros" and a "Limpiar filtros" button. Any change clears the selection and restarts the polling.
- Pages of 50 with a "Cargar más" button; an appended page skips rows already on screen (offsets
  shift when documents arrive between pages). Each page asks for one row more than it keeps
  (`_endRow` is inclusive in core) to know whether more exist without a count.
- Changing tab clears the selection and reloads from the first page. "Actualizar" reloads the list
  and the counters and restarts polling.

## Rows and cells

ETP-6361, aligned with the designer's Figma ("Carga Completa" / "Click" frames): the columns, left to right, are the
checkbox, **Fecha de carga, Documento, Proveedor, Nº factura, Fecha factura, Estado, Total** (`InvoiceInboxTable.jsx`;
Total is the last column, an `amount` column the shared table right-aligns, header included, and it sits flush with the
table's right edge). There is NO separate quick-actions column: the hover row actions are drawn INSIDE the Total cell, in the slot
of the amount. Decision (ETP-6361, the designer's "Fila bandeja" hover state): on row hover the TOTAL AMOUNT IS REPLACED, in the same
right-aligned position, by exactly three icon buttons (pencil, reprocess, red trash), with no kebab and no amount beside them. This
supersedes the earlier in-flow band (a flex item before the amount, so that it never covered it), which was dropped because the design
specifies the swap and the band reserved ~134 px in the Total column. How it works (`InvoiceInboxTable.jsx` `TotalWithActions`,
`InvoiceInboxRowActions.jsx`): the amount stays in flow and in the DOM (`invoice-inbox-total-{id}`; screen readers keep reading it, nothing
shifts) and becomes transparent (`group-hover/row:opacity-0`, `group-focus-within/row:opacity-0`, the row is `group/row`); the actions are
absolutely positioned at the right edge of the Total cell's `relative` wrapper (`absolute inset-y-0 right-0`), `opacity-0` at rest and shown
on row hover, while focus is anywhere in the row, or while a button holds the focus, so every button is reachable with Tab and visible when
focused. While hidden the band is also `pointer-events-none` (re-enabled with the same hover / focus-within conditions), so a tap on the amount of a touch tablet >= 768 px reaches the row and opens the review instead of hitting an invisible button; the band is gated by width only (not by `(hover: hover)`). A PROCESSING row has no actions, so its Total slot (a placeholder) is never hidden. Below 768 px there are no actions and the amount is never hidden.

Column widths (ETP-6361). The designer's widths (Figma "Bandeja de facturas", 1440 frame, 1376 px table body, `FIGMA_COLUMN_PX`) and the floors used
(`COLUMN_FLOOR_PX`) are:

| Column | Figma | Floor used | Why |
|---|---|---|---|
| Checkbox | 32 | 40 | shared `DataTable` |
| Fecha de carga | 124 | 131 | the shared table raises each column to its rendered header ("Fecha de carga" + sort arrow) |
| Documento (grows) | 264 | 320 | shared grow minimum `GROW_COLUMN_MIN_PX`, not overridable by `minWidth`; takes the leftover on wider screens |
| Proveedor | 300 | 280 | taken from the Figma width so the table fits 1440 |
| Nº factura | 172 | 132 | idem |
| Fecha factura | 124 | 122 | rendered header |
| Estado | 190 | 164 | widest tag "Pendiente de revisión" 140 px + 24 px padding; the reason line ellipsises with a tooltip |
| Total | 170 | 148 | widest realistic amount "-12.345.678,90 €" (124 px, Inter bold 14 px) + 24 px padding; the 3 buttons (100 px) fit the slot |

The floors add up to 1337 px (`TOTAL_MIN_WIDTH_PX` = 148; below 768 px, with no actions, `NARROW_TOTAL_MIN_WIDTH_PX` = 120). The shared
table has a fixed layout and only the growing column takes the leftover, so at 1440 px (a 1343 px scroller) Documento is 326 and the
rest sit at their floors, with no horizontal scrollbar; at 1920 px (1823 px) Documento takes 806 px and Proveedor stays at 280.

Known limitation, 1280 px (a 1183 px scroller): the table needs 1337 px, so it scrolls horizontally by 154 px and the right end of Total (and of its actions)
is off screen until scrolled. The Figma frames are wider than 1280. It cannot be fixed inside the inbox: the Documento floor of 320 px is
shared. A shared opt-in would do it, e.g. a column property `growMinWidth` read by `listTableMinWidthPx` (`linesColumnWidth.js`) in place of
`GROW_COLUMN_MIN_PX`: the other columns take 1017 px, so Documento at 166 px or less would fit 1280 exactly (a 200 px floor still scrolls by 34 px); 166 px
leaves about 100 px for the file name beside its 32 px icon. Not done: shared change.

| Column | Shows |
|---|---|
| Fecha de carga (first, sortable) | upload day (`created`, an instant in the viewer's zone) and the time under it (`invoice-inbox-upload-date-{id}`, `…-upload-time-{id}`) |
| Documento | icon by file type (ETP-6361, `documentFileKind`): a PDF document icon (file with "PDF", `FilePdfIcon`) for `.pdf`, an image icon for `.jpg` / `.jpeg` / `.png`, the generic document icon for anything else; decided by the file-name extension and, when the name says nothing, by the row's `mimeType` / `contentType` if it carries one (the list does not today). The file name is a real `<button type="button">` that opens the review (see "Keyboard access" below); second line (ETP-6361): the origin, "Correo" with an envelope or "Carga manual" with an upload icon (`invoice-inbox-source-{id}`); the date moved to its own column |
| Proveedor | line 1 the name (linked partner's, else the extracted one); line 2 by the vendor state the list carries (`vendorState`, `vendorCandidates`, see "Vendor line"); else "Sin datos" when there is no name |
| Nº factura | number or "—"; amber copy icon "Posible duplicado de {docNo}" (the duplicate invoice's plain document number, `duplicateOfInvoice$documentNo`, the identifier only as a fallback) when `duplicateOfInvoice` is set and the row is not CONFIRMED/DISCARDED |
| Fecha factura (header "Fecha" before ETP-6361; en_US "Invoice date") | `formatCalendarDate(invoiceDate)`; red "—" when missing (deliberate "missing required data" signal that predates the Figma pass, kept; the dashes of Nº factura and Total are the neutral muted grey; see item (f) below) |
| Total | `formatCurrency(row currency, grandTotalAmount)` — the row's own `currency` (ETP-6051, a real read-only column: the ISO code, or its `currency$_identifier`); the organization currency only when a row carries none (`rowCurrencyCode`). Pending rows show the LINES total (owner decision 2026-11-18, "the lines always win": the backend stores it at the currency decimals on every save, the printed total only drives the mismatch banner; with no lines it falls back to the header total; rows saved before this change keep the old value until their next save); a CONFIRMED row shows the grand total of the created invoice (the backend sets the column at confirm; rows confirmed before that keep their old value) |
| Estado | status tag by code; a PROCESSING row adds a transient grey sub-label from the server's `processingStage` (`queued` "En cola" / `reading` "Leyendo", ETP-6615; unknown or absent = nothing; the sub-line of the same cell, not a column; `invoice-inbox-status-stage-{id}`); ERROR adds the reason by `errorCode`; CONFIRMED adds "{docNo} · Completada" as a LINK to the purchase invoice (`/purchase-invoice/{invoice}`, client-side navigation inside the router; `InvoiceInboxInvoiceLink.jsx`) with the invoice's plain document number (`invoice$documentNo`, the identifier only as a fallback) when served; an ERROR / `CONFIRM_FAILED` row shows "No se pudo crear la factura" (its reason is translated by code, see "Failed confirm"); DISCARDED adds "Se eliminará el {date}" = `discardedAt` + 90 days (ETP-6361; wall-clock timestamp, `parseWallClockInstant`, date only; nothing when absent) |

- Keyboard access (ETP-6361): the file name in the Documento cell is a focusable `<button type="button">` (testid
  `invoice-inbox-file-name-{id}`, inside `invoice-inbox-document-{id}`) that calls the same `onOpen` as the row click, so a
  keyboard or screen-reader user can open a review on every screen width (the hover pencil does not exist below 768 px; on wide screens
  the row's action buttons are ordinary tabbable buttons, shown when the row is hovered or when focus is inside the row, `focus-within`). Enter / Space are the native button activation; the click stops propagation so the
  row's own click does not open it twice; it has a visible inset focus ring (`focus-visible:ring-focus-ring`; inset because the
  table cell clips anything outside it); the accessible name is "Abrir revisión de {name}" (`invoiceInboxOpenReviewAria`, it contains the
  visible text) and a clipped name still shows its full text in a tooltip on focus. `PROCESSING` rows cannot be opened, so their name
  stays plain text (not a button, not focusable).
- Text that can be clipped — file name, vendor name and tax id, the status reason (error or created
  invoice) — ellipsises and shows the full text in a tooltip on hover and on keyboard focus (shared
  `TruncatedText`, `tabIndex` 0, opens only when the text is actually clipped). Exception (ETP-6361): the error reason under the "Con error" tag
  is NOT a tab stop (`CellText focusable={false}`, one Tab less before the row's buttons); it keeps its hover tooltip, stays in the page text
  for screen readers, and the full reason is in the review panel's banner (opened with the file-name button).
- Status tags (ETP-6361, the design's colours; `STATUS_TONES` in `invoiceInboxMessages.js`, tones of the shared
  `StatusTag`): Pendiente de revisión yellow (`warning`), Con error red (`destructive`), Procesando grey (`gray`) with a
  14 px spinning loader before the text (`invoice-inbox-status-spinner-{id}`, `aria-hidden`, no spin under
  `prefers-reduced-motion`; the shared tag already takes any node as its label, so no shared change), Lista para
  confirmar blue (`blue`), Confirmada green (`success`), Descartada grey (`gray`). The same map colours the tag in the
  review panel's header. The line under the tag: the error reason in the destructive tag's red, "{docNo} · Completada"
  in gray/500 #6B7280 (a link, blue only on hover), "Se eliminará el {date}" in gray/500; 12 px / 16 px with the design letter-spacing
  (-0.06 px), 2 px under the tag. The tag is the shared 24 px (padding 8 / 4, 12 px / 400, rounded full; colours checked against the design:
  Pendiente #FFF9EB / #8A6100, Con error #FEF0F4 / #D50B3E, Confirmada #EEFBF4 / #17663A, Procesando and Descartada #F3F5F9 / #40465C,
  Lista para confirmar #EBEFFF / #2B48BC). Tag + subline are 42 px, 6 px over the other cells' 36 px, so the stack hangs 3 px out of the
  cell padding on each side (`-my-[3px]`) and the row keeps its height.
- Vendor line (ETP-6361, `VendorCell` in `InvoiceInboxCells.jsx`; the Figma "Fila bandeja" Proveedor cell, 300 px): line 1 the name 14 px / 400; line 2, 12 px
  with a 12 px icon and a 4 px gap, has three variants by the vendor state the reader reached: (a) a linked / known vendor, the link icon and the tax id in
  gray/600 #555B6D; (b) a NEW vendor, the user-plus icon and "Proveedor nuevo" in blue/600 #2F55E8 (`invoice-inbox-vendor-new-{id}`); (c) an AMBIGUOUS vendor,
  the magnifier icon and "N Coincidencias" ("1 Coincidencia") in red #D50B3E (`invoice-inbox-vendor-ambiguous-{id}`). Keys `invoiceInboxVendorNew`,
  `invoiceInboxVendorMatchesMany` / `invoiceInboxVendorMatchesOne` (en: "New vendor", "{n} matches", "1 match"); the icons are decorative, the text is the accessible name.
  Data source: NOT a column. The list never serves `CURRENT_DATA` (large JSON) and the summary columns keep only the linked partner, so
  `InvoiceInboxHeaderHandler.afterHandle` adds two response keys to every record of a LIST page (`InvoiceInboxVendorState`, no schema change, no spec field): `vendorState`
  (`linked` | `new` | `ambiguous` | `none`) and `vendorCandidates` (only with `ambiguous`: the stored candidate count) and `vendorCandidatesCapped` (only with `ambiguous`: `true` when the count reached the matcher's cap, `InboxDocument.VENDOR_CANDIDATE_LIMIT` = 10, so there may be more). The cell then reads "10+ Coincidencias" (`invoiceInboxVendorMatchesCapped`; en: "10+ matches"). The cap lives in one place, the backend; the SPA hardcodes no number. A row with a
  partner is `linked` without reading anything; a PROCESSING row has no key; a row with no extracted NAME is `none` (a tax id alone is not read: the cell shows "Sin datos" without a name); the rest is read from
  `header.vendor` of the page's documents in ONE query. A CONFIRMED row WITHOUT a stored partner (confirmed before the partner was persisted at confirm) gets NO key:
  its vendor may have been created at confirm, so "Proveedor nuevo" would lie; the cell shows the extracted tax id only. Also the tax id only for `none`, an
  `ambiguous` with no candidates and any row without keys (an older answer); "Sin datos" when there is no name. The badges ("Proveedor nuevo", "N Coincidencias") show only on a document pending review (the design): a DISCARDED row, like a CONFIRMED one, shows the plain tax id (link icon only when the partner is linked), although the server still returns `vendorState` for it (`VendorCell` ignores it by `status`).
- Row typography (the design): the upload date, the file name and the Total are semibold (600); the time and the origin are gray/500
  #6B7280, the vendor tax id gray/600 #555B6D (12 px, -0.06 px letter-spacing; neither gray has an app token, dark mode keeps
  `muted-foreground`). The vendor sublines are built (see "Vendor line" above). The row is 57 px (the design 56): the cells' 36 px of content, the 10 px padding twice and the
  shared table's 1 px row border; a 1 px cut would need a shared change or a guessed line height, so it is left.
- `PROCESSING` rows show animated placeholders in Proveedor, Nº, Fecha factura and Total, cannot be selected
  and cannot be opened. The placeholders are the shared `Skeleton` (pulse animation) with an inbox-local
  `bg-muted` so they are neutral grey like the design (`rgb(241,245,249)`), pill shaped, 224 / 110 / 72 / 110 px wide (vendor, number, date, total; capped by the column) as in the design; the shared component's own default
  is a `bg-primary/10` blue tint, which is left untouched for the other windows.
- "New" bar (ETP-6361): a row whose document was delivered by an upload made since this page was shown
  gets a 3px bar in the primary colour (`bg-primary`, the same blue as "Cargar facturas") on its left edge, full row
  height, drawn by the first data cell (`UploadDateCell`, `invoice-inbox-row-new-{id}`, `aria-hidden`, plus a
  screen-reader-only "Nueva"). It stays through list refreshes, re-sorting, tab and filter changes and after the
  upload panel is closed, and goes away PER ROW when the review panel shows that document (a row click, the pencil,
  or the panel's previous / next); a `PROCESSING` row cannot be opened, so it keeps its bar. The ids come from the
  upload answers (`useInvoiceInboxUpload().freshIds`) and live in React state only, so a reload or leaving the
  page clears every bar. Nothing is stored and no backend field is involved.
- Selectable rows: `PENDING_REVIEW`, `READY`, `ERROR` (`isRowSelectable`). The batch bar shows
  "{n} seleccionada(s)", then, in the design's order, "Marcar para revisión" (disabled,
  "Próximamente"), Reprocesar (ETP-6361, see Reprocess), Descartar (enabled, see Discard) and Confirmar (enabled while at least one selected
  row can be confirmed, see "Confirm (ETP-6051)"; its tooltip says why it is disabled otherwise),
  and the close button clears the selection.
- A row click, or the row's Edit (pencil), opens the review panel (PROCESSING rows do not open).
- Row hover actions, in the Total cell, in the slot of the amount, which they replace while the row is hovered or focused (ETP-6361, the
  design's "Fila bandeja"; not the shared end-of-row quick-actions column): Edit (pencil, opens the panel), Reprocess (ETP-6361,
  `invoice-inbox-row-reprocess-{id}`) and the red trash (Descartar) only on `PENDING_REVIEW` / `ERROR` / `READY` rows. CONFIRMED and DISCARDED rows
  show the pencil only; PROCESSING rows show no action. There is NO kebab (the design has none; the inert "More" button and its
  "Próximamente" tooltip are gone). They are drawn by `InvoiceInboxRowActions.jsx` (absolutely positioned at the right edge of the Total
  cell, see "Rows and cells" for the swap) with the shared row-action visuals and icons of `RowQuickActions` (`rowVisuals.js`); the canonical
  `RowQuickActions` cannot express this row's Edit / "Discard" trash. `DataTable`'s `rowQuickActions` is NOT used: its reserved end-of-row
  column (158 px) pushed Total ~170 px away from the right edge and widened the table. The row itself lifts on hover (the shared white
  elevated row).
  Below 768 px (`InvoiceInboxTable.jsx`, `NARROW_QUERY`, `useMediaQuery`) the actions are NOT rendered (touch screens have no hover) and the Total column keeps a 120 px floor. At that
  width a row click or the file-name button still opens the panel, and Descartar / Reprocesar stay reachable from the selection bar (tick the
  row's checkbox).
- Empty states (a view with filters active has its own, see "Filters, counters and order"): Todas with no document at all → "Aún no hay facturas"; any other empty view → "No hay
  facturas en esta vista"; a failed load → error text + "Reintentar".

## Reprocess (ETP-6361)

`POST /sws/neo/invoice-inbox/reprocess` `{ids}` (1 to 20 distinct ids, `reprocessInboxDocuments` in `invoiceInboxApi.js`,
`REPROCESS_MAX`; the server also refuses more than 20 with 400 `too_many_documents`). The server queues `PENDING_REVIEW`,
`READY` and `ERROR` rows for ONE new OCR reading per document (the row goes back to `PROCESSING`, the new reading
REPLACES the stored extraction, manual edits are kept and re-applied; a `READY` row returns as `PENDING_REVIEW`,
`reviewed` cleared; `ADJUSTED` is never cleared). The answer carries one outcome per id: `queued`, or `skipped` with a
`reason` (`processing`, `confirmed`, `discarded`, `not_found`, `org_not_allowed`).

Edit-preserving merge (server, `docs/neo-headless.md`): an edit is anything the stored document has that the matcher
would not build from the PREVIOUS extraction (the baseline). Carried: number, date, global discount, a vendor or
currency the user chose, changed payment terms and, per line, typed description / quantity / price / rate / discount,
a product or tax the user chose or created; removed lines stay removed, lines added by hand are kept. A row that never
had a reading (`UNREADABLE` / `SERVICE_FAILURE`, empty extraction) uses the EMPTY document as baseline, so everything
typed by hand is kept. Known limitation: the baseline is rebuilt with TODAY's matcher and catalog, so if vendors,
products, taxes or matching rules changed since the first reading, those differences are treated as the user's edits.
If the new OCR call fails the row ends `ERROR` and keeps its stored document, edits included.

- Entry points, all through the same confirmation dialog (`InvoiceInboxReprocessDialog.jsx`: "¿Reprocesar esta factura?" /
  "¿Reprocesar N facturas?", "La IA volverá a leer… Se mantienen los cambios que hiciste a mano."): the row action
  (`invoice-inbox-row-reprocess-{id}`, only on `PENDING_REVIEW` / `READY` / `ERROR` rows), the selection bar's
  "Reprocesar" (disabled with nothing reprocessable or more than 20 selected, with a tooltip), and the
  review header's "Reprocesar" button (it flushes the pending autosave first).
- Result (`useInvoiceInboxReprocess.js`, `reprocessToast` in `invoiceInboxMessages.js`): per-document outcome. All queued:
  success toast "Reprocesando la factura…" / "Reprocesando N facturas…". None queued: warning
  `invoiceInboxReprocessNone` "No se reprocesó ninguna factura: {reasons}.". Some skipped: warning
  `invoiceInboxReprocessPartialOne` "Reprocesando {queued} de {total} facturas. 1 se dejó como estaba: {reasons}." or
  `invoiceInboxReprocessPartialMany` "Reprocesando {queued} de {total} facturas. {skipped} se dejaron como estaban:
  {reasons}." (agreement in number, QA D7); the reasons are the distinct ones, each a neutral clause ("ya se está
  leyendo", "ya está confirmada", "está descartada", "ya no existe", "no tienes permiso sobre su organización", a generic
  "no se puede reprocesar" for others), joined and ending in a full stop.
  A refused request (`too_many_documents` 400, `invalid_request`, `feature_disabled`, `access_denied`, network) is an
  error toast `invoiceInboxReprocessFailed` "No se pudo reprocesar: {reason}.". The list and the counters reload; a
  document open in the panel that was queued closes the panel (its review would answer 409 while it is `PROCESSING`).
- The 20 cap is applied in the UI too (`overReprocessLimit`; `runReprocess` refuses locally above it).

## Upload

Client rules (`invoiceInboxUploadPolicy.js`), mirroring the endpoint limits:

| Selection | Result |
|---|---|
| more than 20 files | warning, NOTHING uploaded |
| some files with another format, empty or over 10 MB | the valid ones are uploaded; one warning per reason names the refused files |
| no valid file | warnings, nothing uploaded |

- Layout (ETP-6361, the design): the dashed drop card on the left (bordered cloud icon, "Arrastra tus facturas aquí",
  "O selecciona los archivos desde tu equipo.", "PDF, JPG o PNG · Hasta 20 archivos por carga") carries the ONE primary
  "Cargar facturas" button on its right (`invoice-inbox-upload-button`, a real `<button>`, the keyboard way to open
  the picker; the card itself is not clickable, only dropping files on the page works); the e-mail card is on the right
  (50 / 50 split from the large breakpoint; the drop card keeps its icon and text on the left and the button on the right). The toolbar no longer repeats the button: the tabs are alone in their
  row and "Actualizar" (icon plus text, `invoice-inbox-refresh`) closes the filter row on the right.
  The upload panel ("Carga de facturas") shows at most 3 rows of file cards (`max-h-[158px]`: 3 x 42 px + 2 gaps + the list padding) and scrolls beyond that (`invoice-inbox-upload-tray-list`, a focusable region); its header, counter and notice stay fixed outside the scroll.
- **Upload operation time (ETP-6615):** an operation runs from the first file queued while the queue was idle until
  it drains (files dropped meanwhile extend it; a retried file starts or extends one too). Its duration T is split
  equally among the N documents it delivered (`accepted` with an id; refused, failed, aborted and unconfirmed files
  are not counted): when the queue drains, `useInvoiceInboxUpload.js` sends one `reportReviewTime` with
  `{id, ms: round(T / N), source: 'upload'}` per document. Leaving the page mid-operation, by unmounting the window
  or by closing or reloading the tab (`pagehide`), sends what is known so far with `keepalive` and ends the
  operation: a file delivered after that (an answer that arrives once the page left, or a page restored from the
  back/forward cache) is not measured, and no new operation starts by itself. A report that did not get through
  (no HTTP answer, 408, 429, 5xx) is retried twice, after 5 s and after 15 s (`REPORT_RETRY_DELAYS_MS`), and then
  dropped; the retries still waiting when the page is left are sent once, with `keepalive`, and not retried, and a report
  that was in flight when the page was left and fails afterwards is dropped (no retry is scheduled once the page is left).
  Documents still PROCESSING accept it; one already confirmed or discarded ignores it. The tray and the toasts do
  not change.
- Triggers: the "Cargar facturas" button of the drop card, or dropping files anywhere on the page (overlay "Suelta
  para cargar las facturas"; a depth counter avoids flicker, only drags that carry files count).
  ETP-6361 (`useInboxFileDrop.js`): (a) a file dropped OUTSIDE the inbox (sidebar, top bar, any area the
  container did not take) is refused: `window`-level `dragover` / `drop` listeners cancel it (`dropEffect =
  'none'`, "not allowed" cursor) so the browser never opens the file and leaves the app; they only act on
  events the container left un-handled (`defaultPrevented`) and are removed on unmount. (b) The zone is OFF
  (`enabled: false`: no overlay, nothing accepted, the same window-level refusal applies) while the review
  panel, the discard, reprocess or confirm dialog is open, because those render inside the container's
  React tree and their drag events would otherwise bubble into it. ETP-6843: a file dropped on the page while the zone is
  OFF is still cancelled (the browser never opens it) and now also shows the info toast "Cierra el panel para cargar archivos."
  (`invoiceInboxDropBlockedPanelOpen`, `onBlockedDrop` of `useInboxFileDrop`), so the drop is not silently ignored. While OFF the
  container still cancels `dragover` WITHOUT setting `dropEffect = 'none'` (it sets `'copy'`) and cancels the `drop` itself: a drag whose effect is
  `none` makes a real browser fire `dragleave` instead of `drop`, so `onBlockedDrop` would never run (synthetic test events hide this). The
  window-level guard only handles what the container left un-handled.
- One request per file, two at a time (`useInvoiceInboxUpload`), so "N de M cargados" counts the files
  delivered. Each file (a card of the "Carga de facturas" panel, ETP-6361, per the UI/UX Figma): En cola →
  sending with its REAL percentage → "Cargado", or "Error al cargar" with its reason. Accessibility: only the header
  chips (counter, errors, "Completada") are an `aria-live="polite"` region; the per-file percent is `aria-hidden` and the
  progress ring is the named progressbar ("Cargando {file}").
  Narrow screens (ETP-6361, 390 px): the header wraps (the title never breaks; chips and the close X drop to a second line), the
  grid column is `min(340px, 100%)` so a card is never wider than the panel, and inside a card the chip / "Reintentar" / X are one
  cluster (`invoice-inbox-upload-item-status-{index}`) that wraps under the file name instead of being clipped.
- Real upload percentage (ETP-6361), through the core `apiFetch` option `onUploadProgress`
  (`@etendo-ai/app-shell-core` >= the release that adds it; schema_forge_core PR 62, pinned as a preview until the
  official version lands). `uploadInboxFile` passes `{ onUploadProgress: ({ loaded, total, lengthComputable }) => ... }`
  and maps it to a 0..1 fraction (`loaded / total`, clamped; ignored without a computable total). With the option
  `apiFetch` carries THAT request on an XHR transport that resolves the same `Response`, so auth and session headers,
  the CSRF proof and its one resend (progress restarts from 0), the 401 probe, `NetworkError` mapping and the
  caller's `signal` behave exactly as for `fetch`; without it nothing changes. `item.progress` is the share of the
  body the browser has handed to the network (0 to 100, integer steps), NOT what the server has received: a
  buffering proxy can make it jump, and 100 % is reached before the server answers. Degradation: `item.progress`
  stays `null` until the first event; with an older core, a total the browser cannot compute, or a transport that
  never reports, the card shows a spinning ring and the size WITHOUT a number (never a fake 0 %).
- The card's X cancels (ETP-6361): a queued file leaves the queue and is never sent; an in-flight one is
  aborted (`AbortController`, the request shows as cancelled in Network) and its card disappears. A user abort is NOT
  the "unconfirmed" case: no state, no toast, no refusal; only a list refresh (the server may already have received
  the file; if it did the row appears as `PROCESSING`). On a finished card the X dismisses it. "Reintentar" (only on a failed card whose retry makes
  sense: a failed request, a network error, a file skipped by a stopping error, an unexpected error) puts that
  one file back in the same queue (two at a time) and re-arms the one-toast-per-batch notice; a file the server
  refused (`unsupported_type`, ...) and an unconfirmed one have no "Reintentar" (it would be refused again / could
  duplicate the document).
- Header chips: blue "N de M cargados" (N = delivered, M = cards), amber "N error(es)" (refused or failed files;
  unconfirmed is not an error), green "Completada" (every file delivered; it replaces the counter).
- A 200 answer with `results[0].status = rejected` → reason by `code` (`unsupported_type`,
  `empty_file`, `invalid_content`, `store_failed`). A non-2xx answer → reason by `error.code`;
  `feature_disabled`, `access_denied`, `org_not_allowed` and a network error (no HTTP answer) stop the
  rest of the queue (marked refused with the same reason) and show ONE toast per upload batch, even
  with two requests in flight; the network error shows its own translated message. An `AbortError`
  is NOT a failure: `apiFetch` throws it when the session changed while the request was in flight
  (role/organization switch, a refresh that changed the access maps, the auth provider remounting),
  and it does so after the server answered, so the document may exist. That file is marked
  unconfirmed (amber: "No pudimos confirmar si el archivo se cargó. Revisa la lista antes de volver a
  subirlo."), does not stop the queue and refreshes the list. Any other unexpected error only fails that file. Leaving the page stops the
  queue: nothing more is sent and no refresh is scheduled after unmount. The queue is paused, not
  emptied, so an effect re-run that keeps the state (React Fast Refresh in development) resumes it
  instead of leaving files "En cola" forever.
- Every delivered file refreshes the list and the counters (debounced 500 ms), so its `PROCESSING` row
  appears; reading happens afterwards on the server.
- The panel reports the upload only. While any file is still queued or sending it shows an inline notice
  ("No salgas de la página hasta que termine el envío ({n} en cola)"; navigation is not blocked). Once
  delivery is over the panel STAYS with every card (the delivered ones as "Cargado", the failed ones with their
  reasons) until the user closes it (X) (before ETP-6361 it was replaced by a result panel and the tray kept only the failed
  files; that panel was REMOVED, see "Open design questions"); a new upload adds cards. Each card's file name and reason are
  truncated with the full text in a tooltip (hover and keyboard focus). Files the client refuses before sending
  (format, empty, over 10 MB, more than 20) never get a card: they are toasts, as before, naming the refused files and, since
  ETP-6843 (QA CP-17: a `.docx` among three PDFs showed its notice for the global default of about 4 s, and was gone before it
  could be read), lasting 10 s with a close button like every other inbox toast (`toastOptions('error')` in
  `useInboxFileIntake`); one toast per refusal reason, the accepted files upload as usual. The skeleton cells of
  `PROCESSING` rows and the blue "new" bar are built (see "Rows and cells"). Deferred (needs backend stage
  information, see "Known limitations"): the animated stage texts ("Leyendo documento…").

## Discard

From the batch bar (the selected rows) or a row's trash (that row), both through the same
confirmation (`InvoiceInboxDiscardDialog.jsx`):

- Title "¿Descartar esta factura?" / "¿Descartar {n} facturas?"; body "No se creará ninguna factura
  de compra. Quedará(n) en el filtro Descartadas, en solo lectura, y se eliminará(n) definitivamente
  a los 90 días. Esta acción no se puede deshacer." (ETP-6361, the prototype's wording). Buttons Cancelar and Descartar (destructive). The focus opens on Cancelar.
- One request per document, three at a time (`useInvoiceInboxDiscard`); only `PENDING_REVIEW` /
  `ERROR` / `READY` rows are sent. While it runs the dialog is busy (`aria-busy`, spinner, both
  buttons disabled, no X, Escape and outside clicks ignored) and the bar's Descartar is disabled, so
  a double click sends one batch.
- Answers: 200 (also for an already discarded document — idempotent) counts as discarded. 409
  `not_discardable` (PROCESSING or CONFIRMED meanwhile), 404 (unknown or other tenant), 403
  `org_not_allowed` fail that document only. `feature_disabled`, a code-less 403 (role without write
  access to the window) or a network error stop the batch: the rest is not sent. Reasons are
  translated by code (`invoiceInboxMessages.js`); the backend text is never shown.
- Toasts: all OK → "Factura descartada. La encontrarás en Descartadas." / "{n} facturas
  descartadas"; partial → warning "{ok} de {total} facturas descartadas. {failed} no se pudieron
  descartar: {reason}"; none → error "No se pudieron descartar las facturas: {reason}". The reason is
  the stopping one, the common one, or a generic text when failures differ.
- Afterwards, always: the dialog closes, the selection is cleared, and the list, the counters and the
  polling reload, so the documents leave Todas / Pendientes / Con errores (tabs) and Descartadas grows; a
  failed one shows its real status. Leaving the page during a batch stops sending and nothing is
  updated afterwards.
- Discarded documents are read-only, cannot be selected and are purged by the server 90 days after the discard
  (ETP-6361, Log Clean Up on `ETGO_INCOMING_DOCUMENT.DISCARDED_AT`). The Estado column shows "Se eliminará el
  {dd/mm/aaaa}" = `discardedAt` + 90 days (`DISCARD_PURGE_DAYS`, `formatPurgeDay` in `InvoiceInboxCells.jsx`, calendar
  days added to the instant and shown as the VIEWER's local day, see "Time zones"; nothing when `discardedAt` is absent). The 90 is a display constant that mirrors
  the server's fixed purge window (the list does not serve it).
  Server side (`docs/neo-headless.md`, "Purge of discarded documents"): `InvoiceInboxPurgeConfigStartup` ensures the
  Log Clean Up (`OBULOG_CONFIG`) row at startup (only when the table has none; deactivate it to stop the purge, do not
  delete it), and `InvoiceInboxCleanEntity` deletes the attachments and then the whole row. **Nothing is purged until an
  administrator schedules the "Log Clean Up" process** (Process Request, system administrator role, recurring); there
  is NO audit record of purged documents (owner decision).

## Confirm (ETP-6051)

`POST /sws/neo/invoice-inbox/header/{id}/action/confirm` (optional `{updated}`; `confirmInboxDocument` in
`invoiceInboxApi.js`), one request per document. Answer 200 `{id, status: 'CONFIRMED', invoice: {id,
documentNo, identifier}, adjusted, createdVendor, createdProducts, alreadyConfirmed, linkedAtConfirm?, createdVendorAddress?}`
(`linkedAtConfirm {vendor, products}`, ETP-6843, only when the server linked the document to a supplier or products another
document had created meanwhile; the SPA does not read it). Errors (by
`error.code`, translated by the SPA, the backend text is never shown): 403 `feature_disabled`,
`org_not_allowed`, `QUOTA_EXCEEDED` (and a code-less 403 = no access); 404 `not_found`; 409
`not_confirmable`, `stale_document`, `vendor_exists`, `product_exists`; 422 `not_valid` (+ `missing`), `duplicate_invoice`,
`missing_exchange_rate`, `vendor_address_missing`, `vendor_address_not_bill_to` (ETP-6843), `price_list_tax_included`, `confirm_failed` (+ `detail`).
**Supplier or product created meanwhile (ETP-6843, CP-10).** Two documents of the same NEW supplier uploaded together both
say "Proveedor nuevo" (and their products "nuevo"). Confirming the first creates them; when the second is confirmed the
server asks again, under a lock per supplier and product, and never creates a second copy. What the person sees:
(a) the supplier and the products of the second document are still the ones the reader proposed (nobody chose
"Crear nuevo"): it is confirmed as usual, linked to the supplier and products the first one created (the result says
no supplier or product was created for them); (b) a product the person created on purpose ("Crear nuevo", the
`userCreated` mark) is respected: it is created as they asked, whatever exists with that name; (c) the person created the
NEW SUPPLIER by hand and that supplier exists now, or several suppliers share the tax id, or a stale new product matches
several products of the system: the confirm is NOT done and the server answers 409 `vendor_exists` / `product_exists`
(a supplier created by hand is refused each time: the way out is choosing the existing one or another tax id). In the panel
that is a reload code (`isReloadCode`): the document is re-read (the server has already stored the link to the existing
supplier, or leaves the choice open when there are several), the unsaved local edits are dropped and the warning notice
(same `InvoiceInboxReviewNotice` as `stale_document`) says "El proveedor de este documento ya existe en el sistema. Se ha
recargado el documento con los datos actuales: revisa el proveedor y confirma de nuevo." (`invoiceInboxSaveErrorVendorExists`;
`...ProductExists`: "Un producto nuevo de este documento coincide con varios productos que ya existen en el sistema...
revisa los productos, elige el correcto en la línea y confirma de nuevo."). The panel stays open on the same document and the person
confirms again. When the server linked silently and a later check refuses the confirm (for example a duplicate invoice
number of the now-linked supplier), the refusal banner shows as usual and the answer carries the new `updated` token: the
editor re-reads the document (`handleConfirmRefusal` refreshes when the answer has `updated`), so the panel shows the linked
supplier and the next save is not refused as stale. In a batch the document counts as failed with the reason "el proveedor
ya existe en el sistema, abre el documento para revisarlo" (`invoiceInboxConfirmReasonVendorExists` / `...ProductExists`) and
does not stop the run. Also, right after a document that created a supplier is confirmed, the server re-links the other
PENDING documents with the same tax id: the supplier, and only the products that are certain (the supplier's own history
or the one product of that exact name; never one that is merely similar). The open panel of one of them gets a stale token,
so its next save reloads it with the supplier already linked; a document marked "Lista para confirmar" stays so while it
still validates; the adjusted mark is not set.
**Confirm timing (ETP-6615):** the body is `{updated?, timing?: {shareMs}}`. The batch confirm sends `timing.shareMs`
= `round(dialogMs / N)` with every request, `dialogMs` being the time the user spent in the confirmation dialog (opened by
"Confirmar" in the selection bar, until the user presses Confirm; "Reintentar" on a failed preview does not restart
it) and N the documents of the run after the confirmable filter. The dialog time follows the same idle rule as the
review panel (D5b, decided 2026-12-14): `useInboxConfirmFlow` in `InvoiceInboxPage.jsx` starts a second
`createReviewClock` when the dialog opens; a click, key, wheel or scroll inside the dialog (capture handlers on
`InvoiceInboxConfirmDialog`'s content, `onActivity`) is an activity; a gap of at most 120 s counts entirely and a
longer one is discarded entirely; a hidden tab pauses it; pressing Confirm decides the last gap with the same rule,
and closing the dialog discards the clock. So a dialog opened and confirmed within 120 s without touching anything
counts that whole time, and one left open for 30 minutes counts none of the idle time. `dialogMs` is the decided
time; `useInvoiceInboxConfirm.confirm(rows, {dialogMs})` splits it. The upload share does NOT follow the idle rule: it
is the wall time of the operation.
Before sending, the page awaits the review timer's `settled()` (flush plus every report in flight, capped at
2 s) so the panel's closing report lands before the document is confirmed; the dialog is busy from the press of
Confirm (Cancel, Escape and a second click are locked), so nothing can overtake that wait or cancel the confirm that
follows it. `timing` is sent only when the share is above 0; the panel's single confirm sends none (its
time travels through `review-time`: the editor's confirm awaits `onBeforeConfirm`, the timer's `settled()`, after
the saves and before the request, with the panel already marked as confirming, so closing, moving on and a second
click wait; capped at 2 s, after which the confirm goes ahead and the late time is ignored by the server). The server adds its own measured confirm
duration. Accepted limitation (D1b, registered as feature debt): the network round trip of the confirm request itself
(about 0.1 to 0.5 s per document) is not counted. **Deploy order:** an old backend answers 400 to a body carrying
`timing`, so the backend must be live before this SPA ships.
**Supplier persisted on the row (ETP-6361, live QA):** in the same transaction that links the invoice and sets
`CONFIRMED`, `InvoiceInboxConfirmWork.link` also writes the invoice's business partner into
`ETGO_INCOMING_DOCUMENT.C_BPARTNER_ID`, for a matched supplier AND for one created by the confirmation. Before, the
column was only filled while the document was edited (`InvoiceInboxSummary.syncFrom`, which sets it for a `linked`
vendor), so a confirmed row of a supplier created at confirm time kept it empty and disappeared from the list when
filtering by "Proveedor" (`businessPartner equals <id>`). Rows confirmed before this fix still have it empty (proposed one-off backfill, NOT applied:
`UPDATE etgo_incoming_document d SET c_bpartner_id = i.c_bpartner_id FROM
c_invoice i WHERE d.c_invoice_id = i.c_invoice_id AND d.ad_client_id = i.ad_client_id AND d.status = 'CONFIRMED'
AND d.c_bpartner_id IS NULL`; once the owner decides, run it per client as a tenant data-fix (add
`AND d.ad_client_id = '<client>'`), never as one global statement).
`price_list_tax_included`: the purchase price list of the invoice (the vendor's, or the default one when the vendor has none or is new) includes tax, which the inbox does not support; the
row is NOT moved and nothing is created, the SPA tells the user to use a price list without tax included. It
does not stop a batch (per document) and, like `duplicate_invoice`, shows as a notice in the panel with no reload. The SPA never changes
`ADJUSTED` on a confirm and sends nothing about it.

- **Which rows**: `isConfirmableRow` = `PENDING_REVIEW`, `READY`, and an `ERROR` whose `errorCode` is
  `CONFIRM_FAILED` (a retry) or `MISSING_FIELDS` (the server recomputes the verdict after claiming the row,
  so a document the user completed meanwhile succeeds). `UNREADABLE`, `SERVICE_FAILURE`, `FOREIGN_RECEIVER`,
  PROCESSING, CONFIRMED and DISCARDED are skipped (the dialog's "se omitirán" note). A row whose data is still
  incomplete is sent anyway from the batch (the list has no validation data): the server answers `not_valid`
  for it and that document fails alone.
- **Batch** (bar Confirmar → `InvoiceInboxConfirmDialog.jsx`; ETP-6361: the same 660px popup as the single one, one layout
  with two contents): the green check circle, the title "¿Confirmar {n} facturas?" ("¿Confirmar factura?" when exactly one is
  confirmable; `n` = the confirmable rows), the body "Los documentos se registrarán en Etendo con los datos y las
  asociaciones que has revisado." ("La factura se registrará…" for one) and the buttons "Cancelar" / "Confirmar" (always
  "Confirmar", no icon; the focus opens on Cancelar). It shows NO amounts, vendors or totals, and NO notes about new
  products, payment terms to create or reactivate, or a total that differs from the printed one (the keys
  `invoiceInboxConfirmNewProducts*`, `...NewPaymentTerm*`, `...ReactivatePaymentTerm*`, `...MismatchWarn*`, `...Total*`
  and `...TitleOne/Many`, `...BodyOne/Many` are no longer read; the model helpers `countNewPaymentTerms` /
  `countReactivatedPaymentTerms` stay exported but unused). The ONE note kept: "Se omitirán {n} documentos seleccionados
  porque no se pueden confirmar." (the rows that are not confirmable; rendered as the shared `InfoBanner` warning banner, the same one as the Sales Order confirm popup: left accent bar, warning triangle icon, left-aligned text; `invoice-inbox-confirm-skipped`), between the
  body and the buttons, only when there are some. When no selected document can be confirmed (confirmable 0, skipped > 0, preview ready) the title is "Ninguna factura se puede confirmar" (`invoiceInboxConfirmBatchTitleNone`), the body paragraph is omitted, and Confirmar stays disabled. While the run goes the body becomes "Confirmando {done} de {total}…
  No cierres esta ventana." and the button reads "Confirmando…" with a spinner (both buttons disabled, X hidden, Escape and
  outside clicks ignored); while the preview is loading or failed the body says so and the button is disabled or reads
  "Reintentar". The single confirm from the review panel has the same shell with the "Resumen de la factura" card (below);
  its "Importe total" is the one the panel's Total band shows NOW (`reviewDocumentTotal(review)`: lines total with the global discount from the
  document the panel holds, so a pending edit counts; the invoice grand total once confirmed), never the list
  row's `grandTotalAmount` as last fetched nor the read's server `totals` (ETP-6361 live QA, BUG-A: after setting a
  quantity the dialog said 121,00 while the panel said 2.541,00; with a 10 % global discount it showed the
  undiscounted total although the invoice created was the discounted one). The bar's Confirmar is disabled when no selected row is
  confirmable, and while a run is in flight.
- **Queue** (`useInvoiceInboxConfirm.js`, `runConfirmQueue`): ONE REQUEST AT A TIME, in selection order
  (the completion takes the next number of the sequence, so numbering stays contiguous), with progress
  ("Confirmando {done} de {total}…" in the dialog, which is busy like the discard one). Each failure is
  isolated and the rest continue; `feature_disabled`, `QUOTA_EXCEEDED`, a code-less 403 or a network error
  STOP the run and the rest is not sent. A document that fails is left in ERROR by the server (with its
  reason) and the list refreshes. Leaving the page stops sending; the result toast (app-level) still shows for what was done.
- **Toast** (`confirmToastText`): success → "{n} facturas registradas en Etendo · FC1000143 a FC1000145 ·
  {n} productos creados" (one invoice: "Factura registrada en Etendo · FC1000143"). The numbering is a RANGE
  only when the created numbers are contiguous (same prefix and width, each the previous plus one);
  otherwise the numbers are listed (at most 5, then "…"). The products part only when some were created.
  Partial → warning: the success text, then "{failed} no se pudieron confirmar: {reason}" (singular for 1) and,
  after a stop, "{n} sin confirmar" for the documents never sent (counted apart from the failed ones); none → error "No
  se pudieron confirmar las facturas: {reason}". The reason is the stopping one, the common one, or "varios
  motivos, revisa los documentos con errores". A `confirm_failed` failure shows its REAL reason: the toast
  translates its `detailCode` / `detailParams` through `CONFIRM_FAILED_DETAIL_KEYS` / `confirmFailedDetail`
  (the same table as the panel banner), falling back to the generic text when there is no detail. Several
  failures count as the same cause only when the code, the `detailCode` and ALL the params are identical
  (params compared by a stable serialization with sorted keys); a different line, reason or amount is a
  different cause and gives "varios motivos, revisa los documentos con errores". Stopping refusals and
  network errors are unchanged.
  **Duration:** the confirm and discard result toasts last 6 s on success and 10 s on warning or error, and
  carry a close button (`toastOptions` in `invoiceInboxMessages.js`). The same options apply to
  [email address copies](#organization-email-etp-6522), files refused before sending and the
  "close the panel to upload" notice. Other call sites keep the global default (about 4 s).
- **Single, from the review panel** (header, ETP-6361: it moved from the footer to the right of the header, before the
  close X, next to "Marcar como revisada"): "Confirmar factura" is enabled on a PENDING_REVIEW or READY
  document with no required field pending and nothing saving (`canConfirm`; marking as reviewed is NOT
  required, it stays optional and live). It flushes the pending saves, sends `{updated}` (the panel's
  token) after the single-document popup (below). On success it shows the green toast "Factura confirmada
  correctamente" (`invoiceInboxReviewConfirmedToast`; this text is only for the single confirm's success, the
  batch toast above is unchanged) and CLOSES the panel back to the list (ETP-6361: it no longer moves to the next
  pending document; `nextPendingRow`, the auto-advance and the panel's "skip confirmed documents" walk were removed),
  and the list and the counters reload, so the row shows "Confirmada" (or leaves the tab). While a confirm is in
  flight the panel cannot navigate, close or discard, and a second click sends nothing (one confirm per document);
  if the answer arrives after the panel left that document, the toast still shows and the list reloads without
  closing anything. `stale_document` / `not_confirmable` reload the
  document with the usual notice; `not_valid` adopts the new `missing`; other refusals show their reason in
  the save status and reload the document.
- **Single-document popup** (`InvoiceInboxConfirmDialog.jsx` with `variant="single"`, passed only by
  `InvoiceInboxReviewDrawer.jsx`; ETP-6361, Alexandra's design): a 660px-wide dialog (max, with a 16px viewport margin; 16px radius, 28px padding, the
  corner X at the top right) with a centered 52px light-green circle holding a check-in-circle icon, the title
  "¿Confirmar factura?" (20px semibold), the fixed text "La factura se registrará en Etendo con los datos y las
  asociaciones que has revisado." (14px), a muted block "Resumen de la factura" holding a white bordered card with two
  equal cells split by a divider, "Proveedor" (the vendor name the panel shows now: `vendorView(...).name`, else the
  extracted name, else the list row's; it wraps, never an ellipsis) and "Total" (the panel's current total with its
  currency, bold), then, space-between, "Cancelar" (outline pill, left, focused on open) and "Confirmar factura"
  (primary pill, right, no icon), both 40px high and content-sized (they wrap under each other when the dialog is
  too narrow). It
  shows NO notes: nothing about new products, payment terms to create or reactivate, or a total that differs from the
  printed one (the panel's own banner carries that), and it has no preview or progress. The busy lock is the batch
  dialog's (while the confirm runs: `aria-busy`, both buttons disabled, spinner and "Confirmando…", the corner X
  hidden, Escape and clicks outside ignored). The batch dialog (bar Confirmar) shares this shell and the busy lock but has no summary card (see "Batch"). Test ids added:
  `invoice-inbox-confirm-single-icon`, `-single-summary` (`-summary-title`), `-single-vendor` (`-vendor-value`),
  `-single-total` (`-total-value`); the title, body, `-cancel`, `-confirm` and `-spinner` keep their ids.
- **Failed confirm**: the document is ERROR / `CONFIRM_FAILED`; the panel shows a destructive banner
  ("No se pudo crear la factura") with the reason in the user's language and the header button reads
  "Reintentar" (same confirm). The server stores the reason as an identifier (`errorDetail` is the JSON
  `{"v":1,"code","params","text"}`, ETP-6051) and the review answer adds `errorInfo {code, params}`;
  `confirmFailedDetail` (`invoiceInboxMessages.js`, table `CONFIRM_FAILED_DETAIL_KEYS`, steps in
  `CONFIRM_STEP_KEYS`) translates it, the stored path and the live 422 (`error.detailCode` /
  `error.detailParams`, next to the English `error.detail`) through the same table. An unknown code shows
  `params.reason`, else `params.message`, else the English `text`; the legacy free text of rows written
  before this change is shown as it is (translated when the text is a known one); no reason at all shows "No se pudo crear la factura. No se guardó
  nada en Etendo; puedes reintentar." `step_refused_status {step, status}` ("El servidor rechazó el paso
  «{step}» (código {status}). Contacta con soporte.", en_US / es_ES / es_AR) is what the user sees when the
  server refused a confirm step and gave NO message of its own: the step (vendor, vendorAddress, header,
  line, product, creation) and the HTTP status are all there is; when the operation gave a real message,
  the `step_failed` path with that reason is unchanged Only text built outside the confirm (the completion's own message, the
  pipeline's `reason`, user data such as a product name) can still arrive in another language: our own
  confirm messages have no `AD_MESSAGE` row and are English by default, translated here by code.
  **Backend reasons are translated too (ETP-6361, live QA)**: the text inside `step_failed.reason` and
  `refused.message` (and an unknown code's reason, and a legacy free text) goes through
  `localizeBackendReason` (`invoiceInboxMessages.js`), which is the app's shared `translateBackendError`
  (`lib/backendErrors.js`): FIRST by `params.messageKeys` (the AD message keys the backend named: a closed
  period is `PeriodNotAvailable`, "El período contable de la fecha del documento no está abierto."), then by the
  exact known text (e.g. "The tax ID check digit does not match. Review the number." of a new vendor with an
  invalid NIF, `backendError.taxIdInvalidCheckDigit`; and the English text of the period message, for rows
  recorded before the keys existed). The backend sends `messageKeys` in `error.detailParams` (live 422) and in
  `errorInfo.params` (stored path); an unknown text is shown as it came (the English reason), never hidden.
  A new reason of another layer needs its key in `BACKEND_ERROR_MAP` (and the three locales), not a case here.
  Note: `backendError.taxIdInvalidFormat` / `taxIdInvalidCheckDigit` / `taxIdInvalidPassport` were only defined
  inside a nested `genericLabels.backendError` object, which the flat `ui()` lookup never resolves; the flat keys
  now exist in en_US / es_ES / es_AR. Editing it moves it back to PENDING_REVIEW (done by the backend). Nothing was saved in
  Etendo: the vendor, products and invoice roll back with the failure.
- **Blockers in `validation.missing`** (ETP-6361: `missingDetail.vendorAddress` names the fields, see the new-vendor address section) that no input shows: `exchangeRate` (no exchange rate for the invoice
  currency and date, or a printed currency the tenant does not have: `header.currencyUnavailable`) and `vendorAddress` (a vendor without a usable address). The stored row is ERROR /
  `MISSING_FIELDS`. They show as a destructive banner (`confirmBlockers`, exact codes) and count in the
  pending counter, so Confirm stays disabled. `canConfirm` also accepts an ERROR / `MISSING_FIELDS`
  document once nothing is pending.
  **Where each blocker is fixed (ETP-6843).** The banner says it and links to it (`InvoiceInboxWindowLink.jsx`, pure helpers in
  `invoiceInboxLinks.js`; the link opens in a NEW tab so the panel keeps what is being typed; it shows only when the role can open the
  window, `windowAccess` `read-only` / `full`, else the path stays as plain bold text):
  - **Exchange rate** (`invoiceInboxBlockerExchangeRateBody`, also the confirm refusal `invoiceInboxConfirmErrorExchangeRate` and the red
    line under the currency field `invoiceInboxReviewCurrencyNoRateError`): "Añádelo en {path} y pulsa «Volver a comprobar»…", `{path}` being
    the menu path of the Conversion Rates window (route `/conversion-rates`, window 116), read from the menu labels (`useMenuLabel`, so it
    follows the language) and the capability `currencyConversionV2` (the per-account flag `currency-conversion-v2`): flag OFF →
    "Finanzas › Rangos de conversión" (menu entry `conversion-rates-legacy`), flag ON → "Configuración › Conversión de divisas"
    (entry `conversion-rates`). The batch reason text (`invoiceInboxConfirmReasonExchangeRate`) is a plain toast line and has no link.
  - **Vendor already in Etendo without a usable address** (`vendor.state === 'linked'`; ETP-6843, CP-01). The review answer carries the LIVE
    address verdict of the vendor: `addressState`, `addressMissingKind` (`noLocation`: no address at all; `notBillTo`: it has addresses but none is
    a billing one; absent while it has a usable one), `addressCreatable` (no address at all AND the document printed one) and `addressDraft`
    (that printed address, the keys of the new-vendor form). `validation.missing` holds `vendorAddress` only while the vendor really lacks a usable
    address (`missingDetail.vendorAddress` lists the draft's gaps with the structured flag on). What the person sees:
    - `addressCreatable`: the vendor's card shows the SAME address form as a new vendor (`NewVendorAddress`: structured Calle / Número / Edificio
      or the flat lines by the `structuredAddressForSepa` flag, postal code, city, country, region), PRE-FILLED from `addressDraft`, editable, with a
      note: the address will be created on the vendor's Contacts record when the invoice is confirmed (`invoiceInboxReviewVendorAddressCreateNote`).
      The tax id shown in it is the vendor's own and read only. Edits are `linkedVendorAddress` operations (`buildOp.linkedVendorAddress`, keys
      `vendor:address:field:<key>` and `vendor:address:location` for country + region as ONE patch, like the new vendor's), through the same
      apply / write queue; the optimistic copy merges them into `addressDraft`. Without write access the form is read only; a confirmed or discarded
      document (`locked`) shows no form. No banner unless the draft is incomplete: then "La dirección del proveedor está incompleta" and the form marks
      the missing fields from `missingDetail`.
    - `notBillTo`: banner "El proveedor no tiene dirección de facturación" (`...NotBillToTitle` / `...NotBillToBody`): mark one address as billing in
      Contacts, then re-check.
    - `noLocation` without `addressCreatable` (the document printed no usable address, or an older answer without the verdict): banner "El proveedor
      no tiene dirección" (`invoiceInboxBlockerVendorAddressTitle` / `...NoDocumentBody`): add one in Contacts, then re-check.
    - The two Contacts banners have a link "Abrir proveedor en Contactos" (`/contacts/{vendorId}`, window 123, hidden without access) and the button
      "Volver a comprobar", which waits for the saves in flight and re-reads the document (`recheck` of the editor = `flush` + the same re-read as
      `retry`; no new endpoint) so the server re-validates the live address and the banner goes away once it is fixed; while it is still missing a line
      says so (`...StillMissing`). The exchange-rate banner has the same button. The actions live in `BlockerActions`.
    - Confirm refusals: `vendor_address_missing` and `vendor_address_not_bill_to` (422) re-read the document (so the right banner shows; the refusal
      banner stays above it until the next check; `invoiceInboxConfirmErrorVendorAddressNotBillTo`, batch reason `...ReasonVendorAddressNotBillTo`);
      `vendor_address_incomplete` of a LINKED vendor also re-reads it (fields marked) and says "La dirección que se creará en el proveedor está
      incompleta{fields}" (`...IncompleteLinked`); the apply refusal `address_not_editable` (the vendor got an address meanwhile) is a reload code: the
      document is re-read and the notice `invoiceInboxSaveErrorAddressNotEditable` shows. `unknown_region` / `region_country_mismatch` / `invalid_value`
      use the existing texts. A 409 `vendor_exists` of a vendor without address reloads as before and lands on one of these banners (or the form), so there
      is no loop. `createdVendorAddress` in the confirm answer needs no UI.
- **Total mismatch policy (warn, do not block)**: a printed total that differs from the lines total never
  blocks a confirm; the invoice is created with the lines total. The panel keeps its existing
  "El total no coincide con el documento" banner. `totalMismatch` (read-only `header` field, Y/N column; Y or
  `true` is true, empty / null is false, rows saved before the column exists have it empty) is only what the LIST
  row carries and goes stale after an edit: the dialog warning above is NOT fed by it but computed from the live
  review (`reviewTotalMismatch`, the very verdict of the panel banner, from the lines, discount and printed total
  the panel holds now) for the batch dialog (`useInvoiceInboxConfirmPreview` reads each review); the single-document popup
  (ETP-6361) shows no mismatch note at all, the panel's own banner carries it. Before ETP-6361's live QA the dialog counted the stale list
  flag and warned "1 factura tiene un total impreso distinto al de las líneas" with lines and total both 121,00; the confirm answer's boolean `totalMismatch` adds a neutral "{n} con total distinto al
  impreso" to the BATCH toast (success stays success); the single panel confirm's toast is the fixed "Factura confirmada correctamente".
- **Total mismatch rule** (`totalMismatch()` in `invoiceInboxReviewModel.js`, the panel banner and the backend's
  flag): only when `totalSource` is `printed`; a printed total that is null, empty, text or non-finite NEVER
  warns; both totals are converted to integer units of the currency's own scale (`currency.scale`: 0, 2, 3…,
  decimal text, HALF_UP away from zero, symmetric for negatives); it warns when they differ by STRICTLY MORE than
  one unit. Pinned by `__tests__/fixtures/invoice-inbox-total-mismatch.json` (the totals fixture carries no
  mismatch flag, so this is a separate file the Java side can read).
- **New product pre-fill** (ETP-6051): the server pre-fills a new product's category and unit and stores each
  value with its source. The new-product form shows a small hint beside each label: `ocr` = "del documento"
  (the unit also shows the printed text, `unitPrinted` of the line, as secondary text and tooltip), `default` =
  "por defecto", `manual` or no source (legacy rows) = nothing. Accepting the pre-fill sends nothing: only a user
  change sends that field's id, and the server flips its source to `manual` (the local copy does the same).
  A new product may arrive with no unit and / or no category (no printed unit, no tenant default): the pickers
  stay required and the validator still reports it. Switching ambiguous / none to "create new" without changing
  the pre-fill does not mark ADJUSTED (server side).
- **Duplicates block the confirm**: the panel's "Posible duplicado" banner (warning level) says the invoice
  cannot be confirmed while the duplicate exists ("Ya existe la factura {doc} de este proveedor con el número {no}:
  no se puede confirmar hasta resolverlo. Cambia el nº de factura o descarta este documento.") because the
  server answers 422 `duplicate_invoice`.
- **Refusal banner**: a confirm refusal that changed nothing (`duplicate_invoice`, `price_list_tax_included`,
  `missing_exchange_rate`, `vendor_address_missing`, `QUOTA_EXCEEDED`, access / organization refusals) shows as
  a full-width destructive banner at the TOP of the panel body ("No se pudo confirmar la factura" + the whole
  text, wrapping, dismissible, no retry; `invoice-inbox-review-refusal`). It clears on the next edit or confirm.
  Only `confirm_failed` offers "Reintentar" (via its own banner with the stored reason). The header's save slot
  is truncated, so the close button is never pushed out at 360 / 390 / 420px.
- **Clicking Confirmar / Marcar como revisada while an input is focused** (both buttons are in the header since ETP-6361): pressing the button blurs the input,
  whose commit starts a save before the click lands, so a save in flight does NOT disable either button. The
  click waits for the save, adopts the token it returned and only then sends (`flush`, then the fresh
  `updated`); a failed save, a reload caused by it, or a document left with required fields pending sends
  nothing and the panel shows why. They stay disabled while their own request runs, while a discard runs, and
  when the document cannot be confirmed / marked.
  Both clicks are guarded synchronously (a fast double click sends ONE request) and are mutually exclusive
  (a click on one while the other runs is ignored). After a refusal the user can click again: a reload code
  (`stale_document`, `not_confirmable`, ...) reloads the document and the next click sends the NEW token; any
  other refusal or a network error leaves the click available. Only a failed SAVE blocks it until the user
  edits or presses "Reintentar".
- **Footer and chat bubble**: the footer (now only the pending counter) keeps 76px of right padding so
  the app's floating chat bubble never covers the counter, which sits at the right edge.
- **Fields**: `currency`, `newProducts` and `errorDetail` are read-only `header` fields in `decisions.json`
  (`grid: false, form: false`; `totalMismatch` too), served in the list like `invoice`; the review answer carries
  `currency {id, isoCode, symbol, scale, rate, source}` (`rate`: the org-to-document rate on the invoice date, `1`
  for the organization currency, null when none is valid; `source`: `printed`, `default` or `manual`),
  `pricing {priceListId, orgCurrencyId, orgCurrencyIsoCode, rate}` (ETP-6051, read-time, never stored: the
  document's purchase price list, the organization currency and the org-to-document rate, for the manual-line product picker),
  `errorDetail` (the raw stored string) and `errorInfo {code, params}`
  (only when the stored value is the failure identifier JSON).
- **Confirmed document**: read only. The list row shows "{docNo} · Completada" as a link to the purchase
  invoice; the panel's green banner shows "{docNo} registrada en Etendo · Completada" and an "Abrir la factura
  {docNo}" link. ADJUSTED is untouched.
- Affected files: `invoiceInboxConfirmModel.js` (pure: summary, numbering, toast),
  `useInvoiceInboxConfirm.js`, `InvoiceInboxConfirmDialog.jsx`, `InvoiceInboxInvoiceLink.jsx`, and the
  existing page, bar, header, footer, drawer, banners, cells and editor (`confirm`).

### Matching result per line (ETP-6520)

Confirming a purchase invoice also links its lines to goods receipts and purchase orders, **only for accounts with the backend feature flag `purchase-invoice-auto-matching` on (off by default, per account; with it off the answer carries `matching: []` and nothing extra is shown)** (plan:
`docs/plans/2026-12-14-purchase-invoice-auto-matching-plan.md`). The confirm answer carries a top-level `matching`
array (always present on success, also when `alreadyConfirmed` is true): per invoice line
`{lineNo, product: {id, name}, invoicedQty, links: [{kind: 'receipt'|'order', documentNo, lineNo, qty}], unlinkedQty}`.
A missing or non-array `matching` (older backend) is treated as `[]` and nothing extra is shown.

How the backend matches, in plain words: receipts first, then orders, oldest first (by movement date, then creation).
Only completed documents of the same organization tree and currency are candidates. A line that consumes several
sources is split into one invoice line per source (partial consumption splits lines). A line with no candidates is
confirmed unlinked, which is not an error.

What the SPA shows:

- **Confirm from the review panel (one document):** after the plain success toast ("Factura confirmada correctamente") and
  while the panel closes (ETP-6361), `InvoiceInboxMatchingResultDialog.jsx` opens over the page (it is page-level, so it
  survives the panel closing) with one row per invoice line: product, each link as the
  native related-documents pill ("Recibo #{documentNo}" / "Pedido #{documentNo}" plus the "Completado" badge; no line, no
  quantity and no invoiced quantity on the card), and the unlinked quantity highlighted when greater than 0 (the units
  left pending to link). A line with no links at all shows a neutral "Sin vincular a ningún albarán ni pedido". The
  dialog opens ONLY when at least one line has a link (also on the `alreadyConfirmed` replay); when nothing was linked only the plain toast shows (the panel's toast carries no matching aggregate; the dialog has the detail). Its summary line uses the same singular/plural keys as the toast. Quantities use `formatGroupedNumber` (up to 2 decimals), never money formatting.
- **Bulk confirm from the batch bar:** the toast keeps its text and appends a short aggregate when something was linked
  or left unlinked ("N líneas vinculadas a albaranes/pedidos · N líneas con unidades sin vincular"); no dialog.
- **Navigable links (ETP-6520):** each receipt/order link is the app's related-documents pill (`DocChip`, types `receipt` and
  `order` of `docChipTypes.jsx`, so the icon, colour and route prefix `/goods-receipt` / `/purchase-order` come from there).
  When the link carries `documentId` (header id of the receipt or order; absent on an older backend) the pill is clickable:
  a plain click closes the dialog and goes to the document in the same tab; Ctrl/Cmd/Shift click or the middle button opens
  the same route in a new tab (`getRouterBase()` + path) and keeps the dialog. Without `documentId` it is a plain pill.
  The footer shows "Ver factura {nº}" (`invoiceInboxMatchViewInvoice*`) when the confirm answer has the invoice id
  (`answer.invoice.id`), which goes to `/purchase-invoice/{id}` the same way, next to "Cerrar"; it is the blue `PopupButton` variant `brand` (`--primary`, the same colour as the Inbox's other primary buttons). Test ids:
  `invoice-inbox-match-pill-{lineNo}-{i}` (`data-navigable`), `invoice-inbox-matching-view-invoice`.
- The pills are exactly the native ones (`docChipProps`, no title override): `es_ES`/`es_AR` "Recibo #n" / "Pedido #n" + "Completado", `en_US` "Receipt #n" / "Order #n" + "Completed". The status is always the completed one (`DOC_STATUS.COMPLETED`) because the backend only matches completed documents; no amount is passed.
- The "Cerrar" button is the shared pop-up pill (`PopupButton` variant `secondary` in a `PopupFooter`, ETP-6575; precedent: the result state of `SifSendingModal`), no icon.
- A link whose document has no number (some receipts have an empty `documentno`) renders the native chip with an empty number ("Recibo #" + badge); no number is invented.
- Logic lives in `invoiceInboxConfirmModel.js` (`normalizeMatching` (drops a link of unknown kind), `matchingCounts`, `matchingLineState`, `hasMatchingLinks`, `matchingSummaryText`); the entry
  built by `confirmRow` carries the normalized `matching`; the page normalizes the panel's answer itself (`normalizeMatching`) before opening the dialog.
- Keys: `invoiceInboxMatch*` (no summary key: the summary reuses the toast ones) and `invoiceInboxConfirm{Matched,Unmatched}{One,Many}` in `en_US`, `es_ES`, `es_AR`.
- Test ids: `invoice-inbox-matching-dialog`, `-title`, `-summary`, `-lines`, `-close`; per line
  `invoice-inbox-match-line-{lineNo}` (`data-state` = `linked`|`partial`|`unlinked`), `-product-`,
  `-link-{lineNo}-{i}`, `-unlinked-`, `-none-`.

## Review panel (ETP-6050, S1 and S2)

S1 is the read-only panel described here; S2 makes it editable (see "Editing (ETP-6050 S2)" below,
which supersedes every "inert" / "disabled in S1" remark of this section). A drawer (`InvoiceInboxReviewDrawer.jsx`), its own shell used only by this window, built
from the shared `Sheet` pieces (root, portal, overlay, title, close) plus the Radix content, to
follow the design: flush to the right edge and the full viewport height, width
`min(1340px, 100vw - 48px)`, 16px radius on the left corners, a 260 ms slide-in over a veil of
`rgba(27, 26, 31, .45)` with a 200 ms fade. It is NOT `GenericPreviewModal` and shares nothing with
it. Closes on an outside click, on the X of its header and on Escape (kept for accessibility). The
document is on the left (the remaining width, `border-subtle` background); the form on the right
(`min(652px, 55%)`, at least 420px, left border, own scroll with 18/20/24 padding, fixed footer, Descartar and the counter only).
Typography is the system's (no font family is set); colours are the system's tokens. Text taken
from the document (banners, "En el documento: «…»", names) wraps anywhere, so the form pane never
scrolls horizontally; the numeric line cells keep the design widths and carry the full value in
`title`.

- **Header** (`InvoiceInboxReviewHeader.jsx`, 60px), left to right: file-type icon (file for PDF, image for
  JPG/PNG), file name (17px bold, the dialog title) with the status tag (`STATUS_LABEL_KEYS` / `STATUS_TONES`) and,
  under them, the origin line "Correo de {sender} · {date time}" (e-mail) or "Carga manual · {date time}"
  (`formatReceived`, in the viewer's zone); right after that block (ETP-6361) previous / next (chevron icon buttons, the
  navigation and their disabled / aria logic unchanged); then, on the right, an empty `aria-live` save-status slot, the
  review actions and the close X (the Sheet's absolute close button is not drawn). The "{n} de {total}" position
  counter was REMOVED from the header (ETP-6361; the nav hook still computes `position` / `total`, nothing shows them).
  The header shows the list row's data until the read arrives.
  ETP-6361 — **review actions** (design: right side, before the close X; `ReviewActions` in the header), left to right:
  the primary "Confirmar factura" (check icon; "Reintentar" on a failed confirm; a spinner while it runs), the outline
  "Marcar como revisada" (eye icon; a spinner while it runs; hidden on a READY document), the outline "Reprocesar" (it
  used to sit apart, between the save status and the position) and the icon-only danger "Descartar" (32px, trash; it used
  to be in the footer; the ETP-6049 dialog and queue). Rules, all as they were: handlers, `canConfirm` / `canMarkReviewed`,
  Confirmar / Marcar disabled while marking / confirming (Confirmar also while discarding), the "Próximamente" fallback
  when a handler is missing, Confirmar / Marcar none on a CONFIRMED or DISCARDED document, while the review has not
  arrived and on a locked (`editable: false`) one; Reprocesar only while the document can be reprocessed and the page
  gave `onReprocess` (disabled while a confirm or marking runs); Descartar once the review arrived, only while the
  document can be discarded (locked or not), disabled while discarding or confirming. Under 1100px the labelled buttons
  collapse to 32px icon buttons (the label stays as `aria-label` and tooltip), Reprocesar is hidden under 480px, so at
  390px the title keeps its room (it still truncates, never breaks) and nothing overflows. Test ids unchanged:
  `invoice-inbox-review-confirm`, `-mark-reviewed`, their `-wrapper`, `-reprocess`, `-discard`, `-prev`, `-next`, plus the
  container `invoice-inbox-review-header-actions`; `invoice-inbox-review-position` no longer exists.
- **Viewer** (`InvoiceInboxReviewViewer.jsx`): a toolbar "DOCUMENTO ORIGINAL", zoom out, "{zoom}%",
  zoom in, download (30px icon buttons), above the document. `useMainAttachment` on table
  `ETGO_Incoming_Document` plus the shared `PdfViewer` (`zoom` prop, `hideToolbar`, no floating
  bar) for a PDF, or the image with the same percentage. Zoom 40-160, step 15, and the readout is
  TRUE: 100 % is a fixed A4 sheet of 595px, so the page renders `595 * zoom / 100` px wide on any
  pane width (scrolling inside the pane when wider). It starts at 100, or, when the pane's inner
  width (pane width minus its side gaps, tracked with a ResizeObserver) is below 595, at
  `max(45, floor(w / 595 * 20) * 5)` (`initialZoom`). The shared `PdfViewer` takes a scale
  relative to the pane, so it gets `scale = (595 * zoom / 100) / basis` through its `zoom`
  prop, where `basis` is the width the shared viewer fits a page to (its own scroll box minus the side
  gaps, read from the DOM after the document loads; it is narrower than the pane by the scroll
  gutter) (`usePdfZoom`'s own steps and range are not used); an image gets the width in px. READ
  ONLY: no upload / mark-as-main / delete is wired.
  The lazy PDF viewer is wrapped in a local error boundary (`ViewerBoundary`): if its chunk fails to
  load (a deploy, a dropped network) only the pane shows `invoiceInboxReviewViewerFailed` and a
  "Reintentar" button (`invoice-inbox-review-viewer-retry`); the form, lines, totals and confirm keep
  working. Retry remounts the boundary and creates a fresh lazy component (a rejected one is cached). The viewer is created with `lazyWithPreloadRecovery`, so a chunk import that resolves `undefined` during the one-per-session preload reload keeps the loading state instead of throwing.
  A file that cannot be opened as a PDF (ETP-6843, QA CP-16: a corrupt or renamed file) no longer shows pdf.js's raw English message
  ("Invalid PDF structure.") under the invoice heading: the shared `PdfViewer` takes an optional `errorMessage` prop (the heading;
  omitted, it keeps `invoicePdfError` for every other consumer) and the inbox passes `invoiceInboxReviewViewerPdfError` ("No se pudo
  mostrar el documento."). Under it a translated cause chosen by pdf.js's error name: `InvalidPDFException` →
  `pdfViewerInvalidFile` ("El archivo está dañado o no es un PDF válido."), `PasswordException` → `pdfViewerPasswordProtected`,
  `MissingPDFException` → `pdfViewerMissingFile`; any other error shows only the heading. The raw message goes to `console.warn`.
- **Form** (`InvoiceInboxReviewForm.jsx` and its sections; all `readOnly` in S1; sections 22px
  apart, a 11px uppercase letter-spaced bold section title, 12px below it):
  - Banners at the TOP (`InvoiceInboxReviewBanners.jsx`, rules in `reviewBanners`): confirmed
    (green: "{docNo} registrada en Etendo · Completada" with the invoice's `documentNo`, falling back to
    its identifier only when absent, plus an "Abrir la factura" link — ETP-6051), failed confirm (the stored
    `errorDetail`), confirm blockers (exchange rate, vendor address), unreadable (only while the document is not
    `adjusted`), other error codes (`errorCodeLabelKey`) and possible duplicate (invoice and other
    inbox documents; the inbox part is recomputed by the server every time the panel is opened, ETP-6361, nothing written, so
    a later discard of the other document clears it on the next open; never blocks the panel; not on confirmed / discarded).
  - Proveedor (`InvoiceInboxReviewVendor.jsx`): linked (card: 36px building avatar, name, mono
    "{taxId} · {city}", the "Vinculado por NIF / nombre" tag inline, ghost "Cambiar"); linked BY NAME SIMILARITY
    (ETP-6361, `matchedBy: 'similarity'`, the best candidate of the server's name-similarity search, >= 70 %): the card
    carries the AI chip "Elegido por Copilot · {n} %" (`invoiceInboxReviewVendorLinkedBySimilarityPct`; only "Elegido por Copilot" when the
    vendor has no number) instead of the green tag, and the choice is shown among its candidates (`vendor.candidates`, up to 3, sorted
    by similarity desc then name; the first is the chosen one, `probable: true`, and the chosen id is `vendor.id`). The initial state of the
    candidate list depends on the BEST similarity (`vendorSimilarityPick`, `VENDOR_EXPANDED_MAX_SIMILARITY` = 80): 70-80 inclusive =
    EXPANDED (`invoice-inbox-review-vendor-change-panel` open on its own, chosen candidate checked, each candidate with its own
    "{n} %" under its name, `-vendor-candidate-{id}-similarity`, the vendor search under the list); above 80 = COLLAPSED (the card says "{n} otros
    proveedores probables" / "1 otro proveedor probable", `-vendor-others`, and "Cambiar" expands it). The user's toggle wins over the
    default. Every candidate list ends with the "create new" option, which now reads "Ninguno - crear nuevo proveedor o elegir
    existente" (`invoiceInboxReviewVendorCreateNew`): it sends `newVendor` and opens the new-vendor form, which offers "Buscar existente".
    Picking another candidate sends `selectVendor` (the card then reads "Elegido por ti" / ADJUSTED, and the list stays while the
    answer keeps the candidates with their similarities). The SPA only reads `matchedBy` and the numbers: the thresholds are decided by the
    backend (70 % to choose, at most 3 candidates) except the 80 % expand/collapse rule, which is a pure presentation rule of the SPA;
    ambiguous (one row: the "Etendo AI propone {n} proveedores" chip ("… propone 1 proveedor" for one) with sparkles and the muted
    "En el documento: «…»" with ", sin NIF legible" when no tax id was extracted; full-row
    candidate buttons with a custom radio, "Más probable" only on the candidate the server flags
    `probable: true` (ETP-6051: the best candidate, when it is uniquely best; a tie, or candidates whose
    tax id conflicts with the printed one, carry no tag), "Ninguno · crear
    proveedor nuevo con los datos extraídos" in primary and listed FIRST when the list is flagged and no
    candidate is probable, last otherwise; a list stored before the flag existed (no candidate carries the
    key) keeps the old rule: the tag on the first one, "Ninguno" last. When every name hit has a tax id that
    differs from the printed one the matcher returns "Proveedor nuevo" directly, without candidates; the destructive error "Elige uno de los
    proveedores propuestos"; disabled in S1); new (solid-border block on a muted background, user-plus
    icon, bold "Proveedor nuevo." + hint, ghost "Buscar existente", then name, NIF/CIF and
    the address — primera línea (+ segunda línea with the structured flag off), código postal, ciudad, país (the extracted country by
    name, Spain when empty, decision 8) and, since ETP-6361, Región — laid out like the Contacts location editor
    (`LocationEditorModal`, see "New-vendor address" below); none (an inert field "Selecciona un proveedor de Etendo…"
    and "Indica el proveedor"). A confirmed / discarded document shows the vendor as plain text.
    "Buscar existente" (ETP-6361, design `BfSupplier` while `changing`) HIDES the whole new-vendor block (the data
    read from the document, with its extra fields) and shows only the vendor selector (`VendorSelect` in
    `InvoiceInboxReviewPickers.jsx`, on the shared `CreatableSearchSelect`): a search box "Buscar proveedor…" that opens
    focused, "+ Crear proveedor" pinned on top with a line under it, the Etendo vendors below (name and, when the
    selector row carries them, "NIF · ciudad"), and a ghost "Cancelar" under the box. "+ Crear proveedor" and
    "Cancelar" both go back to the new-vendor form as it was (nothing is created; creation stays deferred to the
    confirm); picking a row links that vendor (`selectVendor`).
  - New-vendor address (ETP-6361, `InvoiceInboxReviewVendorAddress.jsx`, mirrors the Contacts location editor):
    - Flag `capabilities.structuredAddressForSepa` ON (read with `useCapabilitiesSafe`, the same flag the editor reads): the
      first line is labelled "Calle" (`streetNameLabel`, required, max `STREET_NAME_MAX_LENGTH` = 60, key `address`), and a NEW row under it has
      "Número" (optional, `buildingNumber`, max 16, placeholder "s/n") and "Nombre del edificio" (optional, `buildingName`,
      max 35); city is also marked required (street, city and country are the editor's required trio; the server fills "s/n" when the
      number is blank and a street is present). The caps are the ones the editor uses (`@etendo-ai/app-shell-core/lib/locationAddress.js`).
      **Required parts are checked in the SPA (BUG-1)**: once ANY address field of the new vendor is filled (street, number, building
      name, postal code, city, region or a printed/stored country) the street and the city must be filled too (the country has a default).
      The empty ones turn red with "Indica la calle" / "Indica la ciudad" (`vendorAddressMissingParts`), the editor adds the `vendorAddress`
      blocker to `validation.missing` from local state (`withLocalAddressBlocker`: banner "La dirección del proveedor está incompleta", the
      pending counter and `canConfirm` follow, so "Confirmar factura" is disabled with no round trip). The server's own verdict is honoured
      as well: `validation.missingDetail.vendorAddress = {structured, require: 'all'|'any', fields: [address|postalCode|city|countryName]}`
      paints each listed empty field (a listed `countryName` is a printed country that matches no country; `any` singles none out); older
      answers without the detail fall back to the bare `vendorAddress` code (or `vendorAddress.street|city|country`). Whitespace counts as empty.
      With the flag OFF nothing is painted or blocked locally (postal code and city alone are an allowed address). Limits as the server's:
      address 60, city 60, postal code 10 (`invalid_value` otherwise). A confirm refusal is localized by code, never with internal field
      names: `vendor_address_incomplete` (`error.fields`, `error.require`) shows "La dirección del proveedor nuevo está incompleta: Calle, Ciudad."
      (or "(al menos uno de: …)." for `require: 'any'`; a linked vendor with no address, `vendor_address_missing`, keeps its own text
      "El proveedor no tiene una dirección utilizable."), the stored/live `confirm_failed` detail `vendor_address_incomplete` (`detailParams.fields`)
      the same, and a raw "Missing required field(s): streetName, cityName" reason is rewritten to labels (`localizeBackendReason`).
    - What the backend sends today: `missingDetail.vendorAddress` and `vendor_address_incomplete` only with `require: 'all'` and `fields`
      among `address`, `city`, `countryName`. The SPA stays tolerant of more, but these paths are DEFENSIVE and unreachable today:
      `postalCode` in the detail (the postal code is never required, so the key `invoiceInboxReviewAddressPostalRequired` is not shown),
      `require: 'any'` and its tail "(al menos uno de: …)" (key `invoiceInboxConfirmFieldsAnyOf`). They are kept so a later backend
      shape needs no SPA release; do not rely on them in QA.
    - Address texts too long (ETP-6843, QA CP-30b): an OCR-seeded value can exceed its column (street / first line 60, "Segunda línea" 60,
      number 16, building name 35; the last two only with the structured flag; the inputs cap what is typed, so only a seeded value overflows).
      `vendorAddressTooLongParts` (trimmed length) paints the field red with "Máximo 60 caracteres (68)" (`invoiceInboxReviewAddressTooLong`), and
      `withLocalAddressBlocker` adds the local blocker code `addressTooLong` to `validation.missing` (same mechanism as `vendorAddress`: the counter,
      the banner "Un texto de la dirección es demasiado largo" and `canConfirm` follow, so Confirm stays disabled until it is shortened). It applies to
      a NEW vendor and to the draft address of a LINKED vendor that has none (`addressCreatable`). The server's own refusal `vendor_address_too_long`
      (422, `error.fields` keys or `{field, max}` objects) is localized like `vendor_address_incomplete` (the refusal banner and the batch reason; "La dirección del proveedor tiene textos
      demasiado largos: Calle, Número…"), and a raw "Field(s) exceed maximum length: …"
      reason (`localizeBackendReason`, key `invoiceInboxAddressTooLongDetail`) is rewritten to that same text, never shown in English.
    - Blocker banner of the `vendorAddress` code: a NEW vendor shows "La dirección del proveedor nuevo está incompleta" /
      "Completa la dirección para poder crear la factura." (`invoiceInboxBlockerVendorAddressIncompleteTitle` / `…Body`); a LINKED vendor
      without address shows the form or the banners of "Vendor already in Etendo without a usable address" above (the original
      `invoiceInboxBlockerVendorAddressBody` "Completa la dirección del proveedor…" stays only for a vendor that is neither new nor linked).
    - "Clave NIF País Residencia" (ETP-6843, `InvoiceInboxReviewTaxIdKey.jsx`, `invoiceInboxTaxIdKey.js`): always shown for a NEW vendor (never for a
      linked one), as a row ABOVE the NIF/CIF | address row, in both the structured and the flat layout (the identification type is chosen before the number; QA UI-01; `invoice-inbox-review-vendor-new-taxidkey`). The linked vendor's address form (`LinkedVendorAddress`) has no such row. An editable select over the AD list
      `OBTIK_TaxIDKey`: 1 NIF, 2 NOI (IVA intracomunitario), 3 Pasaporte, 4 Documento oficial de identificación expedido por el país, 5 Certificado de
      residencia fiscal, 6 Otro documento probatorio, 7 No censado (locale keys `invoiceInboxReviewTaxIdKey1..7`, label `invoiceInboxReviewFieldTaxIdKey`).
      Prefilled from `vendor.extracted.taxIdKey` (`vendorView().taxIdKey`, "1" when the server sent none or an unknown code); a pick is autosaved as
      `newVendor {fields: {taxIdKey}}` under the queue key `vendor:field:taxIdKey`. Read only without write access (the label as plain text).
      The SPA never suggests a key itself: a country pick (or a tax id edit) sends ONLY that write; the server re-seeds the key while the stored one
      still equals the seed of the old values (a key the person set is kept), and its answer (`replace(outcome.review)`) carries the new
      `extracted.taxIdKey`, which the select shows (contract §7.3.1). At most ONE non-blocking hint shows under the row (`taxIdKeyHintKey`):
      `invoiceInboxReviewTaxIdKeyHint` while the key is "1" and the tax id has the shape of no Spanish NIF / CIF / NIE (`getTaxIdError` of
      `lib/taxIdValidation.js` answers the format error; a wrong check digit does not warn; a leading `ES` is ignored), or
      `invoiceInboxReviewTaxIdKeySpanishHint` ("La clave no es NIF, pero el identificador fiscal parece español. Revisa la clave.") while the key is
      2, 4, 5 or 6, the vendor reads as Spanish (country blank, resolving to Spain, or a printed text nobody recognises; never a country stored by id) and
      the tax id is a VALID Spanish NIF / CIF / NIE (`invoice-inbox-review-vendor-new-taxidkey-hint`).
    - Country and region are saved as ONE `newVendor` patch under ONE queue key (`vendor:field:location`, `fields: {countryName, region}`):
      the server checks a region against the country of the same patch, and the write queue keeps one slot per key, so separate keys
      could replay a region before its country (`region_country_mismatch`). `countryName` is omitted only when nothing is stored (Spain by
      default); a printed name the browser resolves to an ISO code is sent as that code.
    - OCR seed with the flag ON (ETP-6361, server side, `AddressLineSplitter` / `InboxMatcher.extractedVendor`): the OCR reads ONE address
      line, so the server splits it when the document is built and the form arrives already filled: "C/ Ercilla 18" shows "C/ Ercilla" in
      "Calle" and "18" in "Número"; "Calle Mayor 10, 2ºB" shows "Calle Mayor", "10" and "2ºB" in "Nombre del edificio" (only a floor/door
      fragment starting with an ordinal or a word such as piso, planta, puerta, bajo, izq goes there); "Carrer de Balmes 12-14" keeps the range
      in "Número"; a postal code / city that repeat at the end of the line ("Calle Alcalá 120, 28009 Madrid") are dropped from "Calle" because
      they have their own fields; "25 de Mayo" keeps its number in the street. A line the split cannot read stays whole in "Calle" and
      "Número" stays empty (placeholder "s/n", saved as "s/n"). The person sees and can edit all three; the SPA does no splitting of its own
      and the confirm never re-splits a stored number. With the flag OFF nothing is split: the whole line is "Primera línea" and "Número" is
      not seeded. "Reprocesar" applies the split to a document read before the flag was on (a stored new vendor that still has the matcher's own single-line
      address, or the split one after the flag went off, is replaced by the new reading; a typed address, number or building name is kept as the
      person's edit). Without reprocessing, a document read while the flag was OFF and confirmed with it ON gets the same split at confirm (blank
      "Número" only).
    - Flag OFF (flat layout, `FlatStreet`): row 1 NIF/CIF | "Primera línea" (`invoiceInboxReviewFieldAddress`, key `address`, optional, max 60,
      the `C_Location` address line 1); row 2 (`...-new-address2-row`) "Segunda línea" (`invoiceInboxReviewFieldAddress2`, key `address2`, optional,
      max `ADDRESS_LINE_MAX_LENGTH` = 60, `C_Location.ADDRESS2`, flexible) | Código postal (96px); Número and Nombre del edificio are not shown and
      never sent. "Segunda línea" is never shown with the flag ON (there Address2 is composed from Número / Nombre del edificio); a stored
      `address2` is then ignored by the server when the contact address is created. It is not an "address input" of the required-parts check
      (that check only runs with the flag ON, where the field is hidden).
    - Locality row: after the street rows, one row in tab order, as two groups (`...-new-locality-city-group`, `...-new-locality-region-group`) that wrap
      (flex-wrap, no container query: Tailwind 3 has none here). Flag ON: Código postal (96px) | Ciudad (flexible) | País (118px) | Región (flexible, min 170px;
      its options depend on the country); the groups are 258px / 300px min, share a row from a 570px form and wrap into "Código postal + Ciudad" over
      "País + Región" below that. Flag OFF: the postal code moved up beside "Segunda línea", so the row is Ciudad (flexible, group 140px min) | País (118px) |
      Región, sharing a row from 452px and wrapping into "Ciudad" over "País + Región". Ciudad is required only with the flag ON.
      The region value truncates with a `title` tooltip and its list opens at least 240px wide (`EntityPicker` / `InlineSearchCombo` opt-in prop
      `dropdownMinWidth`).
    - Región (both layouts): an optional picker over the regions of the chosen country, DISABLED ("Selecciona un país primero") until a
      country is known. It reads `contacts/locationAddress/selectors/C_Region_ID?C_Country_ID=<id>` (the first selector the editor
      tries); the shared `LocationEditorModal` keeps its own bespoke region loader, so the inbox uses the standard `EntityPicker`
      (a new `region` kind) over the same endpoint instead of extracting it. The country id comes from the country picker
      or, for a country known only by name (read from the document, or the default), from a one-off lookup of that name in the
      country selector (`useCountryByName` in `useCountryIdByName.js`, EXACT match only; never a prefix, so a printed "ES" is not
      "Eslovaquia"; no match leaves the region disabled until the user picks a country). ETP-6843 (QA UK case): while the SERVER lists the country as missing
      (`missingDetail.vendorAddress.fields` has `countryName`: the stored text, e.g. a printed `UK`, is not one it resolves) and the person has not
      picked one, the editable field shows NOT chosen (placeholder, no tick, region disabled) instead of the name the browser reads in the text. The selector answers `{id, label}` with the label
      TRANSLATED to the session language and NO ISO code, so the printed country (an ISO code or a name in any language: "Spain", "Espana",
      "ES", "France") is resolved through its ISO code with the browser's `Intl.DisplayNames` over the languages en/es/fr/de/it/pt/ca/nl
      (`invoiceInboxCountry.js`, only officially assigned ISO 3166-1 codes, a name two countries share is dropped) and the selector is asked
      for the country's name in the UI language, then in English, then as printed; the option whose label is any known name of that ISO
      code wins (BUG-2). No backend change is needed.
      ETP-6843 (QA CP-19): a printed country that is not exactly a code or a known name is also read tolerantly (`countryIso` falls back to
      `tolerantCountryIso`, mirror of the server's resolver): the name without a leading "República [Federal|Oriental|Bolivariana|Islámica]
      [de|del|de la…]" / "Rep." / "Republic of [the]" / "Reino de…" / "Kingdom of…", over the whole text and then over its last segment after a
      comma or "·" ("República Argentina", "Buenos Aires, Argentina" → AR), case and accents ignored, accepted ONLY when it is exactly one known
      country (never fuzzy; "Republic of China" is deliberately not read as China, it is Taiwan). The exact match is always tried first, so real
      names ("República Dominicana", "República Democrática del Congo") are unchanged. The select then shows the country's name and the region unlocks.
    - Stored-value rule of `countryName` (`countryValueToStore(label, id)`): (1) the ISO code when the browser can name the picked country
      (`"ES"`); (2) else `id:<c_country_id>` of the picked option, for ANY non-empty option id (core ids are legacy numeric: `id:100` US,
      `id:105` NL, `id:106` ES; only a few are 32-hex), for the ~25 Etendo labels with no `Intl.DisplayNames` match such as "Estados Unidos
      de América" or "Holanda"; (3) else the trimmed label (an option without id, or a value an older version stored). The `id:` MARKER is
      explicit on purpose: a bare number or hex can be printed text, and the backend resolves ONLY the marker form for ids (OCR text is not
      expected to produce it). The SPA never shows the raw marker: it reads the country selector's whole list (`limit=1000`, empty `q`; the
      selector has no lookup by id) once per `apiBaseUrl|locale` (module-level promise cache `useCountryIdByName.js`; a failed or empty
      answer is not kept), picks the option with that id and shows its label in the language of the session, so the region stays enabled
      and the saved region is kept when the document is reopened in another language; a stored marker is resolved even read only. The
      marker travels in the same one-op `{countryName, region}` patch. Needs the backend to resolve the `id:` form
      (`InvoiceInboxConfirmSeeds.countryId`, `PurchaseInvoiceOcrVendorSimilarity.countryIdByPrinted`, `InvoiceInboxApplyVendorAddress`). The
      pure parts (stored value, `serverCountryText`, `locationPatch`, `countryPickPatch`) live in `invoiceInboxCountry.js`.
    - The country the SPA SAVES is the ISO code (`countryName: "ES"`), not the translated label (BUG-3): the server resolves a code
      exactly (`InvoiceInboxConfirmSeeds.countryId`), so the saved country and its region survive a locale change (es_ES → en_US / es_AR).
      A country the browser cannot name keeps its label. Documents already holding a label ("España") still resolve in any locale; the field
      shows the selector's label in the language of the screen (read only: the browser's name). Picking the country the vendor already
      has (already stored as its ISO code, or nothing stored = Spain by default) writes nothing and keeps its region. A country stored as a
      printed name the server may not resolve (e.g. "Deutschland" when the tenant only carries English / Spanish names, which the browser
      still resolves to DE) is normalized to its ISO code at the two moments the user acts on it: picking a region of that country first
      writes `countryName: "DE"` together with the region in one patch (otherwise the server answers `region_country_mismatch`), and picking the same
      country again writes the ISO code and the region (the server drops it when the country text changes) in one patch. Merely showing the
      country writes nothing. `UK` and `EL` are read as GB and GR. ISO-style labels of the DB ("Korea, Republic of", "Viet Nam") are not
      names the browser knows: a stored LABEL of that kind resolves only through the selector's own label (documents saved before NEW-1); a
      country of that kind picked now is stored as `id:<c_country_id>` (see the stored-value rule above).
    - An empty region list shows "Este país no tiene regiones" (`emptyLabel` of `InlineSearchCombo`/`EntityPicker`), and while a picker of
      the panel is open Escape closes only its list, never the drawer (`escapeClosesList`, opt-in, default unchanged for other windows).
      The server refuses a region it does not know or one of another country with 422 `unknown_region` / `region_country_mismatch`,
      shown through `invoiceInboxSaveErrorUnknownRegion` / `invoiceInboxSaveErrorRegionCountryMismatch`. The region has the clear X
      (`EntityPicker` `onClear`); changing the country clears the region.
    - Patch keys of the new vendor (`newVendor {fields}`, one key per edit, autosaved): the existing `name`, `taxId`, `address`,
      `postalCode`, `city`, `countryName`, `email`, `phone` plus `address2` (the flat layout's second line, flag off only in the UI; max 60, `invalid_value`
      beyond), `buildingNumber` and `buildingName` (flag on only) and `region`
      (the `c_region` id; `""` clears it). The region name (`regionName`, optional in the answer) is only a display copy.
  - Cabecera: a 2-column grid: Nº factura | Fecha de factura * (calendar icon inside the input,
    `formatCalendarDate`; red border, the amber "Revisar" tag and "Indica la fecha de factura"
    when `validation.missing` has `invoiceDate`), then Moneda, then Condición de pago and Vencimiento (ETP-6360, see "Payment terms and due dates" below; the
    original ETP-6050 decision 1 of showing no Vencimiento is superseded).
    Moneda is the shared `CurrencyRatePicker` (ETP-6051: no longer read only). While the document is
    editable it is fed `value` = the currency id, `displayValue` = its ISO code, `formData
    {id, eTGOCurrencyRate: review.currency.rate, invoiceDate}` with `rateDateField="invoiceDate"` and
    `apiBaseUrl`, so it shows "USD — 1,47" and lists only the currencies the system can convert on the
    invoice date (the organization currency plus those with a conversion range), through the spec's
    `currencyOptions` action. It is rendered with `allowRateEdit={false}`: there is NO pencil and no custom
    rate, the system's rate is always used. Picking another currency sends `setCurrency {currencyId}`
    (marks the document `ADJUSTED`); picking the one already shown writes nothing. Read only (no
    `apiBaseUrl`, no options) when the document is not editable or the panel is locked. It still reads the
    organization's rate precision through its own `useCurrencyPrecision` (`GET /sws/neo/session`).
    A small neutral tag at the field's corner says where the currency came from: "del documento"
    (`printed`), "por defecto" (`default`) or "elegido por ti" (`manual`).
    The notice `currency_symbol_ambiguous` (the document printed only a bare symbol such as "$" that no
    single usable currency carries) shows a warning "Moneda por revisar": "El documento solo indica «$»: se
    usó la moneda por defecto ({iso}). Revísala." One per distinct symbol, not dismissible, hidden once the
    document is settled and gone once the user picks a currency. When the printed ISO code is not a
    currency of the tenant (`currencyUnavailable`) the `exchangeRate` blocker banner is titled "La moneda
    {code} no está en Etendo" (instead of "Falta el tipo de cambio") with a short body. While that blocker or
    `currencyUnavailable` is present (and the document is editable) the Moneda field is marked invalid: red
    border, `aria-invalid` on `invoice-inbox-review-currency-wrap` and a message under it
    (`invoice-inbox-review-currency-error`): "Sin tipo de cambio para esta moneda en la fecha de la factura",
    or "La moneda {code} no está en Etendo" for `currencyUnavailable`. It goes away with the blocker, once a
    currency with a conversion is picked. A small outline button "Usar {iso}"
    (`invoice-inbox-review-currency-use-shown`) under the picker accepts the shown (default) currency: it sends `setCurrency` with that same id, which
clears the blocker and does NOT mark the document adjusted. The shared picker calls `onChange` three
    times in a fixed order (id, ISO label, rate) and the inbox commits on the third: a change of that
    order breaks the field silently.
    Confirmed / discarded: the fields are disabled.
  - Líneas · {n} (`InvoiceInboxReviewLines.jsx`): columns Descripción | Cant. 62 | Precio 84 |
    Impuesto 78 | Importe 86 | 34, header 12/600; each line has a second full-width row: the product
    chip, a BUTTON (chevron at the right) that toggles an expandable panel. Chip: linked (package
    icon, name, search key (tabular digits; ETP-6361 dropped the monospace face from the window: Inter only), "· Coincidencia exacta"; no "saved equivalence",
    decision 2; collapsed by default). A product resolved from invoice history displays its name and key
    in the linked chip with the origin label next to it, like "· Coincidencia exacta" (ETP-6364): "· Según compras anteriores"
    (`matchedBy: history`, identical booked text; en "Based on previous purchases") or "· Similar a compras anteriores" (`matchedBy: history`
    plus `product.historyMatch: 'similar'`, a near booked text; en "Similar to previous purchases"). genericLabels keys
    `invoiceInboxReviewProductMatchHistory` / `invoiceInboxReviewProductMatchHistorySimilar` (en_US, es_ES, es_AR). Picking another product
    turns it `manual` ("Elegido por ti") and drops `historyMatch`, locally (`localSelectProduct`) and on the server. A product the OCR could not settle can arrive linked with `matchedBy: suggested`
    (ETP-6051): the name and key on one row and, under them, the AI tag "Elegido por Copilot · {n} %"
    (the similarity of the linked candidate, read from the candidate list; only the label when it has
    none). Opening it lists the candidates with the chosen one checked, each with its own similarity under
    the name ("63 %" in es, "63%" in en; nothing when the candidate has none; `candidateSimilarity`, the
    "Más probable" tag stays), so the user sees the number that made the choice; choosing another one turns the
    line into "Elegido por ti" and marks the document adjusted, choosing the same one changes nothing.
    ETP-6361: the 90 % auto-link is REMOVED, so new data no longer carries `matchedBy: similarity` ("Por similitud");
    a stored row that has it is still rendered ("· Por similitud"). A `suggested` product (best candidate with whole-string
    similarity >= 70 %, preselected by the server) starts COLLAPSED with the "Elegido por Copilot · {n} %" chip; opening it lists
    up to 3 candidates with the chosen one checked.
    ambiguous (AI chip "{n} productos posibles" ("1 producto posible" for one) + "Elige uno" in warning colour;
    since ETP-6361 the inbox matcher produces it again: candidates exist but the best is below 70 % (floor 50 %): the line starts
    EXPANDED, NOTHING preselected, each candidate with its %, "Ninguno · crear producto nuevo" and the search; confirming needs a choice
    (the server keeps the `line[i].product` code in `validation.missing`), a line with no candidate >= 50 % stays "Producto nuevo"), new ("Producto nuevo" pill + "{category} · {uom} · se creará al confirmar"),
    none (red alert + "Sin producto · vincúlalo o créalo"). Panel: "En el documento: «…»", the
    candidate list ("Más probable" on the first), "Ninguno · crear producto nuevo" and the inert
    catalogue search ("Vincular a un producto existente", "Cambiar por otro producto" when
    linked). A missing tax shows "—" in red. A NEW product's form (ETP-6361) has Nombre, Categoría and Unidad de
    medida (each picker becomes a search box "Buscar categoría…" / "Buscar unidad de medida…" when opened — opt-in
    `searchPlaceholder` of the shared `InlineSearchCombo`, no "+ Crear" entry) and, under them, a DISABLED "Impuesto"
    field: "Impuesto {rate} % · el de la línea", or "Asigna el impuesto en la línea" while the line has no tax (es_AR: "Asigná el impuesto en la línea"). ONE red line below the table joins the active errors
    (unresolved products, missing tax, "La factura no tiene importe") with " · "; with no lines the
    table shows only its header. "Añadir línea" (ghost, plus
    icon) and each line's trash (the `DataTable` row-delete pattern, decision 5: visible on hover
    and keyboard focus) are inert. Confirmed / discarded: the compact list (description, muted
    "{searchKey} · {qty} × {price} · Impuesto {rate}%", amount).
  - Totals card (`InvoiceInboxReviewTotals.jsx`): base and one "Impuesto {rate}% s/ {base}" row per
    rate (with a per-line tax: "Impuesto {rate}% por línea s/ {base}") at 14px, then the Total on a muted band with top border ("Total" 15/700, a red asterisk,
    the amount at 20px extra-bold), from the lines (`computeTotals`); always shown, with zeros when
    there are no lines. The Total is ALWAYS the lines total (`documentTotal`), also when the document printed
    another one (the banner below carries that gap); on a CONFIRMED row it is the grand total of the created
    invoice (`review.invoice.grandTotal`, read by the server at read time; the lines total when absent). Amounts use `formatCurrency` with the document currency,
    quantities `formatGroupedNumber`, dates `formatCalendarDate`.
  - Total mismatch banner (`InvoiceInboxReviewMismatchBanner`) at the BOTTOM, after the totals
    (decision 4: non-blocking, only when `totalSource` is `printed` and the printed total differs
    from the lines total by more than ONE cent, compared in integer cents; never on confirmed /
    discarded).
- **Footer** (`InvoiceInboxReviewFooter.jsx`): only the "{n} obligatorios pendientes" counter (right-aligned,
  destructive while pending) or, on a READY document, "Revisada por ti" as muted text. ETP-6361: "Marcar como revisada",
  "Confirmar factura", "Reprocesar" and the icon-only Descartar are NOT here any more, they live in the header (see
  "Header"; "Marcar como revisada" is live since S2, "Confirmar factura" since ETP-6051, "Reintentar" on a failed
  confirm; see "Confirm (ETP-6051)"). CONFIRMED and DISCARDED have no footer, and neither does a locked document or one
  with no pending field that is not READY: the footer renders NOTHING when it has nothing to show. Discarding from the
  panel closes it (only when that document was actually discarded: a failed discard keeps the
  panel open, with its error toast) and always reloads the list and counters.
- **Navigation** (`useInvoiceInboxReviewNav.js`): its `position` / `total` ("{n} de {total}", no longer drawn in the header) use the current filter's counter
  as the total only while more pages exist (never less than the loaded openable rows); at the end of
  the list the total is exactly the loaded OPENABLE rows (the counter also counts PROCESSING rows). On close, focus returns
  to the element that opened the panel (the pencil, or the clicked row's pencil), unless it left
  the DOM. Previous / next walk the rows of the CURRENT
  filter already loaded in `useInvoiceInboxList`, skipping PROCESSING. They stop at the ends (not
  circular): at the end of the loaded rows, with `hasMore`, "next" loads the next page and moves
  to its first openable row (it keeps loading while a page brings only PROCESSING rows, and stops
  at a load error or the end). On close the page re-reads the rows opened and the counters.
- **Editing (ETP-6050 S2)** (contract: `docs/plans/ETP-6050-invoice-inbox-review-panel.md` section 9.2; the
  SPA never computes `adjusted` or the verdict, it shows what the server answers):
  - Save model (`useInvoiceInboxReviewEditor.js`, wraps `useInvoiceInboxReview`): every edit is ONE
    operation (`setHeader`, `setLine`, `addLine`, `removeLine`, `selectVendor`, `newVendor`,
    `linkedVendorAddress` (ETP-6843), `selectProduct`, `newProduct`; builders in `buildOp`) sent by `applyOperations`
    (`POST .../header/{id}/action/apply`, body `{updated, operations}`, `timeout: 0`) through
    `useRecordWriteQueue` keyed by the document: one write in flight, field edits coalesce by key
    (`header:documentNo`, `line:<index>:<field>`, last value wins), structural / resolution operations
    carry unique keys. The token (`updated`) of each answer feeds the next write. What was typed and not yet
    answered is a pending overlay over the server copy (`applyPendingToReview`), so cells and totals are
    live. Inputs (`CommitInput`) save after 700 ms without typing, on blur and on Enter through ONE
    commit path; a value that cannot be sent (letters, out of range) is marked invalid, never sent and
    reverts on blur; a blur without change writes nothing. The header slot shows "Guardando…" /
    "Guardado" (`aria-live`, `data-state`) or the reason with "Reintentar". A 409 (`stale_document`,
    `processing`, `not_editable`, `not_reviewable`) reloads the document, DROPS the unsaved local edits and
    shows a dismissible notice; any other refusal or a network error rolls back to the last answer and shows
    the reason (translated by `error.code`). Closing, previous / next and Discard wait for the pending saves
    (`flush`) and stay put if one failed. A `beforeunload` guard is armed while saving.
  - Header: Nº factura (text, over 20 characters the server reports `REFERENCE_TOO_LONG`, shown under the
    field) and the date (shared `DateField`; the printed raw date is shown as a hint when it could not be parsed).
  - Lines: Descripción | Cant. | Precio | **Dto. %** | Impuesto | Importe | trash, grid
    `minmax(0,1fr) 54 74 52 72 80 30` (description 134px at the 560px pane; ETP-6361 widened IVA from 56 to 72 for its selector). Below 460px of inner width
    (ResizeObserver) each line stacks: description + trash, then the five numbers in a row with small
    visible labels (the header row is hidden). The VAT cell (ETP-6361) is the ONE compact tax selector of the line: it shows the effective rate (`taxRate`, else the resolved tax's `rate`), its menu lists the full tax names with a check on the chosen one (see "Tax by id"); a read-only panel shows the rate as plain text. The tax is
    CHOSEN BY ID, never typed. Numeric cells show the formatted value and, while focused,
    the plain number (`formatPlainDecimal`, parsed with `parseLocaleNumber`; bounds and decimals mirror the
    backend: quantity 4 decimals, unit price 6, discount 0-100 with 4, VAT 0-100 with 2; the discount is shown with up to 4 decimals, trailing zeros trimmed and never padded: `10%`, `12,3457%`, in the cell idle and focused and in the read-only list). The amount is
    `lineAmount`: `round2(quantity x round6(price x (1 - discount/100)))`, exact BigInt arithmetic. The rule exists in three copies
    (this SPA model, the Java `InvoiceInboxTotals` and the Etendo engine); each repo owns its own cases (the SPA's are
    `tools/app-shell/__tests__/fixtures/invoice-inbox-totals.json`, the Java ones are `invoice-inbox-totals-cases.json` in
    com.etendoerp.go) and the two case files are independent copies that nothing keeps in sync automatically, so a
    change to the rounding rule must update both. What still guards agreement: each repo's own cases, the DB-backed
    engine-vs-model integration tests (`InvoiceInboxConfirmIntegrationTest`) and the check at confirm time
    (`InvoiceInboxConfirmVerify`: refuses beyond one minimal unit per distinct tax). The effective VAT
    rate of a line is its `taxRate`, else the resolved tax's `rate`, rounded HALF_UP to 2 decimals before the
    lines are grouped by rate (10.555 and 10.56 are one row); a line with no rate adds to the base only. The
    OCR schema keys `discount_percent` / `discount_amount` are shared: the single-invoice "Extraer y completar"
    flow and the MCP OCR tools ignore the discount, so discounted lines may show at the gross printed price there. "Añadir línea" appends
    a line (the server gives it the previous line's tax rate, else the supplier's default; the new description
    gets focus); the trash removes a line at once (no confirmation, no undo). Line `index` is a stable id.
  - Tax by id: each line has ONE tax selector, in its IVA cell (ETP-6361 removed the second selector that used to sit
    in the product-chip row; the chip now takes the full row), the SAME selector the purchase-invoice lines
    use (`purchase-invoice/lines/selectors/C_Tax_ID` through the shared `InlineSearchCombo`, opening on the committed
    tax; context: `isSOTrx=N`, `DateInvoiced` from the document date, `C_BPartner_Location_ID` from the supplier's
    address when known). Picking one sends `setLine {index, taxId}`; the server validates it (active, valid at the
    document date, purchase side, tenant) and answers `lines[i].tax = {state, matchedBy: 'manual', id, name, rate}`
    with the line's rate set to the tax's; 422 `unknown_tax` shows a translated message. The cell shows the RATE; the
    menu rows show the full name (`purchase-invoice` selector label). The tooltip of the cell is the tax name. The optimistic view uses the option's `rate` only if the selector exposes it; otherwise the
    VAT cell shows "…" until the answer (the rate is never guessed). Re-picking the same tax writes nothing. A new line
    inherits the previous line's tax by id (`addLine` then `setLine {taxId}`) when that tax has an id, else the server
    default. A typed rate is never sent; the printed OCR rate is not echoed back.
  - Manual lines and the price list (ETP-6051): a line added with "Añadir línea" carries `manual: true` (set by the
    server's `addLine`, also by the optimistic copy; OCR and legacy lines have none). On such a line the product search is NOT the
    plain selector combo but the shared `ProductSearchDrawer` over the purchase-invoice lines product selector,
    with that window's context (`buildLineSelectorContext`: price list = `review.pricing.priceListId`, document
    date, purchase side; plus `currency` = the document ISO code and `priceCurrency` = the organization's, with
    `eTGOCurrencyRate` = `review.currency.rate`): it lists only the products of the price list, shows each one's
    list price in the organization currency and, underneath, the converted price (shown at 2 decimals; the server rounds to the currency's price precision, so they can differ for 0/3-decimal currencies) in the document currency (only
    when the currencies differ and a rate exists; no rate or no list: no extra row, never an error). Picking sends `selectProduct`; the
    SERVER then puts the price list price (converted, see neo-headless "Manual line pricing") on the line ALWAYS,
    overwriting the current price (a typed one, or the previous product's), exactly as the purchase invoice
    does; with no usable list price the current price is kept, and the OCR lines keep the plain
    picker and their price. The list price is always read as an organization-currency price, whatever the list's own currency (GO semantics, as in the purchase invoice: a price list only dictates a price in the organization currency; its own currency is a Classic leftover and infers nothing). The price list is the vendor's purchase list, else the default purchase list (also
    for a new vendor); no price is applied when the list includes tax, has no rate to
    convert (document not in the organization currency), or does not carry the product (the line keeps its current price). The price is the one of the latest active list
    version valid today (the picker's rule, not the invoice date's). The pick marks the document adjusted like any product choice; the price adds no extra mark. Manual lines created before this change have no marker: they keep the plain picker and are not
    priced. The tax is not changed by picking a product (pending functional validation).
  - Quantity and price may be any sign (negative = credit / return line) or zero; a line lacking either is reported by
    the server as `line[i].quantity` / `line[i].unitPrice`: the cell is red, the red line under the table says "Indica la
    cantidad / el precio de todas las líneas" and the footer counter counts it. An empty price shows empty, not 0.
    Totals, the mismatch banner and the signs go through `formatCurrency` / `formatGroupedNumber`.
  - Currency and totals (ETP-6050 S2, ETP-6051): `review.currency = {id, isoCode, symbol, scale, rate, source}`
    (the printed currency when the OCR read one the tenant has, else the organization's (the vendor and its price list infer nothing; a vendor change never moves it); changeable by the user with `setCurrency`, shown with the shared
    `CurrencyRatePicker` in the header section). Line prices keep the printed price in the document currency:
    changing the currency changes only the header, nothing is re-priced. `scale` (the currency's StdPrecision: 0 for JPY-like, 2 usually; 2 when absent) drives EVERY amount of
    the panel: `formatMoney` (`invoiceInboxMoney.js`) calls the canonical `formatCurrency` with that scale as min / max
    fraction digits (the global `formatCurrency` is untouched), in the lines' amounts, the totals card, the mismatch
    banner and the compact read-only list; unit prices show up to 6 decimals (at least the scale). The mismatch
    tolerance is ONE minimal unit of the currency. The totals rule is shared with the backend and the fixture
    (`invoiceInboxReviewModel.js`, `computeTotals(lines, scale)`): `unit6 = round6(price x (1 - d/100))`,
    `net = round_scale(quantity x unit6)`; a tax whose `tax.docTaxAmount` is `D` (default) is rounded ONCE per rate on the
    sum of the nets, one that is `L` is rounded per line and summed; a rate may have both a D row and an L row (ascending
    by rate, D before L; the L row reads "IVA {rate}% por línea s/ {base}"); the effective rate is `taxRate` when it is a finite number, else
    `tax.rate` (an empty or text `taxRate` falls back, as the backend does), rounded HALF_UP to 2 decimals before grouping; BigInt only. Input scales: quantity 4, unit price 6,
    discount 4, rate 2. The LIST's total cell uses the row's own currency (ETP-6051).
  - Supplier: "Cambiar" (linked) / the search (ambiguous) use the
    purchase-invoice vendor selector (`isSOTrx=N`, `isVendor=Y`) through `EntityPicker` (the shared
    `InlineSearchCombo`); a document with NO vendor (QA D2) uses `VendorSelect` like "Buscar existente" (NIF · city sublines,
    "+ Crear proveedor" on top, check on the selected row, anchored to its field, `autoFocus={false}` so it does not open on its own;
    `invoice-inbox-review-vendor-search`); "Buscar existente" (new, ETP-6361) uses `VendorSelect` (`CreatableSearchSelect`, same selector); candidates are live radios plus "Ninguno - crear nuevo proveedor o elegir existente" (`newVendor`
    without fields); a NEW supplier's fields (name, NIF, address (street, number and building name with the structured
    flag; first and optional second line without it), postal code, city, country picker, region picker, e-mail, phone) are editable and saved as `newVendor {fields}` into `vendor.extracted`.
  - Product per line: candidates, search (purchase-invoice line product selector), "Crear producto nuevo" and,
    for a new product, name plus category and unit pickers (only ids are sent; the names come back resolved from the ids in the request language and only when the id resolves, so a committed id without a name shows "Desconocido" and stays selected) (`product` spec selectors, opening on the committed
    value) saved as `newProduct`; a new product needs category and unit to be complete.
  - Footer / header: the counter (footer) comes from the server's `validation`; "Marcar como revisada" (header, ETP-6361) is enabled only on a
    valid PENDING_REVIEW document (a save in flight does not disable it: the click waits for the save; `mark-reviewed`, flushes first); the answers are: valid PENDING_REVIEW -> READY (`REVIEWED = Y`);
    invalid PENDING_REVIEW (legacy rows or a lagging status) -> 422 `not_valid` with the recomputed `missing`,
    the new `updated` token and `documentStatus` ERROR (the panel adopts all three without a reload, so the
    counter, the field errors and the "Revisar" tag show what is missing); ERROR -> 409 `not_reviewable`;
    READY with the current token -> 200 unchanged (old token -> 409 `stale_document`); CONFIRMED / DISCARDED /
    FOREIGN_RECEIVER -> 409 `not_editable`; a READY document
    shows "Revisada por ti" and an edit sends it back to PENDING_REVIEW. CONFIRMED / DISCARDED / FOREIGN_RECEIVER (`editable: false`) stay read only.
- **Read errors** (`useInvoiceInboxReview.js`): 409 `processing`, `not_found`, `feature_disabled`,
  `org_not_allowed` and a network error show a message and "Reintentar" in the form pane; the
  viewer is independent.
- Not built (out of scope): the sparkles icon next to field labels, the "Editado" chip, the
  history tab, source-region highlighting on the document.
- The pure rules (totals, mismatch, neighbours, banners, vendor view, zoom) live in
  `invoiceInboxReviewModel.js`.

### OCR product memory (ETP-6364)

When confirmation creates a purchase invoice, OCR lines retain their original extracted text
in the internal column configured on the purchase-invoice line entity. The invoice displays
the reviewed description and stores the final product in its existing product field.
Manually added lines have no source text to remember.

When a new OCR line has the same normalized source text for the same supplier, the matcher
can reuse the product from completed or closed purchase invoices in the current tenant.
History assigns the product only if the eligible lines agree on one active product.
Catalog matching handles absent or conflicting history. A history match is displayed as a
linked product in the review drawer, and the reviewer can still choose another product.

When the identical text was never booked, the vendor's booked texts are compared by proximity:
a number followed by a time unit (days, months, weeks, years) is masked, and a text at least 90 %
similar with the same codes and numbers counts ("(13 días)" booked, "(30 días)" printed). One product
links with `historyMatch: 'similar'` ("Similar a compras anteriores"); several are listed to choose from.
The catalog suggestion from 70 % is preselected ("Elegido por Copilot") unless its numbers or codes differ
from the line's (number guard), in which case the line asks the reviewer to choose. The full decision
order is in `docs/plans/ETP-6364-ocr-memory.md`.

To verify, confirm an OCR invoice after changing both a line description and its product.
Upload a second invoice from the same supplier with a different document number and the
original text. Check that its product is linked and the first invoice displays the edited
description. Repeat with a different supplier and with conflicting historical products to
check that neither case receives an automatic link from history.

### Global discount (ETP-6361)

The OCR reads `global_discount_percent` / `global_discount_amount` (an amount-only discount becomes a percent over the
lines' net, server side). The totals card starts with an editable "Descuento global" row (always active, no toggle): a
percent input 0 to 100 inclusive (empty or 0 removes it; a changed value marks the document `ADJUSTED`, sticky) and the amount it takes off ("−x", or "—"). It autosaves as
`setHeader {discount}` (`document.header.discount`, 4 decimals); a value outside 0..100 is sent anyway and the server
answers 422 `invalid_discount` (`error.field/min/max`), whose message "El descuento debe estar entre 0 y 100 %" is shown
under the field (and in the save status, without the retry button); nothing is persisted and the field goes back to the
saved value. The message belongs to the refused attempt (QA D1): it stays under the field after a blur or Enter (when the
input is already back at the saved value) until the user focuses or edits the field again, or a new save starts; either
clears it together with the header copy. The refused text is not sent again by a blur or Enter (`CommitInput.skipText`, no
second 422). The row is keyed by document id, so another document or a reopened panel never inherits it. An OCR value out of range (`validation.missing` contains `discount`) shows "Descuento fuera de rango
(0-100 %)" under the field. The row is read only (or left out without a discount) on a settled document. The
discounted totals use the shared formula of `computeTotals(lines, scale, globalDiscount)`: per (rate, mode) group
`D = round(sumNet x pct / 100)`, `base' = sumNet - D`; a document-based tax is `round(base' x rate / 100)`, a
line-based one the lines' taxes minus `round(D x rate / 100)` (HALF_UP per group); a line without a rate is not discounted; Base
imponible, the IVA rows, the Total and the mismatch banner all use it. The SPA never computes `adjusted` (server only).
Pinned by the `globalDiscount` cases of `tools/app-shell/__tests__/fixtures/invoice-inbox-totals.json` (the Java twin
`invoice-inbox-totals-cases.json` carries the same cases, kept by hand). Confirm replicates the purchase invoice: the server
sets `etgoTotalDiscount` and runs `TotalDiscountService.recalculate` before completing.

### Payment terms and due dates (ETP-6360)

The review header shows Payment terms and Due date. A printed due date supplies the initial date, and
the earliest deadline is proposed when the source has multiple installments. In that case the header
keeps a warning about the original schedule. The schedule counts as mixed whenever the document prints
two distinct installments, whatever form each one takes (two dates, two «a N días» entries, or one date
plus one relative entry); a single entry carrying both a date and days is still one installment. A
relative entry is dated from the invoice date, and the extraction schema accepts at most 32 deadlines. The due date shown is always the one native Etendo will
generate for the chosen term (including next business day and the supplier's fixed pay days): if it
differs from the printed date, the form shows «El documento indica dd/mm/aaaa» alongside it.

When the shown date differs from the date the user typed (or, if nothing was typed, the printed one)
only because the term moves a non-business day to the next business day, the field explains why instead
(`invoice-inbox-review-due-date-shifted`): «El dd/mm/aaaa no es día hábil; la condición «N Días» lo pasa
al siguiente día hábil.» (only the date and the term name, no weekday). The review header carries
`requestedDueDate` (the date the user typed; cleared by choosing a term, by a number of days or by an
invoice date change) and `dueDateShifted` (the server's verdict, using Etendo's own weekday rule).
Any other cause keeps the printed hint. The notice is informational and does not change the data.

Three more hints sit under the due date when the document printed something the fields cannot show:
- **Unreachable printed date (D22, `invoice-inbox-review-printed-due-date-unreachable`):** when the
  supplier has fixed pay days and the printed date is not one of them, no new «N Días» condition is
  proposed. The supplier chain applies (the supplier's condition, then the client default, then the
  header default) and the hint reads «El documento indica 20/11/2026, pero el proveedor tiene días de
  pago fijos: el vencimiento queda el 15/12/2026.». The header carries `printedDueUnreachable`; an
  explicit due date or condition edit and a supplier change clear it. A date typed by the user is still
  refused at edit time (`due_date_unreachable`).
- **Printed date before the invoice date (D25):** the fields stay empty, confirmation stays blocked and the
  printed-date hint reads «El documento indica dd/mm/aaaa, anterior a la fecha de factura.».
- **Printed terms that resolve to nothing (D23, `invoice-inbox-review-printed-payment-terms`):** when the
  header has `printedPaymentTerms` text but no printed date, condition or proposal, the hint reads «El
  documento indica: {texto}». The OCR maps «al contado», «contado», «pago inmediato» and «pago al
  contado» to `days: 0`, which resolves to the «Inmediato» condition, due on the invoice date.

A payment term is identified by its days. Editing the due date reuses the existing simple term of the
client with those days (no fixed day, no month offset, no installments, active or not) and otherwise
proposes a new one named like the regular ones («N Días»), shown as «Nueva condición: se creará al
confirmar». Terms with installments are not offered in the selector and are refused if submitted; when
the supplier's own term has installments the default term is used and a notice says why.

The condition of an existing supplier is, in order: the supplier's purchase condition; the client's
default condition (same client and organization scope as Purchase Invoice); and, when there is none, the
one the Purchase Invoice header itself shows by default (its `/defaults` resolution, reused through
`NeoSingleFieldDefault`: today the first option of the condition combo, e.g. «1 Día»). Changing supplier
re-applies that chain only when the document printed no payment data (no due date, no terms, no mixed
schedule); with printed data the term and the due date are kept. A new supplier never takes a default:
with no captured payment information it starts, and stays, without a condition until one is chosen. If the
header's first option is a condition the inbox cannot offer (installments, inactive, or outside the
organization tree), the field is left empty and confirmation asks for one; no other term is substituted.

When the condition of those days exists but is inactive (D24), confirmation reactivates it instead of
creating a duplicate, and the notice says so: `proposedPaymentTerms.reactivate = true` and «Se reactivará la
condición «N Días» al confirmar» replaces «Nueva condición: se creará al confirmar». The confirmation
dialog (batch and individual) counts reactivations on their own line («Se reactivará 1 condición de pago»
/ «Se reactivarán N condiciones de pago», once per client and number of days) and keeps «Se creará(n) N
condición(es) de pago» for real creations only.

A proposal stored in the document («Nueva condición: se creará al confirmar») is read again every time
the review is read: if another document's confirmation created the condition meanwhile, the header
switches to that real condition and recomputes the native due date, the notice disappears and the batch
confirmation summary no longer counts it as a condition to create. This is not an edit: it does not mark
the document Ajustado and does not touch `originalPayment`. Confirmation accepts the same outcome: a
stored proposal whose condition now exists is confirmed with that condition's own native date (the one the
review showed), while a stored real condition whose date moved since is still refused. If the condition of
those days now exists in the client but in an organization the document cannot use, the review stops saying
«se creará» and shows the same «ya existe en la organización …» error on the due date as an edit would
(`header.paymentError`, read only); confirmation then needs a condition to be chosen. The batch summary
counts the conditions to create once per client and number of days (only one simple condition per days
value can exist in a client), not once per organization.

The fields save through `apply` with the rest of the header. The backend calculates the due date
and resolves the payment term. The selector can propose a condition for a number of days, with the
creation deferred to confirmation. The date field refuses dates before the invoice date, and, when the
supplier has fixed pay days that make the date impossible for an «N days» term, shows the reason on the
field itself. A missing condition blocks confirmation. Only an explicit edit of the term or the due
date marks the document Ajustado; recalculating after an invoice date or supplier change does not. The
AI proposal (term and due date) is stored as `header.originalPayment`, so the history is derived as AI
value versus final value; the History tab is out of scope.

The review header's "Confirmar factura" opens the single-document confirmation popup (the batch dialog's own
summary is the selection's). The selection summary
reads review data for eligible rows, skips documents with current confirmation blockers, and counts
distinct proposed terms by creation scope and days. Confirmation reuses the simple term of those days
(reactivating an inactive one) or creates it through the regular payment-term creation, and assigns
it to the invoice and to a new supplier. If the confirmation preview of one row fails, that row is
marked blocked and the rest of the selection can still be confirmed.

The completed invoice carries a note in its description when the original document had multiple
installments; an existing description is kept and the note is appended. The note gives the earliest
deadline printed and the due date applied. It is written in the language of the user who confirms: the
texts are `AD_MESSAGE` rows with the English wording, and the Spanish wording lives in
`neo_hints_es.properties` (`com.etendoerp.go` is not a translation module, so there is no
`AD_MESSAGE_TRL`), so a Spanish-speaking user gets a Spanish note and an English one gets English.

### Payment method (ETP-6890)

The review header shows a **Payment method** selector before the payment terms. It is mandatory: an empty
method is painted as a red error, `paymentMethod` is listed in `validation.missing` and the document cannot be
marked reviewed or confirmed (`422 not_valid`); batch confirm skips it like any other missing field. The OCR reads
the method into its own field, `payment_method_raw` (how it is paid), apart from `payment_terms_raw` (when it is
paid).

The method is proposed by this chain, the first hit wins; the source is shown as a tag next to the selector:

| Order | `paymentMethodSource` | Tag | Where it comes from |
|-------|----------------------|-----|---------------------|
| 1 | `printed` | OCR | The document, by rules: exact name, method named by the text, family synonyms (transfer, direct debit, card, cash) |
| 2 | `similar` | Chip "Elegido por Copilot · N %" | The document, by whole-string text similarity (a typo absorbed) |
| 3 | `history` | "from your latest invoices" | The last 3 confirmed purchase invoices of the vendor have the SAME method |
| 4 | `vendor` | "from the vendor" | The vendor card (`PO_Paymentmethod_ID`) |
| 5 | `default` | Default | First valid method of the purchase invoice header combo (active, payout allowed, skips `payout-N`) |
| - | none | red error | Empty and mandatory |
| any | `manual` | Manual | The person chose it |

Recognition rules: negation clauses are dropped ("No se admite efectivo" is not cash); payment-state words
("Pagado", "Factura pagada", a date) print no method; an IBAN is removed; loyalty and gift cards are not a card
method; direct debit wording (recibo, domiciliado, adeudo, SEPA) only matches a direct debit method, never a
transfer. A method the document names but the tenant does not have (Bizum, cheque) is NEVER replaced by memory,
the card or the default: the field stays empty and the hint «El documento indica: {texto}»
(`invoiceInboxReviewPaymentMethodRaw`, text capped at 200 characters) tells the person what to look for. When the
text matches several methods, nothing is selected and `paymentMethodCandidates` lists them.

Similarity auto-pick: when the rules give none or several hits, the whole printed text is compared with the
client's selectable methods. The best method is chosen only if it scores at least 80 % AND is at least 15 points
ahead of the second: source `similar`, chip «Elegido por Copilot · N %». Otherwise
nothing is chosen and the selector lists the suggestions: methods at 40 % or more plus the rule candidates, best
first, at most 10, percentages below 40 % hidden.

Edits: `setHeader` accepts `paymentMethodId` (a `FIN_PaymentMethod` id usable for purchases; `null` clears it, and
the clear survives reprocess and vendor changes: `paymentMethodCleared`). An id that is not usable is `422
invalid_value` (`field: "paymentMethodId"`). Replacing or clearing ANY shown method, whatever its source, marks the document
Ajustado; filling an empty method or from a candidate list, or picking the value already shown, does not.
Changing the vendor keeps a `manual`, `printed` or `similar` method, a printed-but-unresolved method and a manual
clear, and recomputes `history`, `vendor` and `default`; reprocess recomputes from
the new reading but keeps a manual choice or clear.

Header fields: `paymentMethod` (`{id, name}` or null), `paymentMethodSource`
(`printed|similar|history|vendor|default|manual`), `paymentMethodSimilarity` (0-100, only for `similar`),
`paymentMethodSuggestions` (`[{id, name, similarity}]`), `paymentMethodCandidates` (`[{id, name}]`, rule hits, kept
for older clients), `paymentMethodRaw` and `paymentMethodCleared`. On a document stored before the feature the method itself is
recomputed lazily (the resolution runs when the `paymentMethod` key is absent); only
`paymentMethodSimilarity`, `paymentMethodSuggestions` and `paymentMethodCandidates` fall back to null / `[]`.

Confirmation: the invoice gets the method. A NEW vendor created at confirm gets it on its card
(`C_BPartner.PO_Paymentmethod_ID`) when the source is `printed`, `similar` or `manual`; `default`, `history` and
`vendor` are never saved, and the card of an EXISTING vendor is never touched. A method that became unusable
between the check and the work fails with `error_detail` code `payment_method_unusable`. The backend text is «The payment method is not available
any more (it was deactivated or cannot be used for purchases). Choose another payment method.»; the SPA translates
by the code (`invoiceInboxConfirmDetailPaymentMethodUnusable`: «The payment method is not available any more. Choose
another payment method and confirm again.»).

Code: `PaymentMethodResolver` (chain and thresholds, shared with the MCP), `InvoiceInboxPaymentMethods` (review,
edit, adjusted flag, card saving), `InvoiceInboxConfirmWork`; SPA `InvoiceInboxReviewPaymentMethod.jsx` and
`invoiceInboxPaymentMethod.js`. Thresholds are also in `docs/plans/ETP-6361-review-panel-thresholds.md` (3.4); the
backend contract is `docs/plans/ETP-6890-api-contract.md`.

### Deferred (registered in `flags-registry.json`, feature `invoice-inbox`)

- `due-date-extraction` is CLOSED by ETP-6360: the OCR schema now extracts payment evidence and the
  review shows Payment terms and Due date (see "Payment terms and due dates").
- `review-edit-and-resolution`: the confirm (ETP-6051) creates the stored new supplier / products on the
  server, with the OCR unit and tenant defaults pre-filled (the ADJUSTED rule for a new product now marks only a
  user change). The document-level discount (`etgoTotalDiscount`) is CLOSED by ETP-6361 (see "Global discount").
- `revalidate-on-edit` is CLOSED: every edit recomputes and persists the verdict (S2).

## Open design questions (ETP-6361, for the designer, Alexandra)

The list was aligned with her Figma. These points are NOT settled and must be asked before anyone "fixes" them:

- **1. "Resultado de tus cargas" panel: REMOVED (decision of the ticket owner).** The dismissible card above the tabs
  ("N leídas · M con error / K ya gestionadas") no longer exists, with its `localStorage` upload record
  (`invoiceInboxUploadLog.js`), its hook and its `invoiceInboxResult*` texts. Why: it is not in Alexandra's Figma; it
  duplicated the tabs (Pendientes / Con errores / Confirmadas / Descartadas already represent the lifecycle of an upload);
  and its numbers were not reliable (found in live QA: on a fresh load it showed counts carried over from earlier
  uploads, and it mixed old and new batches). The per-file progress stays in the upload tray. NEW question for
  Alexandra: does she want a short end-of-batch notice (a toast, e.g. "N facturas cargadas") after an upload?
- **2. Funnel / advanced-filters button.** The Figma draws one next to the filters but does not define it. It is NOT added.
- **3. Toolbar text search.** Removed on purpose. The top-bar contextual search does NOT cover the inbox today: only windows
  whose contract declares `window.vectorSearch.target` get the scoped chip, and the inbox is a custom window without one.
  Until that is decided, the inbox has no free-text search.
- **4. Known small differences vs the Figma.** The card icon is slightly smaller; a secondary text grey differs slightly.
- **5. Header badge vs "Todas".** The badge counts what needs work (Pendientes + Con errores); Todas also counts Confirmadas (see
  "Filters, counters and order"). Figma frames disagree with each other; confirm which one is meant.
- **6. List vs the Figma, remaining differences.** Consolidated in "Questions and decisions to discuss with Alexandra" below (items (i) and (j) of that table).

### Design sources: Alexandra's Figma vs Valeria's Claude Design

The LIST view and the upload panel follow the UI/UX lead Alexandra's Figma exactly. Where her design does not define
something (or her e-mail thread does not say to remove it), the behavior that came from Valeria's earlier Claude Design and
the e-mail conversations was KEPT on purpose, until Alexandra decides.

| Item | What we kept | Source | Status / who must decide |
|---|---|---|---|
| Panel "Resultado de tus cargas" | REMOVED (it was Valeria's design, not in the Figma; it duplicated the tabs and its numbers were unreliable) | Not in the Figma | Ask Alexandra whether an end-of-batch toast is wanted |
| Estado column | Visible, the 6th data column: after Fecha factura, before Total (the last); status tag plus a secondary line (reason, created invoice or purge date) | The Figma frames show it in that position; the Figma note about "evaluating" this column is to confirm | To confirm with Alexandra whether the column stays |
| Funnel / advanced-filters button | Not added | The Figma draws it, undefined by Alexandra | Alexandra defines it first |
| Toolbar free-text search | Removed (vendor, upload date and origin filters remain) | Figma premise: the top-bar search covers it; that search is not available for the inbox (needs `window.vectorSearch.target`, see open design question 3 above) | Product / Alexandra |
| Top-bar chip "Bandeja de facturas ×" | Not implemented | Figma shows it; needs a contract with `window.vectorSearch.target` (the inbox has none) and, to confirm, a backend vector index | Product / backend, to confirm scope |
| Row tag "Con error" vs tab "Con errores" | Tag text "Con error", tab text "Con errores" | As in the Figma | Nothing pending |
| Review-panel items of Alexandra's e-mail not yet reviewed: contextual menu Reprocesar / Descartar, grouped header, "Asociado a", confirm modal, "Marcar como revisada" snackbar, grey background in the vendor-change steps | Kept as built from Valeria's design | Alexandra's e-mail thread; not yet compared item by item | Review pending; what the code does today for each is to confirm during that review |

## Questions and decisions to discuss with Alexandra

One place for everything where the built list / upload panel differs from her Figma, or where something was decided without her. Only what
is verifiable in code or in this guide is stated; anything else is marked "to confirm".

| Item | Figma (Alexandra) | What we built | Why | Question / decision needed |
|---|---|---|---|---|
| (a) Panel "Resultado de tus cargas" | Not in the Figma | REMOVED: the tabs (Pendientes, Con errores, Confirmadas, Descartadas) already show what became of an upload; the panel's numbers were unreliable (carried-over counts on a fresh load, old and new batches mixed). The per-file progress stays in the upload tray | Product decision after live QA | Does she want a short end-of-batch notice (toast) after uploads? |
| (c) Top-bar scoped chip "Bandeja de facturas x" vs the general search | The chip scopes the top-bar search to the inbox; there is no search box in the list toolbar | Neither the chip nor a toolbar search; the list has vendor, upload date and origin filters | The chip needs a contract with `window.vectorSearch.target` (the inbox, a custom window, has none) and, to confirm, a backend vector index | Is the scoped search wanted for the inbox? Product / backend scope to confirm |
| (d) Funnel / advanced filters button | Drawn next to the filters, behavior undefined | NOT added | Nothing to implement | Define what it opens |
| (e) Title badge vs the "Todas" counter | Frames disagree with each other (22 / 23 in some, 25 / 25 in others) | Badge = `workCount` = Pendientes + Con errores (24 in the example); "Todas" counts every status (27 in the example) | The badge means "what needs work" | Which number does the badge mean? Align the frames |
| (f) Rows without data | Dash style not defined; Figma rows always have data | "Sin datos" in Proveedor when nothing was extracted (`invoiceInboxVendorNoData`); "—" in Nº factura and Total (neutral muted grey); the Fecha factura dash is RED (`text-destructive`, `InvoiceDateCell`) | The red date dash is a deliberate "required data is missing" signal from Valeria's design, documented above and kept; its origin as a decision is to confirm | Red for a missing date only, or neutral grey for every dash? Wording "Sin datos"? |
| (g) Texts we invented | Not in the Figma | The line "N resultados · Limpiar" while a filter is active; the empty-state hint "Cambia los filtros aplicados." (title "Ninguna factura coincide con los filtros"); the other empty state "No hay facturas en esta vista" | A filtered list needs a way back and an empty state | Approve the wording or give hers |
| (h) Review-panel items of her e-mail | Contextual menu Reprocesar / Descartar, grouped header, "Asociado a", confirm modal, "Marcar como revisada" snackbar, grey background in the vendor-change steps | Kept as built from Valeria's design | Not yet compared item by item | Review pending; what the code does today for each is to confirm during it |
| (i) Deviations kept because they live in shared components | Checkbox 32, Documento 264, Nº factura 172, Estado 190, Total 170 | Checkbox 40 and Documento floor 320 (shared `DataTable`); Nº factura 132, Estado 164, Total 148 (taken from the Figma widths so the table fits 1440 px with no horizontal scroll); 1280 px scrolls horizontally by 154 px (proposed shared opt-in `growMinWidth`). Aligned with the Figma inbox-side: no sort arrow in the default order, the counter as a filled pill on every tab, filters and "Actualizar" 40 px with the #C7CBD3 border and 14 px / 500 dark text (vendor placeholder included), the status tag 24 px, semibold (600) date / file name / total, the design's grays; the header label already matches (12 px semibold dark) | The shared table has fixed layout; only the grow column takes the leftover | Accept the narrower columns; Estado reasons longer than ~140 px ellipsise with a tooltip (the current texts are 25-41 characters; "Falta fecha y producto" in the Figma is a mockup text) |
| (j) Cases not verifiable with the test data | Vendor sub-lines "Proveedor nuevo" / tax id / "3 Coincidencias"; tags "Lista para confirmar", "Confirmada" with "{doc} · Completada", "Se eliminará el 20/01/2027" | Implemented from the code and the guide (tags and sub-lines per status; the vendor line by the state the list carries, ETP-6361) | The local data has only rows without amounts or vendors | To confirm visually with real rows |
| (l) Default sort has no visual cue | No sort arrow in the default order (newest upload first) | Matches the Figma: no arrow in the default order, so the user has no visual cue of the current order. The shared `DataTable` never sets `aria-sort` either, so assistive technology gets no cue | The Figma draws none | Is a visible cue wanted? Options: an opt-in shared `DataTable` prop that sets `aria-sort` independent of the arrow, or a tooltip on the header |
| (k) Hover and keyboard | "Fila bandeja": on hover the Total is REPLACED by pencil, reprocess and red trash; no kebab; the Figma does not define keyboard behavior | Built as drawn (the amount turns transparent, the three buttons take its slot). Ours, not hers: the file name is a real button that opens the review; the actions also show on `focus-within`; the error reason is not a tab stop; the buttons are inert while hidden | Keyboard and touch access must not depend on hover | Confirm; and whether CONFIRMED / DISCARDED rows should keep only the pencil |
| (m) Vendor badges on discarded rows | The Figma shows "Proveedor nuevo" / "N Coincidencias" only on documents pending review; its discarded row shows the linked tax id | The badges are intentionally HIDDEN on DISCARDED (and CONFIRMED) rows: the plain tax id shows instead, the link icon only when the partner is linked (the server still returns `vendorState`; the SPA ignores it by status) | A discarded document no longer asks for a decision | Confirm with Alexandra that no badge is wanted on discarded rows |

Follow-up (fragile overrides): the vendor combobox and the date-range trigger take no `className`, so `InvoiceInboxViewBar.jsx` sizes them with descendant selectors on their wrappers (`[&_div.group.relative]:!h-10` and `!border-[#C7CBD3]`, `[&>button]:!border-[#C7CBD3]`, `[&_input]:!font-medium`, `[&_input]:placeholder:text-...`). They break silently if the shared markup changes. Proper fix, shared components: an opt-in `className` / `size` on `CreatableSearchSelect` and a `triggerClassName` on `DateRangePopover`. Meanwhile the real guard is the e2e height assertion (40 px) (the unit test can only check the classes, jsdom has no layout).

Aligned with the Figma (verified live, no deviation): the header label is 12 px semibold dark (the shared `DataTable` label, `text-xs font-semibold text-text-primary`); the default
order draws no sort arrow; the counter is a filled pill on every tab; the three filters and "Actualizar" are 40 px high with a #C7CBD3 border and dark 14 px / 500 text.

## Known limitations (ETP-6361 live QA)

- **Widest amount.** `TOTAL_AMOUNT_PX` = 124 covers up to "-12.345.678,90 €". A 9-digit amount or a wider currency symbol or code would push the Total column past its floor (`TotalCell` is `whitespace-nowrap`, with no ellipsis), so the table would grow or scroll rather than truncate the number.
- **Scroll position after an upload.** If the list is scrolled down when an upload is delivered, the list reload inserts the new
  row(s) (and the tray appears) above the viewport and the visible rows shift (measured: scrollTop stays 700 while the first visible row
  becomes the one above it). The browser's own scroll anchoring does not hold the position inside the nested table scrollers, and keeping
  it needs an anchor row measured on every scroll and commit, which is more than an inbox-local tweak. Left as is; at the top of the list
  the new rows simply appear, as wanted.
- **"Blocked aria-hidden" console warning** when the review opens from the focused file-name button: not reproduced (keyboard Enter and
  click, focus moves into the drawer and returns to the file-name button on Escape). If it shows up it comes from the shared Radix dialog
  hiding the page container while focus is still in it; nothing inbox-local was found.

- **Horizontal scroll at 1280 px.** The list needs 1337 px, so at 1280 px the right end of Total scrolls out of view. The shared
  `DataTable` floors the growing column (Documento) at 320 px (`GROW_COLUMN_MIN_PX` in `linesColumnWidth.js`). Detail and the
  proposed shared opt-in (`growMinWidth`) are in "Rows and cells" and `docs/feedback.md` ("ETP-6361 — Inbox list").
- **Upload percentage depends on the core `onUploadProgress` option** (schema_forge_core PR 62). `package.json` and
  `tools/app-shell/package.json` pin a PREVIEW of `@etendo-ai/app-shell-core` (`0.3.148-preview.feature-ETP-6361...`); replace it with the official
  version once published. With an older core the card shows a ring without a number (see "Upload").
- **Stage texts while reading (deferred, backend cost).** The "Leyendo documento…" stage animation is NOT built: it needs a new stage
  column on `ETGO_INCOMING_DOCUMENT`, the processor writing it per phase, the field in the list, and SPA polling of it. Not
  verified against any ticket; scope to confirm.
- **Purge without audit; needs a scheduled process.** Discarded documents are deleted whole (attachments included) 90 days after
  the discard only when an administrator schedules "Log Clean Up"; no record is kept (owner decision). See "Discard".
- **Reprocess re-runs OCR.** Each reprocess makes one new paid OCR call per document, replaces the stored extraction and re-applies
  the user's edits; the baseline is rebuilt with today's matcher and catalog (see "Reprocess (ETP-6361)").

## Time zones (ETP-6361, same fix as ETP-6620 for Product Movements)

`created` (reception) and `discardedAt` are real INSTANTS: the backend serializes them with the server's offset
(`2026-12-14T02:47:11-03:00` on a server in Argentina, `...+00:00` on a UTC production server). The SPA reads them with
`parseInstant` (`lib/instant.js`; a value with no zone, from an older backend, is read as UTC) and renders them with
`formatDateTimeParts` (`lib/formatDateTime.js`), so the DAY and the TIME are the viewer's browser zone, not the server's
wall clock: "Fecha de carga" (day and the time under it), the origin line of the panel header ("Carga manual · dd/mm/aaaa,
hh:mm", `formatReceived`) and the purge day of a discarded document (`formatPurgeDay`: `discardedAt` + 90 CALENDAR days
added in the viewer's zone, shown as the viewer's local day). `parseWallClockInstant` is NOT used for these any more
(it stays for business dates only).

Upload-date filter: the picked days are date-only (`yyyy-mm-dd`) and are the user's days. Each `creationDate` bound carries
`minutesTimezoneOffset` (the browser's UTC offset east of UTC, read on that very day so a DST change inside the range is
right per bound; Córdoba is -180), the criterion key core's `AdvancedQueryBuilder` reads to turn the client's day into the
server's interval. The inbox list goes through the same NEO criteria path as the Movements tab; not exercised live
against a server in another zone yet. Limitation (as in Movements): core reads the server offset at "now", so across a
server DST change a bound on the far side of it can be off by that shift. Sorting by `created` orders instants and needs
nothing.

## Polling of PROCESSING rows

`useProcessingRowsPoll`: while at least one loaded row is `PROCESSING` and the browser tab is visible,
re-read those rows by id (`criteria [{fieldName:'id', operator:'inSet', value:[ids]}]`, chunks of 50) and
replace them in place. It also watches the documents delivered by uploads of this page session
(`useInvoiceInboxUpload().acceptedIds`, add-only, memory only, NOT the "new" bar's `freshIds`, which the review
panel dismisses): they are polled until they leave `PROCESSING`, even when their rows are not in the current
view (uploading while on Con errores / Confirmadas / Descartadas, or with a vendor / date view active), so the
counters and the header badge refresh by themselves; for those ids only the counters change, the visible rows
are never touched (`replaceRows` swaps rows already on screen). A reload forgets them (the next "Actualizar"
re-reads the counters). Cadence: a fast phase first, every 2.5 s for 2 minutes after the last "activity anchor"
(page start, an upload, "Actualizar" or a tab change, or a poll that saw a change), then the backoff 3, 5, 8, 13, 20 and
then every 30 s (its step counts from 0 when the fast phase ends); any change, upload, "Actualizar" or tab change
re-anchors the fast phase; stops after 15 minutes without change (the server sweeper retries stalled rows every
2 minutes). A changed row also refreshes the counters. A row ON SCREEN that finishes into a status outside the
active tab (PROCESSING -> ERROR while on Pendientes; a reviewed row reprocessed or discarded, found when the panel
closes) is no longer left listed (ETP-6361 live QA, BUG-1): the list of the ACTIVE tab is refetched
(`useInvoiceInboxList().reloadIfLeftTab`, which also reloads the counters; rows not on screen, such as an upload watched
from another tab, never trigger it, nor does a row that is still PROCESSING).
- Stale lists (ETP-6361 live QA, BUG-1): every list request reads the CURRENT tab / view / sort (refs), never those of the
  render that built the callback, so a discard / reprocess / confirm answered after the user changed tab refetches the tab on
  screen, and a late answer of a previous request is ignored (abort + request token, as before). A tab, view or sort change
  drops the rows at once and shows the first-load skeleton until the new answer arrives, so the previous tab's rows are
  never shown under the new tab; "Actualizar" and the reloads after an action keep the rows on screen (the progress bar
  shows). The cursor goes back to the start and `hasMore` / `loading` are read through refs in the same change, so a
  `loadMore` captured on the previous tab's render cannot page the new tab at the old cursor. The first-load skeleton is
  the inbox-local wrapper `data-testid="invoice-inbox-table-loading"` around the table (otherwise
  `invoice-inbox-table-wrap`); the table itself is never remounted.
- While the review panel is open the poll only refreshes the counters (`reloadCounts`): a poll-triggered refetch would
  reset the list to page 1 behind the panel and shift its previous / next walk. The rows are still
  swapped in place. The panel's close (`refreshReviewed`) reconciles: it re-reads the opened rows and refetches the active
  tab when any row on screen (including those the poll settled meanwhile) no longer belongs to it
  (`reloadIfLeftTab()` without argument checks every row on screen).
- Known limitation: `rowInFilter` only compares the row's `status` with the tab's status criterion. A change that moves a
  row out of the active VIEW (vendor, upload date or origin filter; for example the vendor edited in a review) is not
  detected: the row stays listed until the next reload ("Actualizar", a tab / view change or an action that reloads).

## Review time (ETP-6615)

How long a document is reviewed in the panel is measured in the browser and reported to the server, which keeps
it in `reviewSeconds` and turns it into the processing-time KPI (PDF vs manual). Nothing is shown to the user.

- **Clock** (`invoiceInboxReviewClock.js`, pure): activity is a click, key, scroll or wheel inside the panel (React
  capture handlers on the drawer's content, so a nested dialog counts too). Every GAP between two consecutive
  activities is decided when it closes: at most 120 s counts entirely, more is discarded entirely (no allowance).
  Opening a document starts the first gap. A hidden tab pauses the clock (the gap up to the hide is decided with
  the same limit; the hidden time never counts) and showing the tab counts as an activity. When the panel switches
  document or closes, or on `pagehide`, the trailing gap since the last activity counts only if it is at most 120 s.
  `take()` returns only decided time: the periodic flush never reports the open gap, which is carried over.
- **Batch-confirm dialog:** the same clock rule also measures the time in the batch confirmation dialog (a second
  instance, started when the dialog opens; see "Confirm timing (ETP-6615)"). The upload share is the only part that
  does not follow the idle rule.
- **Hook** (`useInvoiceInboxReviewTimer.js`), mounted in `InvoiceInboxPage.jsx` with `review.openId`: an effect on
  `openId` covers close, silent close after a reprocess, discard or confirm, and previous / next. It reports every 30 s while a document is open, on every switch or close, when the tab is hidden and on
  `pagehide` / unmount (the last two, and the hidden one, with `keepalive`). Entries a report did not deliver (no
  HTTP answer, 408, 429, 5xx) are put back and travel with the next one; a refusal that would repeat
  (`feature_disabled`, `access_denied`, `invalid_request`) drops them. It never shows anything and never rejects.
  It exposes `activity` (the drawer's `onActivity`), `flush()` (reports what is decided and waits for that report)
  and `settled()` (flush plus every report in flight; the panel's `onBeforeConfirm` and the batch confirm await it,
  so the panel's time, including an in-flight 30 s report, lands before the document is confirmed; afterwards the
  server ignores it). Both resolve after 2 s at the latest (`REVIEW_WAIT_CAP_MS`) and never reject, so a hung
  report cannot block the user's work.
- **Request:** `reportReviewTime(apiFetch, entries, {keepalive})` in `invoiceInboxApi.js`:
  `POST /sws/neo/invoice-inbox/review-time` with `{entries: [{id, ms, source}]}`, `source` `panel` or `upload`,
  chunks of 50 sent in parallel, `timeout: 0`, `on401: 'ignore'`, `keepalive` only when the body is at most 60 KB.
  Always through `apiFetch` (never `fetch` or `sendBeacon`); it never throws. `on401: 'ignore'` means a 401 neither
  logs the user out nor retries: the entries of that request are dropped (their time is lost). The server clamps (panel 300 s per
  report, upload 600 s per document, 4 h per document in total) and answers per entry (`applied` / `ignored`: a
  document already confirmed or discarded, or from before the feature, ignores it).
- **Known limitation (no idempotency):** the request carries no report id. A report whose first attempt was committed
  by the server but whose answer was lost is sent again by the retry (the timer's restore, the upload retry) and
  counted twice. It is bounded: the server clamps a panel report at 300 s and an upload share at 600 s, and the
  total review time of a document at 4 h.
- No visible strings, so no locale keys.

## Telemetry

One frontend event, `invoice_inbox_opened` (ETP-6050), makes the backend-only `invoice-inbox` flag measurable.
The inbox is a custom page, so the generic `window_opened` of `ListView` never fires for it, and the flag is
evaluated only by the backend, so the browser never emits `feature_flag_evaluated` for it.

- Hook: `useInvoiceInboxOpenedTracking.js`, called from `InvoiceInboxPage.jsx`; it calls `trackInvoiceInboxOpened`
  (`lib/productUsageTelemetry.js`). Catalog entry: `INVOICE_INBOX_OPENED` in `lib/observability/events.js`.
- Fires once per mount of the page (it is mounted only while shown). A ref guards the StrictMode double effect;
  list refreshes, the review drawer, polling and locale changes do not re-fire it. Leaving and returning is a new opening.
- Properties: `account_id` (tenant), `category` = `product_usage`, `specName` = `invoice-inbox`. No file names,
  vendors, amounts or document ids.
- Adoption = `invoice_inbox_opened` over `session_started` in Mixpanel (report not created yet, tracked in
  etendo-kpis). Emission table: `docs/ops/mixpanel-kpi-emission-spec.md`.
- Caveats: adoption = `invoice_inbox_opened` over `session_started` in Mixpanel; since ETP-6072 the events carry `tenant_type` so demo tenants can be excluded in the query; test accounts are NOT excluded yet (the ETGO_Account test-account indicator is pending with Platform); `account_id` carries the tenant `clientId`, as in ETP-5889, while etendo-kpis notes that `etgo_account_id` replaces `account_id` for backend events (a frontend migration, if any, must move ETP-5889 and this event together).
- ETP-6615: the backend event `backend_invoice_inbox_document_confirmed` also carries `extraction_seconds`,
  `review_seconds` and `processing_seconds` (all three or none) for documents processed after the feature shipped; the
  browser feeds `review_seconds` through the review-time report (see "Review time (ETP-6615)").
- Hosted Datadog setting `invoice-inbox`: created 2026-11-13, boolean, default false, team Plataforma, server only,
  no targeting rules, disabled in Production.

## Files

`tools/app-shell/src/windows/custom/invoice-inbox/`: `index.jsx` (route guard), `InvoiceInboxPage.jsx`,
`InvoiceInboxToolbar.jsx` (tabs only), `InvoiceInboxTable.jsx`, `InvoiceInboxCells.jsx`, `InvoiceInboxDropZone.jsx`
(drop card, hidden input), `InvoiceInboxEmailSettings.jsx`, `InvoiceInboxDragOverlay.jsx`, `InvoiceInboxUploadTray.jsx`,
`InvoiceInboxSelectionBar.jsx`, `InvoiceInboxRowActions.jsx`, `InvoiceInboxDiscardDialog.jsx`, `InvoiceInboxViewBar.jsx`, `InvoiceInboxReprocessDialog.jsx`, `useInvoiceInboxReprocess.js`,
`invoiceInboxFilters.js`, `invoiceInboxApi.js`, `invoiceInboxMessages.js`,
`invoiceInboxUploadPolicy.js`, `useInvoiceInboxList.js`, `useInvoiceInboxUpload.js` (also `freshIds` / `dismissFresh`, the "new" bar),
`useInvoiceInboxDiscard.js`, `useProcessingRowsPoll.js`, `useInboxFileDrop.js`. Confirm (ETP-6051):
`InvoiceInboxConfirmDialog.jsx`, `InvoiceInboxInvoiceLink.jsx`, `invoiceInboxConfirmModel.js`,
`useInvoiceInboxConfirm.js`. Review panel (ETP-6050):
`InvoiceInboxReviewDrawer.jsx`, `InvoiceInboxReviewHeader.jsx`, `InvoiceInboxReviewViewer.jsx`,
`InvoiceInboxReviewForm.jsx`, `InvoiceInboxReviewVendor.jsx`, `InvoiceInboxReviewVendorAddress.jsx` (ETP-6361: the new-vendor address block), `useCountryIdByName.js`, `invoiceInboxCountry.js` (ETP-6361), `InvoiceInboxReviewLines.jsx`,
`InvoiceInboxReviewTotals.jsx`, `InvoiceInboxReviewBanners.jsx`, `InvoiceInboxReviewFooter.jsx`,
`InvoiceInboxReviewParts.jsx`, `InvoiceInboxReviewInputs.jsx`, `InvoiceInboxReviewPickers.jsx`,
`InvoiceInboxReviewSaveStatus.jsx`, `invoiceInboxReviewModel.js`, `useInvoiceInboxReview.js`, `useInvoiceInboxReviewEditor.js`,
`useInvoiceInboxReviewNav.js`. Review time (ETP-6615): `invoiceInboxReviewClock.js` (pure D5b clock), `useInvoiceInboxReviewTimer.js`, `reportReviewTime` in `invoiceInboxApi.js`. Telemetry (ETP-6050): `useInvoiceInboxOpenedTracking.js`. Shared touch points:
`SegmentedTabs.jsx` (optional `count` per item), `menu.json` (Purchases item),
`lib/capabilityVisibility.js` (`INVOICE_INBOX_CAPABILITY`), `windows/registry.js` (`customLoaders`).

## Test ids

`invoice-inbox-page`, `invoice-inbox-dropzone`, `invoice-inbox-file-input` (use `setInputFiles()`),
`invoice-inbox-upload-button`, `invoice-inbox-drag-overlay`, `invoice-inbox-email-card`,
`invoice-inbox-upload-tray`, `invoice-inbox-upload-title`, `invoice-inbox-upload-progress` ("N de M cargados" chip), `invoice-inbox-upload-errors`, `invoice-inbox-upload-complete`,
`invoice-inbox-upload-item-{index}` (with `data-status`), `invoice-inbox-upload-item-name-{index}`, `invoice-inbox-upload-item-message-{index}` (the reason of a failed or unconfirmed file; tooltips: `…-tooltip`), `invoice-inbox-upload-item-percent-{index}` (`aria-hidden`: the ring carries the value), `-ring-{index}` (`role=progressbar`, named `aria-label` "Cargando {file}" (`invoiceInboxUploadProgressAria`); `aria-valuenow` and `data-indeterminate="false"` when the percentage is known, `data-indeterminate="true"` and no number otherwise), `-size-{index}`, `-queued-{index}`, `-chip-{index}`, `-remove-{index}` (the X), `-retry-{index}`, `invoice-inbox-upload-close`,
`invoice-inbox-upload-stay-notice`,
`invoice-inbox-refresh`, `invoice-inbox-filter-{all|pending|error|confirmed|discarded}`,
`invoice-inbox-filter-count-{key}`, `invoice-inbox-table`, `row-{id}` (DataTable),
`invoice-inbox-document-{id}` (the icon carries `data-file-kind` pdf / image / generic), `invoice-inbox-received-{id}`, `invoice-inbox-source-{id}` and `invoice-inbox-source-icon-{id}` (e-mail only), `invoice-inbox-file-name-{id}` (a `<button>` unless the row is PROCESSING), `invoice-inbox-vendor-name-{id}`,
`invoice-inbox-vendor-tax-id-{id}`, `invoice-inbox-status-reason-{id}` (each tooltip: `<id>-tooltip`), `invoice-inbox-discarded-at-{id}`, `invoice-inbox-duplicate-{id}`, `invoice-inbox-status-{id}`,
`invoice-inbox-load-more`, `invoice-inbox-empty`, `invoice-inbox-load-error`, `invoice-inbox-retry`,
`invoice-inbox-selection-bar`, `invoice-inbox-selection-count`, `invoice-inbox-bulk-mark-review`,
`invoice-inbox-bulk-discard`, `invoice-inbox-bulk-reprocess`, `invoice-inbox-bulk-confirm`; view bar: `invoice-inbox-view-bar`, `invoice-inbox-filter-vendor`, `invoice-inbox-filter-date`, `invoice-inbox-filter-origin` (items `-origin-all`, `-origin-UPLOAD`, `-origin-EMAIL`), `invoice-inbox-filter-summary`, `invoice-inbox-filter-count`, `invoice-inbox-filter-clear`, `invoice-inbox-filter-empty-clear`, `invoice-inbox-empty-filtered`; `invoice-inbox-upload-date-{id}`, `invoice-inbox-upload-time-{id}`, `invoice-inbox-row-new-{id}` (the "new" bar); reprocess: `invoice-inbox-row-reprocess-{id}`, `invoice-inbox-review-reprocess`, `invoice-inbox-reprocess-dialog` (`-title`, `-body`, `-cancel`, `-confirm`, `-spinner`); discount: `invoice-inbox-review-discount` (`-input`, `-label`, `-hint`, `-amount`, `-percent`, `-error`); picker "no results" row (category, unit, product, tax pickers; opt-in `InlineSearchCombo` `noResultsLabel`): `inline-add-options-{fieldKey}-no-results`; row actions (inside the Total cell, not DataTable's quick-actions column):
`invoice-inbox-doctype-icon-{id}` (the document-type icon of the Documento cell; renamed from `invoice-inbox-document-icon-{id}` so it does not share the `invoice-inbox-document-` prefix), `invoice-inbox-row-actions-{id}`, `invoice-inbox-row-edit-{id}`, `invoice-inbox-row-discard-{id}` (they live inside the row's LAST cell, the Total cell, over the amount's slot; the band is `opacity-0` until the row is hovered or focus is inside the row, and then the amount `invoice-inbox-total-{id}` is `opacity-0`; no `invoice-inbox-row-more-{id}` any more); dialog: `invoice-inbox-discard-dialog`,
`invoice-inbox-discard-dialog-title`, `invoice-inbox-discard-dialog-body`, `invoice-inbox-discard-cancel`,
`invoice-inbox-discard-confirm`, `invoice-inbox-discard-spinner`; confirm dialog (ETP-6051):
`invoice-inbox-confirm-dialog`, `invoice-inbox-confirm-dialog-title`, `invoice-inbox-confirm-dialog-body`,
(removed in ETP-6361: `invoice-inbox-confirm-totals`, `-total-{CURRENCY}`, `-new-products`, `-new-payment-terms`, `-reactivated-payment-terms`, `-mismatch`; the circle and title block are `invoice-inbox-confirm-single-icon` in both modes)
`invoice-inbox-confirm-skipped`, `invoice-inbox-confirm-cancel`, `invoice-inbox-confirm-confirm`, single variant (ETP-6361):
`invoice-inbox-confirm-single-icon`, `-single-summary`, `-single-summary-title`, `-single-vendor`, `-single-vendor-value`,
`-single-total`, `-single-total-value`,
`invoice-inbox-confirm-spinner`; the invoice link of a confirmed row: `invoice-inbox-status-reason-{id}` (now
an `<a>`); menu: `menu-item-invoice-inbox`.

Review panel (prefix `invoice-inbox-review-`): `-drawer`, `-veil`, `-header`, `-title`, `-status`,
`-origin`, `-save-status`, `-prev`, `-next`, `-close`, `-left`, `-right`, `-scroll`,
`-loading`, `-error`, `-error-text`, `-retry`, `-advancing`; viewer: `-viewer`, `-viewer-loading`,
`-viewer-empty`, `-viewer-toolbar`, `-viewer-label`, `-viewer-zoom-out`, `-viewer-zoom`,
`-viewer-zoom-in`, `-viewer-download`, `-viewer-file`, `-viewer-image`; form: `-form`, `-banners`,
`-banner-{confirmed|unreadable|duplicate|duplicate-inbox|mismatch|confirm-failed|blocker-{exchangeRate|vendorAddress}|error-{CODE}}` (+ `-title`,
`-body`), vendor: `-vendor` (`data-state`), `-vendor-title`, `-vendor-linked`,
`-vendor-plain`, `-vendor-name`, `-vendor-meta`, `-vendor-matched-by`, `-vendor-change`,
`-vendor-ambiguous`, `-vendor-ambiguous-title`, `-vendor-in-document`, `-vendor-candidate-{id}`,
`-vendor-likely-{id}`, `-vendor-candidate-{id}-similarity`, `-vendor-others`, `-vendor-none-option`, `-vendor-error`, `-vendor-new`, `-vendor-new-title`,
`-vendor-new-hint`, `-vendor-search-existing`, `-vendor-existing` (the selector view), `-vendor-search-cancel`, `-vendor-new-{name|taxid|postalcode|address|address2|city|country}`, `-vendor-new-address2-row` (flag off),
`-vendor-none`, `-vendor-none-hint`, `-vendor-change-panel`, `-vendor-search`, `-vendor-create-new`,
`-vendor-new-{email|phone}`, `-vendor-new-country-field`, `-vendor-new-{buildingnumber|buildingname}` (structured flag only), `-vendor-new-building-row`, `-vendor-new-region` (the picker, disabled until a country is known), `-vendor-new-region-field`; save state: `-save-state` (`data-state`),
`-save-error`, `-save-retry`; notice: `-notice`, `-notice-dismiss`; header section: `-header-section`, `-header-title`,
`-invoice-no`, `-invoice-date` (+ `-tag`, `-error`, `-icon`, `-raw`, `-control`; each field also `…-field`), the
currency picker (`field-currency`, `currency-rate-readonly`; ETP-6051: `-currency-wrap`, `-currency-source`,
`-currency-use-shown`, `-currency-error`, `-currency-notices`, `-currency-symbol-ambiguous`); lines: `-lines`, `-lines-title`,
`-lines-head`, `-lines-list`, `-lines-error`, `-line-{i}`,
`-line-{i}-{description|quantity|price|discount|tax|tax-picker|amount|detail|product|product-tag|product-suggested|product-name|panel|candidates|in-document|candidate-{id}|candidate-{id}-similarity|likely|none-option|search|create-new|new-product|new-name|new-category|new-uom|new-tax|new-tax-value|new-error}` (`-tax` is the read-only input, only in a locked panel; the editable cell is `-tax-picker`),
`-line-delete-{i}`, `-add-line`; totals: `-totals`, `-total-base`,
`-total-tax-{rate}`, `-total`, `-total-label`; footer: `-footer`, `-pending`,
`-reviewed`; header (ETP-6361): `-header-actions`, `-mark-reviewed`, `-confirm` (also "Reintentar"), `-reprocess`, `-discard`; `-invoice-link` (the
confirmed banner), `-line-amount-row` (stacked lines only).

## Next steps (inside ETP-6049, not in the base)

| # | Gap | Proposal |
|---|---|---|
| N1 | DONE in ETP-6361 (no columns) — Vendor state (new / ambiguous / N matches) | `InvoiceInboxVendorState` adds `vendorState` / `vendorCandidates` to every list record from `CURRENT_DATA`; badges "Proveedor nuevo" / "{n} Coincidencias" (see "Vendor line") |
| N2 | Duplicates inside the inbox (`duplicate.inbox[]`) | a column in `InvoiceInboxSummary.syncFrom`; recomputed on edit by ETP-6050 |
| N3 | DONE in ETP-6361 (server-side order, one request, no errors-first) — One-request "errors first" | stored computed `SORT_PRIORITY` (S/S, pure function of `STATUS`) → one `_sortBy`, drop the two streams |
| N4 | Row currency | `C_Currency_ID` filled by the reader |
| N5 | Detailed error reason ("missing vendor, date and amount") | `MISSING_FIELDS` column, or leave it to the review panel |
| N6 | Counters in one request | `@NeoExtension(spec="invoice-inbox", entity="header")` + `NeoListAggregateQuery.groupBy(status)` |
| N7 | Counter in the menu | a global count from the side menu |

## Manual verification

Prerequisites: `etendo.go.flags.invoice-inbox=true` (Tomcat restart) and the spec pushed.

1. Admin with the flag on: "Bandeja de facturas" as the last item of Compras; flag off or a Ventas role: no entry, and
   `/invoice-inbox` typed by hand shows the access-denied screen.
2. Title and breadcrumb "Bandeja de facturas". Verify email settings using the pilot linked above.
3. Pick 3 files: panel "N de 3 cargados" with a card per file (percentage, ring, size, X), one `POST …/upload` per file in Network, close button only at
   the end (chip "Completada"), three `PROCESSING` rows with placeholders. X on a sending card: the request is cancelled in Network and the card goes away; X on a queued one: it is never sent.
   The three new rows have a blue bar on the left (grey placeholders, not tinted); closing the upload panel, "Actualizar", a new sort or another tab keeps them; opening one row removes only that row's bar; a reload removes all.
4. 21 files → warning, no request. A `.webp` next to a PDF → the PDF uploads, the warning names the
   `.webp`. A file over 10 MB → refused by name.
5. Rows move from Procesando to Pendiente de revisión / Con error without reloading; polling requests
   space out and stop when no row is `PROCESSING`; a hidden browser tab sends none.
6. Counters match the rows of each tab; Todas is ordered by upload date, newest first, with Procesando on top (Con error is NOT first); empty tabs show their empty state.
7. Selecting rows shows the bar with "Marcar para revisión" disabled ("Próximamente"), Descartar enabled and
   Confirmar enabled when a selected row is Pendiente revisión / Lista / Con error por confirmación;
   PROCESSING/CONFIRMED/DISCARDED rows cannot be checked.
8. Organization `*` → uploading shows "Elige una organización concreta para cargar facturas".
9. English and Spanish: no untranslated text.
10. Select 2 → Descartar → "¿Descartar 2 facturas?" (body says "a los 90 días"), focus on Cancelar → Descartar →
    two `POST …/header/{id}/action/discard` in Network, toast "2 facturas descartadas", selection
    empty, counters updated; in Descartadas the rows show "Se eliminará el {fecha}" (discard date + 90 days) and cannot be checked.
11. (Wide screen) hover a Pendiente revisión row: the amount is replaced by pencil / reprocess / red trash (no kebab); the pencil opens the panel, the red trash → dialog
    "¿Descartar esta factura?". A Confirmada / Descartada row: no trash. A Procesando row: no action. At 360-420 px there is
    no hover actions: the document link / row opens the panel and the selection bar offers Descartar / Reprocesar.
12. Double click on Descartar → one batch. Escape during the batch does not close the dialog.
13. Click a row (or its pencil): the panel opens with the document on the left and the form on the
    right; a PROCESSING row does not open. Next/previous skip PROCESSING rows, stay within the
    current tab, and at the end of the loaded rows load the next page. Escape and an outside click
    close it. A CONFIRMED row shows the green banner with the invoice link and no footer; a
    DISCARDED row, no footer. Discard from the header uses the same
    dialog and closes the panel. English and Spanish: no untranslated text. (Needs the backend `review`
    action deployed.)
14. S2 (needs `apply` and `mark-reviewed` deployed; check after each edit with
    `SELECT status, error_code, reviewed, adjusted, updated, current_data FROM etgo_incoming_document`):
    edit a quantity: "Guardando…" then "Guardado", one `POST .../action/apply` whose body is
    `{updated, operations:[{op:'setLine',...}]}`, totals live, `adjusted = 'Y'` after the first effective edit
    and still `Y` after reverting; a blur without change sends nothing. Type `1,5`, `1.5`, `abc`, `1e12`,
    a negative or over-100 discount: invalid ones are not sent. Add and delete lines (indexes stay stable).
    Clear the date: status ERROR, "Revisar" tag. Pick a supplier candidate / search one / create a new one
    (edit a field): taxes rebuilt, nothing created in `c_bpartner` / `m_product` / `c_invoice`. New product:
    category and unit pickers open on the committed value. "Marcar como revisada" on a valid document: READY,
    "Revisada por ti"; edit afterwards: back to PENDING_REVIEW. Two tabs on one document: the second edit
    shows the notice and reloads. Widths 1280, 1024, 768 and a 420px pane: description never 0px, no horizontal
    scroll. After closing, the row and the counters reflect the edit.
15. ETP-6051 (needs `confirm` deployed; check `SELECT status, error_code, error_detail, c_invoice_id, adjusted
    FROM etgo_incoming_document` and the purchase invoice): select 3 valid rows → Confirmar → the dialog shows
    the total (one line per currency), new products and skipped rows; Confirmar → three sequential
    `POST …/action/confirm` (never in parallel), progress "Confirmando n de 3…", toast "3 facturas registradas en
    Etendo · FC…a FC… · n productos creados"; the rows turn Confirmada with "{docNo} · Completada" as a link that
    opens the purchase invoice (Completado, original PDF attached, same total); `adjusted` unchanged. Make one
    fail (close the period, or no exchange rate): that row goes to Con error with its reason, the rest are
    confirmed, the toast is a warning that names the reason (same reason for all failures) or "varios motivos"
    (different ones), stays about 10 s and has a close button. From the panel: Confirmar factura (header) → the "¿Confirmar factura?" popup with the vendor and the total → Confirmar →
    the panel closes (no next document), the green toast "Factura confirmada correctamente" shows and the row is
    "Confirmada"; a failed one shows the banner with the reason and "Reintentar". Widths 360, 390 and
    420: the header (its actions collapse to icons, Reprocesar hides), the line inputs and the footer all fit, no horizontal scroll.

16. ETP-6361 (needs the backend deployed; `SELECT status, error_code, extracted_data, current_data, adjusted FROM
    etgo_incoming_document`):
    - Listing: default order is upload date descending with Procesando rows on top and empty values last; click each
      sortable header (Fecha de carga, Documento, Proveedor, Nº factura, Fecha factura, Estado, Total) in both directions; Origen is
      not sortable. Proveedor, Fecha de carga and Origen combine (there is no search box); "N resultados · Limpiar" shows
      and an empty result shows "Ninguna factura coincide con los filtros" + "Limpiar filtros". The panel's Anterior /
      Siguiente follow the filtered, sorted rows. A document with no vendor yet is found by its extracted name or NIF.
    - Global discount: type 10 → totals and the amount update, `ADJUSTED = Y`; 150 or -1 → "El descuento debe estar entre
      0 y 100 %" under the field, nothing saved, the message stays after blur until the field is focused again; an OCR
      value out of range → row Con error with "Descuento fuera de rango (0-100 %)". Confirm → the purchase invoice has
      the same total as the panel and `etgoTotalDiscount` set.
    - Reprocess: row action, bulk bar (21 selected → disabled) and panel button all open the dialog; confirm → rows go to
      Procesando and come back to Pendiente revisión keeping hand-typed values; a Con error row where you typed values
      by hand keeps them; mixing a Procesando or Confirmada row gives the partial warning with its reason.
    - Purge: `SELECT * FROM obulog_config` has one row for `ETGO_INCOMING_DOCUMENT`; a discarded document older than 90
      days (edit `discarded_at`) disappears with its attachment only after the Log Clean Up process request runs
      (it must be scheduled by an admin; run it once from Process Request to test).
    - Review panel (ETP-6361 thresholds): a vendor chosen by name similarity shows "Elegido por Copilot · N %" with its candidate list
      expanded at 70-80 % and collapsed above 80 % ("N otros proveedores probables"); every vendor list ends with "Ninguno - crear nuevo
      proveedor o elegir existente"; a product with best similarity >= 70 % is "Elegido por Copilot · N %" and collapsed, below 70 % (floor 50)
      the line starts expanded with nothing preselected; the new-vendor form shows Región (disabled until a country is known) and,
      with the structured-address flag ON, "Calle" + a Número / Nombre del edificio row; the patch carries `buildingNumber`, `buildingName`, `region`.
    - Review panel (ETP-6361 address): with the flag ON, filling only Número / Nombre del edificio (or clearing Calle / Ciudad) paints Calle and
      Ciudad red with a message and leaves "Confirmar factura" disabled; a printed country "Spain" / "France" / "ES" enables Región in es_ES;
      the saved country is stored as its ISO code and reopens (with its region) in en_US and es_AR; a linked vendor without candidates offers
      "+ Crear proveedor" under "Cambiar"; a country without regions says so, and Escape closes only the region list.
    - Review panel: vendor "Buscar existente" hides the OCR block, search, "+ Crear proveedor" on top, "Cancelar"; vendor
      rows show NIF · city; the line has ONE compact tax selector (IVA column) and the new-product form shows a disabled
      "Impuesto"; category / unit open as search boxes; a search with no match shows "Sin resultados"; reopening a panel
      refreshes the duplicate warning; dropping a file on the sidebar or with a dialog open is refused (the browser never
      opens the file).

## Agent prompt — ETP-5850

The `header` entity carries an `agentPrompt` listing the exact `status` codes (PROCESSING,
PENDING_REVIEW, READY, ERROR, CONFIRMED, DISCARDED) and that "pending" means PENDING_REVIEW, READY
and ERROR: an agent asked what is pending filtered `status: "pending"`, which matches nothing and
answered "no documents". It also says an agent only reads the inbox (the actions stay for people,
ETP-6051). MCP test `q-invoice-inbox` (suite `okr`). The text lives in this window's
`decisions.json` and in `com.etendoerp.go`'s `ETGO_SF_ENTITY` sourcedata; keep both equal.
