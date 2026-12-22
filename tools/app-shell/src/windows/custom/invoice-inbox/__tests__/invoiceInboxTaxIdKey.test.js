// @covers tools/app-shell/src/windows/custom/invoice-inbox/invoiceInboxTaxIdKey.js
// New file justification: invoiceInboxTaxIdKey.js is a new pure module (codes, effective key, hint rules); no existing test covers it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TAX_ID_KEY_CODES, DEFAULT_TAX_ID_KEY, taxIdKeyLabelKey, effectiveTaxIdKey, taxIdLooksForeignForNif, taxIdLooksSpanish, taxIdKeyHintKey,
} from '../invoiceInboxTaxIdKey.js';

describe('codes', () => {
  it('are the seven keys of the list, the default being the NIF', () => {
    assert.deepEqual([...TAX_ID_KEY_CODES], ['1', '2', '3', '4', '5', '6', '7']);
    assert.equal(DEFAULT_TAX_ID_KEY, '1');
  });

  it('each one names its locale key', () => {
    assert.equal(taxIdKeyLabelKey('4'), 'invoiceInboxReviewTaxIdKey4');
    assert.deepEqual(TAX_ID_KEY_CODES.map(taxIdKeyLabelKey).length, 7);
  });
});

describe('effectiveTaxIdKey', () => {
  it('is the code the server sent when it is one of the list', () => {
    for (const code of TAX_ID_KEY_CODES) assert.equal(effectiveTaxIdKey(code), code);
    assert.equal(effectiveTaxIdKey(' 4 '), '4');
    assert.equal(effectiveTaxIdKey(4), '4');
  });

  it('falls back to the NIF key when it is blank, missing or unknown', () => {
    for (const value of [undefined, null, '', '  ', '0', '8', 'x', '12']) {
      assert.equal(effectiveTaxIdKey(value), '1', String(value));
    }
  });
});

describe('taxIdLooksForeignForNif', () => {
  it('warns when the key is 1 and the tax id fits no Spanish shape', () => {
    assert.equal(taxIdLooksForeignForNif('1', 'FR64443061841'), true);
    assert.equal(taxIdLooksForeignForNif('1', '30-71564823-3'), true);
    assert.equal(taxIdLooksForeignForNif(undefined, 'FR64443061841'), true, 'no key is the NIF key');
  });

  it('does not warn for a valid Spanish NIF, with or without its ES prefix', () => {
    assert.equal(taxIdLooksForeignForNif('1', 'B81639719'), false);
    assert.equal(taxIdLooksForeignForNif('1', 'b-81639719'), false);
    assert.equal(taxIdLooksForeignForNif('1', 'ESB81639719'), false);
  });

  it('does not warn for a Spanish shape with a wrong check digit: it may be a typo', () => {
    assert.equal(taxIdLooksForeignForNif('1', 'B81639710'), false);
  });

  it('does not warn for a blank tax id', () => {
    assert.equal(taxIdLooksForeignForNif('1', ''), false);
    assert.equal(taxIdLooksForeignForNif('1', '   '), false);
    assert.equal(taxIdLooksForeignForNif('1', null), false);
    assert.equal(taxIdLooksForeignForNif('1'), false);
  });

  it('never warns when the key is not 1', () => {
    for (const key of ['2', '3', '4', '5', '6', '7']) {
      assert.equal(taxIdLooksForeignForNif(key, 'FR64443061841'), false, key);
    }
  });
});

describe('taxIdLooksSpanish', () => {
  it('is true for a Spanish NIF, CIF or NIE with a valid check digit, spaces, dots and dashes ignored', () => {
    for (const id of ['B12345674', 'b-12345674', 'B 123.456.74', '12345678Z', 'X1234567L']) assert.equal(taxIdLooksSpanish(id), true, id);
  });

  it('ignores the ES prefix of a VAT number', () => {
    assert.equal(taxIdLooksSpanish('ESB12345674'), true);
    assert.equal(taxIdLooksSpanish('ES12345678Z'), true);
  });

  it('is false for a wrong shape, a wrong check digit and a blank value', () => {
    for (const id of ['FR64443061841', '30-71564823-3', 'B12345670', '12345678A', '', '   ', null, undefined]) assert.equal(taxIdLooksSpanish(id), false, String(id));
  });
});

describe('taxIdKeyHintKey', () => {
  const FOREIGN_HINT = 'invoiceInboxReviewTaxIdKeyHint';
  const SPANISH_HINT = 'invoiceInboxReviewTaxIdKeySpanishHint';
  const hint = (key, taxId, spanishCountry = true) => taxIdKeyHintKey({ key, taxId, spanishCountry });

  it('key 1 with a tax id that is clearly not Spanish: the foreign-id hint, whatever the country', () => {
    assert.equal(hint('1', 'FR64443061841'), FOREIGN_HINT);
    assert.equal(hint('1', 'FR64443061841', false), FOREIGN_HINT);
    assert.equal(hint(undefined, '30-71564823-3'), FOREIGN_HINT);
  });

  it('key 2, 4, 5 or 6 on a Spanish vendor with a valid Spanish tax id: the Spanish-id hint', () => {
    for (const key of ['2', '4', '5', '6']) {
      assert.equal(hint(key, 'B12345674'), SPANISH_HINT, key);
      assert.equal(hint(key, '12345678Z'), SPANISH_HINT, key);
      assert.equal(hint(key, 'X1234567L'), SPANISH_HINT, key);
    }
  });

  it('the ES prefix of the tax id is ignored', () => {
    assert.equal(hint('2', 'ESB12345674'), SPANISH_HINT);
  });

  it('keys 1, 3 and 7 never get the Spanish-id hint', () => {
    for (const key of ['1', '3', '7']) assert.equal(hint(key, 'B12345674'), null, key);
  });

  it('a tax id that is not a valid Spanish one gets no Spanish-id hint', () => {
    for (const key of ['2', '4', '5', '6']) {
      for (const id of ['FR64443061841', 'B12345670', '']) assert.equal(hint(key, id), null, `${key} ${id}`);
    }
  });

  it('a vendor that is not read as Spanish (another country, or one stored by id) gets no Spanish-id hint', () => {
    for (const key of ['2', '4', '5', '6']) assert.equal(hint(key, 'B12345674', false), null, key);
  });

  it('never two hints: they need different keys, and the key-1 foreign-id hint comes first', () => {
    for (const key of TAX_ID_KEY_CODES) {
      for (const id of ['FR64443061841', 'B12345674', '']) {
        const result = hint(key, id);
        assert.ok(result === null || [FOREIGN_HINT, SPANISH_HINT].includes(result));
      }
    }
    assert.equal(hint('1', 'FR64443061841'), FOREIGN_HINT);
  });

  it('an unknown or blank key reads as the NIF key', () => {
    assert.equal(hint('9', 'FR64443061841'), FOREIGN_HINT);
    assert.equal(hint('', 'B12345674'), null);
  });
});
