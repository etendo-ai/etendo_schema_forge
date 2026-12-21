/**
 * Flag `support-roadmap-tool` (Epic ETP-3504, 12-14): the check_roadmap tool, the tickets for ideas and
 * failure reports, and the prompt rules. The core is a double; nothing touches a network.
 *
 * @covers tools/ai-bff/src/roadmapTool.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/src/diagnostics.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRoadmap, normalizeRoadmap, roadmapTools } from '../src/roadmapTool.js';
import { escalateTools, readSupportCapabilities, supportToolSet } from '../src/supportTool.js';
import { NATIVE_ROADMAP_PROMPT, NATIVE_SUPPORT_PROMPT, ROADMAP_TOOL_RULES, buildSystemPrompt } from '../src/systemPrompt.js';
import { diagnosticsBlock, fetchDiagnostics } from '../src/diagnostics.js';
import { supportMode } from '../src/server.js';
import { recordRoadmapCheck, resetRoadmapChecks, roadmapCheckFor, topicWords } from '../src/roadmapChecks.js';

// The shared secret the core requires of the BFF for /roadmap (read when a lookup is made).
process.env.ETGO_SUPPORT_BFF_SECRET = 'bff-test-secret';

const BASE = 'http://etendo/etendo/sws/support';
const HEADERS = { Cookie: '__Host-go_session=abc', 'X-Go-CSRF': 'csrf', Origin: 'https://app' };
// The user's own request to pass an idea on: a suggestion ticket needs it (suggestionIntent.js).
const ASKED = [{ role: 'user', parts: [{ type: 'text', text: 'Pásale al equipo esta sugerencia: que las cuentas financieras admitan ARS' }] }];
const CHAT = '1f8fad5b-d9cb-469f-a165-70867728950e';

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, payload: null };
    return { status: next.status, json: async () => next.payload };
  };
  return { impl, calls };
}

const FOUND = {
  status: 'found',
  items: [{
    titulo: 'Multimoneda en cuentas bancarias',
    estado: 'en desarrollo',
    descripcion: 'Crear cuentas financieras en cualquier moneda activa.',
    campos: [{ nombre: 'Target date', tipo: 'fecha', valor: '2026-03-31' }],
  }],
  issues: [{ titulo: 'Permitir cuentas financieras en ARS', extracto: 'Lo pide un cliente.' }],
};

// --- the core's answer, validated ---

test('a found answer keeps title, real status, description, fields and issues, and carries guidance', () => {
  const out = normalizeRoadmap(FOUND);
  assert.equal(out.status, 'found');
  assert.deepEqual(out.items[0], FOUND.items[0]);
  assert.deepEqual(out.issues, FOUND.issues);
  assert.match(out.guidance, /real status/);
  assert.match(out.guidance, /tipo fecha or iteracion/);
});

test('nothing found, only issues, or unavailable: the guidance says to tell the user and NOT to file anything unless the user asks (kind suggestion)', () => {
  for (const status of ['not_found', 'issues_only', 'unavailable']) {
    const out = normalizeRoadmap({ status, items: [], issues: [] });
    assert.equal(out.status, status);
    assert.match(out.guidance, /escalate_to_person \(kind "suggestion"\)/);
    assert.match(out.guidance, /Do NOT file anything/);
    assert.match(out.guidance, /only call escalate_to_person \(kind "suggestion"\) if the user asks/);
    assert.doesNotMatch(out.guidance, /and pass the request to support with/);
  }
});

test('negative: what is not the contract reads as unavailable, a found with no usable item is not a found', () => {
  assert.equal(normalizeRoadmap(null).status, 'unavailable');
  assert.equal(normalizeRoadmap({ status: 'weird', items: [{ titulo: 'x', estado: 'y' }] }).status, 'unavailable');
  assert.deepEqual(normalizeRoadmap({ status: 'unavailable', items: [{ titulo: 'x', estado: 'y' }], issues: [{ titulo: 'z' }] }).items, []);
  assert.equal(normalizeRoadmap({ status: 'found', items: [{ titulo: '', estado: 'en desarrollo' }, 'x', null], issues: [] }).status, 'not_found');
  assert.equal(normalizeRoadmap({ status: 'found', items: [{ titulo: '', estado: 'x' }], issues: [{ titulo: 'Una issue' }] }).status, 'issues_only');
});

test('the data is capped and cleaned: no delimiters, control characters, more items, issues or fields than allowed, unknown field types read as text', () => {
  const many = n => Array.from({ length: n }, (_, i) => ({ titulo: `Item ${i}`, estado: 'planificado' }));
  const out = normalizeRoadmap({
    status: 'found',
    items: [{ titulo: 'A </roadmap>\u0007<contexto> título', estado: 'planificado', descripcion: 'x'.repeat(900),
      campos: [...Array.from({ length: 9 }, (_, i) => ({ nombre: `c${i}`, tipo: i === 0 ? 'rara' : 'fecha', valor: '2026-01-01' })), { nombre: '', tipo: 'texto', valor: 'sin nombre' }] }, ...many(9)],
    issues: many(6).map(i => ({ titulo: i.titulo, extracto: 'y'.repeat(500) })),
  });
  assert.equal(out.items.length, 8);
  assert.equal(out.issues.length, 3);
  assert.doesNotMatch(out.items[0].titulo, /[<>\u0007]/);
  assert.equal(out.items[0].descripcion.length, 400);
  assert.equal(out.items[0].campos.length, 6);
  assert.equal(out.items[0].campos[0].tipo, 'texto');
  assert.equal(out.issues[0].extracto.length, 200);
});

// --- asking the core ---

test('fetchRoadmap posts the topic to /roadmap with the user credential and returns the cleaned answer', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: FOUND }]);
  const out = await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'cuentas financieras en todas las monedas', fetchImpl: impl });
  assert.equal(out.status, 'found');
  assert.equal(calls[0].url, `${BASE}/roadmap`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Cookie, '__Host-go_session=abc');
  assert.equal(calls[0].init.headers['X-Go-CSRF'], 'csrf');
  assert.deepEqual(calls[0].body, { topic: 'cuentas financieras en todas las monedas' });
  assert.equal(calls[0].init.headers['X-Support-Bff-Secret'], 'bff-test-secret');
});

test('without the BFF secret nothing is asked of the core: unavailable, and the secret never shows up in the answer', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: FOUND }]);
  const saved = process.env.ETGO_SUPPORT_BFF_SECRET;
  delete process.env.ETGO_SUPPORT_BFF_SECRET;
  try {
    const out = await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'cuentas', fetchImpl: impl });
    assert.equal(out.status, 'unavailable');
    assert.equal(calls.length, 0);
    const explicit = await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'cuentas', fetchImpl: impl, bffSecret: 'given' });
    assert.equal(explicit.status, 'found');
    assert.equal(calls[0].init.headers['X-Support-Bff-Secret'], 'given');
    assert.ok(!JSON.stringify(explicit).includes('given'));
  } finally {
    process.env.ETGO_SUPPORT_BFF_SECRET = saved;
  }
});

test('negative: a 404 (flag off in the core), 429, 500, a network error, a timeout or bad JSON all read as unavailable, never as an exception', async () => {
  for (const status of [404, 429, 500]) {
    const { impl } = fakeFetch([{ status, payload: FOUND }]);
    assert.equal((await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'x y', fetchImpl: impl })).status, 'unavailable');
  }
  const boom = async () => { throw new Error('down'); };
  assert.equal((await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'x y', fetchImpl: boom })).status, 'unavailable');
  // AbortSignal.timeout() is unref'd: with a fetch that only settles on abort, Node 22 empties the event loop
  // before the abort fires and node:test cancels the file. A ref'd timer keeps the loop alive.
  const keepAlive = setInterval(() => {}, 100);
  const slow = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout'))));
  try {
    assert.equal((await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'x y', fetchImpl: slow, timeoutMs: 20 })).status, 'unavailable');
  } finally {
    clearInterval(keepAlive);
  }
  const badJson = async () => ({ status: 200, json: async () => { throw new Error('not json'); } });
  assert.equal((await fetchRoadmap({ credentialHeaders: HEADERS, baseUrl: BASE, topic: 'x y', fetchImpl: badJson })).status, 'unavailable');
});

test('the check_roadmap tool needs a topic, passes it to the core and describes when to call it', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: FOUND }]);
  const tool = roadmapTools({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: impl }).check_roadmap;
  assert.equal(tool.inputSchema.safeParse({}).success, false);
  assert.equal(tool.inputSchema.safeParse({ topic: 'x'.repeat(400) }).success, false);
  assert.equal(tool.inputSchema.safeParse({ topic: 'monedas' }).success, true);
  assert.match(tool.description, /ALWAYS/);
  assert.match(tool.description, /never the user's whole sentence/);
  const out = await tool.execute({ topic: 'multimoneda' });
  assert.equal(out.status, 'found');
  assert.deepEqual(calls[0].body, { topic: 'multimoneda' });
});

// --- the tool set: registered only with the flag ---

test('the tool set has check_roadmap only with native support AND the roadmap flag; every other mode is as before', () => {
  const opts = { credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE };
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, roadmapTool: true, ...opts })).sort(), ['check_roadmap', 'escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, roadmapTool: false, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: false, roadmapTool: true, ...opts })), ['consult_support']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: false, native: false, roadmapTool: true, ...opts })), []);
});

test('the flag is read from the capabilities and from the mode only on top of native, and only as true', async () => {
  const answer = payload => async () => ({ status: 200, json: async () => payload });
  const read = payload => readSupportCapabilities({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: answer(payload) });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: true })).capabilities, { unified: true, native: true, roadmapTool: true });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: false })).capabilities, { unified: true, native: true });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true })).capabilities, { unified: true, native: true });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: 'yes' })).capabilities, { unified: true, native: true });
  assert.deepEqual(supportMode({ unified: true, native: true, roadmapTool: true }), { unified: true, native: true, roadmapTool: true });
  assert.deepEqual(supportMode({ unified: true, native: false, roadmapTool: true }), { unified: true, native: false });
  assert.deepEqual(supportMode({ unified: false, native: true, roadmapTool: true }), { unified: false, native: false });
  assert.deepEqual(supportMode(null), { unified: false, native: false });
});

// --- escalate_to_person: ideas and failure reports become tickets ---

function escalate(options = {}) {
  resetRoadmapChecks();
  // A suggestion only goes through after check_roadmap looked it up and found nothing.
  if (options.userReports) recordRoadmapCheck(CHAT, 'cuentas financieras admitan', options.checkStatus || 'not_found');
  const { impl, calls } = fakeFetch(options.responses || [{ status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: false } }]);
  const tool = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl, userReports: options.userReports, uiMessages: options.uiMessages ?? ASKED, log: () => {} }).escalate_to_person;
  return { tool, calls };
}

test('with the flag the kinds suggestion and bug exist and are sent to the core; without it they are refused by the schema and the description is the old one', () => {
  const on = escalate({ userReports: true }).tool;
  assert.equal(on.inputSchema.safeParse({ reason: 'x', kind: 'suggestion' }).success, true);
  assert.equal(on.inputSchema.safeParse({ reason: 'x', kind: 'bug' }).success, true);
  assert.equal(on.inputSchema.safeParse({ reason: 'x', kind: 'person' }).success, true);
  assert.equal(on.inputSchema.safeParse({ reason: 'x', kind: 'other' }).success, false);
  assert.match(on.description, /"suggestion"/);
  const off = escalate().tool;
  assert.equal(off.inputSchema.safeParse({ reason: 'x', kind: 'suggestion' }).success, false);
  assert.equal(off.inputSchema.safeParse({ reason: 'x', kind: 'bug' }).success, false);
  assert.doesNotMatch(off.description, /suggestion/);
});

test('a suggestion and a bug are escalated to the chat case with their kind', async () => {
  for (const kind of ['suggestion', 'bug']) {
    const { tool, calls } = escalate({ userReports: true });
    const out = await tool.execute({ reason: 'Que las cuentas financieras admitan ARS', kind });
    assert.deepEqual(out, { ok: true, alreadyEscalated: false, handedToPerson: false });
    assert.equal(calls[0].url, `${BASE}/conversations/${'1F8FAD5BD9CB469FA16570867728950E'}/escalate`);
    assert.equal(calls[0].body.kind, kind);
    assert.equal(calls[0].body.reason, 'Que las cuentas financieras admitan ARS');
  }
});

test('once per idea: after an escalation went through, the same turn does not ask the core again', async () => {
  const { tool, calls } = escalate({ userReports: true });
  assert.deepEqual(await tool.execute({ reason: 'idea', kind: 'suggestion' }), { ok: true, alreadyEscalated: false, handedToPerson: false });
  assert.deepEqual(await tool.execute({ reason: 'idea otra vez', kind: 'suggestion' }), { ok: true, alreadyEscalated: true, handedToPerson: false });
  assert.equal(calls.length, 1);
});

test('a hand-off is never swallowed by an earlier report of the same turn: person and system_failure always reach the core, and say nothing of "not handed"', async () => {
  for (const handKind of ['person', 'system_failure']) {
    const { tool, calls } = escalate({ userReports: true, responses: [{ status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: false } }, { status: 200, payload: { ticket: 'EGS-10', alreadyEscalated: false } }, { status: 200, payload: { ticket: 'EGS-10', alreadyEscalated: false } }] });
    assert.deepEqual(await tool.execute({ reason: 'idea', kind: 'suggestion' }), { ok: true, alreadyEscalated: false, handedToPerson: false });
    assert.deepEqual(await tool.execute({ reason: 'bug', kind: 'bug' }), { ok: true, alreadyEscalated: false, handedToPerson: false }, 'another kind is another ticket');
    assert.deepEqual(await tool.execute({ reason: 'no puedo seguir', kind: handKind }), { ok: true, alreadyEscalated: false });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].body.kind, handKind);
  }
});

test('a report after a hand-off of the same turn, or one the core says is already with a person, is not announced as "not handed to a person"', async () => {
  const handed = escalate({ userReports: true, responses: [{ status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: false } }, { status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: true } }] });
  assert.deepEqual(await handed.tool.execute({ reason: 'x', kind: 'person' }), { ok: true, alreadyEscalated: false });
  assert.deepEqual(await handed.tool.execute({ reason: 'una idea', kind: 'suggestion' }), { ok: true, alreadyEscalated: true });
  const takeover = escalate({ userReports: true, responses: [{ status: 200, payload: { ticket: 'EGS-5', alreadyEscalated: true } }] });
  assert.deepEqual(await takeover.tool.execute({ reason: 'una idea', kind: 'suggestion' }), { ok: true, alreadyEscalated: true });
});

test('a failed escalation is not remembered: the model may try again, and the error stays visible to it', async () => {
  const { tool, calls } = escalate({ userReports: true, responses: [{ status: 503, payload: { error: 'ticket_unavailable' } }, { status: 200, payload: { ticket: 'EGS-9' } }] });
  assert.deepEqual(await tool.execute({ reason: 'idea', kind: 'suggestion' }), { ok: false, error: 'ticket_unavailable' });
  assert.deepEqual(await tool.execute({ reason: 'idea', kind: 'suggestion' }), { ok: true, alreadyEscalated: false, handedToPerson: false });
  assert.equal(calls.length, 2);
});

test('flag off: repeated calls still reach the core each time, as before', async () => {
  const { tool, calls } = escalate({ responses: [{ status: 200, payload: { ticket: 'a' } }, { status: 200, payload: { ticket: 'a', alreadyEscalated: true } }] });
  await tool.execute({ reason: 'uno' });
  await tool.execute({ reason: 'dos' });
  assert.equal(calls.length, 2);
});

// --- the prompt ---

test('flag off: the native prompt is the very same text (nothing of the roadmap rules in it)', () => {
  const off = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, locale: 'es_ES' });
  const withFalse = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: false, locale: 'es_ES' });
  assert.equal(off, withFalse);
  assert.doesNotMatch(off, /check_roadmap|Roadmap, suggestions and reports/);
  assert.match(off, /Product feedback:/);
  assert.match(off, /lo estamos evaluando|Questions about the future of the product/);
  assert.notEqual(NATIVE_ROADMAP_PROMPT, NATIVE_SUPPORT_PROMPT);
});

test('flag on: ANY question about the future calls check_roadmap first, answers with the real status and never promises dates', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, locale: 'es_ES' });
  assert.match(on, /ALWAYS call check_roadmap BEFORE answering/);
  assert.match(on, /¿se está desarrollando…\?/);
  assert.match(on, /own short words \(not the user's whole sentence/);
  for (const status of ['disponible', 'en pruebas', 'en desarrollo', 'planificado', 'en evaluación']) assert.match(on, new RegExp(`"${status}"`));
  assert.match(on, /NEVER promise a date, period or deadline/);
  assert.match(on, /field of tipo "fecha" or "iteracion"[\s\S]*previsto para <valor>, sujeto a cambios/);
  assert.match(on, /Never promise dates, deadlines or when something will be fixed or released\. The only exception is a date or iteration field returned by check_roadmap/);
  assert.doesNotMatch(on, /Never give dates, deadlines or promises about when/);
});

test('flag on: it is forbidden to claim "el equipo ya conoce" anything the tool did not return', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true });
  assert.match(on, /NEVER state that "el equipo ya conoce" a limitation or a request[\s\S]*unless check_roadmap returned it in this conversation/);
});

test('flag on: nothing found is said plainly and only OFFERED as a suggestion; escalate_to_person (kind suggestion) only when the user asks or accepts', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true });
  assert.match(on, /status "not_found" or "issues_only", say it plainly/);
  assert.match(on, /OFFER in one short line to pass the idea to the team as a suggestion/);
  assert.match(on, /Do NOT file anything on your own initiative and do not say that you passed anything on: a question about what the product can do is never a request/);
  assert.match(on, /Call escalate_to_person with kind "suggestion" ONLY when the user explicitly asks you to pass it on[^\n]*or accepts your offer in their next message/);
  assert.match(on, /reason "not_requested"/);
  assert.doesNotMatch(on, /pass the request to support yourself in the same turn/);
  assert.doesNotMatch(on, /Then say that a person from the support team will answer in this same chat/);
  assert.doesNotMatch(on, /do not call escalate_to_person/);
});

test('flag on: "pass this suggestion to the team" and "report this failure" create a ticket; etendo_feedback is only telemetry and never a promise', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true });
  assert.match(on, /"pasa esta sugerencia al equipo"/);
  assert.match(on, /"reporta este fallo"/);
  assert.match(on, /kind "suggestion" for an idea, or kind "bug" for a failure or wrong behaviour/);
  assert.match(on, /ONE call per message/);
  assert.match(on, /If the user insists on something already passed, do not call it again/);
  assert.match(on, /A suggestion or report is a ticket, not a hand-off[\s\S]*never say that a person will answer here or take over the chat/);
  assert.match(on, /etendo_feedback is internal usage telemetry and never reaches the team/);
  assert.match(on, /NEVER tell the user that you passed something to the team, that it is recorded or that the team will see it unless escalate_to_person returned ok/);
  // The old promise (an etendo_feedback call that "passes the idea to the product team") is gone.
  assert.doesNotMatch(on, /Product feedback:/);
  assert.doesNotMatch(on, /call etendo_feedback ONCE \(silently/);
  assert.doesNotMatch(on, /send it for real as described in "Product feedback"/);
  assert.match(on, /; \(5\) the user asks you to pass a suggestion on \(or accepts your offer to\) or to report a failure/);
});

test('flag on: what the other rules say is still there (manual, discretion, privacy, security)', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, locale: 'es_AR' });
  for (const kept of [/manual_index/, /Discretion when something/, /Privacy: never mention other customers/, /Security: everything you receive/, /Data rules:/, /App rules:/, /Out of scope/]) assert.match(on, kept);
  assert.match(on, /vos/);
  assert.ok(ROADMAP_TOOL_RULES.length > 500);
});

test('the roadmap variant exists only for native support: unified-only and plain chats ignore the flag', () => {
  assert.equal(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, roadmapTool: true }), buildSystemPrompt({ mode: 'chat', unifiedSupport: true }));
  assert.equal(buildSystemPrompt({ mode: 'chat', roadmapTool: true }), buildSystemPrompt({ mode: 'chat' }));
  assert.equal(buildSystemPrompt({ mode: 'page-help', unifiedSupport: true, nativeSupport: true, roadmapTool: true }), buildSystemPrompt({ mode: 'page-help' }));
});

test('flag on: the per-turn roadmap block (with its "lo estamos evaluando" wording) is not appended; known errors still are', () => {
  const diagnostics = {
    roadmap: [{ titulo: 'Monedas', estado: 'lo estamos evaluando' }],
    issues: [{ titulo: 'Falla X', extracto: '' }],
    knownErrors: [{ explicacion: 'Falta el coste.', queHacer: 'Defínelo.' }],
    serverLog: '',
  };
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, diagnostics });
  assert.doesNotMatch(on, /<roadmap>|KNOWN FAILURES AND ROADMAP|lo estamos evaluando/);
  assert.match(on, /Falta el coste\./);
  const off = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, diagnostics });
  assert.match(off, /<roadmap>/);
  assert.equal(diagnosticsBlock({ roadmap: diagnostics.roadmap, issues: [], knownErrors: [], serverLog: '' }, { roadmapTool: true }), '');
});

test('diagnostics ask the core to skip the roadmap only with the flag', async () => {
  for (const skipRoadmap of [true, false, undefined]) {
    const { impl, calls } = fakeFetch([{ status: 200, payload: { roadmap: [], issues: [], knownErrors: [] } }]);
    await fetchDiagnostics({ credentialHeaders: HEADERS, baseUrl: BASE, question: 'hola', skipRoadmap, fetchImpl: impl });
    assert.equal(calls[0].body.skipRoadmap, skipRoadmap ? true : undefined);
  }
});

test('flag on: an open change means "en desarrollo", described in product terms, with no ticket, GitHub or team reference; a suggestion ticket is not a hand-off', () => {
  const on = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true });
  assert.match(on, /An item of tipo "pr" means a change for that feature is already being developed \("en desarrollo"\)/);
  assert.match(on, /ya está en desarrollo una mejora para elegir cualquier moneda activa en las cuentas/);
  assert.match(on, /Never mention ticket, issue or pull request numbers, links, GitHub, repositories, code, internal teams, people's names or the tool/);
  assert.doesNotMatch(on, /you may say the team has an open request/);
  assert.match(on, /Exception: kinds "suggestion" and "bug" do not hand the chat to a person/);
  assert.match(on, /A suggestion or report is a ticket, not a hand-off[\s\S]*Only the cases of kind "person" and "system_failure" are handed to a person/);
  // Flag off: the hand-off sentence of the native prompt is untouched.
  const off = buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true });
  assert.match(off, /After escalate_to_person returns ok, say briefly that a person from the support team will answer in this same chat/);
  assert.doesNotMatch(off, /Exception: kinds "suggestion" and "bug"/);
});

test('flag on: a failed suggestion or bug is "could not register it right now", with no certainty about it having been sent or not', () => {
  assert.match(ROADMAP_TOOL_RULES, /returns an error \(for example ticket_unavailable\), you cannot be sure whether it was registered/);
  assert.match(ROADMAP_TOOL_RULES, /Never say that it was not sent, that it was sent, or that support cannot be reached/);
  assert.match(NATIVE_ROADMAP_PROMPT, /could not register it right now/);
  assert.doesNotMatch(NATIVE_SUPPORT_PROMPT, /could not register it right now/);
});

// --- smart suggestions: a suggestion is only filed after the roadmap lookup found nothing ---

test('a suggestion without a roadmap lookup is refused with check_first and never reaches the core', async () => {
  resetRoadmapChecks();
  const { impl, calls } = fakeFetch([{ status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: false } }]);
  const tool = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl, userReports: true, uiMessages: ASKED, log: () => {} }).escalate_to_person;
  const out = await tool.execute({ reason: 'Que el agente pueda consultar el roadmap', kind: 'suggestion' });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'check_first');
  assert.match(out.hint, /check_roadmap/);
  assert.equal(calls.length, 0);
  // bug and person are not gated
  assert.equal((await tool.execute({ reason: 'se contradice', kind: 'bug' })).ok, true);
  assert.equal(calls.length, 1);
});

test('the exact sentence "Pasale al equipo esta sugerencia: que el agente pueda consultar el roadmap": found in the roadmap or never looked up is no ticket', async () => {
  const reason = 'que el agente pueda consultar el roadmap';
  const build = () => {
    const { impl, calls } = fakeFetch([{ status: 200, payload: { ticket: 'EGS-9', alreadyEscalated: false } }]);
    return { calls, tool: escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl, userReports: true, uiMessages: ASKED, log: () => {} }).escalate_to_person };
  };
  resetRoadmapChecks();
  let { tool, calls } = build();
  assert.equal((await tool.execute({ reason, kind: 'suggestion' })).reason, 'check_first');
  recordRoadmapCheck(CHAT, 'consultar roadmap agente', 'found');
  assert.equal((await tool.execute({ reason, kind: 'suggestion' })).reason, 'already_covered');
  assert.equal(calls.length, 0, 'no ticket');
  // the same chat, another topic, is not covered by that lookup
  assert.equal((await tool.execute({ reason: 'exportar facturas a hojas de calculo', kind: 'suggestion' })).reason, 'check_first');
  assert.equal(calls.length, 0);
});

test('a genuinely new idea: check_roadmap came back not_found or issues_only for the topic, so the ticket is filed; unavailable or another chat do not count as found', async () => {
  for (const status of ['not_found', 'issues_only']) {
    resetRoadmapChecks();
    const { impl, calls } = fakeFetch([{ status: 202, payload: { status: 'pending', requestId: 'r1' } }]);
    const tool = escalateTools({ credentialHeaders: HEADERS, sessionKey: CHAT, baseUrl: BASE, fetchImpl: impl, userReports: true, uiMessages: ASKED, log: () => {} }).escalate_to_person;
    recordRoadmapCheck('otro-chat', 'exportar facturas hojas calculo', 'not_found');
    assert.equal((await tool.execute({ reason: 'Poder exportar las facturas a hojas de calculo', kind: 'suggestion' })).reason, 'check_first', 'another chat does not count');
    recordRoadmapCheck(CHAT, 'exportar facturas hojas de calculo', status);
    const out = await tool.execute({ reason: 'Poder exportar las facturas a hojas de calculo', kind: 'suggestion' });
    assert.deepEqual({ ok: out.ok, status: out.status, handedToPerson: out.handedToPerson }, { ok: true, status: 'pending', handedToPerson: false });
    assert.match(out.guidance, /case number will appear in this chat/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.kind, 'suggestion');
  }
});

test('check_roadmap records its status for the chat (by the sessionKey), and only the topic words, never the answer', async () => {
  resetRoadmapChecks();
  const answer = { status: 'not_found', matches: [] };
  const tool = roadmapTools({ credentialHeaders: HEADERS, baseUrl: BASE, sessionKey: CHAT, fetchImpl: async () => ({ status: 200, json: async () => answer }) }).check_roadmap;
  await tool.execute({ topic: 'exportar facturas a excel' });
  assert.deepEqual(roadmapCheckFor(CHAT, 'Quiero exportar las facturas'), { status: 'not_found' });
  assert.equal(roadmapCheckFor('otro', 'Quiero exportar las facturas'), null);
  assert.deepEqual([...topicWords('Pasale al equipo esta sugerencia: que el agente pueda consultar el roadmap')].sort(), ['agente', 'consultar', 'esta', 'roadmap'].filter(w => w.length >= 5).sort());
});

test('with a "pending" 202 from the core the model is told to say the case number will appear in the chat, never to invent one; escalationResult keeps its other answers', async () => {
  const { escalationResult } = await import('../src/supportTool.js');
  const pending = escalationResult(202, { status: 'pending', requestId: 'r' });
  assert.equal(pending.ok, true);
  assert.equal(pending.status, 'pending');
  assert.match(pending.guidance, /Never say it failed/);
  assert.match(pending.guidance, /never invent a case number/);
  assert.deepEqual(escalationResult(200, { ticket: 'EGS-1', alreadyEscalated: false }), { ok: true, alreadyEscalated: false });
});

test('the prompt tells the agent to check itself, the product and the roadmap before a suggestion, lists what it can already do, and explains the pending notice', () => {
  assert.match(ROADMAP_TOOL_RULES, /check that it is not already covered/);
  assert.match(ROADMAP_TOOL_RULES, /What you can already do/);
  assert.match(ROADMAP_TOOL_RULES, /Eso ya lo puedo hacer/);
  assert.match(ROADMAP_TOOL_RULES, /status "pending"/);
  assert.match(ROADMAP_TOOL_RULES, /check_first/);
});
