import * as React from 'react';
import { RobotIcon, PaperclipIcon, PaperPlaneRightIcon, SmileyIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.jsx';
import { Badge } from '@/components/ui/badge.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { AttachmentChips } from './AttachmentChips.jsx';
import { MarkdownContent } from './MarkdownContent.jsx';
import { ValerIATile } from '@/components/support/ValerIATile.jsx';
import { MessageRating } from './MessageRating.jsx';
import { CHAT_EMOJIS } from '@/components/chat/chatEmojis.js';

const INPUT_MAX_HEIGHT_PX = 160;

/**
 * Files to attach for a paste event, or [] when the native paste must run.
 * Text wins: Excel, Word and Sheets put a PNG rendering in `files` next to `text/plain`.
 * Otherwise `files`, then the file `items` (some browsers only expose a screenshot there).
 */
export function pastedFilesToAttach(clipboardData) {
  if (!clipboardData || clipboardData.getData?.('text/plain')) return [];
  const files = Array.from(clipboardData.files || []);
  if (files.length > 0) return files;
  return Array.from(clipboardData.items || [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean);
}

/**
 * What a keydown in the composer does: 'send' (Enter), 'newline' (Alt+Enter, inserted by hand
 * because browsers do not) or null (native behaviour, e.g. Shift+Enter or IME composition).
 */
export function composerKeyAction(e) {
  if (e.key !== 'Enter' || e.nativeEvent?.isComposing || e.keyCode === 229) return null;
  if (e.ctrlKey || e.metaKey || e.shiftKey) return null;
  return e.altKey ? 'newline' : 'send';
}

/** Inserts `text` over the [start, end) selection; returns the new value and caret position. */
export function insertAtCaret(value, start, end, text) {
  return { value: value.slice(0, start) + text + value.slice(end), caret: start + text.length };
}

/**
 * ChatView — scrollable message area + file upload bar + input form.
 * Composer keys: Enter sends; Shift+Enter / Alt+Enter break the line; Enter does not send while an
 * IME composition is open. See docs/copilot-chat-composer.md.
 *
 * Props:
 *   messages          {Array}    [{ id, role, text, timestamp, files?, rateable?, rating? }]
 *   input             {string}
 *   onInputChange     {Function} called with new input string
 *   onSubmit          {Function} called when form is submitted
 *   onFilePick        {Function} triggers the hidden file input
 *   onFileChange      {Function} called with the file input change event
 *   onPasteFiles      {Function} called with the files pasted from the clipboard (when it holds no
 *                                text), same path as the paperclip
 *   onRemoveFile      {Function} called with file index to remove
 *   files             {Array}    pending files (File objects, or anything with a `name`)
 *   accept            {string}   optional `accept` of the file input (agent chat: the types support can use)
 *   allowFileOnlySend {boolean}  the send button works with files and no text (agent chat)
 *   isSending         {boolean}
 *   welcomeMessage    {string}
 *   inputPlaceholder  {string}
 *   onRateMessage     {Function} (messageId, 'up'|'down', comment|null) => Promise; when set, a
 *                                copilot message with `rateable: true` shows thumbs up/down
 */
export function ChatView({
  messages = [],
  input = '',
  onInputChange,
  onSubmit,
  onFilePick,
  onFileChange,
  onPasteFiles,
  onRemoveFile,
  files = [],
  accept,
  allowFileOnlySend = false,
  attachments = [],
  onRemoveAttachment,
  isSending = false,
  error = '',
  onRetry,
  onDismissError,
  welcomeMessage,
  inputPlaceholder,
  footer = null,
  onRateMessage,
}) {
  const ui = useUI();
  const inputRef = React.useRef(null);
  const fileInputRef = React.useRef(null);
  const messagesEndRef = React.useRef(null);
  const pendingCaretRef = React.useRef(null);
  const [emojiOpen, setEmojiOpen] = React.useState(false);
  const canSend = (Boolean(input.trim()) || (allowFileOnlySend && files.length > 0)) && !isSending;

  // Auto-scroll to the bottom when messages or sending state changes
  React.useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  // Auto-focus input when the component mounts or when isSending clears
  React.useEffect(() => {
    if (!isSending) {
      inputRef.current?.focus();
    }
  }, [isSending]);

  const handleSubmit = React.useCallback(
    (e) => {
      e.preventDefault();
      onSubmit?.();
    },
    [onSubmit],
  );

  // Grow with the text (2 lines at rest, capped, then scroll) and apply a caret set by an insert
  // once the controlled value has re-rendered (a setSelectionRange before that would be lost).
  React.useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT_PX)}px`;
    if (pendingCaretRef.current !== null) {
      el.setSelectionRange(pendingCaretRef.current, pendingCaretRef.current);
      pendingCaretRef.current = null;
    }
  }, [input]);

  const insertText = React.useCallback((text) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? input.length;
    const end = el?.selectionEnd ?? input.length;
    const next = insertAtCaret(input, start, end, text);
    pendingCaretRef.current = next.caret;
    onInputChange?.(next.value);
  }, [input, onInputChange]);

  const handleKeyDown = React.useCallback((e) => {
    const action = composerKeyAction(e);
    if (!action) return;
    e.preventDefault();
    if (action === 'newline') insertText('\n');
    else if (canSend) onSubmit?.();
  }, [canSend, insertText, onSubmit]);

  const handlePaste = React.useCallback((e) => {
    if (!onPasteFiles) return;
    const pasted = pastedFilesToAttach(e.clipboardData);
    if (pasted.length === 0) return;
    e.preventDefault();
    onPasteFiles(pasted);
  }, [onPasteFiles]);

  const handleEmojiPick = React.useCallback((emoji) => {
    insertText(emoji);
    setEmojiOpen(false);
  }, [insertText]);

  const handleFilePick = React.useCallback(() => {
    fileInputRef.current?.click();
    onFilePick?.();
  }, [onFilePick]);

  return (
    <>
      {/* Message area */}
      <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto p-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
            data-testid="ChatError__61b427">
            <p>{error}</p>
            <div className="mt-2 flex gap-2">
              {onRetry && (
                <Button
                  type="button"
                  size="sm"
                  onClick={onRetry}
                  disabled={isSending}
                  data-testid="Button__61b427">
                  Retry
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={onDismissError}
                data-testid="Button__61b427">
                Dismiss
              </Button>
            </div>
          </div>
        )}
        {messages.length === 0 && (
          <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            {welcomeMessage || ui('copilotWelcome')}
          </div>
        )}

        {messages.map((message) => {
          if (message.closure) return <div key={message.id} data-testid="ChatView__closure">{message.closure}</div>;
          // An assistant turn with nothing to show (e.g. a support hand-off) never draws an empty bubble.
          const hasFiles = Array.isArray(message.files) && message.files.length > 0;
          if (message.role !== 'user' && !String(message.text ?? '').trim() && !hasFiles) return null;
          return (
            <div
              key={message.id}
              className={cn(
                'flex gap-2 max-w-[88%]',
                message.role === 'user' ? 'ml-auto flex-row-reverse' : 'mr-auto',
              )}
            >
              {message.role !== 'user' && (
                message.fromSupport ? (
                  // A person from the support team: the Etendo logo tile, as in the old support chat.
                  <div className="shrink-0" data-testid="SupportAvatar">
                    <ValerIATile size={28} radius={999} data-testid="ValerIATile__61b427" />
                  </div>
                ) : (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
                    <RobotIcon className="h-4 w-4 text-muted-foreground" data-testid="Bot__61b427" />
                  </div>
                )
              )}
              <div className="flex min-w-0 flex-col">
                <div
                  className={cn(
                    'rounded-lg px-3 py-2 text-sm',
                    message.role === 'user' && 'bg-primary text-primary-foreground',
                    message.role === 'copilot' && 'bg-muted text-foreground',
                    message.role === 'error' &&
                      'bg-destructive/10 text-destructive',
                  )}
                >
                  <MarkdownContent data-testid="MarkdownContent__61b427">{message.text}</MarkdownContent>
                  {Array.isArray(message.files) && message.files.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {message.files.map((file, index) => (
                        <Badge
                          key={`${file.name}-${index}`}
                          variant="secondary"
                          className="max-w-full truncate"
                          data-testid="Badge__61b427">
                          {file.name}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                {/* ETP-6557: thumbs under a stored reply of the agent, never under a support person's message. */}
                {message.role === 'copilot' && message.rateable && !message.fromSupport && onRateMessage && (
                  <MessageRating
                    messageId={message.id}
                    rating={message.rating}
                    onRate={onRateMessage}
                    data-testid="MessageRating__61b427" />
                )}
              </div>
            </div>
          );
        })}

        {/* Typing indicator */}
        {isSending && (
          <div className="flex gap-2 mr-auto">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
              <RobotIcon className="h-4 w-4 text-muted-foreground" data-testid="Bot__61b427" />
            </div>
            <div className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
              <span className="inline-flex gap-1">
                <span className="animate-bounce [animation-delay:0ms]">.</span>
                <span className="animate-bounce [animation-delay:150ms]">.</span>
                <span className="animate-bounce [animation-delay:300ms]">.</span>
              </span>
            </div>
          </div>
        )}

        {/* Scroll anchor */}
        <div ref={messagesEndRef} />
      </div>
      {/* Attached record / list-view context chips */}
      {attachments.length > 0 && (
        <>
          <Separator data-testid="Separator__61b427" />
          <AttachmentChips
            attachments={attachments}
            onRemove={onRemoveAttachment}
            data-testid="AttachmentChips__61b427" />
        </>
      )}
      {/* Pending file preview bar */}
      {files.length > 0 && (
        <>
          <Separator data-testid="Separator__61b427" />
          <div className="flex flex-wrap gap-2 p-3">
            {files.map((file, index) => (
              <Badge
                key={`${file.name}-${index}`}
                variant="outline"
                className="gap-2"
                data-testid="Badge__61b427">
                <span className="max-w-[180px] truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => onRemoveFile?.(index)}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={`${ui('remove')} ${file.name}`}
                >
                  <XIcon className="h-3 w-3" data-testid="X__61b427" />
                </button>
              </Badge>
            ))}
          </div>
        </>
      )}
      {/* Above the input: e.g. "your case was resolved" + the satisfaction survey (11-26). */}
      {footer}
      <Separator data-testid="Separator__61b427" />
      {/* Input form */}
      <form onSubmit={handleSubmit} className="flex items-end gap-2 p-3">
        {/* Hidden real file input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={accept}
          className="hidden"
          onChange={onFileChange}
        />

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0"
          onClick={handleFilePick}
          disabled={isSending}
          aria-label={ui('copilotAttachFile')}
          data-testid="Button__61b427">
          <PaperclipIcon className="h-4 w-4" data-testid="Paperclip__61b427" />
        </Button>

        {/* follow-up: Full emoji picker with search for the chat composers */}
        <Popover open={emojiOpen} onOpenChange={setEmojiOpen} data-testid="Popover__61b427">
          <PopoverTrigger asChild data-testid="PopoverTrigger__61b427">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0"
              disabled={isSending}
              aria-label={ui('copilotInsertEmoji')}
              data-testid="Button__61b427">
              <SmileyIcon className="h-4 w-4" data-testid="Smiley__61b427" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="start"
            className="z-70 w-72 p-2"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              inputRef.current?.focus();
            }}
            data-testid="PopoverContent__61b427">
            <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto">
              {CHAT_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="h-8 w-8 rounded text-lg hover:bg-muted"
                  onClick={() => handleEmojiPick(emoji)}>
                  {emoji}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        <textarea
          ref={inputRef}
          rows={2}
          value={input}
          onChange={(e) => onInputChange?.(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={inputPlaceholder || ui('askSomething')}
          className="flex min-h-[3.5rem] max-h-40 w-full flex-1 resize-none overflow-y-auto rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          disabled={isSending}
          data-testid="Input__61b427" />

        <Button
          type="submit"
          size="icon"
          className="h-9 w-9 shrink-0"
          disabled={!canSend}
          aria-label={ui('send')}
          data-testid="Button__61b427">
          <PaperPlaneRightIcon className="h-4 w-4" data-testid="Send__61b427" />
        </Button>
      </form>
    </>
  );
}
