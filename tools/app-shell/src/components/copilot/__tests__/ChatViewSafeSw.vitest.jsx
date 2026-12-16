/**
 * @covers tools/app-shell/src/components/copilot/ChatView.jsx
 * safe-sw-update: the field stays enabled (readOnly) while sending so focus is not lost.
 */
import { render, screen, fireEvent } from '@testing-library/react';

const flag = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/flags', () => ({ SAFE_SW_UPDATE: 'safe-sw-update', useFeatureFlag: () => flag.on }));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));
vi.mock('@/components/ui/button.jsx', () => ({ Button: ({ children, ...p }) => <button {...p}>{children}</button> }));
vi.mock('@/components/ui/input.jsx', () => ({ Input: (p) => <input {...p} /> }));
vi.mock('@/components/ui/badge.jsx', () => ({ Badge: ({ children, ...p }) => <span {...p}>{children}</span> }));
vi.mock('@/components/ui/separator.jsx', () => ({ Separator: (p) => <hr {...p} /> }));
vi.mock('../AttachmentChips.jsx', () => ({ AttachmentChips: () => null }));
vi.mock('../MarkdownContent.jsx', () => ({ MarkdownContent: ({ content }) => <span>{content}</span> }));
vi.mock('@/components/support/ValerIATile.jsx', () => ({ ValerIATile: () => null }));
vi.mock('../MessageRating.jsx', () => ({ MessageRating: () => null }));

import { ChatView } from '../ChatView.jsx';

describe('ChatView input while sending (safe-sw-update)', () => {
  it('flag on: input is not disabled, it is readOnly, and submit does nothing', () => {
    flag.on = true;
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="hola" isSending onSubmit={onSubmit} />);
    const input = screen.getByTestId('Input__61b427');
    expect(input).not.toBeDisabled();
    expect(input).toHaveAttribute('readonly');
    fireEvent.submit(input.closest('form'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(['altKey', 'shiftKey'])('flag on: %s+Enter does not change the read-only field while sending', (modifier) => {
    flag.on = true;
    const onSubmit = vi.fn();
    const onInputChange = vi.fn();
    render(<ChatView messages={[]} input="hola" isSending onSubmit={onSubmit} onInputChange={onInputChange} />);
    fireEvent.keyDown(screen.getByTestId('Input__61b427'), { key: 'Enter', [modifier]: true });
    expect(onInputChange).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('flag on: Enter does not send while sending', () => {
    flag.on = true;
    const onSubmit = vi.fn();
    render(<ChatView messages={[]} input="hola" isSending onSubmit={onSubmit} />);
    fireEvent.keyDown(screen.getByTestId('Input__61b427'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('flag on: idle input is editable', () => {
    flag.on = true;
    render(<ChatView messages={[]} input="hola" />);
    expect(screen.getByTestId('Input__61b427')).not.toHaveAttribute('readonly');
  });

  it('flag off: input is disabled while sending (current behaviour)', () => {
    flag.on = false;
    render(<ChatView messages={[]} input="hola" isSending />);
    expect(screen.getByTestId('Input__61b427')).toBeDisabled();
  });
});
