/**
 * @covers tools/app-shell/src/components/copilot/SupportTicketChips.jsx
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (k) => k }));
vi.mock('@/components/support/support-chat.css', () => ({}));

import { SupportTicketChips } from '../SupportTicketChips.jsx';

describe('SupportTicketChips', () => {
  it('no ticket: nothing', () => {
    const { container } = render(<SupportTicketChips status="open" />);
    expect(container.innerHTML).toBe('');
  });
  it('open: Soporte + key + green open status', () => {
    render(<SupportTicketChips ticketKey="EGS-627" status="open" />);
    const el = screen.getByTestId('SupportTicketChips');
    expect(el.textContent).toContain('surveyChipSupport');
    expect(el.textContent).toContain('EGS-627');
    expect(el.querySelector('.sc-t-status.open')).not.toBeNull();
  });
  it('closed: grey closed status', () => {
    render(<SupportTicketChips ticketKey="EGS-627" status="closed" />);
    const el = screen.getByTestId('SupportTicketChips');
    expect(el.textContent).toContain('supportStatusClosed');
    expect(el.querySelector('.sc-t-status.open')).toBeNull();
  });
});
