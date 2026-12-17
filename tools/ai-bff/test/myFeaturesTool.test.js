/**
 * Flag `support-user-features` (Epic ETP-3504, 12-15): the my_features tool, the availability the roadmap items
 * carry, the capability, the tool set and the prompt rules. The core is a double; nothing touches a network.
 *
 * @covers tools/ai-bff/src/myFeaturesTool.js
 * @covers tools/ai-bff/src/roadmapTool.js
 * @covers tools/ai-bff/src/supportTool.js
 * @covers tools/ai-bff/src/systemPrompt.js
 * @covers tools/ai-bff/src/answerSanitizer.js
 * @covers tools/ai-bff/src/turnLog.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES_TIMEOUT_MS, featuresNote, fetchMyFeatures, myFeaturesTools, normalizeFeatures } from '../src/myFeaturesTool.js';
import { normalizeRoadmap } from '../src/roadmapTool.js';
import { readSupportCapabilities, supportToolSet } from '../src/supportTool.js';
import { USER_FEATURES_RULES, buildSystemPrompt } from '../src/systemPrompt.js';
import { supportMode } from '../src/server.js';
import { redactInternalToolChunks, INTERNAL_RESULT_TOOLS } from '../src/answerSanitizer.js';
import { summarizeToolOutput } from '../src/turnLog.js';

const BASE = 'http://etendo/etendo/sws/support';
const HEADERS = { Cookie: '__Host-go_session=abc', 'X-Go-CSRF': 'csrf', Origin: 'https://app' };

function fakeFetch(responses) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, payload: null };
    return { status: next.status, json: async () => next.payload };
  };
  return { impl, calls };
}

const CORE = { features: [
  { key: 'sepa-remittances', enabled: true, jira: 'ETP-6148', title: 'Remesas de cobros y pagos' },
  { key: 'product-movements-tab', enabled: false, jira: 'ETP-5889', title: 'Historial de movimientos por producto' },
] };

test('the core list is cut down to {title, enabled}: the flag key and the Jira key never reach the model', () => {
  const out = normalizeFeatures(CORE);
  assert.equal(out.status, 'found');
  assert.deepEqual(out.features, [
    { title: 'Remesas de cobros y pagos', enabled: true },
    { title: 'Historial de movimientos por producto', enabled: false },
  ]);
  assert.doesNotMatch(JSON.stringify(out), /sepa-remittances|product-movements-tab|ETP-/);
  assert.match(out.guidance, /Never mention flags/);
});

test('negative: what is not the contract reads as unavailable; entries without a title or a boolean are dropped; the list is capped', () => {
  for (const payload of [null, {}, { features: 'no' }, { features: [] }, { features: [{ title: 'x', enabled: 'yes' }, null, 7, { enabled: true }] }]) {
    const out = normalizeFeatures(payload);
    assert.equal(out.status, 'unavailable');
    assert.deepEqual(out.features, []);
    assert.match(out.guidance, /check the app with the read tools/);
  }
  const many = { features: Array.from({ length: 80 }, (_, i) => ({ title: `Función ${i}`, enabled: i % 2 === 0 })) };
  assert.equal(normalizeFeatures(many).features.length, 50);
  assert.equal(normalizeFeatures({ features: [{ title: 'A'.repeat(500), enabled: true }] }).features[0].title.length <= 120, true);
});

test('fetchMyFeatures posts to /features with the user credential and the BFF secret and returns the cut-down list', async () => {
  const { impl, calls } = fakeFetch([{ status: 200, payload: CORE }]);
  const out = await fetchMyFeatures({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: impl, bffSecret: 'bff-test-secret' });
  assert.equal(out.status, 'found');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/features`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Cookie, HEADERS.Cookie);
  assert.equal(calls[0].init.headers['X-Support-Bff-Secret'], 'bff-test-secret');
  assert.ok(FEATURES_TIMEOUT_MS > 0);
  assert.doesNotMatch(JSON.stringify(out), /bff-test-secret/);
});

test('without the BFF secret nothing is asked of the core; a 404 (flag off), 429, 500, a network error or bad JSON all read unavailable', async () => {
  const none = fakeFetch([{ status: 200, payload: CORE }]);
  assert.equal((await fetchMyFeatures({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: none.impl, bffSecret: '' })).status, 'unavailable');
  assert.equal(none.calls.length, 0);
  for (const status of [404, 403, 429, 500]) {
    const { impl } = fakeFetch([{ status, payload: CORE }]);
    assert.equal((await fetchMyFeatures({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: impl, bffSecret: 's' })).status, 'unavailable', String(status));
  }
  const boom = async () => { throw new Error('network'); };
  assert.equal((await fetchMyFeatures({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: boom, bffSecret: 's' })).status, 'unavailable');
  const badJson = async () => ({ status: 200, json: async () => { throw new Error('bad'); } });
  assert.equal((await fetchMyFeatures({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: badJson, bffSecret: 's' })).status, 'unavailable');
});

test('the my_features tool takes no input and describes itself as internal', async () => {
  const { impl } = fakeFetch([{ status: 200, payload: CORE }]);
  const tool = myFeaturesTools({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: impl, bffSecret: 's' }).my_features;
  assert.equal(tool.inputSchema.safeParse({}).success, true);
  assert.match(tool.description, /INTERNAL/);
  assert.match(tool.description, /never mention flags/);
  assert.equal((await tool.execute({})).status, 'found');
});

test('a roadmap item keeps enabledForUser (a boolean only) and drops the flag name; the guidance mentions availability only then', () => {
  const base = { titulo: 'Remesas de cobros y pagos', estado: 'en desarrollo', descripcion: 'Generar remesas.' };
  const withFlag = normalizeRoadmap({ status: 'found', items: [{ ...base, enabledForUser: true, flag: 'sepa-remittances' }, { ...base, titulo: 'B', enabledForUser: false, flag: 'x' }, { ...base, titulo: 'C', enabledForUser: 'yes' }], issues: [] });
  assert.equal(withFlag.items[0].enabledForUser, true);
  assert.equal(withFlag.items[1].enabledForUser, false);
  assert.ok(!('enabledForUser' in withFlag.items[2]));
  assert.doesNotMatch(JSON.stringify(withFlag), /sepa-remittances|"flag"/);
  assert.match(withFlag.guidance, /ALREADY available/);
  assert.match(withFlag.guidance, /enabledForUser false it is NOT available to this user yet, even if the manual describes it/);
  const without = normalizeRoadmap({ status: 'found', items: [base], issues: [] });
  assert.ok(!('enabledForUser' in without.items[0]));
  assert.doesNotMatch(without.guidance, /ALREADY available/);
});

test('the tool set has my_features only with native support AND the flag; every other mode is as before', () => {
  const opts = { credentialHeaders: HEADERS, sessionKey: 'c', baseUrl: BASE };
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, userFeatures: true, ...opts })).sort(), ['escalate_to_person', 'my_features']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, roadmapTool: true, userFeatures: true, ...opts })).sort(), ['check_roadmap', 'escalate_to_person', 'my_features']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: true, ...opts })), ['escalate_to_person']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: true, native: false, userFeatures: true, ...opts })), ['consult_support']);
  assert.deepEqual(Object.keys(supportToolSet({ unified: false, native: false, userFeatures: true, ...opts })), []);
});

test('the capability is read only as true, and the mode keeps it only on top of native', async () => {
  const answer = payload => async () => ({ status: 200, json: async () => payload });
  const read = payload => readSupportCapabilities({ credentialHeaders: HEADERS, baseUrl: BASE, fetchImpl: answer(payload) });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportUserFeatures: true })).capabilities, { unified: true, native: true, userFeatures: true });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportUserFeatures: false })).capabilities, { unified: true, native: true });
  assert.deepEqual((await read({ unifiedSupportCopilot: true, copilotNativeSupport: true, supportUserFeatures: 'yes' })).capabilities, { unified: true, native: true });
  assert.deepEqual(supportMode({ unified: true, native: true, userFeatures: true }), { unified: true, native: true, userFeatures: true });
  assert.deepEqual(supportMode({ unified: true, native: false, userFeatures: true }), { unified: true, native: false });
  assert.deepEqual(supportMode({ unified: true, native: true }), { unified: true, native: true });
});

test('the rules are appended only with the flag and only for native chats; off, the prompt is the old one byte for byte', () => {
  const native = { mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true };
  const off = buildSystemPrompt(native);
  assert.equal(buildSystemPrompt({ ...native, userFeatures: false }), off);
  const on = buildSystemPrompt({ ...native, userFeatures: true });
  assert.ok(on.startsWith(off) && on.includes(USER_FEATURES_RULES));
  assert.equal(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, userFeatures: true }), buildSystemPrompt({ mode: 'chat', unifiedSupport: true }));
  assert.doesNotMatch(buildSystemPrompt({ ...native, mode: 'page-help', userFeatures: true }), /What the user already has/);
});

test('the rules say what to answer for each case and never hand the model a product fact or a flag name', () => {
  assert.match(USER_FEATURES_RULES, /enabledForUser/);
  assert.match(USER_FEATURES_RULES, /true, the user ALREADY has it: say so first and plainly \("sí, ya lo tienes disponible"\)/);
  assert.match(USER_FEATURES_RULES, /false, the user does NOT have it yet, even if the manual describes the feature/);
  assert.match(USER_FEATURES_RULES, /call my_features/);
  assert.match(USER_FEATURES_RULES, /etendo_discover, then the schema of the window\) before saying it does not exist/);
  assert.match(USER_FEATURES_RULES, /Never mention flags, switches, beta programs/);
  for (const fact of [/remesa/i, /movimiento/i, /sepa/i, /historial/i, /moneda/i]) {
    assert.doesNotMatch(USER_FEATURES_RULES, fact);
  }
});

test('featuresNote: the titles the account has and has not, nothing else; null when the list was not read', () => {
  const note = featuresNote(normalizeFeatures(CORE));
  assert.deepEqual(note.not_available_in_this_account, ['Historial de movimientos por producto']);
  assert.deepEqual(note.available_in_this_account, ['Remesas de cobros y pagos']);
  assert.doesNotMatch(JSON.stringify(note), /sepa-remittances|product-movements-tab|ETP-/);
  assert.match(note.guidance, /do not say it can be done and do not give its steps/);
  assert.match(note.guidance, /Never mention flags/);
  for (const bad of [null, undefined, normalizeFeatures(null), { status: 'found', features: [] }]) assert.equal(featuresNote(bad), null);
});

test('the rules tell the model what to do with a feature the account does not have: no steps, not available yet, offer a request; enabled answers normally', () => {
  assert.match(USER_FEATURES_RULES, /not_available_in_this_account/);
  assert.match(USER_FEATURES_RULES, /do NOT say it can be done and do NOT give its steps, menus or screens, even when the manual describes them/);
  assert.match(USER_FEATURES_RULES, /not available in their account yet/);
  assert.match(USER_FEATURES_RULES, /offer to pass a request to the team/);
  assert.match(USER_FEATURES_RULES, /available list, answer normally/);
  assert.match(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true, userFeatures: true }), /not_available_in_this_account/);
  assert.doesNotMatch(buildSystemPrompt({ mode: 'chat', unifiedSupport: true, nativeSupport: true, roadmapTool: true }), /not_available_in_this_account/);
});

test('my_features is an internal tool: the browser gets only {status, matches}; the turn log gets the status and the count', async () => {
  assert.ok(INTERNAL_RESULT_TOOLS.includes('my_features'));
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'tool-input-available', toolCallId: 't1', toolName: 'my_features', input: {} });
      controller.enqueue({ type: 'tool-output-available', toolCallId: 't1', output: normalizeFeatures(CORE) });
      controller.close();
    },
  });
  const out = [];
  for await (const chunk of redactInternalToolChunks(source, { tools: ['my_features'] })) out.push(chunk);
  assert.deepEqual(out[1].output, { status: 'found', matches: 2 });
  assert.deepEqual(summarizeToolOutput('my_features', normalizeFeatures(CORE)), { ok: true, status: 'found', matches: 2 });
  assert.deepEqual(summarizeToolOutput('my_features', normalizeFeatures(null)), { ok: false, status: 'unavailable', matches: 0 });
});
