// @covers tools/app-shell/src/locales/en_US.json
// @covers tools/app-shell/src/locales/es_ES.json
// @covers tools/app-shell/src/locales/es_AR.json
import { describe, expect, it } from 'vitest';
import enUS from '../en_US.json';
import esES from '../es_ES.json';
import esAR from '../es_AR.json';
import { documentNoRecoveryFor } from '@/lib/periodNotAvailable.js';

// The label of the "go to Document Sequence" action offered when a document number is already used.
// Resolved through useUI(); a missing key renders the raw identifier on the error button.
// Considered extending page-error-keys-locale-parity.vitest.js: it is bound to another key set.
const KEY = documentNoRecoveryFor(null, () => {}).labelKey;
const DICTIONARIES = { en_US: enUS, es_ES: esES, es_AR: esAR };

function lookup(dictionary) {
  return Object.values(dictionary).map((section) => section?.[KEY]).find((v) => typeof v === 'string');
}

describe('duplicate document number recovery label key', () => {
  for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
    it(`${locale} defines a non-empty label`, () => {
      const value = lookup(dictionary);
      expect(typeof value).toBe('string');
      expect(value.trim()).not.toBe('');
    });
  }

  it('is translated, not the same sentence as the English one', () => {
    expect(lookup(esES)).not.toBe(lookup(enUS));
    expect(lookup(esAR)).not.toBe(lookup(enUS));
  });
});
