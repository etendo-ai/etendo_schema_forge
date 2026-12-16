import * as React from 'react';
import { RobotIcon, PaperclipIcon, PaperPlaneRightIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { Badge } from '@/components/ui/badge.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { AttachmentChips } from './AttachmentChips.jsx';
import { MarkdownContent } from './MarkdownContent.jsx';
import { ValerIATile } from '@/components/support/ValerIATile.jsx';
import { MessageRating } from './MessageRating.jsx';

/**
 * ChatView — scrollable message area + file upload bar + input form.
 *
 * Props:
 *   messages          {Array}    [{ id, role, text, timestamp, files?, rateable?, rating? }]
 *   input             {string}
 *   onInputChange     {Function} called with new input string
 *   onSubmit          {Function} called when form is submitted
 *   onFilePick        {Function} triggers the hidden file input
 *   onFileChange      {Function} called with the file input change event
 *   onRemoveFile      {Function} called with file index to remove
 *   files             {Array}    pending files (File objects, or anything with a `name`)
 *   accept            {string}   optional `accept` of the file input (agent chat: the types support can use)
 *   allowFileOnlySend {boolean}  the send button works with files and no text (agent chat)
 *   isSending         {boolean}
 *   welcomeMessage    {string}
 *   inputPlaceholder  {string}
 *   onPasteFiles      {Function} (files: File[]) => void; when set, an image pasted from the clipboard
 *                                (with no plain text next to it) is handed to it instead of being pasted
 *   onRateMessage     {Function} (messageId, 'up'|'down', comment|null) => Promise; when set, a
 *                                copilot message with `rateable: true` shows thumbs up/down
 *
 * Composer keys: Enter sends; Alt+Enter and Shift+Enter add a line break; Enter while an IME
 * composition is open (also Safari's keyCode 229) does nothing.
 */

const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const GENERIC_CLIPBOARD_NAME = /^image\.\w+$/i;

/**
 * What a keydown in the composer means: 'send', 'manual-newline' (Alt+Enter, inserted by hand
 * because a textarea does not break the line on it), 'newline' (Shift+Enter, native) or null.
 */
export function composerKeyAction(event) {
  if (event.key !== 'Enter') return null;
  // Safari reports the Enter that ends an IME composition with isComposing false and keyCode 229.
  if (event.nativeEvent?.isComposing || event.keyCode === 229) return null;
  if (event.altKey) return 'manual-newline';
  if (event.shiftKey) return 'newline';
  if (event.ctrlKey || event.metaKey) return null;
  return 'send';
}

function clipboardFiles(clipboardData) {
  const fromFiles = Array.from(clipboardData?.files ?? []);
  if (fromFiles.length > 0) return fromFiles;
  return Array.from(clipboardData?.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter(Boolean);
}

/**
 * The images of a paste, or [] when the paste must stay a normal one. Text wins: Excel, Calc and
 * Word put a bitmap next to the text when cells or a paragraph are copied.
 */
export function pastedImageFiles(clipboardData, now = Date.now()) {
  if (String(clipboardData?.getData?.('text/plain') ?? '').trim()) return [];
  return clipboardFiles(clipboardData)
    .filter((file) => String(file.type).startsWith('image/'))
    .map((file, index) => {
      if (file.name && !GENERIC_CLIPBOARD_NAME.test(file.name)) return file;
      const ext = IMAGE_EXTENSIONS[String(file.type).toLowerCase()] ?? 'png';
      return new File([file], `pasted-${now}-${index}.${ext}`, { type: file.type });
    });
}
export function ChatView({
  messages = [],
  input = '',
  onInputChange,
  onSubmit,
  onFilePick,
  onFileChange,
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
  onPasteFiles,
}) {
  const ui = useUI();
  const inputRef = React.useRef(null);
  const fileInputRef = React.useRef(null);
  const messagesEndRef = React.useRef(null);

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

  // Grow with the content (up to the max-h cap); resetting to 'auto' first lets it shrink again.
  React.useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  const canSend = Boolean(input.trim() || (allowFileOnlySend && files.length > 0)) && !isSending;

  const handleSubmit = React.useCallback(
    (e) => {
      e.preventDefault();
      onSubmit?.();
    },
    [onSubmit],
  );

  const handleKeyDown = (e) => {
    const action = composerKeyAction(e);
    if (action === 'send') {
      e.preventDefault();
      if (canSend) onSubmit?.();
    } else if (action === 'manual-newline') {
      e.preventDefault();
      const el = e.currentTarget;
      el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end');
      onInputChange?.(el.value);
    }
  };

  const handlePaste = (e) => {
    if (!onPasteFiles || isSending) return;
    const images = pastedImageFiles(e.clipboardData);
    if (images.length === 0) return;
    e.preventDefault();
    onPasteFiles(images);
  };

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

        <textarea
          ref={inputRef}
          rows={3}
          value={input}
          onChange={(e) => onInputChange?.(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={inputPlaceholder || ui('askSomething')}
          className="flex-1 min-w-0 max-h-40 resize-none overflow-y-auto rounded-lg border border-border-control bg-muted px-3 py-2 text-sm text-text-primary placeholder:text-text-secondary hover:bg-[hsl(var(--field-hover))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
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
