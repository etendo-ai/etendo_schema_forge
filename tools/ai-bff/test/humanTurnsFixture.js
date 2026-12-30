/**
 * A labelled conversation (fixtures/humanTurns.labelled.json) as what the classifier receives: the chat holds the
 * user's and the assistant's turns; the case holds the person's replies and what was forwarded to them ("team").
 */
export function toRequest({ subject, messages, last }) {
  const at = index => Date.UTC(2026, 11, 24, 10, index);
  const uiMessages = [];
  const caseMessages = [];
  messages.forEach(([from, text, to], index) => {
    if (from !== 'person') uiMessages.push({ id: `m${index}`, role: from, parts: [{ type: 'text', text }], metadata: { at: at(index) } });
    if (from === 'person' || to === 'team') {
      caseMessages.push({ id: `c${index}`, sender: from === 'person' ? 'human' : 'user', text, timestamp: new Date(at(index)).toISOString().slice(0, -1) });
    }
  });
  // A chat handed over before anyone replied still has the case's own notice.
  if (!caseMessages.length) caseMessages.push({ id: 'c-sys', sender: 'system', text: 'EGS-1', timestamp: '2026-12-24T09:00:00' });
  uiMessages.push({ id: 'last', role: 'user', parts: [{ type: 'text', text: last }] });
  return { subject, uiMessages, caseMessages, text: last };
}
