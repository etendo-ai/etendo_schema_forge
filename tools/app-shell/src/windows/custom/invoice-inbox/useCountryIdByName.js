import { useEffect, useState } from 'react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { deriveSelectorUrl } from '@/components/copilot/ocr/ocrQuery.js';
import { buildUrlWithParams } from '@/lib/buildUrlWithParams.js';
import { normalizeLabel } from '@/lib/matchOptionLabel.js';
import { PICKER_SELECTORS } from './InvoiceInboxReviewPickers.jsx';
import { countryIdOf, countryIso, countryNameIn, countryNameVariants } from './invoiceInboxCountry.js';

const LOOKUP_LIMIT = 20;
/** The selector's own cap: the whole country list (about 250) in one page, to find an option by id. */
const ALL_COUNTRIES_LIMIT = 1000;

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

/** The country option of `items` the printed text names: its label or ISO code exactly, else a label of its ISO region in any language. */
export function matchCountryOption(items, name, locale) {
  const iso = countryIso(name);
  const exact = items.find((item) => exactCountryId([item], name) != null);
  if (exact) return exact;
  if (!iso) return null;
  const variants = countryNameVariants(iso, locale);
  return items.find((item) => variants.has(normalizeLabel(item?.label || item?.name || ''))) ?? null;
}

/** What the selector is asked for, in order: the country's name in the UI language, in English, then the text itself. */
function lookupQueries(name, locale) {
  const iso = countryIso(name);
  const queries = iso ? [countryNameIn(iso, locale), countryNameIn(iso, 'en'), name] : [name];
  return [...new Set(queries.map((query) => String(query).trim()).filter(Boolean))];
}

async function searchCountries(apiFetch, apiBaseUrl, query, limit = LOOKUP_LIMIT) {
  const spec = PICKER_SELECTORS.country;
  const url = buildUrlWithParams(
    deriveSelectorUrl(apiBaseUrl, spec.spec, spec.entity, spec.column),
    { q: query, limit, offset: 0 },
  );
  const response = await apiFetch(url, { baseUrl: '' });
  if (!response?.ok) return [];
  const data = await response.json();
  return Array.isArray(data?.items) ? data.items : [];
}

const NOT_FOUND = Object.freeze({ id: null, label: '' });

/** The whole country list per `apiBaseUrl|locale` (the selector labels in the session language): a promise, so concurrent mounts share one request. */
const countryListCache = new Map();

/** Forgets the cached country lists (tests; a session never needs it). */
export function clearCountryListCache() {
  countryListCache.clear();
}

/** The whole country list (one page, the selector's cap), cached per base URL and locale; a failed or empty answer is never kept. */
function allCountries(apiFetch, apiBaseUrl, locale) {
  const key = `${apiBaseUrl}|${locale}`;
  if (!countryListCache.has(key)) {
    const request = searchCountries(apiFetch, apiBaseUrl, '', ALL_COUNTRIES_LIMIT)
      .then((items) => {
        if (items.length === 0) countryListCache.delete(key);
        return items;
      })
      .catch((error) => {
        countryListCache.delete(key);
        throw error;
      });
    countryListCache.set(key, request);
  }
  return countryListCache.get(key);
}

/**
 * The option of a country stored by id (`id:100`, see `countryIdOf`): the selector has no lookup by id, so the whole list (the
 * language of the session) is read once per base URL and locale and the option with that id is picked from it.
 */
async function lookUpCountryById(apiFetch, apiBaseUrl, id, locale) {
  const hit = (await allCountries(apiFetch, apiBaseUrl, locale)).find((item) => String(item?.id ?? '') === id);
  return hit ? { id: hit.id, label: String(hit.label || hit.name || '') } : NOT_FOUND;
}

/** The `{id, label}` of the country option that is exactly `name` (see `matchCountryOption`), else `NOT_FOUND`. */
async function lookUpCountry(apiFetch, apiBaseUrl, name, locale) {
  const storedId = countryIdOf(name);
  if (storedId) return lookUpCountryById(apiFetch, apiBaseUrl, storedId, locale);
  for (const query of lookupQueries(name, locale)) {
    const hit = matchCountryOption(await searchCountries(apiFetch, apiBaseUrl, query), name, locale);
    if (hit?.id) return { id: hit.id, label: String(hit.label || hit.name || '') };
  }
  return NOT_FOUND;
}

/**
 * ETP-6361 — the selector option (`{id, label}`) of a country known only by TEXT (the new vendor's country is read
 * from the document, stored by the review, or the default). The region picker needs the id of its country, and the
 * country field its label in the screen's language; the same `contacts` country selector the country picker uses
 * answers. The text may be the ISO code the review stores (`ES`), a name in any language ("Spain", "Espana",
 * "España": the selector labels in ONE language and carries no ISO) or the label an older version stored; it is
 * resolved through its ISO code (`invoiceInboxCountry.js`). Resolves once per name and locale, by EXACT match only
 * (never a prefix: "ES" must not become "Eslovaquia", a region of the wrong country is refused by the server); `id`
 * is null while pending, when nothing matches or when the request fails (the region stays disabled: the user can still
 * pick the country by hand). Never guesses an id.
 *
 * @param {{apiBaseUrl: string, name: string, locale?: string, enabled: boolean}} options `enabled` false skips the lookup
 * @returns {{id: string|null, label: string}}
 */
export function useCountryByName({ apiBaseUrl, name, locale = 'es_ES', enabled }) {
  const apiFetch = useApiFetch();
  const [found, setFound] = useState({ key: '', ...NOT_FOUND });
  const key = `${locale}|${name}`;
  useEffect(() => {
    if (!enabled || !name) return undefined;
    let cancelled = false;
    lookUpCountry(apiFetch, apiBaseUrl, name, locale)
      .catch(() => NOT_FOUND)
      .then((result) => { if (!cancelled) setFound({ key, ...result }); });
    return () => { cancelled = true; };
  }, [apiFetch, apiBaseUrl, name, locale, key, enabled]);
  return found.key === key ? { id: found.id, label: found.label } : NOT_FOUND;
}

/** The id half of `useCountryByName` (null while pending or unresolved). */
export function useCountryIdByName(options) {
  return useCountryByName(options).id;
}
