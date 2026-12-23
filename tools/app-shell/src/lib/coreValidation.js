// ETP-4557 — the single app-shell adapter over the declarative validation engine
// (`@etendo-ai/app-shell-core/lib/validation`, ETP-4556). Form save, form blur,
// inline-grid add/edit decide validity HERE; the import review queue decides it in core
// (`validateRow`) on the same engine, so one contract produces one error code for one value.
//
// What this module owns (and the engine deliberately does not):
//   - building engine field descriptors from runtime field configs, including the flat
//     `maxLength`/`min` keys generated forms carry when no `validation` object is present;
//   - the temporary field-name inference (engine `inferFormatConstraints`) for email/web/phone,
//     until the pipeline emits real `format` constraints — see TEMP note on `toDescriptor`;
//   - code → i18n descriptor mapping (`{ key, params }`), shared by every presentation;
//   - the native-control attributes (`maxLength`, `min`, `max`, `inputMode`).
// It never mutates data and contains no window-specific branch.
import {
  validateRecord, ERROR_CODES, inferFormatConstraints, describeValidationError,
} from '@etendo-ai/app-shell-core/lib/validation/index.js';

export { ERROR_CODES };

const TEXT_FIELD_TYPES = new Set(['string', 'text', 'textarea']);

// Fixed-prefix fields (ETP-4749, e.g. "https://" chip) store only the suffix; the engine must
// see the full value, exactly as the old per-format helpers reconstructed it.
function withInputPrefix(field, value) {
  return field?.inputPrefix && value != null && String(value).trim() !== ''
    ? field.inputPrefix + String(value)
    : value;
}

/**
 * Engine descriptor for a runtime field config.
 * @param {object} field runtime field config (`key`, `column`, `type`, `maxLength`, `min`, `validation`).
 * @returns {{name:string, key:string, column:string, type:string, validation:object}} descriptor for `validateRecord`.
 *
 * Precedence: an explicit `field.validation` always wins; flat `maxLength` / `min` fill the gaps
 * (legacy generated forms). Flat `max` is NOT promoted: the app silently clamps it on blur/save
 * (clampNumericFieldMax) and that behaviour is unchanged — only a declared `validation.maximum`
 * blocks. `required` is never evaluated here: required-field handling keeps its own path
 * (getMissingRequiredFields, which understands conditional visibility/read-only).
 *
 * TEMP: email/web/phone formats are still inferred from the field name via the engine's
 * compat adapter. Remove `inferFormatConstraints` here once contracts declare `format`.
 */
export function toDescriptor(field) {
  const declared = (field?.validation && typeof field.validation === 'object') ? { ...field.validation } : {};
  delete declared.required;
  const validation = {};
  if (Number.isFinite(Number(field?.maxLength)) && field?.maxLength != null) validation.maxLength = Number(field.maxLength);
  if (Number.isFinite(Number(field?.min)) && field?.min != null) validation.minimum = Number(field.min);
  const inferred = inferFormatConstraints(field);
  const merged = { ...validation, ...(inferred || {}), ...declared };
  // A length only applies to text: on a foreign key, boolean, date, number or enum it is a storage
  // detail (legacy contracts still carry it), same rule as the generator's buildFieldValidation.
  if (field?.type != null && !TEXT_FIELD_TYPES.has(field.type)) {
    delete merged.maxLength;
    delete merged.minLength;
  }
  return {
    name: field?.key,
    key: field?.key,
    column: field?.column,
    type: field?.type,
    validation: merged,
  };
}

/**
 * A phone as typed into a form or grid: only the whitespace goes. The engine's `normalizePhone`
 * also reads float-like text as a spreadsheet number ("600.000" → "600"), which is right for an
 * imported cell (core keeps doing it there) and data loss for typed text.
 */
function stripPhoneWhitespace(value) {
  return value.replace(/\s+/g, '');
}

/**
 * Validate ONE field value. Returns every engine error for it (empty array when valid).
 * @param {object} field runtime field config.
 * @param {*} value current value (the `inputPrefix`, if any, is prepended for the format check only; the length is measured on the stored value).
 * @param {{hasPrevious?:boolean, previous?:*}} [opts] legacy policy: with `hasPrevious`, a value equal to `previous` is skipped.
 * @returns {Array<{code:string}>} engine errors, possibly empty.
 * `previous`, when supplied with `hasPrevious`, applies the legacy policy: an unchanged value is
 * not re-validated (see docs/validation-engine.md, "Unchanged legacy-invalid policy").
 */
export function getFieldErrors(field, value, { hasPrevious = false, previous } = {}) {
  const descriptor = toDescriptor(field);
  if (!descriptor.name) return [];
  // A phone is measured like import does: separators stripped, so a spaced value that is valid
  // once normalised is not rejected here (and the native maxLength never truncates it).
  const isPhone = descriptor.validation.format === 'phone';
  const normalise = (v) => (isPhone && typeof v === 'string' ? stripPhoneWhitespace(v) : v);
  const run = (validation, prep) => validateRecord({
    fields: [{ ...descriptor, validation }],
    values: { [descriptor.name]: prep(value) },
    operation: 'update',
    options: hasPrevious ? { previousValues: { [descriptor.name]: prep(previous) } } : {},
  }).errors[descriptor.name] || [];
  // The format is checked on the prefixed value; the length on the STORED value (the suffix a
  // prefixed field keeps), so a host that fits the column is never rejected for the prefix.
  const { maxLength, ...rest } = descriptor.validation;
  return [
    ...run(rest, (v) => normalise(withInputPrefix(field, v))),
    ...(maxLength != null ? run({ maxLength }, normalise) : []),
  ];
}

/**
 * Engine error → i18n descriptor, through the engine's shared mapper (also used by import).
 * @param {{code:string}} error engine error.
 * @returns {{key:string, params:object}|null} i18n key plus interpolation params.
 */
export function toErrorDescriptor(error) {
  return describeValidationError(error);
}

/**
 * First error for a value as an i18n descriptor, or null when valid.
 * @param {object} field runtime field config.
 * @param {*} value current value.
 * @param {{hasPrevious?:boolean, previous?:*}} [opts] see `getFieldErrors`.
 * @returns {{key:string, params:object, code:string}|null}
 */
export function getFieldError(field, value, opts) {
  const [first] = getFieldErrors(field, value, opts);
  return first ? { ...toErrorDescriptor(first), code: first.code } : null;
}

/**
 * Record-level pass over `fields` (visible/editable filtering is the caller's, because the
 * conditional-visibility predicates live in lib/requiredFields.js).
 * @param {Array<object>} fields runtime field configs to validate.
 * @param {object} values record values keyed by `field.key`.
 * @param {{loaded?:object|null}} [opts] the loaded record; a value equal to it is skipped (null on create).
 * @returns {{key:string, errorKey:string, errorParams:object, code:string}|null} first violation, in the shape the useEntity save gates use.
 */
export function getFirstViolation(fields, values, { loaded } = {}) {
  for (const f of fields) {
    const hasPrevious = loaded != null && Object.prototype.hasOwnProperty.call(loaded, f.key);
    const err = getFieldError(f, values?.[f.key], { hasPrevious, previous: loaded?.[f.key] });
    if (err) return { key: f.key, errorKey: err.key, errorParams: err.params, code: err.code };
  }
  return null;
}

/**
 * Native control attributes derived from the contract: `maxLength` (flat or declared), `min`/`max`
 * (`min`: declared validation first, flat config second; `max`: declared only), `inputMode` for the email/phone/url formats,
 * and `aria-invalid` / `aria-describedby` when `error` is set.
 * @param {object} field runtime field config.
 * @param {*} [error] truthy when the field currently has an inline error.
 * @param {string} [errorId] id of the message element; defaults to the one EntityForm renders.
 * @returns {object} props to spread on the native control.
 * `type` already comes from the contract
 * through EntityForm's getInputType, so it is not overridden here. Only declared constraints produce an attribute.
 */
export function getNativeInputProps(field, error, errorId = `error-${field?.key}-msg`) {
  const v = (field?.validation && typeof field.validation === 'object') ? field.validation : {};
  const props = {};
  const isText = field?.type == null || TEXT_FIELD_TYPES.has(field.type);
  const maxLength = isText ? (v.maxLength ?? field?.maxLength) : undefined;
  const format = toDescriptor(field).validation.format;
  // Not for a phone: the limit applies to the normalised value, a native cap would truncate a pasted spaced number.
  if (maxLength != null && Number.isFinite(Number(maxLength)) && format !== 'phone') props.maxLength = maxLength;
  const min = v.minimum ?? field?.min;
  if (min != null && Number.isFinite(Number(min))) props.min = min;
  // Only a DECLARED maximum becomes a native `max`: the flat `max` is a silent clamp, and a native
  // attribute would let the browser's own constraint validation block or tooltip it.
  if (v.maximum != null) props.max = v.maximum;
  if (format === 'email') props.inputMode = 'email';
  else if (format === 'phone') props.inputMode = 'tel';
  else if (format === 'url') props.inputMode = 'url';
  // Error association: form and grid both point at the element that holds the message.
  if (error) {
    props['aria-invalid'] = true;
    props['aria-describedby'] = errorId;
  }
  return props;
}

/** `[field, firstError]` pairs from either backend payload shape. */
function collectBackendErrorEntries(body) {
  if (Array.isArray(body?.fieldErrors)) return body.fieldErrors.map((e) => [e?.field, e]);
  if (!body?.errors || typeof body.errors !== 'object') return [];
  return Object.entries(body.errors)
    .filter(([, list]) => Array.isArray(list) && list[0])
    .map(([field, list]) => [field, list[0]]);
}

/**
 * Map a backend structured validation payload (`{ fieldErrors: [{ field, code, ...params }] }` or
 * `{ errors: { field: [{code}] } }`) onto `{ [fieldKey]: { key, params } }`. Anything without a
 * recognised code is dropped: the raw backend message is never surfaced here, so SQL / stack text
 * cannot reach the inline error.
 * @param {object} payload parsed response body.
 * @returns {Object<string,{key:string, params:object}>} i18n descriptor per field key.
 */
export function mapBackendFieldErrors(payload) {
  const out = {};
  const entries = collectBackendErrorEntries(payload?.error ?? payload);
  for (const [field, e] of entries) {
    if (typeof field !== 'string' || !field || !ERROR_CODES[e?.code]) continue;
    if (!out[field]) out[field] = toErrorDescriptor(e);
  }
  return out;
}

/**
 * First structured validation error of a failed response, localized and tied to its field, or
 * null when the body has no code we recognise (the caller then falls back to its generic path).
 * Reads a CLONE, so the original body stays available. Raw backend text is never returned.
 * A MISSING_REQUIRED_FIELDS refusal gives its first field and no message: the caller words it (ETP-6929).
 * @param {Response} res failed response.
 * @param {Function} ui translator.
 * @returns {Promise<{field:string, message?:string}|null>} offending field key + localized message, or null.
 */
export async function structuredBackendError(res, ui) {
  try {
    const body = await res.clone().json();
    const [field, first] = Object.entries(mapBackendFieldErrors(body))[0] ?? [];
    if (first) return { field, message: ui(first.key, first.params) };
    const { code, fields } = body?.error ?? {};
    return code === 'MISSING_REQUIRED_FIELDS' && fields?.[0] ? { field: fields[0] } : null;
  } catch {
    return null;
  }
}

// A backend message that looks like an internal detail (SQL, JDBC/Hibernate, Java stack frames,
// exception class names) must never reach the user. Everything else is a business message the
// backend meant to show and keeps the existing translation path.
const INTERNAL_DETAIL_RE = new RegExp([
  String.raw`\bat [\w$.]+\([\w$.]+:\d+\)`,
  String.raw`\b(?:jdbc|hibernate|stack ?trace)\b`,
  // PostgreSQL / Oracle server text.
  String.raw`\bviolates (?:unique|not-null|foreign key|check) constraint\b`,
  String.raw`\bORA-\d+\b`,
  // PostgreSQL in Spanish (lc_messages=es): "viola la llave foránea", "viola la restricción", etc.
  String.raw`\bviola (?:la )?(?:llave|restricci[oó]n)\b|\bvalor (?:duplicado|nulo) en\b`,
  String.raw`\bduplicate key value\b|\bnull value in column\b|\bcould not execute (?:statement|query)\b`,
].join('|'), 'i');
// Case-SENSITIVE, as the servers emit them: upper-case PostgreSQL labels with the colon, and upper-case
// SQL keywords. "Error: select a warehouse", "Cannot delete a line from an order" and "see the detail"
// are business text and must not match.
const SERVER_TEXT_RE = new RegExp([
  String.raw`^\s*(?:ERROR|FATAL|PANIC):`,
  String.raw`\b(?:DETAIL|HINT|SQLSTATE):`,
  String.raw`\b(?:SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,80}\b(?:FROM|INTO|SET|WHERE)\b`,
].join('|'));
// Case-SENSITIVE: a Java class name (`ConstraintViolationException`, `org.hibernate.…`) — an
// ordinary lower-case "network error" must not match.
const JAVA_CLASS_RE = /\b[A-Z]\w*Exception\b|\b(?:org|java|javax|com)\.[a-z][\w.]*\.[A-Z]\w+/;

/**
 * The message to show for a failed save: the localized generic one when `msg` leaks internals.
 * @param {string} msg candidate message.
 * @param {Function} [ui] translator; without it the `backendGenericError` key is returned (callers always pass `ui`).
 * @returns {string} `msg` when ordinary, otherwise the generic message.
 */
export function safeBackendMessage(msg, ui) {
  if (typeof msg !== 'string' || msg.trim() === '') return msg;
  if (!(INTERNAL_DETAIL_RE.test(msg) || SERVER_TEXT_RE.test(msg) || JAVA_CLASS_RE.test(msg))) return msg;
  return typeof ui === 'function' ? ui('backendGenericError') : 'backendGenericError';
}

/**
 * Value as it is stored: a phone-format field loses its whitespace, so the length that is checked
 * is the length that is sent. Any other
 * field, or a non-string value, is returned unchanged.
 * @param {object} field runtime field config.
 * @param {*} value value about to be sent.
 * @returns {*} the value to send.
 */
export function normalizeFieldValue(field, value) {
  if (typeof value !== 'string' || toDescriptor(field).validation.format !== 'phone') return value;
  return stripPhoneWhitespace(value);
}

/**
 * Copy of a save/PATCH payload with every phone field the user changed normalised.
 * An untouched (legacy) phone is not rewritten.
 * @param {object} payload request body keyed by field key.
 * @param {Array<object>} fields registered form field configs.
 * @param {Set<string>|null} changedKeys keys the user edited this session; null normalises every phone present (create).
 * @returns {object} payload to send.
 */
export function normalizePhonePayload(payload, fields, changedKeys) {
  const next = { ...payload };
  for (const f of fields || []) {
    if (f?.key in next && (!changedKeys || changedKeys.has(f.key))) next[f.key] = normalizeFieldValue(f, next[f.key]);
  }
  return next;
}
