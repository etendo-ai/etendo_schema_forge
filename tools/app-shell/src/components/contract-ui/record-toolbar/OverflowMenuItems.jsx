import React from 'react';

/**
 * Kebab (⋮) entries for the record-toolbar actions that did not fit (ETP-5612). Listed first, top to
 * bottom in the order they had left to right on the toolbar, then a separator before the menu's
 * own items. Each entry runs the trigger's own handler (`onSelect`), so it behaves exactly like the
 * hidden button; a disabled trigger is a disabled entry with the same reason (`title`).
 * Same row look as DetailMoreActionsMenu's own actions.
 */
export default function OverflowMenuItems({ actions, withSeparator, onClose }) {
  return (
    <>
      {actions.map((action) => {
        const ActionIcon = action.icon;
        const disabled = !!action.disabled;
        return (
          <button
            key={action.id}
            type="button"
            data-testid={`menu-overflow-${action.id}`}
            disabled={disabled}
            title={action.title || undefined}
            onClick={() => {
              onClose();
              action.onSelect?.();
            }}
            className={`w-full text-left px-2 py-1 text-sm leading-6 transition-colors flex items-center gap-2 ${action.destructive
              ? 'text-destructive hover:bg-destructive/10'
              : 'text-foreground hover:bg-secondary'
              } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            style={{ fontFamily: 'Inter, sans-serif', fontWeight: 400 }}
          >
            {ActionIcon && (
              <ActionIcon
                className="h-4 w-4 flex-shrink-0 ml-1"
                style={{ color: action.destructive ? undefined : 'hsl(var(--text-disabled))' }}
                aria-hidden="true"
                data-testid="OverflowMenuItemIcon" />
            )}
            <span className={ActionIcon ? 'pl-1' : ''}>{action.label}</span>
          </button>
        );
      })}
      {withSeparator && <div role="separator" className="my-1 h-px bg-border" data-testid="menu-overflow-separator" />}
    </>
  );
}
