# Copilot chat composer

The message box of the Copilot chat (`tools/app-shell/src/components/copilot/ChatView.jsx`, used by `CopilotWidget` in both the unified and the legacy mode). The support case view and the old support `ConversationView` keep their own composers.

## Box

- A native `<textarea>` (`data-testid="Input__61b427"`, kept for selectors and the autofocus effect): 2 lines at rest, grows with the text up to 160 px, then scrolls.
- While a reply is in progress (`isSending`) the box and the emoji button are disabled.

## Keys

| Key | Effect |
|-----|--------|
| Enter | Sends, under the same rule as the send button (text, or files when the chat has `allowFileOnlySend`; never while sending) |
| Shift+Enter | Line break (native) |
| Alt+Enter | Line break inserted at the caret by hand (browsers do not do it) |
| Enter during an IME composition (`isComposing` / keyCode 229) | Does nothing: accents, Japanese and Chinese input are not cut |
| Ctrl/Cmd+Enter | Left alone |

The line break travels in the sent text and shows in the bubble: `MarkdownContent` joins consecutive lines with `<br>` (see [copilot-markdown-rendering.md](copilot-markdown-rendering.md)).

## Paste

`pastedFilesToAttach(clipboardData)`: when the clipboard holds `text/plain`, the native text paste runs and nothing is attached (Excel, Word and Sheets put a PNG next to the text). Otherwise the clipboard `files`, or, when empty, the file `items`, go to `onPasteFiles`, which `CopilotWidget` wires to `attachPickedFiles` — the same path, type/size validation and errors as the paperclip. Trade-off: copying an image together with a caption from a web page, or a file in Finder/Explorer (its name can travel as text), pastes the text only; the paperclip still attaches the file.

## Emojis

The smiley button opens a popover (layer `z-70`, above the panel) with `CHAT_EMOJIS` (`components/chat/chatEmojis.js`, shared with the support chat). The emoji goes in at the caret and focus returns to the box. follow-up: Full emoji picker with search for the chat composers.

## New conversation

In the compact view, with an assistant selected, the header shows a `+` button (`copilotNewConversation`) that runs the same `handleNewConversation` as the sidebar `+` (stops a running turn, empties the chat and the input). In the maximized view the sidebar `+` is the only one. Escape inside the emoji popover closes only the popover: `useEscapeToClose` ignores events already handled (`defaultPrevented`).
