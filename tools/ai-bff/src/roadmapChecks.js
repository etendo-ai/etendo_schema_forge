/**
 * What `check_roadmap` found, per chat (flag `support-roadmap-tool`), so `escalate_to_person` can refuse to file a
 * SUGGESTION nobody looked up: a product idea is only passed to the team after the roadmap lookup came back with
 * nothing (not_found / issues_only) for that topic. Kept in this process, bounded, forgotten after a few hours.
 * Only the lookup's topic words and its status are kept; never the answer.
 */
const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CHATS = 2000;
const MAX_PER_CHAT = 12;

/** Words that carry no topic (they open every suggestion). */
const NOISE = new Set([
  'sugerencia', 'sugerir', 'sugiero', 'pasale', 'pasa', 'equipo', 'quiero', 'queremos', 'podria', 'podrian', 'pueda', 'puedan',
  'gustaria', 'seria', 'estaria', 'idea', 'mejora', 'funcionalidad', 'funcion', 'poder', 'tener', 'hacer', 'cuando', 'donde',
  'suggestion', 'would', 'could', 'should', 'like', 'want', 'team', 'please', 'feature', 'ability',
]);

const checks = new Map(); // chat key -> [{ words:Set, status, at }]

const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The topic words of a text: no accents, at least five letters, no filler. */
export function topicWords(text) {
  return new Set((fold(text).match(/[a-z0-9]{5,}/g) || []).filter(word => !NOISE.has(word)));
}

export function recordRoadmapCheck(key, topic, status, now = Date.now()) {
  if (!key) return;
  const list = (checks.get(key) || []).filter(entry => now - entry.at < TTL_MS);
  list.push({ words: topicWords(topic), status, at: now });
  checks.delete(key);
  checks.set(key, list.slice(-MAX_PER_CHAT));
  while (checks.size > MAX_CHATS) checks.delete(checks.keys().next().value);
}

/**
 * The newest lookup of this chat that is about the same thing as `reason` (they share a topic word), or null.
 * `{ status }`: found | issues_only | not_found | unavailable.
 */
export function roadmapCheckFor(key, reason, now = Date.now()) {
  const wanted = topicWords(reason);
  const list = ((key && checks.get(key)) || []).filter(entry => now - entry.at < TTL_MS);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    for (const word of list[i].words) if (wanted.has(word)) return { status: list[i].status };
  }
  // A reason with no topic word of its own (too short to compare): the newest lookup of the chat stands for it.
  return wanted.size === 0 && list.length ? { status: list[list.length - 1].status } : null;
}

/** The newest lookup of this chat made at or after `since`, whatever its words, or null. */
export function roadmapCheckSince(key, since) {
  const entry = ((key && checks.get(key)) || []).findLast(e => e.at >= since);
  return entry ? { status: entry.status } : null;
}

/** For tests. */
export function resetRoadmapChecks() { checks.clear(); }
