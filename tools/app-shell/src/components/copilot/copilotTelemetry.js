import { track } from '@/lib/observability.js';
import { OBSERVABILITY_EVENTS, buildObservabilityEvent } from '@/lib/observability/events.js';

/**
 * ETP-6557 — the copilot funnel in Mixpanel: panel opened → session started → reply rated.
 * See docs/ops/app-shell-observability.md (Copilot funnel events).
 */
export const COPILOT_EVENTS = Object.freeze({
  PANEL_OPENED: OBSERVABILITY_EVENTS.COPILOT_PANEL_OPENED,
  SESSION_STARTED: OBSERVABILITY_EVENTS.COPILOT_SESSION_STARTED,
  TASK_RESOLVED: OBSERVABILITY_EVENTS.COPILOT_TASK_RESOLVED,
  CORRECTION_NEEDED: OBSERVABILITY_EVENTS.COPILOT_CORRECTION_NEEDED,
});

/** The chat surface: the agent chat panel, or the floating page-help suggestion. */
export const COPILOT_TARGETS = Object.freeze({ AGENT_CHAT: 'agent-chat', PAGE_HELP: 'page-help' });

/**
 * Sends one copilot event. Only the surface and the conversation id travel, never message text.
 * Telemetry never breaks the chat: a failing provider is swallowed.
 *
 * @param {object} event — one of {@link COPILOT_EVENTS}
 * @param {{target: 'agent-chat'|'page-help', conversationId?: string}} properties
 */
export function trackCopilotEvent(event, { target, conversationId }) {
  try {
    const { name, properties } = buildObservabilityEvent(event, { target, conversationId });
    Promise.resolve(track(name, properties)).catch(() => {});
  } catch {
    // Telemetry is best-effort.
  }
}
