import * as React from 'react';
import { SmileyIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.jsx';
import { useUI } from '@/i18n';

// A small built-in set of common emojis: no extra dependency for a chat box.
export const COMMON_EMOJIS = [
  '😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎',
  '🤔', '😅', '😉', '🙂', '🙃', '😢', '😭', '😡',
  '😮', '😴', '🤗', '🙄', '👍', '👎', '👏', '🙌',
  '🙏', '💪', '👋', '👌', '✌️', '🤝', '❤️', '💔',
  '🔥', '⭐', '✅', '❌', '⚠️', '❓', '💡', '🎉',
];

/**
 * EmojiPicker — emoji button that opens a compact grid and reports the chosen emoji.
 *
 * Props:
 *   onSelect   {Function} called with the emoji string
 *   disabled   {boolean}
 *   onClosed   {Function} called when the popover closes (e.g. to put the focus back in the text box)
 */
export function EmojiPicker({ onSelect, disabled = false, onClosed }) {
  const ui = useUI();
  const [open, setOpen] = React.useState(false);

  const handleSelect = (emoji) => {
    onSelect?.(emoji);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen} data-testid="Popover__a919e2">
      <PopoverTrigger asChild data-testid="PopoverTrigger__a919e2">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0"
          disabled={disabled}
          aria-label={ui('copilotInsertEmoji')}
          title={ui('copilotInsertEmoji')}
          data-testid="Button__61b427">
          <SmileyIcon className="h-4 w-4" data-testid="Smiley__61b427" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-auto p-2"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onClosed?.();
        }}
        data-testid="EmojiPickerContent__61b427">
        <div className="grid grid-cols-8 gap-1" role="group" aria-label={ui('copilotInsertEmoji')}>
          {COMMON_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded-md text-lg hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={() => handleSelect(emoji)}
              aria-label={emoji}
              data-testid="EmojiOption__61b427">
              {emoji}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
