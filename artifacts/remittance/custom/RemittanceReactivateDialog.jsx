import { useState } from 'react';
import { createPortal } from 'react-dom';
import { WarningIcon } from '@phosphor-icons/react';
import { toast } from '@/lib/notify.jsx';
import { useUI } from '@/i18n';
import { translateBackendError } from '@/lib/backendErrors.js';
import ActionChoiceModal from '@/components/contract-ui/ActionChoiceModal.jsx';
import { InfoBanner } from '@/components/InfoBanner';
import { RemittanceBannerText } from './RemittanceStatusChange.jsx';

/**
 * ETP-6516 (Figma «¿Reactivar esta remesa?») — «Reactivar» (the `reactivate` header process, style
 * `primary-danger`, routed by RemittanceProcessConfirmModal). Built on ActionChoiceModal with no options,
 * like the step dialogs: what reactivating does (the payments created on confirm are deleted and the
 * remittance is editable again) and, on a remittance Enviada al banco (SB), an amber warning that the
 * bank already has the file. Nothing is requested here: confirming runs the process through the
 * generic `onConfirm` (`hook.handleProcess` in DetailView, which toasts and re-reads the record), exactly
 * as the generic ConfirmDialog this replaces. `handleProcess` reports its own refusals; anything
 * `onConfirm` still throws is shown here (same wording path as the detail kebab's actions) and the
 * dialog stays open.
 */
export default function RemittanceReactivateDialog({ record, onConfirm, onClose }) {
  const ui = useUI();
  const [busy, setBusy] = useState(false);

  const handleReactivate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm?.();
    } catch (err) {
      toast.error(translateBackendError(err?.message, ui, {
        messageKeys: err?.messageKeys,
        messageParams: err?.messageParams,
      }) || ui('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const content = (
    <ActionChoiceModal
      title={ui('remittanceReactivateConfirmTitle')}
      options={[]}
      onCancel={() => { if (!busy) onClose?.(); }}
      onContinue={handleReactivate}
      loading={busy}
      primaryLabel={ui('remittanceReactivateAction')}
      loadingLabel={ui('remittanceReactivateAction')}
      primaryTone="danger"
      width={600}
      testId="remittance-reactivate-dialog"
      data-testid="ActionChoiceModal__remittance-reactivate">
      <div className="flex flex-col gap-4">
        <p className="m-0 text-base leading-6 text-foreground" data-testid="remittance-reactivate-body">
          {ui('remittanceReactivateConfirmBody')}
        </p>
        {/* The bank already has the file of a remittance Enviada al banco (SB): say what editing it means. */}
        {record?.remittanceStatus === 'SB' && (
          <InfoBanner tone="warning" icon={WarningIcon} dismissible={false} data-testid="remittance-reactivate-sent-warning">
            <RemittanceBannerText title={ui('remittanceReactivateSentWarningTitle')}>{ui('remittanceReactivateSentWarning')}</RemittanceBannerText>
          </InfoBanner>
        )}
      </div>
    </ActionChoiceModal>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
