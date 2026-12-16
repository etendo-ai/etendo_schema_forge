# Copilot Chat Composer

How the input area of the Copilot chat (`ChatView.jsx`) behaves. The same component also renders the
support case thread (`SupportCases.jsx` → `SupportCaseView`), so both share this contract.

| Concern | File |
|---|---|
| The composer | `tools/app-shell/src/components/copilot/ChatView.jsx` |
| Pasted files in the Copilot chat | `tools/app-shell/src/components/CopilotWidget.jsx` (`handlePasteFiles` → `attachPickedFiles`) |
| Pasted files in a support case | `tools/app-shell/src/components/copilot/SupportCases.jsx` (`addPendingFile`) |
| File types and limits | `tools/app-shell/src/components/copilot/chatAttachments.js` |
| Emoji list | `tools/app-shell/src/components/copilot/chatEmojis.js` (shared with the legacy support widget) |
| Behavior contract | `copilot/__tests__/ChatView.vitest.jsx`, `__tests__/CopilotWidget.vitest.jsx` |

## Input box

A native `<textarea>` (`data-testid="Input__61b427"`, kept for tests and selectors) with `rows={3}`:
it shows at least 3 lines, grows with its content up to `max-h-40` and then scrolls.

## Keyboard

| Keys | Effect |
|---|---|
| Enter | Sends, under the same condition as the send button (text, or files when the chat allows file-only sends) and never while sending |
| Alt+Enter, Shift+Enter | Inserts a new line at the caret (replacing the selection); does not send |
| Enter during an IME composition | Never sends |

The new line is inserted by hand (`insertTextAt`) because Alt+Enter does not insert one natively in
every browser. The user's own messages go through the same markdown renderer as the replies
(`copilot-markdown-rendering.md`), which joins lines with `<br>`, so typed line breaks show.

## Pasting files

Ctrl/Cmd+V with files in the clipboard (for example a screenshot) calls `onPasteFiles(File[])` and
cancels the default paste. A nameless pasted image is named `pasted-<timestamp>-<n>.<ext>`.
`CopilotWidget` sends them through the same path as the paperclip (`attachPickedFiles`:
`actions.attachFiles`, or `actions.uploadFile` one by one in the classic chat), so the same types and
limits (`chatAttachments.js`) apply. A clipboard that also has `text/plain` (Office cells or rich text, which add an image rendering) pastes
as text and attaches nothing; an image with only `text/html` (Copy image on a web page) is attached.
A paste with no file, a paste without `onPasteFiles` and a paste
while sending are left to the browser (text pastes as usual).

## Emojis

The smiley button next to the paperclip opens a `Popover` with the `CHAT_EMOJIS` grid. Choosing one
inserts it at the caret and gives the focus back to the box. There is no emoji dependency; the
operating system picker (Win+. / Ctrl+Cmd+Space) also works in the box.

## New conversation

In the compact (not maximized) view, with an assistant selected, the header has a "New conversation"
button (`handleNewConversation`: clears the chat and the input and closes the history). Maximized, the
history sidebar is always visible and its `+` is the only button, so the header one is hidden.
