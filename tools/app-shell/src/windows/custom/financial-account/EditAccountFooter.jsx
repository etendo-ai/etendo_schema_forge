import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  CaretDownIcon,
  FloppyDiskIcon,
  PlugIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { useSplitButtonDropdown } from './useSplitButtonDropdown';

const NEUTRAL_PILL = 'inline-flex items-center gap-2 rounded-full border border-[hsl(var(--border-control))] bg-card px-3 py-2 text-sm font-medium text-[hsl(var(--foreground))] shadow-[0_1px_2px_hsl(var(--foreground) / 0.05)] hover:bg-[hsl(var(--muted))] disabled:opacity-50';

function MenuItem({ icon: Icon, label, onClick, danger = false, testId, onDone }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => { onDone(); onClick?.(); }}
      data-testid={testId}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-[hsl(var(--muted))] ${danger ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(var(--foreground))]'}`}
    >
      <Icon
        className={`h-4 w-4 shrink-0 ${danger ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(var(--text-disabled))]'}`}
        data-testid="MoreActionsItemIcon__73027d" />
      {label}
    </button>
  );
}

/** Connection group of the menu, followed by its divider; renders nothing when no connection applies. */
function ConnectionMenuItems({ ui, connected, hasConnectionGroup, onDisconnect, onDeleteConnection, onDone }) {
  if (!hasConnectionGroup) return null;
  return (
    <>
      {connected ? (
        <MenuItem
          icon={PlugIcon}
          label={ui('financeAccountsMenuDisconnect')}
          onClick={onDisconnect}
          onDone={onDone}
          testId="bank-connection-disconnect"
          data-testid="MenuItem__disconnect" />
      ) : null}
      <MenuItem
        icon={TrashIcon}
        label={ui('financeAccountsBankConnectionDeleteAction')}
        onClick={onDeleteConnection}
        onDone={onDone}
        danger
        testId="bank-connection-delete-only"
        data-testid="MenuItem__delete-connection" />
      <div role="separator" className="my-1 h-px bg-[hsl(var(--border-subtle))]" data-testid="edit-account-more-actions-divider" />
    </>
  );
}

/**
 * ETP-6516 (Figma «Menu Más acciones»): the footer's left side is ONE outline dropdown, «Más acciones»,
 * in every state. It holds every account / connection action there is, each only where it applies
 * (same conditions as the buttons it replaces) and in this order:
 *   connection group — «Desconectar banco» (live connection), «Eliminar conexión» (live or deactivated link);
 *   divider (only when the group above is not empty);
 *   account group    — «Archivar cuenta» / «Desarchivar cuenta», «Eliminar cuenta» (deletable account).
 * Destructive items are red. Same handlers, same confirm dialogs, same disabled rule. Archive /
 * unarchive always applies, so the button always renders.
 *
 * Opens upward: the footer is the bottom edge of the modal, and a downward panel would hang off the
 * dialog. The panel is a plain absolutely-positioned child (not portaled).
 */
function MoreActionsMenu({
  ui, account, connected, reconnectable, deleteMode, busy, onArchive, onDelete, onDisconnect, onDeleteConnection,
}) {
  const { open, setOpen, ref } = useSplitButtonDropdown();
  const close = () => setOpen(false);
  const archived = account?.active === false;
  const hasConnectionGroup = connected || reconnectable;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((o) => !o)}
        data-testid="edit-account-more-actions"
        className={NEUTRAL_PILL}
      >
        {ui('financeAccountsMoreActions')}
        <CaretDownIcon
          className={`h-4 w-4 text-[hsl(var(--text-disabled))] transition-transform ${open ? 'rotate-180' : ''}`}
          data-testid="MoreActionsChevron__73027d" />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute bottom-full left-0 z-50 mb-1 w-56 overflow-hidden rounded-lg border border-[hsl(var(--border-subtle))] bg-card py-1 shadow-lg"
          data-testid="edit-account-more-actions-menu"
        >
          <ConnectionMenuItems
            ui={ui}
            connected={connected}
            hasConnectionGroup={hasConnectionGroup}
            onDisconnect={onDisconnect}
            onDeleteConnection={onDeleteConnection}
            onDone={close}
            data-testid="ConnectionMenuItems__73027d" />
          {archived ? (
            <MenuItem
              icon={ArrowCounterClockwiseIcon}
              label={ui('financeAccountsMenuUnarchive')}
              onClick={() => onArchive?.(account)}
              onDone={close}
              testId="edit-account-more-actions-unarchive"
              data-testid="MenuItem__unarchive" />
          ) : (
            <MenuItem
              icon={ArchiveIcon}
              label={ui('financeAccountsBankConnectionEditArchive')}
              onClick={() => onArchive?.(account)}
              onDone={close}
              danger
              testId="edit-account-more-actions-archive"
              data-testid="MenuItem__archive" />
          )}
          {deleteMode && !archived ? (
            <MenuItem
              icon={TrashIcon}
              label={ui('financeAccountsMenuDelete')}
              onClick={() => onDelete?.(account)}
              onDone={close}
              danger
              testId="edit-account-more-actions-delete"
              data-testid="MenuItem__delete" />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function EditFooter({
  ui, account, connected, reconnectable, busy, canSave, deleteMode,
  onArchive, onDelete, onDisconnect, onDeleteConnection, onCancel, onSave,
}) {
  return (
    // ETP-4872 — px-6/pb-6 replace the padding `DialogContent` used to provide on every side
    // (now `p-0`); the top gap to the scrollable body above comes from DialogContent's `gap-4`.
    <div className="flex items-center justify-between gap-2 border-t border-[hsl(var(--border-subtle))] px-6 pb-6 pt-4" data-testid="edit-account-footer">
      <div className="flex items-center gap-3">
        <MoreActionsMenu
          ui={ui}
          account={account}
          connected={connected}
          reconnectable={reconnectable && !connected}
          busy={busy}
          deleteMode={deleteMode}
          onArchive={onArchive}
          onDelete={onDelete}
          onDisconnect={onDisconnect}
          onDeleteConnection={onDeleteConnection}
          data-testid="MoreActionsMenu__73027d" />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onCancel}
          data-testid="edit-account-cancel"
          className="rounded-full px-4 py-2 text-sm font-medium text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"
        >
          {ui('cancel')}
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={onSave}
          data-testid="edit-account-save"
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:bg-primary/40 disabled:hover:bg-primary/40"
        >
          <FloppyDiskIcon className="h-4 w-4" data-testid="Save__73027d" />
          {ui('financeAccountsEditSave')}
        </button>
      </div>
    </div>
  );
}
