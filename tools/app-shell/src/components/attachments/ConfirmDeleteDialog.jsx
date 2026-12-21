import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { PopupButton, PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';
import { useUI } from '@/i18n';

/**
 * Simple confirmation dialog used before destructive or overwrite actions.
 *
 * Props:
 *   open           - Whether the dialog is visible.
 *   onClose        - () => void. Called on cancel.
 *   onConfirm      - () => void. Called on confirm.
 *   title          - Optional override for the dialog title (defaults to "Confirm").
 *   message        - Optional override for the confirmation message.
 *   confirmLabel   - Optional override for the confirm button label (defaults to "delete").
 *   confirmVariant - Optional confirm-button flavour: "destructive" (default) renders the danger PopupButton, any other value the primary one.
 */
export default function ConfirmDeleteDialog({ open, onClose, onConfirm, title, message, confirmLabel, confirmVariant = 'destructive' }) {
  const ui = useUI();

  const handleConfirm = () => {
    onConfirm?.();
    onClose?.();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => { if (!value) onClose?.(); }}
      data-testid="Dialog__4d1545">
      <DialogContent hideClose data-testid="confirm-delete-dialog">
        <PopupCloseButton onClick={() => onClose?.()} data-testid="PopupCloseButton__4d1545" />
        <DialogHeader data-testid="DialogHeader__4d1545">
          <DialogTitle data-testid="DialogTitle__4d1545">{title || ui('confirm')}</DialogTitle>
          <DialogDescription data-testid="DialogDescription__4d1545">
            {message || ui('attachmentsConfirmDelete')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter data-testid="DialogFooter__4d1545">
          <PopupButton variant="secondary" data-testid="confirm-delete-cancel" onClick={() => onClose?.()}>
            {ui('cancel')}
          </PopupButton>
          <PopupButton variant={confirmVariant === 'destructive' ? 'danger' : 'primary'} labelOnly data-testid="confirm-delete-confirm" onClick={handleConfirm}>
            {confirmLabel || ui('delete')}
          </PopupButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
