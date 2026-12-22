// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxLinks.js
// New file justification: invoiceInboxLinks.js is a new module (ETP-6843); no existing test covers it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSION_RATES_ROUTE, CONVERSION_RATES_WINDOW_ID, CONTACTS_ROUTE, CONTACTS_WINDOW_ID,
  conversionRatesMenuPath, contactPath, canOpenWindow, splitAtToken,
} from '../invoiceInboxLinks.js';

describe('constants', () => {
  it('name the Conversion Rates (116) and Contacts (123) windows and their routes', () => {
    assert.equal(CONVERSION_RATES_ROUTE, '/conversion-rates');
    assert.equal(CONVERSION_RATES_WINDOW_ID, '116');
    assert.equal(CONTACTS_ROUTE, '/contacts');
    assert.equal(CONTACTS_WINDOW_ID, '123');
  });
});

describe('conversionRatesMenuPath', () => {
  it('flag off, missing or not strictly true: Finance > Conversion Rates', () => {
    const legacy = { groupKey: 'Finance', itemKey: 'Conversion Rates' };
    assert.deepEqual(conversionRatesMenuPath({ currencyConversionV2: false }), legacy);
    assert.deepEqual(conversionRatesMenuPath({}), legacy);
    assert.deepEqual(conversionRatesMenuPath(undefined), legacy);
    assert.deepEqual(conversionRatesMenuPath(null), legacy);
    assert.deepEqual(conversionRatesMenuPath({ currencyConversionV2: 'true' }), legacy);
    assert.deepEqual(conversionRatesMenuPath({ currencyConversionV2: 1 }), legacy);
  });

  it('flag on: Settings > Currency Conversion', () => {
    assert.deepEqual(conversionRatesMenuPath({ currencyConversionV2: true }), { groupKey: 'Settings', itemKey: 'Currency Conversion' });
  });

  it('another capability does not move it', () => {
    assert.deepEqual(conversionRatesMenuPath({ structuredAddressForSepa: true }), { groupKey: 'Finance', itemKey: 'Conversion Rates' });
  });
});

describe('contactPath', () => {
  it('is the contact route plus the id', () => {
    assert.equal(contactPath('ABC123'), '/contacts/ABC123');
  });

  it('encodes what is not URL-safe, so an id never escapes the route', () => {
    assert.equal(contactPath('a/b c'), '/contacts/a%2Fb%20c');
    assert.equal(contactPath('../x?y=1'), '/contacts/..%2Fx%3Fy%3D1');
  });
});

describe('canOpenWindow', () => {
  it('opens with the read-only and the full tiers', () => {
    assert.equal(canOpenWindow({ 116: 'read-only' }, '116'), true);
    assert.equal(canOpenWindow({ 116: 'full' }, '116'), true);
  });

  it('fails closed for anything else: no map, no entry, another window, another tier', () => {
    assert.equal(canOpenWindow(undefined, '116'), false);
    assert.equal(canOpenWindow(null, '116'), false);
    assert.equal(canOpenWindow({}, '116'), false);
    assert.equal(canOpenWindow({ 123: 'full' }, '116'), false);
    assert.equal(canOpenWindow({ 116: 'none' }, '116'), false);
    assert.equal(canOpenWindow({ 116: 'hidden' }, '116'), false);
    assert.equal(canOpenWindow({ 116: true }, '116'), false);
    assert.equal(canOpenWindow({ 116: '' }, '116'), false);
  });
});

describe('splitAtToken', () => {
  const TOKEN = '\u0001path\u0001';

  it('splits a text around the token', () => {
    assert.deepEqual(splitAtToken(`Añádelo en ${TOKEN} y pulsa`, TOKEN), ['Añádelo en ', ' y pulsa']);
  });

  it('keeps an empty side when the token starts or ends the text', () => {
    assert.deepEqual(splitAtToken(`${TOKEN} al final`, TOKEN), ['', ' al final']);
    assert.deepEqual(splitAtToken(`al inicio ${TOKEN}`, TOKEN), ['al inicio ', '']);
    assert.deepEqual(splitAtToken(TOKEN, TOKEN), ['', '']);
  });

  it('is null when the text has no token', () => {
    assert.equal(splitAtToken('Sin ruta', TOKEN), null);
    assert.equal(splitAtToken('', TOKEN), null);
    assert.equal(splitAtToken(undefined, TOKEN), null);
  });

  it('splits at the FIRST token only; a second one stays in the tail', () => {
    assert.deepEqual(splitAtToken(`a ${TOKEN} b ${TOKEN} c`, TOKEN), ['a ', ` b ${TOKEN} c`]);
  });
});
