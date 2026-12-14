import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '@/lib/notify.jsx';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { fileActionErrorMessage, markRemittancePendingSend } from './remittanceFileApi.js';
import RemittanceStatusChange, { RemittanceStatusNote } from './RemittanceStatusChange.jsx';
import { directionalKey, useRemittanceDirection } from './remittanceDirection.js';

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
  // The closing sentence reads «Pagada» / «las transferencias» on a payment remittance.
  const direction = useRemittanceDirection(record, apiFetch);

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
      primaryLabel={ui('remittanceConfirmChange')}
      loadingLabel={ui('remittanceConfirmChange')}
      primaryTone="primary"
      testId="remittance-pending-send-dialog"
      data-testid="ActionChoiceModal__remittance-pending-send">
      <RemittanceStatusChange from="SB" to="PR" data-testid="RemittanceStatusChange__pending-send">
        <RemittanceStatusNote testId="remittance-pending-send-effect">
          {ui(directionalKey('remittancePendingSendEffect', direction))}
        </RemittanceStatusNote>
      </RemittanceStatusChange>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
