import { tool } from 'ai';
import { z } from 'zod';
import { fixMarkdownEscapes } from './answerSanitizer.js';

/**
 * Native support (flag `copilot-native-support`, plan 11-30 F1): the Copilot answers how-to and
 * "where is X" questions itself from the Etendo manual (help.etendo.ai) instead of passing them to
 * ValerIA. Port of ValerIA's agent/docs_client.py: the index comes from the Spanish nav of
 * mkdocs.yml, the pages are the public markdown files, both cached for 15 minutes across all users.
 *
 * Nothing here is user-specific and no credential is involved: the manual is public.
 */

// Moved from etendosoftware/etendo-go-docs on 2026-11-18.
const RAW_BASE = 'https://raw.githubusercontent.com/etendo-ai/etendo-docs/main';
const DOCS_LOCALE = 'es';
const SITE_BASE = 'https://help.etendo.ai';
const CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_PAGE_CHARS = 12_000;

/** Lowercase slug segments ending in .md: nothing that can leave docs/<locale>/ ("../", "%2e", queries). */
const PAGE_PATH = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.md$/;

export function isValidManualPath(path) {
  return typeof path === 'string' && PAGE_PATH.test(path) && !path.includes('..');
}

/** Public link of a manual page: docs/es/a/b/c.md is served at https://help.etendo.ai/a/b/c/. */
export function manualPublicUrl(path) {
  let slug = path.replace(/\.md$/, '');
  if (slug === 'index') slug = '';
  else if (slug.endsWith('/index')) slug = slug.slice(0, -'/index'.length);
  return slug ? `${SITE_BASE}/${slug}/` : `${SITE_BASE}/`;
}

function indentOf(line) {
  return line.length - line.trimStart().length;
}

function unquote(text) {
  const t = text.trim();
  const quote = t[0];
  if ((quote === '"' || quote === "'") && t.endsWith(quote) && t.length >= 2) return t.slice(1, -1);
  return t;
}

/** "Title: value" of a nav item (the part after "- "), with an optionally quoted title. */
function splitNavItem(item) {
  const quoted = item.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')\s*:(?:\s+(.*))?$/);
  if (quoted) return { title: unquote(quoted[1]), value: (quoted[2] || '').trim() };
  const plain = item.match(/^(.*?):(?:\s+(.*))?$/);
  if (plain) return { title: plain[1].trim(), value: (plain[2] || '').trim() };
  return null; // "section/index.md": a landing page with no title of its own
}

/**
 * Flatten the Spanish nav of a mkdocs.yml into [{ title: "Section › Title", path }]. It reads only
 * `plugins > i18n > languages > (locale es) > nav`, by indentation: the file carries mkdocs-material
 * `!!python/name:` tags that a YAML parser would choke on, and nothing else of it is needed.
 */
export function parseManualNav(yamlText, locale = DOCS_LOCALE) {
  const lines = String(yamlText || '').split(/\r?\n/);
  const start = lines.findIndex(l => new RegExp(`^\\s*-\\s*locale:\\s*["']?${locale}["']?\\s*(#.*)?$`).test(l));
  if (start < 0) return [];
  const langIndent = indentOf(lines[start]);
  let navAt = -1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (indentOf(line) <= langIndent) break; // next language
    if (/^\s*nav:\s*(#.*)?$/.test(line)) { navAt = i; break; }
  }
  if (navAt < 0) return [];
  const navIndent = indentOf(lines[navAt]);

  const pages = [];
  const seen = new Set();
  const trail = []; // [{ indent, title }]
  for (let i = navAt + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = indentOf(line);
    if (indent <= navIndent) break;
    const dash = line.trim().match(/^-\s+(.*)$/);
    if (!dash) continue;
    while (trail.length && trail[trail.length - 1].indent >= indent) trail.pop();
    const entry = splitNavItem(dash[1].trim());
    if (!entry) continue;
    if (!entry.value) {
      trail.push({ indent, title: entry.title });
      continue;
    }
    const path = unquote(entry.value);
    if (isValidManualPath(path) && !seen.has(path)) {
      seen.add(path);
      pages.push({ title: [...trail.map(t => t.title), entry.title].join(' › '), path });
    }
  }
  return pages;
}

/** Trim a manual page for the model: no front matter, no HTML comments, no markdown escapes ("VERI\*FACTU"), bounded size. */
export function trimManualPage(markdown, max = MAX_PAGE_CHARS) {
  let text = String(markdown || '').replace(/\r\n/g, '\n');
  text = fixMarkdownEscapes(text.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/<!--[\s\S]*?-->/g, '').trim());
  if (text.length <= max) return { content: text, truncated: false };
  return { content: `${text.slice(0, max).trimEnd()}\n…`, truncated: true };
}

/**
 * The manual client: owns the caches (shared by every user of this process) and the fetches.
 * `now` and `fetchImpl` are injectable for tests.
 */
export function createManualClient({
  fetchImpl = fetch, now = () => Date.now(), rawBase = RAW_BASE, ttlMs = CACHE_TTL_MS, timeoutMs = FETCH_TIMEOUT_MS,
} = {}) {
  let indexCache = null; // { at, pages }
  const pageCache = new Map(); // path -> { at, result }

  async function fetchText(url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
    return response.text();
  }

  async function index() {
    if (indexCache && now() - indexCache.at < ttlMs) return { ok: true, pages: indexCache.pages };
    try {
      const pages = parseManualNav(await fetchText(`${rawBase}/mkdocs.yml`));
      if (!pages.length) return { ok: false, error: 'manual_index_unavailable' };
      indexCache = { at: now(), pages };
      return { ok: true, pages };
    } catch {
      return { ok: false, error: 'manual_index_unavailable' };
    }
  }

  async function page(rawPath) {
    const path = String(rawPath || '').trim().replace(/^\/+/, '');
    if (!isValidManualPath(path)) return { ok: false, error: 'invalid_path' };
    const hit = pageCache.get(path);
    if (hit && now() - hit.at < ttlMs) return hit.result;
    try {
      const { content, truncated } = trimManualPage(await fetchText(`${rawBase}/docs/${DOCS_LOCALE}/${path}`));
      const result = { ok: true, path, url: manualPublicUrl(path), content, ...(truncated ? { truncated: true } : {}) };
      pageCache.set(path, { at: now(), result });
      return result;
    } catch {
      return { ok: false, error: 'manual_page_unavailable' };
    }
  }

  return { index, page };
}

const defaultClient = createManualClient();

/** The two manual tools for the model; `client` is injectable for tests. */
export function manualTools(client = defaultClient) {
  return {
    manual_index: tool({
      description: [
        'List the pages of the Etendo user manual (in Spanish) as "Section › Title" with the path of each.',
        'Call it ONCE per question, to choose the page that best matches what the user asks, then read it',
        'with manual_page. Use these two tools for how-to, meaning and "where is X" questions.',
      ].join(' '),
      inputSchema: z.object({}),
      execute: async () => {
        const result = await client.index();
        if (!result.ok) return result;
        return { ok: true, index: result.pages.map(p => `- ${p.title}: ${p.path}`).join('\n') };
      },
    }),
    manual_page: tool({
      description: [
        'Read one page of the Etendo user manual by its path from manual_index (e.g.',
        '"comercial/ventas/crear-una-factura-de-venta/crear-una-factura-de-venta.md").',
        'Returns the page content and its public `url`. Read at most 2 pages per answer, and only',
        'paths that appear in manual_index. Answer only from what the page says.',
      ].join(' '),
      inputSchema: z.object({ path: z.string().min(1).max(300) }),
      execute: async ({ path }) => client.page(path),
    }),
  };
}
