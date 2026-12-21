// Cuentas list body: KPI sidebar + accounts grid, mounted by the generated AccountPage
// through `window.customComponents.headerTable`.
//
// The filter bar is NOT drawn here. ListView's standard bar (type tabs from
// `window.subsetFilters`, the Estado dropdown, "Filtros", sort, refresh, "Reglas de matcheo"
// from `listViewOptions.toolbarLinks`, "Nueva cuenta" as the New button) owns every filter
// and sort, so all of it is applied SERVER-SIDE and persisted by ListView's own session
// snapshot (list -> account -> list, F5) exactly like Facturas. This slot only renders the
// body: the sidebar and the grid. It used to draw a toolbar of its own with in-memory
// filters (search, type menu, "by conditions"), which were lost on every navigation.
//
// Two columns exist only so the standard bar can reach them (`filterOnly`: reported to
// ListView through `onColumnsReady`, never rendered as grid cells):
//  - `active` (Isactive, type 'status') is the Estado dropdown: ListFilterBar renders the
//    first `type: 'status'` column as its status menu. Its default (Activa) comes from the
//    wrapper's `initialColumnFilters`.
//  - `iBAN` makes IBAN filterable in "Filtros". The Tipo column carries IBAN as a
//    `multiField` header part, which ListView does not expand for a non-`multiField` column.
//
// The sidebar is a flex sibling of the table because ListView has no left-panel prop — same
// approach as `windows/custom/shared/PaymentHeaderTableBase.jsx`.
//
// DATA: rows arrive as `data` from ListView's own useEntity fetch of the `account`
// entity. The W spec returns the derived fields the list needs (`bankConnected`,
// `currencyIso`, `iban`, `active`, …), injected by FinancialAccountHandler.afterHandle, and
// the sidebar aggregates come from `meta.summary` — a sibling of `response.data` on that
// same request. One fetch feeds both.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { DataTable } from '@/components/contract-ui';
import { useUI, useLocaleSwitch } from '@/i18n';
import { useWindowAccess } from '@/auth/AuthContext.jsx';
import { useBankConnectionActions, launchSaltEdgePopup } from '@/hooks/useBankConnectionActions.js';
import { translateBackendError } from '@/lib/backendErrors.js';
import { refreshNow } from '@/hooks/useNow.js';
import { useBankConnectionFlow } from '@/hooks/useBankConnectionFlow.js';
import { AccountsSidebar } from '@/components/financial-accounts';
import {
  ACCOUNT_CELL_TYPES,
  resolveCellType,
} from '@/components/financial-accounts/accountCellTypes.jsx';
import { AccountRowActions } from '@/components/financial-accounts/AccountRowActions.jsx';
import { getContractGridColumns } from '@/components/financial-accounts/contractColumns.js';
import { NewAccountWizard } from '@/windows/custom/financial-account/NewAccountWizard.jsx';
import { useNewAccountWizard } from '@/windows/custom/financial-account/NewAccountWizardContext.jsx';
import { EditAccountModal } from '@/windows/custom/financial-account/EditAccountModal.jsx';
import { ArchiveAccountDialog } from '@/windows/custom/financial-account/ArchiveAccountDialog.jsx';
import { DeleteAccountDialog } from '@/windows/custom/financial-account/DeleteAccountDialog.jsx';
import { BankConnectionFlowUI } from '@/windows/custom/financial-account/BankConnectionFlowUI.jsx';
import {
  useBankSync,
  useBankSyncDone,
  useBankSyncTracking,
} from '@/windows/custom/financial-account/BankSyncContext.jsx';
import { BankSyncBanner } from '@/windows/custom/financial-account/BankSyncBanner.jsx';
import { FundsTransferModal } from '@/windows/custom/financial-account/FundsTransferModal.jsx';
import { ConfirmDialog } from '@/components/OAuth2ClientDialog';
import BankConnectionDeleteConfirmModal from '@/windows/custom/financial-account/BankConnectionDeleteConfirmModal.jsx';

/* eslint-disable react/prop-types */

// AD_Window_ID read by the access-tier gate below (ETP-5457). Same id the generated
// `AccountPage.jsx` guards on — it comes from the artifact's contract.json. (The "Reglas de
// matcheo" link is gated by ListToolbarLinks from the menu item's own window access.)
const FINANCIAL_ACCOUNT_WINDOW_ID = '94EAA455D2644E04AB25D93BE5157B6D';

// Default width (px) of each data column, declared as `minWidth`. That is the standard
// mechanism every grid-view window uses (see `InvoiceHeaderTable`'s `minWidth: 160`):
// ListView turns an explicit `minWidth` into the column's `gridDefaultWidthPx`, DataTable
// sizes the header, the cells and the table's own floor from it, and a width the user drags
// (personal grid views, ETP-5835) replaces it. The values are the Figma proportions the grid
// used to pin with Tailwind classes.
//
// Why not `headClass` / `cellClass` any more: `useGridView` treats a column that carries
// either of them as hand-styled and excludes it from hide, resize and reorder, so the
// whole grid was unconfigurable. Everything those classes did is now either standard or
// moved where it belongs:
//  - widths: `minWidth` below;
//  - the grid's scroll floor: DataTable derives the table `min-width` from the VISIBLE
//    columns (`listTableMinWidthPx`), so hiding or resizing a column moves it with no
//    hand-kept sum on the scrolling wrapper;
//  - the "Cuenta" header alignment: `headerIndentPx` (generic DataTable column option, see
//    HEADER_INDENT_PX) puts the label on the account name, replacing the old `pl-[40px]`;
//  - the name cell's own padding: NameCell lays out its avatar and text with its own
//    paddings, so `NameCell` is wrapped in a block that cancels the cell's padding
//    (`-mx-3 -my-2.5`): the avatar stays flush left and the rows keep their previous height;
//  - proportional growth: `gridProportionalGrow` (generic opt-in, see `withImplicitGrowColumn`)
//    removes the single "absorber" column, so under DataTable's `table-layout: fixed;
//    width: 100%` any width above the floor is shared across the columns in proportion to
//    these values (or to the widths the user dragged), as the pinned layout always did.
//    Without it Cuenta, the first descriptive column, took ALL the slack.
// Clipped text is revealed on hover (TruncatedText in accountColumns.jsx).
// Saldo is 184 so a balance like "-1.234.567.890,12 $" fits without an ellipsis at the floor, and
// País 190 holds "Estados Unidos de América" at the default width (at the floor a longer name may
// ellipsize, revealed on hover). At 1920px with the sidebar these weights give about Cuenta 300,
// Tipo 300, Moneda 108, País 228, Saldo 221, Por conciliar 202, close to the production layout.
// `eTGOPendingCount` is 168, not the 140 of the original layout: the "Conciliar (123) ↗" pill
// measures 164px with the cell padding, so at the floor 140 clipped it behind a stray ".."
// (the cell's text-overflow ellipsis). Three digits fit.
const COLUMN_WIDTH_PX = {
  name: 250,
  type: 250,
  currency: 90,
  country: 190,
  currentBalance: 184,
  eTGOPendingCount: 168,
};

// Left inset (px) of a header label on top of the cell's 12px padding. The Cuenta cell draws a
// 32px avatar + 8px gap flush with the column edge (NameCell, cancelled padding), so its header
// starts 40px in, on the account NAME, as it always did: 12px padding + 28px.
const HEADER_INDENT_PX = { name: 28 };

// The primary column cannot be hidden from a personal grid view: a list with no "Cuenta"
// column would be unreadable. Same convention as the name / document-number column of
// Facturas, Pagos and Usuarios (`required: true`).
const REQUIRED_COLUMNS = new Set(['name']);

// DataTable right-aligns any column whose `type` is in its NUMERIC_FIELD_TYPES set
// (header AND cell, independent of `render`). `eTGOPendingCount` is typed "integer" in
// the contract because it IS a count, but it never displays that count as a number —
// it always renders through `reconcilePill` (the "Conciliado" / "Conciliar (N)" pill),
// so the numeric right-align only pushed the two pill variants to inconsistent left
// edges instead of the plain left-aligned column every other status cell uses.
// Overriding the type here is presentation-only: nothing about validation, editing or
// the underlying contract type is affected — see DataTable.jsx's NUMERIC_FIELD_TYPES /
// `col.type`. Sorting is unaffected too: gridQuery's `inferSortMode` maps both "string"
// and "integer" to 'raw', so `_sortBy` is the column key either way, and the backend
// still orders by the real integer.
const GRID_TYPE_OVERRIDE = {
  eTGOPendingCount: 'string',
};

// i18n keys of the account-type codes (the AD list `Type`: Bank / Cash / Card). Declared on the
// Tipo column so the "Filtros" value picker offers "Banco / Caja / Tarjeta" instead of the raw
// codes B / C / CA. The Tipo TABS are not driven by this (they come from `window.subsetFilters`).
const TYPE_ENUM_LABELS = {
  B: 'financeAccountsTypeBank',
  C: 'financeAccountsTypeCash',
  CA: 'financeAccountsTypeCard',
};

// i18n keys of the Estado dropdown's two options: `Isactive` is a boolean, ListFilterBar sends
// the code as 'true' / 'false' (same shape physical-inventory uses for `processed`).
const ACTIVE_ENUM_LABELS = {
  true: 'financeAccountsStatusActive',
  false: 'financeAccountsStatusArchived',
};

// "Por conciliar" has never been filterable (ETP-5113: it is a backlog counter rendered as a
// pill, not a property of the account). Declared explicitly because its overridden grid type
// ('string') would otherwise offer text operators on a number.
const NOT_FILTERABLE = new Set(['eTGOPendingCount']);

/**
 * The list's columns in DataTable's `columns` shape.
 *
 * Everything about the DATA columns is declared in
 * `artifacts/financial-account/decisions.json` and read back off the contract:
 * which ones appear (`grid`), their order (`gridOrder`), their header
 * (`gridLabelKey`) and their renderer (`cellType`, resolved through
 * ACCOUNT_CELL_TYPES). That includes "Por conciliar": it used to be a
 * `virtualFields[]` entry injected in afterHandle, and is now the
 * `EM_ETGO_Pending_Count` stored computed column, so it needs no special case.
 *
 * Row actions are not part of this column list. `DataTable` owns their trailing
 * sticky cell through `rowQuickActions`; this slot only supplies the
 * account-specific contents (`AccountRowActions`) and its local-modal callbacks.
 */
/**
 * A `multiField` decorator's `parts` turned into DataTable header segments.
 *
 * DataTable renders a multi-segment header for any column carrying `parts`, independently of
 * `col.type` — and `col.render` still wins for the CELL. So the Tipo column keeps rendering
 * through `TypeCell` (type label + chunked IBAN underneath) and only its header splits into
 * "Tipo & IBAN", each segment sorting on its own field.
 *
 * `part.key` is the contract field name, which is what `resolveBackendSort` puts in `_sortBy`,
 * so the segment orders the whole dataset server-side rather than the loaded page.
 *
 * Labels go through `labelKey` → `ui()` rather than the literal `labels` map Product declares
 * inline, so no user-visible string lands in decisions.json.
 */
function buildHeaderParts(multiField, ui, locale) {
  const parts = multiField?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return undefined;
  return parts.map((part) => ({
    key: part.field,
    labels: part.labelKey ? { [locale]: ui(part.labelKey) } : undefined,
  }));
}

function buildColumns(ui, locale, handlers) {
  const cellCtx = {
    ui,
    onConnect: (account) => handlers.onBankConnectionAction('connect', account),
    onReconcile: handlers.onReconcile,
    // ETP-5457 — drops the name cell's inline "Conectar banco" CTA under the read-only tier.
    windowReadOnly: handlers.windowReadOnly,
  };

  const dataColumns = getContractGridColumns('account').map((col) => {
    const renderer = ACCOUNT_CELL_TYPES[resolveCellType(col)];
    return {
      key: col.name,
      column: col.column,
      type: GRID_TYPE_OVERRIDE[col.name] ?? col.type,
      // `labels[locale]` is resolveColumnLabel's top-priority branch, so a declared
      // gridLabelKey wins over the AD dictionary. Without one, `column` lets the
      // dictionary resolve it rather than falling through to the raw field name.
      labels: col.gridLabelKey ? { [locale]: ui(col.gridLabelKey) } : undefined,
      label: col.label,
      parts: buildHeaderParts(col.multiField, ui, locale),
      // DataTable treats `sortable` as opt-OUT (`col.sortable !== false`), so this line is
      // only here to be explicit: every data column of this list sorts. It is server-side —
      // ListView owns the state and useEntity turns it into NEO's `_sortBy` — which is why
      // "Por conciliar" had to become a real AD column first (EM_ETGO_Pending_Count): a value
      // injected in afterHandle can only be reordered inside the page the SQL already picked.
      sortable: true,
      ...(col.name === 'type' ? { enumLabels: TYPE_ENUM_LABELS } : {}),
      ...(NOT_FILTERABLE.has(col.name) ? { filterable: false } : {}),
      minWidth: COLUMN_WIDTH_PX[col.name],
      // On EVERY data column (not just one) so the opt-in survives a user hiding any of them.
      gridProportionalGrow: true,
      ...(col.name in HEADER_INDENT_PX ? { headerIndentPx: HEADER_INDENT_PX[col.name] } : {}),
      ...(REQUIRED_COLUMNS.has(col.name) ? { required: true } : {}),
      render: renderer ? (row) => renderer(row, cellCtx) : undefined,
    };
  });

  return [...dataColumns, ...buildFilterOnlyColumns(ui, locale)];
}

/**
 * Columns that are never drawn as grid cells (`filterOnly`) but flow through DataTable's
 * `onColumnsReady` into ListView's filter bar: the Estado dropdown and the IBAN condition.
 * Both are real AD columns (`Isactive`, `Iban`), so the filter is server-side. `sortable: false`
 * keeps them out of the sort popover (Tipo & IBAN already sorts by IBAN through its header).
 */
function buildFilterOnlyColumns(ui, locale) {
  const ibanLabel = ui('financeAccountsColIban');
  return [
    {
      key: 'active',
      column: 'Isactive',
      type: 'status',
      filterOnly: true,
      sortable: false,
      enumLabels: ACTIVE_ENUM_LABELS,
    },
    {
      key: 'iBAN',
      column: 'Iban',
      type: 'string',
      filterOnly: true,
      sortable: false,
      label: ibanLabel,
      labels: { [locale]: ibanLabel },
    },
  ];
}

export default function AccountsHeaderTable({
  data,
  meta,
  onDataMutated,
  // ETP-4656 — ListView's authoritative selection. Destructured out of `props` ONLY so it does
  // not travel into DataTable, where `selectedRows` is the name of local state and would read as
  // a controlled-selection prop it does not have. Deliberately unused in the body — do not
  // delete it, or the prop starts reaching DataTable again.
  // eslint-disable-next-line no-unused-vars
  selectedRows,
  ...props
}) {
  const ui = useUI();
  const { locale } = useLocaleSwitch();
  const navigate = useNavigate();
  // ETP-5457 — the window's "read-only" access tier. Read from the SAME source the generated
  // AccountPage uses to force `window.readOnly` onto ListView (which is what hides ListView's own
  // bulk delete here), so the slot and the list cannot disagree. This slot does not receive
  // `window` — ListView's tableProps do not forward it — hence the direct hook. UI only: the
  // backend remains the boundary.
  const windowReadOnly = useWindowAccess(FINANCIAL_ACCOUNT_WINDOW_ID) === 'read-only';
  // "Nueva cuenta" is ListView's own New button (the wrapper passes `onNew`); the wizard stays
  // mounted here, with its reload / bank-connection wiring, and opens through this shared state.
  const { open: wizardOpen, setOpen: setWizardOpen } = useNewAccountWizard();
  const [editAccount, setEditAccount] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [transferSource, setTransferSource] = useState(null);
  const [disconnectTarget, setDisconnectTarget] = useState(null);
  const [deleteConnectionTarget, setDeleteConnectionTarget] = useState(null);
  const [disconnecting, setDisconnecting] = useState(false);

  const reload = () => onDataMutated?.();
  // ETP-5582 — the toolbar "Actualizar" (ListView's RefreshButton) also recomputes the relative
  // sync labels right away (they otherwise keep the stale shared 30 s tick until the next one).
  // ListView reloads the list itself and bumps `userRefreshTrigger`; this reacts to the bump only
  // (the first render is not a refresh).
  const lastRefreshTrigger = useRef(props.userRefreshTrigger);
  useEffect(() => {
    if (props.userRefreshTrigger === lastRefreshTrigger.current) return;
    lastRefreshTrigger.current = props.userRefreshTrigger;
    refreshNow();
  }, [props.userRefreshTrigger]);

  const { disconnect, reconnect, finishReconnect } = useBankConnectionActions();
  const bankConnectionFlow = useBankConnectionFlow({ onDone: reload });
  // ETP-6154 — the window's shared bank-sync state. Tracking the bank-connected rows lets a sync
  // already running for any of them (page reload, another user, the scheduled process) show as in
  // progress; the listener reloads the list when a sync ends that no other component reloads for
  // (a row / kebab sync, or one discovered that way).
  const bankSync = useBankSync();
  const { startSync } = bankSync;
  // `{ id, name }`: the names feed the "syncing" banner above the table (the provider only knows ids).
  const connectedAccounts = useMemo(
    () => (Array.isArray(data)
      ? data.filter((a) => a?.bankConnected === true).map((a) => ({ id: a.id, name: a.name }))
      : []),
    [data],
  );
  useBankSyncTracking(bankSync, connectedAccounts);
  useBankSyncDone(bankSync, null, () => reload());


  // Every string these bank-action toasts show ORIGINATES IN THE BACKEND: com.etendoerp.psd2's
  // AD_MESSAGE catalog, relayed verbatim by the NEO bridge. Its es_ES rows carry the ENGLISH text
  // with istranslated='N' unless the separate .es_es pack was imported, so Core resolves English
  // whatever the session locale is — which is why these have to go through the frontend
  // translation map, exactly like the two sibling entry points onto this same bridge already do.
  // ETP-4891 fixed those two and missed this one, so the list-row sync icon kept rendering the raw
  // English. (Since ETP-6154 the SYNC result is toasted by the shared bankSyncNotify.js, which
  // applies the same mapping; this helper is left for reconnect and disconnect.)
  //
  // BANK_CONNECTION_TIMEOUT is NOT backend copy: it is the sentinel useBankConnectionActions.js:131
  // throws when its AbortController fires. It is a protocol token, so it maps to our own label
  // rather than being shown to the user verbatim.
  const bankActionMessage = (raw) => {
    if (raw === 'BANK_CONNECTION_TIMEOUT') return ui('financeAccountsBankConnectionTimeout');
    return raw ? translateBackendError(raw, ui) : raw;
  };

  const handleBankConnectionAction = async (action, account) => {
    // Every bank action writes (connect, sync, reconnect, disconnect, delete connection).
    if (windowReadOnly) return;
    if (action === 'connect') {
      bankConnectionFlow.startConnect(account);
      return;
    }
    if (action === 'syncNow') {
      // ETP-6154 — through the window's shared BankSyncContext: it refuses a second request while
      // this account is already syncing, follows a sync still running server side, and shows the
      // one result toast (bankSyncNotify.js). No `onDone`: the list reload below
      // (useBankSyncDone) runs when it finishes.
      startSync(account.id);
      return;
    }
    if (action === 'reconnect') {
      // Same popup handshake the edit modal's Reconectar uses — this revives the deactivated
      // connection rather than creating a new one through the connect wizard. The follow-up
      // `finishReconnect` is what actually reactivates it: Salt Edge redirects to an app route
      // that only relays the connection id, so nothing else would flip it back to active.
      try {
        const connectionId = await launchSaltEdgePopup(() => reconnect(account.id));
        if (!connectionId) return;
        await finishReconnect(account.id, connectionId);
        reload();
        toast.success(ui('financeAccountsBankConnectionReauthDone'));
      } catch (err) {
        toast.error(bankActionMessage(err.message));
      }
      return;
    }
    if (action === 'disconnect') {
      setDisconnectTarget(account);
      return;
    }
    if (action === 'deleteConnection') {
      setDeleteConnectionTarget(account);
    }
  };

  /**
   * Runs the disconnect for whichever confirmation is open. The soft path only deactivates the
   * connection (it stays reconnectable); the permanent one deletes it at the bank provider.
   * The success message reports what the bridge says actually happened, since a connection
   * shared with other accounts is always unlinked even when a soft disconnect was requested.
   */
  const runDisconnect = async (account, permanentDeletion, clearTarget) => {
    if (!account || windowReadOnly) return;
    setDisconnecting(true);
    try {
      const res = await disconnect(account.id, { permanentDeletion });
      const wasPermanent = res?.permanent ?? permanentDeletion;
      toast.success(ui(wasPermanent
        ? 'financeAccountsBankConnectionDeleteDone'
        : 'financeAccountsBankConnectionDisconnectDone'));
      clearTarget();
      reload();
    } catch (err) {
      toast.error(err.message || ui(permanentDeletion
        ? 'financeAccountsBankConnectionDeleteError'
        : 'financeAccountsBankConnectionDisconnectError'));
    } finally {
      setDisconnecting(false);
    }
  };

  const handleConfirmDisconnect = () => runDisconnect(
    disconnectTarget, false, () => setDisconnectTarget(null),
  );

  const handleConfirmDeleteConnection = () => runDisconnect(
    deleteConnectionTarget, true, () => setDeleteConnectionTarget(null),
  );

  // ETP-5457 — defense in depth under the read-only tier: the entry points are not rendered,
  // and a mutating handler reached anyway is a no-op. Navigation (open, reconcile pill) is not
  // wrapped: it only leads to the detail, which applies the same tier itself.
  const guardWrite = (fn) => (windowReadOnly ? () => {} : fn);

  const handlers = {
    onOpen: (account) => navigate(`/financial-account/${account.id}`),
    onReconcile: (account) => navigate(`/financial-account/${account.id}?tab=reconciliation&autoMatch=true`),
    onNewMovement: guardWrite((account) => navigate(`/financial-account/${account.id}?tab=movements&newMovement=true`)),
    onEdit: guardWrite(setEditAccount),
    onArchive: guardWrite(setArchiveTarget),
    onDelete: guardWrite(setDeleteTarget),
    onTransfer: guardWrite(setTransferSource),
    onBankConnectionAction: handleBankConnectionAction,
    windowReadOnly,
  };

  const columns = useMemo(
    () => buildColumns(ui, locale, handlers),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ui, locale, windowReadOnly],
  );

  return (
    // Height comes from the parent, not from JS measurement: the wrapper sets
    // `listViewOptions.tableOwnsScroll`, so ListView renders this slot inside a bounded
    // flex box instead of its own ScrollPane. `h-full` therefore resolves against a real
    // height, and the single `overflow-y-auto` further down (around the rows) is the only
    // scrolling region — ListView's bar and the KPI panel stay pinned. Wrapping this in ListView's
    // ScrollPane instead would add a SECOND, outer scroll that drags those away, plus
    // ScrollPane's always-visible shadow scrollbar.
    //
    // Trade-off: `onReachBottom` belongs to that ScrollPane, so infinite scroll is inert
    // here — same as the previous hand-rolled page, which loaded every account in one
    // request. Only matters past one batch (75 accounts).
    <div className="flex h-full flex-col overflow-hidden" data-testid="cuentas-card">
      {/* ETP-6154 — while any account syncs: "Sincronizando movimientos de …", above the table,
          gone on its own when the sync ends (the result toast still reports the outcome).
          Not rendered while the Edit account modal is open: the modal shows its own banner, and
          this one would only repeat it behind the overlay. It comes back on close if the sync
          is still running. */}
      {editAccount && !windowReadOnly ? null : (
        <BankSyncBanner
          accounts={bankSync.syncingAccounts}
          className="m-2 shrink-0"
          data-testid="accounts-bank-sync-banner" />
      )}

      {/* min-h-0 lets the flex child actually shrink so the inner overflow engages */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Fixed: KPI sidebar (brings its own w-[292px] shrink-0) */}
        <AccountsSidebar summary={meta?.summary ?? null} loading={false} data-testid="AccountsSidebar__accthdr" />

        {/* Vertical rule between the KPI panel and the rows, as in the original page */}
        <div className="w-px self-stretch bg-[hsl(var(--border-subtle))]" aria-hidden="true" />
        {/* The only scrolling region. It needs no trailing padding of its own for the
            lifted hover shadow under the last row (ETP-5388): DataTable's scroll wrapper
            keeps that 24px as its own border box and only gives it back to the layout
            with a negative margin (ETP-5600), and a scroll container still counts a
            descendant's border box as scrollable overflow — so scrolled to the bottom,
            the shadow has its room here without a second, visible 24px gap. */}
        {/* No `min-w` here any more: DataTable floors its header and body tables at the sum of the
            VISIBLE columns' widths plus the selection and actions cells (`listTableMinWidthPx`),
            so a column the user hides or resizes moves the floor with it. This wrapper only
            scrolls when that floor exceeds the space beside the sidebar. */}
        <div
          style={{ flex: 1, minWidth: 0, overflowY: 'auto', overflowX: 'auto' }}>
          <DataTable
            {...props}
            data={data}
            columns={columns}
            // DataTable calls this with the whole ROW, not an id (DataTable.jsx:1902,
            // `onNavigate(row)`). Taking it as an id produced /financial-account/[object Object].
            onNavigate={(row) => handlers.onOpen(row)}
            onDataMutated={onDataMutated}
            // Load-bearing: DataTable totals every `amount` column, and summing
            // balances across currencies without conversion is a wrong number.
            showFooterTotals={false}
            // ETP-4656 — `selectable` is deliberately LEFT AT DataTable's default (true)
            // so the checkbox column renders and ListView's standardized selection bar
            // ("Delete selected") becomes reachable. A hardcoded `selectable={false}`
            // here is what removed grid multi-select delete from this window; the story's
            // scope table requires it (Cuentas financieras: F/GH/GM all ✅). The one exception is
            // the read-only tier (ETP-5457, `selectable` below), where that delete does not exist.
            // Independently of selection, the account-specific hover actions use
            // DataTable's shared quick-actions cell. That is the same sticky-right
            // infrastructure used by Sales Invoice; only the cell contents stay
            // window-specific because they open local financial-account modals and
            // expose conditional bank actions. Three buttons is the maximum row shape:
            // Edit + Sync (connected accounts only) + kebab.
            //
            // Selection STATE stays ListView's, untouched: `onSelectionChange` (its own
            // `setSelectedRows`) plus `clearSelectionTrigger` / `deselectTrigger` /
            // `deselectRowIds` all reach DataTable through the `{...props}` spread above.
            // Nothing about selection is overridden here.
            // The hovered row lifts (white + shadow) through DataTable's default row
            // hover (ETP-5600), the same reading the retired AccountRow had.
            // ETP-5457 — under the read-only tier the checkboxes go: their only use is ListView's
            // bulk delete, which ListView itself already drops for a read-only `window`, so a
            // selection would only raise an empty floating pill.
            selectable={!windowReadOnly}
            rowQuickActions={{
              enabled: true,
              // Edit + Sync + kebab, or just the kebab (reduced to "Abrir cuenta") under the
              // read-only tier — the reserved width follows the real maximum.
              buttonCount: windowReadOnly ? 1 : 3,
              render: (account) => (
                <AccountRowActions
                  account={account}
                  onOpen={handlers.onOpen}
                  onEdit={handlers.onEdit}
                  onArchive={handlers.onArchive}
                  onDelete={handlers.onDelete}
                  onBankConnectionAction={handlers.onBankConnectionAction}
                  onTransfer={handlers.onTransfer}
                  onNewMovement={handlers.onNewMovement}
                  windowReadOnly={windowReadOnly}
                  data-testid="AccountRowActions__371f53" />
              ),
            }}
            data-testid="DataTable__accthdr" />
        </div>
      </div>

      {/* ETP-5457 — every write dialog below is kept shut under the read-only tier, whatever its
          own state says, so nothing can mount it without its (hidden) trigger. */}
      <NewAccountWizard
        open={wizardOpen && !windowReadOnly}
        onClose={() => setWizardOpen(false)}
        onCreated={reload}
        onConnectWithCreation={bankConnectionFlow.startCreate}
        data-testid="NewAccountWizard__accthdr" />
      <EditAccountModal
        open={!!editAccount && !windowReadOnly}
        account={editAccount}
        onClose={() => setEditAccount(null)}
        onSaved={reload}
        onArchive={(acc) => { setEditAccount(null); setArchiveTarget(acc); }}
        onDelete={(acc) => { setEditAccount(null); setDeleteTarget(acc); }}
        onConnect={(acc) => { setEditAccount(null); handleBankConnectionAction('connect', acc); }}
        data-testid="EditAccountModal__accthdr" />
      <ArchiveAccountDialog
        open={!!archiveTarget && !windowReadOnly}
        account={archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onArchived={reload}
        data-testid="ArchiveAccountDialog__accthdr" />
      <DeleteAccountDialog
        open={!!deleteTarget && !windowReadOnly}
        account={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={reload}
        data-testid="DeleteAccountDialog__accthdr" />
      {/* `...DisconnectConfirm` ("Disconnect this bank connection?") is the dialog's title,
          not a button label — despite the name. `...DisconnectAction` ("Disconnect") is the
          confirm button, and `...DisconnectBody` explains that this only deactivates the
          connection, keeping it reconnectable. */}
      <ConfirmDialog
        open={!!disconnectTarget && !windowReadOnly}
        onOpenChange={(o) => { if (!o) setDisconnectTarget(null); }}
        title={ui('financeAccountsBankConnectionDisconnectConfirm')}
        description={ui('financeAccountsBankConnectionDisconnectBody')}
        confirmLabel={ui('financeAccountsBankConnectionDisconnectAction')}
        cancelLabel={ui('cancel')}
        loading={disconnecting}
        onConfirm={handleConfirmDisconnect}
        data-testid="ConfirmDialog__accthdr" />
      {/* The irreversible half gets the full warning cartel, same as in the edit modal. */}
      {deleteConnectionTarget && !windowReadOnly ? (
        <BankConnectionDeleteConfirmModal
          onConfirm={handleConfirmDeleteConnection}
          onClose={() => setDeleteConnectionTarget(null)}
          data-testid="BankConnectionDeleteConfirmModal__accthdr" />
      ) : null}
      {/* onSuccess, not onDone: the modal only ever calls onSuccess, so the misnamed prop
          meant a transfer launched from this grid's row kebab left the balances on screen
          stale — the transfer itself was fine, which is what made it look like nothing had
          happened. (The modal mounts as open; it takes no `open`.) */}
      {transferSource && !windowReadOnly && (
        <FundsTransferModal
          sourceAccountId={transferSource.id}
          onClose={() => setTransferSource(null)}
          onSuccess={reload}
          data-testid="FundsTransferModal__accthdr" />
      )}
      <BankConnectionFlowUI flow={bankConnectionFlow} data-testid="BankConnectionFlowUI__accthdr" />
    </div>
  );
}
