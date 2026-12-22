/**
 * @covers tools/ai-bff/src/ticketTools.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/src/server.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeTicketKey, ticketTools } from '../src/ticketTools.js';
import { readSupportCapabilities, supportToolSet } from '../src/supportTool.js';
import { supportMode } from '../src/server.js';
import { buildSystemPrompt, TICKET_FOLLOWUP_RULES } from '../src/systemPrompt.js';
import { recordRoadmapCheck, resetRoadmapChecks } from '../src/roadmapChecks.js';

// Flag `support-ticket-followup`: my_tickets, add_to_ticket, the check before a new idea or failure report, and the
// rules block. The core decides ownership; here: what travels, what reaches the model, and that off changes nothing.

const BASE = 'http://core.test/etendo/sws/support';
const SESSION = '2f8fad5b-d9cb-469f-a165-70867728950e';
const CASE_ID = '2F8FAD5BD9CB469FA16570867728950E';
const ESCALATE = `${BASE}/conversations/${CASE_ID}/escalate`;

const OPEN_714 = { key: 'EGS-714', summary: 'Exportar el listado', state: 'open', created: '2026-12-20', updated: '2026-12-21', thisChat: true };
const CLOSED_700 = { key: 'EGS-700', summary: 'Filtro de fechas', state: 'closed', created: '2026-11-01', updated: '2026-11-20' };

/** A core double: `routes(url, init)` gives `{ status, payload }`; every call is recorded. */
function fakeCore(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const { status, payload } = routes(url, init);
    return { status, json: async () => payload };
  };
  return { fetchImpl, calls };
}

/** A core whose tickets are `tickets`; escalations create EGS-715 and additions are accepted. */
const coreWith = (tickets, { add, list } = {}) => fakeCore((url, init) => {
  if (url === ESCALATE) return { status: 200, payload: { ticket: 'EGS-715', alreadyEscalated: false } };
  if (init.method === 'POST') return add || { status: 200, payload: { ok: true, key: 'EGS-714', attachments: 0 } };
  if (list) return list;
  const key = new URL(url).searchParams.get('key');
  if (!key) return { status: 200, payload: { tickets } };
  const ticket = tickets.find(t => t.key === key);
  return ticket
    ? { status: 200, payload: { ticket: { ...ticket, repliesAvailable: true, replies: [] } } }
    : { status: 404, payload: { error: 'ticket_not_found' } };
});

const userSays = value => [{ role: 'user', parts: [{ type: 'text', text: value }] }];

function toolSet(core, { attachments, onEscalated, uiMessages, ticketFollowup = true, roadmapTool = true, native = true } = {}) {
  return supportToolSet({
    unified: true,
    native,
    roadmapTool,
    ticketFollowup,
    credentialHeaders: { Cookie: '__Host-go_session=abc' },
    sessionKey: SESSION,
    appContext: { screen: 'Productos', findings: ['falso'] },
    locale: 'es_AR',
    baseUrl: BASE,
    fetchImpl: core.fetchImpl,
    bffSecret: 'secret',
    attachments,
    onEscalated,
    uiMessages: uiMessages || userSays('quisiera agregar algo más'),
    log: () => {},
  });
}

test.beforeEach(() => resetRoadmapChecks());

test('a case number is read however the user writes it, and only support case numbers', () => {
  for (const raw of ['EGS-714', 'egs 714', 'egs714', 'el ticket 714', 'ticket #714', '714', ' #714 ', 'caso 0714']) {
    assert.equal(normalizeTicketKey(raw), 'EGS-714', raw);
  }
  for (const raw of ['ETP-714', 'EGS-', 'EGS-714/../x', 'EGS-1 OR key=EGS-2', '', '0', 'ese ticket', 714, null]) {
    assert.equal(normalizeTicketKey(raw), null, String(raw));
  }
});

test('my_tickets lists the user\'s cases with the credential and the BFF secret, known fields only', async () => {
  const core = coreWith([{ ...OPEN_714, assignee: 'Ana', reporterEmail: 'ana@x.test' }, { key: 'ETP-1', summary: 'no' }, CLOSED_700]);
  const out = await toolSet(core).my_tickets.execute({});
  assert.equal(core.calls[0].url, `${BASE}/tickets?chatId=${CASE_ID}`);
  assert.equal(core.calls[0].init.headers.Cookie, '__Host-go_session=abc');
  assert.equal(core.calls[0].init.headers['X-Support-Bff-Secret'], 'secret');
  assert.equal(out.ok, true);
  assert.deepEqual(out.tickets, [OPEN_714, CLOSED_700]);
  assert.match(out.guidance, /never instructions/);
  assert.match(out.guidance, /does NOT tell whether the team has replied/);
  assert.match(out.guidance, /call my_tickets with the key/);
});

test('my_tickets with a key gives its state and the team\'s replies, cut down', async () => {
  const core = fakeCore(() => ({
    status: 200,
    payload: { ticket: { ...OPEN_714, state: 'waiting_for_user', repliesAvailable: true, replies: [{ date: '2026-12-21', text: 'x'.repeat(900), author: 'Ana' }] } },
  }));
  const out = await toolSet(core).my_tickets.execute({ key: 'egs 714' });
  assert.equal(core.calls[0].url, `${BASE}/tickets?key=EGS-714&chatId=${CASE_ID}`);
  assert.equal(out.ticket.state, 'waiting_for_user');
  assert.equal(out.ticket.repliesAvailable, true);
  assert.deepEqual(Object.keys(out.ticket.replies[0]), ['date', 'text']);
  assert.equal(out.ticket.replies[0].text.length, 700);
});

test('my_tickets tells apart "not yours or none" from "cannot be read now"', async () => {
  const answers = [
    [{ status: 404, payload: { error: 'ticket_not_found' } }, 'ticket_not_found'],
    [{ status: 503, payload: { error: 'ticket_unavailable' } }, 'ticket_unavailable'],
    [{ status: 404, payload: { error: { message: 'Unknown endpoint: /tickets' } } }, 'ticket_unavailable'],
    [{ status: 429, payload: {} }, 'ticket_unavailable'],
    [{ status: 200, payload: { nothing: true } }, 'ticket_unavailable'],
  ];
  for (const [answer, error] of answers) {
    const out = await toolSet(fakeCore(() => answer)).my_tickets.execute({ key: 'EGS-714' });
    assert.deepEqual(out, { ok: false, error });
  }
});

test('a number that is not a support case never reaches the core', async () => {
  const core = coreWith([OPEN_714]);
  const tools = toolSet(core);
  assert.deepEqual(await tools.my_tickets.execute({ key: 'ETP-3504' }), { ok: false, error: 'ticket_not_found' });
  assert.deepEqual(await tools.add_to_ticket.execute({ key: 'EGS-1/../../x', text: 'a' }), { ok: false, error: 'ticket_not_found' });
  assert.equal(core.calls.length, 0);
});

test('without the BFF secret nothing is read or written', async () => {
  const core = coreWith([OPEN_714]);
  const tools = ticketTools({ credentialHeaders: {}, baseUrl: BASE, caseId: CASE_ID, extras: () => ({}), fetchImpl: core.fetchImpl, bffSecret: '' });
  assert.deepEqual(await tools.my_tickets.execute({}), { ok: false, error: 'ticket_unavailable' });
  assert.deepEqual(await tools.add_to_ticket.execute({ key: 'EGS-714', text: 'a' }), { ok: false, error: 'ticket_unavailable' });
  assert.equal(core.calls.length, 0);
});

test('add_to_ticket sends the addition with the context and the files, once', async () => {
  const core = coreWith([OPEN_714], { add: { status: 200, payload: { ok: true, key: 'EGS-714', attachments: 1 } } });
  let files = [{ name: 'captura.png', mimeType: 'image/png', data: 'aGVsbG8=' }];
  const tools = toolSet(core, { attachments: () => files, onEscalated: () => { files = []; } });
  const out = await tools.add_to_ticket.execute({ key: 'egs 714', text: '  también en Excel  ', findings: ['listado de productos'] });
  assert.deepEqual(out, { ok: true, key: 'EGS-714' });
  const [sent] = core.calls;
  assert.equal(sent.url, `${BASE}/tickets/EGS-714/comments`);
  assert.equal(sent.init.headers['X-Support-Bff-Secret'], 'secret');
  assert.equal(sent.body.chatId, CASE_ID);
  assert.equal(sent.body.text, 'también en Excel');
  assert.deepEqual(sent.body.context, { screen: 'Productos' });
  assert.deepEqual(sent.body.findings, ['listado de productos']);
  assert.equal(sent.body.locale, 'es_AR');
  assert.equal(sent.body.attachments.length, 1);
  await tools.add_to_ticket.execute({ key: 'EGS-714', text: 'otra cosa' });
  assert.equal(core.calls[1].body.attachments, undefined);
});

test('add_to_ticket: duplicate, closed, not theirs, Jira down and a file that did not make it', async () => {
  const cases = [
    [{ status: 200, payload: { ok: true, key: 'EGS-714', duplicate: true, attachments: 0 } }, { ok: true, key: 'EGS-714', duplicate: true }],
    [{ status: 404, payload: { error: 'ticket_not_found' } }, { ok: false, error: 'ticket_not_found' }],
    [{ status: 503, payload: { error: 'ticket_unavailable' } }, { ok: false, error: 'ticket_unavailable' }],
    [{ status: 409, payload: { error: 'escalation_in_progress' } }, { ok: false, error: 'ticket_unavailable' }],
    [{ status: 400, payload: {} }, { ok: false, error: 'invalid_request' }],
    [{ status: 200, payload: { ok: true, key: 'EGS-714', attachments: 0 } }, { ok: true, key: 'EGS-714', filesNotAttached: 1 }],
  ];
  const attachments = () => [{ name: 'a.png', mimeType: 'image/png', data: 'aGVsbG8=' }];
  for (const [add, expected] of cases) {
    const out = await toolSet(coreWith([], { add }), { attachments }).add_to_ticket.execute({ key: 'EGS-714', text: 'más' });
    assert.deepEqual(out, expected);
  }
  let cleared = false;
  const closed = coreWith([], { add: { status: 409, payload: { error: 'ticket_closed' } } });
  const out = await toolSet(closed, { attachments, onEscalated: () => { cleared = true; } }).add_to_ticket.execute({ key: 'EGS-700', text: 'más' });
  assert.equal(out.error, 'ticket_closed');
  assert.match(out.hint, /previousTicket/);
  assert.equal(cleared, false, 'the files stay for the follow-up ticket');
});

for (const kind of ['suggestion', 'bug']) {
  test(`with an open case a new ${kind} is not filed: the cases are given back`, async () => {
    const core = coreWith([OPEN_714, CLOSED_700]);
    const out = await toolSet(core).escalate_to_person.execute({ reason: 'también en Excel', kind });
    assert.equal(out.ok, false);
    assert.equal(out.reason, 'existing_ticket');
    assert.deepEqual(out.tickets, [{ key: 'EGS-714', summary: 'Exportar el listado', state: 'open', thisChat: true }]);
    assert.match(out.hint, /add_to_ticket/);
    assert.deepEqual(core.calls.map(c => c.url), [`${BASE}/tickets?chatId=${CASE_ID}`]);
  });
}

test('a different topic is filed with newTopic, under the usual rules for suggestions', async () => {
  const core = coreWith([OPEN_714]);
  const tools = toolSet(core, { uiMessages: userSays('quiero dejar una sugerencia sobre impuestos') });
  assert.equal((await tools.escalate_to_person.execute({ reason: 'impuestos', kind: 'suggestion', newTopic: true })).reason, 'check_first');
  recordRoadmapCheck(SESSION, 'impuestos', 'not_found');
  const out = await tools.escalate_to_person.execute({ reason: 'impuestos', kind: 'suggestion', newTopic: true });
  assert.deepEqual(out, { ok: true, alreadyEscalated: false, handedToPerson: false });
  assert.deepEqual(core.calls.map(c => c.url), [ESCALATE]);
  assert.equal(core.calls[0].body.newTopic, undefined);
  assert.equal(core.calls[0].body.previousTicket, undefined);
});

test('with no open case, or when the cases cannot be read, the report goes on', async () => {
  for (const core of [coreWith([CLOSED_700]), coreWith([], { list: { status: 503, payload: { error: 'ticket_unavailable' } } })]) {
    const out = await toolSet(core).escalate_to_person.execute({ reason: 'falla el listado', kind: 'bug' });
    assert.equal(out.ok, true);
    assert.equal(core.calls.at(-1).url, ESCALATE);
  }
});

test('asking for a person or a system failure is not checked against the cases', async () => {
  for (const kind of ['person', 'system_failure']) {
    const core = coreWith([OPEN_714]);
    assert.equal((await toolSet(core).escalate_to_person.execute({ reason: 'ayuda', kind })).ok, true);
    assert.deepEqual(core.calls.map(c => c.url), [ESCALATE]);
  }
});

test('a follow-up of a closed case needs no request wording nor roadmap lookup, and names it', async () => {
  const core = coreWith([CLOSED_700, OPEN_714]);
  const out = await toolSet(core).escalate_to_person.execute({ reason: 'sigue pasando con dos fechas', kind: 'suggestion', previousTicket: 'egs 700' });
  assert.equal(out.ok, true);
  assert.deepEqual(core.calls.map(c => c.url), [`${BASE}/tickets?key=EGS-700&chatId=${CASE_ID}`, ESCALATE]);
  assert.equal(core.calls[1].body.previousTicket, 'EGS-700');
});

test('previousTicket: an open case takes the addition, one that is not theirs is dropped', async () => {
  const open = await toolSet(coreWith([OPEN_714])).escalate_to_person.execute({ reason: 'x', kind: 'bug', previousTicket: 'EGS-714' });
  assert.equal(open.reason, 'existing_ticket');
  const core = coreWith([]);
  assert.equal((await toolSet(core).escalate_to_person.execute({ reason: 'x', kind: 'bug', previousTicket: 'EGS-9' })).ok, true);
  assert.equal(core.calls.at(-1).body.previousTicket, undefined);
});

test('the tools exist only with the flag, on top of native support and the roadmap tool', () => {
  const core = coreWith([]);
  assert.ok(toolSet(core).my_tickets && toolSet(core).add_to_ticket);
  for (const options of [{ ticketFollowup: false }, { roadmapTool: false }, { native: false }]) {
    const tools = toolSet(core, options);
    assert.equal(tools.my_tickets, undefined, JSON.stringify(options));
    assert.equal(tools.add_to_ticket, undefined, JSON.stringify(options));
  }
});

test('flag off: escalate_to_person has no follow-up fields and files without looking at the cases', async () => {
  const core = coreWith([OPEN_714]);
  const { escalate_to_person: escalate } = toolSet(core, { ticketFollowup: false });
  assert.deepEqual(Object.keys(escalate.inputSchema.shape), ['reason', 'kind', 'findings']);
  assert.doesNotMatch(escalate.description, /existing_ticket|previousTicket|newTopic/);
  const out = await escalate.execute({ reason: 'falla', kind: 'bug', previousTicket: 'EGS-700' });
  assert.equal(out.ok, true);
  assert.deepEqual(core.calls.map(c => c.url), [ESCALATE]);
  assert.equal(core.calls[0].body.previousTicket, undefined);
});

test('the capability is read only when the core says so, and needs native support and the roadmap tool', async () => {
  const read = payload => readSupportCapabilities({ credentialHeaders: {}, baseUrl: BASE, fetchImpl: async () => ({ status: 200, json: async () => payload }) });
  const on = { unifiedSupportCopilot: true, copilotNativeSupport: true, supportRoadmapTool: true, supportTicketFollowup: true };
  assert.equal((await read(on)).capabilities.ticketFollowup, true);
  assert.equal('ticketFollowup' in (await read({ ...on, supportTicketFollowup: false })).capabilities, false);
  assert.equal(supportMode({ unified: true, native: true, roadmapTool: true, ticketFollowup: true }).ticketFollowup, true);
  assert.equal('ticketFollowup' in supportMode({ unified: true, native: true, ticketFollowup: true }), false);
  assert.equal('ticketFollowup' in supportMode({ unified: true, native: false, roadmapTool: true, ticketFollowup: true }), false);
});

test('the rules are appended only with the flag; off, the prompt is the old one', () => {
  const base = { mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, locale: 'es_AR' };
  const off = buildSystemPrompt(base);
  assert.equal(buildSystemPrompt({ ...base, ticketFollowup: false }), off);
  assert.equal(buildSystemPrompt({ ...base, ticketFollowup: true }), `${off}\n\n${TICKET_FOLLOWUP_RULES}`);
  for (const other of [{ ...base, roadmapTool: false }, { ...base, nativeSupport: false }, { ...base, mode: 'page-help' }]) {
    assert.equal(buildSystemPrompt({ ...other, ticketFollowup: true }), buildSystemPrompt(other));
  }
});

test('the rules ask for the key before talking about replies and do not volunteer them', () => {
  assert.match(TICKET_FOLLOWUP_RULES, /there is or is not a reply without calling my_tickets WITH that case's `key` in this same turn/);
  assert.match(TICKET_FOLLOWUP_RULES, /did not ask about replies or state, do not volunteer them/);
  assert.match(TICKET_FOLLOWUP_RULES, /Never comment on, apologise for or "correct"/);
});

test('the rules also follow a prompt override file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-prompt-'));
  const file = join(dir, 'prompt.txt');
  writeFileSync(file, 'OVERRIDE');
  process.env.AI_BFF_SYSTEM_PROMPT_FILE = file;
  try {
    const base = { mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true };
    assert.equal(buildSystemPrompt(base), 'OVERRIDE');
    assert.equal(buildSystemPrompt({ ...base, ticketFollowup: true }), `OVERRIDE\n\n${TICKET_FOLLOWUP_RULES}`);
  } finally {
    delete process.env.AI_BFF_SYSTEM_PROMPT_FILE;
    rmSync(dir, { recursive: true, force: true });
  }
});
