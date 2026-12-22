import { normalizeLabel } from '@/lib/matchOptionLabel.js';

/**
 * ETP-6361 — a country of the new vendor's address, independent of the language it is written in.
 *
 * The contacts country selector answers `{id, label}` only: the label is TRANSLATED to the session language ("España"
 * in es_ES, "Spain" in en_US) and the row carries no ISO code. A document prints its country in whatever language it
 * was written in ("Spain", "Espana", "ES"), and the browser can name any ISO region in any language
 * (`Intl.DisplayNames`). So a printed country, or a selector label, is resolved to its ISO 3166-1 alpha-2 code through
 * the names the browser knows, and the code is what the review stores (the server resolves a code exactly, whatever the
 * tenant's language, see `InvoiceInboxConfirmSeeds.countryId`).
 */

/** Languages a printed country or a selector label is recognised in, besides the UI language. The first wins a clash. */
const NAME_LANGUAGES = Object.freeze(['en', 'es', 'fr', 'de', 'it', 'pt', 'ca', 'nl']);
/** The officially assigned ISO 3166-1 alpha-2 codes: Intl also names reserved and retired ones ("FX" is France too). */
const ISO_CODES = Object.freeze((
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY ' +
  'BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK ' +
  'FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR ' +
  'IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ' +
  'ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
  'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF ' +
  'TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ').filter(Boolean));
const ISO_CODE_SET = new Set(ISO_CODES);

/** A UI locale such as `es_AR` as a BCP 47 language tag. */
function languageTag(locale) {
  return String(locale || 'es_ES').replaceAll('_', '-');
}

/** One `Intl.DisplayNames` per language (building one per call is the slow part); null when the browser has no data for it. */
const displayNames = new Map();
function displayNamesOf(language) {
  if (!displayNames.has(language)) {
    try {
      displayNames.set(language, new Intl.DisplayNames([language], { type: 'region', fallback: 'none' }));
    } catch {
      displayNames.set(language, null);
    }
  }
  return displayNames.get(language);
}

/** The browser's name of an ISO region in a language, or '' when it has none (an unassigned code answers itself). */
function regionName(iso, language) {
  try {
    const name = displayNamesOf(language)?.of(iso);
    return name && name !== iso ? name : '';
  } catch {
    return '';
  }
}

/** Codes people print that are not the ISO 3166-1 alpha-2 code of the country: the European "UK" and "EL". */
const CODE_ALIASES = Object.freeze({ uk: 'GB', el: 'GR' });

let index = null;

/** Normalized name → ISO code, over every region and every known language; a name two regions share is dropped. */
function nameIndex() {
  if (index) return index;
  const names = new Map();
  const ambiguous = new Set();
  for (const language of NAME_LANGUAGES) {
    for (const iso of ISO_CODES) {
      const key = normalizeLabel(regionName(iso, language));
      if (!key) continue;
      if (names.has(key) && names.get(key) !== iso) ambiguous.add(key);
      else if (!names.has(key)) names.set(key, iso);
    }
  }
  for (const key of ambiguous) names.delete(key);
  index = names;
  return index;
}

/** The ISO code of a country given EXACTLY: the code itself (`es`, `ES`) or its name in a known language; null otherwise. */
function exactCountryIso(printed) {
  const key = normalizeLabel(printed);
  if (!key) return null;
  const names = nameIndex();
  if (/^[a-z]{2}$/.test(key)) {
    const iso = key.toUpperCase();
    return ISO_CODE_SET.has(iso) ? iso : (CODE_ALIASES[key] ?? names.get(key) ?? null);
  }
  return names.get(key) ?? null;
}

/**
 * The leading words that dress a country's name on a document without being part of it: "República [Federal|Oriental|
 * Bolivariana|Islámica] [de|del|de la…]", "Rep.", "Republic of [the]", "Reino de…", "Kingdom of [the]". Matched on the
 * NORMALIZED text (lower case, no accents). "República Argentina" has no connector, so it is optional.
 */
const COUNTRY_PREFIX = new RegExp(
  '^(?:republica(?: (?:federal|oriental|bolivariana|islamica))?(?: (?:de la|de los|de las|del|de))?'
  + '|rep\\.?(?: (?:de la|de los|de las|del|de))?'
  + '|republic of(?: the)?'
  + '|reino (?:de la|de los|de las|del|de)'
  + '|kingdom of(?: the)?)\\s+',
);
/** Names whose prefix-stripped form is ANOTHER country: "Republic of China" is Taiwan, stripped it would read China. */
const NEVER_STRIPPED = Object.freeze(new Set(['republica de china', 'republic of china', 'rep. de china', 'rep de china']));
const SEGMENT_SEPARATOR = /[,·]/;

/** Whether a character is one of the whitespace, `.`, `,`, `;`, `:` a printed line leaves at its end. */
function isTrailingSeparator(char) {
  return '.,;:'.includes(char) || /\s/.test(char);
}

/** The text without those characters at its end: a linear scan, so a long run of them cannot make a regex backtrack. */
function trimTrailingSeparators(text) {
  let end = text.length;
  while (end > 0 && isTrailingSeparator(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/** A name only (never a bare two-letter code: "Rep. ES" is not a country), after trimming what a printed line leaves around it. */
function nameOnlyIso(text) {
  const key = trimTrailingSeparators(normalizeLabel(text));
  if (key.length < 3) return null;
  return nameIndex().get(key) ?? null;
}

/** The text without its leading "República de…" / "Reino de…" dressing, or null when it has none (or must keep it). */
function withoutCountryPrefix(text) {
  const key = trimTrailingSeparators(normalizeLabel(text));
  if (NEVER_STRIPPED.has(key)) return null;
  const rest = key.replace(COUNTRY_PREFIX, '');
  return rest !== key && rest !== '' ? rest : null;
}

/**
 * ETP-6843 — the country of a text that is NOT exactly a code or a known name, read tolerantly: "República
 * Argentina", "Rep. Argentina", "Republic of Argentina", "Reino de España", "Buenos Aires, Argentina". Tried in this
 * order, over the whole text and then over its LAST segment (after a comma or "·"): the name without its leading
 * "República de…" / "Reino de…" words, which must be exactly a known country (case and accents ignored, never fuzzy).
 * A name two regions share, or one nobody recognises, is null. The exact match always wins and is tried first by
 * `countryIso`, so real names that start with "República" ("República Dominicana", "República Democrática del Congo")
 * never reach this.
 */
function tolerantCountryIso(printed) {
  const text = String(printed ?? '');
  const segments = text.split(SEGMENT_SEPARATOR).map((part) => part.trim()).filter(Boolean);
  const candidates = [text, ...(segments.length > 1 ? [segments[segments.length - 1]] : [])];
  for (const candidate of candidates) {
    const rest = withoutCountryPrefix(candidate);
    const iso = (rest && nameOnlyIso(rest)) || nameOnlyIso(candidate);
    if (iso) return iso;
  }
  return null;
}

/**
 * The ISO code of a country given as text: the code itself (`es`, `ES`) or its name in any known language ("Spain",
 * "Espana", "España", "Francia"), else — ETP-6843 — read tolerantly (see `tolerantCountryIso`: "República Argentina").
 * Null when it is none of these, so the caller keeps the text it has.
 *
 * @param {string} printed the country as printed or as the selector labels it
 * @returns {string|null} the upper-case code
 */
export function countryIso(printed) {
  return exactCountryIso(printed) ?? tolerantCountryIso(printed);
}

/** The name of a country (ISO code) in the UI language, else in English, else the code; '' for a blank code. */
export function countryNameIn(iso, locale) {
  if (!iso) return '';
  return regionName(iso, languageTag(locale)) || regionName(iso, 'en') || iso;
}

/** Every normalized name an ISO code has (UI language first, then the known languages): what a selector may label it. */
export function countryNameVariants(iso, locale) {
  const variants = new Set();
  for (const language of [languageTag(locale), ...NAME_LANGUAGES]) {
    const key = normalizeLabel(regionName(iso, language));
    if (key) variants.add(key);
  }
  return variants;
}

/**
 * The marker of a country stored BY ID: `id:<c_country_id>` (`id:100`). Etendo ids come in two shapes (legacy numeric such as '100'
 * for the US, and 32-hex), so the id alone cannot be told from a printed text: the marker is written by the SPA (OCR text is not
 * expected to produce it), and the backend resolves ONLY this form for ids. It is read EXACTLY as the backend does: the whole value
 * trimmed, the lowercase prefix `id:`, then the id with no whitespace (`ID:105`, `id: 105` are plain text, not markers).
 */
const COUNTRY_ID_MARKER = /^id:(\S+)$/;

/** The `c_country_id` a stored value carries (`id:100` gives '100'), or null when it is not a marker. */
export function countryIdOf(value) {
  const match = COUNTRY_ID_MARKER.exec(String(value ?? '').trim());
  return match ? match[1] : null;
}

/** Whether the stored value is a country stored by id (the marker above). */
export function isCountryId(value) {
  return countryIdOf(value) != null;
}

/**
 * What the review stores as `countryName` when the user picks a country. It must not depend on the language of the screen:
 * 1. the ISO code when the browser can name the country (`Intl.DisplayNames`), else
 * 2. `id:<c_country_id>` of the picked option (every option has an id, in any format; ~25 Etendo labels such as
 *    "Estados Unidos de América" have no browser name), else
 * 3. the trimmed label (an option without an id: only what an older version stored, resolved by exact name).
 *
 * @param {string} label the label of the picked option
 * @param {string|number} [id] the id of the picked option
 * @returns {string}
 */
export function countryValueToStore(label, id) {
  const iso = countryIso(label);
  if (iso) return iso;
  const optionId = String(id ?? '').trim();
  return optionId ? `id:${optionId}` : String(label ?? '').trim();
}

/** The country text the server resolves for a stored value: a printed name only the browser knows becomes its ISO code. */
export function serverCountryText(stored) {
  const text = String(stored ?? '');
  const iso = text !== '' ? countryIso(text) : null;
  return iso && text.toUpperCase() !== iso ? iso : text;
}

/**
 * The single `newVendor` patch of a region pick or clear: the country the region belongs to travels with it (the server checks the
 * region against the country of the same patch). Nothing stored (Spain by default): the region goes alone.
 */
export function locationPatch(stored, region) {
  const text = String(stored ?? '');
  return text === '' ? { region } : { countryName: serverCountryText(text), region };
}

/**
 * The single `newVendor` patch of a country pick, or null when it changes nothing. A different country clears the old region (only
 * sent when there was one); the SAME country keeps it (the server drops the region whenever the stored text changes) and is only
 * written when the vendor holds it as a text the server may not resolve.
 *
 * @param {{value: string, stored: string, regionId: string, same: boolean}} pick `value` is `countryValueToStore(...)`
 * @returns {{countryName: string, region?: string}|null}
 */
export function countryPickPatch({ value, stored, regionId, same }) {
  if (same && (stored === '' || value.toLowerCase() === stored.toLowerCase())) return null;
  const patch = { countryName: value };
  if (regionId) patch.region = same ? regionId : '';
  return patch;
}

/**
 * How a stored or printed country reads on screen: the name in the UI language when the text is a code or a name the
 * browser knows, else the text as it is (a label stored by an older version of the panel, a name nobody recognises).
 */
export function countryDisplay(printed, locale) {
  const text = String(printed ?? '').trim();
  // A marker is no name: the selector's label replaces it once resolved (nothing meanwhile, never the raw `id:100`).
  if (isCountryId(text)) return '';
  const iso = countryIso(text);
  return iso ? countryNameIn(iso, locale) : text;
}
