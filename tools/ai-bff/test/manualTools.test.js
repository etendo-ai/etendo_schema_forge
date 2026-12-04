/**
 * @covers tools/ai-bff/src/manualTools.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createManualClient, isValidManualPath, manualPublicUrl, manualTools, parseManualNav, trimManualPage,
} from '../src/manualTools.js';

const MKDOCS = `site_name: Etendo Academy
plugins:
  - search:
      lang: es
  - i18n:
      docs_structure: folder
      languages:
        - locale: es
          default: true
          name: Español
          build: true
          nav:
            - Inicio: index.md
            - Primeros pasos:
                - primeros-pasos/index.md
                - ¿Qué es Etendo?: primeros-pasos/que-es-etendo/que-es-etendo.md
            - Comercial:
                - comercial/index.md
                - Ventas:
                    - Gestión de ventas:
                        - Crear una factura de venta: comercial/ventas/crear-una-factura/crear-una-factura.md
                        - "Documentos: preguntas frecuentes": comercial/ventas/faq/faq.md
                        - Enviar por email: comercial/ventas/email/email.md
            - Compras:
                - Enviar por email: comercial/ventas/email/email.md
                - Una web externa: https://example.com/page
        - locale: en
          name: English
          nav:
            - Home: en-index.md
markdown_extensions:
  - pymdownx.superfences:
      custom_fences:
        - format: !!python/name:pymdownx.superfences.fence_code_format
`;

test('the index is parsed from the Spanish nav only, with section trails and no duplicates', () => {
  const pages = parseManualNav(MKDOCS);
  assert.deepEqual(pages, [
    { title: 'Inicio', path: 'index.md' },
    { title: 'Primeros pasos › ¿Qué es Etendo?', path: 'primeros-pasos/que-es-etendo/que-es-etendo.md' },
    { title: 'Comercial › Ventas › Gestión de ventas › Crear una factura de venta', path: 'comercial/ventas/crear-una-factura/crear-una-factura.md' },
    { title: 'Comercial › Ventas › Gestión de ventas › Documentos: preguntas frecuentes', path: 'comercial/ventas/faq/faq.md' },
    { title: 'Comercial › Ventas › Gestión de ventas › Enviar por email', path: 'comercial/ventas/email/email.md' },
  ]);
  assert.deepEqual(parseManualNav('site_name: x'), []);
  assert.deepEqual(parseManualNav(''), []);
});

test('manual paths are lowercase slugs ending in .md and cannot leave the manual', () => {
  assert.ok(isValidManualPath('comercial/ventas/x/x.md'));
  assert.ok(isValidManualPath('index.md'));
  for (const bad of ['', '../secret.md', 'a/../b.md', '/etc/passwd', 'a/b.txt', 'A/B.md', 'a//b.md', 'a/b.md?x=1', 'a/%2e%2e/b.md', 'https://evil.test/a.md', 'a b.md', null, undefined, 3]) {
    assert.equal(isValidManualPath(bad), false, String(bad));
  }
});

test('the public link drops .md and index', () => {
  assert.equal(manualPublicUrl('comercial/ventas/x/x.md'), 'https://help.etendo.ai/comercial/ventas/x/x/');
  assert.equal(manualPublicUrl('comercial/index.md'), 'https://help.etendo.ai/comercial/');
  assert.equal(manualPublicUrl('index.md'), 'https://help.etendo.ai/');
});

test('pages are trimmed: no front matter or comments, capped in size', () => {
  const { content, truncated } = trimManualPage('---\ntitle: x\n---\n<!-- n -->\n# Hola\ntexto');
  assert.equal(content, '# Hola\ntexto');
  assert.equal(truncated, false);
  const long = trimManualPage('a'.repeat(50_000), 12_000);
  assert.equal(long.truncated, true);
  assert.ok(long.content.length <= 12_005);
});

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push(url);
    const r = await handler(url, init);
    return { status: r.status, text: async () => r.body };
  };
  return { impl, calls };
}

test('index and pages are cached for 15 minutes across calls', async () => {
  let t = 0;
  const f = fakeFetch(url => (url.endsWith('mkdocs.yml') ? { status: 200, body: MKDOCS } : { status: 200, body: '# Página' }));
  const client = createManualClient({ fetchImpl: f.impl, now: () => t });
  assert.equal((await client.index()).pages.length, 5);
  await client.index();
  const first = await client.page('primeros-pasos/que-es-etendo/que-es-etendo.md');
  assert.deepEqual(
    { ok: first.ok, url: first.url, content: first.content },
    { ok: true, url: 'https://help.etendo.ai/primeros-pasos/que-es-etendo/que-es-etendo/', content: '# Página' },
  );
  await client.page('/primeros-pasos/que-es-etendo/que-es-etendo.md');
  assert.equal(f.calls.length, 2, 'one index fetch and one page fetch');
  assert.match(f.calls[1], /\/docs\/es\/primeros-pasos\/que-es-etendo\/que-es-etendo\.md$/);
  t += 15 * 60 * 1000 + 1;
  await client.index();
  await client.page('primeros-pasos/que-es-etendo/que-es-etendo.md');
  assert.equal(f.calls.length, 4, 'both refetched after the TTL');
});

test('an invalid path is rejected without any fetch', async () => {
  const f = fakeFetch(() => ({ status: 200, body: 'x' }));
  const client = createManualClient({ fetchImpl: f.impl });
  for (const path of ['../x.md', 'a/b.txt', 'A.md', '']) {
    assert.deepEqual(await client.page(path), { ok: false, error: 'invalid_path' });
  }
  assert.equal(f.calls.length, 0);
});

test('a failing fetch answers ok:false and is not cached', async () => {
  let up = false;
  const f = fakeFetch(url => {
    if (!up) return { status: 500, body: '' };
    return url.endsWith('mkdocs.yml') ? { status: 200, body: MKDOCS } : { status: 200, body: 'ok' };
  });
  const client = createManualClient({ fetchImpl: f.impl });
  assert.deepEqual(await client.index(), { ok: false, error: 'manual_index_unavailable' });
  assert.deepEqual(await client.page('a/b.md'), { ok: false, error: 'manual_page_unavailable' });
  const thrown = createManualClient({ fetchImpl: async () => { throw new Error('timeout'); } });
  assert.equal((await thrown.page('a/b.md')).ok, false);
  assert.equal((await thrown.index()).ok, false);
  up = true;
  assert.equal((await client.index()).ok, true);
  assert.equal((await client.page('a/b.md')).ok, true);
  // A mkdocs.yml with no Spanish nav is a failure, not an empty index.
  const empty = createManualClient({ fetchImpl: fakeFetch(() => ({ status: 200, body: 'site_name: x' })).impl });
  assert.deepEqual(await empty.index(), { ok: false, error: 'manual_index_unavailable' });
});

test('the two tools declare their schemas and run through the client', async () => {
  const f = fakeFetch(url => (url.endsWith('mkdocs.yml') ? { status: 200, body: MKDOCS } : { status: 200, body: '# P' }));
  const tools = manualTools(createManualClient({ fetchImpl: f.impl }));
  assert.deepEqual(Object.keys(tools), ['manual_index', 'manual_page']);
  assert.ok(tools.manual_index.inputSchema && tools.manual_page.inputSchema);
  assert.equal(tools.manual_page.inputSchema.safeParse({}).success, false);
  assert.equal(tools.manual_page.inputSchema.safeParse({ path: 'a/b.md' }).success, true);
  assert.match(tools.manual_index.description, /ONCE/);
  assert.match(tools.manual_page.description, /at most 2 pages/);
  const index = await tools.manual_index.execute({});
  assert.equal(index.ok, true);
  assert.match(index.index, /^- Inicio: index\.md$/m);
  assert.match(index.index, /- Comercial › Ventas › Gestión de ventas › Crear una factura de venta: comercial\/ventas\/crear-una-factura\/crear-una-factura\.md/);
  const page = await tools.manual_page.execute({ path: 'comercial/ventas/faq/faq.md' });
  assert.equal(page.url, 'https://help.etendo.ai/comercial/ventas/faq/faq/');
  assert.deepEqual(await tools.manual_page.execute({ path: '../x.md' }), { ok: false, error: 'invalid_path' });
});

test('trimManualPage removes the markdown escapes of the manual ("VERI\\*FACTU")', () => {
  const { content } = trimManualPage('# Verifactu\n\nEl sistema VERI\\*FACTU envía el campo nombre\\_campo y usa `a\\*b`.');
  assert.equal(content, '# Verifactu\n\nEl sistema VERIFACTU envía el campo nombre_campo y usa `a\\*b`.');
});
