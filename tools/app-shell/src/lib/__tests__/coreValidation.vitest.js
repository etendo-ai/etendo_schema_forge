// @covers tools/app-shell/src/lib/coreValidation.js
import { describe, it, expect } from 'vitest';
import {
  getFieldError, getFieldErrors, getFirstViolation, normalizeFieldValue, normalizePhonePayload, getNativeInputProps, mapBackendFieldErrors, structuredBackendError, safeBackendMessage, ERROR_CODES,
} from '../coreValidation.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateRow } from '@etendo-ai/app-shell-core/lib/import/validateRows.js';
import { normalizePhone as normalizeSpreadsheetPhone } from '@etendo-ai/app-shell-core/lib/validation';

const name = { key: 'name', type: 'text', maxLength: 5 };
const email = { key: 'etgoEmail', column: 'EM_Etgo_Email', type: 'text' };
const age = { key: 'age', type: 'number', validation: { minimum: 1, maximum: 10 } };

describe('coreValidation — one contract, one code', () => {
  it('returns the same code for the same value on a flat-maxLength field and a declared one', () => {
    const declared = { key: 'name', validation: { maxLength: 5 } };
    expect(getFieldError(name, 'abcdefg').code).toBe(ERROR_CODES.MAX_LENGTH);
    expect(getFieldError(declared, 'abcdefg').code).toBe(ERROR_CODES.MAX_LENGTH);
  });
  it('maps MAX_LENGTH to a localizable descriptor with params', () => {
    expect(getFieldError(name, 'abcdefg')).toMatchObject({ key: 'fieldMaxLengthError', params: { maxLength: 5 } });
  });
  it('treats optional empty values as valid', () => {
    expect(getFieldError(name, '')).toBeNull();
    expect(getFieldError(email, '  ')).toBeNull();
    expect(getFieldError(age, null)).toBeNull();
  });
  it('infers email format through the engine and clears on a valid correction', () => {
    expect(getFieldError(email, 'nope')).toMatchObject({ key: 'sendModalInvalidEmail', code: ERROR_CODES.INVALID_FORMAT });
    expect(getFieldError(email, 'a@b.co')).toBeNull();
  });
  it('enforces declared minimum / maximum', () => {
    expect(getFieldError(age, 0).code).toBe(ERROR_CODES.MINIMUM);
    expect(getFieldError(age, 11).code).toBe(ERROR_CODES.MAXIMUM);
    expect(getFieldError(age, 5)).toBeNull();
  });
  it('does not emit a native max from the flat max, only from a declared maximum', () => {
    expect(getNativeInputProps({ key: 'pct', max: 100 })).not.toHaveProperty('max');
  });
  it('does not promote the flat max (silently clamped elsewhere)', () => {
    expect(getFieldError({ key: 'pct', max: 100 }, 150)).toBeNull();
  });
  it('measures a prefixed url field by its stored suffix: 55-char host passes, 61 fails, format still checked', () => {
    const web = { key: 'etgoWeb', column: 'EM_Etgo_Web', type: 'text', inputPrefix: 'https://', maxLength: 60 };
    const host = (n) => `${'a'.repeat(n - 4)}.com`;
    expect(getFieldErrors(web, host(55))).toEqual([]);
    expect(getFieldErrors(web, host(61)).map((e) => e.code)).toEqual([ERROR_CODES.MAX_LENGTH]);
    expect(getFieldErrors(web, 'not a host').length).toBeGreaterThan(0);
  });

  it('rejects a website that is not a secure, domain-shaped URL, honouring inputPrefix', () => {
    const web = { key: 'etgoWeb', column: 'EM_Etgo_Web', type: 'text', inputPrefix: 'https://' };
    expect(getFieldError(web, 'asda')).not.toBeNull();
    expect(getFieldError(web, 'example.com')).toBeNull();
  });
  it('legacy-invalid untouched value is skipped, changed invalid value is blocked', () => {
    expect(getFieldErrors(name, 'abcdefg', { hasPrevious: true, previous: 'abcdefg' })).toEqual([]);
    expect(getFieldErrors(name, 'abcdefgh', { hasPrevious: true, previous: 'abcdefg' })).toHaveLength(1);
  });
  it('legacy contracts without constraint metadata never fail', () => {
    expect(getFieldError({ key: 'x', type: 'text' }, 'anything'.repeat(100))).toBeNull();
  });
  it('record-level violation points at the offending field key', () => {
    expect(getFirstViolation([name, email], { name: 'ok', etgoEmail: 'bad' }))
      .toMatchObject({ key: 'etgoEmail', errorKey: 'sendModalInvalidEmail', code: 'INVALID_FORMAT' });
    expect(getFirstViolation([name, email], { name: 'ok', etgoEmail: 'a@b.co' })).toBeNull();
  });
});

describe('coreValidation — native attributes', () => {
  it('exposes maxLength, min, max and inputMode when declared', () => {
    expect(getNativeInputProps({ ...email, maxLength: 60 })).toEqual({ maxLength: 60, inputMode: 'email' });
    expect(getNativeInputProps(age)).toEqual({ min: 1, max: 10 });
    expect(getNativeInputProps({ key: 'etgoPhone', column: 'EM_Etgo_Phone', type: 'text' })).toEqual({ inputMode: 'tel' });
  });
  it('emits nothing when nothing is declared', () => {
    expect(getNativeInputProps({ key: 'x', type: 'text' })).toEqual({});
  });
});

describe('coreValidation — backend structured errors', () => {
  it('maps codes to field descriptors and drops raw internal messages', () => {
    const out = mapBackendFieldErrors({ fieldErrors: [
      { field: 'name', code: 'MAX_LENGTH', max: 5 },
      { field: 'etgoEmail', code: 'SQL_STATE_23505', message: 'ERROR: duplicate key at org.hibernate...' },
    ] });
    expect(out).toEqual({ name: { key: 'fieldMaxLengthError', params: { maxLength: 5 } } });
    expect(JSON.stringify(out)).not.toMatch(/hibernate|duplicate/);
  });
});

describe('coreValidation — same code across form, grid and import (ETP-4557)', () => {
  const legacy = [
    { key: 'website', column: 'Website', type: 'text' },
    { key: 'phone', column: 'Phone', type: 'text' },
    { key: 'etgoEmail', column: 'EM_Etgo_Email', type: 'text' },
  ];
  const declared = legacy.map((f, i) => ({ ...f, validation: { format: ['url', 'phone', 'email'][i], ...(i === 0 ? { allowedSchemes: ['https'] } : {}) } }));
  const values = { website: 'asda', phone: 'abc', etgoEmail: 'bad' };
  const identities = Object.fromEntries(legacy.map((f) => [f.key, { column: f.column, type: f.type }]));

  for (const [label, fields] of [['legacy contract (inferred)', legacy], ['contract declaring format', declared]]) {
    it(`form, grid and import agree: ${label}`, () => {
      const importConstraints = label.startsWith('contract')
        ? Object.fromEntries(declared.map((f) => [f.key, f.validation])) : {};
      const imp = validateRow(values, { fieldConstraints: importConstraints, fieldIdentities: identities });
      for (const f of fields) {
        const gridCode = getFieldError(f, values[f.key]).code;
        const formCode = getFirstViolation([f], values).code;
        const importCodes = imp.errors.filter((e) => e.target === f.key).map((e) => e.code);
        expect(formCode).toBe(gridCode);
        expect(importCodes).toContain(gridCode);
      }
    });
  }
  it('a 16-character Contacts phone fails with the same code in form, grid and import (declared maxLength 15)', () => {
    const phone = { key: 'etgoPhone', column: 'EM_Etgo_Phone', type: 'text', maxLength: 15, validation: { maxLength: 15 } };
    const value = '1234567890123456';
    const formCode = getFirstViolation([phone], { etgoPhone: value }).code;
    const gridCode = getFieldError(phone, value).code;
    const imp = validateRow({ etgoPhone: value }, { fieldConstraints: { etgoPhone: phone.validation } });
    expect([formCode, gridCode]).toEqual(['MAX_LENGTH', 'MAX_LENGTH']);
    expect(imp.errors.map((e) => e.code)).toContain('MAX_LENGTH');
  });
  it('a spaced 16-character phone is measured normalised in form, grid and import, and not truncated natively', () => {
    const phone = { key: 'etgoPhone', column: 'EM_Etgo_Phone', type: 'text', maxLength: 15, validation: { maxLength: 15 } };
    const value = '+34 910 56 54 00';
    expect(getFirstViolation([phone], { etgoPhone: value })).toBeNull();
    expect(getFieldError(phone, value)).toBeNull();
    expect(validateRow({ etgoPhone: value }, { phoneTargets: ['etgoPhone'] }).valid).toBe(true);
    expect(getNativeInputProps(phone)).not.toHaveProperty('maxLength');
    expect(getFieldError(phone, '1234 5678 9012 3456').code).toBe('MAX_LENGTH');
  });
  it('a changed phone is sent normalised: the checked value is the stored value (ETP-4557 r8)', () => {
    const phone = { key: 'etgoPhone', column: 'EM_Etgo_Phone', type: 'text', maxLength: 15, validation: { maxLength: 15 } };
    const other = { key: 'name', type: 'text' };
    expect(normalizeFieldValue(phone, '+34 910 56 54 00')).toBe('+34910565400');
    expect(normalizeFieldValue(other, 'a b')).toBe('a b');
    const body = { etgoPhone: '+34 910 56 54 00', name: 'a b' };
    expect(normalizePhonePayload(body, [phone, other], new Set(['etgoPhone', 'name']))).toEqual({ etgoPhone: '+34910565400', name: 'a b' });
    // an untouched legacy phone is not rewritten
    expect(normalizePhonePayload(body, [phone, other], new Set(['name'])).etgoPhone).toBe('+34 910 56 54 00');
    // create passes null: every phone present is normalised (defaults/callouts too)
    expect(normalizePhonePayload(body, [phone, other], null).etgoPhone).toBe('+34910565400');
  });
  it('valid values pass everywhere', () => {
    const ok = { website: 'https://acme.com', phone: '+34 910', etgoEmail: 'a@b.co' };
    expect(legacy.every((f) => getFieldError(f, ok[f.key]) === null)).toBe(true);
    expect(validateRow(ok, { fieldIdentities: identities }).valid).toBe(true);
  });
});

describe('coreValidation — error association and backend responses', () => {
  it('adds aria-invalid / aria-describedby only when an error is present', () => {
    expect(getNativeInputProps({ key: 'name', maxLength: 5 })).not.toHaveProperty('aria-invalid');
    expect(getNativeInputProps({ key: 'name', maxLength: 5 }, { key: 'x' }))
      .toMatchObject({ 'aria-invalid': true, 'aria-describedby': 'error-name-msg' });
  });
  it('structuredBackendError localizes a known code and hides SQL/stack text', async () => {
    const ui = (k, p) => `${k}:${JSON.stringify(p)}`;
    const known = new Response(JSON.stringify({ error: { fieldErrors: [{ field: 'name', code: 'MAX_LENGTH', max: 5 }] } }), { status: 400 });
    expect(await structuredBackendError(known, ui)).toEqual({ field: 'name', message: 'fieldMaxLengthError:{"maxLength":5}' });
    const leaky = new Response(JSON.stringify({ error: { message: 'ERROR: duplicate key org.hibernate.exception at Foo.java:12' } }), { status: 500 });
    expect(await structuredBackendError(leaky, ui)).toBeNull();
  });
  it('structuredBackendError points at the first field of a MISSING_REQUIRED_FIELDS refusal, without a message', async () => {
    const missing = new Response(JSON.stringify({ error: { code: 'MISSING_REQUIRED_FIELDS', message: 'Missing required fields', fields: ['tax', 'product'] } }), { status: 400 });
    expect(await structuredBackendError(missing, (k) => k)).toEqual({ field: 'tax' });
  });
});

describe('safeBackendMessage', () => {
  const ui = (k) => `[${k}]`;
  it('replaces SQL / stack / internal text with the localized generic message', () => {
    for (const leak of [
      'ERROR: duplicate key value violates unique constraint (SQLException)',
      'org.hibernate.exception.ConstraintViolationException: could not execute statement',
      'java.lang.NullPointerException at com.foo.Bar.run(Bar.java:42)',
      'INSERT INTO c_bpartner (a) VALUES (1) WHERE x',
    ]) expect(safeBackendMessage(leak, ui)).toBe('[backendGenericError]');
  });
  it('catches real PostgreSQL / Hibernate / stack payloads without help from keywords', () => {
    for (const leak of [
      'ERROR: duplicate key value violates unique constraint "c_bpartner_key"',
      'ERROR: null value in column "name" violates not-null constraint',
      'could not execute statement; SQL [n/a]; constraint [c_bpartner_key]',
      'ConstraintViolationException: could not execute statement',
      'Detail: Key (value)=(ACME) already exists.\nDETAIL: Key (value)=(ACME) already exists.',
      '\tat org.openbravo.dal.service.OBDal.save(OBDal.java:221)',
      'org.postgresql.util.PSQLException: ERROR: insert or update on table "c_order" violates foreign key constraint "c_order_bp"',
      'ORA-00001: unique constraint (SYS.C001) violated',
      'insert o update en la tabla «pedido_linea» viola la llave foránea «fk_producto» en la tabla «producto»',
    ]) expect(safeBackendMessage(leak, ui)).toBe('[backendGenericError]');
  });
  it('keeps business messages that merely contain SQL-like or diagnostic words', () => {
    for (const ok of [
      'Cannot delete a line from a processed order',
      'You cannot select a product from another organization',
      'Unable to update the order. Set a warehouse first',
      'Error: select a warehouse',
      'See the detail of the shipment before continuing',
      'Give a hint to the customer',
    ]) expect(safeBackendMessage(ok, ui)).toBe(ok);
  });
  it('keeps ordinary messages, including ones that contain the word "error"', () => {
    expect(safeBackendMessage('Network error, please retry', ui)).toBe('Network error, please retry');
    expect(safeBackendMessage('The tax ID check digit does not match. Review the number.', ui)).toContain('tax ID');
  });
  it('keeps an ordinary business message', () => {
    expect(safeBackendMessage('Country is required', ui)).toBe('Country is required');
  });
});

// ETP-4557 review r48: the regenerated contracts must not carry the AD column length on
// non-text fields, so a create with a 32-char FK id, a boolean and a date is not blocked.
describe('coreValidation — regenerated contract, non-text fields', () => {
  const sample = { foreignKey: 'A'.repeat(32), boolean: true, date: '2026-12-04', dateTime: '2026-12-04T10:30:00', amount: 123456789.12, integer: 1234567890 };
  // Legacy contract that is not regenerated: bp-location still declares maxLength 22 on country/region.
  it('bp-location: a 32-character region and country id is not blocked by a legacy foreignKey maxLength', () => {
    const contract = JSON.parse(readFileSync(resolve(process.cwd(), '../../artifacts/bp-location/contract.json'), 'utf8'));
    const fks = [];
    const walk = (o) => {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === 'object') {
        if (o.type === 'foreignKey' && o.validation?.maxLength != null) fks.push(o);
        Object.values(o).forEach(walk);
      }
    };
    walk(contract);
    expect(fks.length).toBeGreaterThan(0);
    for (const f of fks) {
      const field = { key: f.name || 'fk', type: f.type, validation: f.validation };
      expect(getFieldError(field, 'A'.repeat(32))).toBeNull();
      expect(getNativeInputProps(field).maxLength).toBeUndefined();
    }
  });
  for (const win of ['contacts', 'assets', 'purchase-order']) {
    it(`${win}: valid values on FK / boolean / date / numeric fields give no error and no native maxLength`, () => {
      const contract = JSON.parse(readFileSync(resolve(process.cwd(), `../../artifacts/${win}/contract.json`), 'utf8'));
      const fields = [];
      const walk = (o) => {
        if (Array.isArray(o)) o.forEach(walk);
        else if (o && typeof o === 'object') {
          if (typeof o.name === 'string' && o.type in sample && o.validation?.minimum == null && o.validation?.maximum == null) fields.push({ key: o.name, type: o.type, validation: o.validation });
          Object.values(o).forEach(walk);
        }
      };
      walk(contract);
      expect(new Set(fields.map((f) => f.type)).size).toBeGreaterThan(2);
      for (const f of fields) {
        expect(getFieldError(f, sample[f.type]), `${f.key} (${f.type})`).toBeNull();
        expect(getNativeInputProps(f).maxLength, `${f.key} (${f.type})`).toBeUndefined();
      }
    });
  }
});

describe('coreValidation — a typed phone is not a spreadsheet cell (ETP-4557)', () => {
  const phone = { key: 'etgoPhone', column: 'EM_Etgo_Phone', type: 'string', maxLength: 15 };

  it.each(['600.000', '653120012.0', '6.5e8', '0034.600'])('keeps every typed character of "%s"', (typed) => {
    expect(normalizeFieldValue(phone, typed)).toBe(typed);
    expect(normalizePhonePayload({ etgoPhone: typed }, [phone], null).etgoPhone).toBe(typed);
  });

  it('still drops the whitespace, including NBSP', () => {
    expect(normalizeFieldValue(phone, ' 600\u00a0000 1 ')).toBe('6000001');
  });

  it('checks the length of the value that will be sent', () => {
    expect(getFieldError(phone, '600.000000000000').code).toBe(ERROR_CODES.MAX_LENGTH);
  });

  it('leaves real spreadsheet numeric handling to the import normalizer', () => {
    expect(normalizeSpreadsheetPhone('653120012.0')).toBe('653120012');
    expect(normalizeSpreadsheetPhone(653120012)).toBe('653120012');
  });
});
