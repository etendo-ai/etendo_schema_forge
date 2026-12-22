/**
 * ETP-6843 — where the review panel sends the person to fix what the panel cannot fix itself (a missing
 * exchange rate, a supplier without an address). Pure helpers: the routes, the menu path that names them and
 * whether the user may open them. Keeping them here lets the banners, the refusal and the field error agree.
 */

/** Window 116 (`C_Conversion_Rate`): the route is the same for both menu entries, only their menu path differs. */
export const CONVERSION_RATES_ROUTE = '/conversion-rates';
export const CONVERSION_RATES_WINDOW_ID = '116';
/** Window 123 (Business Partner): the "Contactos" window, where the supplier's address is added. */
export const CONTACTS_ROUTE = '/contacts';
export const CONTACTS_WINDOW_ID = '123';

/** Capability (per-account flag `currency-conversion-v2`) that moves the window from Finance to Settings. */
const CURRENCY_CONVERSION_V2 = 'currencyConversionV2';

/**
 * The `menu.json` entries of window 116: with the flag OFF it is Finance › "Conversion Rates"
 * (`conversion-rates-legacy`), with it ON Settings › "Currency Conversion" (`conversion-rates`). The values are the
 * menu LABEL keys (`useMenuLabel` translates them), so the visible path follows the user's language.
 */
export function conversionRatesMenuPath(capabilities) {
  return capabilities?.[CURRENCY_CONVERSION_V2] === true
    ? { groupKey: 'Settings', itemKey: 'Currency Conversion' }
    : { groupKey: 'Finance', itemKey: 'Conversion Rates' };
}

/** Path of one contact (supplier) in the SPA. */
export function contactPath(id) {
  return `${CONTACTS_ROUTE}/${encodeURIComponent(id)}`;
}

/** Whether the role may open the window at all (`windowAccess` tier `read-only` or `full`; unknown or missing fails closed). */
export function canOpenWindow(windowAccess, windowId) {
  const tier = windowAccess?.[windowId];
  return tier === 'read-only' || tier === 'full';
}

/** Splits `text` (a translation holding `token`) around it: `[before, after]`, or `null` when it does not hold it. */
export function splitAtToken(text, token) {
  const at = String(text).indexOf(token);
  if (at < 0) return null;
  return [text.slice(0, at), text.slice(at + token.length)];
}
