import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { PopupButton, PopupCloseButton } from '@/components/contract-ui/PopupButton.jsx';
import { useUI } from '@/i18n';

/**
 * "¿Deseas cerrar la ventana?" (ETP-6359): asked when the automatch modal is closed without
 * applying while rows are still selected. "Seguir trabajando" keeps the modal and its selection as
 * they were; "Cerrar" closes it and the selection is lost. Built on the project's `Dialog` with the
 * shared `PopupButton` — secondary for the safe choice, danger for the one that discards.
 *
 * @param {{ open: boolean, onKeep: () => void, onConfirm: () => void }} props
 */
export function AutoMatchCloseConfirmDialog({ open, onKeep, onConfirm }) {
  const ui = useUI();
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => { if (!v) onKeep(); }}
      data-testid="Dialog__a6f853">
      <DialogContent hideClose
        className="max-w-[456px] gap-0 p-0 py-2"
        data-testid="automatch-close-confirm">
        <PopupCloseButton onClick={onKeep} data-testid="PopupCloseButton__a6f853" />
        <DialogHeader className="gap-1 px-7 py-3" data-testid="DialogHeader__a6f853">
          <DialogTitle
            className="text-xl font-semibold leading-7 text-[hsl(var(--foreground))]"
            data-testid="DialogTitle__a6f853">
            {ui('financeReconcileAutomatchCloseTitle')}
          </DialogTitle>
          <DialogDescription
            className="text-sm leading-5 text-[hsl(var(--foreground))]"
            data-testid="DialogDescription__a6f853">
            {ui('financeReconcileAutomatchCloseBody')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter
          className="px-7 py-3 sm:justify-between"
          data-testid="DialogFooter__a6f853">
          <PopupButton
            variant="secondary"
            onClick={onKeep}
            data-testid="automatch-close-keep">
            {ui('financeReconcileAutomatchCloseKeep')}
          </PopupButton>
          <PopupButton
            variant="danger"
            labelOnly
            onClick={onConfirm}
            data-testid="automatch-close-confirm-action">
            {ui('financeReconcileAutomatchCloseConfirm')}
          </PopupButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AutoMatchCloseConfirmDialog;
