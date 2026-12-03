/**
 * ETP-6516 — a server-suggested placeholder for a plain text field.
 *
 * The backend (a defaults or callout answer) may carry a SUGGESTION for a field that must stay
 * empty (e.g. the remittance «Nombre», «Cobros diciembre 2026»). It travels under the companion
 * key `<field>$_placeholder`, next to the field's own value, and EntityForm shows it as the input
 * placeholder. It is display-only: the companion key is never part of a save payload (the same
 * rule as `$_identifier`), so an empty field stays empty and the server decides what to store.
 *
 * On a REQUIRED field the companion is also the server's promise that it stores the suggestion
 * when the field is left empty, so the required-field validation (lib/requiredFields.js) treats
 * an empty required field carrying a non-blank companion as satisfied. The value itself is
 * never filled in from it: the saved payload is unchanged and the server decides.
 *
 * Plain module (no JSX, no `@/` imports): loadable by `node --test` and by the hooks.
 */

export const PLACEHOLDER_COMPANION_SUFFIX = '$_placeholder';

/**
 * The companion key carrying the suggested placeholder of {@code fieldKey}.
 *
 * @param {string} fieldKey - the field's data key
 * @returns {string} the companion key
 */
export function placeholderCompanionKey(fieldKey) {
  return `${fieldKey}${PLACEHOLDER_COMPANION_SUFFIX}`;
}

/**
 * Whether {@code key} is a placeholder companion, i.e. display-only data that must never be saved.
 *
 * @param {string} key - a key of the form data
 * @returns {boolean} true for a `<field>$_placeholder` key
 */
export function isPlaceholderCompanionKey(key) {
  return typeof key === 'string' && key.endsWith(PLACEHOLDER_COMPANION_SUFFIX);
}

/**
 * The suggested placeholder of a field, or undefined when the data carries none.
 *
 * @param {object} data - the form data
 * @param {string} fieldKey - the field's data key
 * @returns {string|undefined} the non-blank suggestion, else undefined
 */
export function companionPlaceholder(data, fieldKey) {
  const raw = data?.[placeholderCompanionKey(fieldKey)];
  return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
}
