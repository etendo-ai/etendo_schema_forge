import { readFileSync } from 'node:fs';

// The docs page shares the app's origin, so its renderer is pinned and checked by
// hash: a new or tampered CDN release cannot run there. Upgrade both together.
const SCALAR_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.74.0/dist/browser/standalone.js';
const SCALAR_SCRIPT_INTEGRITY = 'sha384-VXnKAz61Xwc3tbw1P+KKrUP7YbcsSl1Ik4is5UnogJyw9XEYZ5Ay/T1i0zPYtSZH';

type HtmlResponse = { type(contentType: string): { send(body: string): unknown } };
type HttpAdapterLike = {
  get(path: string, handler: (req: unknown, res: HtmlResponse) => unknown): unknown;
};

const readAsset = (name: string) => readFileSync(new URL(`../../public/docs/${name}`, import.meta.url));
const dataUri = (name: string, mimeType: string) => `data:${mimeType};base64,${readAsset(name).toString('base64')}`;
const escapeAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll("'", '&#39;');

const fontFace = (family: string, weight: number, file: string) =>
  `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${weight}; font-display: swap; src: url(${dataUri(file, 'font/woff2')}) format("woff2"); }`;

/**
 * Builds the API reference page. Fonts, logos and favicon are inlined (about 48 KB of
 * woff2 before base64) because only `/api`, `/api/openapi.json` and `/api/v1/*` are routed
 * to the gateway in production: a file under any other path would be answered by the
 * report server or the SPA (see docs/ops/cloudfront-alb-routing.md).
 */
export function renderDocsPage(): string {
  const scalarConfiguration = JSON.stringify({
    theme: 'none',
    darkMode: false,
    // Scalar would otherwise load Inter and JetBrains Mono from fonts.scalar.com.
    withDefaultFonts: false,
    // Scalar shows these two only on local hosts; both send the document to its services.
    agent: { disabled: true },
    showDeveloperTools: 'never',
    // "Open API Client" leads to client.scalar.com, where users could enter their API key.
    // Test Request keeps working: it opens on this page.
    hideClientButton: true,
    // Without this, local hosts show "Generate SDKs & MCP", a promotion of Scalar's services.
    mcp: { disabled: true },
    customCss: readAsset('scalar-theme.css').toString('utf8'),
  });

  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Etendo Public API · Beta</title>
  <link rel="icon" type="image/svg+xml" href="${dataUri('etendoai-badge-color.svg', 'image/svg+xml')}">
  <style>
/* Fonts embedded below, subset from the originals:
   Plus Jakarta Sans: Copyright 2020 The Plus Jakarta Sans Project Authors (https://github.com/tokotype/PlusJakartaSans)
   Space Mono: Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono)
   Both under the SIL Open Font License 1.1, https://openfontlicense.org */
${fontFace('Plus Jakarta Sans', 400, 'PlusJakartaSans-Regular.woff2')}
${fontFace('Plus Jakarta Sans', 700, 'PlusJakartaSans-Bold.woff2')}
${fontFace('Space Mono', 400, 'SpaceMono-Regular.woff2')}
${fontFace('Space Mono', 700, 'SpaceMono-Bold.woff2')}
${readAsset('shell.css').toString('utf8')}
  </style>
</head><body>
  <script>
    // Applies the mode Scalar saved before it loads, so a reload in dark mode does not
    // flash light. Scalar owns these body classes from then on.
    try {
      const mode = localStorage.getItem('colorMode');
      if (mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.body.classList.add('dark-mode');
    } catch { /* storage blocked: stay light */ }
  </script>
  <header class="etendo-header">
    <img class="etendo-logo etendo-logo-light" src="${dataUri('etendoai-horizontal-black.svg', 'image/svg+xml')}" alt="etendo.ai">
    <img class="etendo-logo etendo-logo-dark" src="${dataUri('etendoai-horizontal-color.svg', 'image/svg+xml')}" alt="etendo.ai">
    <span class="etendo-title">Public API</span>
    <span class="etendo-beta">Beta</span>
  </header>
  <div class="etendo-notice">This API is in beta. The contract and limits may change while the public API is being validated.</div>
  <script id="api-reference" data-url="/api/openapi.json" data-configuration='${escapeAttribute(scalarConfiguration)}'></script>
  <script src="${SCALAR_SCRIPT_URL}" integrity="${SCALAR_SCRIPT_INTEGRITY}" crossorigin="anonymous"></script>
</body></html>`;
}

/**
 * Serves the page on /api, its public address, and on /docs, an alias that only works when
 * the gateway is reached directly. Neither has an app-session guard or needs an API key;
 * data operations under /api/v1 still do (PublicApiKeyGuard).
 */
export function registerDocsRoutes(adapter: HttpAdapterLike): void {
  // Built once at startup on purpose: a missing asset fails at boot, not on a request.
  const page = renderDocsPage();
  const serve = (_req: unknown, res: HtmlResponse) => res.type('html').send(page);
  adapter.get('/api', serve);
  adapter.get('/docs', serve);
}
