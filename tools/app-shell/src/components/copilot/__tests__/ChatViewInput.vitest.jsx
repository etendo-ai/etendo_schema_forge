/**
 * @covers tools/app-shell/src/components/copilot/ChatView.jsx
 * @covers tools/app-shell/src/components/copilot/EmojiPicker.jsx
 */
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

import { ChatView } from '../ChatView.jsx';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const box = () => screen.getByTestId('Input__61b427');

// Controlled host, as CopilotWidget does it.
function Host({ initial = '', ...props }) {
  const [input, setInput] = React.useState(initial);
  return <ChatView messages={[]} input={input} onInputChange={setInput} {...props} />;
}

function clipboard({ files = [], text = '' } = {}) {
  return { files, items: [], getData: (type) => (type === 'text/plain' ? text : '') };
}

describe('ChatView text box', () => {
  it('is a multi-line box that shows two rows', () => {
    render(<ChatView messages={[]} />);
    expect(box().tagName).toBe('TEXTAREA');
    expect(box()).toHaveAttribute('rows', '2');
  });

  it('Enter sends and does not add a line break', () => {
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="hola" onSubmit={onSubmit} />);
    const notPrevented = fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it('Enter with nothing to send does not submit', () => {
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="  " onSubmit={onSubmit} />);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Shift+Enter does not send and keeps the native line break', () => {
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="hola" onSubmit={onSubmit} />);
    const notPrevented = fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(notPrevented).toBe(true);
  });

  it('Alt+Enter does not send and inserts a line break at the cursor', () => {
    const onSubmit = vi.fn();
    render(<Host initial="holamundo" onSubmit={onSubmit} />);
    box().setSelectionRange(4, 4);
    fireEvent.keyDown(box(), { key: 'Enter', altKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box()).toHaveValue('hola\nmundo');
  });

  it.each([
    ['at the end', 'hola', 4, 'hola\nmundo'],
    ['in the middle', 'holafin', 4, 'hola\nmundofin'],
  ])('typing after Alt+Enter %s keeps the letters in order', async (_, initial, at, expected) => {
    const user = userEvent.setup();
    render(<Host initial={initial} />);
    box().setSelectionRange(at, at);
    await user.keyboard('{Alt>}{Enter}{/Alt}mundo');
    expect(box()).toHaveValue(expected);
    expect(box().selectionStart).toBe('hola\nmundo'.length);
  });

  it('typing after Shift+Enter keeps the letters in order', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.type(box(), 'hola{Shift>}{Enter}{/Shift}mundo');
    expect(box()).toHaveValue('hola\nmundo');
    expect(box().selectionStart).toBe('hola\nmundo'.length);
  });

  it('drops the pending caret when the text is cleared or replaced after Alt+Enter', () => {
    const props = { messages: [], onInputChange: vi.fn() };
    const { rerender } = render(<ChatView {...props} input="hola" />);
    box().setSelectionRange(2, 2);
    fireEvent.mouseUp(box());
    fireEvent.keyDown(box(), { key: 'Enter', altKey: true });
    rerender(<ChatView {...props} input={'ho\nla'} />);
    rerender(<ChatView {...props} input="" />); // sent
    rerender(<ChatView {...props} input="otro borrador" />);
    expect(box().selectionStart).toBe('otro borrador'.length);
  });

  it('does not send while an IME composition is active', () => {
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="にほん" onSubmit={onSubmit} />);
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box(), { key: 'Enter', keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter does not send while a reply is being sent', () => {
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="hola" isSending onSubmit={onSubmit} />);
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('ChatView composer layout', () => {
  it('puts the text box on top and the icons in a toolbar inside one container', () => {
    render(<ChatView messages={[]} />);
    const composer = screen.getByTestId('Composer__61b427');
    const toolbar = screen.getByTestId('Toolbar__61b427');
    expect(composer).toContainElement(box());
    expect(composer).toContainElement(toolbar);
    // textarea comes before the toolbar
    expect(box().compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolbar).toContainElement(screen.getByLabelText('copilotAttachFile'));
    expect(toolbar).toContainElement(screen.getByLabelText('copilotInsertEmoji'));
    expect(toolbar).toContainElement(screen.getByLabelText('send'));
    // attach + emoji on the left, send on the right
    expect(toolbar.lastElementChild).toContainElement(screen.getByLabelText('send'));
    expect(toolbar.firstElementChild).toContainElement(screen.getByLabelText('copilotAttachFile'));
  });

  it('uses the full width of the chat column', () => {
    render(<ChatView messages={[]} />);
    expect(screen.getByTestId('Composer__61b427').className).toMatch(/\bw-full\b/);
    expect(box().className).toMatch(/\bw-full\b/);
    expect(screen.getByTestId('Composer__61b427').className).not.toMatch(/max-w/);
  });
});

describe('ChatView paste', () => {
  const png = () => new File(['x'], 'image.png', { type: 'image/png' });

  it('adds a pasted image through onFileChange with a readable name', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    const notPrevented = fireEvent.paste(box(), { clipboardData: clipboard({ files: [png()] }) });
    expect(notPrevented).toBe(false);
    expect(onFileChange).toHaveBeenCalledTimes(1);
    const { files } = onFileChange.mock.calls[0][0].target;
    expect(files).toHaveLength(1);
    expect(files[0].name).toMatch(/^imagen-\d{8}-\d{6}\.png$/);
    expect(files[0].type).toBe('image/png');
  });

  it('numbers several pasted images so their names differ', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    fireEvent.paste(box(), { clipboardData: clipboard({ files: [png(), png()] }) });
    const names = onFileChange.mock.calls[0][0].target.files.map((f) => f.name);
    expect(new Set(names).size).toBe(2);
  });

  it('lets a plain text paste through untouched', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    const notPrevented = fireEvent.paste(box(), { clipboardData: clipboard({ text: 'hola' }) });
    expect(notPrevented).toBe(true);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  it('keeps the text when the clipboard carries both text and an image', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    fireEvent.paste(box(), { clipboardData: clipboard({ files: [png()], text: 'celda' }) });
    expect(onFileChange).not.toHaveBeenCalled();
  });

  it('ignores images the chat does not accept', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} accept=".pdf,application/pdf" onFileChange={onFileChange} />);
    const notPrevented = fireEvent.paste(box(), { clipboardData: clipboard({ files: [png()] }) });
    expect(notPrevented).toBe(true);
    expect(onFileChange).not.toHaveBeenCalled();
  });

  it('accepts images when accept lists the image wildcard or the exact type', () => {
    const onFileChange = vi.fn();
    const { rerender } = render(<ChatView messages={[]} accept="image/*" onFileChange={onFileChange} />);
    fireEvent.paste(box(), { clipboardData: clipboard({ files: [png()] }) });
    rerender(<ChatView messages={[]} accept="image/png,.pdf" onFileChange={onFileChange} />);
    fireEvent.paste(box(), { clipboardData: clipboard({ files: [png()] }) });
    expect(onFileChange).toHaveBeenCalledTimes(2);
  });

  it('ignores non-image files', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.paste(box(), { clipboardData: clipboard({ files: [pdf] }) });
    expect(onFileChange).not.toHaveBeenCalled();
  });
});

describe('ChatView drag and drop', () => {
  const png = () => new File(['x'], 'image.png', { type: 'image/png' });
  const zone = () => screen.getByTestId('DropZone__61b427');
  const overlay = () => screen.queryByTestId('DropOverlay__61b427');
  const filesDrag = (files = []) => ({ dataTransfer: { types: ['Files'], files } });

  it('attaches a dropped accepted file through onFileChange', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} accept="image/*" onFileChange={onFileChange} />);
    const notPrevented = fireEvent.drop(zone(), filesDrag([png()]));
    expect(notPrevented).toBe(false); // the browser must not open the file
    expect(onFileChange).toHaveBeenCalledTimes(1);
    expect(onFileChange.mock.calls[0][0].target.files).toHaveLength(1);
  });

  it('ignores a dropped type the chat does not accept', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} accept=".pdf,application/pdf" onFileChange={onFileChange} />);
    fireEvent.drop(zone(), filesDrag([png()]));
    expect(onFileChange).not.toHaveBeenCalled();
  });

  it('shows the overlay while dragging files and hides it on leave and on drop', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} onFileChange={onFileChange} />);
    expect(overlay()).toBeNull();
    fireEvent.dragEnter(zone(), filesDrag());
    expect(overlay()).toHaveTextContent('copilotDropFilesHere');
    // nested enter/leave (moving over a child) keeps it visible
    fireEvent.dragEnter(box(), filesDrag());
    fireEvent.dragLeave(zone(), filesDrag());
    expect(overlay()).not.toBeNull();
    fireEvent.dragLeave(box(), filesDrag());
    expect(overlay()).toBeNull();
    fireEvent.dragEnter(zone(), filesDrag());
    fireEvent.drop(zone(), filesDrag([png()]));
    expect(overlay()).toBeNull();
  });

  it('shows no overlay for a text-only drag', () => {
    render(<ChatView messages={[]} onFileChange={vi.fn()} />);
    fireEvent.dragEnter(zone(), { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(overlay()).toBeNull();
  });

  it('is off while a reply is being sent', () => {
    const onFileChange = vi.fn();
    render(<ChatView messages={[]} isSending onFileChange={onFileChange} />);
    fireEvent.dragEnter(zone(), filesDrag());
    expect(overlay()).toBeNull();
    fireEvent.drop(zone(), filesDrag([png()]));
    expect(onFileChange).not.toHaveBeenCalled();
  });
});

describe('ChatView emoji picker', () => {
  it('inserts the chosen emoji at the cursor', async () => {
    const user = userEvent.setup();
    render(<Host initial="holamundo" />);
    box().setSelectionRange(4, 4);
    await user.click(screen.getByLabelText('copilotInsertEmoji'));
    await user.click(await screen.findByRole('button', { name: '👍' }));
    expect(box()).toHaveValue('hola👍mundo');
    expect(box().selectionStart).toBe('hola👍'.length);
  });

  it('keeps the caret right after the emoji once the popover has closed', async () => {
    const user = userEvent.setup();
    render(<Host initial="hola mundo" />);
    box().focus();
    box().setSelectionRange(4, 4);
    await user.click(screen.getByLabelText('copilotInsertEmoji'));
    await user.click(await screen.findByRole('button', { name: '😀' }));
    // simulate a focus return that resets the caret to the start
    box().setSelectionRange(0, 0);
    await new Promise((r) => requestAnimationFrame(() => r()));
    expect(box()).toHaveValue('hola😀 mundo');
    expect(box().selectionStart).toBe('hola😀'.length);
    expect(box().selectionEnd).toBe('hola😀'.length);
  });

  it('appends at the end and puts the caret there when the box was never focused', async () => {
    const user = userEvent.setup();
    render(<Host initial="hola" />);
    await user.click(screen.getByLabelText('copilotInsertEmoji'));
    await user.click(await screen.findByRole('button', { name: '😀' }));
    await new Promise((r) => requestAnimationFrame(() => r()));
    expect(box()).toHaveValue('hola😀');
    expect(box().selectionStart).toBe('hola😀'.length);
  });

  it('replaces the selected text with the emoji', async () => {
    const user = userEvent.setup();
    render(<Host initial="hola mundo" />);
    box().setSelectionRange(4, 10);
    await user.click(screen.getByLabelText('copilotInsertEmoji'));
    await user.click(await screen.findByRole('button', { name: '😀' }));
    expect(box()).toHaveValue('hola😀');
  });

  it('is disabled while sending', () => {
    render(<ChatView messages={[]} isSending />);
    expect(screen.getByLabelText('copilotInsertEmoji')).toBeDisabled();
  });
});
