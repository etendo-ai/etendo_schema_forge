/**
 * @covers tools/app-shell/src/components/copilot/SupportCases.jsx
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useUI: () => (k) => k, useLocaleSwitch: () => ({ locale: 'es_ES' }) }));
vi.mock('@/components/support/ConversationView.jsx', () => ({
  ConversationView: () => <div data-testid="old-conversation-view" />,
  CSATCard: () => <div data-testid="csat" />,
}));
vi.mock('../ChatView.jsx', () => ({
  ChatView: (p) => (
    <div data-testid="chat-view">
      {p.messages.map((m) => <span key={m.id}>{m.role}:{m.text}</span>)}
      {p.footer}
      <button type="button" onClick={p.onSubmit}>send</button>
      <button type="button" onClick={() => p.onFileChange?.({ target: { files: [{ name: 'p1.png' }, { name: 'p2.png' }], value: '' } })}>paste</button>
    </div>
  ),
}));

const actions = {
  selectConversation: vi.fn(), loadMessages: vi.fn(), sendMessage: vi.fn(), reopenConversation: vi.fn().mockResolvedValue(),
  setInput: vi.fn(), addPendingFile: vi.fn(), removePendingFile: vi.fn(), submitRating: vi.fn(), dismissRating: vi.fn(),
};
let status = 'open';
vi.mock('@/components/support/SupportChatContext.jsx', () => ({
  useSupportChatSafe: () => ({
    state: {
      conversations: [{ id: 'C1', status }],
      messages: [{ id: 'm1', sender: 'user', text: 'hola' }, { id: 'm2', sender: 'ai', text: 'buenas' }],
      input: 'otra', pendingFiles: [], isSending: false,
    },
    actions,
  }),
}));

import { SupportCaseView } from '../SupportCases.jsx';

describe('SupportCaseView renders the Copilot ChatView', () => {
  it('no old ConversationView; messages mapped; sending calls sendMessage', () => {
    status = 'open';
    render(<SupportCaseView caseId="C1" />);
    expect(screen.getByTestId('SupportCaseView')).toBeTruthy();
    expect(screen.getByTestId('chat-view')).toBeTruthy();
    expect(screen.queryByTestId('old-conversation-view')).toBeNull();
    expect(screen.getByText('user:hola')).toBeTruthy();
    expect(screen.getByText('copilot:buenas')).toBeTruthy();
    fireEvent.click(screen.getByText('send'));
    expect(actions.sendMessage).toHaveBeenCalledWith('C1', 'otra', []);
    expect(actions.reopenConversation).not.toHaveBeenCalled();
  });

  it('closed case: shows the closure footer and reopens before sending', async () => {
    status = 'closed';
    actions.sendMessage.mockClear();
    render(<SupportCaseView caseId="C1" />);
    expect(screen.getByTestId('SupportCaseClosure')).toBeTruthy();
    fireEvent.click(screen.getByText('send'));
    await vi.waitFor(() => expect(actions.sendMessage).toHaveBeenCalled());
    expect(actions.reopenConversation).toHaveBeenCalledWith('C1');
  });
});

describe('SupportCaseView pasted files', () => {
  it('adds every pasted file to the pending files of the case', () => {
    status = 'open';
    actions.addPendingFile.mockClear();
    render(<SupportCaseView caseId="C1" />);
    fireEvent.click(screen.getByText('paste'));
    expect(actions.addPendingFile).toHaveBeenCalledTimes(2);
    expect(actions.addPendingFile).toHaveBeenCalledWith({ name: 'p1.png' });
  });
});
