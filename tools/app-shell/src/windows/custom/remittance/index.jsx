import { Suspense, useCallback, useMemo, useState } from 'react';
import { lazyWithPreloadRecovery } from '@/lib/lazyWithPreloadRecovery.js';
import './remittance-lines.css';
import { ClockIcon, DownloadSimpleIcon } from '@phosphor-icons/react';
import { toast, useNotificationStyle } from '@/lib/notify.jsx';
import { useAuthOptional } from '@etendo-ai/app-shell-core/auth';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useUI } from '@/i18n';
import { formatCurrency } from '@/lib/formatCurrency.js';
import { useWindowAccess } from '@/auth/AuthContext.jsx';
import { ListProgressBar } from '@/components/contract-ui/ListProgressBar.jsx';
import { AccessDeniedMessage } from '@/components/access/ProcessAccessGuard.jsx';
import { useCapabilitiesSafe } from '@/hooks/useCapabilitiesSafe.js';
import { SEPA_REMITTANCES_CAPABILITY, isCapabilityVisible } from '@/lib/capabilityVisibility.js';
import decisions from '@generated/remittance/decisions.json';
import { RemittanceFlowChip } from '@generated/remittance/custom/RemittanceStatusChange.jsx';
import {
  REMITTANCE_STATUS_STEPS,
  REMITTANCE_STEP_DIALOGS,
  isStepAllowed,
} from '@generated/remittance/custom/remittanceStatusFlow.js';
import { FILE_STATUSES, downloadRemittanceFileNotifying } from '@generated/remittance/custom/remittanceFileApi.js';
import { refreshLineAndUpdate } from '@generated/remittance/custom/RemittanceFileCard.jsx';
import { useConfirmBlockedByReadiness, useDueSettledLines } from '@generated/remittance/custom/dueSettledLinesStore.js';
import RemittanceDownloadButton from '@generated/remittance/custom/RemittanceDownloadButton.jsx';
import { REMITTANCE_CONFIRM_EVENT } from '@generated/remittance/custom/RemittanceStatusSelector.jsx';
import RemittanceApp from '@generated/remittance/generated/web/remittance/index.jsx';
import { InPlaceAmountOverrideContext } from '@/components/contract-ui/InPlaceAmountOverrideContext.js';
import { RecordPreviewContext } from '@/components/contract-ui/RecordPreviewContext.js';
import { parseInvoicePreviewTarget } from '@/components/contract-ui/invoicePreviewTarget.js';

// Loaded when the first preview opens: the drawer brings the PDF viewer, which the list and the form never need.
const InvoicePreviewDrawer = lazyWithPreloadRecovery(() => import('@/components/contract-ui/InvoicePreviewDrawer.jsx'));

/**
 * Classic "Remittance" AD window (module org.openbravo.module.remittance): the page's access
 * anchor. It is the same id as the sidebar entry (`menu.json` → `accessWindowId`), the generated
 * page's own `useWindowAccess` check, and the Financiero template-role grant
 * (`TemplateRoleWindowAccess`) in com.etendoerp.go.
 */
export const REMITTANCE_WINDOW_ID = 'FF8080812E71F7C7012E71FD0499001B';

/**
 * ETP-6247 — «Guardar» neutral + «Confirmar» primary, as Sales Order: the generic draftMode pair, with a
 * custom `onConfirm` that opens the window's own confirm dialog (hosted by RemittanceStatusSelector, listening to
 * this event). «Confirmar» is always there while the remittance is pending (new or saved) and disabled while it has
 * no lines (`disableWhenEmpty`, with `disabledEmptyTitleKey` as its tooltip); a pending edit is saved first.
 */
// `label` is a genericLabels KEY, not display text: saveActions renders it through `ui(draftMode.label)`.
// i18n-allowlist: ["confirm"]
export const REMITTANCE_DRAFT_MODE = {
  enabled: true,
  label: 'confirm',
  disableWhenEmpty: true,
  disabledEmptyTitleKey: 'remittanceConfirmNeedsLines',
  onConfirm: () => window.dispatchEvent(new CustomEvent(REMITTANCE_CONFIRM_EVENT)),
  // Disabled, with a tooltip pointing at «Resuelve esto para poder confirmar», while the readiness card reports
  // problems; enabled while it loads or failed (the dialog's own check is the safety net).
  useConfirmBlock: (record, ui) => (useConfirmBlockedByReadiness(record?.id) ? ui('remittanceConfirmBlockedByReadiness') : null),
};

/**
 * The detail status pill's per-code tones: the status field's own `enumVariants` in decisions.json,
 * the same map the grid chip honours, so the two cannot diverge. The generated page emits only
 * `statusEnumLabels`, so this route hands the map to DetailView (`statusEnumVariants`, the prop
 * DocumentStatusPill reads) through the props the page spreads onto it. The caller's own props win.
 */
export const REMITTANCE_STATUS_VARIANTS = decisions.entities.remittance.fields.remittanceStatus.enumVariants;

/**
 * The form's trash icon (DetailView `deletableStatuses`, on top of hideDeleteWhenComplete): PE, Pending,
 * is the one remittance status that is not processed yet. It is declared here, per window, and not in
 * the shared DELETABLE_DOC_STATUSES because 'PE' means «Accounting Error» in every other window's
 * document-status list. The list row's trash follows `rowQuickActions.actions.delete.visibleWhen`.
 */
export const REMITTANCE_DELETABLE_STATUSES = ['PE'];

// ETP-6247 — the grid's row menu (⋮): one «Cambiar estado» entry with a submenu that lists the flow's
// statuses as chips (Pendiente de envío, Enviada al banco, Cobrada/Pagada), as Holded does. The steps are
// the header selector's own (remittanceStatusFlow.js): same order, same dialogs and the same visibility
// (each action's declared displayLogicRaw, evaluated on the row), so from PR «Enviada al banco» and
// «Cobrada/Pagada» are clickable, from SB «Pendiente de envío» (the way back) and «Cobrada/Pagada»; the
// current status stays listed but dimmed. The settled chip reads «Pagada» on a payment row
// (RemittanceFlowChip). The entry is hidden on a row with no transition at all (PE, CT, PT, CP, PP,
// AN). `RowQuickActions` runs a submenu item's `onClick` for a host-owned dialog (the pattern of the
// invoice windows), so the route keeps the open step and refreshes the grid through `refreshTrigger`
// when the dialog finishes.

// «Descargar fichero» is offered on a row that has been confirmed (FILE_STATUSES: it has a file); PE has
// none yet and AN is voided.

/**
 * The row menu's entries for one row: «Cambiar estado» (when a transition exists) and «Descargar
 * fichero» (when the row was confirmed). `openStep({ name, row })` opens a step dialog;
 * `downloadFile(row)` downloads the main SEPA file; `apiBaseUrl` lets each settled chip read the row's
 * direction.
 */
export function buildRowMenuActions(row, openStep, downloadFile, apiBaseUrl) {
  const actions = [];
  if (REMITTANCE_STATUS_STEPS.some(({ process }) => isStepAllowed(process, row)) && row?.remittanceStatus != null) {
    actions.push({
      key: 'changeStatus',
      labelKey: 'remittanceChangeStatus',
      submenuTitleKey: 'selectStatus',
      icon: ClockIcon,
      submenu: REMITTANCE_STATUS_STEPS.map(({ status, process }) => ({
        key: status,
        content: <RemittanceFlowChip status={status} record={row} apiBaseUrl={apiBaseUrl} data-testid="RemittanceFlowChip__row" />,
        selected: row?.remittanceStatus === status,
        disabled: !isStepAllowed(process, row),
        onClick: ({ row: clicked }) => openStep({ name: process, row: clicked }),
      })),
    });
  }
  if (FILE_STATUSES.has(row?.remittanceStatus)) {
    actions.push({
      key: 'downloadFile',
      labelKey: 'remittanceFileDownload',
      icon: DownloadSimpleIcon,
      onClick: ({ row: clicked }) => downloadFile?.(clicked),
    });
  }
  return actions;
}

/**
 * ETP-6148 — route entry of the Remittance window (Tesorería › Remesas since ETP-6247). The generated page
 * already turns away a role without window access, but it knows nothing about the per-account
 * rollout. The sidebar only hides the entry, so a URL typed by hand lands here, and this guard
 * checks both axes before mounting the generated window: the `sepaRemittances` capability (the
 * `sepa-remittances` flag, evaluated by the backend in `SFWindowAccessMap`) and the role's window
 * access. Either one missing shows the same access-denied screen, which does not reveal whether
 * the feature exists. With the flag off the remittance handlers answer 403 anyway; this guard
 * keeps the user from reaching a page of failing requests.
 *
 * Same shape as the invoice-inbox route guard. Both hooks run before any return, so hook order is
 * stable. While the access maps are still loading (a reload or a deep link) they read as `{}`,
 * which would flash the access-denied screen, so until `accessLoaded` is true a progress bar
 * shows instead. Once loaded it still fails closed. Without an `AuthProvider` (unit tests), or
 * with an older core that does not publish `accessLoaded`, the maps are taken as loaded.
 */
export default function RemittanceRoute(props) {
  // ETP-6516 (Figma): this window's notifications are the centred design-system Alert, not the bottom-right toast.
  useNotificationStyle('centered');
  const [rowStep, setRowStep] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // ETP-6516 — an invoice link (a line's Factura, a row of «Seleccionar desde factura») opens the
  // invoice as a preview drawer over the remittance instead of navigating away. Every RecordLink
  // under this route asks the context; only invoice routes are previewed, any other link (a
  // contact, the account) navigates as it always did. «Abrir factura» in the drawer is the way to
  // the full invoice window.
  const [invoicePreview, setInvoicePreview] = useState(null);
  const recordPreview = useMemo(() => ({
    open: (to) => {
      const target = parseInvoicePreviewTarget(to);
      if (!target) return false;
      setInvoicePreview(target);
      return true;
    },
  }), []);
  const closeInvoicePreview = useCallback(() => setInvoicePreview(null), []);
  // decisions.json's own rowQuickActions config is re-stated here because the props the route passes
  // replace the generated page's `rowQuickActions` object as a whole.
  const ui = useUI();
  const apiFetch = useApiFetch(props.apiBaseUrl);
  // «Descargar fichero» of the row menu: the same on-the-fly download as the detail button
  // (`downloadFile`, nothing is stored on the remittance), nothing else is opened.
  const downloadRowFile = useCallback(
    (row) => downloadRemittanceFileNotifying(apiFetch, row.id, ui, toast),
    [apiFetch, ui],
  );
  // ETP-6516 — the ↺ inside «A remesar» of a line that «Antes de confirmar» flags (a payment arrived after it was
  // added) is the only way to refresh it (the panel only names the problem): the shared refresh (same API call, in-place refresh of lines + check and the toast, error handling), labelled with the free amount. Any other line keeps the normal reset.
  const dueSettled = useDueSettledLines();
  const amountOverride = useCallback((row, { currency } = {}) => {
    const flagged = dueSettled.lines[row?.id];
    if (!flagged) return null;
    const label = flagged.amount == null
      ? ui('remittanceLineRefresh')
      : ui('remittanceLineRefreshFromPending', { amount: formatCurrency(currency, flagged.amount) });
    return {
      label,
      onReset: () => refreshLineAndUpdate({ apiFetch, remittanceId: dueSettled.remittanceId, lineId: row.id, ui }),
    };
  }, [dueSettled, apiFetch, ui]);
  const rowQuickActions = useMemo(() => ({
    ...(decisions.window.rowQuickActions ?? {}),
    menuActions: ({ row }) => buildRowMenuActions(row, setRowStep, downloadRowFile, props.apiBaseUrl),
  }), [downloadRowFile, props.apiBaseUrl]);
  const capabilities = useCapabilitiesSafe();
  const tier = useWindowAccess(REMITTANCE_WINDOW_ID);
  const accessLoaded = useAuthOptional()?.accessLoaded;
  if (accessLoaded === false) {
    return (
      <ListProgressBar
        testId="remittance-access-loading"
        data-testid="ListProgressBar__6148a1" />
    );
  }
  if (!isCapabilityVisible(capabilities, SEPA_REMITTANCES_CAPABILITY) || tier === 'none') {
    return <AccessDeniedMessage data-testid="AccessDeniedMessage__6148a1" />;
  }
  // ETP-6148 round 3 — `saveActionsFirst` (DetailView prop, same opt-in as payment-in and
  // payment-out): Guardar renders to the left of Procesar / Reactivar, so the primary action is
  // the right-most button, as in Sales Invoice (whose Confirmar is the draftMode button that
  // already follows Guardar). Procesar is a declared process, which DetailView renders before
  // the save actions unless the window opts in. Order only: no saveBeforeProcesses.
  const StepDialog = rowStep ? REMITTANCE_STEP_DIALOGS[rowStep.name] : null;
  // ETP-6516 — `remittance-lines-figma` scopes remittance-lines.css (the Figma type scale of the lines
  // grid) to this window; `contents` keeps the wrapper out of the layout.
  return (
    <div className="contents remittance-lines-figma" data-testid="remittance-window">
      <RecordPreviewContext.Provider value={recordPreview}>
        <InPlaceAmountOverrideContext.Provider value={amountOverride}>
          <RemittanceApp
            statusEnumVariants={REMITTANCE_STATUS_VARIANTS}
            statusShowIcon={false}
            deletableStatuses={REMITTANCE_DELETABLE_STATUSES}
            draftMode={REMITTANCE_DRAFT_MODE}
            rowQuickActions={rowQuickActions}
            topbarSecondary={RemittanceDownloadButton}
            {...props}
            refreshTrigger={(props.refreshTrigger ?? 0) + refreshKey}
            saveActionsFirst
            data-testid="RemittanceApp__6148a1" />
        </InPlaceAmountOverrideContext.Provider>
      </RecordPreviewContext.Provider>
      {invoicePreview && (
        <Suspense fallback={null} data-testid="Suspense__412719">
          <InvoicePreviewDrawer
            spec={invoicePreview.spec}
            recordId={invoicePreview.id}
            apiBaseUrl={props.apiBaseUrl}
            onClose={closeInvoicePreview}
            data-testid="InvoicePreviewDrawer__remittance" />
        </Suspense>
      )}
      {StepDialog && (
        <StepDialog
          record={rowStep.row}
          apiBaseUrl={props.apiBaseUrl}
          onRefresh={() => setRefreshKey((k) => k + 1)}
          onClose={() => setRowStep(null)}
          data-testid="StepDialog__remittance-row" />
      )}
    </div>
  );
}
