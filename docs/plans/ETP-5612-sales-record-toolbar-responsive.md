# ETP-5612 (Part B) — Responsive record toolbar for Sales documents

Status: PLAN (no production code yet) · Branch: `feature/ETP-5612` (functional) + a sibling
`feature/ETP-5612` in `schema_forge_core` for the generator half.

Scope: the record (form view) toolbar of `sales-quotation`, `sales-order`, `goods-shipment`,
`sales-invoice`, `return-material-receipt`. Every other window keeps today's toolbar byte for byte
(CP-17: Purchase invoice / Purchase order at 1280×720 unchanged).

Design source: Figma "Facturas de venta Responsive" (node 2870-16593), frames 1280×721 and
"Hover Otros estados" (local copies: `figma-toolbar-1280.png`, `figma-hover-otros-estados.png`,
`figma-specs.md`).

Decisions already taken (not reopened here):

- Above 1280 px: at most 5 buttons (Isa QA pass 1, CP-09; supersedes "no cap").
- At a viewport ≤ 1280 px: at most 4 buttons = primary + up to 3 secondary. The ⋮ kebab does not
  count. The payment indicator ("Pendiente · {importe}") is always visible and does not count.
- Space measurement is an additional safety net: if 4 still do not fit, more actions go to ⋮.
- Left status badges, at any width: when they do not fit, 2 badges + a "+N" pill; hovering +N opens
  the "Otros estados" panel (no click, not selectable, closes on mouse leave). All fit → no +N.

---

## 1. Findings

### 1.1 Where the toolbar is built (functional repo)

`tools/app-shell/src/components/contract-ui/DetailView.jsx` (3,410 lines on `origin/develop`):

| Lines | Element |
|---|---|
| 1993 | toolbar row `<div className={getLinesToolbarClassName()}>` (flex, justify-between) |
| 1994–2025 | LEFT group `<div className="flex items-center gap-2">` |
| 1995–1999 | `DetailCancelButton` |
| 2000–2006 | `DocumentStatusPill` for `statusField` |
| 2007–2009 | `extraBadges` → `renderStatusPillBadge` (1814–1823, a `DocumentStatusPill`) / `renderLegacyBadge` (1824–1841, a `Badge`) |
| 2010–2024 | `topbarExtra` slot (opaque component) |
| 2027–2190 | RIGHT group `<div className="flex items-center gap-2 min-w-0">` |
| 2031–2040 | send/preview icon button (`action-document-preview`) |
| 2042–2051 | print icon button (`action-document-print`) |
| 2053–2070 | `DetailDeleteButton` |
| 2072 | `renderExtraActionButtons(extraActions, …)` (helper in `detailViewHelpers.jsx:1323`) |
| 2074 | `topbarSecondary` slot via `renderSlotAction` (1969–1985) |
| 2076–2091 | `DetailMoreActionsMenu` (⋮) |
| 2093–2094 | save actions when `saveActionsFirst` |
| 2096–2150 | header process buttons (`p.style === 'positive'` = primary) |
| 2156–2177 | detail-entity process buttons (only with a selected line) |
| 2179–2180 | save actions (`renderSaveActions`, `saveActions.jsx`: `action-save`, `action-save-draft`, `action-complete`, `DraftModeConfirmButton`) |
| 2189 | `topbarRight` slot via `renderSlotAction` |

`DetailMoreActionsMenu.jsx`: returns `null` when there is nothing to show (line 94); the menu body
is a hand-rolled absolute panel (183–276) listing `menuActions` then `customMenuContent`.

### 1.2 The generator (core repo — `schema_forge_core`)

DetailView props are emitted from `decisions.json → window.*` through a **whitelist**, so a new key
needs a core change (there is no generic passthrough; the `window` prop DetailView receives is only
`windowMeta` `{category,name,id}` from the generated `index.jsx`):

- `cli/src/resolve-curated.js:1155–1181` `WINDOW_BOOLEAN_TRUE_PROPS`, `:1195–1216` `WINDOW_KEY_ORDER`.
- `cli/src/generate-frontend.js:2405–2430` reads `windowConfig.*`, `:2538–2560` builds the prop
  fragments, `:2890` interpolates them into `<DetailView …>`.
- `schemas/contract.schema.json` → `frontendContract.window` is `additionalProperties: true`; the
  validator has no unknown-window-key rule. `push-to-neo.js` / `neo-writer.js` do not read UI-only
  window keys (no `salesTheme`/`toolbarButtonSize` there) → nothing reaches NEO.
- The functional repo pins `@etendo-ai/{app-shell-core,schema-forge-cli,schema-forge-core}` at
  `0.3.139` (root `package.json:20–22`, `tools/app-shell/package.json:25`).

### 1.3 What each Sales window actually renders in the toolbar

The decisions-declared `topbarRight` is shadowed in some windows by the hand-built wrapper in
`tools/app-shell/src/windows/custom/<w>/index.jsx`, which also supplies `topbarSecondary`:

| Window | topbarSecondary (wrapper) | topbarRight (effective) | topbarExtra (left) |
|---|---|---|---|
| sales-quotation | `QuotationSecondaryActions` (copy link, clone, send) | `QuotationTopbarActions` — **modals only, renders no button** (`artifacts/sales-quotation/custom/QuotationTopbarActions.jsx:63–121`) | — |
| sales-order | `OrderCreateInvoiceSecondaryActions` | `OrderCreateInvoice` → "Gestionar documentos" `sales-order-manage-docs` (`OrderCreateInvoice.jsx:310–321`) + modals | `OrderDraftChips` (2 × `ProgressFieldBadge`) |
| goods-shipment | `GoodsShipmentSecondaryActions` | `GoodsShipmentActions` → return wizard (outline, `:385`) + create invoice (dark primary, `:402`) + modals | `GoodsShipmentBillingBadge` |
| sales-invoice | `SalesInvoiceSecondaryActions` (copy, clone, send) | `SalesInvoiceTopbar` (wrapper, `index.jsx:258`) → `FollowUpDocumentButton` "Gestionar envío" + `InvoiceTopbarExtra` (payment badge `payment-status-badge`, `InvoiceTopbarExtra.jsx:292–306 / 362–377 / 384–399`, + Send/Payments modals) | `InvoiceDeliveryBadge`; plus `extraBadges` `posted` statusPill |
| return-material-receipt | `ReturnMaterialReceiptSecondaryActions` | `ConfirmWithCreditButton` → `ConfirmWithCreditButtonBase` "Crear factura rectificativa" `action-create-return-invoice` (`shared/ConfirmWithCreditButtonBase.jsx:95`) + modals | `ReturnMaterialReceiptInvoicedBadge` |

Key observations:

1. **Slot components host their modals next to their trigger button.** `InvoiceTopbarExtra` hosts
   the Send modal that `SalesInvoiceSecondaryActions` opens via a window event; `OrderCreateInvoice`,
   `GoodsShipmentActions`, `ConfirmWithCreditButtonBase` all render modals as siblings of the
   button. Therefore a slot can never be unmounted (or rendered elsewhere) when its button overflows
   — only the trigger may be hidden.
2. **Every left badge in the 5 windows is a `DocumentStatusPill`** — the status pill, the
   `statusPill` extraBadges, and `ProgressFieldBadge` (`windows/custom/shared/ProgressFieldBadge.jsx`
   renders a `DocumentStatusPill`). No legacy `Badge` in these 5.
3. The Figma "SII · Enviada" badge does not exist in the code today. Building it is content, out of
   scope; the +N logic just counts whatever pills render.
4. The design's right-group order (⋮, Guardar, Gestionar envío, Pendiente) matches today's DOM order
   once the utility group (print/send icon, delete, copy link, clone, send) has moved into ⋮.

### 1.4 Shared components also used outside the 5 windows (must stay unchanged there)

| Component | Other users |
|---|---|
| `DocumentSecondaryActions` | purchase-order, purchase-invoice, goods-receipt, return-to-vendor-shipment, … |
| `FollowUpDocumentButton` | purchase-invoice (`PurchaseInvoiceTopbar.jsx`) |
| `ConfirmWithCreditButtonBase` | return-to-vendor-shipment |
| `ProgressFieldBadge` | goods-receipt / purchase-order draft chips, purchase-invoice receipt badge |
| `DocumentStatusPill` | lists, grids, every DetailView, embedded status pill |
| `DetailMoreActionsMenu`, `saveActions.jsx`, `DetailDeleteButton`, `detailViewHelpers.renderExtraActionButtons` | every DetailView |
| topbar slots on non-Sales windows | contacts, goods-receipt, payment-in/out, return-to-vendor-shipment, remittance, purchase-order, purchase-invoice, user, calendar |

### 1.5 Reusable precedent

- `DetailTabStrip.jsx:64–86` + `useFittingTabCount.js` + `detailTabStripLayout.js`: invisible
  natural-width probe, pure layout function, `ResizeObserver`, jsdom fallback when geometry is unknown.
- `useListToolbarTabsFit.js`: same idea for the list toolbar.
- `@radix-ui/react-tooltip` and `@radix-ui/react-popover` are both installed (core
  `components/ui/tooltip.jsx` exports `Tooltip, TooltipTrigger, TooltipContent, TooltipProvider`).
  No HoverCard; none needed.
- Test setup (`src/test/setup.js:40`) stubs `ResizeObserver`; jsdom has no layout and no
  `window.matchMedia`.

### 1.6 Part A (list toolbar 56 px / 8 px)

`ListView.jsx:558–559` already defaults to `listbarPaddingX='px-2'`, `listbarPaddingY='py-2'`, and the
segmented selector (`SegmentedTabs.jsx:19`) is `h-10`. The in-flight guard
`windows/custom/__tests__/listToolbarInheritsGenericPadding.vitest.js` covers the 5 Sales windows.
Part B needs nothing from Part A and this plan does not touch that test. The only Part A follow-up I
see is a live box-model check of CP-01..CP-08 (QA), no code.

---

## 2. Design: how actions and badges become descriptors

### 2.1 Chosen: in-place registration ("wrap the trigger, not the host")

A context provider sits around the toolbar **only when the window opts in**. Inside it:

- **Actions**: each overflowable trigger is wrapped where it is rendered:
  ```jsx
  <ToolbarAction id="clone" kind="secondary" label={ui('cloneOrderBtn')} icon={CopyIcon}
                 onSelect={openClone} disabled={…} title={…} destructive={false}>
    <CloneButton onClick={openClone} … />
  </ToolbarAction>
  ```
  `kind`: `primary` (pinned, counts toward the 4), `secondary` (overflowable, counts), `indicator`
  (pinned, does not count — the payment badge). `onSelect` is **the same handler variable** the
  button uses, so ⋮ runs exactly the same code path (CP-12).
- **Badges**: `DocumentStatusPill` registers itself when rendered inside the badge group (one hook
  call in `DocumentStatusPill.jsx`). That covers the status pill, `statusPill` extraBadges and every
  `ProgressFieldBadge` in opaque `topbarExtra` slots with **zero per-window edits**. Anything that is
  not a `DocumentStatusPill` can opt in with an explicit `<ToolbarBadge>` wrapper (used for the legacy
  `Badge`, for completeness).
- **Without the provider every wrapper is a pass-through** (`return children`): no extra DOM node,
  no hook side effect. That is what keeps Purchase, goods-receipt, return-to-vendor-shipment, lists,
  grids… unchanged even though they share these components.
- **Overflowed items stay mounted.** The wrapper switches its own box to
  `position:absolute; visibility:hidden; pointer-events:none` + `inert` + `aria-hidden` instead of
  unmounting. Consequences: the slot's modals keep living (observation 1.3.1); the hidden item keeps a
  measurable `offsetWidth`, so natural widths are always known without a second probe row and
  without a measure→hide→measure loop.
- **Order comes from the DOM**, not from manual numbers: the provider sorts registered elements with
  `compareDocumentPosition`. Left-to-right on the toolbar = top-to-bottom in ⋮ (CP-15) by
  construction, whatever slot an action came from.

### 2.2 Alternatives rejected

| Alternative | Why not |
|---|---|
| **A. Slots export a declarative `actions` array; DetailView renders every button from descriptors** | Each slot would have to split "button" from "modal host" and expose state setters upward (Send modal opened by a sibling slot, payments modal, wizard…). Rewrites 5 windows + 4 shared components, changes their DOM for every non-Sales window too, and DetailView would grow. High regression surface for a visual feature. |
| **B. Render-mode prop (`renderAs="button"|"menuItem"`) on each slot** | The slot must be rendered twice (toolbar + menu) → modal state and data fetches duplicated (InvoiceTopbarExtra fetches installments), or lifted. Same rewrite cost as A. |
| **C. DOM-only: measure the right group's children and `.click()` the hidden original from ⋮** | No labels/icons available for the menu (most utility buttons are icon-only), ordering/kind cannot be inferred, `inert` vs programmatic click is browser-dependent, React would fight imperative style changes. Fragile. |
| **D. CSS-only (`flex-wrap`/`overflow:hidden`)** | Cannot move actions into ⋮; just hides or wraps them. Fails CP-10/12. |
| **E. Clone the badge DOM (`cloneNode`) into the hover panel** | Works visually but bypasses React (i18n/theme updates, testids). Re-rendering the same React element in the panel is just as cheap. |

---

## 3. Component / hook breakdown (all in the functional repo unless noted)

New folder `tools/app-shell/src/components/contract-ui/record-toolbar/`:

| File | Responsibility |
|---|---|
| `recordToolbarLayout.js` | **Pure** `computeRecordToolbarLayout({ rowWidth, gap, cancelWidth, badges, actions, kebabWidth, kebabAlwaysShown, capActive, maxButtons=4, minBadges=2, plusPillWidth })` → `{ hiddenActionIds, hiddenBadgeIds }`. Node-testable, mirrors `detailTabStripLayout.js`. Exports `RECORD_TOOLBAR_BREAKPOINT = 1280`, `MAX_BUTTONS_AT_BREAKPOINT = 4`, `VISIBLE_BADGES_WHEN_COLLAPSED = 2`. |
| `RecordToolbarContext.js` | Two contexts (actions, badges) + `useToolbarActionSlot(descriptor, ref)`, `useToolbarBadgeSlot(ref, render)`, `useRecordToolbarOverflow()` (overflowed descriptors for the kebab). Registry = `useRef(Map)`; re-render only on add/remove/visibility change; latest descriptor read from the ref so changing closures never trigger renders. |
| `useRecordToolbarLayout.js` | `ResizeObserver` on row + groups, `useMediaQuery('(max-width: 1280px)')`, runs the pure function in `useLayoutEffect`, `setState` only when the hidden-id sets change (no loop). Geometry unknown (`clientWidth === 0`, jsdom) → nothing hidden. |
| `RecordToolbarRow.jsx` | Replaces the row `<div>` at DetailView:1993. `enabled=false` → renders exactly `<div className={className}>{children}</div>` (today's markup). `enabled=true` → provides contexts, owns the layout hook. |
| `RecordToolbarBadges.jsx` | Replaces the left group `<div>` (1994). When enabled: `relative`, renders the `+N` pill after the visible badges, hosts `OtherStatusesPanel`. |
| `RecordToolbarActions.jsx` | Replaces the right group `<div>` (2027). When enabled: `relative`, provides the action registry scope. |
| `ToolbarAction.jsx` | Wrapper for one action trigger (see 2.1). Pass-through without provider. |
| `ToolbarBadge.jsx` | Explicit wrapper for non-pill badges. Pass-through without provider. |
| `OtherStatusesPanel.jsx` | +N pill + Radix Tooltip panel (§6). |

Also:

| File | Change |
|---|---|
| `tools/app-shell/src/hooks/useMediaQuery.js` (new) | Guarded `matchMedia` hook (no `matchMedia` → `false`). Generic; candidate for `move-to-core` later, not now. |
| `contract-ui/DocumentStatusPill.jsx` | One `useToolbarBadgeSlot` call; no-op outside the badge group. |
| `contract-ui/DetailMoreActionsMenu.jsx` | Reads `useRecordToolbarOverflow()`; renders the ⋮ when there are overflowed actions even if `menuActions`/`customMenuContent` are empty (today it returns `null`, line 94); lists overflowed actions first (§5.4). Wrapped in `ToolbarAction`? No — the kebab is never counted nor hidden. |
| `contract-ui/DetailDeleteButton.jsx` | Wrap in `ToolbarAction id="delete" kind="secondary" destructive`. |
| `contract-ui/saveActions.jsx` | Wrap Save / Save-draft (`secondary`) and Confirm / Complete / `DraftModeConfirmButton` (`primary`) — `disabled` and `title` copied from the existing `GateTooltip`/`Button` props so a gated action is a disabled menu item with the same reason. |
| `contract-ui/detailViewHelpers.jsx` (`renderExtraActionButtons`) | Wrap each extra action (`secondary`). |
| `contract-ui/DetailDocumentButton.jsx` (new, extracted from DetailView 2031–2051) | Send/preview and print icon buttons, wrapped (`secondary`). |
| `contract-ui/DetailProcessButtons.jsx` (new, extracted from DetailView 2096–2177) | Header + detail process buttons; `positive` → `primary`, else `secondary`. |
| `components/follow-up-documents/FollowUpDocumentButton.jsx` | Wrap the button (`primary`). |
| `windows/custom/shared/DocumentSecondaryActions.jsx` | Wrap copy link / clone / send (`secondary`). |
| `windows/custom/shared/ConfirmWithCreditButtonBase.jsx` | Wrap `action-create-return-invoice` (`primary`). |
| `artifacts/sales-order/custom/OrderCreateInvoice.jsx` | Wrap `sales-order-manage-docs` (`primary`). |
| `artifacts/goods-shipment/custom/GoodsShipmentActions.jsx` | Wrap return wizard (`secondary`) and create invoice (`primary`). |
| `artifacts/sales-invoice/custom/InvoiceTopbarExtra.jsx` | Wrap every `payment-status-badge` variant + "Aplicada" + loading placeholder as `kind="indicator"` (§4). |

**Core repo (`schema_forge_core`)** — only the opt-in plumbing (§4). No React moves to core.

### 3.1 DetailView must not grow (`.claude/hooks/check-detailview-growth.mjs`)

Net effect on `DetailView.jsx` is negative:

- Row + 2 group `<div>`s → `RecordToolbarRow` / `RecordToolbarBadges` / `RecordToolbarActions`
  (1:1 line swap, +1 prop line for `enabled={recordToolbarOverflow}` and +1 destructured prop).
- Print/preview block (≈21 lines) → `<DetailDocumentButton …/>` (≈8 lines).
- Header + detail process buttons (≈80 lines) → `<DetailProcessButtons …/>` (≈12 lines).
- Badge/action wrapping happens in the child components, not in DetailView.

Follow the `extract-hotspot-component` skill for the two extractions: Gate 0 (HEAD/line count +
collision check against other branches touching 2027–2190), Gate 2 (Class C inventory: grep the
`__tests__` that `readFileSync('DetailView.jsx')` and pin `p.style === 'positive'`,
`action-document-print`, `Button__detail-process`, `ETP-4542` comments, …; repoint only, declared
and counted), and `innocuous-check` for the verbatim-move proof. The extraction is a separate commit
before the feature commits so the behaviour-preserving step is reviewable on its own.

---

## 4. Opt-in key and generator change

### 4.1 `decisions.json`

```json
"window": { "recordToolbarOverflow": true }
```

Boolean, default absent/false. Behaviour constants (1280 px, 4 buttons, 2 badges) live in
`recordToolbarLayout.js`, not in decisions — they are product decisions for the whole feature, not
per-window tuning (YAGNI; an object form can be introduced later without breaking `true`).

Set it in the 5 Sales `artifacts/<w>/decisions.json`. Do **not** reuse `salesTheme`: it is absent on
`return-material-receipt` and means something else (button colours).

### 4.2 Core (`schema_forge_core`, own branch + PR)

1. `cli/src/resolve-curated.js`: add `'recordToolbarOverflow'` to `WINDOW_BOOLEAN_TRUE_PROPS` and to
   `WINDOW_KEY_ORDER` (next to `toolbarButtonSize`).
2. `cli/src/generate-frontend.js`: `const recordToolbarOverflow = windowConfig.recordToolbarOverflow ?? false;`
   + `fragmentIf(recordToolbarOverflow, '\n        recordToolbarOverflow')` + interpolate in the
   `<DetailView>` prop list (`:2890`) next to `toolbarButtonSizeProp`.
3. Tests in `cli/test/resolve-curated.test.js` and the generate-frontend test that covers
   `toolbarButtonSize`/`noHeaderBorder` (extend, do not create).
4. Publish; note the new version `0.3.N`.

### 4.3 Functional

1. Bump `@etendo-ai/*` to the published `0.3.N` in root `package.json`, `tools/app-shell/package.json`
   and the lockfile (`npm ci` at the worktree root; `ETENDO_GRADLE_PROPERTIES` before regen).
   During development: `make regen … LOCAL_CORE=1` / `make dev-local-core` against the core branch.
2. DetailView: accept `recordToolbarOverflow = false` and pass it as `enabled`.
3. `make regen ONLY=sales-quotation,sales-order,goods-shipment,sales-invoice,return-material-receipt SKIP_EXTRACT=1`.
   Expected diff per window: `contract.json` gains `window.recordToolbarOverflow: true`;
   `generated/web/<w>/HeaderPage.jsx` (or `<Name>Page.jsx`) gains one `recordToolbarOverflow` prop
   line. Any other generated drift comes from the version bump — report it, do not hand-edit.
4. `npx sf-validate-pipeline --scope=<each window>` → 0 violations.
5. No `PUSH_TO_NEO`, no `export.database`: nothing reaches NEO (§1.2).

---

## 5. Overflow algorithm (right group)

### 5.1 Inputs (measured every layout pass)

- `rowWidth` = toolbar row content width (minus padding); `gap` = 8 px (Figma / `gap-2`).
- `cancelWidth`, each badge width, `plusPillWidth` (from a hidden "+9" probe pill, like the tab
  strip's "More" probe).
- Each action `{ id, kind, width, domIndex }`; `kebabWidth` = the ⋮ box, or `sqBtnSize` (40 px) when
  it is not currently rendered; `kebabAlwaysShown` = it has its own menu items.

### 5.2 Steps

```
1. visible = all actions in DOM order.
2. candidates = secondary actions, ordered for removal (see 5.3).
3. If capActive (viewport ≤ 1280):
     while count(visible primary+secondary) > 4 and candidates: hide next candidate.
4. Space net (only when capActive — "above 1280 no change", see Q2):
     leftMin = cancel + first 2 badges + (+N pill if badges > 2) + gaps
     rightW  = Σ visible widths + gaps + (kebab if kebabAlwaysShown or anything hidden)
     while leftMin + gap + rightW > rowWidth and candidates: hide next candidate.
5. Badges (any width):
     leftAvail = rowWidth − rightW − gap
     if cancel + Σ all badges + gaps ≤ leftAvail → show all
     else → show first 2 in DOM order, hide the rest, show +N (N = hidden count).
6. Geometry unknown (rowWidth 0) → hide nothing (jsdom, first paint before fonts settle is still
   re-measured by ResizeObserver).
```

Primaries and indicators are never hidden. If they alone do not fit (should not happen at 1280×720
with the current labels), nothing overlaps: the right group keeps `min-w-0`, the left group yields
(badges collapse) — documented as the limit of the guarantee.

Stability: hidden items keep their natural width (they are only `visibility:hidden`), so the input
does not depend on the previous output; the layout is a pure function of widths → no oscillation.
`setState` only when the id sets change.

### 5.3 Removal order — needs confirmation (Q1)

The brief says "taken from the right first, keeping left-to-right visual order". Figma (sales
invoice CO at 1280) shows the **utility icons left of ⋮ gone and "Guardar" kept**. Taken literally,
right-first would hide Guardar/process buttons (right of ⋮) before the utility icons. Proposal that
satisfies both the text and the Figma:

- Tier 1 (removed first): secondaries **left of ⋮** (print/send icon, delete, extra actions,
  copy link, clone, send), right-to-left.
- Tier 2: secondaries **right of ⋮** (Save, non-positive processes, return wizard), right-to-left.
- Never: primary, indicator.

Tier is derived from DOM position relative to the ⋮ element, so no per-window configuration.

Note that the cap alone does not reproduce the Figma for the sales-invoice CO case: there are 6
buttons (send icon, copy link, clone, send, Guardar, Gestionar envío), the cap hides 2 (send,
clone), leaving send icon + copy link + Guardar + Gestionar envío. The Figma shows only Guardar +
Gestionar envío. Either the Figma is illustrative or icon-only utility buttons are meant to always
go to ⋮ at ≤ 1280 — see Q1.

### 5.4 Inside ⋮

- Overflowed actions first, in DOM order (= toolbar left-to-right), then a separator, then the
  existing `menuActions` and `customMenuContent` (Q3).
- Item = icon + label; `destructive` → red (delete); `disabled` + `title` from the descriptor (Save
  gated by required fields shows the same reason); `data-testid="menu-overflow-<id>"`.
- Click → close menu, then `descriptor.onSelect()`. Because the trigger's host stays mounted, the
  modal it opens is the same instance as from the visible button.
- Copy link: the visible button gives inline "copied" feedback; from ⋮ the item must give a toast
  (check `CopyRecordLinkButton` and reuse its message key) — part of CP-12.

---

## 6. "+N" pill and "Otros estados" panel

- Pill: Figma — h-28, `px-2 py-1`, gap 2, bg `#F3F5F9`, radius 360, Plus 14 px `#81848F`, label
  text-sm `#40465C` showing N. Use theme tokens where they exist (`--muted`, `--muted-foreground`);
  no new raw hex unless the design system lacks the token.
- Panel: **Radix Tooltip** (installed, core `tooltip.jsx`), not Popover. Rationale: the panel is
  non-interactive information shown on hover/focus — exactly the WAI-ARIA tooltip pattern
  (`role="tooltip"`, `aria-describedby`). Radix Tooltip already opens on pointer hover and keyboard
  focus, closes on pointer leave, blur and Escape. Popover is a click-opened dialog and would need
  hand-wired hover handlers. No new dependency.
  - `delayDuration={0}`, `disableHoverableContent` (closes as soon as the cursor leaves +N, per
    "closes on mouse leave"), `side="bottom" align="start"`, wrapped in a local `TooltipProvider`.
  - Content styling per Figma: white, radius 8, `py-2`, gap 8, the multi-layer shadow already used by
    the ⋮ panel (`DetailMoreActionsMenu.jsx:212–213`) — reuse that constant instead of copying it.
  - Heading "Otros estados" (`ui('otherStatuses')`), text-xs, muted.
  - Rows: each hidden badge rendered again via its registered `render()` inside a badge scope set to
    `null` (so it does not re-register), `select-none`, no hover background, no click handler.
- Keyboard: the pill is a `<button type="button">` in the tab order (keyboard users must be able to
  read the hidden statuses), `aria-label={ui('moreStatusesCount', { count })}`; focus opens the
  panel, Escape/blur closes it.
- Touch: Radix Tooltip does not open on tap. Out of scope (desktop ≥ 1280); noted as a risk.
- `data-testid`: `record-toolbar-more-statuses` (pill), `record-toolbar-other-statuses` (panel),
  `record-toolbar-other-statuses-item-<n>` (rows).

---

## 7. Per-window migration

No window-specific code in shared components; the only per-window edits are wrapping triggers that
live in window-owned files.

| Window | Right group descriptors (DOM order) | Left badges |
|---|---|---|
| sales-quotation | print/send icon (s), delete (s, DR), copy link (s), clone (s), send (s), ⋮, Save (s), Confirm / Enviar a evaluación (p, draftMode) | status |
| sales-order | utility (s)…, ⋮, Save (s), Confirm (p, DR), Gestionar documentos (p, CO) | status, entregado %, facturado % |
| goods-shipment | utility (s)…, ⋮, Save (s), Confirm (p, DR), Devolución (s), Crear factura (p) | status, facturado % |
| sales-invoice | utility (s)…, ⋮, Save (s), Confirm (p, DR), Gestionar envío (p), **payment badge (indicator)** | status, contabilizado (capability-gated), entregado % |
| return-material-receipt | utility (s)…, ⋮, Save (s), Confirm (p, DR), Crear factura rectificativa (p) | status, facturado % |

(s) = secondary, (p) = primary. Exact presence depends on status; the table is for test planning.

**Payment indicator classification.** `InvoiceTopbarExtra` renders, depending on state:
`payment-status-badge` (pending / partial / overdue / remitted / paid, and the credit "Saldo a
favor"), the green "Aplicada" span, or a "Cargando" placeholder. All variants are wrapped as
`kind="indicator"`: pinned, never counted, never moved to ⋮. The brief only names "Pendiente", but
the same element shows the other payment states; treating them differently would make the toolbar
jump when the state changes (Q4 to confirm). The Send modal host in the same component is untouched.

`QuotationTopbarActions` renders no button → no change. `SalesInvoiceTopbar` needs no change
(`FollowUpDocumentButton` is wrapped at its own file).

---

## 8. i18n

New `genericLabels` keys in **both** `tools/app-shell/src/locales/en_US.json` and `es_ES.json`:

| Key | en_US | es_ES |
|---|---|---|
| `otherStatuses` | Other statuses | Otros estados |
| `moreStatusesCount` | {count} more statuses | {count} estados más |

Menu labels for overflowed icon-only actions reuse existing keys: `print`, `sendPreview`, `delete`,
`copyLink`, `cloneOrderBtn`, `save`, and the send label used by `SendDocumentButton`. Labelled buttons
reuse the label they already render (`tMenu(resolveProcessLabel(p))`, `buttonLabel`, …). Check
`genericLabels` for an existing equivalent before adding either key.

---

## 9. Regeneration list

`make regen ONLY=sales-quotation,sales-order,goods-shipment,sales-invoice,return-material-receipt SKIP_EXTRACT=1`
after the core bump. No other window is regenerated for this feature (if the bump forces it, list
the extra windows in the PR). Update each `docs/generated-custom-windows/<w>.md` toolbar section in
the same change.

---

## 10. Documentation (same PR)

- `docs/decisions-reference.md`: `window.recordToolbarOverflow` (type, default, behaviour, the 3
  constants, which components participate).
- `docs/ui-customization.md`: "Responsive record toolbar" — how a slot author makes a button
  overflowable (`ToolbarAction` + `kind`), that only the trigger is wrapped (never the modal host),
  that `DocumentStatusPill` registers automatically and `ToolbarBadge` covers anything else.
- `docs/generated-custom-windows/{5 windows}.md`.
- Core: no doc in core beyond the changelog; the canonical doc is this repo's `decisions-reference.md`.

---

## 11. Test plan (all written by `tester-functional`; developer writes none — this is a feature)

Reuse-first: `make find-tests FILE=<path>` per unit; extend `DetailMoreActionsMenu.*.vitest.jsx`,
`DocumentStatusPill.vitest.jsx`, `useFittingTabCount.vitest.jsx`-style files where they exist.
Minimal, table-driven, no constant-only asserts, no folder-wide diagnostic runs.

| CP | Unit / kind | What is guarded |
|---|---|---|
| CP-09 | Playwright mocked, sales-invoice CO at 1440×900 | No +N when badges fit, no action in ⋮, all buttons visible (= today). |
| CP-10 | Pure `recordToolbarLayout.js` (node, table-driven) + Playwright at 1280×720 | Cap: ≤ 4 primary+secondary, indicator excluded, ⋮ excluded; space net hides more when widths do not fit; primaries never hidden; bounding boxes of toolbar children do not intersect and stay inside the row. |
| CP-11 | Vitest `OtherStatusesPanel` + Playwright hover | Hover/focus opens, pointer-leave/blur/Escape closes, rows have no click handler / role option, heading text from i18n. |
| CP-12 | Vitest `DetailMoreActionsMenu` with a provider + Playwright | Each overflowed item calls the same handler (spy shared by button and item); disabled + title propagate (gated Save); destructive style for delete; the modal opened from ⋮ is the slot's (e.g. clone modal, Gestionar envío modal). |
| CP-13 | Pure function + Vitest | All badges fit → no +N, nothing hidden. |
| CP-14 | Pure function (width sweep) + Playwright resize 1440→1280 | +N appears exactly at the first width where they stop fitting; 2 visible; N = hidden count. |
| CP-15 | Pure function + Vitest | ⋮ order = DOM order, from both sides of ⋮; overflowed block precedes `menuActions`. |
| CP-16 | Playwright parametrised over the other 4 windows (one spec, `test.describe.each`) | CP-10…CP-15 smoke per window, mocked data with enough badges/actions. |
| CP-17 | Playwright purchase-invoice + purchase-order at 1280×720; Vitest pass-through | No `+N`, no `menu-overflow-*`, toolbar DOM equal to a window without the flag; `ToolbarAction`/`ToolbarBadge`/`DocumentStatusPill` outside a provider render exactly their children. |
| — | Core node tests (resolve-curated, generate-frontend) | Flag copied to contract only when true; prop emitted only when true. Writer: tester-functional in `schema_forge_core` (Q6). |

Before writing the Playwright spec: read `docs/e2e-testing-guide.md`; reference
`e2e/tests/flows/platform/row-quick-actions.mocked.spec.js`. Existing 1280-wide specs to re-run (they
render Sales records but do not click toolbar buttons): `platform/lines-overflow-etp5133.mocked.spec.js`.
Default Playwright viewport is 1440×900 (`e2e/playwright.config.js:97`), so the cap never fires in
the existing suite; only the space net could. Grep result for toolbar testids used by existing specs
(re-run them): `DocumentSecondaryActions__clone` (1 file), `action-document-print` (2),
`sales-order-manage-docs` (1), `payment-status-badge` (3), `billing-badge` (5),
`action-create-return-invoice` (2).

---

## 12. Risks

1. **Shared components used by non-Sales windows** (§1.4). Mitigated by the pass-through-without-
   provider rule; guarded by CP-17 Vitest. `DocumentStatusPill` change is the widest — it is a single
   `useContext` read returning `null` outside the badge group.
2. **DetailView collisions / Class C tests.** Two extractions touch 2031–2177. Run the skill's Gate 0
   collision check first; land the extraction commit fast; repoint source-pinned assertions only.
3. **Hidden-but-mounted duplicates**: a hidden trigger keeps its `data-testid`. A Playwright locator
   that clicks it at ≤ 1280 will wait for visibility and time out; at 1440 only the space net can
   hide it. Hover panel duplicates a badge testid while open (rows get their own testid wrapper).
4. **Labels change width** (status change, translations, currency amounts in the indicator): handled
   by `ResizeObserver` on the groups; hidden items still have width so the next pass is correct.
5. **`inert` support**: React 18 only emits the attribute as `inert=""` (string, not boolean).
   With `inert` present (current Chrome/Edge/Firefox/Safari) no extra `tabIndex` handling is needed.
   Verify that hidden triggers are out of the tab order in the Playwright run.
6. **Touch devices**: tooltip does not open on tap (out of scope).
7. **The ⋮ appears on windows/states where it never did** (only when something overflowed). Visible
   behaviour change limited to the 5 windows at ≤ 1280.
8. **Version bump drift**: regenerating with a newer core may bring unrelated generated changes into
   the PR; review and call them out.
9. **No MCP impact**: purely frontend; no NEO config, no Java, no ETGO_SF_* change; push-to-neo does
   not read UI window keys. Confirmed by code reading (§1.2), nothing to validate through MCP.

---

## 13. Open questions (for Irina / Design)

- **Q1 — removal order.** Brief "from the right first" vs Figma (utility icons gone, Guardar kept).
  Proposal: tier 1 = secondaries left of ⋮ right-to-left, tier 2 = secondaries right of ⋮
  right-to-left. And: should icon-only utility buttons always move to ⋮ at ≤ 1280 (which is what
  the Figma shows), or only as needed to reach 4?
- **Q2 — space net above 1280.** Plan applies the space net only at ≤ 1280 to honour "above 1280 no
  change". Apply it at every width instead (prevents overlap on wide screens with long labels, but
  could move an action into ⋮ at 1440)?
- **Q3 — ⋮ composition.** Overflowed actions on top, separator, then existing menu actions? Or
  overflowed actions after them?
- **Q4 — indicator.** Treat every payment-state variant (paid, partial, overdue, remitted, credit,
  "Aplicada") as the always-visible indicator, not only "Pendiente"?
- **Q5 — which 2 badges stay.** First two in DOM order (status pill first). Is the status pill
  always one of the two (it is by DOM order today)?
- **Q6 — core tests owner.** Node tests in `schema_forge_core` for the two-line generator change:
  tester-functional, or the developer as part of the core PR?
- **Q7 — "SII · Enviada" badge.** Present in the Figma, absent in code. Confirm it is illustrative
  (out of scope) and not a hidden requirement.

---

## 14. Delivery sequence

1. Core branch: resolve-curated + generate-frontend + tests → PR → publish `0.3.N`.
2. Functional branch, commit 1: extraction of `DetailDocumentButton` + `DetailProcessButtons`
   (behaviour-preserving, innocuous-check, Class C repoints declared).
3. Commit 2: `record-toolbar/` folder, `useMediaQuery`, provider wiring in DetailView,
   `DocumentStatusPill`, `DetailMoreActionsMenu`, i18n.
4. Commit 3: wrap triggers in shared components and the 5 windows' custom files.
5. Commit 4: version bump + decisions keys + `make regen` of the 5 windows + validator + docs.
6. Hand-off to tester-functional with §11; then review, QA (live at 1280×720 and 1440×900), docs.

---

## 15. Scope addition — fiscal status badges in the sales-invoice toolbar

Left group of `sales-invoice` gains one pill per applicable fiscal system ("SII · <state>",
"TicketBAI · <state>", "Verifactu · <state>"), as `DocumentStatusPill`s (so they group into `+N`).
Reuses the grid's logic exactly: `getInvoiceFiscalTargets` (org profile), `isSifEligibleByDate` /
`isVerifactuEligibleByDate` / `isTbaiStatusNotApplicable`, `normalizeVerifactuStatus`, default `PE` /
`Pendiente`, and the `FiscalStatusBadge` label/tone catalogue (`fiscalStatusConfig`). The per-row
status rules moved into `shared/fiscalBadgeStatus.js`, now consumed by `InvoiceHeaderTable` and
`InvoiceFiscalBadges`. A system that does not apply to the invoice (grid shows a dash) renders no pill.
Wired as `topbarExtra: InvoiceTopbarBadges` (delivery badge + fiscal badges).
