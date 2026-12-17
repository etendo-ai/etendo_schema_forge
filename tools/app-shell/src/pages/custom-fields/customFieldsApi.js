/**
 * ETP-6589 — client of the custom fields backend (`/sws/neo/attribute-definition/*`, ETP-6587) used by the
 * Settings › Custom fields page. Plain module: every function receives the app's authenticated fetch
 * (`useApiFetch(NEO_BASE)`), so the calls carry the session, its headers and the UI language like every other
 * request, and a refusal comes back with the backend's own translated message.
 *
 * Entities of the `attribute-definition` spec:
 * - `attributeDefinition` — one custom field of a window (name, type, order, active);
 * - `enumOption` — one option of a list field (`value` is the stored key, `name` the label);
 *
 * `attributeValue` (the values themselves) is not read by the Settings page. Whether a field has values comes from
 * `attributeDefinition.valueCount`, which the backend sends since ETP-6588. A row without it (an unexpected answer)
 * is treated as an unknown count, a defensive fallback only (see `docs/generated-custom-windows/custom-fields.md`).
 *
 * ETP-6590 — the record-level calls (`readRecordFields` / `writeRecordFields`) back the generic "Custom fields" tab
 * of a window's detail (`components/custom-fields/CustomFieldsTab.jsx`): one record's definitions, values and
 * whether its window's lock rule still lets them change. ETP-6747: they go through the record's own window
 * (`/<spec>/<entity>/<id>?attrValues=true`), not through this spec, so access follows that window.
 */
import {
  extractBackendErrorCode, extractBackendMessageKeys, hasMappedMessageKey, isDuplicateConflict, translateBackendErrorBody,
} from '@/lib/backendErrors.js';

const DEFINITIONS = '/attribute-definition/attributeDefinition';
const OPTIONS = '/attribute-definition/enumOption';
const LOAD_FAILED = { fallbackKey: 'customFieldsLoadFailed' };

/** The four field types the backend stores (`ConfigurableAttributeRules`). */
export const FIELD_TYPES = Object.freeze(['T', 'N', 'D', 'L']);

/** Longest name, option key and option label the backend columns accept. */
export const MAX_NAME_LENGTH = 60;

/** Room between two consecutive fields, so a field can later be placed between them. */
const SEQUENCE_STEP = 10;

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** The rows of a NEO list or write answer. */
export function rowsOf(payload) {
  const rows = payload?.response?.data ?? payload?.data;
  return Array.isArray(rows) ? rows : [];
}

/**
 * The key of the request a refusal is tied to (`error.field`, ETP-6588: the definition id of a record write), or
 * `null` when the refusal names none.
 */
export function refusedFieldOf(body) {
  const field = body?.error?.field ?? body?.response?.error?.field;
  return typeof field === 'string' && field !== '' ? field : null;
}

/**
 * Throws an Error carrying the backend's (translated) message when the answer is not a success. A refusal with
 * no message of its own gets `fallbackKey` (never a bare "Error 500"); an unmapped duplicate-key conflict gets
 * `duplicateKey` (never the raw database sentence). The error carries `status` and, when the refusal names one,
 * `field` (see `refusedFieldOf`).
 */
export async function ensureOk(res, ui, { fallbackKey = 'customFieldsRequestFailed', duplicateKey = null } = {}) {
  if (res.ok) {
    const payload = await res.json().catch(() => ({}));
    if (payload?.response?.status !== undefined && payload.response.status !== 0) {
      const message = payload.response?.error?.message || payload.response?.message;
      const error = new Error(message || ui(fallbackKey));
      error.status = res.status;
      error.field = refusedFieldOf(payload);
      throw error;
    }
    return payload;
  }
  const body = await res.json().catch(() => null);
  const duplicate = duplicateKey && isDuplicateConflict(res.status, extractBackendErrorCode(body))
    && !hasMappedMessageKey(extractBackendMessageKeys(body));
  const error = new Error(duplicate ? ui(duplicateKey) : translateBackendErrorBody(body, ui, ui(fallbackKey)));
  error.status = res.status;
  error.field = refusedFieldOf(body);
  throw error;
}

const idOf = (reference) => (reference && typeof reference === 'object' ? reference.id : reference) ?? null;

/**
 * How many records hold a value of the field: `definition.valueCount` (sent since ETP-6588), or `null` when the
 * row unexpectedly lacks a usable count — a defensive fallback: the page then warns on delete instead of deciding.
 */
export function valueCountOf(raw) {
  const count = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  return typeof count === 'number' && Number.isFinite(count) && count >= 0 ? count : null;
}

/** Whether the field is known to have values (`false` when it has none or the count is unknown). */
export const hasValues = field => (field?.valueCount ?? 0) > 0;

/** A definition row reduced to what the page uses. */
export function toField(row) {
  return {
    id: row.id,
    name: row.name ?? '',
    searchKey: row.searchKey ?? '',
    dataType: row.dataType,
    active: row.active !== false,
    mandatory: row.mandatory === true,
    sequenceNumber: Number(row.sequenceNumber ?? 0),
    specId: idOf(row.spec),
    updated: row.updated,
    valueCount: valueCountOf(row.valueCount),
  };
}

/** Fields of a window in display order: by sequence number, then by name. */
export function sortFields(fields) {
  return [...fields].sort((a, b) => a.sequenceNumber - b.sequenceNumber || a.name.localeCompare(b.name));
}

/**
 * The windows that accept custom fields and that the role can read (`?attributeTargets=true`).
 *
 * @returns {Promise<Array<{spec: string, specId: string, label: string}>>}
 */
export async function listTargets(apiFetch, ui) {
  const payload = await ensureOk(await apiFetch(`${DEFINITIONS}?attributeTargets=true`), ui, LOAD_FAILED);
  return rowsOf(payload).filter(row => row && row.spec && row.specId);
}

/** Every field of the tenant, active and inactive, of every window. */
export async function listFields(apiFetch, ui) {
  // The definition list answers active and inactive fields alike (the page reactivates them).
  const params = new URLSearchParams({ _startRow: '0', _endRow: '999' });
  const payload = await ensureOk(await apiFetch(`${DEFINITIONS}?${params}`), ui, LOAD_FAILED);
  return rowsOf(payload).map(toField);
}

/** The options of a list field, in their order. */
export async function listOptions(apiFetch, ui, fieldId) {
  const params = new URLSearchParams({
    criteria: JSON.stringify({ fieldName: 'attributeDefinition', operator: 'equals', value: fieldId }),
    _startRow: '0',
    _endRow: '499',
  });
  const payload = await ensureOk(await apiFetch(`${OPTIONS}?${params}`), ui, { fallbackKey: 'customFieldsOptionsLoadFailed' });
  return rowsOf(payload)
    .filter(row => idOf(row.attributeDefinition) === fieldId)
    .map(row => ({
      id: row.id,
      value: row.value ?? '',
      name: row.name ?? row.value ?? '',
      active: row.active !== false,
      sequenceNumber: Number(row.sequenceNumber ?? 0),
      updated: row.updated,
    }))
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
}

/** An option key from its label: upper-case ASCII, digits and underscores, never empty. */
export function optionKey(label, taken = new Set()) {
  const base = slug(label).slice(0, MAX_NAME_LENGTH - 4) || 'OPTION';
  let key = base;
  let n = 1;
  while (taken.has(key)) {
    n += 1;
    key = `${base}_${n}`;
  }
  return key;
}

/**
 * Upper-case ASCII letters and digits joined by single underscores, with no underscore at either end.
 * The trim is done without a regex: `[^A-Z0-9]+` already collapses every run, so at most one remains per end.
 */
function slug(text) {
  const joined = String(text ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const start = joined.startsWith('_') ? 1 : 0;
  const end = joined.endsWith('_') ? joined.length - 1 : joined.length;
  return joined.slice(start, Math.max(start, end));
}

/**
 * The code (search key) of a new field: unique per tenant and immutable once created (ETP-6584). The edit dialog
 * shows it read-only for integrations, which key custom_fields by it in the public API. At most 3 + 40 + 1 + 9
 * characters, within the 60 the backend allows.
 */
export function fieldSearchKey(name, now = Date.now()) {
  const key = slug(name).slice(0, 40) || 'FIELD';
  return `CF_${key}_${now.toString(36).toUpperCase()}`;
}

/** The sequence number that places a new field after every existing one. */
export function nextSequence(fields) {
  return Math.max(0, ...fields.map(field => Number(field.sequenceNumber) || 0)) + SEQUENCE_STEP;
}

async function write(apiFetch, ui, path, method, body) {
  const payload = await ensureOk(await apiFetch(path, {
    method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body),
  }), ui, { duplicateKey: path.startsWith(OPTIONS) ? 'customFieldsOptionDuplicate' : null });
  return rowsOf(payload)[0] ?? null;
}

/**
 * Creates a field; for a list, its options too (`options`: `{ name }` in order). The writes are not one
 * transaction: when an option fails, the new field is deleted again (best effort) so a retry does not leave a
 * duplicate behind, and the option's refusal is thrown.
 *
 * ETP-6693: the backend refuses a mandatory list field without an active option, so a mandatory list is created
 * optional and marked mandatory once its options exist (a failure there rolls back the same way). Marking a field
 * mandatory never fills the records that already lack it.
 */
export async function createField(apiFetch, ui, { specId, name, dataType, sequenceNumber, options = [], mandatory = false }) {
  const isList = dataType === 'L';
  const created = await write(apiFetch, ui, DEFINITIONS, 'POST', {
    searchKey: fieldSearchKey(name),
    name,
    spec: specId,
    dataType,
    mandatory: Boolean(mandatory) && !isList,
    sequenceNumber,
  });
  if (!created?.id) throw new Error(ui('customFieldsRequestFailed'));
  if (!isList) return toField(created);
  try {
    await saveOptions(apiFetch, ui, created.id, [], options.map(({ name: label }) => ({ name: label })));
    const marked = mandatory ? await updateField(apiFetch, ui, created, { mandatory: true }) : null;
    return toField(marked ?? created);
  } catch (error) {
    // The rollback can fail too: then the field exists with some options, and the page must say so.
    error.partialCreate = await deleteField(apiFetch, ui, created).then(() => false, () => true);
    throw error;
  }
}

/** Updates the given properties of a field (`updated` guards against a concurrent edit). */
export function updateField(apiFetch, ui, field, changes) {
  return write(apiFetch, ui, `${DEFINITIONS}/${field.id}`, 'PUT', {
    id: field.id, updated: field.updated, ...changes,
  });
}

/**
 * Deletes a field. The backend refuses a field that has values (422, ETP-6588), and the page only offers deleting
 * a field with `valueCount === 0`.
 */
export function deleteField(apiFetch, ui, field) {
  return write(apiFetch, ui, `${DEFINITIONS}/${field.id}`, 'DELETE');
}

/**
 * Brings the options of a list field from `before` to `after`, in the order of `after`: new options are
 * created (their key derived from the label), renamed or moved ones updated, missing ones deleted. The backend
 * refuses to delete or deactivate an option that values use; that refusal is thrown as is.
 *
 * Deletes run last (ETP-6693): a mandatory list must keep an active option at every step, so replacing every
 * option creates the new ones before the old ones go.
 *
 * @param {Array<{id?: string, value?: string, name: string}>} after
 */
export async function saveOptions(apiFetch, ui, fieldId, before, after) {
  const keep = new Set(after.map(option => option.id).filter(Boolean));
  const taken = new Set(before.map(option => option.value));
  for (const [index, option] of after.entries()) {
    const sequenceNumber = (index + 1) * SEQUENCE_STEP;
    const name = option.name.trim();
    if (!option.id) {
      const value = optionKey(name, taken);
      taken.add(value);
      await write(apiFetch, ui, OPTIONS, 'POST', { attributeDefinition: fieldId, value, name, sequenceNumber });
      continue;
    }
    const previous = before.find(item => item.id === option.id);
    if (previous && (previous.name !== name || previous.sequenceNumber !== sequenceNumber)) {
      await write(apiFetch, ui, `${OPTIONS}/${option.id}`, 'PUT', {
        id: option.id, updated: previous.updated, name, sequenceNumber,
      });
    }
  }
  for (const option of before) {
    if (!keep.has(option.id)) await write(apiFetch, ui, `${OPTIONS}/${option.id}`, 'DELETE');
  }
}

/**
 * Swaps the order of two fields of a window. Two writes: when the second one fails the page reloads, so it
 * never shows an order the backend does not hold.
 */
export async function swapOrder(apiFetch, ui, first, second) {
  let firstSequence = first.sequenceNumber;
  let secondSequence = second.sequenceNumber;
  if (firstSequence === secondSequence) secondSequence = firstSequence + 1;
  await updateField(apiFetch, ui, first, { sequenceNumber: secondSequence });
  await updateField(apiFetch, ui, second, { sequenceNumber: firstSequence });
}

/**
 * ETP-6590 / ETP-6747 — one record's custom fields as the tab uses them: `{ id, spec, editable, definitions,
 * _attributes, updated, version }`, or `null` when the answer carries no record.
 *
 * Served by the record's own window (`attrValues=true`, com.etendoerp.go `CustomFieldValuesPayload`), never by the
 * `attribute-definition` spec: access follows the window, so a manual role that opens the window without the
 * Settings window still reads and fills its custom fields (ETP-6747). `editable` is the server's answer to the
 * window's lock rule (`_customFieldsEditable`: DOCUMENT, PROCESSED or NONE); the caller must not second-guess it from
 * the record's status, and an answer without it is read-only. Inactive definitions are dropped: the tab shows only
 * the fields that can hold a value. `updated` and `version` are what the next write must carry back.
 */
export function toRecordFields(payload, spec) {
  const row = rowsOf(payload)[0];
  if (!row) return null;
  const definitions = payload?.response?.customFields?.definitions;
  const values = row._customFields && typeof row._customFields === 'object' ? row._customFields : {};
  return {
    id: row.id,
    spec,
    editable: row._customFieldsEditable === true,
    definitions: (Array.isArray(definitions) ? definitions : []).filter(def => def?.active !== false),
    _attributes: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { value }])),
    updated: row.updated,
    version: row._customFieldsVersion,
  };
}

const recordPath = (spec, entity, recordId) =>
  `/${encodeURIComponent(spec)}/${encodeURIComponent(entity)}/${encodeURIComponent(recordId)}?attrValues=true`;

/** Reads one record's custom fields through its window (`spec` + header `entity`). See `toRecordFields`. */
export async function readRecordFields(apiFetch, ui, spec, entity, recordId) {
  const payload = await ensureOk(await apiFetch(recordPath(spec, entity, recordId)), ui, LOAD_FAILED);
  return toRecordFields(payload, spec);
}

/**
 * Writes some custom field values of one record through its window: a `PATCH` of the record that carries only
 * `updated`, `_customFieldsVersion` and `_customFields`, so the record's own fields are not touched. Merge semantics:
 * only the keys of `values` (definition ids) change, `null` deletes a value. A record or values changed by someone
 * else since `record` was read answers the backend's stale refusal. Answers the record as `readRecordFields` does. A
 * refusal tied to one key throws with `error.field` set to that definition id.
 */
export async function writeRecordFields(apiFetch, ui, spec, entity, record, values) {
  const payload = await ensureOk(await apiFetch(recordPath(spec, entity, record.id), {
    method: 'PATCH',
    headers: JSON_HEADERS,
    body: JSON.stringify({ updated: record.updated, _customFieldsVersion: record.version, _customFields: values }),
  }), ui, { fallbackKey: 'customFieldsSaveFailed' });
  return toRecordFields(payload, spec);
}
