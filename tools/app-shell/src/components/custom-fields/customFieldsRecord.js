/**
 * ETP-6590 — pure helpers of the "Custom fields" record tab (CustomFieldsTab.jsx): turn the record answer (read
 * through the record's window with `attrValues=true` and mapped by `customFieldsApi.toRecordFields`, ETP-6747) into
 * the field descriptors and form values `EntityForm` renders, and the user's edits back into the merge payload
 * (`_customFields`) of the record's `PATCH`.
 *
 * Values live in the form as strings, the way EntityForm reports them: text as typed, a number as its clean
 * dot-decimal string (MaskedAmountInput), a date as `yyyy-MM-dd` (DateField), a list value as its option key.
 * `''` means "no value". Imports are relative so `node --test` can load this module.
 */
import { formatPlainDecimal } from '../../lib/formatCurrency.js';
import { parseCalendarDate } from '../../lib/dateOnly.js';

/**
 * ETP-6747 — the most characters a text value holds: the length of `ETGO_ATTR_RECORD_VALUE.VALUE_TEXT`. NEO reads it
 * from its model and refuses a longer value (422 `invalid_value`, `ETGO_CustomFieldValueTooLong`); the record answer
 * does not carry it, so the input repeats it here, in this one place, to stop typing at the limit instead of failing
 * on save. Change it together with the column.
 */
export const CUSTOM_FIELD_TEXT_MAX_LENGTH = 2000;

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
      // Visual only (asterisk): the client enforces no mandatory rule; the backend owns it. `required`
      // would drop the empty option of a list and set the native `required` attribute.
      requiredVisual: def.mandatory === true,
    };
    if (def.dataType === 'T') field.maxLength = CUSTOM_FIELD_TEXT_MAX_LENGTH;
    if (def.dataType === 'L') {
      field.options = (Array.isArray(def.options) ? def.options : []).map(option => {
        const label = String(option?.label ?? option?.value ?? '');
        return { value: option?.value, label, labels: { [locale]: label, en_US: label } };
      });
    }
    return field;
  });
}

/** The text fields whose form value reached their `maxLength` (ETP-6747): the input stops there, so say why. */
export function textFieldsAtLimit(fields, values) {
  return fields.filter(field => field.maxLength != null && String(values?.[field.key] ?? '').length >= field.maxLength);
}

/** A local-calendar `Date` as `yyyy-MM-dd`, read with local getters (the counterpart of parseCalendarDate). */
function toCalendarISO(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** A stored value as the form string of its type (`''` when absent). */
export function toFormValue(dataType, raw) {
  if (raw == null || raw === '') return '';
  if (dataType === 'D') {
    const date = parseCalendarDate(raw);
    return date ? toCalendarISO(date) : '';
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

/**
 * ETP-6747: the draft after a re-read. A drafted key whose stored value changed on the server since the previous read
 * is dropped (another writer changed that field: saving the draft would overwrite them in silence); a key the server
 * did not change keeps the user's edit. Returns `draft` itself when nothing is dropped.
 */
export function keepUnchangedDrafts(draft, before, after) {
  const dropped = Object.keys(draft).filter(key => normalized(before[key]) !== normalized(after[key]));
  if (dropped.length === 0) return draft;
  const next = { ...draft };
  for (const key of dropped) delete next[key];
  return next;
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
