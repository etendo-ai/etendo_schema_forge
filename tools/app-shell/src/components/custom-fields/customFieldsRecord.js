/**
 * ETP-6590 — pure helpers of the "Custom fields" record tab (CustomFieldsTab.jsx): turn the record answer of
 * `GET /sws/neo/attribute-definition/attributeDefinition?attrSpec&attrRecord` (ETP-6588) into the field
 * descriptors and form values `EntityForm` renders, and the user's edits back into the merge payload of
 * `POST /sws/neo/attribute-definition/attributeValue`.
 *
 * Values live in the form as strings, the way EntityForm reports them: text as typed, a number as its clean
 * dot-decimal string (MaskedAmountInput), a date as `yyyy-MM-dd` (DateField), a list value as its option key.
 * `''` means "no value". Imports are relative so `node --test` can load this module.
 */
import { formatPlainDecimal } from '../../lib/formatCurrency.js';
import { parseCalendarDate, todayCalendarISO } from '../../lib/dateOnly.js';

/** Definition `dataType` → EntityForm field `type`. A type outside this map is not rendered. */
const FIELD_TYPE_BY_DATA_TYPE = Object.freeze({ T: 'string', N: 'decimal', D: 'date', L: 'select' });

/** The definitions of the record answer that this tab can render, in display order (sequence, then name). */
export function sortedDefinitions(record) {
  const definitions = Array.isArray(record?.definitions) ? record.definitions : [];
  return definitions
    .filter(def => def?.id && Object.hasOwn(FIELD_TYPE_BY_DATA_TYPE, def.dataType))
    .sort((a, b) => (Number(a.sequenceNumber) || 0) - (Number(b.sequenceNumber) || 0)
      || String(a.name ?? '').localeCompare(String(b.name ?? '')));
}

/**
 * EntityForm descriptors for the definitions. The name a user typed in Settings is not a dictionary key, so it is
 * pinned for the current locale through `labels` (EntityForm reads `labels[locale]` before any dictionary lookup);
 * the same for every option label, so a label that happens to match a menu entry is never "translated".
 */
export function toFormFields(definitions, locale) {
  return definitions.map(def => {
    const name = String(def.name ?? '');
    const field = {
      key: def.id,
      label: name,
      labels: { [locale]: name, en_US: name },
      type: FIELD_TYPE_BY_DATA_TYPE[def.dataType],
      required: def.mandatory === true,
    };
    if (def.dataType === 'L') {
      field.options = (Array.isArray(def.options) ? def.options : []).map(option => {
        const label = String(option?.label ?? option?.value ?? '');
        return { value: option?.value, label, labels: { [locale]: label, en_US: label } };
      });
    }
    return field;
  });
}

/** A stored value as the form string of its type (`''` when absent). */
export function toFormValue(dataType, raw) {
  if (raw == null || raw === '') return '';
  if (dataType === 'D') {
    const date = parseCalendarDate(raw);
    return date ? todayCalendarISO(date) : '';
  }
  return String(raw);
}

/** The record's stored values, keyed by definition id, as form strings. */
export function storedValues(record, definitions) {
  const attributes = record?._attributes && typeof record._attributes === 'object' ? record._attributes : {};
  const values = {};
  for (const def of definitions) values[def.id] = toFormValue(def.dataType, attributes[def.id]?.value);
  return values;
}

/**
 * The form's data object: stored values overlaid with the user's edits. A number also gets its localized display
 * string as `<id>$_identifier`, which is what EntityForm shows while the form is read-only (the editable input
 * formats itself).
 */
export function formData(stored, draft, definitions) {
  const data = { ...stored, ...draft };
  for (const def of definitions) {
    if (def.dataType === 'N') data[`${def.id}$_identifier`] = formatPlainDecimal(data[def.id]);
  }
  return data;
}

const normalized = value => String(value ?? '').trim();

/** The definition ids whose edited value differs from the stored one. */
export function changedKeys(stored, draft, definitions) {
  return definitions
    .filter(def => Object.hasOwn(draft, def.id) && normalized(draft[def.id]) !== normalized(stored[def.id]))
    .map(def => def.id);
}

/** A form string as the wire value of its type: `null` deletes, a number is sent as a JSON number. */
export function toWireValue(dataType, value) {
  const text = normalized(value);
  if (text === '') return null;
  if (dataType === 'N') {
    const number = Number(text);
    return Number.isFinite(number) ? number : text;
  }
  return text;
}

/** The merge payload (`values`) of the changed keys only. */
export function buildWritePayload(stored, draft, definitions) {
  const byId = new Map(definitions.map(def => [def.id, def]));
  const values = {};
  for (const id of changedKeys(stored, draft, definitions)) values[id] = toWireValue(byId.get(id).dataType, draft[id]);
  return values;
}

/**
 * Edits the client refuses before asking the server: clearing a mandatory field that had a value. A mandatory
 * field that was already empty does not block saving the others. Returns `{ <id>: messageKey }`.
 */
export function draftRefusals(stored, draft, definitions) {
  const refusals = {};
  for (const def of definitions) {
    if (def.mandatory !== true || !Object.hasOwn(draft, def.id)) continue;
    if (normalized(draft[def.id]) === '' && normalized(stored[def.id]) !== '') refusals[def.id] = 'fieldRequired';
  }
  return refusals;
}
