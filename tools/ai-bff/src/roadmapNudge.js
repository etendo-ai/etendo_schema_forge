/**
 * Flag `support-roadmap-tool`: the agent must not tell the user "that cannot be done / is not supported / has a
 * limit" from the manual alone, because the roadmap may already have it in development. The prompt asks for a
 * check_roadmap call; this module ENFORCES it where the prompt alone did not hold (a Haiku turn used only
 * manual_index + manual_page and answered "no puedes subirlas todas de golpe").
 *
 * How, and why this way: the answer streams to the browser as the model writes it, so a draft cannot be held back
 * and rewritten without breaking the streaming UX. Instead `prepareStep` (called before every model step) looks at
 * what the turn did so far: when the user's question is a "can I / is it possible / does it support / bulk / limit"
 * question and the turn already read the manual or the account (manual_*, etendo_* tools) but has not called
 * check_roadmap, the NEXT step is forced to be a check_roadmap call (toolChoice on that tool: the model writes the
 * topic in its own words from the conversation). The step after that is free, so the answer is written with the
 * roadmap result in hand. At most one forced step per turn: once check_roadmap appears in the steps the gate is open.
 * Questions that are not about what the product can do (how-to, data questions) are left alone: no extra latency.
 */

const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// "how do I ..." questions are procedures, not capability questions, even when they say "puedo".
// So are "where can I see ..." questions: they ask for a place in the app, not for a capability.
const HOW_TO = /\b(como (puedo|podria|podemos|se|hago|hacemos|creo|configuro)|donde (puedo|podria|podemos|se)|how (can|do|could) (i|we)|where (can|do|could) (i|we))\b/g;

const CAPABILITY = [
  // ES
  /\bpuedo\b/, /\bpodemos\b/, /\bpodria(n|mos)?\b/, /\bse puede(n)?\b/, /\bes posible\b/, /\bsera posible\b/, /\bexiste(n)?\b/,
  /\bhay (alguna )?(forma|manera|opcion|funcion|posibilidad)\b/, /\bpermite(n)?\b/, /\bsoporta(n)?\b/, /\badmite(n)?\b/,
  /\bcompatible\b/, /\bde golpe\b/, /\ba la vez\b/, /\bal mismo tiempo\b/, /\bmasiv[oa]s?\b/, /\ben lote\b/, /\bpor lotes\b/,
  /\blimite\b/, /\bmaximo\b/, /\bminimo\b/, /\bautomatic[oa]\b/, /\bautomaticamente\b/, /\btiene(n)? (algun|alguna)\b/,
  /\bvan a (sacar|incluir|a(n)?adir|agregar)\b/, /\bpodre\b/,
  // EN
  /\bcan (i|we|you)\b/, /\bis it possible\b/, /\bis there (a|any) (way|option)\b/, /\bdoes (it|etendo|the (app|system)) (support|allow|have)\b/,
  /\b(support|allow)s?\b/, /\bbulk\b/, /\bbatch\b/, /\bat once\b/, /\bin one go\b/, /\blimit\b/, /\bmaximum\b/, /\bautomatic(ally)?\b/,
];

/** Whether the user's text asks what the product can or cannot do (ES + EN). */
export function isCapabilityQuestion(text) {
  const t = fold(text).replace(HOW_TO, ' ');
  return CAPABILITY.some(pattern => pattern.test(t));
}

const READ_TOOL = /^(manual_|etendo_)/;

function calls(steps) {
  return (steps || []).flatMap(step => (step?.toolCalls || []).map(call => call.toolName));
}

/**
 * The `prepareStep` result for the next step: force check_roadmap, or undefined to leave the step alone.
 *
 * @param {{steps?: Array, userText?: string, tools?: object}} turn what the turn has done so far and its tools
 */
export function roadmapNudge({ steps, userText, tools, skip }) {
  if (!tools || !tools.check_roadmap || skip?.has('check_roadmap')) return undefined;
  const names = calls(steps);
  if (names.includes('check_roadmap')) return undefined;
  if (!names.some(name => READ_TOOL.test(name) && name !== 'etendo_feedback')) return undefined;
  if (!isCapabilityQuestion(userText)) return undefined;
  return { toolChoice: { type: 'tool', toolName: 'check_roadmap' } };
}
