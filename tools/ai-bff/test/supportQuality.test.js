/**
 * Flags `support-answer-quality`, `support-turn-logging` and `support-strong-model`, and the no-hand-off tickets of
 * `support-roadmap-tool` (Epic ETP-3504, 12-14): unit level, with doubles for the core and the clock.
 *
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/src/turnLog.js
 * @covers tools/ai-bff/src/server.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/roadmapTool.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ANSWER_QUALITY_RULES, CODE_SEARCH_RULES, NATIVE_SUPPORT_PROMPT, buildSystemPrompt } from '../src/systemPrompt.js';
import { createTurnLog, errorReason, summarizeToolOutput } from '../src/turnLog.js';
import { agentModelId, supportMode } from '../src/server.js';
import { escalateTools, readSupportCapabilities } from '../src/supportTool.js';
import { normalizeRoadmap } from '../src/roadmapTool.js';
import { recordRoadmapCheck, resetRoadmapChecks } from '../src/roadmapChecks.js';

const BASE = 'http://etendo/etendo/sws/support';
const HEADERS = { Cookie: '__Host-go_session=abc' };
const CHAT = '1f8fad5b-d9cb-469f-a165-70867728950e';
const native = extra => buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, ...extra });

// --- support-answer-quality: the prompt ---

test('answer quality off: the prompt is byte for byte the one without the flag; on: the rules are appended after it, nothing moves', () => {
  const off = native({});
  assert.equal(native({ answerQuality: false, codeSearch: false }), off);
  assert.doesNotMatch(off, /Answer quality/);
  const on = native({ answerQuality: true });
  assert.ok(on.startsWith(off));
  assert.equal(on, `${off}\n\n${ANSWER_QUALITY_RULES}`);
  // Both blocks, in a fixed order.
  assert.equal(native({ answerQuality: true, codeSearch: true }), `${off}\n\n${ANSWER_QUALITY_RULES}\n\n${CODE_SEARCH_RULES}`);
  // The flag only exists for native support and chat turns.
  assert.equal(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: false, answerQuality: true }), buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: false }));
  assert.equal(buildSystemPrompt({ mode: 'page-help', unifiedSupport: true, nativeSupport: true, answerQuality: true }), buildSystemPrompt({ mode: 'page-help' }));
  assert.ok(NATIVE_SUPPORT_PROMPT.length > 0);
});

test('answer quality rules: the whole message, the question in quotes, configuration checked first, no closing offer, no claims about the team', () => {
  assert.match(ANSWER_QUALITY_RULES, /Read the user's WHOLE message before answering/);
  assert.match(ANSWER_QUALITY_RULES, /Text inside quotes, or after "pregunta:"[^\n]*is the question itself/);
  assert.match(ANSWER_QUALITY_RULES, /Never say that a message was lost, cut off or empty, and never ask the user to repeat it, when its text is in the conversation/);
  assert.match(ANSWER_QUALITY_RULES, /CHECK the current configuration with the available read tools/);
  assert.match(ANSWER_QUALITY_RULES, /Never recommend something that is already done, and never contradict something you said earlier/);
  assert.match(ANSWER_QUALITY_RULES, /Answer exactly what was asked, and keep it short/);
  assert.match(ANSWER_QUALITY_RULES, /Do not add alternatives, workarounds, related features, related reports or lists the user did not ask for/);
  assert.match(ANSWER_QUALITY_RULES, /the reply right after you pass something to the team[^\n]*No "mientras tanto" tips/);
  assert.match(ANSWER_QUALITY_RULES, /end with ONE short open question/);
  assert.match(ANSWER_QUALITY_RULES, /Asked "¿Tienen un informe de flujo de caja\?"[^\n]*It does NOT list the reports that do exist/);
  assert.match(ANSWER_QUALITY_RULES, /When there is nothing relevant held back, make no offer at all: never close with a generic offer/);
  assert.match(ANSWER_QUALITY_RULES, /If the user then says yes, give that extra information, still brief/);
  assert.doesNotMatch(ANSWER_QUALITY_RULES, /Do not end every answer with an offer/);
  assert.match(ANSWER_QUALITY_RULES, /Never state facts about what the Etendo team knows, plans or is working on[^\n]*unless a tool returned it/);
});

// --- support-roadmap-tool: tickets without hand-off, richer items ---

function escalation(responses = [{ status: 200, payload: { ticket: 'EGS-1' } }]) {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const next = queue.shift() ?? { status: 500, payload: null };
    return { status: next.status, json: async () => next.payload };
  };
  resetRoadmapChecks();
  recordRoadmapCheck(CHAT, 'una idea cualquiera', 'not_found'); // suggestions need a lookup first
  return { tool: escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl, userReports: true, uiMessages: [{ role: 'user', parts: [{ type: 'text', text: 'Pásalo al equipo, por favor' }] }] }).escalate_to_person, calls };
}

test('suggestion and bug say handedToPerson false; person and system_failure results do not carry it (they do hand over)', async () => {
  for (const kind of ['suggestion', 'bug']) {
    const { tool } = escalation();
    assert.deepEqual(await tool.execute({ reason: 'x', kind }), { ok: true, alreadyEscalated: false, handedToPerson: false });
  }
  for (const kind of ['person', 'system_failure', undefined]) {
    const { tool } = escalation();
    assert.deepEqual(await tool.execute({ reason: 'x', kind }), { ok: true, alreadyEscalated: false });
  }
  assert.match(escalation().tool.description, /the chat is NOT handed to a person/);
});

test('without the roadmap flag the escalation tool is as before: no handedToPerson, no new kinds, same description', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(url); return { status: 200, json: async () => ({ ticket: 'EGS-1' }) }; };
  const tool = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl }).escalate_to_person;
  assert.deepEqual(await tool.execute({ reason: 'x', kind: 'person' }), { ok: true, alreadyEscalated: false });
  assert.doesNotMatch(tool.description, /handed|suggestion/);
});

test('an item that comes from an open change keeps its tipo "pr"; an unknown tipo is dropped; the answer says to describe it in product terms', () => {
  const out = normalizeRoadmap({
    status: 'found',
    items: [
      { tipo: 'pr', titulo: 'Financial Account Currency Picker', estado: 'en desarrollo', descripcion: 'Elegir cualquier moneda activa.' },
      { tipo: 'rara', titulo: 'Multimoneda', estado: 'en evaluación' },
      { titulo: 'Sin tipo', estado: 'planificado' },
    ],
    issues: [],
  });
  assert.deepEqual(out.items.map(i => i.tipo), ['pr', undefined, undefined]);
  assert.equal(out.items[0].estado, 'en desarrollo');
  assert.match(out.guidance, /tipo "pr" means a change for it is already being developed/);
  assert.match(out.guidance, /ya está en desarrollo una mejora para/);
  assert.match(out.guidance, /Never mention tickets, issue or pull request numbers, links, GitHub, repositories, code, teams or people/);
});

// --- support-strong-model ---

test('the model of a turn: the strong one only with the flag AND the variable; otherwise the default, with a warning when the variable is missing', () => {
  assert.equal(agentModelId({ strongModel: false, env: { SUPPORT_STRONG_MODEL: 'anthropic/claude-sonnet-5-5' }, fallback: 'kimi' }), 'kimi');
  assert.equal(agentModelId({ strongModel: true, env: { SUPPORT_STRONG_MODEL: ' anthropic/claude-sonnet-5-5 ' }, fallback: 'kimi' }), 'anthropic/claude-sonnet-5-5');
  assert.equal(agentModelId({ strongModel: true, env: { SUPPORT_STRONG_MODEL: '   ' }, fallback: 'kimi' }), 'kimi');
  assert.equal(agentModelId({ strongModel: true, env: {}, fallback: 'kimi' }), 'kimi');
});

test('the four capabilities are read as true only when the core says true, and count only on top of native', async () => {
  const read = payload => readSupportCapabilities({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: async () => ({ status: 200, json: async () => payload }) });
  const base = { unifiedSupportCopilot: true, copilotNativeSupport: true };
  assert.deepEqual((await read({ ...base, supportAnswerQuality: true, supportTurnLogging: true, supportStrongModel: true, supportCodeSearch: true })).capabilities,
    { unified: true, native: true, answerQuality: true, turnLogging: true, strongModel: true, codeSearch: true });
  assert.deepEqual((await read({ ...base, supportAnswerQuality: false, supportTurnLogging: 1, supportStrongModel: 'yes' })).capabilities, { unified: true, native: true });
  const all = { unified: true, native: true, roadmapTool: true, answerQuality: true, turnLogging: true, strongModel: true, codeSearch: true };
  assert.deepEqual(supportMode(all), all);
  assert.deepEqual(supportMode({ ...all, native: false }), { unified: true, native: false });
  assert.deepEqual(supportMode({ unified: true, native: true }), { unified: true, native: true });
});

// --- support-turn-logging ---

function clock() {
  let t = 1_000;
  return { now: () => t, advance: ms => { t += ms; } };
}

test('the turn line carries chat id, model, duration, finish reason and each tool call with its duration and outcome', async () => {
  const c = clock();
  const lines = [];
  const turn = createTurnLog({ chatId: CHAT, model: 'm-1', requestId: 'req-1', now: c.now, write: (level, msg, fields) => lines.push({ level, msg, ...fields }) });
  const tools = turn.wrapTools({
    etendo_list: { execute: async () => { c.advance(120); return { rows: [] }; } },
    etendo_get: { execute: async () => { c.advance(30); throw new Error('boom with a customer name'); } },
    check_roadmap: { execute: async () => { c.advance(200); return { status: 'found', items: [{}, {}], issues: [{}] }; } },
    search_code: { execute: async () => { c.advance(10); return { status: 'unavailable', results: [] }; } },
    escalate_to_person: { execute: async () => ({ ok: false, error: 'ticket_unavailable' }) },
    navigate_to: { description: 'browser tool, no execute' },
  });
  await tools.etendo_list.execute({ q: 'secret' }, { toolCallId: 'a' });
  await assert.rejects(() => tools.etendo_get.execute({}, { toolCallId: 'b' }));
  await tools.check_roadmap.execute({ topic: 'x' }, { toolCallId: 'c' });
  await tools.search_code.execute({ query: 'x' }, { toolCallId: 'd' });
  await tools.escalate_to_person.execute({ reason: 'secret' }, { toolCallId: 'e' });
  turn.step({ toolCalls: [{ toolName: 'navigate_to', toolCallId: 'f', input: { path: '/secret' } }, { toolName: 'etendo_list', toolCallId: 'a' }] });
  turn.step({ toolCalls: [] });
  c.advance(50);
  turn.finish({ finishReason: 'stop' });
  turn.finish({ finishReason: 'error' }); // once only

  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.equal(line.msg, 'turn');
  assert.deepEqual({ chat: line.chat_id, model: line.model, dur: line.duration_ms, reason: line.finish_reason, steps: line.steps, req: line.request_id },
    { chat: CHAT, model: 'm-1', dur: 410, reason: 'stop', steps: 2, req: 'req-1' });
  assert.deepEqual(line.tool_calls, [
    { name: 'etendo_list', durationMs: 120, ok: true },
    { name: 'etendo_get', durationMs: 30, ok: false, error_name: 'Error' },
    { name: 'check_roadmap', durationMs: 200, ok: true, status: 'found', matches: 3 },
    { name: 'search_code', durationMs: 10, ok: false, status: 'unavailable', matches: 0 },
    { name: 'escalate_to_person', durationMs: 0, ok: false, error_code: 'ticket_unavailable' },
    { name: 'navigate_to', durationMs: null, ok: null, side: 'browser' },
  ]);
  // Neither arguments, results nor error messages reach the line (only a code and a class name do).
  assert.ok(!JSON.stringify(line).match(/secret|boom|customer/));
});

test('a tool that throws still throws for the model (the log never swallows an error), and a lookup with an odd status reads unavailable', async () => {
  const turn = createTurnLog({ chatId: CHAT, model: 'm', write: () => {} });
  const tools = turn.wrapTools({ t: { execute: async () => { throw new Error('x'); } } });
  await assert.rejects(() => tools.t.execute({}), /x/);
  assert.deepEqual(summarizeToolOutput('check_roadmap', { status: 'whatever', items: 'no', issues: null }), { ok: false, status: 'unavailable', matches: 0 });
  assert.deepEqual(summarizeToolOutput('etendo_list', { isError: true }), { ok: false });
  assert.deepEqual(summarizeToolOutput('etendo_list', 'text'), { ok: true });
  assert.deepEqual(summarizeToolOutput('etendo_list', null), { ok: true });
});

test('a failed tool logs a short reason (error code, HTTP status): never a message, an argument or data', async () => {
  const text = body => ({ content: [{ type: 'text', text: JSON.stringify(body) }] });
  // The core's MCP error: an error_code in the text content of an isError result.
  assert.deepEqual(summarizeToolOutput('etendo_list', { isError: true, ...text({ error_code: 'forbidden', message: 'Cliente Acme S.L. sin acceso' }) }), { ok: false, error_code: 'forbidden' });
  assert.deepEqual(summarizeToolOutput('etendo_list', { ok: false, error: { code: 'not_found', status: 404, message: 'Acme' } }), { ok: false, error_code: 'not_found', http_status: 404 });
  assert.deepEqual(summarizeToolOutput('etendo_list', { isError: true, structuredContent: { errorCode: 'parent_required', statusCode: 400 } }), { ok: false, error_code: 'parent_required', http_status: 400 });
  // A free-text message is not a code; an out-of-range status is dropped; unparseable content gives nothing.
  assert.deepEqual(summarizeToolOutput('etendo_list', { ok: false, error: 'No tienes acceso a la ventana de Acme S.L.' }), { ok: false });
  assert.deepEqual(summarizeToolOutput('etendo_list', { isError: true, status: 99, content: [{ type: 'text', text: 'not json' }] }), { ok: false });
  assert.deepEqual(errorReason(null), {});
  // A tool that throws: class name and code only.
  const turn = createTurnLog({ chatId: CHAT, model: 'm', write: (level, msg, fields) => lines.push(fields) });
  const lines = [];
  const tools = turn.wrapTools({ etendo_list: { execute: async () => { throw Object.assign(new TypeError('secret customer'), { code: -32602 }); } } });
  await assert.rejects(() => tools.etendo_list.execute({}, { toolCallId: 'x' }));
  turn.finish({ finishReason: 'stop' });
  assert.deepEqual(lines[0].tool_calls, [{ name: 'etendo_list', durationMs: lines[0].tool_calls[0].durationMs, ok: false, error_code: '-32602', error_name: 'TypeError' }]);
  assert.ok(!JSON.stringify(lines).includes('secret'));
});
