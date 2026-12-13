import { useEffect, useState } from 'react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { deriveSelectorUrl } from '@/components/copilot/ocr/ocrQuery.js';
import { buildUrlWithParams } from '@/lib/buildUrlWithParams.js';
import { normalizeLabel } from '@/lib/matchOptionLabel.js';
import { PICKER_SELECTORS } from './InvoiceInboxReviewPickers.jsx';

const LOOKUP_LIMIT = 20;

/** The ISO code an option may expose (the selector does not promise one), or ''. */
function optionIsoCode(item) {
  return String(item?.isoCode ?? item?.countryCode ?? item?.iso ?? '').trim();
}

/**
 * The id of the ONE country option the printed `name` is exactly: its label (case and accents ignored) or its ISO code
 * when the option exposes one. Never a prefix or a partial match: "ES" must not become "Eslovaquia", since a region of
 * the wrong country is refused by the server (`region_country_mismatch`). No exact match gives null.
 */
export function exactCountryId(items, name) {
  const needle = normalizeLabel(name);
  if (!needle) return null;
  const hit = items.find((item) => {
    const label = normalizeLabel(item?.label || item?.name || '');
    return label === needle || normalizeLabel(optionIsoCode(item)) === needle;
  });
  return hit?.id ?? null;
}

/** The id of the country option that is exactly `name`, else null. */
async function lookUpCountryId(apiFetch, apiBaseUrl, name) {
  const spec = PICKER_SELECTORS.country;
  const url = buildUrlWithParams(
    deriveSelectorUrl(apiBaseUrl, spec.spec, spec.entity, spec.column),
    { q: name, limit: LOOKUP_LIMIT, offset: 0 },
  );
  const response = await apiFetch(url, { baseUrl: '' });
  if (!response?.ok) return null;
  const data = await response.json();
  const items = Array.isArray(data?.items) ? data.items : [];
  return exactCountryId(items, name);
}

/**
 * ETP-6361 — the selector id of a country known only by its NAME (the new vendor's country is read from the
 * document, or the default). The region picker needs the id of its country; the same `contacts` country selector the
 * country picker uses answers the name. Resolves once per name by EXACT match only (label or ISO code, no prefix); null while pending, when nothing matches or when the
 * request fails (the region stays disabled: the user can still pick the country by hand). Never guesses an id.
 *
 * @param {{apiBaseUrl: string, name: string, enabled: boolean}} options `enabled` false skips the lookup
 * @returns {string|null}
 */
export function useCountryIdByName({ apiBaseUrl, name, enabled }) {
  const apiFetch = useApiFetch();
  const [found, setFound] = useState({ name: '', id: null });
  useEffect(() => {
    if (!enabled || !name) return undefined;
    let cancelled = false;
    lookUpCountryId(apiFetch, apiBaseUrl, name)
      .catch(() => null)
      .then((id) => { if (!cancelled) setFound({ name, id }); });
    return () => { cancelled = true; };
  }, [apiFetch, apiBaseUrl, name, enabled]);
  return found.name === name ? found.id : null;
}
