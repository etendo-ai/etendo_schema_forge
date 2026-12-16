import { useUI } from '@/i18n';
import { PopupButton, PopupFooter, PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.jsx';

/**
 * Warns before a language change throws away unsaved form changes (ETP-5022).
 *
 * Switching language reloads the page — translated reference data is resolved server-side
 * per request, so data already fetched stays in the OLD language until re-fetched. That
 * reload discards whatever is unsaved, hence the confirmation.
 *
 * Deliberately offers only discard/cancel, no "save and switch": saving can fail on
 * validation or required fields, and a failed save followed by a reload would lose the
 * user's work while appearing to have saved it.
 *
 * @param {object} props
 * @param {boolean} props.open      whether the dialog is shown
 * @param {() => void} props.onConfirm  discard changes and switch (caller reloads)
 * @param {() => void} props.onCancel   keep editing, language unchanged
 */
export function LocaleChangeConfirmDialog({ open, onConfirm, onCancel }) {
  const ui = useUI();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onCancel?.(); }}
      data-testid="Dialog__locale-change">
      <DialogContent hideClose className="sm:max-w-lg" data-testid="locale-change-confirm-dialog">
        <PopupCloseButton onClick={onCancel} data-testid="PopupCloseButton__f067a4" />
        <DialogHeader data-testid="DialogHeader__locale-change">
          <DialogTitle data-testid="DialogTitle__locale-change">
            {ui('localeChangeConfirmTitle')}
          </DialogTitle>
          <DialogDescription data-testid="DialogDescription__locale-change">
            {ui('localeChangeConfirmBody')}
          </DialogDescription>
        </DialogHeader>
        <PopupFooter data-testid="DialogFooter__locale-change">
          <PopupButton
            variant="secondary"
            onClick={onCancel}
            data-testid="locale-change-cancel">
            {ui('cancel')}
          </PopupButton>
          <PopupButton
            variant="secondary"
            labelOnly
            onClick={onConfirm}
            data-testid="locale-change-discard">
            {ui('localeChangeDiscardAction')}
          </PopupButton>
        </PopupFooter>
      </DialogContent>
    </Dialog>
  );
}

export default LocaleChangeConfirmDialog;
