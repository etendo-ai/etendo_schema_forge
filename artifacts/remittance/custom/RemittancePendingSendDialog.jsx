import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { fileActionErrorMessage, markRemittancePendingSend } from './remittanceFileApi.js';
import RemittanceStatusChange from './RemittanceStatusChange.jsx';

/**
 * ETP-6247 — «Volver a pendiente de envío» (`markPendingSend`, SB -> PR): the way back of «Pasar a
 * Enviada al banco», for a remittance marked as sent by mistake or that the bank did not take. Same
 * shape as RemittanceSentDialog (ActionChoiceModal with no options): the status change as two chips
 * («Enviada al banco → Pendiente de envío») and one sentence of what it does (informational: only the
 * status changes, payments and invoices are untouched). It posts the action itself; success toasts,
 * refreshes and closes, a refusal toasts (translated) and keeps the dialog open. Chosen from the header
 * status selector and the grid's row menu (remittanceStatusFlow.js).
 */
export default function RemittancePendingSendDialog({ record, apiBaseUrl, onRefresh, onClose }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const [busy, setBusy] = useState(false);

  const handleBack = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await markRemittancePendingSend(apiFetch, record?.id);
      toast.success(ui('remittancePendingSendSuccess'));
      onRefresh?.();
      onClose?.();
    } catch (err) {
      toast.error(fileActionErrorMessage(err, ui, 'remittanceMarkPendingSendError'));
      setBusy(false);
    }
  };

  const content = (
    <ActionChoiceModal
      title={ui('remittancePendingSendTitle')}
      options={[]}
      onCancel={() => { if (!busy) onClose?.(); }}
      onContinue={handleBack}
      loading={busy}
      primaryLabel={ui('remittanceBackToPendingSend')}
      loadingLabel={ui('remittanceBackToPendingSend')}
      testId="remittance-pending-send-dialog"
      data-testid="ActionChoiceModal__remittance-pending-send">
      <div className="flex flex-col gap-5">
        <RemittanceStatusChange from="SB" to="PR" data-testid="RemittanceStatusChange__pending-send" />
        <p className="m-0 text-center text-sm text-[hsl(var(--muted-foreground))]" data-testid="remittance-pending-send-effect">
          {ui('remittancePendingSendEffect')}
        </p>
      </div>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
