# Custom fields (Settings)

## Intent

Let an administrator add their own fields to a business window — a contract number on a contact, a
delivery preference on a sales order — without a developer. This page manages the **definitions**: which
fields a window has, of which type, in which order, and whether they are active. Filling a value on a
record and showing the fields as grid columns are separate surfaces: the **Custom fields** tab of each
window's detail (ETP-6590, see *Filling the values on a record* below) and the grid columns (ETP-6591, see *Seeing the values in the list* below).

Synthetic app-shell page (no artifact, no `decisions.json`): `tools/app-shell/src/pages/CustomFieldsSettingsPage.jsx`
at the `custom-fields` route, in **System › Settings**. Delivered by **ETP-6589** (epic ETP-3504,
etendo-ai/etendo-ai#12) on top of the backend of ETP-6587; it replaces the ETP-5977 PoC workbench
(`/dev/configurable-attributes` and its alias `/dev/product-attributes`, deleted together with its record grid, filters and sort, which move to the
tab and the grid).

The user-facing name is **Campos personalizados** / *Custom fields* everywhere: the Settings menu entry,
this page and the record tab (product decision with marketing, ETP-6592; it replaced the earlier
*Campos personalizables*). Every string lives in an i18n key (`customFields*` in `genericLabels`,
`Custom Fields` in `menus`), so a rename is a copy change only.

---

## Who sees it

Two gates, both read off `SFWindowAccessMap`'s `capabilities` and both required:

| Gate | Key | Meaning |
|---|---|---|
| Feature flag | `customFields` (`CUSTOM_FIELDS_CAPABILITY`) | the backend-only `custom-fields` flag, evaluated per tenant by `CustomFieldsFlag`: it targets the account of the tenant's owner, never the signed-in user (ETP-6882) |
| Role | `isAdminOrClientAdmin` | an administrator or client administrator |

- **Per tenant:** every user of a tenant gets the same `customFields` value, so mandatory fields apply to all of
  them or to none. The flag's ring must hold the owner's account email, which turns the feature on for the whole
  tenant; a ring member who is not the owner does not get it there, and a tenant with no resolvable owner is off.
- **Menu entry:** `menu.json` → `"capability": ["customFields", "isAdminOrClientAdmin"]`. The list form
  needs every key `true` and hides the entry while the capabilities are not loaded (see
  `docs/feature-flags.md` → *Menu entries gated by a capability*).
- **Route:** registered unconditionally, like the other Settings pages. The page gates itself
  (`canManageCustomFields`): a skeleton while the capabilities load, then a "not available" card when either
  key is off. No request is sent in that state.
- **Backend:** the real boundary. Every entity of the `attribute-definition` spec answers
  `403 feature_disabled` while the flag is off, and the spec's window grant authorizes every call. On top of
  that grant, a write (`POST`/`PUT`/`PATCH`/`DELETE`) to a definition (`attributeDefinition`) or a list option
  (`enumOption`) needs the same role rule as the page: System Administrator or a client admin role
  (`NeoAccessHelper.isAdminOrClientAdmin`); any other role gets `403 access_denied`
  (`ETGO_CustomFieldsAdminOnly`) on every NEO channel (ETP-6858); in `/sws/neo/batch` the whole batch rolls
  back. Reads and the values of a record (`attributeValue`, `?attrValues=true` on the record's window) are not
  affected. Classic datasource and `/ws/dal` writes get the same rule from the DAL observers of the definitions and
  options (ETP-6865): the save is refused with the same `ETGO_CustomFieldsAdminOnly` text, keyed on the session
  role even inside admin mode. Error shapes per channel: `com.etendoerp.go` `docs/product-attributes.md`.

---

## What this page should allow

- **Pick a window** in the left pane. The windows are the ones the backend accepts
  (`GET …/attributeDefinition?attributeTargets=true`, `CustomFieldTargets` in `com.etendoerp.go`) and the
  role can read. Each one is named and grouped **as the sidebar names and groups it** (`menu.json` label and
  group, translated with `useMenuLabel`), so the list reads *Ventas › Pedido*, never an AD window or table
  name. A window the sidebar does not list keeps the backend's AD window name under *Otras ventanas*. A
  badge shows how many **active** fields each window has. The panel header and the dialog name the window
  with its group (*Compras › Pedido*), since the sidebar names some windows alike in two groups.
- **Create a field** (*Nuevo campo*): a dialog with the name and the type chosen up front as four cards —
  Texto, Número, Fecha, Lista. A list edits its options inline (add with the button or Enter, rename,
  reorder with up/down, remove); it needs at least one option. The option key is derived from the label
  (`optionKey`) and never shown.
- **Edit a field**: name, type and, for a list, its options. A renamed option keeps its key, so existing
  values stay valid.
- **Order the fields** with the up/down arrows of each row (swaps the `sequenceNumber` of two neighbours).
  No drag and drop: the app has no house drag pattern for lists like this one.
- **Deactivate / reactivate**: a deactivated field stays in the list, dimmed, with an *Inactiva* badge and
  a *Reactivar* button; its values are kept.
- **Options of a field that is no longer a list.** The backend keeps a list's options when its type changes.
  The dialog loads them for every field it edits, so switching back to Lista shows them in the editor (the
  user can remove them) and the save diffs against them instead of creating colliding keys. A duplicate-key
  refusal on an option is shown as a translated message, never the database sentence.
- **Error messages.** A refusal with no message of its own shows the page's own sentence (fields or options
  could not be loaded, the request failed), not a bare "Error 500".
- **Type picker keyboard.** WAI-ARIA radio group (`nextOptionId`, shared with `ActionChoiceModal`): one tab
  stop (the checked card); the arrow keys move and select, wrapping, Home/End jump to the first/last; a locked
  type does not move.
- **Two fields with the same name** in one window are allowed (product decision pending); the page does
  not refuse them.
- **Edit errors.** While the options load, or if they failed to, Save is blocked only when the field is saved as
  a list (an error shows with *Reintentar*; saving against an empty list would recreate them). A text, number or
  date save is never held by the options. If a save fails partway, the dialog
  keeps the backend's message and reloads the field and its options from the backend, so the next save diffs
  against what is stored (no stale `updated`, no duplicated options). A response for a dialog that is no longer
  open is ignored. If that reload fails too (or the field is gone), the dialog closes and the save error
  moves to a toast. If creating a list field fails and its rollback fails too, a toast says the field may exist
  without all its options.
- **Delete / deactivate, driven by `valueCount`** (per definition on the `attributeDefinition` read, added
  by **ETP-6588**; the page reads it through `valueCountOf`/`hasValues` in `customFieldsApi.js`):

  | `valueCount` | Row | Menu | Delete dialog | Edit dialog |
  |---|---|---|---|---|
  | `> 0` | "· Con valor en N registros" | Editar, Desactivar/Reactivar — **no Eliminar** | — | type cards locked, hint "N registros ya tienen un valor…" |
  | `0` | — | Editar, Desactivar/Reactivar, Eliminar | plain: "Ningún registro tiene un valor…" | type cards open |
  | absent or unreadable | — | Editar, Desactivar/Reactivar, Eliminar | warns the values are deleted with the field and offers *Desactivar en su lugar* | type cards open; the backend's 422 is shown on save |

  ETP-6588 is merged, so the backend sends `valueCount` on every definition read; the third row is only a
  defensive fallback (`valueCountOf` answers `null` for anything that is not a non-negative number). The
  backend also refuses deleting a definition with values (422, `ETGO_CustomFieldDefinitionInUse`), which the
  page shows as it comes if a stale count lets the user try.
- **Mandatory (ETP-6693)**: each mandatory field shows an *Obligatorio* badge on its row (next to *Inactivo*); a *Obligatorio* switch on create and edit, with a hint that records already saved
  are not filled in automatically. The backend enforces it (record writes, clearing a value, completion) — see
  `com.etendoerp.go/docs/product-attributes.md` → *Mandatory fields*. The backend refuses a mandatory list
  without an active option, so `customFieldsApi.js` creates a mandatory list optional and marks it mandatory
  after its options (rolling the field back if that fails), the edit marks a list mandatory after saving its
  options, and `saveOptions` deletes removed options last so a mandatory list never drops to zero mid-save.
  Turning a mandatory text/number/date field into a list drops mandatory in the first update; if the options then
  fail, the page puts the type and mandatory back, and if that fails too it toasts that the field is no longer
  mandatory (`customFieldsMandatoryCleared`).
- **Code (ETP-6584)**: the edit dialog shows the field's code (`searchKey`, generated on create as
  `CF_<SLUG>_<base36>`) read-only, in a monospace input with a copy button and a hint that integrations use it
  (`customFieldsCode`, `customFieldsCodeHint`). It is the key of the field in the public API's `custom_fields`
  (`docs/public-api.md` §4.14) and never changes: Etendo refuses a code change (`ETGO_CustomFieldCodeLocked`).
  The create dialog does not show it (it does not exist yet); the user cannot choose it.

Explicitly **not** on this page (V1 scope):

- Scoping a field to a category or another subset of records: a field applies to every record of its window.
- Filling values on a record (the window's own Custom fields tab, below) and viewing, filtering or sorting
  records by their custom values (the grid, ETP-6591).

---

## Filling the values on a record (ETP-6590)

The values are not filled on this page. Each window opted in with `window.customFields` gets a **Campos
personalizados** / *Custom fields* tab in its record detail, next to Attachments
(`tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx`). What a user sees:

1. Define the fields here, for example *Nº de contrato* (Texto) and *Preferencia de entrega* (Lista) on
   **Ventas › Pedido**.
2. Open a saved sales order: the tab lists both fields, in this page's order. On a new, unsaved order the
   tab does not appear yet; it appears once the order is saved.
3. Type the values: **Guardar** / **Descartar** appear in the tab while it holds changes. The tab saves on its
   own (it is not the header's Save); leaving the record with unsaved values asks first.
4. Complete the order: the values become read-only, with a hint that the record no longer accepts changes.
   Reactivating it makes them editable again. Whether a record can still change is the backend's answer
   (the window's lock rule: `DOCUMENT` for documents, `PROCESSED` for payments and inventory windows, `NONE`
   for master data — `com.etendoerp.go` `docs/product-attributes.md`).
5. Deactivate every field of a window here: the tab disappears from that window's records.

The tab follows the same feature flag as this page (`capabilities.customFields`), but **not** the
administrator gate: any role that can read the window sees the values. Windows opted in today: the 25 listed in
`docs/decisions-reference.md` → *Custom fields*.

**This page offers only windows that show the tab (ETP-6592).** The backend accepts 28 windows
(`?attributeTargets=true`); the page keeps those whose generated contract opts into `window.customFields`
(`tools/app-shell/src/pages/custom-fields/customFieldWindows.js`, the same flag that adds the tab), so an
administrator cannot define a field nobody would see. `payment-term`, `return-from-customer` and `return-to-vendor`
are therefore not listed: the backend still accepts them, so fields defined there through the API keep working and
are read and written through the API only; the page does not list them either. Opting a window into
`window.customFields` makes it appear here with no other change.

### Manual roles and who can edit (ETP-6747)

The tab reads and writes through the record's own window, never through this page's `attribute-definition`
spec (whose window is Settings):

- Read: `GET /sws/neo/<spec>/<entity>/<id>?attrValues=true` (definitions in `response.customFields`, values in the
  row's `_customFields`, lock state in the row's `_customFieldsEditable`).
- Save: `PATCH` of the same URL carrying only `updated`, `_customFieldsVersion` and `_customFields` (the changed
  keys; `null` deletes a value), so the record's own fields are not touched.

So access follows the window. A **manual role** (a role whose window access is granted by hand and that does not
include Settings) that can open, say, Contacts or Sales Order reads and fills their custom fields; Settings ›
Custom fields stays closed to it, and the tab sends no request to `attribute-definition`.

What the user sees, by case:

| Case | Values | Hint |
|---|---|---|
| Draft document, or any record of a window without lock (`NONE`), role with read-write window access | editable; **Guardar** / **Descartar** while there are changes | none |
| Completed / processed record (`_customFieldsEditable: false`) | read-only, no Save | *"Este registro ya no admite cambios en sus campos personalizados."* / *"This record no longer accepts changes to its custom fields."* (`customFieldsTabLockedHint`) |
| Role with **read-only** access to the window | read-only, no Save | none: the record is not locked, the role just cannot write |

The read-only-access row is decided by the app, not by the backend: `_customFieldsEditable` reflects only the
window's lock rule, so a read-only role gets `true` on a draft. The tab combines it with the window's access
level (`editable = _customFieldsEditable === true && !accessReadOnly`); an answer without the flag is read-only.
Exact flag semantics: `com.etendoerp.go` `docs/product-attributes.md` → *the `attrValues` payload*.

**Where the tab is.** It is one more tab of the record's bottom tab strip. On windows with many tabs (Contacts,
for example) it may not fit and is folded into the strip's **Más** / **More** menu; picking it there brings it
into the strip's last slot (generic strip behaviour, `docs/ui-customization.md` → *The "More" overflow menu of
the Form View tab strip*).

**Concurrent edits.** The save carries the record's `updated` and the values' `_customFieldsVersion` as the tab
read them. If someone else saved the record (its header or its values) meanwhile, the backend refuses the save
as stale (409); the tab shows the toast and reads the record again. After that re-read (and after any re-read):

- a field whose stored value the other person changed shows **their** value, and the user's edit of that field
  is dropped (saving it would silently overwrite them);
- a field they did not change **keeps the user's edit**, ready to save again (typical when the stale came from a
  header edit only).

If the re-read finds the record locked, every draft is dropped.

**Text length (ETP-6747).** A text field accepts at most **2000 characters**, the length of the value column
(`ETGO_ATTR_RECORD_VALUE.VALUE_TEXT`). The input stops there (`maxLength`), and while a field is at the limit a
note under the form says so (*Has alcanzado el límite de 2000 caracteres en …*, the shared `fieldMaxLengthReached`
text). The limit lives in one SPA constant, `CUSTOM_FIELD_TEXT_MAX_LENGTH` (`customFieldsRecord.js`), because the
record answer does not carry it; the backend reads it from its model and refuses a longer value from any client
(the API, a batch, MCP) with 422 `invalid_value` (`ETGO_CustomFieldValueTooLong`), shown under the field as it
comes. Before ETP-6747 such a save answered a raw 500. Change the constant together with the column.

Known limitations of the tab (full list and reasons in `docs/decisions-reference.md` → *Custom fields* →
*Known limitations*): a text value of only spaces is cleared on save; a value whose list option was
deactivated afterwards shows the option's key instead of its label (pending a backend fix); the product
create popup opened from a line's product selector does not offer the tab. A mandatory field shows an asterisk;
the backend refuses a save that leaves it empty and completing the record while it is empty (ETP-6693), and the
tab shows that refusal as it comes.

---

## Seeing the values in the list (ETP-6591)

Each opted-in window's list can show its custom fields as columns:

1. Open the list (for example **Ventas › Pedido**) and open the column chooser: every active custom field of the
   window is there, **unticked**. The columns are hidden until the user turns them on.
2. Tick *Nº de contrato* and save the view: the column stays for that user on that window, like any other column.
3. Click its header to sort. Open *Filtros*: the custom fields are in the field list, with the operators of their
   type. A list field offers its options.
4. Custom fields combine with *Y* and with *O* like any other field (ETP-6828): *Campo X contiene A* **O** *Estado es B*
   lists the records that meet either one, and the filter can be saved as a preset and reapplied. A preset saved in
   *O* before ETP-6828 applied its custom-field condition with *Y*; it is now a real *O* and may list more records.
5. Deactivate the field here: its column and its filter disappear from the list. A saved view or preset that used it
   keeps working.

The columns follow the same capability as the tab and need the personal column views (`grid-column-views`). That
flag is still evaluated per person, so a user outside its ring sees the tab, and mandatory fields apply to them, but gets no custom-field columns,
filters or sort. The columns show
on every opted-in window's list, generated or custom (the custom ones forward the grid view to the table, which adds
the columns). Exception: **Tesorería › Cuentas financieras** shows and sorts them but does not offer them in its
filters, because that list filters with its own toolbar. With a custom-field filter active, the value dropdown of
any other column offers only the values left in the filtered list (ETP-6832), and the list totals (footer and
sidebar summary) cover only the filtered rows (ETP-6833). Full behaviour and the
accepted gap (print): `docs/decisions-reference.md` → *Custom fields* → *Grid columns*.

---

## Rules the page does not duplicate

Every business rule is the backend's, and its refusal is shown **as it comes** — already translated (NEO
`messageKeys` through `extractApiErrorMessage`) — in the dialog for a save, in a toast for a row action:

| Refusal | Message key (`neo_hints_*`) |
|---|---|
| The type (or window) of a field that already has values changed | `ETGO_CustomFieldTypeLocked` |
| An option that values use was removed or deactivated | `ETGO_CustomFieldOptionInUse` |
| The window does not accept custom fields | `ETGO_CustomFieldsWindowNotAllowed` |
| The type is not text, number, date or list | `ETGO_CustomFieldUnsupportedType` |

The dialog shows a static hint that the type cannot change once records have values; it does not check it.

---

## Requests

All through `useApiFetch(NEO_BASE)` (the app session, its headers and language); the helpers live in
`pages/custom-fields/customFieldsApi.js`.

| Action | Request |
|---|---|
| Windows | `GET /sws/neo/attribute-definition/attributeDefinition?attributeTargets=true` |
| Fields (all windows) | `GET …/attributeDefinition` — answers active and inactive rows; grouped by `spec` client-side |
| Options of a list | `GET …/enumOption?criteria={"fieldName":"attributeDefinition","operator":"equals","value":"<id>"}` (a bare `?attributeDefinition=<id>` is ignored by the datasource and returns every option) |
| Create | `POST …/attributeDefinition` (`searchKey`, `name`, `spec`, `dataType`, `sequenceNumber`), then one `POST …/enumOption` per option |
| Edit / reorder / (de)activate | `PUT …/attributeDefinition/<id>` with `updated` |
| Options | `POST`/`PUT`/`DELETE …/enumOption[/<id>]` for the added, changed and removed ones |
| Delete | `DELETE …/attributeDefinition/<id>` |

The record tab does not use this spec: it goes through the record's window (`GET /sws/neo/<spec>/<entity>/<id>?attrValues=true`,
saved with a `PATCH` of the same URL carrying only `updated`, `_customFieldsVersion` and `_customFields`), so its access
follows that window (ETP-6747).

Reordering is two `PUT`s (no bulk endpoint); the page reloads after every write, so a half-applied swap is
shown as the backend holds it, never as the page wished it. Creating a list is one `POST` for the field
plus one per option; when an option is refused the new field is deleted again, so a retry leaves no
duplicate.

---

## Open gaps

- **Roles without the Settings tab.** A manually configured role may lack the tab this page needs: ETP-6747.
  The public API does not depend on it (it reads the definitions from each resource's own window).
- **List limits.** The page reads at most 1000 definitions (all windows) and 500 options per field in one
  request each; beyond that the extra rows are not shown.

---

## Files

| File | Role |
|---|---|
| `tools/app-shell/src/pages/CustomFieldsSettingsPage.jsx` | page, gate, two-pane layout, row actions |
| `tools/app-shell/src/pages/custom-fields/CustomFieldDialog.jsx` | create/edit dialog, type cards, options editor |
| `tools/app-shell/src/pages/custom-fields/customFieldsApi.js` | requests and their pure helpers (keys, order) |
| `tools/app-shell/src/pages/custom-fields/customFieldTargets.js` | window list: sidebar labels and groups |
| `tools/app-shell/src/lib/capabilityVisibility.js` | `CUSTOM_FIELDS_CAPABILITY`, list form of `capability` |

Feature debt and the flag: `flags-registry.json` → `custom-fields`.

---

## Verification

1. With the flag off (or a non-admin role): no *Campos personalizados* entry in Settings; `/custom-fields`
   shows the "not available" card and sends no request to `attribute-definition`.
2. With the flag on and an admin: the windows are grouped like the sidebar, with readable names.
3. Create one field of each type; a list with three options. The window's badge counts them.
4. Edit the list: rename an option, reorder, add one. Reopen: the order and labels persist.
5. Move a field up and down; reload: the order persists.
6. Deactivate a field: it stays dimmed with *Reactivar*; the badge drops by one. Reactivate it.
7. Delete a field with no values: the dialog says no record has a value. Give a list field a value (from the
   window's Custom fields tab, or the API): the row shows "Con valor en N registros", its menu has no *Eliminar* and the type cards
   are locked. Remove the used option: the backend's translated refusal (`ETGO_CustomFieldOptionInUse`) is
   shown in the dialog.
8. Log in as a manual role that reaches Contacts and Sales Order (read-write) but not Settings: a contact's
   Custom fields tab (from **Más** / **More** if it does not fit) saves a value that survives a reload, and the
   network shows no `attribute-definition` request; a completed sales order shows the values read-only with the
   locked hint. Automated by `e2e/tests/flows/sales/custom-fields-manual-role.integration.spec.js`
   (`docs/e2e-testing-guide.md` → *Custom Fields — the `@custom-fields` integration specs*).
9. With a role whose access to the window is read-only, open a draft: the values are read-only and no hint
   is shown.
10. Open the same record in two sessions, change a field in one and save, then change a different field in the
    other and save: the second save is refused as stale, the tab re-reads, the first session's value appears
    and the second session's edit of the other field is still there to save again.
