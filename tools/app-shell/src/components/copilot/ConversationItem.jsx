import * as React from 'react';
import {
  CheckIcon,
  PencilSimpleIcon,
  ArrowCounterClockwiseIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { Input } from '@/components/ui/input.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { formatShortRelative } from './unifiedConversations.js';

/**
 * ConversationItem — single conversation row with hover actions and inline rename.
 *
 * Props:
 *   conversation    {{ conversation_id: string, title: string }}
 *   isActive        {boolean}
 *   isArchived      {boolean}
 *   onSelect        {Function}
 *   onDelete        {Function}  archive (soft-delete) when not archived
 *   onRestore       {Function}  restore when archived
 *   onPermanentDelete {Function} hard-delete when archived
 *   onRename        {Function}  called with (newTitle: string)
 */
export function ConversationItem({
  conversation,
  isActive = false,
  isArchived = false,
  onSelect,
  onDelete,
  onRestore,
  onPermanentDelete,
  onRename,
}) {
  const ui = useUI();
  // Only the unified list (mergeConversations) carries `lastUpdate`, even when it is null.
  const hasTime = conversation.lastUpdate !== undefined;
  const [isRenaming, setIsRenaming] = React.useState(false);
  const [renameValue, setRenameValue] = React.useState('');
  const inputRef = React.useRef(null);

  const startRename = React.useCallback(
    (e) => {
      e.stopPropagation();
      setRenameValue(conversation.title || '');
      setIsRenaming(true);
    },
    [conversation.title],
  );

  React.useEffect(() => {
    if (isRenaming && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isRenaming]);

  const commitRename = React.useCallback(() => {
    const trimmed = renameValue.trim();
    if (trimmed && trimmed !== conversation.title) {
      onRename?.(trimmed);
    }
    setIsRenaming(false);
  }, [renameValue, conversation.title, onRename]);

  const cancelRename = React.useCallback(() => {
    setIsRenaming(false);
    setRenameValue('');
  }, []);

  const handleKeyDown = React.useCallback(
    (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitRename();
      } else if (e.key === 'Escape') {
        cancelRename();
      }
    },
    [commitRename, cancelRename],
  );

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => !isRenaming && onSelect?.()}
      onKeyDown={(e) => {
        if (!isRenaming && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onSelect?.();
        }
      }}
      className={cn(
        'group relative flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors',
        isActive
          ? 'bg-accent text-accent-foreground'
          : 'hover:bg-muted/60 text-foreground',
      )}
    >
      {isRenaming ? (
        <div
          className="flex flex-1 items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <Input
            ref={inputRef}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={handleKeyDown}
            className="h-6 flex-1 py-0 text-sm"
            data-testid="Input__238ff6" />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              commitRename();
            }}
            className="text-muted-foreground hover:text-foreground"
            aria-label={ui('save')}
          >
            <CheckIcon className="h-3.5 w-3.5" data-testid="Check__238ff6" />
          </button>
        </div>
      ) : (
        <>
          {/* 11-26: a reply from support the user has not read yet (lime, the skin's highlight). */}
          {conversation.unread && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: 'hsl(var(--accent-highlight))' }}
              aria-label={ui('supportNewMessageBadge')}
              data-testid="ConversationUnreadDot__238ff6" />
          )}
          {hasTime ? (
            // Unified list: one line = title | time (fixed right column).
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-2">
                <span className={cn('min-w-0 flex-1 truncate', conversation.unread && 'font-semibold')}>{conversation.title || ui('copilotUntitledConversation')}</span>
                <span className="w-16 shrink-0 whitespace-nowrap text-right text-[11px] tabular-nums text-muted-foreground group-hover:invisible group-focus-within:invisible" data-testid="ConversationTime__238ff6">
                  {conversation.lastUpdate != null ? formatShortRelative(conversation.lastUpdate, ui) : ''}
                </span>
              </div>
            </div>
          ) : (
            <span className={cn('min-w-0 flex-1 truncate', conversation.unread && 'font-semibold')}>{conversation.title || ui('copilotUntitledConversation')}</span>
          )}

          {/* Action icons — visible on hover. In the unified list they take the time's slot (the time is hidden meanwhile), so nothing shifts. */}
          <div
            className={cn(
              'flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100',
              hasTime && 'absolute right-2 top-1.5 w-16 justify-end group-focus-within:opacity-100',
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {isArchived ? (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRestore?.();
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label={ui('copilotRestoreConversation')}
                >
                  <ArrowCounterClockwiseIcon className="h-3.5 w-3.5" data-testid="RotateCcw__238ff6" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPermanentDelete?.();
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                  aria-label={ui('copilotPermanentDelete')}
                >
                  <TrashIcon className="h-3.5 w-3.5" data-testid="Trash2__238ff6" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={startRename}
                  className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label={ui('copilotRenameConversation')}
                >
                  <PencilSimpleIcon className="h-3.5 w-3.5" data-testid="Pencil__238ff6" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete?.();
                  }}
                  className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                  aria-label={ui('copilotDeleteConversation')}
                >
                  <TrashIcon className="h-3.5 w-3.5" data-testid="Trash2__238ff6" />
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
