import { vi } from 'vitest';

/** A minimal `fetch` Response stand-in covering every accessor the hooks use. */
export function jsonResponse(body, ok = true) {
  return Promise.resolve({
    ok,
    status: ok ? 200 : 500,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
    blob: () => Promise.resolve(new Blob(['%PDF-fake'], { type: 'application/pdf' })),
  });
}

/**
 * Replaces `globalThis.fetch` with a mock serving the header, the lines, an
 * session and the authenticated printable service. Any other URL throws, so a mis-mocked fixture
 * fails loudly instead of silently rendering a half-empty document.
 *
 * The caller is responsible for restoring the original fetch (capture it in
 * `beforeEach`, restore it in `afterEach`).
 *
 * @param {object} params
 * @param {string} params.headerPath    URL fragment identifying the header request
 * @param {string} params.linesPath     URL fragment identifying the lines request
 * @param {object} params.header        header record NEO would return
 * @param {object[]} [params.lines]     line records NEO would return
 * @param {object[]} params.printableRequests  requests made by the real UI hooks
 * @param {object} [params.session]     session payload (defaults to `{}`)
 * @returns {import('vitest').Mock} the installed fetch mock
 */
export function installDocumentPdfFetchMock({
  headerPath,
  linesPath,
  header,
  lines = [],
  printableRequests,
  session = {},
}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    const u = String(url);
    if (u.includes(headerPath)) return jsonResponse({ response: { data: [header] } });
    if (u.includes(linesPath)) return jsonResponse({ response: { data: lines } });
    if (u.endsWith('/session')) return jsonResponse({ response: { data: session } });
    if (u.includes('/doctemplateconfig?')) return jsonResponse({ configured: false });
    if (u === '/api/reports/printables') {
      printableRequests.push(JSON.parse(opts.body));
      return Promise.resolve(new Response('%PDF', { headers: { 'Content-Type': 'application/pdf' } }));
    }
    throw new Error(`Unexpected fetch in test: ${u}`);
  });
  globalThis.fetch = fetchMock;
  return fetchMock;
}
