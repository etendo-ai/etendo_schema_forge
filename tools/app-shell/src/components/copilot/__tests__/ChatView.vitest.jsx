/**
 * @covers tools/app-shell/src/components/copilot/ChatView.jsx
 */
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

// UI primitives are thin wrappers; render plain elements so DOM assertions work.
vi.mock('@/components/ui/button.jsx', () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
}));
vi.mock('@/components/ui/badge.jsx', () => ({
  Badge: ({ children, ...props }) => <span {...props}>{children}</span>,
}));
vi.mock('@/components/ui/separator.jsx', () => ({
  Separator: (props) => <hr {...props} />,
}));

// Stub AttachmentChips so we can assert it receives the props and exercise onRemove.
vi.mock('../AttachmentChips.jsx', () => ({
  AttachmentChips: ({ attachments, onRemove }) => (
    <div data-testid="attachment-chips">
      {attachments.map((a) => (
        <button
          key={a.id}
          type="button"
          data-testid={`remove-attachment-${a.id}`}
          onClick={() => onRemove?.(a.id)}
        >
          {a.tabTitle}
        </button>
      ))}
    </div>
  ),
}));

import { ChatView, pastedFilesToAttach, composerKeyAction, insertAtCaret } from '../ChatView.jsx';

// jsdom does not implement scrollIntoView; stub it for the auto-scroll effect.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe('ChatView', () => {
  it('renders the default welcome message when there are no messages', () => {
    render(<ChatView messages={[]} />);
    // welcomeMessage prop is undefined -> falls back to ui('copilotWelcome') key.
    expect(screen.getByText('copilotWelcome')).toBeInTheDocument();
  });

  it('renders a custom welcome message when provided', () => {
    render(<ChatView messages={[]} welcomeMessage="Hello there" />);
    expect(screen.getByText('Hello there')).toBeInTheDocument();
    expect(screen.queryByText('copilotWelcome')).not.toBeInTheDocument();
  });

  it('a person-from-support message shows the Etendo logo avatar, ValerIA keeps the Bot icon', () => {
    render(<ChatView messages={[
      { id: '1', role: 'copilot', text: 'ai msg' },
      { id: '2', role: 'copilot', fromSupport: true, text: 'human msg' },
    ]} />);
    expect(screen.getAllByTestId('Bot__61b427')).toHaveLength(1);
    expect(screen.getAllByTestId('SupportAvatar')).toHaveLength(1);
    expect(screen.getByAltText('Etendo')).toBeInTheDocument();
  });

  it('an assistant message without content renders nothing', () => {
    render(<ChatView messages={[
      { id: '1', role: 'user', text: 'hola' },
      { id: '2', role: 'copilot', text: '' },
    ]} />);
    expect(screen.getByText('hola')).toBeInTheDocument();
    expect(screen.queryByTestId('Bot__61b427')).not.toBeInTheDocument();
  });

  it('renders user, copilot and error message bubbles', () => {
    const messages = [
      { id: '1', role: 'user', text: 'user msg' },
      { id: '2', role: 'copilot', text: 'copilot msg' },
      { id: '3', role: 'error', text: 'error msg' },
    ];
    render(<ChatView messages={messages} />);
    expect(screen.getByText('user msg')).toBeInTheDocument();
    expect(screen.getByText('copilot msg')).toBeInTheDocument();
    expect(screen.getByText('error msg')).toBeInTheDocument();
    // Non-user messages render the Bot avatar icon (copilot + error = 2).
    expect(screen.getAllByTestId('Bot__61b427')).toHaveLength(2);
    // Welcome message must be gone once there are messages.
    expect(screen.queryByText('copilotWelcome')).not.toBeInTheDocument();
  });

  it('renders assistant markdown and rejects unsafe link protocols', () => {
    const messages = [{
      id: 'markdown',
      role: 'copilot',
      text: '# Resultado\n\n**Importante**: [documentación](https://example.com)\n\n- Uno\n- Dos\n\nClick [acá](javascript:alert(1))',
    }];
    const { container } = render(<ChatView messages={messages} />);

    expect(container.querySelector('h3')).toHaveTextContent('Resultado');
    expect(container.querySelector('strong')).toHaveTextContent('Importante');
    expect(container.querySelector('a')).toHaveAttribute('href', 'https://example.com');
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(container).toHaveTextContent('[acá](javascript:alert(1))');
  });

  it('renders the file list attached to a message', () => {
    const messages = [
      {
        id: '1',
        role: 'user',
        text: 'with files',
        files: [{ name: 'a.pdf' }, { name: 'b.png' }],
      },
    ];
    render(<ChatView messages={messages} />);
    expect(screen.getByText('a.pdf')).toBeInTheDocument();
    expect(screen.getByText('b.png')).toBeInTheDocument();
  });

  it('does not render a file list when message.files is empty or absent', () => {
    const messages = [
      { id: '1', role: 'user', text: 'no files', files: [] },
      { id: '2', role: 'copilot', text: 'also none' },
    ];
    render(<ChatView messages={messages} />);
    // Only message bubbles, no extra file badges.
    expect(screen.getByText('no files')).toBeInTheDocument();
    expect(screen.getByText('also none')).toBeInTheDocument();
  });

  it('shows the typing indicator while sending', () => {
    render(<ChatView messages={[{ id: '1', role: 'user', text: 'hi' }]} isSending />);
    // The Bot icon appears in the typing indicator even for a user-only thread.
    expect(screen.getByTestId('Bot__61b427')).toBeInTheDocument();
  });

  it('shows a visible error with retry and dismiss actions', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onDismissError = vi.fn();
    render(
      <ChatView
        messages={[{ id: '1', role: 'user', text: 'hello' }]}
        error="The AI service is unavailable"
        onRetry={onRetry}
        onDismissError={onDismissError}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('The AI service is unavailable');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it('renders AttachmentChips and forwards onRemoveAttachment', async () => {
    const user = userEvent.setup();
    const onRemoveAttachment = vi.fn();
    const attachments = [{ id: 'att-1', tabTitle: 'Orders' }];
    render(
      <ChatView
        messages={[]}
        attachments={attachments}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );
    expect(screen.getByTestId('attachment-chips')).toBeInTheDocument();
    await user.click(screen.getByTestId('remove-attachment-att-1'));
    expect(onRemoveAttachment).toHaveBeenCalledWith('att-1');
  });

  it('renders pending files with a working remove button', async () => {
    const user = userEvent.setup();
    const onRemoveFile = vi.fn();
    const files = [{ name: 'pending.txt' }, { name: 'second.csv' }];
    render(<ChatView messages={[]} files={files} onRemoveFile={onRemoveFile} />);
    expect(screen.getByText('pending.txt')).toBeInTheDocument();
    expect(screen.getByText('second.csv')).toBeInTheDocument();
    // aria-label is `${ui('remove')} ${file.name}`.
    await user.click(screen.getByLabelText('remove pending.txt'));
    expect(onRemoveFile).toHaveBeenCalledWith(0);
  });

  it('calls onInputChange when the user types', async () => {
    const user = userEvent.setup();
    const onInputChange = vi.fn();
    render(<ChatView messages={[]} input="" onInputChange={onInputChange} />);
    await user.type(screen.getByTestId('Input__61b427'), 'h');
    expect(onInputChange).toHaveBeenCalledWith('h');
  });

  it('renders the default placeholder and a custom placeholder', () => {
    const { rerender } = render(<ChatView messages={[]} />);
    expect(screen.getByPlaceholderText('askSomething')).toBeInTheDocument();
    rerender(<ChatView messages={[]} inputPlaceholder="Type here" />);
    expect(screen.getByPlaceholderText('Type here')).toBeInTheDocument();
  });

  it('submits the form, preventing default and calling onSubmit', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="ready" onSubmit={onSubmit} />);
    await user.click(screen.getByLabelText('send'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('disables the send button when input is empty or only whitespace', () => {
    const { rerender } = render(<ChatView messages={[]} input="" />);
    expect(screen.getByLabelText('send')).toBeDisabled();
    rerender(<ChatView messages={[]} input="   " />);
    expect(screen.getByLabelText('send')).toBeDisabled();
    rerender(<ChatView messages={[]} input="text" />);
    expect(screen.getByLabelText('send')).not.toBeDisabled();
  });

  it('disables inputs and buttons while sending', () => {
    render(<ChatView messages={[]} input="text" isSending />);
    expect(screen.getByLabelText('send')).toBeDisabled();
    expect(screen.getByLabelText('copilotAttachFile')).toBeDisabled();
    expect(screen.getByTestId('Input__61b427')).toBeDisabled();
  });

  it('triggers the hidden file input and onFilePick when the paperclip is clicked', async () => {
    const user = userEvent.setup();
    const onFilePick = vi.fn();
    const { container } = render(
      <ChatView messages={[]} onFilePick={onFilePick} />,
    );
    const hiddenInput = container.querySelector('input[type="file"]');
    const clickSpy = vi.spyOn(hiddenInput, 'click');
    await user.click(screen.getByLabelText('copilotAttachFile'));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(onFilePick).toHaveBeenCalledTimes(1);
  });

  it('calls onFileChange when a file is selected via the hidden input', async () => {
    const user = userEvent.setup();
    const onFileChange = vi.fn();
    const { container } = render(
      <ChatView messages={[]} onFileChange={onFileChange} />,
    );
    const hiddenInput = container.querySelector('input[type="file"]');
    const file = new File(['data'], 'upload.txt', { type: 'text/plain' });
    await user.upload(hiddenInput, file);
    expect(onFileChange).toHaveBeenCalledTimes(1);
  });

  it('restricts the file input to the accepted types when the chat asks for it, and not otherwise', () => {
    const { container, rerender } = render(<ChatView messages={[]} accept="image/*,.pdf" />);
    expect(container.querySelector('input[type="file"]').getAttribute('accept')).toBe('image/*,.pdf');
    rerender(<ChatView messages={[]} />);
    expect(container.querySelector('input[type="file"]').hasAttribute('accept')).toBe(false);
  });

  it('allows sending with a file and no text only when the chat says so', () => {
    const files = [{ name: 'saldo.png' }];
    const { rerender } = render(<ChatView messages={[]} files={files} input="" />);
    expect(screen.getByLabelText('send')).toBeDisabled();
    rerender(<ChatView messages={[]} files={files} input="" allowFileOnlySend />);
    expect(screen.getByLabelText('send')).not.toBeDisabled();
    rerender(<ChatView messages={[]} files={[]} input="" allowFileOnlySend />);
    expect(screen.getByLabelText('send')).toBeDisabled();
  });

  it('auto-scrolls to the bottom anchor on mount and when messages change', async () => {
    const { rerender } = render(<ChatView messages={[]} />);
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    Element.prototype.scrollIntoView.mockClear();
    rerender(<ChatView messages={[{ id: '1', role: 'user', text: 'new' }]} />);
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
  });

  describe('composer', () => {
    const box = () => screen.getByTestId('Input__61b427');
    const imageFile = () => new File(['x'], 'shot.png', { type: 'image/png' });
    const pasteData = ({ text = '', files = [], items = [] } = {}) => ({
      getData: (type) => (type === 'text/plain' ? text : ''),
      files,
      items,
    });

    it('is a multi-line textarea that keeps its test id', () => {
      render(<ChatView messages={[]} />);
      expect(box().tagName).toBe('TEXTAREA');
      expect(Number(box().getAttribute('rows'))).toBeGreaterThanOrEqual(2);
    });

    it('Enter sends when there is text, and not when empty', () => {
      const onSubmit = vi.fn();
      const { rerender } = render(<ChatView messages={[]} input="hi" onSubmit={onSubmit} />);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(onSubmit).toHaveBeenCalledTimes(1);
      rerender(<ChatView messages={[]} input="  " onSubmit={onSubmit} />);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('Enter sends files without text only when the chat allows it', () => {
      const onSubmit = vi.fn();
      const files = [{ name: 'a.png' }];
      const { rerender } = render(<ChatView messages={[]} files={files} onSubmit={onSubmit} />);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(onSubmit).not.toHaveBeenCalled();
      rerender(<ChatView messages={[]} files={files} allowFileOnlySend onSubmit={onSubmit} />);
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('Shift+Enter does not send and keeps the native line break', () => {
      const onSubmit = vi.fn();
      render(<ChatView messages={[]} input="hi" onSubmit={onSubmit} />);
      const notPrevented = fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
      expect(onSubmit).not.toHaveBeenCalled();
      expect(notPrevented).toBe(true);
    });

    it('Alt+Enter inserts a line break at the caret and does not send', () => {
      const onSubmit = vi.fn();
      const onInputChange = vi.fn();
      render(<ChatView messages={[]} input="ab" onSubmit={onSubmit} onInputChange={onInputChange} />);
      box().setSelectionRange(1, 1);
      fireEvent.keyDown(box(), { key: 'Enter', altKey: true });
      expect(onInputChange).toHaveBeenCalledWith('a\nb');
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('Enter during an IME composition does not send', () => {
      const onSubmit = vi.fn();
      render(<ChatView messages={[]} input="hi" onSubmit={onSubmit} />);
      fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
      fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 });
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('pasted image without text goes to onPasteFiles and skips the native paste', () => {
      const onPasteFiles = vi.fn();
      const file = imageFile();
      render(<ChatView messages={[]} onPasteFiles={onPasteFiles} />);
      const notPrevented = fireEvent.paste(box(), { clipboardData: pasteData({ files: [file] }) });
      expect(onPasteFiles).toHaveBeenCalledWith([file]);
      expect(notPrevented).toBe(false);
    });

    it('an image next to text (Excel, Word, Sheets) pastes the text only', () => {
      const onPasteFiles = vi.fn();
      render(<ChatView messages={[]} onPasteFiles={onPasteFiles} />);
      const notPrevented = fireEvent.paste(box(), {
        clipboardData: pasteData({ text: 'a\tb', files: [imageFile()] }),
      });
      expect(onPasteFiles).not.toHaveBeenCalled();
      expect(notPrevented).toBe(true);
    });

    it('falls back to the clipboard items and skips an item with no file', () => {
      const onPasteFiles = vi.fn();
      const file = imageFile();
      render(<ChatView messages={[]} onPasteFiles={onPasteFiles} />);
      fireEvent.paste(box(), {
        clipboardData: pasteData({
          items: [
            { kind: 'file', getAsFile: () => null },
            { kind: 'string', getAsFile: () => null },
            { kind: 'file', getAsFile: () => file },
          ],
        }),
      });
      expect(onPasteFiles).toHaveBeenCalledWith([file]);
    });

    it('pasting files without an onPasteFiles prop does nothing special', () => {
      render(<ChatView messages={[]} />);
      const notPrevented = fireEvent.paste(box(), { clipboardData: pasteData({ files: [imageFile()] }) });
      expect(notPrevented).toBe(true);
    });

    it('the emoji button inserts the emoji at the caret and is disabled while sending', async () => {
      const user = userEvent.setup();
      const onInputChange = vi.fn();
      const { rerender } = render(<ChatView messages={[]} input="ab" onInputChange={onInputChange} />);
      box().setSelectionRange(1, 1);
      await user.click(screen.getByLabelText('copilotInsertEmoji'));
      await user.click(await screen.findByText('😀'));
      expect(onInputChange).toHaveBeenCalledWith('a😀b');
      rerender(<ChatView messages={[]} input="ab" isSending />);
      expect(screen.getByLabelText('copilotInsertEmoji')).toBeDisabled();
    });

    it('a message with a line break renders a <br> in the bubble', () => {
      const { container } = render(
        <ChatView messages={[{ id: '1', role: 'user', text: 'one\ntwo' }]} />,
      );
      expect(container.querySelector('br')).not.toBeNull();
    });

    it('helpers: pastedFilesToAttach, composerKeyAction, insertAtCaret', () => {
      expect(pastedFilesToAttach(null)).toEqual([]);
      expect(composerKeyAction({ key: 'a' })).toBeNull();
      expect(composerKeyAction({ key: 'Enter', ctrlKey: true })).toBeNull();
      expect(composerKeyAction({ key: 'Enter' })).toBe('send');
      expect(insertAtCaret('abcd', 1, 3, 'X')).toEqual({ value: 'aXd', caret: 2 });
    });
  });
});
