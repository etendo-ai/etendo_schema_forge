/**
 * @covers tools/app-shell/src/components/copilot/SupportCases.jsx
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (k) => k, useLocaleSwitch: () => ({ locale: 'es_ES' }) }));
vi.mock('@/components/support/ConversationView.jsx', () => ({
  ConversationView: () => null,
  CSATCard: () => <div data-testid="csat">csat</div>,
}));
vi.mock('@/components/support/SupportChatContext.jsx', () => ({ useSupportChatSafe: () => ({ state: {}, actions: {} }) }));

import { SupportCaseClosure } from '../SupportCases.jsx';

describe('support case closure inside the Copilot chat (11-26)', () => {
  it('open case: nothing', () => {
    const { container } = render(<SupportCaseClosure supportConversation={{ status: 'open' }} />);
    expect(container.innerHTML).toBe('');
  });

  it('closed and not rated: "conversation ended" + survey', () => {
    render(<SupportCaseClosure supportConversation={{ status: 'closed', rated: false }} />);
    expect(screen.getByText('supportConversationEnded')).toBeTruthy();
    expect(screen.getByTestId('csat')).toBeTruthy();
  });

  it('closed and rated: thanks, no survey', () => {
    render(<SupportCaseClosure supportConversation={{ status: 'closed', rated: true }} />);
    expect(screen.queryByTestId('csat')).toBeNull();
    expect(screen.getByText('supportRatingThanks')).toBeTruthy();
  });
});
