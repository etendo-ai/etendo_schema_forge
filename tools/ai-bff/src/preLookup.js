/**
 * Server-side lookups before the model's first step (Epic ETP-3504, 12-15), under the flags `support-roadmap-tool`,
 * `support-code-search` and the local code index. They replace the FORCED tool choice of roadmapNudge.js and codeNudge.js
 * as the main mechanism: a forced `tool_choice` is ignored by the stronger model (claude-sonnet-5-5 through
 * llm.etendo.software answers in plain text whatever the choice, with reasoning effort none, low or default and with
 * `thinking` disabled: it is not a thinking conflict, the route simply does not honour it), so the turns that most
 * need the lookup were the ones that skipped it.
 *
 * What happens: a deterministic gate decides from the user's text whether the turn is a capability question (needs
 * the roadmap) and/or a code question (behaviour, or a rule such as "can I change X once Y"). If so, ONE small call
 * to the base model (the cheap one) turns the conversation into the arguments of the tools: a generic roadmap topic
 * and English search terms. The server then runs check_roadmap and search_code, reads the top match with read_code,
 * and puts the results in the conversation as tool results of an assistant turn, before the model's first step.
 * The model sees them exactly as if it had called the tools itself, stays free to call any tool again, and never
 * needs to obey a forced choice. The results are input, not output: they are not part of the stream to the browser
 * (and the stream of the model's own calls is redacted as before).
 *
 * Fail-soft: a failed extraction, an unavailable tool or a timeout just means no pre-lookup for that tool, and the
 * old nudge (forced choice) remains as the fallback for it (turnNudge `skip` = what already ran).
 */

import { generateText } from 'ai';
import { AREAS } from './codeSearchTool.js';
import { isCodeQuestion } from './codeNudge.js';
import { isCapabilityQuestion } from './roadmapNudge.js';

export const PLAN_TIMEOUT_MS = 8_000;
export const LOOKUPS_TIMEOUT_MS = 15_000;
const MAX_TOPIC = 160;
const MAX_TERM = 60;
const MAX_TERMS = 4;
/** Lines read before and after the first line of the top match: a whole function fits. */
const READ_BEFORE = 12;
const READ_SPAN = 150;

/** Kill switch: AI_BFF_PRELOOKUP=off puts every turn back on the forced-choice nudges. */
export function preLookupEnabled(env = process.env) {
  return String(env.AI_BFF_PRELOOKUP || '').trim().toLowerCase() !== 'off';
}

/**
 * Which lookups this turn wants, from the user's text and the tools of the turn: `roadmap` (check_roadmap, capability
 * questions) and `code` (search_code and the read after it, behaviour and rule questions).
 */
export function classifyTurn({ text, roadmapTool = false, codeSearch = false }) {
  return {
    roadmap: roadmapTool && isCapabilityQuestion(text),
    code: codeSearch && isCodeQuestion(text),
  };
}

const PLAN_SYSTEM = [
  'You turn a support chat into the arguments of two internal lookups. Answer with ONE JSON object and nothing else.',
  '{"roadmap_topic": "...", "code_terms": ["...", "..."], "area": "..."}',
  '- roadmap_topic: the product feature or change the user asks about, in 3 to 8 generic words in Spanish (for',
  '  example "<feature> en <objeto>"). Never the user\'s whole sentence, never names, emails, amounts or company data.',
  '- code_terms: 2 to 4 distinctive technical terms in English to find the product source code that decides the answer:',
  '  prefer the exact name of a table, column, function, message or state (the product is Etendo, an ERP in the',
  '  Openbravo family: tables look like C_Invoice, FIN_Payment, M_Product; columns like DocStatus, DocumentNo,',
  '  Processed, Posted, DateAcct), else a plain English domain noun. Think of the words the code that enforces the',
  '  rule would contain (the check, the state, the message), not the words of the question. Never names or personal data.',
  `- area: one of ${AREAS.join(', ')}, or "none".`,
  'Use the previous messages only to resolve what the last user message refers to.',
].join('\n');

const clip = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The last few text messages of the chat, for a follow-up ("and if it is already posted?"): text parts only. */
export function conversationExcerpt(uiMessages = [], { max = 4, chars = 500 } = {}) {
  return uiMessages
    .filter(m => m?.role === 'user' || m?.role === 'assistant')
    .map(m => ({ role: m.role, text: clip((m.parts || []).filter(p => p?.type === 'text').map(p => p.text).join(' '), chars) }))
    .filter(m => m.text)
    .slice(-max);
}

/** The model's JSON, tolerant of a code fence or a sentence around it. */
export function parsePlan(raw) {
  const match = String(raw || '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  let data;
  try { data = JSON.parse(match[0]); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const terms = (Array.isArray(data.code_terms) ? data.code_terms : [])
    .filter(t => typeof t === 'string').map(t => clip(t, MAX_TERM)).filter(t => t.length >= 2).slice(0, MAX_TERMS);
  const area = AREAS.includes(data.area) ? data.area : undefined;
  const topic = typeof data.roadmap_topic === 'string' ? clip(data.roadmap_topic, MAX_TOPIC) : '';
  return { topic: topic.length >= 2 ? topic : '', terms, area };
}

/**
 * One cheap model call: the roadmap topic and the code terms of this turn. `generate(prompt)` returns the text.
 * Never rejects (null on any failure).
 */
export async function planLookups({ generate, uiMessages, text }) {
  try {
    const history = conversationExcerpt(uiMessages);
    const prompt = `${history.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text}`).join('\n')}\n\nLast user message: ${clip(text, 800)}`.trim();
    return parsePlan(await generate({ system: PLAN_SYSTEM, prompt }));
  } catch {
    return null;
  }
}

/** The `generate` of {@link planLookups} on the AI SDK: no tools, no reasoning, short and deterministic. */
export function sdkGenerate({ model, timeoutMs = PLAN_TIMEOUT_MS, generateImpl = generateText }) {
  return async ({ system, prompt }) => {
    const result = await generateImpl({
      model,
      system,
      prompt,
      maxOutputTokens: 220,
      temperature: 0,
      maxRetries: 0,
      providerOptions: { openaiCompatible: { reasoningEffort: 'none' } },
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
    return result.text;
  };
}

const firstLine = lines => {
  const n = Number(String(lines || '').split(/[-,]/)[0]);
  return Number.isInteger(n) && n > 0 ? n : 1;
};

async function execTool(tools, name, input, id, tick) {
  const tool = tools?.[name];
  if (!tool || typeof tool.execute !== 'function') return null;
  try {
    const output = await tool.execute(input, { toolCallId: id, messages: [] });
    tick?.({ tool: name, status: output?.status });
    return { name, id, input, output };
  } catch {
    tick?.({ tool: name, status: 'error' });
    return null;
  }
}

/**
 * Run the lookups of `wants` with the plan's arguments and return the assistant and tool messages to put after the
 * conversation, and `ran`: the tools that produced a result (their nudge is skipped). No plan, no tool or a failure:
 * that lookup is simply absent.
 */
export async function runPreLookups({ plan, wants, tools, onLookup }) {
  const calls = [];
  const deadline = new Promise(resolve => setTimeout(() => resolve('timeout'), LOOKUPS_TIMEOUT_MS).unref?.());
  const work = (async () => {
    const jobs = [];
    if (plan && wants.roadmap && plan.topic) jobs.push(execTool(tools, 'check_roadmap', { topic: plan.topic }, 'pre_roadmap', onLookup));
    let search = null;
    if (plan && wants.code && plan.terms.length) {
      search = await execTool(tools, 'search_code', { terms: plan.terms, ...(plan.area ? { area: plan.area } : {}) }, 'pre_search', onLookup);
    }
    // The first match is read around its first line: an excerpt can cut the very condition that decides.
    let read = null;
    const top = search?.output?.status === 'found' ? search.output.results?.[0] : null;
    if (top?.path && tools?.read_code) {
      const from = Math.max(1, firstLine(top.lines) - READ_BEFORE);
      read = await execTool(tools, 'read_code', { path: top.path, from, to: from + READ_SPAN }, 'pre_read', onLookup);
    }
    const roadmap = (await Promise.all(jobs))[0] || null;
    return [roadmap, search, read].filter(Boolean);
  })();
  const done = await Promise.race([work, deadline]);
  if (Array.isArray(done)) calls.push(...done);
  return { messages: toMessages(calls), ran: new Set(calls.map(c => c.name)), calls: calls.map(c => ({ name: c.name, status: c.output?.status })) };
}

/** The lookups as a model-visible tool exchange: one assistant message with the calls, one tool message with the results. */
export function toMessages(calls) {
  if (!calls.length) return [];
  return [
    { role: 'assistant', content: calls.map(c => ({ type: 'tool-call', toolCallId: c.id, toolName: c.name, input: c.input })) },
    { role: 'tool', content: calls.map(c => ({ type: 'tool-result', toolCallId: c.id, toolName: c.name, output: { type: 'json', value: c.output ?? null } })) },
  ];
}
