// @covers gateway/src/docs/docs-page.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { registerDocsRoutes, renderDocsPage } from '../../src/docs/docs-page.ts';

const SCALAR_TAG = '<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.74.0/dist/browser/standalone.js"'
  + ' integrity="sha384-VXnKAz61Xwc3tbw1P+KKrUP7YbcsSl1Ik4is5UnogJyw9XEYZ5Ay/T1i0zPYtSZH" crossorigin="anonymous"></script>';

const html = renderDocsPage();

// Comments load nothing (the font license URLs live there).
const withoutComments = (text: string) => text.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, '');

/** data-configuration as the browser reads it: the attribute ends at the first raw quote. */
function configurationOf(page: string): Record<string, any> {
  const attribute = /data-configuration='([^']*)'/.exec(page)?.[1];
  assert.ok(attribute, 'the page carries data-configuration');
  return JSON.parse(attribute.replaceAll('&#39;', "'").replaceAll('&amp;', '&'));
}

test('the only external resource the page loads is the pinned Scalar script', () => {
  assert.equal(html.split(SCALAR_TAG).length, 2, 'the script tag carries the pinned URL, its hash and crossorigin, once');
  const rest = withoutComments(html.replace(SCALAR_TAG, ''));
  const css = withoutComments(configurationOf(html).customCss);
  for (const source of [rest, css]) {
    assert.doesNotMatch(source, /https?:\/\/|@import/);
    const loaded = [...source.matchAll(/(?:\s(?:src|href)=|url\()\s*["']?([^"')\s>]+)/g)].map((match) => match[1]);
    for (const reference of loaded) assert.match(reference, /^data:/);
  }
  assert.equal(rest.match(/url\(data:font\/woff2;base64,/g)?.length, 4, 'the fonts are inlined');
  assert.match(rest, /<link rel="icon" [^>]*href="data:image\/svg\+xml;base64,/);
});

test('Scalar is configured to stay self-hosted and light, with Test Request available', () => {
  assert.match(html, /data-url="\/api\/openapi\.json"/);
  const configuration = configurationOf(html);
  assert.equal(configuration.withDefaultFonts, false);
  assert.equal(configuration.hideClientButton, true);
  assert.equal(configuration.agent?.disabled, true);
  assert.equal(configuration.mcp?.disabled, true);
  assert.equal(configuration.showDeveloperTools, 'never');
  assert.equal(configuration.darkMode, false);
  assert.notEqual(configuration.hideTestRequestButton, true);
  assert.ok(configuration.customCss.trim().length > 0);
});

test('a theme with & and quotes reaches Scalar unchanged', (t) => {
  const css = `a::after { content: 'Q&A &amp; &#39;' }`;
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (path: any, ...rest: any[]) =>
    String(path).endsWith('scalar-theme.css') ? Buffer.from(css) : (read as any)(path, ...rest));
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  assert.equal(configurationOf(renderDocsPage()).customCss, css);
});

test('/api and its /docs alias answer the same HTML page', () => {
  const routes = new Map<string, (req: unknown, res: any) => unknown>();
  registerDocsRoutes({ get: (path, handler) => routes.set(path, handler) });
  assert.deepEqual([...routes.keys()], ['/api', '/docs']);
  for (const handler of routes.values()) {
    const answer: { type?: string; body?: string } = {};
    handler({}, { type: (type: string) => { answer.type = type; return { send: (body: string) => { answer.body = body; } }; } });
    assert.deepEqual(answer, { type: 'html', body: html });
  }
});

test('the page is branded as the Public API and does not advertise the /docs alias', () => {
  const header = /<header[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
  assert.match(header, />Public API</);
  assert.equal(header.match(/<img [^>]*alt="etendo\.ai"/g)?.length, 2, 'light and dark logos');
  assert.doesNotMatch(html.replace(/data:[^"')\s]+/g, ''), /\/docs\b/);
});

test('the page carries the copyright of both embedded fonts and the OFL notice', () => {
  for (const font of ['PlusJakartaSans', 'SpaceMono']) {
    const license = readFileSync(new URL(`../../public/docs/${font}-OFL.txt`, import.meta.url), 'utf8');
    const copyright = license.split('\n')[0].trim();
    assert.match(copyright, /^Copyright \d{4} /);
    assert.ok(html.includes(copyright), `${font}: ${copyright}`);
  }
  assert.match(html, /SIL Open Font License 1\.1, https:\/\/openfontlicense\.org/);
});
