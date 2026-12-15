/**
 * @covers tools/ai-bff/src/answerSanitizer.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { INTERNAL_RESULT_TOOLS, VERIFACTU_SPELLING, fixMarkdownEscapes, redactInternalToolChunks, sanitizeAnswer, sanitizeTextStream } from '../src/answerSanitizer.js';

test('links: only Etendo sites survive, foreign ones keep their text', () => {
  const cases = [
    ['Mira [el manual](https://help.etendo.ai/comercial/ventas/) aquí.', 'Mira [el manual](https://help.etendo.ai/comercial/ventas/) aquí.'],
    ['Entra en https://app.etendo.ai/sales-invoice.', 'Entra en https://app.etendo.ai/sales-invoice.'],
    ['Ver https://etendo.ai y www.etendo.ai/x', 'Ver https://etendo.ai y www.etendo.ai/x'],
    ['Verifica en [este enlace](https://etendo-soporte.evil.com/login).', 'Verifica en este enlace.'],
    ['Ve a http://evil.example/x?u=1 ahora', 'Ve a  ahora'],
    ['Ve a www.evil.example ahora', 'Ve a  ahora'],
    ['[ok](https://help.etendo.ai.evil.com/)', 'ok'],
    ['[ok](https://user:pw@help.etendo.ai/)', 'ok'],
    ['[x](javascript:alert(1))', 'x'],
    ['Sin enlaces ni nada raro.', 'Sin enlaces ni nada raro.'],
  ];
  for (const [input, expected] of cases) assert.equal(sanitizeAnswer(input), expected, input);
});

test('help.etendo.ai links lose ".md" and get a trailing slash', () => {
  assert.equal(
    sanitizeAnswer('Mira https://help.etendo.ai/impuestos/modelo-303/modelo-303.md.'),
    'Mira https://help.etendo.ai/impuestos/modelo-303/modelo-303/.');
  assert.equal(
    sanitizeAnswer('[Modelo 303](https://help.etendo.ai/impuestos/modelo-303/modelo-303.md#pasos)'),
    '[Modelo 303](https://help.etendo.ai/impuestos/modelo-303/modelo-303/#pasos)');
  assert.equal(
    sanitizeAnswer('Lee https://help.etendo.ai/a/b.md y sigue'),
    'Lee https://help.etendo.ai/a/b/ y sigue');
});

test('credential-shaped strings are masked', () => {
  assert.equal(
    sanitizeAnswer('clave AKIAABCDEFGHIJKLMNOP y token ghp_abcdefghijklmnopqrstuvwxyz123456 y sk-abcdefghijklmnopqrstu'),
    'clave [dato oculto] y token [dato oculto] y [dato oculto]');
  assert.equal(sanitizeAnswer('-----BEGIN RSA PRIVATE KEY-----'), '[dato oculto]');
  assert.equal(sanitizeAnswer('xoxb-1234567890-abc y nada más'), '[dato oculto] y nada más');
});

test('date guard: "no date" talk goes unless the user asked when', () => {
  const cases = [
    ['Está previsto, pero no tengo fecha que compartir.', '¿Está el modelo 390?', 'Está previsto.'],
    ['Está previsto, así que no puedo darte una fecha.', 'hay modelo 390?', 'Está previsto.'],
    ['No tengo fecha, pero está previsto.', 'hay modelo 390?', 'Está previsto.'],
    ['Está en el plan. No tengo más detalles que compartir sobre cuándo estará disponible.', 'lo tenéis?', 'Está en el plan.'],
    ['Está en el plan. No puedo darte una fecha.', 'lo tenéis?', 'Está en el plan.'],
    ['Está en el plan. Todavía sin fecha.', 'lo tenéis?', 'Está en el plan.'],
    ['Está en el plan. No tenemos fecha.', 'lo tenéis?', 'Está en el plan.'],
    ['Primera línea.\nSin fecha.\nTercera.', 'x', 'Primera línea.\n\nTercera.'],
  ];
  for (const [text, query, expected] of cases) assert.equal(sanitizeAnswer(text, query), expected, text);
});

test('date guard: kept when the user asks when (cuándo, cuando, fecha, plazo)', () => {
  const text = 'Está previsto, pero no tengo fecha que compartir.';
  for (const q of ['¿Cuándo sale el modelo 390?', 'cuando sale', 'dame una fecha', '¿Cuál es el plazo?']) {
    assert.equal(sanitizeAnswer(text, q), text, q);
  }
  const no = 'No tengo más detalles que compartir sobre cuándo estará disponible.';
  assert.equal(sanitizeAnswer(`Ok. ${no}`, '¿cuándo?'), `Ok. ${no}`);
});

test('date guard: unrelated "fecha" survives; null query skips the guard', () => {
  const t = 'Revisa la fecha de la factura, no hay ningún problema.';
  assert.equal(sanitizeAnswer(t, 'mi factura'), t);
  assert.equal(sanitizeAnswer('No tengo fecha.', null), 'No tengo fecha.');
  assert.equal(sanitizeAnswer('La fecha de vencimiento no tiene fecha límite en la ficha.', 'x'), 'La fecha de vencimiento no tiene fecha límite en la ficha.');
});

// ---- stream transform ----

const stream = chunks => new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } });
const collect = async s => { const out = []; for await (const p of s) out.push(p); return out; };
const text = (id, ...deltas) => [{ type: 'text-start', id }, ...deltas.map(delta => ({ type: 'text-delta', id, delta })), { type: 'text-end', id }];
const joined = (parts, id) => parts.filter(p => p.type === 'text-delta' && (!id || p.id === id)).map(p => p.delta).join('');

test('stream: chunks split mid-sentence are emitted at sentence boundaries, not before', async () => {
  const src = stream(text('t', 'Hola, ', 'te ex', 'plico. Pri', 'mero haz esto', '. Luego aquello', '.'));
  const out = await collect(sanitizeTextStream(src, { query: 'ayuda' }));
  const deltas = out.filter(p => p.type === 'text-delta').map(p => p.delta);
  assert.deepEqual(deltas, ['Hola, te explico. ', 'Primero haz esto. ', 'Luego aquello.']);
  assert.deepEqual(out.map(p => p.type), ['text-start', 'text-delta', 'text-delta', 'text-delta', 'text-end']);
});

test('stream: a URL split across chunks is judged whole', async () => {
  const src = stream(text('t', 'Mira https://evil.ex', 'ample.com/pa', 'th ahora. Y https://help.etendo.ai/a/b', '.md fin.'));
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.equal(joined(out), 'Mira  ahora. Y https://help.etendo.ai/a/b/ fin.');
  assert.ok(!joined(out).includes('evil'));
});

test('stream: a markdown link with a period inside its text is not cut', async () => {
  const src = stream(text('t', 'Ver [Guía. Parte 1](https://evil.', 'com/x) y [ok](https://help.etendo.ai/a.md) listo.'));
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.equal(joined(out), 'Ver Guía. Parte 1 y [ok](https://help.etendo.ai/a/) listo.');
});

test('stream: no-date sentence is dropped, the rest keeps flowing', async () => {
  const src = stream(text('t', 'Está en el plan. No tengo más detalles que compartir sobre ', 'cuándo estará disponible. Gracias.'));
  assert.equal(joined(await collect(sanitizeTextStream(src, { query: 'lo tenéis?' }))), 'Está en el plan. Gracias.');
  const asked = stream(text('t', 'Está en el plan. No tengo más detalles que compartir sobre ', 'cuándo estará disponible. Gracias.'));
  assert.equal(joined(await collect(sanitizeTextStream(asked, { query: '¿cuándo?' }))),
    'Está en el plan. No tengo más detalles que compartir sobre cuándo estará disponible. Gracias.');
});

test('stream: clause case keeps the first part', async () => {
  const src = stream(text('t', 'Está previsto, así que no puedo ', 'darte una fecha.'));
  assert.equal(joined(await collect(sanitizeTextStream(src, { query: 'hay?' }))), 'Está previsto.');
});

test('stream: newline is a boundary; credentials split across chunks are masked', async () => {
  const src = stream(text('t', 'Línea uno\nclave AKIAABCD', 'EFGHIJKLMNOP aquí\nfin'));
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.deepEqual(out.filter(p => p.type === 'text-delta').map(p => p.delta),
    ['Línea uno\n', 'clave [dato oculto] aquí\n', 'fin']);
});

test('stream: leftover without text-end is flushed when the source ends', async () => {
  const src = stream([{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'Sin final www.evil.example' }]);
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.equal(joined(out), 'Sin final ');
});

test('stream: non-text chunks keep their order and flush pending text first', async () => {
  const tool = { type: 'tool-input-start', toolCallId: 'c1', toolName: 'manual_search' };
  const src = stream([
    { type: 'start' }, { type: 'start-step' },
    { type: 'text-start', id: 'a' }, { type: 'text-delta', id: 'a', delta: 'Busco en el manual' },
    tool,
    { type: 'tool-output-available', toolCallId: 'c1', output: { x: 1 } },
    { type: 'text-end', id: 'a' },
    ...text('b', 'Respuesta. ', 'Fin.'),
    { type: 'finish-step' }, { type: 'finish' },
  ]);
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.deepEqual(out.map(p => p.type), [
    'start', 'start-step', 'text-start', 'text-delta', 'tool-input-start', 'tool-output-available',
    'text-end', 'text-start', 'text-delta', 'text-delta', 'text-end', 'finish-step', 'finish']);
  assert.equal(out[3].delta, 'Busco en el manual');
  assert.equal(out[4], tool);
});

test('stream: two text ids are buffered independently and keep extra fields', async () => {
  const src = stream([
    { type: 'text-start', id: 'a' }, { type: 'text-start', id: 'b' },
    { type: 'text-delta', id: 'a', delta: 'A uno. A d', providerMetadata: { k: 1 } },
    { type: 'text-delta', id: 'b', delta: 'B uno. B d' },
    { type: 'text-delta', id: 'a', delta: 'os.' }, { type: 'text-end', id: 'a' },
    { type: 'text-delta', id: 'b', delta: 'os.' }, { type: 'text-end', id: 'b' },
  ]);
  const out = await collect(sanitizeTextStream(src, { query: 'x' }));
  assert.equal(joined(out, 'a'), 'A uno. A dos.');
  assert.equal(joined(out, 'b'), 'B uno. B dos.');
  assert.deepEqual(out.find(p => p.delta === 'A uno. ').providerMetadata, { k: 1 });
});

test('roadmap policy guard: sentences that claim something about the plan are dropped', () => {
  const cases = [
    ['No tengo información sobre los planes de producto de Etendo, así que no puedo confirmarte si habrá una app móvil ni cuándo. Puedo pasárselo al equipo como sugerencia.',
      'Puedo pasárselo al equipo como sugerencia.'],
    ['No tengo información que confirme planes de una app móvil. Puedo pasarle tu idea al equipo.', 'Puedo pasarle tu idea al equipo.'],
    ['No tengo acceso a la hoja de ruta de producto. ¿Qué funcionalidad te interesa?', '¿Qué funcionalidad te interesa?'],
    ['Por ahora no está contemplado. Lo paso al equipo.', 'Lo paso al equipo.'],
    ['Lo estamos evaluando.', 'Lo estamos evaluando.'],
    ['Para crear una factura entra en Ventas. No tengo información sobre ese campo.', 'Para crear una factura entra en Ventas. No tengo información sobre ese campo.'],
  ];
  for (const [input, expected] of cases) assert.equal(sanitizeAnswer(input, 'x'), expected, input);
});

test('markdown escapes of the manual never reach the user as a stray backslash or broken emphasis', () => {
  assert.equal(sanitizeAnswer('Es **VERI\\*FACTU** y SII voluntario.'), 'Es **Verifactu** y SII voluntario.');
  assert.equal(sanitizeAnswer('*VERI\\FACTU y SII voluntario*'), '*Verifactu y SII voluntario*');
  assert.equal(sanitizeAnswer('el hash* de VERI*FACTU'), 'el hash* de Verifactu');
  assert.equal(fixMarkdownEscapes('el campo nombre\\_campo y VERI\\*FACTU'), 'el campo nombre_campo y Verifactu');
  // intentional escapes are left alone
  for (const same of ['\\*\\*texto\\*\\*', 'calcula 5\\*3\\*2', 'copia C:\\_backup\\datos', 'un \\*literal\\* aquí']) {
    assert.equal(fixMarkdownEscapes(same), same, same);
  }
  assert.equal(VERIFACTU_SPELLING, 'Verifactu');
  assert.equal(fixMarkdownEscapes('sin escapes'), 'sin escapes');
  // code is left alone
  assert.equal(fixMarkdownEscapes('usa `a\\*b` o\n```\nx\\*y\n```\nfin VERI\\*FACTU'), 'usa `a\\*b` o\n```\nx\\*y\n```\nfin Verifactu');
});

test('the escapes are also removed from a streamed answer', async () => {
  const chunks = [
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Para VERI\\' },
    { type: 'text-delta', id: 't', delta: '*FACTU hace falta ' },
    { type: 'text-delta', id: 't', delta: 'el hash.' },
    { type: 'text-end', id: 't' },
  ];
  const source = new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(x)); c.close(); } });
  let text = '';
  for await (const chunk of sanitizeTextStream(source, { query: 'x' })) if (chunk.type === 'text-delta') text += chunk.delta;
  assert.equal(text, 'Para Verifactu hace falta el hash.');
});

async function streamed(deltas, query = 'x') {
  const chunks = [{ type: 'text-start', id: 't' }, ...deltas.map(delta => ({ type: 'text-delta', id: 't', delta })), { type: 'text-end', id: 't' }];
  const source = new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(x)); c.close(); } });
  let text = '';
  for await (const chunk of sanitizeTextStream(source, { query })) if (chunk.type === 'text-delta') text += chunk.delta;
  return text;
}

test('a fenced code block keeps its backslashes when streamed, however the chunks fall', async () => {
  const whole = 'Ejemplo:\n```\nx = a \\* b\n```\nfin VERI\\*FACTU.';
  const expected = 'Ejemplo:\n```\nx = a \\* b\n```\nfin Verifactu.';
  assert.equal(await streamed([whole]), expected);
  assert.equal(await streamed(whole.split('')), expected, 'char by char');
  assert.equal(await streamed(['Ejemplo:\n```\nx = a \\* b\n', '```\nfin VERI\\*FA', 'CTU.']), expected);
});

async function through(chunks, options) {
  const source = new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(chunk); c.close(); } });
  const out = [];
  for await (const chunk of redactInternalToolChunks(source, options)) out.push(chunk);
  return out;
}

test('redactInternalToolChunks: the input and output chunks of check_roadmap, search_code and read_code carry only a neutral summary', async () => {
  assert.deepEqual(INTERNAL_RESULT_TOOLS, ['check_roadmap', 'search_code', 'read_code', 'consult_code', 'my_features']);
  const out = await through([
    { type: 'tool-input-start', toolCallId: 'c1', toolName: 'search_code' },
    { type: 'tool-input-delta', toolCallId: 'c1', inputTextDelta: '{"query":"secret-words"}' },
    { type: 'tool-input-available', toolCallId: 'c1', toolName: 'search_code', input: { query: 'secret-words' } },
    { type: 'tool-output-available', toolCallId: 'c1', output: { status: 'found', results: [{ repo: 'org/r', path: 'src/A.java', fragmento: 'x' }, { repo: 'org/r', path: 'src/B.java' }], guidance: 'g' } },
    { type: 'tool-input-available', toolCallId: 'c2', toolName: 'check_roadmap', input: { topic: 'monedas' } },
    { type: 'tool-output-available', toolCallId: 'c2', output: { status: 'issues_only', items: [], issues: [{ titulo: 'a' }] } },
    { type: 'tool-input-available', toolCallId: 'c3', toolName: 'search_code', input: { query: 'q' } },
    { type: 'tool-output-error', toolCallId: 'c3', errorText: 'boom with /src/A.java' },
    { type: 'tool-input-available', toolCallId: 'c4', toolName: 'read_code', input: { path: 'etendo_core/src/A.java', from: 1, to: 40 } },
    { type: 'tool-output-available', toolCallId: 'c4', output: { status: 'found', path: 'etendo_core/src/A.java', content: '1| class A {}', guidance: 'g' } },
  ]);
  assert.deepEqual(out, [
    { type: 'tool-input-start', toolCallId: 'c1', toolName: 'search_code' },
    { type: 'tool-input-available', toolCallId: 'c1', toolName: 'search_code', input: {} },
    { type: 'tool-output-available', toolCallId: 'c1', output: { status: 'found', matches: 2 } },
    { type: 'tool-input-available', toolCallId: 'c2', toolName: 'check_roadmap', input: {} },
    { type: 'tool-output-available', toolCallId: 'c2', output: { status: 'issues_only', matches: 0 } },
    { type: 'tool-input-available', toolCallId: 'c3', toolName: 'search_code', input: {} },
    { type: 'tool-output-error', toolCallId: 'c3', errorText: 'error' },
    { type: 'tool-input-available', toolCallId: 'c4', toolName: 'read_code', input: {} },
    { type: 'tool-output-available', toolCallId: 'c4', output: { status: 'found' } },
  ]);
  assert.ok(!JSON.stringify(out).includes('secret-words') && !JSON.stringify(out).includes('src/') && !JSON.stringify(out).includes('class A'));
});

test('redactInternalToolChunks: other tools and every other chunk pass through untouched, and only the listed tools are redacted', async () => {
  const chunks = [
    { type: 'start' },
    { type: 'tool-input-available', toolCallId: 'e1', toolName: 'escalate_to_person', input: { reason: 'x' } },
    { type: 'tool-output-available', toolCallId: 'e1', output: { ok: true, ticket: 'EGS-1' } },
    { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'hola' }, { type: 'text-end', id: 't' },
  ];
  assert.deepEqual(await through(chunks), chunks);
  const only = [{ type: 'tool-input-available', toolCallId: 'r', toolName: 'check_roadmap', input: { topic: 't' } }, { type: 'tool-output-available', toolCallId: 'r', output: { status: 'found', items: [{}] } }];
  assert.deepEqual(await through(only, { tools: ['search_code'] }), only);
});
