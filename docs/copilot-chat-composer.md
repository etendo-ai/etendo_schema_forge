# Copilot Chat Composer

How the input area of the Copilot chat (`ChatView.jsx`) behaves. The same component also renders the
support case thread (`SupportCases.jsx` → `SupportCaseView`), so both share this contract.

| Concern | File |
|---|---|
| The composer (textarea, keyboard, paste, drop) | `tools/app-shell/src/components/copilot/ChatView.jsx` |
| Emoji button | `tools/app-shell/src/components/copilot/EmojiPicker.jsx` |
| Picked, pasted and dropped files in the Copilot chat | `tools/app-shell/src/components/CopilotWidget.jsx` (`handleFileChange` → `attachPickedFiles`) |
| Picked, pasted and dropped files in a support case | `tools/app-shell/src/components/copilot/SupportCases.jsx` (`addPendingFile`) |
| File types and limits | `tools/app-shell/src/components/copilot/chatAttachments.js` |
| Emoji list of the legacy support widget | `tools/app-shell/src/components/copilot/chatEmojis.js` |
| Behavior contract | `copilot/__tests__/ChatViewInput.vitest.jsx`, `ChatViewSafeSw.vitest.jsx`, `__tests__/CopilotWidget.vitest.jsx` |

## Input box

A native `<textarea>` (`data-testid="Input__61b427"`, kept for tests and selectors) with `rows={2}`:
it shows 2 lines, grows with its content up to 6 lines and then scrolls.

While a message is being sent the box is disabled. With the `safe-sw-update` flag on it is read-only
instead, so it keeps the focus; its value does not change.

## Message area scroll

A conversation is painted at its last message, with no animation (`conversationKey` marks a new one or a
reopened panel). While the reader is at the bottom (within 48px) the view follows new content; after
scrolling up it stays put and a "N new messages" pill offers to go to the end. Sending a message always does.

## Keyboard

| Keys | Effect |
|---|---|
| Enter | Sends, under the same condition as the send button (text, or files when the chat allows file-only sends) and never while sending |
| Alt+Enter | Inserts a new line at the caret (replacing the selection); does not send. Inserts nothing while sending |
| Shift+Enter | Native new line; does not send |
| Enter during an IME composition | Never sends |

## Pasting and dropping files

Ctrl/Cmd+V with an accepted image in the clipboard (for example a screenshot), or dropping files on the
panel, goes through `onFileChange` with a synthetic `{ target: { files } }` event, the same entry point
as the paperclip. Pasted images are named `imagen-<yyyymmdd-hhmmss>[-n].<ext>`. A clipboard that also
has `text/plain` pastes as text and attaches nothing. A paste or drop while sending is ignored.
`CopilotWidget` attaches them with `attachPickedFiles` (`actions.attachFiles`, or `actions.uploadFile`
one by one in the classic chat); support cases add them to the pending files of the case.

## Emojis

The smiley button next to the paperclip opens the `EmojiPicker` popover. Choosing one inserts it at the
caret and gives the focus back to the box. There is no emoji dependency; the operating system picker
(Win+. / Ctrl+Cmd+Space) also works in the box.

## New conversation

In the compact (not maximized) view, with an assistant selected, the header has a "New conversation"
button (`handleNewConversation`: clears the chat and the input and closes the history). Maximized, the
history sidebar is always visible and its `+` is the only button, so the header one is hidden.
