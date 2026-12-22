import { Link, useInRouterContext } from 'react-router-dom';
import { useMenuLabel, useUI } from '@/i18n';
import { useCapabilitiesSafe, useWindowAccessSafe } from '@/hooks/useCapabilitiesSafe.js';
import {
  CONVERSION_RATES_ROUTE, CONVERSION_RATES_WINDOW_ID, CONTACTS_WINDOW_ID, canOpenWindow, contactPath,
  conversionRatesMenuPath, splitAtToken,
} from './invoiceInboxLinks.js';

/** Placeholder the translation carries where the menu path goes (`{path}`); swapped for the link / bold text. */
const PATH_TOKEN = '\u0001path\u0001';
const LINK_CLASS = 'font-medium underline';

/**
 * A link to another window of the app, opened in a NEW tab so the review panel (and what is being typed in it) stays
 * where it is while the person fixes the cause. Inside the router it is a `Link` (the basename is applied); on its own
 * (a unit test) a plain anchor. Clicks do not bubble: it may sit in a clickable area.
 *
 * @param {{to: string, className?: string, testId?: string, children: import('react').ReactNode}} props
 */
export function InboxWindowLink({ to, className = LINK_CLASS, testId, children }) {
  const inRouter = useInRouterContext();
  const stop = (event) => event.stopPropagation();
  if (inRouter) {
    return (
      <Link to={to} target="_blank" rel="noopener noreferrer" className={className} onClick={stop} data-testid={testId}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} target="_blank" rel="noopener noreferrer" className={className} onClick={stop} data-testid={testId}>
      {children}
    </a>
  );
}

/**
 * The text of a `genericLabels` key whose `{path}` placeholder is the menu path of the Conversion Rates window
 * ("Finanzas › Rangos de conversión", or "Configuración › Conversión de divisas" with the flag
 * `currencyConversionV2`, both read from the menu labels) shown as a link to the window. Without access to the
 * window the path stays plain bold text: the person learns where to ask for the rate, with no dead link.
 * A text without `{path}` renders as it is.
 *
 * @param {{textKey: string, params?: object, testId?: string}} props
 */
export function ConversionRatesText({ textKey, params = {}, testId = 'invoice-inbox-conversion-rates-link' }) {
  const ui = useUI();
  const tMenu = useMenuLabel();
  const capabilities = useCapabilitiesSafe();
  const windowAccess = useWindowAccessSafe();
  const text = ui(textKey, { ...params, path: PATH_TOKEN });
  const parts = splitAtToken(text, PATH_TOKEN);
  if (!parts) return text;
  const { groupKey, itemKey } = conversionRatesMenuPath(capabilities);
  const label = `${tMenu(groupKey)} \u203A ${tMenu(itemKey)}`;
  const path = canOpenWindow(windowAccess, CONVERSION_RATES_WINDOW_ID)
    ? <InboxWindowLink
    to={CONVERSION_RATES_ROUTE}
    testId={testId}
    data-testid="InboxWindowLink__b38133">{label}</InboxWindowLink>
    : <b className="font-semibold" data-testid={`${testId}-plain`}>{label}</b>;
  return <>{parts[0]}{path}{parts[1]}</>;
}

/**
 * The link to a supplier in the Contacts window ("Abrir proveedor en Contactos"). Nothing without the supplier id or
 * without access to the window (the person cannot open it: no dead link).
 *
 * @param {{vendorId?: string|null, testId?: string}} props
 */
export function ContactLink({ vendorId, testId = 'invoice-inbox-vendor-contact-link' }) {
  const ui = useUI();
  const windowAccess = useWindowAccessSafe();
  if (!vendorId || !canOpenWindow(windowAccess, CONTACTS_WINDOW_ID)) return null;
  return (
    <InboxWindowLink
      to={contactPath(vendorId)}
      testId={testId}
      data-testid="InboxWindowLink__b38133">{ui('invoiceInboxBlockerVendorAddressOpenContact')}</InboxWindowLink>
  );
}
