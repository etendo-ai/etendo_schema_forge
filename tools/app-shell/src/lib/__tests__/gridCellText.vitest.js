// @covers tools/app-shell/src/lib/gridCellText.js
import { describe, it, expect } from 'vitest';
import { createGridDateFormatter, gridCellText } from '../gridCellText.js';

const GENERIC = { statusOrderCreated: 'Cerrado - Factura creada', statusInvoiceCreated: 'Factura creada' };
const UI = { ...GENERIC, yes: 'Sí', no: 'No', postedStatus: 'Contabilizado', postedStatusError: 'Error' };
const CTX = {
  locale: 'es_ES',
  ui: (key) => UI[key] ?? key,
  tMenu: (key) => ({ accountLevelSubaccount: 'Subcuenta' }[key] ?? key),
  dictionary: { genericLabels: GENERIC, statuses: {} },
  dateFormatter: createGridDateFormatter('es_ES'),
  sessionCurrency: null,
};

describe('gridCellText', () => {
  it.each([
    ['a status reads the code, not the server identifier', { type: 'status' },
      { v: 'CA', v$_identifier: 'Closed - Invoice Created' }, 'Cerrado - Factura creada'],
    ['a status with a declared label', { type: 'status', enumLabels: { X: 'statusInvoiceCreated' } }, { v: 'X' }, 'Factura creada'],
    ['a code', { type: 'enum', enumLabels: { S: 'accountLevelSubaccount' } }, { v: 'S' }, 'Subcuenta'],
    ['a badge label of the language', { type: 'boolean', badge: true, badgeLabels: { false: { es_ES: 'Compra' } } }, { v: 'N' }, 'Compra'],
    ['a boolean without a badge', { type: 'boolean' }, { v: 'Y' }, 'Sí'],
    ...[[true, 'Sí'], ['true', 'Sí'], [false, 'No'], ['false', 'No']].map(([v, text]) => (
      [`a boolean sent as ${JSON.stringify(v)}`, { type: 'boolean' }, { v }, text])),
    ['an empty boolean', { type: 'boolean' }, {}, '—'],
    ['an empty switch', { type: 'boolean', toggle: true }, {}, 'No'],
    ['a posting code', { type: 'boolean', column: 'Posted', badge: true }, { v: 'E' }, 'Error'],
    ['a posted record', { type: 'boolean', column: 'Posted', badge: true }, { v: 'Y' }, 'Contabilizado'],
    ['a calendar date, without a UTC shift', { type: 'date' }, { v: '2026-03-12' }, '12/03/2026'],
    ['an empty date', { type: 'date' }, {}, '—'],
    ['an empty percentage', { type: 'percent' }, {}, '0%'],
    ['an empty amount', { type: 'amount' }, {}, '—'],
    ['a signed delta', { type: 'signedDelta' }, { v: 4 }, '+4'],
    ['a two-line cell', { type: 'multiField', title: 'v', subtitle: 'code' }, { v: 'Chair', code: 'CH-1' }, 'Chair · CH-1'],
    ['a selector identifier', { type: 'selector' }, { v: 'uuid', v$_identifier: 'Partner' }, 'Partner'],
    ['a custom cell that says its text', { type: 'custom', exportText: () => 'Cobrada' }, {}, 'Cobrada'],
  ])('%s', (_name, col, row, expected) => {
    expect(gridCellText(row, { key: 'v', ...col }, CTX)).toBe(expected);
  });
});
