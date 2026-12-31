import * as React from 'react';
import { ArrowDownIcon, RobotIcon, PaperclipIcon, PaperPlaneRightIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { Badge } from '@/components/ui/badge.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { useFeatureFlag, SAFE_SW_UPDATE } from '@/lib/flags';
import { AttachmentChips } from './AttachmentChips.jsx';
import { MarkdownContent } from './MarkdownContent.jsx';
import { ValerIATile } from '@/components/support/ValerIATile.jsx';
import { MessageRating } from './MessageRating.jsx';
import { EmojiPicker } from './EmojiPicker.jsx';

// Same field look as the shadcn Input, as a multi-line box (the project has no Textarea primitive).
const TEXTAREA_CLASS =
  'flex w-full min-h-[3.5rem] max-h-[8.5rem] resize-none overflow-y-auto rounded-t-xl border-0 bg-transparent px-3 py-2 text-sm leading-5 text-text-primary placeholder:text-text-secondary focus-visible:outline-none disabled:cursor-not-allowed disabled:text-text-disabled';

const IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };

// Does the file input's `accept` ("image/*,.pdf,application/pdf") allow this file? No accept = anything.
function isAccepted(file, accept) {
  const tokens = String(accept || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0) return true;
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

const pad2 = (n) => String(n).padStart(2, '0');

// Images pasted from the clipboard all arrive as "image.png": give them a readable, unique name.
function nameClipboardImage(file, index, total) {
  const now = new Date();
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  const ext = IMAGE_EXTENSIONS[file.type] || (file.type.split('/')[1] || 'png').split('+')[0];
  const suffix = total > 1 ? `-${index + 1}` : '';
  return new File([file], `imagen-${stamp}${suffix}.${ext}`, { type: file.type, lastModified: file.lastModified });
}

// The accepted image files of a paste event ([] when the paste carries text or no acceptable image).
function pastedImages(clipboardData, accept) {
  if (!clipboardData) return [];
  // A paste that carries text (e.g. cells copied from a spreadsheet also bring a picture) stays a text paste.
  if (clipboardData.getData?.('text/plain')) return [];
  let files = Array.from(clipboardData.files || []);
  if (files.length === 0) {
    files = Array.from(clipboardData.items || [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile?.())
      .filter(Boolean);
  }
  const images = files.filter((file) => (file.type || '').startsWith('image/') && isAccepted(file, accept));
  return images.map((file, index) => nameClipboardImage(file, index, images.length));
}

// Within this distance of the end the reader counts as being "at the bottom".
const PINNED_DISTANCE = 48;

// What a message says, to recognise it if its id changes when it is stored.
const messageSignature = (m) => `${m.role}:${String(m.text ?? '').trim()}`;

// Messages that draw a bubble (the closure marker and empty assistant turns do not).
const isShownMessage = (m) =>
  !m.closure && (m.role === 'user' || Boolean(String(m.text ?? '').trim()) || m.files?.length > 0);

/**
 * Scroll of the message area: it opens at the end and stays there while the reader is at the
 * bottom. A reader who scrolled up is left in place, and `newCount` counts what arrived meanwhile.
 * A change of `conversationKey` starts over, pinned to the bottom.
 */
function useStickToBottom(messages, isSending, conversationKey) {
  const scrollRef = React.useRef(null);
  const contentRef = React.useRef(null);
  const pinned = React.useRef(true);
  const lastTop = React.useRef(0);
  const tracked = React.useRef({ key: conversationKey, seen: new Set(), previous: [] });
  const [newCount, setNewCount] = React.useState(0);

  const toBottom = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, []);

  const pin = React.useCallback(() => {
    pinned.current = true;
    setNewCount(0);
    toBottom();
  }, [toBottom]);

  // Only an upward move unpins: our own scrolls and layout changes never do.
  const onScroll = React.useCallback((e) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= PINNED_DISTANCE) {
      pinned.current = true;
      setNewCount(0);
    } else if (el.scrollTop < lastTop.current) {
      pinned.current = false;
    }
    lastTop.current = el.scrollTop;
  }, []);

  React.useLayoutEffect(() => {
    if (tracked.current.key !== conversationKey) {
      tracked.current = { key: conversationKey, seen: new Set(), previous: [] };
      pinned.current = true;
      setNewCount(0);
    }
    const track = tracked.current;
    const shown = messages.filter(isShownMessage);
    const ids = new Set(shown.map((m) => m.id));
    const renamed = new Set(track.previous.filter((m) => !ids.has(m.id)).map(messageSignature));
    const fresh = shown.filter((m) => !track.seen.has(m.id) && !renamed.has(messageSignature(m)));
    const hadMessages = track.seen.size > 0;
    shown.forEach((m) => track.seen.add(m.id));
    track.previous = shown;
    // The user's own new message (also one sent from outside this box) always goes to the end.
    const last = shown[shown.length - 1];
    if (last?.role === 'user' && fresh.includes(last)) pinned.current = true;
    if (pinned.current) {
      pin();
    } else if (hadMessages) {
      const arrived = fresh.filter((m) => m.role !== 'user').length;
      if (arrived > 0) setNewCount((count) => count + arrived);
    }
  }, [messages, isSending, conversationKey, pin]);

  // Content that grows without a new message (streaming, markdown, images) or an area that changes
  // size (the text box growing) must not leave a pinned reader above the end.
  React.useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (pinned.current) toBottom();
    });
    observer.observe(scrollRef.current);
    observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [toBottom]);

  // Asked for by the reader (the "new messages" pill): here a smooth scroll is welcome.
  const jumpToBottom = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    pinned.current = true;
    setNewCount(0);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (el.scrollTo) el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
    else toBottom();
  }, [toBottom]);

  return { scrollRef, contentRef, newCount, onScroll, pin, jumpToBottom };
}

// Does this drag carry files (and not, say, a text selection)?
const dragHasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

/**
 * ChatView — scrollable message area + file upload bar + input form.
 *
 * Props:
 *   messages          {Array}    [{ id, role, text, timestamp, files?, rateable?, rating?, sentToTeam? }]
 *   conversationKey   {string}   changes when another conversation is opened (or this one reopened):
 *                                the view starts again at the last message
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
 *   onRateMessage     {Function} (messageId, 'up'|'down', comment|null) => Promise; when set, a
 *                                copilot message with `rateable: true` shows thumbs up/down
 */
export function ChatView({
  messages = [],
  conversationKey,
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
}) {
  const ui = useUI();
  // safe-sw-update: keep the field enabled while sending (readOnly) so focus stays in it.
  const keepInputFocus = useFeatureFlag(SAFE_SW_UPDATE);
  const inputRef = React.useRef(null);
  const fileInputRef = React.useRef(null);
  // Grow with the text up to the CSS max-height (then it scrolls).
  React.useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
  }, [input]);

  // Declared after the auto-grow above, so the text box already has its height when we scroll.
  const { scrollRef, contentRef, newCount, onScroll, pin, jumpToBottom } =
    useStickToBottom(messages, isSending, conversationKey);

  // Auto-focus input when the component mounts or when isSending clears
  React.useEffect(() => {
    if (!isSending) {
      inputRef.current?.focus();
    }
  }, [isSending]);

  const handleSubmit = React.useCallback(
    (e) => {
      e.preventDefault();
      if (keepInputFocus && isSending) return;
      pin();
      onSubmit?.();
    },
    [onSubmit, keepInputFocus, isSending, pin],
  );

  const handleFilePick = React.useCallback(() => {
    fileInputRef.current?.click();
    onFilePick?.();
  }, [onFilePick]);

  const canSend = !((!input.trim() && !(allowFileOnlySend && files.length > 0)) || isSending);

  // Caret bookkeeping. `lastCaret` is where the caret must be after an insertion (null = none pending);
  // it only holds for the inserted value (`insertedValue`): typing, sending or replacing the text drops it.
  // `userCaret` is the last position/selection the user actually set (typing, click, arrows); null = never
  // (the auto-focus on mount does not count: its caret is the browser's default, often 0).
  const lastCaret = React.useRef(null);
  const userCaret = React.useRef(null);
  const insertedValue = React.useRef(null);
  const rememberSelection = React.useCallback((e) => {
    const el = e.currentTarget;
    userCaret.current = { start: el.selectionStart, end: el.selectionEnd };
  }, []);

  const applyCaret = React.useCallback(() => {
    const el = inputRef.current;
    if (!el || lastCaret.current == null) return;
    el.setSelectionRange(lastCaret.current, lastCaret.current);
  }, []);

  // Once the controlled value has re-rendered, put the caret after the inserted text.
  React.useLayoutEffect(() => {
    if (input !== insertedValue.current) lastCaret.current = null;
    applyCaret();
  }, [input, applyCaret]);

  const insertAtCursor = React.useCallback(
    (text) => {
      // Last selection the user made; else the live one, unless it is the untouched default (0,0):
      // then append at the end rather than trusting the browser's default caret.
      const el = inputRef.current;
      const live = el ? { start: el.selectionStart, end: el.selectionEnd } : null;
      const sel = userCaret.current || (live && (live.start || live.end) ? live : null);
      const start = sel ? Math.min(sel.start, input.length) : input.length;
      const end = sel ? Math.min(sel.end, input.length) : input.length;
      lastCaret.current = start + text.length;
      userCaret.current = { start: lastCaret.current, end: lastCaret.current };
      insertedValue.current = input.slice(0, start) + text + input.slice(end);
      onInputChange?.(insertedValue.current);
    },
    [input, onInputChange],
  );

  // The popover returns focus after closing; set the caret again once that has settled.
  const handleEmojiClosed = React.useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    applyCaret();
    requestAnimationFrame(() => {
      applyCaret();
      lastCaret.current = null;
    });
  }, [applyCaret]);

  const handleKeyDown = React.useCallback(
    (e) => {
      if (e.key !== 'Enter') return;
      // Never send (or break a line) while an IME is composing: Enter confirms the composition.
      if (e.nativeEvent?.isComposing || e.keyCode === 229) return;
      if (e.shiftKey) return; // native newline
      if (e.altKey) {
        // Browsers do not insert a newline on Alt+Enter by themselves.
        e.preventDefault();
        if (!e.currentTarget.readOnly) insertAtCursor('\n');
        return;
      }
      e.preventDefault();
      if (canSend) handleSubmit(e);
    },
    [canSend, handleSubmit, insertAtCursor],
  );

  const handlePaste = React.useCallback(
    (e) => {
      if (!onFileChange || isSending) return;
      const images = pastedImages(e.clipboardData, accept);
      if (images.length === 0) return;
      e.preventDefault();
      // The same entry point as the paperclip's file input.
      onFileChange({ target: { files: images, value: '' } });
    },
    [onFileChange, accept, isSending],
  );

  // Drag & drop of files anywhere over the panel. A counter copes with nested dragenter/dragleave.
  const [dragging, setDragging] = React.useState(false);
  const dragDepth = React.useRef(0);
  const dropEnabled = Boolean(onFileChange) && !isSending;

  React.useEffect(() => {
    if (!dropEnabled) {
      dragDepth.current = 0;
      setDragging(false);
    }
  }, [dropEnabled]);

  const handleDragEnter = (e) => {
    if (!dropEnabled || !dragHasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const handleDragOver = (e) => {
    if (!dropEnabled || !dragHasFiles(e)) return;
    e.preventDefault(); // required so the browser lets us drop
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const handleDragLeave = (e) => {
    if (!dropEnabled || !dragHasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const handleDrop = (e) => {
    if (!dragHasFiles(e)) return;
    e.preventDefault(); // never let the browser open the file
    dragDepth.current = 0;
    setDragging(false);
    if (!dropEnabled) return;
    const dropped = Array.from(e.dataTransfer?.files || []).filter((file) => isAccepted(file, accept));
    if (dropped.length === 0) return;
    // The same entry point as the paperclip's file input.
    onFileChange({ target: { files: dropped, value: '' } });
  };

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-testid="DropZone__61b427">
      {dragging && (
        <div
          className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-background/80 text-sm font-medium text-primary"
          data-testid="DropOverlay__61b427">
          {ui('copilotDropFilesHere')}
        </div>
      )}
      {/* Message area */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={onScroll}
          className="min-h-0 flex-1 overflow-y-auto"
          data-testid="MessageScroll__61b427">
          <div ref={contentRef} className="flex flex-col gap-3 p-4">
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
                      {ui('copilotRetry')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={onDismissError}
                    data-testid="Button__61b427">
                    {ui('copilotDismiss')}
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
                    {message.role === 'user' && message.sentToTeam && (
                      <span className="mt-1 self-end text-xs text-muted-foreground" data-testid="SentToTeam__61b427">
                        {ui('copilotSentToTeam')}
                      </span>
                    )}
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
          </div>
        </div>
        {/* Over the messages, taking no room. The live region stays mounted so it is announced. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center" aria-live="polite">
          {newCount > 0 && (
            <button
              type="button"
              onClick={jumpToBottom}
              className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-foreground shadow-md hover:bg-muted"
              data-testid="NewMessages__61b427">
              {ui(newCount === 1 ? 'copilotNewMessagesOne' : 'copilotNewMessagesMany', { count: newCount })}
              <ArrowDownIcon className="h-3 w-3" data-testid="ArrowDown__61b427" />
            </button>
          )}
        </div>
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
      <form onSubmit={handleSubmit} className="w-full p-3" data-testid="Form__61b427">
        {/* Hidden real file input */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={accept}
          className="hidden"
          onChange={onFileChange}
        />

        <div
          className="flex w-full flex-col rounded-xl border border-input bg-background focus-within:ring-2 focus-within:ring-focus-ring"
          data-testid="Composer__61b427">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => {
              rememberSelection(e);
              lastCaret.current = null;
              onInputChange?.(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onKeyUp={rememberSelection}
            onMouseUp={rememberSelection}
            onBlur={(e) => userCaret.current && rememberSelection(e)}
            placeholder={inputPlaceholder || ui('askSomething')}
            title={ui('copilotInputHint')}
            className={TEXTAREA_CLASS}
            disabled={isSending && !keepInputFocus}
            readOnly={keepInputFocus && isSending}
            data-testid="Input__61b427" />

          <div className="flex items-center justify-between gap-2 px-2 pb-2" data-testid="Toolbar__61b427">
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={handleFilePick}
                disabled={isSending}
                aria-label={ui('copilotAttachFile')}
                data-testid="Button__61b427">
                <PaperclipIcon className="h-4 w-4" data-testid="Paperclip__61b427" />
              </Button>

              <EmojiPicker
                onSelect={insertAtCursor}
                onClosed={handleEmojiClosed}
                disabled={isSending}
                data-testid="EmojiPicker__61b427" />
            </div>

            <Button
              type="submit"
              size="icon"
              className="h-8 w-8 shrink-0"
              disabled={!canSend}
              aria-label={ui('send')}
              data-testid="Button__61b427">
              <PaperPlaneRightIcon className="h-4 w-4" data-testid="Send__61b427" />
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
