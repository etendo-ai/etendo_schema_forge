import { parseServerTime } from './agentHistory';

/**
 * Unified Copilot + ValerIA (11-26): the user sees ONE list of conversations.
 *
 * A Copilot chat and its support case are the same conversation: the BFF opens the case with the
 * chat's own id (its UUID without dashes, see ai-bff/src/supportTool.js caseIdFor). Support cases
 * opened before the unification have no chat behind them and are listed as conversations too.
 */
export function caseIdForChat(chatId) {
  if (typeof chatId !== 'string') return null;
  const id = chatId.replace(/-/g, '').toUpperCase();
  return /^[0-9A-F]{32}$/.test(id) ? id : null;
}

// Same clock rules as the chat's own history (naive server timestamps are UTC).
const parseTime = parseServerTime;

/**
 * The chat's messages and the person's replies in time order. Messages without a time keep their
 * place right after the previous one (a stable merge), so nothing jumps around.
 */
export function mergeByTime(chatMessages = [], personMessages = []) {
  if (!personMessages.length) return chatMessages;
  const out = [...chatMessages];
  for (const p of personMessages) {
    if (p.at == null) { out.push(p); continue; }
    const pos = out.findIndex((m) => m.at != null && m.at > p.at);
    if (pos === -1) out.push(p); else out.splice(pos, 0, p);
  }
  return out;
}

/** When a Copilot chat last changed, if the backend tells (field names vary); null when unknown. */
function chatUpdatedAt(chat) {
  for (const key of ['last_msg', 'lastMsg', 'updated_at', 'updatedAt', 'last_message_at', 'lastMessageAt', 'updated', 'created_at', 'createdAt', 'created']) {
    const t = parseTime(chat?.[key]);
    if (t != null) return t;
  }
  return null;
}

function maxTime(a, b) {
  if (a == null) return b;
  if (b == null) return a;
  return Math.max(a, b);
}

/** The case's Jira ticket and status, for the list's support chips (only cases with a ticket show them). */
function ticketInfo(support) {
  return support?.jiraTicketKey
    ? { supportTicketKey: support.jiraTicketKey, supportStatus: support.status || 'open' }
    : {};
}

/**
 * Copilot chats + cases without a chat, newest activity first. A linked chat takes its case's
 * unread flag (whatever caused it: a reply, the case being closed, ...) and the latest of its own
 * and the case's activity. `lastUpdate` (epoch ms or null) is what the list shows and sorts by.
 */
export function mergeConversations(copilotConversations = [], supportConversations = []) {
  const byId = new Map((supportConversations || []).map((c) => [String(c.id).toUpperCase(), c]));
  const linked = new Set();
  const chats = (copilotConversations || []).map((c) => {
    const caseId = caseIdForChat(c.conversation_id);
    const support = caseId ? byId.get(caseId) : undefined;
    if (!support) return { ...c, lastUpdate: chatUpdatedAt(c) };
    linked.add(support.id);
    return {
      ...c,
      ...ticketInfo(support),
      unread: Boolean(support.unread),
      lastUpdate: maxTime(chatUpdatedAt(c), parseTime(support.lastActivity)),
    };
  });
  const cases = (supportConversations || [])
    .filter((c) => !linked.has(c.id))
    .map((c) => ({
      conversation_id: `support:${c.id}`,
      supportId: c.id,
      kind: 'support',
      title: c.subject,
      unread: Boolean(c.unread),
      ...ticketInfo(c),
      lastUpdate: maxTime(parseTime(c.lastActivity), null) ?? parseTime(c.updatedAt),
    }));
  // Strictly by last update, newest first; unknown dates keep their order after the dated ones.
  return [...chats, ...cases]
    .map((c, i) => ({ c, i }))
    .sort((x, y) => {
      const a = x.c.lastUpdate;
      const b = y.c.lastUpdate;
      if (a == null && b == null) return x.i - y.i;
      if (a == null) return 1;
      if (b == null) return -1;
      return b - a || x.i - y.i;
    })
    .map(({ c }) => c);
}

/**
 * Short "last update" for the list, one unit only so it never wraps: "ahora", "hace 45m", "hace 3h"
 * (same i18n keys as the old support list), "ayer", then dd/mm.
 */
export function formatShortRelative(ms, ui, now = Date.now()) {
  if (ms == null) return '';
  const mins = Math.floor((now - ms) / 60000);
  if (mins < 1) return ui('supportTimeNow');
  if (mins < 60) return ui('supportTimeMinutesAgo', { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return ui('supportTimeHoursAgo', { h: hours });
  if (hours < 48) return ui('supportTimeYesterday');
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

/**
 * Notices of the system (sender "system": the case number once a ticket exists) that arrive while the user is
 * in the chat. The chat's own live messages are timed with the browser's clock and the case's messages with the
 * server's naive clock, which can be hours or seconds apart, so a notice timed by the server could land above
 * the very turn that asked for it (12-15). A notice that shows up live is timed by when this browser first saw it
 * (the same clock as the live messages around it); one that was already in the case when the chat was opened
 * keeps its server time (the chat's history is on that same server clock, so they order exactly).
 *
 * Pure: `track` takes the previous state and returns the next one; `state.seen` maps a message id to the
 * browser time it was first seen live.
 */
export function newLiveNoticeState() {
  return { conversationId: null, caseId: null, hadNoCase: false, liveCase: false, known: null, seen: new Map() };
}

// What the case change does to the live/known flags (same `caseId` = nothing changes).
function nextCaseFlags(st, caseId) {
  if (caseId === st.caseId) return { liveCase: st.liveCase, known: st.known };
  // The case opened while the user was in this chat (the escalation made it): everything in it is live.
  const opened = !st.caseId && caseId && st.hadNoCase;
  // Switching from one case to another starts over its list of known messages.
  const switched = st.caseId && caseId;
  return { liveCase: opened ? true : st.liveCase, known: switched ? null : st.known };
}

// Stamps `now` on every message id not seen yet (and, with `known`, not already in the case when it was opened).
function stampUnseen(seen, messageIds, now, known = null) {
  for (const id of messageIds) {
    if (!seen.has(id) && !(known && known.has(id))) seen.set(id, now);
  }
}

export function trackLiveNotices(prev, { conversationId, caseId, messageIds = [] }, now = Date.now()) {
  const st = prev.conversationId === conversationId
    ? prev
    : { ...newLiveNoticeState(), conversationId, caseId: null, hadNoCase: !caseId };
  const seen = new Map(st.seen);
  const flags = nextCaseFlags(st, caseId);
  const { liveCase } = flags;
  let { known } = flags;
  if (caseId && messageIds.length) {
    if (!liveCase && known == null) known = new Set(messageIds);
    else stampUnseen(seen, messageIds, now, liveCase ? null : known);
  }
  return { ...st, caseId: caseId || null, liveCase, known, seen };
}

/**
 * The replies of the person from support, as chat messages (the assistant's answers are already in the chat).
 * Also the notices the system itself adds to the chat (sender "system": the case number once a ticket exists):
 * those are plain assistant bubbles, with no person's name.
 */
export function personMessagesAsUi(supportMessages = [], teamLabel = 'Equipo de Soporte', seenLive = null) {
  return (supportMessages || [])
    .filter((m) => m && (m.sender === 'human' || m.sender === 'system') && typeof m.text === 'string' && m.text.trim())
    // Same shape as the chat's own messages (CopilotContext → ChatView reads role + text).
    .map((m) => (m.sender === 'system'
      ? { id: `support-${m.id}`, role: 'copilot', at: seenLive?.get(m.id) ?? parseTime(m.timestamp), text: m.text.trim() }
      : {
        id: `support-${m.id}`,
        role: 'copilot',
        fromSupport: true,
        at: parseTime(m.timestamp),
        text: `**${m.senderName || 'Soporte'}** · ${teamLabel}\n\n${m.text}`,
      }));
}

/** How far apart the chat's and the case's clocks may put the same message. */
const SENT_MATCH_WINDOW_MS = 5 * 60_000;

// What identifies a message on both sides: its text, or the names of its files when it has none.
function sentKey(text, files) {
  return String(text || '').replace(/\s+/g, ' ').trim()
    || (files || []).map((f) => f?.name || f?.filename).filter(Boolean).sort().join('|');
}

const timeGap = (a, b) => (a == null || b == null ? Infinity : Math.abs(a - b));

/**
 * Marks (`sentToTeam`) the user's chat messages that went to the person from support (capability
 * `supportHumanTurns`). The source is what the case stored from the user, so the mark survives a reload;
 * a message ValerIA answered there does not count. Each stored message marks one chat message at most: the
 * closest in time with the same content, so a repeated "yes" is not marked where it was said to the AI.
 * Messages already marked live claim theirs first.
 */
export function markSentToTeam(chatMessages = [], caseMessages = []) {
  const stored = (caseMessages || []).filter((m) => m && m.sender !== 'system');
  const sent = stored
    .filter((m, i) => m.sender === 'user' && stored[i + 1]?.sender !== 'ai')
    .map((m) => ({ key: sentKey(cleanSupportText(m.text), m.attachments), at: parseTime(m.timestamp) }))
    .filter((m) => m.key);
  if (!sent.length) return chatMessages;
  const mine = chatMessages.filter((m) => m.role === 'user').map((m) => ({ m, key: sentKey(m.text, m.files) }));
  const claimed = new Set();
  for (const { m, key } of mine.filter((c) => c.m.sentToTeam)) {
    const [closest] = sent
      .filter((s) => s.key === key && !claimed.has(s))
      .sort((a, b) => timeGap(a.at, m.at) - timeGap(b.at, m.at) || 0);
    if (closest) claimed.add(closest);
  }
  const pairs = [];
  for (const s of sent) {
    for (const { m, key } of mine) {
      const gap = timeGap(s.at, m.at);
      if (!claimed.has(s) && !m.sentToTeam && key === s.key && gap <= SENT_MATCH_WINDOW_MS) pairs.push({ s, m, gap });
    }
  }
  const marked = new Set();
  for (const { s, m } of pairs.sort((a, b) => a.gap - b.gap)) {
    if (claimed.has(s) || marked.has(m.id)) continue;
    claimed.add(s);
    marked.add(m.id);
  }
  return marked.size ? chatMessages.map((m) => (marked.has(m.id) ? { ...m, sentToTeam: true } : m)) : chatMessages;
}

// Hidden marker the support backend appends to an assistant reply that suggests escalating (plus
// zero-width characters). The old support chat strips it before showing the text.
const SUGGESTS_ESCALATION_MARKER = '##SUGGESTS_ESCALATION##';
function cleanSupportText(text) {
  return String(text || '')
    .split(SUGGESTS_ESCALATION_MARKER).join('')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim();
}

/**
 * A whole support case (user, ValerIA and the person from support) as Copilot chat messages, so a
 * case opened before the unification looks and behaves exactly like any other Copilot chat.
 * user -> user bubble, ai -> assistant bubble, human -> assistant bubble labelled with the person.
 */
function supportMessageAsUi(m, teamLabel) {
  if (!m || m.typing) return null;
  const sender = m.sender;
  if (sender !== 'user' && sender !== 'ai' && sender !== 'human' && sender !== 'system') return null;
  const files = (Array.isArray(m.attachments) ? m.attachments : [])
    .map((a) => ({ name: a?.filename || a?.name }))
    .filter((f) => f.name);
  let text = cleanSupportText(m.text);
  if (!text && !files.length) return null;
  if (sender === 'human' && text) text = `**${m.senderName || 'Soporte'}** · ${teamLabel}\n\n${text}`;
  return {
    id: `support-${m.id}`,
    role: sender === 'user' ? 'user' : 'copilot',
    ...(sender === 'human' ? { fromSupport: true } : {}),
    at: parseTime(m.timestamp),
    text,
    ...(files.length ? { files } : {}),
  };
}

export function supportMessagesAsUi(supportMessages = [], teamLabel = 'Equipo de Soporte') {
  return (supportMessages || []).map((m) => supportMessageAsUi(m, teamLabel)).filter(Boolean);
}

/**
 * Puts the closure marker (the "conversation ended" line and the survey) at the point of the timeline
 * where the case was closed, so what the user writes afterwards appears below it. Without a usable
 * time the marker goes last, as the old footer did.
 *
 * @param {Array} messages — chat messages in time order (each may carry `at`, epoch ms)
 * @param {{id: string, role: string, closure: any}} marker
 * @param {number|string|null} closedAt — epoch ms or a server timestamp
 */
export function withClosureMarker(messages, marker, closedAt) {
  const at = typeof closedAt === 'number' ? closedAt : parseTime(closedAt);
  const out = [...(messages || [])];
  const pos = at == null ? -1 : out.findIndex((m) => m.at != null && m.at > at);
  const item = { ...marker, at };
  if (pos === -1) out.push(item); else out.splice(pos, 0, item);
  return out;
}
