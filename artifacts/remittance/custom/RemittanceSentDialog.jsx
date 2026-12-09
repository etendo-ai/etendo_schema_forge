import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from '@/lib/notify.jsx';
import { useUI } from '@/i18n';
import { useApiFetch } from '@/auth/useApiFetch.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { fileActionErrorMessage, markRemittanceSent } from './remittanceFileApi.js';
import RemittanceStatusChange, { RemittanceStatusNote } from './RemittanceStatusChange.jsx';
import { directionalKey, useRemittanceDirection } from './remittanceDirection.js';

/**
 * ETP-6247 — «Pasar a Enviada al banco» (`markSent`, `confirmModal`, routed by
 * RemittanceProcessConfirmModal). Built on ActionChoiceModal with no options, like the collect
 * dialog: the status change as two chips («Pendiente de envío → Enviada al banco») and a gray note
 * of what it does (informational: nothing is created or settled; ETP-6516 Figma «¿Marcar como enviada al banco?»). It posts the action itself;
 * success toasts, refreshes and closes, a refusal toasts (translated) and keeps the dialog open.
 */
export default function RemittanceSentDialog({ record, apiBaseUrl, onRefresh, onClose }) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const [busy, setBusy] = useState(false);
  // CP-14: «Después podrás pasarla a Cobrada» reads «Pagada» on a payment remittance.
  const direction = useRemittanceDirection(record, apiFetch);

  const handleSent = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await markRemittanceSent(apiFetch, record?.id);
      toast.success(ui('remittanceSentSuccess'));
      onRefresh?.();
      onClose?.();
    } catch (err) {
      toast.error(fileActionErrorMessage(err, ui, 'remittanceMarkSentError'));
      setBusy(false);
    }
  };

  const content = (
    <ActionChoiceModal
      title={ui('remittanceSentTitle')}
      options={[]}
      onCancel={() => { if (!busy) onClose?.(); }}
      onContinue={handleSent}
      loading={busy}
      primaryLabel={ui('remittanceConfirmChange')}
      loadingLabel={ui('remittanceConfirmChange')}
      primaryTone="primary"
      testId="remittance-sent-dialog"
      data-testid="ActionChoiceModal__remittance-sent">
      <RemittanceStatusChange from="PR" to="SB" data-testid="RemittanceStatusChange__sent">
        <RemittanceStatusNote testId="remittance-sent-effect">
          {ui(directionalKey('remittanceSentEffect', direction))}
        </RemittanceStatusNote>
      </RemittanceStatusChange>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
