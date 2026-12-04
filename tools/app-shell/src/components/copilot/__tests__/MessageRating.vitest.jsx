/**
 * ETP-6557 — thumbs up/down under the agent chat's stored replies, with an optional comment on
 * thumbs down, and where ChatView shows them.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));
vi.mock('@/components/ui/button.jsx', () => ({
  Button: ({ children, variant: _variant, size: _size, ...props }) => <button {...props}>{children}</button>,
}));
vi.mock('@/components/ui/input.jsx', () => ({
  Input: (props) => <input {...props} />,
}));
vi.mock('@/components/ui/badge.jsx', () => ({
  Badge: ({ children, ...props }) => <span {...props}>{children}</span>,
}));
vi.mock('@/components/ui/separator.jsx', () => ({
  Separator: (props) => <hr {...props} />,
}));

import { ChatView } from '../ChatView.jsx';
import { MessageRating } from '../MessageRating.jsx';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const up = () => screen.getByRole('button', { name: 'copilotRateHelpful' });
const down = () => screen.getByRole('button', { name: 'copilotRateNotHelpful' });

describe('MessageRating', () => {
  it('saves a thumbs up at once, with no comment, and thanks the user', async () => {
    const onRate = vi.fn().mockResolvedValue({ rating: 'up' });
    render(<MessageRating messageId="a1" rating={null} onRate={onRate} />);
    expect(up()).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(up());
    expect(onRate).toHaveBeenCalledWith('a1', 'up', null);
    expect(await screen.findByText('copilotRatingThanks')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows the saved rating as pressed and ignores a click on the selected thumbs up', async () => {
    const onRate = vi.fn();
    render(<MessageRating messageId="a1" rating={{ value: 'up', comment: null }} onRate={onRate} />);
    expect(up()).toHaveAttribute('aria-pressed', 'true');
    expect(down()).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(up());
    expect(onRate).not.toHaveBeenCalled();
  });

  it('saves a thumbs down at once and then offers an optional comment, capped at 1000 characters', async () => {
    const onRate = vi.fn().mockResolvedValue({ rating: 'down' });
    render(<MessageRating messageId="a1" rating={null} onRate={onRate} />);
    await userEvent.click(down());
    expect(onRate).toHaveBeenCalledWith('a1', 'down', null);

    const box = await screen.findByRole('textbox', { name: 'copilotRatingCommentLabel' });
    expect(box).toHaveAttribute('maxLength', '1000');
    const send = screen.getByRole('button', { name: 'copilotRatingCommentSend' });
    expect(send).toBeDisabled();

    await userEvent.type(box, 'wrong total');
    expect(screen.getByText('11/1000')).toBeInTheDocument();
    await userEvent.click(send);
    expect(onRate).toHaveBeenLastCalledWith('a1', 'down', 'wrong total');
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
    expect(screen.getByText('copilotRatingThanks')).toBeInTheDocument();
  });

  it('skipping the comment keeps the thumbs down already saved', async () => {
    const onRate = vi.fn().mockResolvedValue({ rating: 'down' });
    render(<MessageRating messageId="a1" rating={null} onRate={onRate} />);
    await userEvent.click(down());
    await userEvent.click(await screen.findByRole('button', { name: 'copilotRatingCommentSkip' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(onRate).toHaveBeenCalledTimes(1);
  });

  it('clicking the selected thumbs down reopens the comment with the saved text', async () => {
    const onRate = vi.fn();
    render(<MessageRating messageId="a1" rating={{ value: 'down', comment: 'mal' }} onRate={onRate} />);
    await userEvent.click(down());
    expect(onRate).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('mal');
  });

  it('says so when the rating is not saved, and opens no comment box', async () => {
    const onRate = vi.fn().mockRejectedValue(new Error('nope'));
    render(<MessageRating messageId="a1" rating={null} onRate={onRate} />);
    await userEvent.click(down());
    expect(await screen.findByRole('alert')).toHaveTextContent('copilotRatingError');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('ChatView rating', () => {
  const messages = [
    { id: 'u1', role: 'user', text: 'hola' },
    { id: 'a1', role: 'copilot', text: 'stored', rateable: true, rating: null },
    { id: 'a2', role: 'copilot', text: 'not stored yet', rateable: false, rating: null },
    // A person from support is not the agent: their messages are never rated.
    { id: 's1', role: 'copilot', fromSupport: true, text: 'human msg', rateable: true, rating: null },
  ];

  it('shows thumbs only under stored copilot replies and forwards the rating', async () => {
    const onRateMessage = vi.fn().mockResolvedValue({ rating: 'up' });
    render(<ChatView messages={messages} onRateMessage={onRateMessage} />);
    expect(screen.getAllByRole('button', { name: 'copilotRateHelpful' })).toHaveLength(1);
    await userEvent.click(up());
    expect(onRateMessage).toHaveBeenCalledWith('a1', 'up', null);
  });

  it('shows no thumbs without a rating handler', () => {
    render(<ChatView messages={messages} />);
    expect(screen.queryByRole('button', { name: 'copilotRateHelpful' })).not.toBeInTheDocument();
  });
});
