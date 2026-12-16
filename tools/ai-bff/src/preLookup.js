/**
 * Server-side roadmap lookup before the model's first step (Epic ETP-3504, 12-15), under the flag `support-roadmap-tool`. It
 * replaces the FORCED tool choice of roadmapNudge.js as the main mechanism: a forced `tool_choice` is ignored by the stronger
 * model (claude-sonnet-5-5 through llm.etendo.software answers in plain text whatever the choice, with reasoning effort
 * none, low or default and with `thinking` disabled: it is not a thinking conflict, the route does not honour it).
 *
 * What happens: a deterministic gate decides from the user's text whether the turn is a capability question. If so, ONE
 * small call to the base model (the cheap one) turns the conversation into a generic roadmap topic, the server runs
 * check_roadmap and puts the result in the conversation as the tool result of an assistant turn, before the model's first
 * step. The model sees it as if it had called the tool itself and stays free to call any tool again. The result is
 * input, not output: it is not part of the stream to the browser.
 *
 * The CODE is deliberately not looked up here: it is an escalation step the base model asks for with `consult_code`
 * when the manual and the app data do not settle the question (consultCode.js). Fail-soft: a failed extraction, an
 * unavailable tool or a timeout means no pre-lookup, and the old nudge remains as the fallback (turnNudge `skip`).
 */

import { generateText } from 'ai';
import { isCapabilityQuestion } from './roadmapNudge.js';

export const PLAN_TIMEOUT_MS = 8_000;
export const LOOKUPS_TIMEOUT_MS = 15_000;
const MAX_TOPIC = 160;

/** Kill switch: AI_BFF_PRELOOKUP=off puts every turn back on the forced-choice nudges. */
export function preLookupEnabled(env = process.env) {
  return String(env.AI_BFF_PRELOOKUP || '').trim().toLowerCase() !== 'off';
}

/** Whether this turn wants the roadmap lookup (check_roadmap): a capability question, with the flag. */
export function classifyTurn({ text, roadmapTool = false }) {
  return { roadmap: roadmapTool && isCapabilityQuestion(text) };
}

const PLAN_SYSTEM = [
  'You turn a support chat into the argument of an internal lookup. Answer with ONE JSON object and nothing else.',
  '{"roadmap_topic": "..."}',
  '- roadmap_topic: the product feature or change the user asks about, in 3 to 8 generic words in Spanish (for',
  '  example "<feature> en <objeto>"). Never the user\'s whole sentence, never names, emails, amounts or company data.',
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
  const topic = typeof data.roadmap_topic === 'string' ? clip(data.roadmap_topic, MAX_TOPIC) : '';
  return { topic: topic.length >= 2 ? topic : '' };
}

/**
 * One cheap model call: the roadmap topic of this turn. `generate(prompt)` returns the text.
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
 * Run the roadmap lookup of `wants` with the plan's topic and return the assistant and tool messages to put after the
 * conversation, and `ran`: the tools that produced a result (their nudge is skipped). No plan, no tool or a failure:
 * the lookup is simply absent.
 */
export async function runPreLookups({ plan, wants, tools, onLookup }) {
  const calls = [];
  const deadline = new Promise(resolve => setTimeout(() => resolve('timeout'), LOOKUPS_TIMEOUT_MS).unref?.());
  const work = (async () => {
    if (!(plan && wants.roadmap && plan.topic)) return [];
    const roadmap = await execTool(tools, 'check_roadmap', { topic: plan.topic }, 'pre_roadmap', onLookup);
    return roadmap ? [roadmap] : [];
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
