/**
 * Flag `support-code-index` (Epic ETP-3504, 12-15): the support agent reads the product's backend code from a LOCAL index
 * (a directory with shallow copies of the source trees, see scripts/build-code-index.sh) instead of GitHub code
 * search, which does not index etendo_core nor com.etendoerp.go.
 *
 * - `codeIndexDir()`: the index directory, only when AI_BFF_CODE_INDEX_DIR points at a directory with the manifest
 *   the builder writes last AND ripgrep can run. Anything else is "no index": the GitHub search stays in use.
 * - `searchCodeIndex()`: terms -> files (ripgrep, fixed strings, one pass per term) -> ranked like the core's
 *   SupportCodeRanker (source > model XML > docs > tests; weighted distinct-term coverage in path and content, area
 *   hint) -> the best five with a ±6 lines excerpt around the densest cluster of terms, masked.
 * - `readCodeIndex()`: an excerpt (at most 200 lines) of a file of the index, masked; the path can never leave the index.
 *
 * Everything returned is DATA for the model, for its own understanding: the tool wrappers (codeSearchTool.js) add
 * the guidance line, and the stream redaction (answerSanitizer.js) keeps it away from the browser.
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';

export const MANIFEST = '.code-index-manifest.txt';
const RG_TIMEOUT_MS = 8_000;
export const MAX_RESULTS = 5;
export const MAX_READ_LINES = 200;
const WINDOW = 6; // lines of context on each side of the best match
const MAX_LINE = 240;
const MAX_FRAGMENT = 1_600;
const MAX_WORDS_TERMS = 6;
const MAX_QUERY = 300;
/** Candidates whose excerpt is read to measure how close together the terms are. */
const RERANK = 15;
/** A best candidate holding this share of the terms is good enough: no weaker search pass. */
const GOOD_COVERAGE = 0.7;
export const SECRET_MASK = '<secreto>';

// --- the index (manifest) ---

const manifests = new Map(); // dir -> { mtimeMs, index }

/** `{dir, real, files: [{path, lower, bytes}], bytes: Map(path -> bytes)}` of an index directory; null when it is not one. */
function loadIndex(dir) {
  try {
    const manifest = join(dir, MANIFEST);
    const mtimeMs = statSync(manifest).mtimeMs;
    const cached = manifests.get(dir);
    if (cached && cached.mtimeMs === mtimeMs) return cached.index;
    const files = readFileSync(manifest, 'utf8').split('\n').filter(Boolean).map(line => {
      const [path, bytes] = line.split('\t');
      return { path, lower: path.toLowerCase(), bytes: Number(bytes) || 0 };
    });
    if (!files.length) return null;
    const index = { dir, files, bytes: new Map(files.map(f => [f.path, f.bytes])) };
    manifests.set(dir, { mtimeMs, index });
    return index;
  } catch {
    return null;
  }
}

function rgBinary(env = process.env) {
  return env.AI_BFF_RG_BIN || 'rg';
}

const rgChecks = new Map();
function rgWorks(bin) {
  if (!rgChecks.has(bin)) {
    try { execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 3_000 }); rgChecks.set(bin, true); } catch { rgChecks.set(bin, false); }
  }
  return rgChecks.get(bin);
}

/** The loaded index when `AI_BFF_CODE_INDEX_DIR` points at a built one and ripgrep runs; null otherwise (GitHub fallback). */
export function codeIndexDir(env = process.env) {
  const dir = typeof env.AI_BFF_CODE_INDEX_DIR === 'string' ? env.AI_BFF_CODE_INDEX_DIR.trim() : '';
  if (!dir || !existsSync(dir)) return null;
  const index = loadIndex(dir);
  return index && rgWorks(rgBinary(env)) ? index : null;
}

// --- terms (port of the core's SupportCodeTerms) ---

const fold = text => String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'when', 'what', 'how', 'why', 'does', 'did', 'are', 'was',
  'can', 'not', 'any', 'all', 'its', 'into', 'than', 'then', 'also', 'has', 'have', 'had', 'will',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'en', 'que', 'se', 'si', 'es', 'son',
  'por', 'para', 'como', 'con', 'sin', 'sobre', 'entre', 'cuando', 'donde', 'porque', 'cual', 'cuales', 'mi', 'su',
  'sus', 'lo', 'le', 'les', 'ya', 'hay', 'ser', 'esta', 'este', 'esto', 'pasa', 'puedo', 'puede', 'tiene', 'tengo',
  'uno', 'mas', 'muy', 'ese', 'esa', 'nuestro', 'nuestra', 'ahora', 'luego', 'despues', 'antes',
  'allowed', 'allow', 'allows', 'accept', 'accepts', 'accepted', 'possible', 'should', 'would', 'could', 'about', 'which',
  'pueden', 'acepta', 'permite', 'permitido', 'permitida', 'hace', 'hacer', 'tienen',
]);

/** Terms that say little on their own: kept, with half the weight. */
const GENERIC = new Set([
  'delete', 'deleted', 'draft', 'error', 'number', 'value', 'values', 'check', 'set', 'get', 'user', 'data', 'name',
  'type', 'list', 'new', 'old', 'item', 'items', 'record', 'records', 'field', 'fields', 'case', 'reuse', 'reused',
  'behaviour', 'behavior', 'limit', 'max', 'maximum', 'code', 'update', 'create', 'save', 'open', 'close', 'show',
  'invoice', 'payment', 'order', 'product', 'customer', 'bpartner', 'vendor', 'sales', 'purchase',
]);

/** Spanish (no accents) product words to the English technical terms of the code: the first is searched, all count. */
const ES_EN = new Map(Object.entries({
  factura: ['invoice'], facturas: ['invoice'], facturacion: ['invoice'],
  numero: ['documentno', 'sequence'], numeracion: ['sequence', 'documentno'], secuencia: ['sequence'], correlativo: ['sequence'],
  extracto: ['statement'], extractos: ['statement'], banco: ['bank'], bancario: ['bank'], bancaria: ['bank'],
  pago: ['payment'], pagos: ['payment'], cobro: ['receipt', 'payment'], cobros: ['receipt', 'payment'],
  iva: ['tax'], impuesto: ['tax'], impuestos: ['tax'], vencimiento: ['duedate', 'paymentterm'], vence: ['duedate'],
  borrador: ['draft'], completar: ['complete', 'process'], completada: ['complete', 'processed'], completado: ['complete', 'processed'],
  anular: ['void', 'reverse'], anulada: ['void', 'reverse'], borrar: ['delete'], eliminar: ['delete'],
  producto: ['product'], productos: ['product'], cliente: ['bpartner', 'customer'], clientes: ['bpartner', 'customer'],
  proveedor: ['bpartner', 'vendor'], moneda: ['currency'], monedas: ['currency'], divisa: ['currency'],
  redondeo: ['rounding', 'precision'], redondea: ['rounding', 'precision'], periodo: ['period'], cerrado: ['closed', 'period'],
  pendiente: ['outstanding'], condiciones: ['paymentterm', 'term'], cuenta: ['account'], financiera: ['financial'],
  longitud: ['length'], nombre: ['name'], editar: ['edit', 'readonly'], modificar: ['edit', 'readonly'],
  importe: ['amount'], total: ['total', 'grandtotal'], linea: ['line'], lineas: ['line'],
  duplicado: ['duplicate'], duplicada: ['duplicate'], saldo: ['balance'], albaran: ['shipment', 'inout'],
  pedido: ['order'], descuento: ['discount'], importar: ['import'], importacion: ['import'],
  asiento: ['posting', 'accounting'], contabilizar: ['posting'], almacen: ['warehouse'], existencias: ['stock', 'storage'],
}));

const WORD = /[\p{L}\p{N}_]{2,40}/gu;

function weightOf(term) {
  if (GENERIC.has(term)) return 0.5;
  return term.includes('_') || term.length >= 9 || /\d/.test(term) ? 1.5 : 1;
}

/** The terms of a search: `{primary, aliases[], weight}`, no accents or filler, Spanish folded to English, at most six. */
export function parseTerms(terms, query) {
  const words = [];
  const add = text => {
    if (typeof text !== 'string') return;
    for (const m of text.slice(0, MAX_QUERY).matchAll(WORD)) words.push(m[0]);
  };
  if (Array.isArray(terms)) terms.forEach(add);
  add(query);
  const out = [];
  const seen = new Set();
  for (const word of words) {
    const folded = fold(word);
    if ((folded.length < 3 && folded !== 'vat') || STOP.has(folded)) continue;
    const english = ES_EN.get(folded) || [folded];
    const primary = english[0];
    if (seen.has(primary)) continue;
    seen.add(primary);
    out.push({ primary, aliases: [...new Set([...english, folded])], weight: weightOf(primary) });
    if (out.length >= MAX_WORDS_TERMS) break;
  }
  return out;
}

/** The `n` most distinctive terms (weight, then how rare the term is in this index; ties keep the given order), in the given order. */
function heaviest(terms, n, rarity = terms.map(() => 1)) {
  const rank = new Map(terms.map((t, i) => [t.primary, t.weight * (0.5 + rarity[i])]));
  const keep = new Set([...terms].sort((a, b) => rank.get(b.primary) - rank.get(a.primary)).slice(0, n).map(t => t.primary));
  return terms.filter(t => keep.has(t.primary));
}

// --- ranking (port of the core's SupportCodeRanker; no GitHub order to lean on, so term density instead) ---

const TEST_PATH = /(^|\/)(tests?|__tests__|src-test|e2e|mcp-tests|fixtures?|mocks?|testdata|cypress)(\/|$)|\.(test|spec|vitest)\.[a-z]+$|Tests?\.java$/i;
const DOC_PATH = /\.(md|mdx|txt|rst|adoc)$|(^|\/)(docs?|plans?|pending|agent-prompts|proposals?)(\/|$)|(^|\/)(feedback|proposal|readme|changelog)[^/]*$/i;
const I18N_PATH = /(^|\/)(i18n|locales?|translations?|lang|languages)(\/|$)|_[a-z]{2}_[A-Z]{2}\.(xml|properties)$|\.po$/i;
const SOURCE_EXT = /\.(java|js|jsx|mjs|ts|tsx|sql|py|kt|groovy|xsql)$/i;
/** Screen components: they show what the server decides, they rarely decide it. */
const VIEW_EXT = /\.(jsx|tsx)$/i;
const MODEL_XML = /(^|\/)src-db\/database\/(model|sourcedata)\/.+\.xml$|\.xsql$/i;
const DECISIONS = /(^|\/)artifacts\/[^/]+\/decisions\.json$/;

/** Multiplier for the kind of file: more than 1 for source, much less for what only talks about the code. */
export function kind(path, aboutMessages = false) {
  if (TEST_PATH.test(path)) return 0.35;
  if (DOC_PATH.test(path)) return 0.3;
  if (I18N_PATH.test(path)) return aboutMessages ? 0.8 : 0.3;
  if (VIEW_EXT.test(path)) return 1.1;
  if (SOURCE_EXT.test(path) || MODEL_XML.test(path)) return 1.4;
  if (DECISIONS.test(path)) return 1.2;
  return 0.8;
}

function areaWords(area) {
  switch (typeof area === 'string' ? area.toLowerCase() : '') {
    case 'invoice': return ['invoice', 'docno', 'documentno'];
    case 'payment': return ['payment', 'finaccount', 'fin_', 'financial', 'paymentterm'];
    case 'bank': return ['bank', 'statement', 'finaccount', 'financial'];
    case 'product': return ['product'];
    case 'tax': return ['tax'];
    case 'accounting': return ['acct', 'accounting', 'period', 'posting', 'fact'];
    default: return [];
  }
}

const hasAlias = (term, text) => term.aliases.some(alias => text.includes(alias));

// --- masking (port of SupportCodeSearch.maskSecrets + SupportGithubInsights.mask, line count preserved) ---

/** Credential shapes recognisable on their own, wherever they are. */
const TOKEN_SHAPES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, block => SECRET_MASK + '\n'.repeat((block.match(/\n/g) || []).length)],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g],
  [/\bbearer[ \t]+[A-Za-z0-9._~+/=-]{12,}/gi],
  // Long opaque strings (keys, hashes, base64 blobs). Unlike the core, one made of letters only is kept: a 40+ letter
  // identifier is a test method name, a key or a hash always has digits.
  [/\b(?=[A-Za-z0-9+/_=-]*\d)[A-Za-z0-9+/_=-]{40,}\b/g],
];
/** `password = "x"`, `"apiKey": "x"`, `client_secret=x`: the value goes, the name stays. */
const ASSIGNMENT = /(pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|authorization|credential)(["']?[ \t]*[:=][ \t]*)(["']?)[^\s"',;)}]+/gi;
/** What must not reach the model's mouth: e-mails, links, long numbers, internal ticket keys. */
const PERSONAL = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/gu, '<email>'],
  [/https?:\/\/[^\s"'<>)]+/g, '<enlace>'],
  [/\b\d{9,}\b/g, '<n>'],
  [/[ \t]*\(?\b(ETP|EGS|ETGO|ETMS)-\d+\b\)?/g, ''],
];

/** Masks credentials and personal data in a code excerpt; the number of lines is unchanged. */
export function maskCode(text) {
  let t = String(text ?? '');
  for (const [pattern, replacer] of TOKEN_SHAPES) t = t.replace(pattern, replacer || SECRET_MASK);
  t = t.replace(ASSIGNMENT, (_m, name, sep2, quote) => `${name}${sep2}${quote}${SECRET_MASK}`);
  for (const [pattern, replacement] of PERSONAL) t = t.replace(pattern, replacement);
  return t.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');
}

/** Files that hold secrets or sit under a directory that does: never returned (the builder already leaves them out). */
export const SECRET_PATH = /(^|\/)(\.env[^/]*|[^/]*\.(pem|key|p12|pfx|jks|keystore|crt)|[^/]*secrets?[^/]*|[^/]*credentials?[^/]*|id_[rd]sa[^/]*|[^/]*\.tfstate|[^/]*\.tfvars|\.npmrc|\.netrc|\.ssh|\.aws|\.gnupg)(\/|$)/i;

// --- ripgrep ---

function runRg(bin, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, timeout: RG_TIMEOUT_MS, maxBuffer: 1 << 26, encoding: 'utf8' }, (error, stdout) => {
      // Exit code 1 is "no match", not a failure.
      if (error && error.code !== 1) reject(error);
      else resolve(stdout || '');
    });
  });
}

/** `Map(path -> number of matching lines)` of the files of the index that contain any alias of the term. */
async function filesWith(index, term, bin) {
  const args = ['-c', '-i', '-F', '--no-config', '--no-ignore', '--no-messages', '--with-filename', '-g', '!.code-index*'];
  for (const alias of term.aliases) args.push('-e', alias);
  args.push('--', '.');
  const out = await runRg(bin, args, index.dir);
  const counts = new Map();
  for (const line of out.split('\n')) {
    const at = line.lastIndexOf(':');
    if (at < 0) continue;
    const path = line.slice(0, at).replace(/^\.\//, '');
    if (index.bytes.has(path)) counts.set(path, Number(line.slice(at + 1)) || 0);
  }
  return counts;
}

// --- search ---

/** Bit i set when the line holds any alias of term i. */
function lineMasks(lines, terms) {
  return lines.map(line => {
    const lower = line.toLowerCase();
    let mask = 0;
    terms.forEach((t, i) => { if (hasAlias(t, lower)) mask |= 1 << i; });
    return mask;
  });
}

/** The best ±WINDOW window of a file: the centre line with the most (weighted) distinct terms around it. */
function bestWindow(lines, terms) {
  const masks = lineMasks(lines, terms);
  const prefix = terms.map(() => new Int32Array(lines.length + 1));
  masks.forEach((mask, i) => terms.forEach((_t, t) => { prefix[t][i + 1] = prefix[t][i] + ((mask >> t) & 1); }));
  let best = null;
  masks.forEach((mask, centre) => {
    if (!mask) return;
    const from = Math.max(0, centre - WINDOW);
    const to = Math.min(lines.length - 1, centre + WINDOW);
    let score = 0;
    let weight = 0;
    let hits = 0;
    terms.forEach((t, k) => {
      weight += t.weight;
      const n = prefix[k][to + 1] - prefix[k][from];
      if (n > 0) { score += t.weight; hits += n; }
    });
    if (!best || score > best.score || (score === best.score && hits > best.hits)) best = { centre, from, to, score, hits, share: weight ? score / weight : 0 };
  });
  return best;
}

/** Lines `from..to` (0-based, inclusive) numbered `n| text`, masked, each cut to MAX_LINE, the whole to MAX_FRAGMENT. */
function excerpt(lines, from, to) {
  const masked = maskCode(lines.slice(from, to + 1).join('\n')).split('\n');
  const out = [];
  let size = 0;
  for (let i = 0; i < masked.length; i++) {
    const text = masked[i].replace(/\s+$/, '');
    const line = `${from + i + 1}| ${text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text}`;
    if (size + line.length > MAX_FRAGMENT && out.length) break;
    out.push(line);
    size += line.length + 1;
  }
  return out.join('\n');
}

function splitLines(text) {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Searches the index.
 *
 * @param {{index: object, terms?: string[], query?: string, area?: string, env?: object}} params
 * @returns {Promise<{status: 'found'|'not_found'|'unavailable', results: Array<{repo, path, lines, fragmento}>}>}
 */
export async function searchCodeIndex({ index, terms, query, area, env = process.env }) {
  try {
    const parsed = parseTerms(terms, query);
    if (!parsed.length) return { status: 'not_found', results: [] };
    const bin = rgBinary(env);
    const perTerm = await Promise.all(parsed.map(t => filesWith(index, t, bin)));

    // Where each term is: in the content (ripgrep) or in the path.
    const present = new Map(); // path -> bitmask of terms present
    const mark = (path, i) => present.set(path, (present.get(path) || 0) | (1 << i));
    perTerm.forEach((counts, i) => counts.forEach((_n, path) => mark(path, i)));
    const inPath = path => parsed.reduce((m, t, i) => (hasAlias(t, path.toLowerCase().slice(path.indexOf('/') + 1)) ? m | (1 << i) : m), 0);
    for (const file of index.files) {
      const mask = inPath(file.path);
      if (mask) parsed.forEach((_t, i) => { if (mask & (1 << i)) mark(file.path, i); });
    }

    // How rare each term is in this index: a rare term says more than one found in thousands of files.
    const total = Math.max(2, index.files.length);
    // (A term found nowhere is the least useful of all, not the rarest.)
    const rarity = perTerm.map(counts => (counts.size ? Math.min(1, Math.max(0.1, Math.log(total / counts.size) / Math.log(total))) : 0.1));
    const aboutMessages = parsed.some(t => t.aliases.some(a => ['message', 'msg', 'translation', 'label'].includes(a)));
    const boost = areaWords(area);

    const coverage = path => {
      const mask = present.get(path) || 0;
      let all = 0;
      let got = 0;
      parsed.forEach((t, i) => { all += t.weight; if (mask & (1 << i)) got += t.weight; });
      return all ? got / all : 0;
    };
    const score = path => {
      const lower = path.toLowerCase();
      const bytes = Math.max(1, index.bytes.get(path) || 1);
      let base = 0;
      parsed.forEach((t, i) => {
        const weight = t.weight * (0.5 + rarity[i]);
        const body = perTerm[i].get(path);
        if (hasAlias(t, lower.slice(lower.indexOf('/') + 1))) base += weight * 3;
        if (body) base += weight * (2 + Math.min(1, (body * 1000) / bytes / 2));
      });
      let mult = kind(path, aboutMessages) * (0.4 + 0.6 * coverage(path));
      if (boost.some(w => lower.includes(w))) mult *= 1.25;
      return base * mult;
    };

    // Passes: every term, then the heaviest three, then the heaviest two (each only when it differs).
    const subsets = [parsed.map((_t, i) => i)];
    for (const n of [3, 2]) {
      if (parsed.length > n) subsets.push(heaviest(parsed, n, rarity).map(t => parsed.indexOf(t)));
    }
    const chosen = new Set();
    let ranked = [];
    for (let pass = 0; pass < subsets.length; pass++) {
      const need = subsets[pass].reduce((m, i) => m | (1 << i), 0);
      for (const [path, mask] of present) if ((mask & need) === need) chosen.add(path);
      ranked = [...chosen].map(path => ({ path, pre: score(path) })).sort((a, b) => b.pre - a.pre || (a.path < b.path ? -1 : 1));
      if (ranked.length >= MAX_RESULTS && coverage(ranked[0].path) >= GOOD_COVERAGE) break;
    }
    if (!ranked.length) return { status: 'not_found', results: [] };

    // The densest cluster of terms of each of the best files decides their final order and is the excerpt.
    const top = ranked.slice(0, RERANK);
    const read = await Promise.all(top.map(async c => {
      try {
        const lines = splitLines(await readFile(join(index.dir, c.path), 'utf8'));
        const window = bestWindow(lines, parsed);
        return { ...c, lines, window, final: c.pre * (0.6 + 0.4 * (window ? window.share : 0)) };
      } catch {
        return null;
      }
    }));
    const results = read.filter(Boolean)
      .sort((a, b) => b.final - a.final || (a.path < b.path ? -1 : 1))
      .slice(0, MAX_RESULTS)
      .map(c => {
        const from = c.window ? c.window.from : 0;
        const to = c.window ? c.window.to : Math.min(c.lines.length - 1, 2 * WINDOW);
        const slash = c.path.indexOf('/');
        return {
          repo: c.path.slice(0, slash),
          path: c.path,
          lines: `${from + 1}-${to + 1}`,
          fragmento: excerpt(c.lines, from, to),
        };
      })
      .filter(r => !SECRET_PATH.test(r.path));
    return results.length ? { status: 'found', results } : { status: 'not_found', results: [] };
  } catch {
    return { status: 'unavailable', results: [] };
  }
}

// --- read_code ---

/**
 * An excerpt of one file of the index.
 *
 * @param {{index: object, path: string, from?: number, to?: number}} params 1-based inclusive lines; at most 200
 * @returns {Promise<{status: 'found'|'not_found'|'unavailable', path?, from?, to?, totalLines?, content?}>}
 */
export async function readCodeIndex({ index, path, from = 1, to }) {
  try {
    if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path) || path.split(/[\\/]/).includes('..') || SECRET_PATH.test(path)) {
      return { status: 'not_found' };
    }
    const normal = path.replace(/^\.\//, '');
    // Only what the builder indexed: a path that is not in the manifest does not exist for the model.
    if (!index.bytes.has(normal)) return { status: 'not_found' };
    const abs = join(index.dir, normal);
    const real = await realpath(abs);
    const root = await realpath(index.dir);
    if (real !== root && !real.startsWith(root + sep)) return { status: 'not_found' }; // a link pointing out of the index
    if (!(await lstat(abs)).isFile()) return { status: 'not_found' };
    const lines = splitLines(await readFile(real, 'utf8'));
    const start = Math.max(1, Math.floor(Number(from)) || 1);
    if (start > Math.max(1, lines.length)) return { status: 'not_found' };
    const wanted = Number.isFinite(Number(to)) && to !== undefined ? Math.floor(Number(to)) : start + 59;
    const end = Math.min(lines.length, Math.max(start, wanted), start + MAX_READ_LINES - 1);
    const masked = maskCode(lines.slice(start - 1, end).join('\n')).split('\n');
    const content = masked.map((text, i) => `${start + i}| ${text.length > 400 ? `${text.slice(0, 400)}…` : text}`).join('\n');
    return { status: 'found', path: normal, from: start, to: end, totalLines: lines.length, content };
  } catch {
    return { status: 'unavailable' };
  }
}
