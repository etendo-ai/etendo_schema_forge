/**
 * Last line of defence for native support answers (port of ValerIA's `sanitize_answer`,
 * support-agent-go-adk/agent/callbacks.py): whatever the model was told by injected data, the user
 * never gets a link outside Etendo's own sites nor anything shaped like a credential, and the
 * assistant stays silent about "I have no date" unless the user asked when.
 */

export const ALLOWED_LINK_HOSTS = new Set(['help.etendo.ai', 'app.etendo.ai', 'etendo.ai', 'www.etendo.ai']);

const MD_LINK_RE = /\[([^\]]*)\]\(\s*<?((?:[^()\s>]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\s*\)/g;
const URL_RE = /\b(?:https?|ftp):\/\/[^\s<>()[\]]+|\bwww\.[^\s<>()[\]]+/gi;
const SECRET_RE = new RegExp(
  '\\b(?:AKIA|ASIA)[A-Z0-9]{16}\\b|\\bgh[pousr]_[A-Za-z0-9]{20,}\\b|\\bsk-[A-Za-z0-9_-]{20,}\\b'
  + '|\\bxox[abprs]-[A-Za-z0-9-]{10,}\\b|-----BEGIN [A-Z ]*PRIVATE KEY-----', 'g');
// The model builds help links from the docs path ("…/modelo-303/modelo-303.md"); the public site
// serves them without ".md" and with a trailing slash.
const HELP_MD_RE = /(https?:\/\/(?:www\.)?help\.etendo\.ai\/[^\s)>\]"'#?]*?)\.md(?=[#?)>\]\s"']|\.?$|\.(?=\s))/gi;

// "I have no date" talk. Conservative: only these phrasings; a whole sentence goes only if it is
// just that clause.
const NO_DATE_RE = new RegExp([
  '\\bno (?:tengo|tenemos|hay|contamos con|dispongo de)\\s+(?:una\\s+|ninguna\\s+)?fechas?\\b',
  '\\bsin fecha\\b',
  '\\bno (?:puedo|podemos) (?:dar|confirmar)(?:te|les|le)?\\s+(?:una\\s+)?(?:fechas?|cu[aá]ndo|plazos?)\\b',
  '\\bno te (?:puedo |podemos )?(?:dar|confirmar)\\s+(?:una\\s+)?fecha\\b',
  // "No tengo más detalles que compartir sobre cuándo estará disponible"
  '\\bno (?:tengo|tenemos|dispongo de|contamos con) m[aá]s (?:detalles|informaci[oó]n|datos)\\b[^.!?\\n]*?\\bcu[aá]ndo\\b',
].join('|'), 'i');
const ASKS_WHEN_RE = /cu[aá]ndo|fecha|plazo/i;
const SENTENCE_SPLIT_RE = /(?<=[.!?])\s+/;
const LEADING_CONNECTOR_RE = /^\s*(?:pero|aunque|y|por ahora|de momento|todav[ií]a)\s+/i;

// Roadmap policy (12-01): the assistant never claims anything about the plan beyond "lo estamos
// evaluando" (and only when the roadmap data says so). A whole sentence that says "no tengo información
// sobre los planes", "no tengo acceso a la hoja de ruta" or "no está contemplado" goes.
const NO_PLAN_CLAIM_RE = new RegExp([
  '\\bno (?:tengo|tenemos|dispongo de|contamos con|hay)\\s+(?:ninguna\\s+)?(?:informaci[oó]n|datos|acceso|constancia)\\b[^.!?\\n]*\\b(?:planes|plan de producto|hoja de ruta|roadmap)\\b',
  '\\bno (?:tengo|tenemos|dispongo de|contamos con)\\s+(?:informaci[oó]n|datos)\\s+(?:que confirme|para confirmar)\\b[^.!?\\n]*\\b(?:planes|app|aplicaci[oó]n|funci[oó]n|funcionalidad)\\b',
  '\\bno (?:est[aá]|figura|aparece) (?:contemplad[oa]|(?:en|dentro d)el (?:plan|roadmap|hoja de ruta))\\b',
].join('|'), 'i');

export function linkAllowed(url) {
  let parsed;
  try {
    parsed = new URL(url.includes('://') ? url : `https://${url}`);
  } catch {
    return false;
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    && ALLOWED_LINK_HOSTS.has(parsed.hostname.toLowerCase())
    && !parsed.username && !parsed.password;
}

function stripNoDateSentence(sentence) {
  if (!NO_DATE_RE.test(sentence)) return sentence;
  const endPunct = sentence.match(/[.!?]+\s*$/);
  const body = endPunct ? sentence.slice(0, endPunct.index) : sentence;
  const tail = endPunct ? endPunct[0] : '';
  const clauses = body.split(/(?<=[,;])/);
  const kept = clauses.filter(c => !NO_DATE_RE.test(c));
  if (!kept.length) return '';
  let out = kept.join('').trim().replace(/[,;]+$/, '').trim();
  if (kept.length !== clauses.length && NO_DATE_RE.test(clauses[0])) {
    // leading clause removed ("No tengo fecha, pero está previsto"): drop the connector
    out = out.replace(LEADING_CONNECTOR_RE, '');
    out = out.slice(0, 1).toUpperCase() + out.slice(1);
  }
  return out + tail;
}

/** Remove "no date" talk unless the user's message asks when. Lines without it are untouched. */
export function stripNoDateTalk(text, query) {
  if (ASKS_WHEN_RE.test(query || '')) return text;
  if (!NO_DATE_RE.test(text)) return text;
  const out = text.split('\n').map(line => {
    if (!NO_DATE_RE.test(line)) return line;
    return line.split(SENTENCE_SPLIT_RE).map(stripNoDateSentence).filter(s => s.trim()).join(' ');
  }).join('\n');
  return out === text ? text : out.replace(/\n{3,}/g, '\n\n').trim();
}

/** Drops the sentences that claim something about the plan ("no tengo información sobre los planes..."). */
export function stripNoPlanClaims(text) {
  if (!NO_PLAN_CLAIM_RE.test(text)) return text;
  const out = text.split('\n').map(line => {
    if (!NO_PLAN_CLAIM_RE.test(line)) return line;
    return line.split(SENTENCE_SPLIT_RE).filter(sentence => !NO_PLAN_CLAIM_RE.test(sentence)).join(' ');
  }).join('\n');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** `query` null/undefined skips the date guard (links and credentials are always cleaned). */
// "password: x", "token=x", "api_key: x": the value goes, the label stays. For file text given to the model.
const LABELLED_SECRET_RE = /(\b(?:password|passwd|pwd|contrase(?:ñ|n)a|secret|client[_-]?secret|token|api[_-]?key|apikey|authorization)\b["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;]+/gi;

/** Masks known credentials (key patterns and "password: value" lines) in a text that is not an answer. */
export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return text;
  return text.replace(SECRET_RE, '[dato oculto]').replace(LABELLED_SECRET_RE, '$1[dato oculto]');
}

// The help manual escapes the asterisk of the fiscal system's name ("VERI\*FACTU"); copied as it is, the
// escape shows up as a stray backslash or breaks the emphasis of the whole sentence. Written as one word.
export const VERIFACTU_SPELLING = 'Verifactu'; // the one place to change how the term is written
const VERIFACTU_RE = /VERI[\\*]+FACTU/gi;
const CODE_RE = /(```[\s\S]*?```|`[^`\n]*`)/;
// Only ONE escaped "*" or "_" between two alphanumeric runs ("nombre\_campo"): "\*\*texto\*\*", "5\*3\*2" and
// paths like "C:\_backup" are left as they are.
const ESCAPED_IN_WORD_RE = /(?<![\p{L}\p{N}\\*_])([\p{L}\p{N}]+)\\([*_])([\p{L}\p{N}]+)(?![\p{L}\p{N}\\*_])/gu;

/**
 * Removes the markdown escapes the user would see as a stray backslash: "VERI\*FACTU" becomes VERIFACTU_SPELLING and a
 * lone escaped "*" or "_" inside a word ("nombre\_campo") loses its backslash. Code (fenced or inline) is left alone.
 */
export function fixMarkdownEscapes(text) {
  if (typeof text !== 'string' || !(text.includes('\\') || /VERI\*FACTU/i.test(text))) return text;
  return text.split(CODE_RE).map((part, i) => (i % 2 === 1
    ? part
    : part.replace(VERIFACTU_RE, VERIFACTU_SPELLING).replace(ESCAPED_IN_WORD_RE, '$1$2$3'))).join('');
}

export function sanitizeAnswer(text, query) {
  if (typeof text !== 'string' || !text) return text;
  let out = fixMarkdownEscapes(text).replace(MD_LINK_RE, (m, label, url) => (linkAllowed(url) ? m : label));
  out = out.replace(URL_RE, m => (linkAllowed(m.replace(/[.,;:!?]+$/, '')) ? m : ''));
  out = out.replace(HELP_MD_RE, (m, head) => `${head}/`);
  out = stripNoPlanClaims(out);
  if (query !== null && query !== undefined) out = stripNoDateTalk(out, query);
  return out.replace(SECRET_RE, '[dato oculto]');
}

/** Sanitize a piece of streamed text, keeping the whitespace around it (a removed sentence leaves nothing). */
export function sanitizePiece(piece, query) {
  const [, lead, core, trail] = piece.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!core) return piece;
  const clean = sanitizeAnswer(core, query);
  return clean.trim() ? lead + clean + trail : '';
}

/** Index just after the last sentence boundary of `buf` that is safe to cut at, or 0. */
function safeCut(buf) {
  const re = /(?:[.?!][ \t]|\n)/g;
  let cut = 0;
  for (let m = re.exec(buf); m; m = re.exec(buf)) {
    const end = m.index + m[0].length;
    const head = buf.slice(0, end);
    // never cut inside a fenced code block that is still open (its lines must be sanitized with their fence)
    if ((head.match(/```/g) || []).length % 2 === 1) continue;
    // never cut inside a markdown link ("[text](url)") that is still open
    if (head.lastIndexOf('[') > head.lastIndexOf(']')) continue;
    const paren = head.lastIndexOf('](');
    if (paren !== -1 && head.indexOf(')', paren) === -1) continue;
    cut = end;
  }
  return cut;
}

/**
 * Transform a UI message stream: text-delta chunks are buffered per text id and emitted cleaned at
 * sentence boundaries (". ", "? ", "! ", newline) or at text-end, so streaming still feels live.
 * Non-text chunks pass through in order; pending text is flushed before them.
 */
export function sanitizeTextStream(source, { query } = {}) {
  const pending = new Map(); // text id -> { buf, template }
  const emit = (controller, id, text) => {
    if (!text) return;
    controller.enqueue({ ...pending.get(id).template, type: 'text-delta', id, delta: text });
  };
  const flush = (controller, id) => {
    const state = pending.get(id);
    if (!state || !state.buf) return;
    const text = sanitizePiece(state.buf, query);
    state.buf = '';
    emit(controller, id, text);
  };
  const flushAll = (controller, exceptId) => {
    for (const id of pending.keys()) if (id !== exceptId) flush(controller, id);
  };
  return source.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      if (chunk?.type === 'text-start') {
        flushAll(controller, chunk.id);
        pending.set(chunk.id, { buf: '', template: {} });
        controller.enqueue(chunk);
      } else if (chunk?.type === 'text-delta' && typeof chunk.delta === 'string') {
        const { type, id, delta, ...rest } = chunk;
        const state = pending.get(id) ?? pending.set(id, { buf: '', template: {} }).get(id);
        state.template = rest;
        state.buf += delta;
        const cut = safeCut(state.buf);
        if (cut > 0) {
          const text = sanitizePiece(state.buf.slice(0, cut), query);
          state.buf = state.buf.slice(cut);
          emit(controller, id, text);
        }
      } else if (chunk?.type === 'text-end') {
        flush(controller, chunk.id);
        pending.delete(chunk.id);
        controller.enqueue(chunk);
      } else {
        flushAll(controller);
        controller.enqueue(chunk);
      }
    },
    flush(controller) {
      flushAll(controller);
    },
  }));
}

/**
 * Tools whose raw results the browser must never receive (internal-only knowledge: code excerpts,
 * roadmap descriptions). Only the neutral summary reaches the UI message stream; the model keeps the
 * full result server-side.
 */
export const INTERNAL_RESULT_TOOLS = ['check_roadmap', 'search_code', 'read_code', 'consult_code', 'my_features'];

const neutralOutput = output => {
  const out = {};
  if (typeof output?.status === 'string') out.status = output.status.slice(0, 40);
  const list = Array.isArray(output?.items) ? output.items : Array.isArray(output?.results) ? output.results : Array.isArray(output?.features) ? output.features : undefined;
  if (list) out.matches = list.length;
  return out;
};

/**
 * Replace the tool-input / tool-output chunks of internal-result tools with neutral placeholders
 * ({status, matches}), so neither the SSE stream nor the client-side message history carries them.
 * Other chunks (and other tools) pass through untouched.
 */
export function redactInternalToolChunks(source, { tools = INTERNAL_RESULT_TOOLS } = {}) {
  const hidden = new Set(tools);
  const callTool = new Map(); // toolCallId -> toolName
  return source.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      const type = chunk?.type;
      if (type === 'tool-input-start' || type === 'tool-input-available' || type === 'tool-input-error') {
        if (chunk.toolCallId && chunk.toolName) callTool.set(chunk.toolCallId, chunk.toolName);
      }
      const name = chunk?.toolName ?? callTool.get(chunk?.toolCallId);
      if (!hidden.has(name)) { controller.enqueue(chunk); return; }
      switch (type) {
        case 'tool-input-delta':
          return; // streamed JSON of the arguments: dropped
        case 'tool-input-available':
          controller.enqueue({ ...chunk, input: {} });
          return;
        case 'tool-input-error':
          controller.enqueue({ ...chunk, input: {}, errorText: 'error' });
          return;
        case 'tool-output-available':
          controller.enqueue({ ...chunk, output: neutralOutput(chunk.output) });
          return;
        case 'tool-output-error':
          controller.enqueue({ ...chunk, errorText: 'error' });
          return;
        default:
          controller.enqueue(chunk);
      }
    },
  }));
}
