/**
 * Flag `support-code-search`: a question about how the product BEHAVES ("what happens if…", "is the number reused",
 * "why do I get this error", "how is it calculated") must not be answered with "the manual does not say". The prompt
 * asks for a search_code call; this module ENFORCES it like roadmapNudge.js does for the roadmap: `prepareStep`
 * forces the NEXT step to be a search_code call (the model writes the query from the conversation) when the user's
 * question is a behaviour question, the turn already read the manual or the account (manual_*, etendo_*) and has not
 * called search_code. The step after it is free, so the answer is written with the result in hand (and the model may
 * search once more with other words). At most one forced step per turn: once search_code appears in the steps the
 * gate is open. Plain how-to questions are left alone: no extra latency.
 *
 * Both nudges together (`turnNudge`): a behaviour question takes the code step; any other capability question takes
 * the roadmap step. Never two forced steps in a row: the step right after a forced one is always free, so the model
 * can answer or ask for more itself. (A question that is both, "<what happens if…> and <can it be done…>", gets the code
 * step; the roadmap step is only forced if the model then keeps working and the question still reads as a capability
 * one, and never directly after the code step.)
 */
import { isCapabilityQuestion, roadmapNudge } from './roadmapNudge.js';

const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const BEHAVIOUR = [
  // ES: what happens, is it reused / recalculated / kept, how is it calculated or decided
  /\bque (pasa|ocurre|sucede|pasaria|ocurriria|sucederia)\b/, /\bque va a pasar\b/,
  /\bse (vuelve a |va a )?(re)?(utiliza|usa|usan|utilizan|reutiliza|reutilizan|reusa|calcula|recalcula|genera|asigna|bloquea|borra|elimina|actualiza|duplica|conserva|mantiene|pierde|redondea|aplica|cobra|descuenta|cierra|reabre|renumera|salta)\b/,
  /\bse vuelve a (usar|utilizar|asignar|generar|calcular)\b/, /\bcomo se (calcula|calculan|determina|asigna|genera|decide|redondea|aplica|ordena|numera|actualiza)\b/,
  /\bcuando se (calcula|genera|asigna|actualiza|recalcula|numera|bloquea|cierra)\b/,
  /\bpor que (me )?(sale|salen|aparece|aparecen|da|dan|muestra|falla|devuelve|no (me )?(deja|permite|aparece|sale|funciona|cuadra|calcula|actualiza|guarda|carga))\b/,
  /\b(de donde|por que) (sale|salen|viene|vienen)\b/, /\ba que se debe\b/, /\bque significa (el|este|ese) (error|mensaje|aviso)\b/,
  /\b(me )?(sale|aparece|da|muestra|devuelve) (el |un |este |ese )?(error|mensaje|aviso)\b/, /\bqueda(n)? (repetido|duplicado|vacio|bloqueado|huerfano)\b/,
  /\b(numero|numeracion|secuencia|codigo|saldo|importe|total|impuesto|descuento|stock|coste) .{0,40}(se (reutiliza|vuelve|salta|repite|recalcula|calcula|pierde)|cambia)\b/,
  // EN
  /\bwhat happens (if|when|to)\b/, /\bwhat will happen\b/, /\bwhy (do|does|did|is|are|am|can t|cannot|can't|won t|wont|isn t)\b/,
  /\bhow (is|are) .{0,40}(calculated|determined|assigned|generated|decided|rounded|numbered)\b/, /\b(is|are) .{0,40}(reused|recalculated|kept|lost|deleted)\b/,
  /\bwhen (is|are) .{0,40}(calculated|assigned|generated|updated)\b/, /\bwhy (do i|am i) (get|seeing)\b/,
];

/** Whether the user's text asks how the product behaves, why something happens or what happens if (ES + EN). */
export function isBehaviourQuestion(text) {
  const t = fold(text).replace(/[¿?¡!,.;:]/g, ' ').replace(/\s+/g, ' ');
  return BEHAVIOUR.some(pattern => pattern.test(t));
}

// "Can I ...?" questions that are really about a RULE of the product: whether something is allowed or blocked on a
// document or record that already exists, or in a given state. The manual often says how to do it and not what the
// product refuses (for example, which fields stay editable once a document is final), so these reach the code too.
const RULE_VERBS = [
  /\b(modific|edit|cambi|borr|elimin|anul|revert|deshac|reabr|reactiv|cancel|duplic|reutiliz|repet|sobrescrib|renombr|cerrar|cierr|contabiliz|completar)\w*\b/,
  /\b(modify|edit|change|delete|remove|void|cancel|revert|undo|reopen|reactivate|reuse|overwrite|rename|close|post|complete)\b/,
];
const STATE_WORDS = [
  /\b(ya )?(esta|estan|este|estando) (completad|contabilizad|cerrad|pagad|confirmad|anulad|procesad|bloquead|conciliad|emitid|public)\w*\b/,
  /\b(completad|contabilizad|cerrad|pagad|confirmad|anulad|procesad|bloquead|conciliad|emitid)[oa]s?\b/,
  /\b(already|is|are) (completed|posted|closed|paid|confirmed|void(ed)?|processed|locked|reconciled|issued)\b/,
];

/**
 * Whether a capability question ("can I / is it possible ...") is about a rule: an action that changes or undoes
 * something that already exists (edit, delete, cancel, reopen ...) or something in a final state (completed, posted,
 * closed ...). Those are answered by what the product refuses or allows, which is in the code, not by the roadmap.
 */
export function isRuleQuestion(text) {
  if (!isCapabilityQuestion(text)) return false;
  const t = fold(text).replace(/[¿?¡!,.;:]/g, ' ').replace(/\s+/g, ' ');
  return RULE_VERBS.some(p => p.test(t)) || STATE_WORDS.some(p => p.test(t));
}

/** Whether the user's text is one the code can settle: a behaviour question or a rule one ("can I change ... once ..."). */
export function isCodeQuestion(text) {
  return isBehaviourQuestion(text) || isRuleQuestion(text);
}

const READ_TOOL = /^(manual_|etendo_)/;

function calls(steps) {
  return (steps || []).flatMap(step => (step?.toolCalls || []).map(call => call.toolName));
}

/**
 * The `prepareStep` result for the next step: force search_code, or undefined to leave the step alone.
 *
 * @param {{steps?: Array, userText?: string, tools?: object}} turn what the turn has done so far and its tools
 */
export function codeNudge({ steps, userText, tools, skip }) {
  if (!tools || !tools.search_code || skip?.has('search_code')) return undefined;
  const names = calls(steps);
  if (names.includes('search_code')) return undefined;
  if (!names.some(name => READ_TOOL.test(name) && name !== 'etendo_feedback')) return undefined;
  if (!isCodeQuestion(userText)) return undefined;
  return { toolChoice: { type: 'tool', toolName: 'search_code' } };
}

/** The last step's tool names: a forced step is always followed by a free one. */
function lastStepCalls(steps) {
  const last = (steps || [])[(steps || []).length - 1];
  return (last?.toolCalls || []).map(call => call.toolName);
}

/** Whether the last step's search_code answered `found` (the tool answers `output`, older SDK steps `result`). */
function lastSearchFound(steps) {
  const last = (steps || [])[(steps || []).length - 1];
  return (last?.toolResults || []).some(r => r?.toolName === 'search_code' && (r.output ?? r.result)?.status === 'found');
}

/**
 * Flag `support-code-index`: with the local index the agent also has read_code, and a search excerpt is not the
 * answer (it can cut the very condition that decides it). After a search that found something, for a behaviour question
 * and while the turn has not read any code, the NEXT step is forced to be a read_code call (the model picks the
 * path and the lines from the results); afterwards every step is free. Undefined without read_code in the tool set
 * (GitHub mode), so that mode is unchanged.
 */
export function readNudge({ steps, userText, tools, skip }) {
  if (!tools || !tools.read_code || !tools.search_code || skip?.has('read_code')) return undefined;
  const names = calls(steps);
  if (names.includes('read_code') || !names.includes('search_code')) return undefined;
  if (!isCodeQuestion(userText) || !lastSearchFound(steps)) return undefined;
  return { toolChoice: { type: 'tool', toolName: 'read_code' } };
}

/**
 * `prepareStep` for both nudges, see the header. Undefined when neither applies. `skip` (a Set of tool names): the
 * lookups the SERVER already ran before the first step (preLookup.js); their nudge never fires. What is left is the
 * fallback, for a turn whose pre-lookup did not run or failed, with models that obey a forced tool choice.
 */
export function turnNudge({ steps, userText, tools, skip }) {
  const last = lastStepCalls(steps);
  if (!last.includes('check_roadmap') && !last.includes('search_code')) {
    const code = codeNudge({ steps, userText, tools, skip });
    if (code) return code;
  }
  if (last.includes('search_code')) return readNudge({ steps, userText, tools, skip });
  return roadmapNudge({ steps, userText, tools, skip });
}
