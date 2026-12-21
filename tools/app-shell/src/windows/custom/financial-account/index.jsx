import { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SparkleIcon, UploadSimpleIcon, PencilSimpleIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUI } from '@/i18n';
import { useWindowAccess, WindowAccessGuard } from '@/auth/AuthContext.jsx';
import RecordUnavailable from '@/components/contract-ui/RecordUnavailable.jsx';
import AccountPage from '@generated/financial-account/generated/web/financial-account/AccountPage';
import { useSetPageMeta } from '@/components/layout/PageMetaContext';
import { useFinancialAccount } from '@/hooks/useFinancialAccount';
import { useAccountMovements } from '@/hooks/useAccountMovements';
import { useBankStatements } from '@/hooks/useBankStatements';
import { useReconciliations } from '@/hooks/useReconciliationList';
import { useCsvExport } from '@/hooks/useCsvExport';
import { serializeExportColumns } from '@/lib/importExportColumns.js';
import { DetailTabs, getVisibleTabs } from './DetailTabs';
import { MovementsTab } from './MovementsTab';
import { ReconciliationTab } from './ReconciliationTab';
import { CashCloseTab } from './CashClose/index.jsx';
import { ReconciliationListTab } from './ReconciliationList/index.jsx';
import { ImportedStatementsTab } from './ImportedStatementsTab';
import { statementsTabBadge } from './statementsTabBadge';
import { usePsd2ImportSettingsFlag } from '@/hooks/usePsd2ImportSettingsFlag';
import { EditAccountModal } from './EditAccountModal.jsx';
import { ArchiveAccountDialog } from './ArchiveAccountDialog.jsx';
import { DeleteAccountDialog } from './DeleteAccountDialog.jsx';
import { BankConnectionFlowUI } from './BankConnectionFlowUI.jsx';
import {
  BankSyncProvider, useBankSync, useBankSyncDone, useBankSyncTracking,
} from './BankSyncContext.jsx';
import { BankSyncBanner } from './BankSyncBanner.jsx';
import { NewAccountWizardContext } from './NewAccountWizardContext.jsx';
import { useFinancialAccountCacheInvalidation } from './financialAccountCacheInvalidation';
import { useBankConnectionFlow } from '@/hooks/useBankConnectionFlow';
import { AutoMatchSuggestionModal } from '@/components/contract-ui/AutoMatchSuggestionModal';
import { useAutoMatch } from '@/hooks/useReconciliation';
import { useAutoMatchReview } from '@/hooks/useAutoMatchReview.js';
import { splitAutoMatchGroups } from '@/components/contract-ui/bouncePairs.js';
import { SyncStatusInline } from '@/components/financial-accounts/SyncStatusInline';
import { RefreshButton } from '@/components/financial-accounts';
import { ACCOUNT_TYPE } from '@/components/financial-accounts/tokens';
import { CustomFieldsTab } from '@/components/custom-fields';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { CUSTOM_FIELDS_CAPABILITY, isCapabilityVisible } from '@/lib/capabilityVisibility.js';

/** Tabs whose content `handleExport` knows how to stream as CSV. */
const EXPORTABLE_TABS = new Set(['movements', 'statements']);

const STATEMENTS_API_PATH = '/sws/neo/bank-statements';
const TRANSACTIONS_API_PATH = '/sws/neo/financial-account-transactions';

// CSV column specs consumed by the generic server-side export: [key, label key, type]. Labels follow the session
// language (ETP-6719); `date` columns are reformatted to dd-MM-yyyy server-side and `amount` columns are written in
// the request locale's decimal as number cells; `txns.0.documentNo` is a dotted path.
const MOVEMENT_CSV_COLUMNS = [
  ['transactionTypeLabel', 'TransactionType'],
  ['paymentLabel', 'Payment'],
  ['date', 'TransactionDate', 'date'],
  ['contact', 'BusinessPartner'],
  ['documentNo', 'PaymentNo'],
  ['glItem', 'GlItem'],
  ['description', 'Description'],
  ['depositAmount', 'DepositAmount', 'amount'],
  ['withdrawalAmount', 'WithdrawalAmount', 'amount'],
  ['currencyIso', 'Currency'],
  ['statusLabel', 'Status'],
  ['foreignAmount', 'ForeignAmount', 'amount'],
  ['foreignCurrency', 'ForeignCurrency'],
  ['processed', 'Processed'],
];

const HEADER_CSV_COLUMNS = [
  ['documentNo', 'DocumentNo'],
  ['name', 'Name'],
  ['fileName', 'FileName'],
  ['notes', 'Notes'],
  ['importDate', 'ImportDate', 'date'],
  ['transactionDate', 'TransactionDate', 'date'],
  ['lineCount', 'Lines'],
  ['totalOut', 'AmountOut', 'amount'],
  ['totalIn', 'AmountIn', 'amount'],
  ['status', 'Status'],
];

const LINE_CSV_COLUMNS = [
  ['description', 'Description'],
  ['lineNo', 'LineNo'],
  ['date', 'TransactionDate', 'date'],
  ['reference', 'ReferenceNo'],
  ['bpartnerName', 'BusinessPartnerName'],
  ['bpartnerFkName', 'BusinessPartner'],
  ['glItemName', 'GlItem'],
  ['out', 'AmountOut', 'amount'],
  ['in', 'AmountIn', 'amount'],
  ['matched', 'MatchingType'],
  ['txns.0.documentNo', 'FinAccTransaction'],
];

/** The `columns=key:Label:type|…` spec of one of the tables above, labels in the session language. */
function csvColumnSpec(columns, ui) {
  return serializeExportColumns(columns.map(([key, label, type]) => ({ key, label: ui(`financeAccountExportCol${label}`), type })));
}

/**
 * The action buttons to the right of the tab strip: refresh (reconciliation only), edit, automatch
 * (bank reconciliation only) and export (only the two tabs that implement it).
 *
 * Extracted from `FinancialAccountDetail`'s JSX to keep that function's cognitive complexity under
 * the Sonar limit (javascript:S3776) — its three visibility conditions were a quarter of the score.
 * Markup, conditions and test ids are unchanged; the inline handlers became props.
 */
// ETP-5601 — record-toolbar secondary button (Figma): 40px, 8px radius, text-sm/leading-6 in
// #121217; icons are 20px in #828FA3. The label's own `px-1` plus `gap-1` gives the 8px
// icon↔label gap and Figma's 4px label padding.
const ACCOUNT_ACTION_BTN_CLS = 'inline-flex h-10 items-center gap-1 rounded-lg border border-[hsl(var(--border-control))] bg-card px-3 text-sm font-medium leading-6 text-[#121217] hover:bg-[hsl(var(--muted))]';

function DetailToolbarActions({ activeTab, isCashAccount, ui, onRefresh, onEdit, onAutoMatch, onExport, windowReadOnly }) {
  return (
          <div className="flex items-center gap-2">
        {/* Reconciliation is the one tab whose toolbar gets no refresh button of its own:
            the bank split panel's toolbar belongs to its LEFT column, so a button there
            would reload only the statement lines, and the cash-close screen has no toolbar
            at all. Sitting here it reloads the whole tab — account, movements, and whichever
            of the two screens is mounted (via the remount key). */}
        {activeTab === 'reconciliation' ? (
          <RefreshButton
            onRefresh={onRefresh}
            label={ui('refresh')}
            data-testid="RefreshButton__f7dbb3" />
        ) : null}
        {!windowReadOnly && (
          <button
            type="button"
            data-testid="financial-account-edit"
            onClick={onEdit}
            className={ACCOUNT_ACTION_BTN_CLS}
          >
            <PencilSimpleIcon className="h-5 w-5 text-[#828FA3]" data-testid="Pencil__f7dbb3" />
            <span className="px-1">{ui('financeAccountsMenuEdit')}</span>
          </button>
        )}
        {/* Automatch is bank-only (ETP-4795): a cash account's Reconciliation tab is the
            cash-close screen, which has nothing to automatch against. */}
        {!windowReadOnly && activeTab === 'reconciliation' && !isCashAccount ? (
          <button
            type="button"
            data-testid="financial-account-automatch"
            onClick={onAutoMatch}
            className={ACCOUNT_ACTION_BTN_CLS}
          >
            <SparkleIcon className="h-5 w-5 text-[#828FA3]" data-testid="Sparkles__f7dbb3" />
            <span className="px-1">{ui('financeReconcileActionAutomatch')}</span>
          </button>
        ) : null}
        {/* Export only exists for the two tabs that implement it — Movements (transactions CSV)
            and Imported statements (statements / their lines). It used to be the fallback for
            every other tab, so it also rendered on the cash close and the reconciliation list,
            where `handleExport` matches no branch and does nothing. */}
        {EXPORTABLE_TABS.has(activeTab) ? (
          <button
            type="button"
            data-testid="financial-account-export"
            onClick={onExport}
            className={ACCOUNT_ACTION_BTN_CLS}
          >
            <UploadSimpleIcon className="h-5 w-5 text-[#828FA3]" data-testid="Upload__f7dbb3" />
            <span className="px-1">{ui('financeAccountDetailExport')}</span>
          </button>
        ) : null}
      </div>
  );
}

/**
 * Reads the deep-link params (tab / autoMatch / txn / txnAny / newMovement / edit) into state and
 * clears them from the URL. Reacts to `searchParams` changes — not just mount — because navigating
 * within the SAME account (e.g. from the reconciled-txns modal to the Movements tab) updates the
 * URL without remounting the window.
 *
 * Lives outside `FinancialAccountDetail` purely to keep its cognitive complexity under the Sonar
 * limit (javascript:S3776): the six independent params are cheap on their own but expensive inside
 * an already long component. Behaviour is unchanged — the `setX` functions are `useState` setters,
 * so they are referentially stable and the effect still re-runs only on `searchParams`.
 *
 * @param {URLSearchParams} searchParams
 * @param {Function} setSearchParams
 * @param {object} setters the six state setters this applies the params to
 */
function useDeepLinkParams(searchParams, setSearchParams, setters) {
  const {
    setActiveTab, setHighlightTxnId, setTxnUnbounded,
    setAutoMatchArmed, setAutoOpenNewMovement, setEditOpen,
  } = setters;

  useEffect(() => {
    const tab = searchParams.get('tab');
    const txn = searchParams.get('txn');
    const txnAny = searchParams.get('txnAny');
    const autoMatch = searchParams.get('autoMatch');
    const newMovement = searchParams.get('newMovement');
    const edit = searchParams.get('edit');
    if (!tab && !txn && !txnAny && !autoMatch && !newMovement && !edit) return;

    if (tab) setActiveTab(tab);
    if (txn || txnAny) setHighlightTxnId(txn || txnAny);
    if (txnAny) setTxnUnbounded(true);
    if (autoMatch === 'true' || tab === 'reconciliation') setAutoMatchArmed(true);
    if (newMovement === 'true') setAutoOpenNewMovement(true);
    if (edit === 'true') setEditOpen(true);
    setSearchParams({}, { replace: true });
    // The setters are `useState` setters: React guarantees they are stable, so listing them keeps
    // the linter honest without making this effect re-run on every render.
  }, [searchParams, setSearchParams, setActiveTab, setHighlightTxnId, setTxnUnbounded,
    setAutoMatchArmed, setAutoOpenNewMovement, setEditOpen]);
}

/**
 * ETP-6154 — the detail's view of the window's shared bank-sync state (provider in
 * FinancialAccountWindow below). Tracking this account finds a sync already running for it (page
 * reload, another user, the scheduled process); the listener calls `onSyncDone` when a sync ends
 * that neither the statements tab nor the Edit modal reloads for — i.e. one discovered that way.
 *
 * @param {object|null|undefined} account the loaded account
 * @param {string} recordId the account id from the route
 * @param {() => void} onSyncDone reload for a finished sync nobody else reloads for
 * @returns {Array<{id: string, name: string|null}>} THIS account's running sync (at most one),
 *   named for the banner
 */
function useAccountBankSync(account, recordId, onSyncDone) {
  const bankSync = useBankSync();
  useBankSyncTracking(
    bankSync,
    account?.bankConnected === true ? [{ id: account.id, name: account.name }] : [],
  );
  // Only THIS account's sync is announced here — the banner above the tabs is about the record on
  // screen, not about whatever else the list may have started.
  const accountSyncs = useMemo(
    () => (bankSync.syncingAccounts || []).filter((a) => a.id === account?.id)
      .map((a) => ({ ...a, name: a.name || account?.name || null })),
    [bankSync.syncingAccounts, account?.id, account?.name],
  );
  useBankSyncDone(bankSync, recordId, onSyncDone);
  return accountSyncs;
}

/**
 * ETP-6154 — while this account syncs: "Sincronizando movimientos de …", above the tabs, gone on
 * its own when the sync ends (the result toast still reports the outcome). Not rendered while the
 * Edit account modal is open: the modal shows its own banner, and this one would only repeat it
 * behind the overlay. It comes back on close if the sync is still running.
 *
 * A plain render helper (not a component), so the element tree is the same as rendering inline.
 */
function renderAccountBankSyncBanner(accountSyncs, { editOpen, windowReadOnly }) {
  // Same condition as the Edit account modal's `open`: it is never shown on a read-only window.
  if (editOpen && !windowReadOnly) return null;
  return (
    <BankSyncBanner
      accounts={accountSyncs}
      className="mx-2 mt-2 shrink-0"
      data-testid="account-detail-bank-sync-banner" />
  );
}

/**
 * Financial Account detail view (single account: Movimientos / Extractos /
 * Conciliación). Rendered for /financial-account/{recordId} by the wrapper at the
 * bottom of this file.
 *
 * Still fully hand-written: PSD2, the reconciliation engine and the statement
 * import have no AD backing, so they are not expressible through the contract.
 * Only the LIST half of this window went decisions-driven.
 *
 * @param {{ recordId: string }} props
 */
export function FinancialAccountDetail({ recordId }) {
  const ui = useUI();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') ?? 'movements');
  // Edit modal (ETP-4530): reachable from the detail view too, not just the accounts-list kebab.
  // ETP-4891 added the `?edit=true` deep link, used by the payment modal's "PSD2 inactive" warning
  // to send the user straight to where Reconectar lives.
  const [editOpen, setEditOpen] = useState(() => searchParams.get('edit') === 'true');
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  // ETP-4922: entering the Reconciliation tab ARMS the automatch check — via the accounts-list
  // pill (autoMatch=true), a deep link to the tab, or clicking the tab here — but the modal itself
  // only opens once a fresh `useAutoMatch` response confirms there is at least one suggestion. An
  // empty result never pops the modal; see the "armed" effect below.
  const [autoMatchArmed, setAutoMatchArmed] = useState(
    () => searchParams.get('autoMatch') === 'true' || searchParams.get('tab') === 'reconciliation',
  );
  const [autoMatchOpen, setAutoMatchOpen] = useState(false);
  // ETP-5581 — whether the current opening of the modal was the automatch's own (the armed check
  // below) or the Automatch button, for the `auto_opened` property of the bounce-suggestion events.
  const [autoMatchAutoOpened, setAutoMatchAutoOpened] = useState(false);
  // Transaction to highlight in the Movements tab (deep-link from the reconciled-txns modal arrow).
  // `txnAny` is the same deep-link with one extra promise: the target may be OLDER than the
  // Movements tab's 30-day default, so that tab must open its date filter unbounded or the row
  // would not be loaded at all. Kept as a separate param (ETP-5013 follow-up) so the four
  // in-app `?txn=` callers, which always point at a recent movement, keep their default view.
  const [highlightTxnId, setHighlightTxnId] = useState(
    () => searchParams.get('txn') || searchParams.get('txnAny') || null,
  );
  const [txnUnbounded, setTxnUnbounded] = useState(() => Boolean(searchParams.get('txnAny')));
  // Auto-open the New-movement modal (deep-link from the accounts-grid row kebab).
  const [autoOpenNewMovement, setAutoOpenNewMovement] = useState(
    () => searchParams.get('newMovement') === 'true',
  );

  // Switching INTO the Reconciliation tab arms the automatch check (ETP-4922); switching away
  // disarms it so a stale response from the previous visit can't pop the modal later.
  const handleTabChange = useCallback((tab) => {
    setActiveTab(tab);
    setHighlightTxnId(null);
    setTxnUnbounded(false);
    setAutoMatchArmed(tab === 'reconciliation');
  }, []);

  useDeepLinkParams(searchParams, setSearchParams, {
    setActiveTab, setHighlightTxnId, setTxnUnbounded,
    setAutoMatchArmed, setAutoOpenNewMovement, setEditOpen,
  });
  const { account, loading: accountLoading, error: accountError, reload: reloadAccount } = useFinancialAccount(recordId);
  // ETP-5522 — every mutation below bypasses the shared query cache the Cuentas list is served
  // from, so the list would come back with its pre-mutation rows (a stale "Conciliado" badge).
  // Mutation success paths use these wrappers, which mark the list stale (no request) before
  // reloading. Any new mutation in this detail must go through one of them. Plain navigation and
  // mount deliberately do not invalidate.
  const { invalidateAccountList } = useFinancialAccountCacheInvalidation();
  const reloadAccountAndList = useCallback(() => {
    invalidateAccountList();
    reloadAccount();
  }, [invalidateAccountList, reloadAccount]);
  // ETP-4795: cash accounts close their drawer instead of matching bank-statement lines, so both
  // the Reconciliation tab body and the automatch engine branch on this.
  const isCashAccount = account?.type === ACCOUNT_TYPE.CASH;
  // ETP-6592 — the Custom fields tab, gated like the generic DetailView one: the `customFields` capability
  // (flag + role, fails closed), then hidden by CustomFieldsTab itself when the window has no active field.
  const capabilities = useCapabilitiesSafe();
  const customFieldsEnabled = isCapabilityVisible(capabilities, CUSTOM_FIELDS_CAPABILITY);
  const [customFieldsHasDefinitions, setCustomFieldsHasDefinitions] = useState(true);
  const showCustomFields = customFieldsEnabled && customFieldsHasDefinitions;
  // Tab visibility takes the type as THREE states — `undefined` until the account loads — so a
  // type-dependent tab never renders for a frame and then disappears (see DetailTabs.TAB_DEFS).
  const visibleTabs = useMemo(
    () => getVisibleTabs(account ? isCashAccount : undefined, { customFields: showCustomFields }),
    [account, isCashAccount, showCustomFields],
  );

  // Guard: keep `activeTab` pointing at a tab that is actually rendered. Without it, a hidden tab
  // (a `?tab=statements` deep link on a cash account, or the type being switched to Cash in the
  // Edit modal) leaves the content area blank AND no trigger highlighted, because every
  // `activeTab === …` branch below is false and TabsTrigger finds no match.
  //
  // Deliberately waits for `account`: while it is loading the type-dependent tabs are hidden, and
  // coercing then would throw away a legitimate `?tab=statements` deep link on a bank account.
  useEffect(() => {
    if (!account) return;
    if (!visibleTabs.some((tab) => tab.key === activeTab)) {
      setActiveTab(visibleTabs[0].key);
    }
  }, [account, visibleTabs, activeTab]);
  // ETP-6154 — the window's shared bank-sync state, narrowed to this account (see the hook).
  const accountSyncs = useAccountBankSync(account, recordId, reloadAccountAndList);
  // ETP-4530: powers the Edit modal's "Connect bank" button from this entry point too — same
  // flow/UI as the accounts list (FinancialAccountsPage.jsx), just reloading the account instead.
  const bankConnectionFlow = useBankConnectionFlow({ onDone: reloadAccountAndList });
  // Automatch matches bank-statement lines against movements — a cash account has no statements,
  // so the engine is never queried and its modal never opens for one (ETP-4795). Queried whenever
  // the Reconciliation tab is active (not just while the modal is open) so the ETP-4922 "armed"
  // effect below can decide whether to open it as soon as a fresh response lands.
  const {
    groups: autoMatchGroups, kpis: autoMatchKpis, bounceAiAssessments: autoMatchAi,
    loading: autoMatchLoading, reload: reloadAutoMatch,
  } = useAutoMatch(activeTab === 'reconciliation' && !isCashAccount ? recordId : null);
  // ETP-4922: opens the modal only once a FRESH autoMatch response (not last visit's stale data —
  // `useNeoResource` doesn't clear `data` when `path` goes back to null) confirms there is at least
  // one suggestion. `autoMatchFetchedRef` tracks whether the in-flight/last-seen load happened while
  // armed, so a request that resolves after the user left the tab is ignored.
  // ETP-5581 — the state the modal and the reconciliation panel share around a bounce pair: the
  // modal's checks, the line "Revisar en el panel" asked to show, and the pairs dismissed with
  // "No es un rechazo". Inert while the backend sends no bounce pair.
  const autoMatchReview = useAutoMatchReview(autoMatchGroups, {
    active: activeTab === 'reconciliation' && !isCashAccount,
    bounceAiAssessments: autoMatchAi,
  });
  const autoMatchFetchedRef = useRef(false);
  // The modal is worth opening by itself when the run found something to act on: a transaction
  // group, or at least ONE possible bank rejection (bounce pair) that the user has not already
  // dismissed ("No es un rechazo"), even with no transaction group at all (ETP-6359).
  const dismissedPairKeys = autoMatchReview.dismissedKeys;
  const hasAutoMatchSuggestions = useMemo(() => {
    const { transactionGroups, bouncePairs } = splitAutoMatchGroups(autoMatchGroups);
    return transactionGroups.length > 0
      || bouncePairs.some((pair) => !dismissedPairKeys?.has(pair.groupKey));
  }, [autoMatchGroups, dismissedPairKeys]);
  useEffect(() => {
    if (!autoMatchArmed) {
      autoMatchFetchedRef.current = false;
      return;
    }
    if (autoMatchLoading) {
      autoMatchFetchedRef.current = true;
      return;
    }
    if (!autoMatchFetchedRef.current) return;
    setAutoMatchArmed(false);
    if (hasAutoMatchSuggestions) {
      setAutoMatchAutoOpened(true);
      setAutoMatchOpen(true);
    }
  }, [autoMatchArmed, autoMatchLoading, hasAutoMatchSuggestions]);
  // "Revisar en el panel": close the modal and show the pair's bounce line. There is no return
  // path: the Automatch button reopens the modal, on the same suggestions (and so the same checks)
  // unless a discard or restore in the panel reloaded them. Disarming means the automatch never
  // pops the modal again on its own during this visit — a discard reloads the suggestions, and
  // the user who went to the panel must not have the modal thrown back at them.
  const { startReview, clearDismissed } = autoMatchReview;
  const handleReviewPair = useCallback((group) => {
    startReview(group);
    setAutoMatchOpen(false);
    setAutoMatchArmed(false);
  }, [startReview]);
  const closeAutoMatch = useCallback(() => setAutoMatchOpen(false), []);
  // Reopens the cached suggestions; it does NOT forget the "No es un rechazo" dismissals (only the
  // header refresh and leaving the tab do), or a pair just dismissed in the panel would reappear.
  const openAutoMatch = useCallback(() => {
    setAutoMatchAutoOpened(false);
    setAutoMatchOpen(true);
  }, []);
  const { movements, totals, enabledDimensions, headerDimensions, trxTypes, accountOrgId, paymentMethods, loading: movementsLoading, reload: reloadMovements } = useAccountMovements(recordId);
  // Movement create/edit/delete/lifecycle and funds transfers change the balances and pending
  // counts the list shows (a transfer touches TWO accounts; the entity-wide invalidation covers both).
  const reloadMovementsAndList = useCallback(() => {
    invalidateAccountList();
    reloadMovements();
  }, [invalidateAccountList, reloadMovements]);
  // Bumped after an automatch apply so the reconciliation panel remounts and re-runs the matching
  // algorithms (fresh pending lines + suggestions), keeping the view in sync after each reconcile.
  const [reconciliationRefreshKey, setReconciliationRefreshKey] = useState(0);
  const handleAutoMatchSuccess = useCallback(() => {
    reloadAccountAndList();
    reloadAutoMatch();
    reloadMovements();
    setReconciliationRefreshKey((k) => k + 1);
  }, [reloadAccountAndList, reloadAutoMatch, reloadMovements]);
  // ETP-6359 — "Excluir de la conciliación" in the automatch modal discards bounce pairs at once. The
  // account, its list and the movements change and the panel must show the pairs as discarded, but
  // the cached suggestions are NOT reloaded: the modal hides the excluded pairs itself and keeps the
  // checks of the rest (a reload would reset them). The exception is a pair refused with 409
  // LINE_NOT_PENDING (`reloadSuggestions`): its line is gone, the suggestions are stale, and keeping
  // them would leave a row that fails on every retry, so they are reloaded.
  const handleAutoMatchPairsExcluded = useCallback(({ reloadSuggestions = false } = {}) => {
    reloadAccountAndList();
    reloadMovements();
    if (reloadSuggestions) reloadAutoMatch();
    setReconciliationRefreshKey((k) => k + 1);
  }, [reloadAccountAndList, reloadMovements, reloadAutoMatch]);
  // ETP-6151 — the same unfiltered headers feed the CSV-export fallback and (flag on) the
  // Statements tab badge. The tab owns its own copy and tells us through `onStatementsChanged`.
  const importSettingsEnabled = usePsd2ImportSettingsFlag();
  const { statements, loading: statementsLoading, reload: reloadStatements } = useBankStatements(recordId);
  // Lifted out of ReconciliationListTab so the tab badge can show the count without the tab being
  // mounted — and without a second fetch of the same endpoint. Idle (`null`) on non-cash accounts,
  // which never render that tab.
  const {
    reconciliations, loading: reconciliationsLoading, reload: reloadReconciliations,
  } = useReconciliations(isCashAccount ? recordId : null);
  // The header's refresh button while the Reconciliation tab is open. Deliberately the SAME
  // full reload `handleAutoMatchSuccess` performs, plus the cash side: whichever of the two
  // screens is mounted (bank split panel / cash close) re-runs its matching from scratch via the
  // remount key, and the surrounding account + movements + tab badges come back fresh with it.
  // `reloadAutoMatch` is idle on a cash account and `reloadReconciliations` on a bank one (both
  // hooks are passed `null` there), so calling all of them is safe on either type.
  // Also the Edit modal's `onSaved`, so it goes through `reloadAccountAndList` (an edit changes
  // the name/type/bank columns of the list row).
  const handleReconciliationRefresh = useCallback(() => {
    reloadAccountAndList();
    reloadAutoMatch();
    reloadMovements();
    reloadReconciliations();
    // Forget the pairs hidden locally with "No es un rechazo": a stored dismissal (ETP-6359) is
    // never proposed again, so this only lets a pair whose dismissal was NOT stored (the answer had
    // no `dismissedLineId`, e.g. before the backend column exists) come back with the fresh run.
    clearDismissed();
    setReconciliationRefreshKey((k) => k + 1);
  }, [reloadAccountAndList, reloadAutoMatch, reloadMovements, reloadReconciliations, clearDismissed]);
  const movementsTabRef = useRef(null);
  const statementsTabRef = useRef(null);
  const runCsvExport = useCsvExport();

  // Statements export is context-aware: with statement(s) selected it streams
  // their LINES (Classic-style); with no selection it streams the currently
  // filtered statement HEADERS. Both reuse the existing bank-statements GET via
  // the generic `export=csv` flag, so the server handles large lists.
  const exportStatements = async () => {
    const tab = statementsTabRef.current;
    const selected = tab?.getSelectedStatementIds?.() ?? [];
    const safeName = (account?.name ?? 'statements').replace(/[^\w.-]+/g, '_');
    try {
      if (selected.length > 0) {
        await runCsvExport({
          path: STATEMENTS_API_PATH,
          params: {
            action: 'lines',
            statementIds: selected.join(','),
            columns: csvColumnSpec(LINE_CSV_COLUMNS, ui),
          },
          filename: `${safeName}_lines`,
        });
      } else {
        const filtered = tab?.getFilteredStatements?.() ?? statements;
        if (!filtered || filtered.length === 0) {
          toast.error(ui('financeAccountDetailExportEmpty'));
          return;
        }
        await runCsvExport({
          path: STATEMENTS_API_PATH,
          params: {
            FIN_Financial_Account_ID: account?.id ?? recordId,
            ids: filtered.map((s) => s.id).join(','),
            columns: csvColumnSpec(HEADER_CSV_COLUMNS, ui),
          },
          filename: `${safeName}_statements`,
        });
      }
      toast.success(ui('financeAccountDetailExportDone'));
    } catch {
      toast.error(ui('financeAccountDetailExportError'));
    }
  };

  // Movements export now also goes through the generic backend CSV flow
  // (`?export=csv`), so large lists stream from the server. Classic-parity
  // columns are pre-derived on the transaction rows; the front only sends the
  // filtered ids + column spec.
  const exportMovements = async () => {
    const rows = movementsTabRef.current?.getFilteredMovements() ?? movements;
    if (!rows || rows.length === 0) {
      toast.error(ui('financeAccountDetailExportEmpty'));
      return;
    }
    const safeName = (account?.name ?? 'movements').replace(/[^\w.-]+/g, '_');
    try {
      await runCsvExport({
        path: TRANSACTIONS_API_PATH,
        params: {
          FIN_Financial_Account_ID: account?.id ?? recordId,
          ids: rows.map((m) => m.id).join(','),
          columns: csvColumnSpec(MOVEMENT_CSV_COLUMNS, ui),
        },
        filename: `${safeName}_movements`,
      });
      toast.success(ui('financeAccountDetailExportDone'));
    } catch {
      toast.error(ui('financeAccountDetailExportError'));
    }
  };

  const handleExport = () => {
    if (activeTab === 'movements') {
      exportMovements();
      return;
    }
    if (activeTab === 'statements') {
      exportStatements();
    }
  };

  const accountName = account?.name ?? '';
  useSetPageMeta(
    {
      title: accountName,
      // `syncing={false}`: the header keeps showing the last-sync age during a sync — the banner
      // above the tabs is this view's one in-progress signal (ETP-6154, product decision).
      titleExtra: account ? (
        <SyncStatusInline account={account} syncing={false} data-testid="SyncStatusInline__f7dbb3" />
      ) : null,
      // ETP-6389 — Cuentas lives under Tesorería: same label as the sidebar group.
      breadcrumb: [
        { label: ui('treasury') },
        { label: ui('financeAccountsPageTitle'), href: '/financial-account' },
        { label: accountName },
      ],
    },
    [accountName, account?.type, account?.bankConnected, account?.bankConnectionPending, account?.lastSyncDate],
  );

  // ETP-4658 — this custom window never delegated to the generated AccountPage.jsx
  // (registry.js loads this file for "financial-account", not @generated/...), so it
  // never picked up the ETP-4520 access-tier guard despite the contract carrying a
  // real window.id. Checked here, after every other hook, so hook order stays stable
  // across renders regardless of the tier (mirrors custom/sales-invoice/index.jsx).
  // ETP-5205 v6 — the "read-only" tier is now also propagated (see windowReadOnly
  // below), threaded into DetailToolbarActions, MovementsTab, and their respective
  // modal render conditions. ETP-5457 closed the remaining tabs the same way:
  // ReconciliationTab (split panel), CashCloseTab and ImportedStatementsTab all take
  // `windowReadOnly` and hide/disable their write entry points. The Reconciliations
  // list tab has none (navigation only). UI-only: the backend is still the boundary.
  const windowAccessTier = useWindowAccess('94EAA455D2644E04AB25D93BE5157B6D');
  const windowReadOnly = windowAccessTier === 'read-only';
  if (windowAccessTier === 'none') {
    return <WindowAccessGuard windowId="94EAA455D2644E04AB25D93BE5157B6D" data-testid="WindowAccessGuard__financial-account" />;
  }

  // ETP-5034 — this window bypasses DetailView, so it needs its own copy of the guard: the
  // account list this detail is filtered out of yields `null` for an id that does not exist or
  // that this role/organization cannot see, which used to render the whole tab shell empty.
  // Placed after every hook, same rationale as the tier guard above.
  if (!account && !accountLoading) {
    return (
      <RecordUnavailable
        variant={accountError ? 'error' : 'notFound'}
        onBack={() => navigate('/financial-account')}
        data-testid="record-unavailable"
      />
    );
  }

  return (
    <TooltipProvider data-testid="TooltipProvider__f7dbb3">
      <div className="flex h-full flex-col overflow-hidden">

        {/* ETP-6154 — this account's "syncing" banner, hidden behind the Edit modal. */}
        {renderAccountBankSyncBanner(accountSyncs, { editOpen, windowReadOnly })}

        {/* Tab strip + Edit / Export button */}
        <div className="flex items-center justify-between border-b border-[hsl(var(--border-subtle))] pl-0 pr-2">
          <DetailTabs
            value={activeTab}
            onValueChange={handleTabChange}
            isCash={account ? isCashAccount : undefined}
            showCustomFields={showCustomFields}
            badges={{
              movements: movements.length,
              reconciliation: account?.pendingCount ?? 0,
              // ETP-6151: only behind the flag `psd2-statement-import-settings` (undefined = no
              // badge, tab as on develop). Total statement headers of the account, unfiltered.
              statements: statementsTabBadge(importSettingsEnabled, statements, statementsLoading),
              reconciliationList: reconciliations.length,
            }}
            data-testid="DetailTabs__f7dbb3" />
          <DetailToolbarActions
            activeTab={activeTab}
            isCashAccount={isCashAccount}
            ui={ui}
            onRefresh={handleReconciliationRefresh}
            onEdit={() => setEditOpen(true)}
            onAutoMatch={openAutoMatch}
            onExport={handleExport}
            windowReadOnly={windowReadOnly}
            data-testid="DetailToolbarActions__f7dbb3" />
        </div>

        {/* Tab content */}
        <div className="flex flex-1 flex-col overflow-auto">
          {activeTab === 'movements' && (
            <MovementsTab
              ref={movementsTabRef}
              account={account}
              totals={totals}
              movements={movements}
              enabledDimensions={enabledDimensions}
              headerDimensions={headerDimensions}
              trxTypes={trxTypes}
              accountOrgId={accountOrgId}
              paymentMethods={paymentMethods}
              loading={movementsLoading}
              onReload={reloadMovementsAndList}
              highlightTxnId={highlightTxnId}
              txnUnbounded={txnUnbounded}
              autoOpenNewMovement={autoOpenNewMovement}
              windowReadOnly={windowReadOnly}
              data-testid="MovementsTab__f7dbb3" />
          )}
          {/* ETP-4795: a cash drawer is closed, not reconciled against a bank statement, so
              cash accounts get the cash-close screen in this tab instead of the split panel. */}
          {activeTab === 'reconciliation' && (isCashAccount ? (
            <CashCloseTab
              key={reconciliationRefreshKey}
              account={account}
              // The confirmed close becomes a new row of the Reconciliations tab and bumps its
              // badge count, and that list is fetched here (not inside the tab), so it has to be
              // reloaded too — otherwise the close only shows up after a manual page refresh.
              onCloseSuccess={() => { reloadAccountAndList(); reloadMovements(); reloadReconciliations(); }}
              windowReadOnly={windowReadOnly}
              data-testid="CashCloseTab__f7dbb3" />
          ) : (
            <ReconciliationTab
              key={reconciliationRefreshKey}
              account={account}
              paymentMethods={paymentMethods}
              onReconcileSuccess={() => { reloadAccountAndList(); reloadMovements(); reloadAutoMatch(); }}
              windowReadOnly={windowReadOnly}
              bounceReview={autoMatchReview.panel}
              data-testid="ReconciliationTab__f7dbb3" />
          ))}
          {activeTab === 'statements' && (
            <ImportedStatementsTab
              ref={statementsTabRef}
              account={account}
              windowReadOnly={windowReadOnly}
              onSynced={reloadAccountAndList}
              onStatementsChanged={reloadStatements}
              data-testid="ImportedStatementsTab__f7dbb3" />
          )}
          {activeTab === 'reconciliationList' && (
            <ReconciliationListTab
              account={account}
              reconciliations={reconciliations}
              loading={reconciliationsLoading}
              onRefresh={reloadReconciliations}
              data-testid="ReconciliationListTab__f7dbb3" />
          )}
          {/* Mounted while the capability is on, active or not (as DetailView mounts its tab-placement
              tabs), so it can report a window without active fields and hide its own trigger. */}
          {customFieldsEnabled && (
            <div hidden={activeTab !== 'customFields'} className="p-4" data-testid="financial-account-custom-fields">
              <CustomFieldsTab
                recordId={recordId}
                data={account ?? {}}
                spec="financial-account"
                entity="account"
                accessReadOnly={windowReadOnly}
                onVisibilityChange={setCustomFieldsHasDefinitions}
                data-testid="CustomFieldsTab__f7dbb3" />
            </div>
          )}
        </div>
      </div>
      <AutoMatchSuggestionModal
        accountId={recordId}
        accountName={account?.name ?? ''}
        groups={autoMatchGroups}
        kpis={autoMatchKpis}
        bounceAiAssessments={autoMatchAi}
        currency={account?.currencyIso ?? 'EUR'}
        open={autoMatchOpen && !isCashAccount && !windowReadOnly}
        onClose={closeAutoMatch}
        onSuccess={handleAutoMatchSuccess}
        onChanged={handleAutoMatchPairsExcluded}
        // ETP-5581 — the checks live in the host, so closing the modal for "Revisar en el panel"
        // and reopening it with the Automatch button keeps them while the suggestions do not reload.
        selection={autoMatchReview.selection}
        dismissedPairKeys={autoMatchReview.dismissedKeys}
        onReviewPair={handleReviewPair}
        // ETP-5581 — what the apply reports as `sent_to_panel`, and how this opening happened, for
        // the bounce-suggestion KPI events.
        sentToPanelKeys={autoMatchReview.sentToPanelKeys}
        autoOpened={autoMatchAutoOpened}
        // Same shape ReconciliationTab hands the split panel — the modal names the accounting
        // account a near-match difference will be posted to.
        glItemDifference={account?.glItemDifferenceId
          ? { id: account.glItemDifferenceId, name: account.glItemDifferenceName || '' }
          : null}
        data-testid="AutoMatchSuggestionModal__f7dbb3" />
      <EditAccountModal
        open={editOpen && !windowReadOnly}
        account={account}
        onClose={() => setEditOpen(false)}
        // The SAME full reload the header's refresh button performs, not just the account. Editing
        // an account changes automatch INPUTS — the amount/date tolerances and the difference
        // account — so reloading only the account left the previously fetched suggestions in place:
        // after configuring the accounting account the modal still opened empty, and pressing
        // refresh by hand was the only way to see the matches that configuration had just enabled.
        onSaved={handleReconciliationRefresh}
        onArchive={(acc) => { setEditOpen(false); setArchiveTarget(acc); }}
        onDelete={(acc) => { setEditOpen(false); setDeleteTarget(acc); }}
        onConnect={(acc) => { setEditOpen(false); bankConnectionFlow.startConnect(acc); }}
        data-testid="EditAccountModal__f7dbb3" />
      <ArchiveAccountDialog
        open={!!archiveTarget}
        account={archiveTarget}
        onClose={() => setArchiveTarget(null)}
        // Archiving takes the account out of the list, so there is nothing left to look at here —
        // go back. Restoring leaves you on a perfectly valid account, so stay and just refresh.
        // Either way the list's cached rows are now wrong (ETP-5522), hence the invalidation.
        onArchived={() => {
          const wasUnarchive = archiveTarget?.active === false;
          setArchiveTarget(null);
          if (wasUnarchive) {
            reloadAccountAndList();
          } else {
            invalidateAccountList();
            navigate('/financial-account');
          }
        }}
        data-testid="ArchiveAccountDialog__f7dbb3" />
      <DeleteAccountDialog
        open={!!deleteTarget}
        account={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        // A real delete removes the account outright — same "nothing left to look at" reasoning
        // as the archive-branch above, unconditionally (there is no restore-and-stay case here).
        onDeleted={() => { setDeleteTarget(null); invalidateAccountList(); navigate('/financial-account'); }}
        data-testid="DeleteAccountDialog__f7dbb3" />
      <BankConnectionFlowUI flow={bankConnectionFlow} data-testid="BankConnectionFlowUI__f7dbb3" />
    </TooltipProvider>
  );
}

/**
 * Window entry point for `financial-account`, resolved through
 * `registry.js`'s customLoaders (which win over windowLoaders).
 *
 * Mirrors the split used by `custom/sales-invoice/index.jsx`, inverted: there the
 * DETAIL delegates to the generated page and the list is hand-rolled; here the
 * LIST is the generated page (ListView + the AccountsHeaderTable slot, driven by
 * decisions.json) and the DETAIL stays hand-written above.
 *
 * `recordId` is passed down by WindowLoader from the `:windowName/:recordId` route;
 * it is explicitly NOT forwarded to the generated page, whose own `if (recordId)`
 * branch would otherwise render the generic DetailView instead of our tabs.
 */
export default function FinancialAccountWindow(props) {
  // ETP-6154 — one bank-sync state for the whole window (list, detail tabs, Edit modal), so the
  // four sync entry points disable and spin together and never fire concurrent syncs.
  return (
    <BankSyncProvider data-testid="BankSyncProvider__f7dbb3">
      <FinancialAccountWindowBody {...props} data-testid="FinancialAccountWindowBody__f7dbb3" />
    </BankSyncProvider>
  );
}

// ListView's default grid: only ACTIVE accounts (Estado = Activa). The user widens it from the
// Estado dropdown (Archivada / Todos los estados). It is a DEFAULT, not a forced filter: a list
// state saved by ListView's session snapshot (list -> account -> list, F5) wins over it, and an
// explicit "Todos los estados" is saved as such. Module-level so ListView's lazy state init
// compares against a stable object. Same mechanism as sales-invoice/index.jsx.
const INITIAL_COLUMN_FILTERS = {
  active: { mode: 'enumLabel', value: ['true'], originalValue: 'true' },
};

/**
 * The list half of the window: the generated AccountPage (ListView + the AccountsHeaderTable slot,
 * driven by decisions.json). ListView draws the whole standard bar — type tabs, Estado, "Filtros",
 * sort, refresh, "Reglas de matcheo" and "Nueva cuenta" — so filters persist through its own
 * session snapshot. A component of its own so the wizard's open state and `useUI` sit above the
 * `recordId` branch.
 */
function FinancialAccountList(props) {
  const ui = useUI();
  const [wizardOpen, setWizardOpen] = useState(false);
  const wizard = useMemo(() => ({ open: wizardOpen, setOpen: setWizardOpen }), [wizardOpen]);
  return (
    <NewAccountWizardContext.Provider value={wizard}>
      <AccountPage
        {...props}
        recordId={undefined}
        // ListView pads the table region horizontally by default (`px-2`). The slot draws its own
        // full-bleed rule between the KPI panel and the rows, which the padding would inset from
        // both edges. The slot handles its own inner spacing instead.
        tablePaddingX=""
        // ETP-5111 — no `isRowDeletable` here any more (the prop is gone from ListView): the
        // unified delete rule is "let the user try, then explain the failure", so the bulk-delete
        // button stays enabled even when the selection includes an account with dependent
        // records. The per-row "Eliminar cuenta" kebab item (AccountRowMenu) still reads
        // `row.deletable` directly and is unaffected.
        //
        // `listViewOptions` is NOT passed: the window's options (`tableOwnsScroll`, the "Reglas de
        // matcheo" `toolbarLinks`) come from decisions.json through the generated page. Passing
        // one here would shadow them (`{...props}` is spread after the generated props).
        onNew={() => setWizardOpen(true)}
        newLabel={ui('financeAccountsNewAccount')}
        initialColumnFilters={INITIAL_COLUMN_FILTERS}
        data-testid="AccountPage__f7dbb3" />
    </NewAccountWizardContext.Provider>
  );
}

function FinancialAccountWindowBody(props) {
  if (props.recordId) {
    return <FinancialAccountDetail recordId={props.recordId} data-testid="FinancialAccountDetail__f7dbb3" />;
  }
  return <FinancialAccountList {...props} data-testid="FinancialAccountList__f7dbb3" />;
}
