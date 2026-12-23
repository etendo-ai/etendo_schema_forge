// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxCountry.js
// New file justification: no existing suite covers the locale-independent country resolution (ETP-6361: BUG-2 printed
// country in another language, BUG-3 the stored value must not depend on the language of the screen).
import {
  countryDisplay, countryIdOf, countryIso, countryNameIn, countryNameVariants, countryPickPatch, countryValueToStore, isCountryId, locationPatch,
  serverCountryText,
} from '../invoiceInboxCountry.js';

describe('countryIso', () => {
  it.each([
    ['ES', 'ES'], ['es', 'ES'], ['Fr', 'FR'], ['Spain', 'ES'], ['Espana', 'ES'], ['España', 'ES'], ['ESPAÑA', 'ES'],
    ['UK', 'GB'], ['uk', 'GB'], ['EL', 'GR'], ['Deutschland', 'DE'], ['France', 'FR'], ['Francia', 'FR'], ['Frankreich', 'FR'], ['Argentina', 'AR'], ['Estados Unidos', 'US'],
  ])('%s is %s whatever the language', (printed, iso) => {
    expect(countryIso(printed)).toBe(iso);
  });

  it.each([[''], ['   '], [null], [undefined], ['Atlantis'], ['Eslov'], ['ZZ'], ['1'], ['E5']])('%j is no country', (printed) => {
    expect(countryIso(printed)).toBeNull();
  });
});

// ETP-6843: a country printed with its political dressing is read tolerantly; the exact match always wins.
describe('countryIso — tolerant reading of a dressed name (ETP-6843)', () => {
  it.each([
    ['República Argentina', 'AR'], ['REPUBLICA ARGENTINA', 'AR'], ['republica argentina', 'AR'], ['Rep. Argentina', 'AR'], ['Rep Argentina', 'AR'],
    ['República de Argentina', 'AR'], ['Republic of Argentina', 'AR'], ['Reino de España', 'ES'], ['Reino de Espana', 'ES'],
    ['República Federal de Alemania', 'DE'], ['República Oriental del Uruguay', 'UY'], ['Republic of the Philippines', 'PH'],
    ['República Argentina.', 'AR'], ['  República   Argentina  ', 'AR'], ['República de Chile', 'CL'], ['República del Perú', 'PE'],
    ['Kingdom of Spain', 'ES'], ['Kingdom of the Netherlands', 'NL'],
  ])('%j is %s', (printed, iso) => {
    expect(countryIso(printed)).toBe(iso);
  });

  it.each([
    ['Buenos Aires, Argentina', 'AR'], ['Maliaño, Cantabria, España', 'ES'], ['Mar del Plata · Argentina', 'AR'],
    ['Buenos Aires, República Argentina', 'AR'], ['Zaragoza, Reino de España', 'ES'], ['Lyon, France', 'FR'],
  ])('the LAST segment after a comma or a dot decides: %j is %s', (printed, iso) => {
    expect(countryIso(printed)).toBe(iso);
  });

  it.each([
    ['República Dominicana', 'DO'], ['República Democrática del Congo', 'CD'], ['República del Congo', 'CG'],
  ])('a real country name that starts with "República" stays exact: %j is %s', (printed, iso) => {
    expect(countryIso(printed)).toBe(iso);
  });

  it('an exact code or name is never reinterpreted', () => {
    expect(countryIso('ES')).toBe('ES');
    expect(countryIso('Spain')).toBe('ES');
    expect(countryIso('Argentina')).toBe('AR');
    expect(countryIso('China')).toBe('CN');
  });

  it.each([
    ['República Checa'], ['Rep. Checa'], ['República de Corea'], ['Corea'], ['Republic of China'], ['República de China'],
    ['República Atlantis'], ['República'], ['Rep.'], ['Reino de'], ['Reino de Narnia'], ['Rep. ES'], ['República de ES'], ['Madrid, Atlantis'],
  ])('%j gives null: ambiguous, unknown or a bare code behind the dressing', (printed) => {
    expect(countryIso(printed)).toBeNull();
  });

  it('never fuzzy: a typo of a country stays null', () => {
    expect(countryIso('República Argentna')).toBeNull();
    expect(countryIso('Republica Argentinaa')).toBeNull();
  });

  it('a name inside a longer sentence is not read: only the whole text or its last segment counts', () => {
    expect(countryIso('Calle Mayor 1 Argentina Buenos')).toBeNull();
    expect(countryIso('Argentina, Buenos Aires')).toBeNull();
  });
});

describe('countryIso — what a printed line leaves at its end (whitespace . , ; :)', () => {
  it.each([
    ['República Argentina   .', 'AR'], ['Rep. Argentina ;:', 'AR'], ['República Argentina ,.;: ', 'AR'], ['Argentina \t\n.', 'AR'],
    ['España ,.;:', 'ES'], ['Reino de España  .', 'ES'], ['Buenos Aires, República Argentina .;', 'AR'],
  ])('%j resolves like the clean name: %s', (printed, iso) => {
    expect(countryIso(printed)).toBe(iso);
  });

  it.each([
    ['República de China  .'], ['Republic of China ;:'], ['Rep. de China ,'], ['Rep. ES ,.'], ['República de ES  ;'], ['ES .'],
  ])('%j still gives null: a name that dressing would turn into another country, or a bare code, is not a name', (printed) => {
    expect(countryIso(printed)).toBeNull();
  });

  it('a very long run of separators ends quickly, with or without a name in front of it', () => {
    const run = ' .,;:'.repeat(20_000); // 100k characters
    const started = Date.now();
    expect(countryIso(run)).toBeNull();
    expect(countryIso(`República Argentina${run}`)).toBe('AR');
    expect(countryIso(`Argentina${run}`)).toBe('AR');
    expect(countryIso(`Republic of China${run}`)).toBeNull();
    expect(countryIso(`Atlantis${run}`)).toBeNull();
    // A generous bound: only a quadratic scan of the 100k characters could miss it.
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('countryIso caching', () => {
  it('builds one Intl.DisplayNames per language, however many lookups', () => {
    const real = Intl.DisplayNames;
    let built = 0;
    Intl.DisplayNames = class extends real { constructor(...args) { super(...args); built += 1; } };
    try {
      countryNameIn('ES', 'es_ES'); countryNameIn('FR', 'es_ES'); countryNameIn('DE', 'es_ES');
      countryNameVariants('ES', 'es_ES');
      expect(built).toBeLessThanOrEqual(8); // at most one per supported language, ever
      const before = built;
      for (let i = 0; i < 20; i += 1) countryNameIn('IT', 'es_ES');
      expect(built).toBe(before);
    } finally {
      Intl.DisplayNames = real;
    }
  });
});

describe('countryNameIn / countryNameVariants', () => {
  it('names a country in the language of the screen, English as the fallback', () => {
    expect(countryNameIn('ES', 'es_ES')).toBe('España');
    expect(countryNameIn('ES', 'en_US')).toBe('Spain');
    expect(countryNameIn('FR', 'es_AR')).toBe('Francia');
    expect(countryNameIn('', 'es_ES')).toBe('');
  });

  it('knows every name a selector may label a country with, accents and case ignored', () => {
    const names = countryNameVariants('ES', 'es_ES');
    expect(names.has('espana')).toBe(true);
    expect(names.has('spain')).toBe(true);
    expect(names.has('francia')).toBe(false);
  });
});

describe('countryValueToStore / countryDisplay', () => {
  it('stores the ISO code of a picked label in any language, so it reads back in every locale', () => {
    expect(countryValueToStore('España')).toBe('ES');
    expect(countryValueToStore('Spain')).toBe('ES');
    expect(countryValueToStore('Francia')).toBe('FR');
  });

  it('keeps the label of a country nobody recognises when the option has no id (the server resolves it by exact name)', () => {
    expect(countryValueToStore('  Atlantis ')).toBe('Atlantis');
    expect(countryValueToStore(null)).toBe('');
    expect(countryValueToStore('Atlantis', '')).toBe('Atlantis');
    expect(countryValueToStore('Atlantis', null)).toBe('Atlantis');
  });

  it('stores id:<c_country_id> of the option when the browser cannot name the country (NEW-1: the US, Holanda), whatever the id looks like', () => {
    expect(countryValueToStore('Estados Unidos de América', '100')).toBe('id:100');
    expect(countryValueToStore('Holanda', ' 105 ')).toBe('id:105');
    expect(countryValueToStore('Isla', '0123456789ABCDEF0123456789ABCDEF')).toBe('id:0123456789ABCDEF0123456789ABCDEF');
    // ISO still wins when the browser knows the country, the id never replaces it.
    expect(countryValueToStore('España', '106')).toBe('ES');
  });

  it('only the id: marker is a stored id: a bare number, hex or ISO code is not (OCR text can never produce the marker)', () => {
    expect(countryIdOf('id:100')).toBe('100');
    expect(countryIdOf(' id:105 ')).toBe('105'); // only the outer whitespace is trimmed
    expect(isCountryId('id:0123456789ABCDEF0123456789ABCDEF')).toBe(true);
    for (const no of ['100', 'ES', 'Spain', '', null, undefined, 'id:', 'id:  ', 'ID:105', 'Id:105', ' ID:105 ', 'id: 105', 'id:10 5', '0123456789ABCDEF0123456789ABCDEF']) {
      expect(isCountryId(no)).toBe(false);
      expect(countryIdOf(no)).toBeNull();
    }
  });

  it('shows a stored code or a name in the language of the screen, and the text itself when nobody recognises it', () => {
    expect(countryDisplay('ES', 'es_ES')).toBe('España');
    expect(countryDisplay('ES', 'en_US')).toBe('Spain');
    expect(countryDisplay('España', 'en_US')).toBe('Spain');
    expect(countryDisplay('Spain', 'es_AR')).toBe('España');
    expect(countryDisplay('Atlantis', 'es_ES')).toBe('Atlantis');
    expect(countryDisplay('', 'es_ES')).toBe('');
  });

  it('a stored marker is never shown as a name', () => {
    expect(countryDisplay('id:100', 'es_ES')).toBe('');
    expect(countryIso('id:100')).toBeNull();
  });
});

describe('the country part of the vendor patches (pure)', () => {
  it('serverCountryText turns a printed name only the browser knows into its ISO code and keeps the rest', () => {
    expect(serverCountryText('Deutschland')).toBe('DE');
    expect(serverCountryText('ES')).toBe('ES');
    expect(serverCountryText('es')).toBe('es');
    expect(serverCountryText('id:100')).toBe('id:100');
    expect(serverCountryText('Holanda')).toBe('Holanda');
    expect(serverCountryText('')).toBe('');
  });

  it('locationPatch carries the stored country with the region; with nothing stored the region goes alone', () => {
    expect(locationPatch('', 'R-1')).toEqual({ region: 'R-1' });
    expect(locationPatch('ES', 'R-MAD')).toEqual({ countryName: 'ES', region: 'R-MAD' });
    expect(locationPatch('Deutschland', 'R-BAV')).toEqual({ countryName: 'DE', region: 'R-BAV' });
    expect(locationPatch('id:100', '')).toEqual({ countryName: 'id:100', region: '' });
  });

  it('countryPickPatch: a different country clears the region (only when there was one), the same one keeps it, a no-op gives null', () => {
    expect(countryPickPatch({ value: 'FR', stored: 'ES', regionId: '', same: false })).toEqual({ countryName: 'FR' });
    expect(countryPickPatch({ value: 'FR', stored: 'ES', regionId: 'R-MAD', same: false })).toEqual({ countryName: 'FR', region: '' });
    expect(countryPickPatch({ value: 'ES', stored: 'Spain', regionId: 'R-MAD', same: true })).toEqual({ countryName: 'ES', region: 'R-MAD' });
    expect(countryPickPatch({ value: 'ES', stored: 'es', regionId: 'R-MAD', same: true })).toBeNull();
    expect(countryPickPatch({ value: 'id:100', stored: 'id:100', regionId: '', same: true })).toBeNull();
    expect(countryPickPatch({ value: 'ES', stored: '', regionId: '', same: true })).toBeNull();
  });
});
