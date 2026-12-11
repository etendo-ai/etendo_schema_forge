// @covers tools/app-shell/src/components/copilot/copilotTelemetry.js
/**
 * ETP-6557 — the copilot Mixpanel events carry the surface and the conversation id, and nothing else.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/observability.js', () => ({ track: vi.fn() }));

import { track } from '@/lib/observability.js';
import { OBSERVABILITY_CHANNELS } from '@/lib/observability/events.js';
import { COPILOT_EVENTS, trackCopilotEvent } from '../copilotTelemetry.js';

describe('trackCopilotEvent', () => {
  beforeEach(() => {
    vi.mocked(track).mockReset();
  });

  it.each([
    ['PANEL_OPENED', 'copilot_panel_opened'],
    ['SESSION_STARTED', 'copilot_session_started'],
    ['TASK_RESOLVED', 'copilot_task_resolved'],
    ['CORRECTION_NEEDED', 'copilot_correction_needed'],
  ])('%s is the Mixpanel event %s with target and conversationId', (key, name) => {
    expect(COPILOT_EVENTS[key].channels).toEqual([OBSERVABILITY_CHANNELS.MIXPANEL]);
    trackCopilotEvent(COPILOT_EVENTS[key], { target: 'agent-chat', conversationId: 'c0a8-1' });
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(name, { target: 'agent-chat', conversationId: 'c0a8-1' });
  });

  it('sends page-help as a target and drops any other value', () => {
    trackCopilotEvent(COPILOT_EVENTS.PANEL_OPENED, { target: 'page-help', conversationId: 'c1' });
    trackCopilotEvent(COPILOT_EVENTS.PANEL_OPENED, { target: 'somewhere', conversationId: 'c1' });
    expect(vi.mocked(track).mock.calls).toEqual([
      ['copilot_panel_opened', { target: 'page-help', conversationId: 'c1' }],
      ['copilot_panel_opened', { conversationId: 'c1' }],
    ]);
  });

  it('never sends message text, even if a caller passes it', () => {
    trackCopilotEvent(COPILOT_EVENTS.SESSION_STARTED, { target: 'agent-chat', conversationId: 'c1', text: 'secret' });
    expect(track).toHaveBeenCalledWith('copilot_session_started', { target: 'agent-chat', conversationId: 'c1' });
  });

  it('never throws into the chat when the provider fails', () => {
    vi.mocked(track).mockImplementation(() => { throw new Error('down'); });
    expect(() => trackCopilotEvent(COPILOT_EVENTS.TASK_RESOLVED, { target: 'agent-chat' })).not.toThrow();
    vi.mocked(track).mockRejectedValue(new Error('down'));
    expect(() => trackCopilotEvent(COPILOT_EVENTS.TASK_RESOLVED, { target: 'agent-chat' })).not.toThrow();
  });
});
