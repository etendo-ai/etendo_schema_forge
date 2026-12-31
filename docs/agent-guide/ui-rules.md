# UI Rules: Customization, i18n, docStatus, Pickers

Reference moved out of `CLAUDE.md`. The one-line rules stay in `CLAUDE.md`; read this before touching UI customization, translations, document-status logic, or any selector/picker.

## UI Customization

**Any UI customization MUST survive pipeline re-runs.** `decisions.json` is the source of truth — if it's not declared there, a regeneration will wipe it. Never patch generated files directly.

All UI extensions are declared in `decisions.json → window.*` — the generator reads them and emits the correct imports and props automatically. Available extension points: `statusBar` (declarative metric cards), `listKpiCards` (KPIs above the list), `headerExtra` (extra section below the form), `customComponents.topbarRight/bottomSection/sidePanel/headerTable` (structural slot overrides), `menuActions` (kebab menu items), `layoutType` (kanban/calendar/gallery/custom), `relatedDocuments`, `notesField`, `hideDeleteWhenComplete`. Custom component files live in `tools/app-shell/src/windows/custom/{window}/` and are never overwritten by the pipeline. Full reference with decision tree and real examples: `docs/ui-customization.md`.

## Window Template Extensibility

See `docs/window-templates.md` for layout types (kanban, calendar, custom), configuration, custom windows convention, and the registry/generator flow.


## Internationalization (i18n)

**Every user-visible string MUST be translated.** The app is primarily used in Spanish by real clients. Hardcoded English strings are treated as bugs. See `docs/i18n-guide.md` for the full reference (hooks, locale JSON structure, rules for adding keys). Key hooks: `useUI()` for generic labels, `useLabel()` for AD fields, `useMenuLabel()` for menus/tabs. All new keys must be added to BOTH `en_US.json` and `es_ES.json`.

**A Classic `AD_MESSAGE` that reads wrong in GO** (it names a Classic tab, process or field label) is reworded in `com.etendoerp.go`, never by editing the Classic row (shared with Classic) and never in `backendErrors.js`: add it to `ClassicMessageRemap` and both `neo_hints_{es,en}.properties`, only if a GO user can trigger it. Full rule: `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md` §4.17.

## Document Status (docStatus) Checks

**Never compare a document status against a raw literal (`documentStatus === 'DR'`, `status !== 'CO'`).** The lifecycle (DR draft -> CO completed -> VO voided, plus UE) and the rule "editable only in draft" live in one place: `tools/app-shell/src/lib/docStatus.js` (`isDraftStatus`, `isCompletedStatus`, `isVoidedStatus`, `isEditableStatus`, `docStatusCode`, `DOC_STATUS`). A new edge status (VO, UE, IP) must change behaviour there, not in dozens of files.

- Guardrail: `tools/app-shell/test/no-raw-doc-status.test.js` fails on new raw comparisons. Opt out only with a visible `doc-status-ok: <reason>` comment on or above the line.
- "Editable only in draft" lives only in `isEditableStatus`: use it wherever the question is "can the user edit"; use `isDraftStatus` for lifecycle checks (print exclusion, PDF caching). Modules loaded by plain `node --test` must import the helper by relative path, not `@/`.
- Filter payloads (`value: 'CO'`) and action codes (`docAction: 'CO'`) are not comparisons and are unaffected.


## Toast Durations

Save errors (`handleSaveErrorResponse`, the save network catch, add-line refusal/network error) use `SAVE_FAILURE_TOAST_DURATION_MS` (6s, `useEntity.js`); process failures use `PROCESS_FAILURE_TOAST_DURATION_MS` (8s). Exceptions: `stale_record` stays sticky (`Infinity`), and client-side pre-save validation toasts keep the 4s default because their fields are highlighted inline.

## Pickers Open on the Committed Value

**Every selector, drawer or popup that offers options MUST open on the value the field already holds**: marked with a check and `aria-selected`, centred, and with the arrow keys starting from it (ETP-5846/5903/5948). The behaviour lives in shared pieces that each picker has to wire in: `contract-ui/selectorSelection.js` and `useLocateCommittedValue`. Each caller also has to pass `value` / `valueLabel` (and `committedItem` for the stock drawer). Leaving either out fails silently: the picker just opens at the top. Both gaps found live during ETP-5948 were exactly that.

- Building a new picker: reuse an existing one (`InlineSearchCombo`, `CreatableSearchSelect`, `SearchPopup`, a `ProductDrawerShell` variant) before writing one, and copy the wiring from a sibling.
- Guardrail: `tools/app-shell/test/committed-selection-policy.test.js` fails the build on a `role="option"` file that does not use `selectorSelection`, and on a shared picker tag without `value=`. Opt-out: a `committed-selection-ok: <reason>` comment, only for lists with no single committed value or short lists that already set `aria-selected` from their value.

Full reference: `docs/ui-customization.md` (inline edit → "The same reopen contract…").



## Browser Storage (localStorage)

Some WebViews, restricted modes and non-window contexts have no `localStorage` (a bare reference throws `ReferenceError`) or throw `SecurityError` on access. In app-shell, read and write it only through `@/lib/safeStorage.js` (`safeGetItem`, `safeSetItem`, `safeRemoveItem`, `safeGetJSON`, `safeSetJSON`), never the bare identifier. Storage is optional: the feature must work with its default when it is missing, and a write must never block what follows it (e.g. `logout()`). `sessionStorage` and functions that receive an injected `storage` are out of scope.

follow-up: Migrate remaining guarded localStorage sites in app-shell and add a guardrail
