import { useEffect, useRef, useState } from 'react';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import { useUI } from '@/i18n';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useApiFetch } from '@/auth/useApiFetch.js';
import RemittanceConfirmDialog from './RemittanceConfirmDialog.jsx';
import decisions from '../decisions.json';
import { RemittanceStatusChip } from './RemittanceStatusChange.jsx';
import { REMITTANCE_STATUS_STEPS, isStepAllowed, stepChipStatus } from './remittanceStatusFlow.js';
import { useRemittanceDirection } from './remittanceDirection.js';
import { registerRecordRefresh } from './dueSettledLinesStore.js';

// The flow's statuses and the step that moves a remittance there live in remittanceStatusFlow.js, shared
// with the grid's row menu: PR -> SB (markSent), SB -> PR (markPendingSend, the way back) and PR or SB ->
// Cobrada/Pagada (markCollected). Each step is offered by its own declared displayLogicRaw.

/** The statuses the selector is offered on: a Pendiente de envío or Enviada al banco remittance. */
export const SELECTABLE_STATUSES = new Set(['PR', 'SB']);

/**
 * ETP-6247 — the header status chip as a status selector (the Linear / Jira / Holded pattern), in the
 * window's `topbarExtra` slot. On a Pendiente de envío (PR) or Enviada al banco (SB) remittance it
 * replaces the plain status pill (hidden for those statuses by WINDOW_HIDE_STATUS_PILL_FOR) with the
 * same chip plus a chevron; clicking it opens a popover that lists the three flow statuses as chips:
 * the current one dimmed and marked, the valid transitions clickable (from PR: Enviada al banco and
 * Cobrada/Pagada; from SB: Pendiente de envío and Cobrada/Pagada). The settled chip reads «Pagada» on a
 * payment remittance (useRemittanceDirection). Choosing one opens the same dialog as the grid's row menu
 * (RemittanceSentDialog / RemittancePendingSendDialog / RemittanceCollectDialog, with the «A → B»
 * chips), which posts the action and refreshes the record through `onRefresh`. On any other status it
 * renders nothing: the plain pill stays as it is.
 */
/** The window event the header's «Confirmar» dispatches and ConfirmHost listens to; the route imports it. */
export const REMITTANCE_CONFIRM_EVENT = 'remittance:open-confirm-modal';
const CONFIRM_PROCESS = { name: 'confirm', ...decisions.window.processOverrides.confirm };

/**
 * ETP-6247 — hosts the «Confirmar» dialog. The header's primary «Confirmar» (the draftMode button of the
 * route, saved-first and disabled without lines) dispatches REMITTANCE_CONFIRM_EVENT; this opens the same
 * RemittanceConfirmDialog the declared process used to, only on a saved, pending remittance.
 *
 * CP-13: only OPENING depends on the remittance being pending. Once open, the dialog stays mounted
 * until it closes itself, so it can refresh the record behind it as soon as `confirm` succeeds (the
 * record turns processed, Pendiente de envío) while its success step is still on screen.
 */
function ConfirmHost({ data, apiBaseUrl, onRefresh }) {
  const [open, setOpen] = useState(false);
  const pending = Boolean(data?.id) && !(data?.processed === true || data?.processed === 'Y');
  useEffect(() => {
    if (!pending) return undefined;
    const handler = () => setOpen(true);
    window.addEventListener(REMITTANCE_CONFIRM_EVENT, handler);
    return () => window.removeEventListener(REMITTANCE_CONFIRM_EVENT, handler);
  }, [pending]);
  if (!open) return null;
  return (
    <RemittanceConfirmDialog
      process={CONFIRM_PROCESS}
      record={data}
      apiBaseUrl={apiBaseUrl}
      onRefresh={onRefresh}
      onClose={() => setOpen(false)}
      data-testid="RemittanceConfirmDialog__host" />
  );
}

/** The topbarExtra slot: the confirm dialog host and the status selector. */
export default function RemittanceStatusSelector(props) {
  // ETP-6516 — DetailView's own record + lines refetch (the `onRefresh` it hands to this slot) is shared through
  // dueSettledLinesStore, so the ↺ of a flagged line in the grid refreshes the lines in place instead of reloading
  // the page. The latest callback is read through a ref: DetailView passes a new arrow on every render.
  const remittanceId = props.data?.id;
  const onRefreshRef = useRef(props.onRefresh);
  onRefreshRef.current = props.onRefresh;
  useEffect(() => (remittanceId ? registerRecordRefresh(remittanceId, () => onRefreshRef.current?.()) : undefined), [remittanceId]);
  return (
    <>
      <ConfirmHost data={props.data} apiBaseUrl={props.apiBaseUrl} onRefresh={props.onRefresh} data-testid="ConfirmHost__selector" />
      <StatusChipSelector {...props} data-testid="StatusChipSelector__selector" />
    </>
  );
}

function StatusChipSelector({ data, apiBaseUrl, onRefresh }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const direction = useRemittanceDirection(data, apiFetch);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(null);
  const current = data?.remittanceStatus;
  if (!data?.id || !SELECTABLE_STATUSES.has(current)) return null;
  const StepDialog = step?.Dialog ?? null;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={ui('remittanceChangeStatus')}
            title={ui('remittanceChangeStatus')}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            data-testid="remittance-status-selector">
            <RemittanceStatusChip status={current} data-testid="RemittanceStatusChip__selector" />
            <CaretDownIcon className="mr-1 h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" data-testid="ChevronDown__selector" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto min-w-[200px] p-2" data-testid="remittance-status-menu">
          <div role="menu" className="flex flex-col gap-1">
            {REMITTANCE_STATUS_STEPS.map((flowStep) => {
              const { status, Dialog } = flowStep;
              const isCurrent = status === current;
              const allowed = Boolean(Dialog) && isStepAllowed(flowStep.process, data);
              return (
                <button
                  key={status}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isCurrent}
                  disabled={!allowed}
                  aria-current={isCurrent ? 'true' : undefined}
                  data-current={isCurrent ? 'true' : undefined}
                  data-testid={`remittance-status-option-${status}`}
                  onClick={() => { if (isCurrent) return; setOpen(false); setStep({ Dialog }); }}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left transition-colors',
                    isCurrent ? 'cursor-default bg-muted/60' : allowed ? 'cursor-pointer hover:bg-secondary' : 'cursor-not-allowed opacity-50',
                  )}>
                  <RemittanceStatusChip status={stepChipStatus(flowStep, direction)} data-testid="RemittanceStatusChip__option" />
                  {isCurrent && <CheckIcon className="h-4 w-4 shrink-0 text-foreground" weight="bold" aria-hidden="true" data-testid="remittance-status-option-check" />}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      {StepDialog && (
        <StepDialog
          record={data}
          apiBaseUrl={apiBaseUrl}
          onRefresh={onRefresh}
          onClose={() => setStep(null)}
          data-testid="StepDialog__selector" />
      )}
    </>
  );
}
