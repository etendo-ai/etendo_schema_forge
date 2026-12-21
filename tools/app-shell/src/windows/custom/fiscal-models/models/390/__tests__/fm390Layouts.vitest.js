// @covers tools/app-shell/src/windows/custom/fiscal-models/models/390/fm390Layouts.js
// @covers tools/app-shell/src/windows/custom/fiscal-models/models/390/deadline390.js
// @covers tools/app-shell/src/windows/custom/fiscal-models/models/390/newDeclWarning390.js
//
// ETP-5716 — Modelo 390 "Casillas" layout: the 11 blocks, the box search, the client-side
// derivation of the input-dependent boxes (mirror of Fiscal390DerivedBoxes) and the manualData
// built by "Guardar" (inputs + classic substitute flags).
import { describe, it, expect } from 'vitest';
import {
  getLayout390, buildBoxIndex, findBox, deriveInputBoxes, annualResultOf, normalizeInputValue,
  parseAmount, isTerritoryMode, territoryPercentSum, inputOrigin, substitutiveFlags,
  buildManualData390, blockRows, cellBox, INPUT,
  resultKind390, sanitizeAeatInputs390, conflictingInput390, inputMessages390, isRectificationByQuotas,
  formatIaeEpigraph390,
} from '../fm390Layouts.js';
import { annualDeadline390 } from '../deadline390.js';
import { missing303Periods } from '../newDeclWarning390.js';

describe('getLayout390 — blocks', () => {
  it('has the 11 blocks of the AEAT form, in order', () => {
    expect(getLayout390(2025).map(b => b.id)).toEqual([
      'identificacion', 'devengo', 'datos_estadisticos', 'representante', 'iva_devengado',
      'iva_deducible', 'resultado_liquidacion', 'territorio', 'resultado_liquidaciones',
      'volumen_operaciones', 'operaciones_especificas',
    ]);
  });

  it('every box appears once in the whole layout', () => {
    const boxes = getLayout390().filter(b => b.kind === 'boxes')
      .flatMap(b => blockRows(b).flatMap(r => r.cells.map(cellBox))).filter(n => n != null);
    expect(new Set(boxes).size).toBe(boxes.length);
  });

  it('shows the KPI boxes [47], [64], [86] and the out-of-scope boxes are left out', () => {
    const index = buildBoxIndex();
    const shown = new Set(index.map(e => e.box));
    [47, 64, 65, 84, 85, 86, 92, 94, 95, 96, 108, 662].forEach(b => expect(shown.has(b), String(b)).toBe(true));
    // recargo de equivalencia, criterio de caja, REAGYP, bienes usados, agencias, prorrata
    [35, 36, 643, 653, 60, 61, 101, 227, 228, 7, 13, 522].forEach(b => expect(shown.has(b), String(b)).toBe(false));
  });
});

describe('findBox — "Buscar casilla"', () => {
  const index = buildBoxIndex();
  const t = (k) => ({ 'fm.m390.box.86': 'Resultado de la liquidación', 'fm.m390.box.659': 'IVA a la importación' }[k] ?? k);

  it('finds a box by number, with or without brackets / leading zeros', () => {
    expect(findBox('86', index).blockId).toBe('resultado_liquidacion');
    expect(findBox('[86]', index).box).toBe(86);
    expect(findBox('01', index)).toMatchObject({ box: 1, blockId: 'iva_devengado' });
    expect(findBox('49', index).blockId).toBe('iva_deducible');
  });

  it('finds a box by concept, accent- and case-insensitive', () => {
    expect(findBox('liquidacion', index, t).box).toBe(86);
    expect(findBox('IMPORTACIÓN', index, t).box).toBe(659);
  });

  it('returns null for an unknown box or an empty query', () => {
    expect(findBox('9999', index)).toBeNull();
    expect(findBox('  ', index)).toBeNull();
  });
});

describe('amount helpers', () => {
  it('parses dot or comma decimals; rejects text', () => {
    expect(parseAmount('1500.00')).toBe(1500);
    expect(parseAmount('40,5')).toBe(40.5);
    expect(parseAmount(-3)).toBe(-3);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });

  it('normalizes what the user typed to a 2-decimal string', () => {
    expect(normalizeInputValue('40,5')).toBe('40.50');
    expect(normalizeInputValue(' 7 ')).toBe('7.00');
    expect(normalizeInputValue('')).toBeNull();
    expect(normalizeInputValue('x')).toBeNull();
  });
});

describe('deriveInputBoxes — mirror of Fiscal390DerivedBoxes', () => {
  const computed = { 47: '500.00', 64: '200.00', 65: '300.00', 84: '300.00', 86: '300.00', 108: '1000.00' };

  it('liquidation: [64] += [661], [65] = [47] − [64], [84] = [65] + [658], [86] = [84] + [659] − [85]', () => {
    const { boxes, mode } = deriveInputBoxes(computed, {}, {
      [INPUT.REGULARIZATION]: '10.00', [INPUT.NO_CURRENT_TYPE_AMOUNT]: '5.00',
      [INPUT.VAT_IMPORT]: '20.00', [INPUT.COMPENSATION]: '15.00',
    });
    expect(mode).toBe('liquidation');
    expect(boxes[64]).toBe(205);
    expect(boxes[65]).toBe(295);
    expect(boxes[84]).toBe(305); // 295 + 10: [661] already in [65], not subtracted twice
    expect(boxes[85]).toBe(15);
    expect(boxes[86]).toBe(310);
    expect(boxes[658]).toBe(10);
    expect(boxes[92]).toBeUndefined();
  });

  it('territory (any of [87]-[91] > 0): [92] = round2([84] × [87] / 100), [94] = [92] + [659] − [93]', () => {
    const { boxes, mode } = deriveInputBoxes(computed, {}, {
      [INPUT.COMMON_TERRITORY]: '33.33', [INPUT.NAVARRA]: '66.67',
      [INPUT.REGULARIZATION]: '1.00', [INPUT.NO_CURRENT_TYPE_AMOUNT]: '100.00',
      [INPUT.VAT_IMPORT]: '2.00', [INPUT.COMMON_TERRITORY_COMPENSATION]: '3.00',
    });
    expect(mode).toBe('territory');
    expect(boxes[64]).toBe(300);
    expect(boxes[65]).toBe(200);
    expect(boxes[84]).toBe(301); // 200 + 100 + 1: the classic file does not take [661] off this slot
    expect(boxes[92]).toBe(100.32); // 301 × 33.33 % = 100.3233 → 100.32
    expect(boxes[94]).toBe(99.32);
    expect(boxes[87]).toBe(33.33);
    expect(boxes[85]).toBeUndefined();
    expect(boxes[86]).toBeUndefined();
    expect(annualResultOf(boxes, mode)).toBe(99.32);
  });

  it('[64] / [65] swap the [661] they were computed with for the one on screen', () => {
    const fromServer = { 47: '500.00', 64: '205.00', 65: '295.00', 84: '295.00', 86: '295.00' };
    const { boxes } = deriveInputBoxes(fromServer, { [INPUT.NO_CURRENT_TYPE_AMOUNT]: '5.00' }, {
      [INPUT.NO_CURRENT_TYPE_AMOUNT]: '8.00',
    });
    expect(boxes[64]).toBe(208);
    expect(boxes[65]).toBe(292);
    expect(boxes[84]).toBe(292);
    expect(boxes[86]).toBe(292);
    expect(boxes[661]).toBe(8);
    const cleared = deriveInputBoxes(fromServer, { [INPUT.NO_CURRENT_TYPE_AMOUNT]: '5.00' }, {}).boxes;
    expect(cleared[64]).toBe(200);
    expect(cleared[65]).toBe(300);
    expect(cleared[661]).toBeUndefined();
  });

  it('[63] is a deduction inside ResRegGeneral: it moves [64], [65] and the territory [84] too', () => {
    const fromServer = { 47: '500.00', 64: '210.00', 65: '290.00', 84: '290.00', 86: '290.00' };
    const liq = deriveInputBoxes(fromServer, { [INPUT.INVESTMENT_REGULARIZATION]: '10.00' }, {
      [INPUT.INVESTMENT_REGULARIZATION]: '-4.00',
    }).boxes;
    expect(liq[63]).toBe(-4);
    expect(liq[64]).toBe(196);
    expect(liq[65]).toBe(304);
    expect(liq[84]).toBe(304);
    expect(liq[86]).toBe(304);

    const terr = deriveInputBoxes(fromServer, { [INPUT.INVESTMENT_REGULARIZATION]: '10.00' }, {
      [INPUT.INVESTMENT_REGULARIZATION]: '12.00', [INPUT.COMMON_TERRITORY]: '99', [INPUT.NAVARRA]: '1',
    }).boxes;
    expect(terr[64]).toBe(212);
    expect(terr[84]).toBe(288); // unlike [661], [63] is taken off the territory [84]
  });

  it('[63] cleared or absent drops the [63] the boxes were computed with from [64], [65] and [84]', () => {
    const computedWith = { [INPUT.INVESTMENT_REGULARIZATION]: '10.00' };
    const fromServer = { 47: '500.00', 63: '10.00', 64: '210.00', 65: '290.00', 84: '290.00', 86: '290.00' };
    for (const current of [{}, { [INPUT.INVESTMENT_REGULARIZATION]: '' }]) {
      const liq = deriveInputBoxes(fromServer, computedWith, current).boxes;
      expect(liq[63]).toBeUndefined();
      expect(liq[64]).toBe(200);
      expect(liq[65]).toBe(300);
      expect(liq[84]).toBe(300);
      expect(liq[86]).toBe(300);
    }
    const terr = deriveInputBoxes(fromServer, computedWith, {
      [INPUT.COMMON_TERRITORY]: '99', [INPUT.NAVARRA]: '1',
    }).boxes;
    expect(terr[63]).toBeUndefined();
    expect(terr[64]).toBe(200);
    expect(terr[84]).toBe(300);
  });

  it('a negative computed [63] is backed out too when it is cleared', () => {
    const fromServer = { 47: '500.00', 63: '-4.00', 64: '196.00', 65: '304.00', 84: '304.00', 86: '304.00' };
    const { boxes } = deriveInputBoxes(fromServer, { [INPUT.INVESTMENT_REGULARIZATION]: '-4.00' }, {});
    expect(boxes[63]).toBeUndefined();
    expect(boxes[64]).toBe(200);
    expect(boxes[65]).toBe(300);
    expect(boxes[84]).toBe(300);
  });

  it('[63] is a manual input of the IVA deducible block', () => {
    const row = getLayout390(2026).find(b => b.id === 'iva_deducible').items.find(r => r.id === 'regul_inversion');
    expect(row.cells[1]).toMatchObject({ input: INPUT.INVESTMENT_REGULARIZATION, box: 63 });
    expect(row.cells[1].nonNegative).toBeUndefined();
  });

  it('[112] is gone: not in the 2025 model, never written by classic', () => {
    const rows = getLayout390(2025).find(b => b.id === 'volumen_operaciones').items.map(r => r.id);
    expect(rows).not.toContain('box112');
    expect(Object.values(INPUT)).not.toContain('390OTHER_UEMENBER');
    expect(deriveInputBoxes({}, {}, { '390OTHER_UEMENBER': '999' }).boxes[112]).toBeUndefined();
  });

  it('2026 design: [112] is an input of blocks 7 (before [86]) and 8 (before [94]), each in its mode', () => {
    const layout = getLayout390(2026);
    const liqRows = layout.find(b => b.id === 'resultado_liquidacion').items;
    const terrRows = layout.find(b => b.id === 'territorio').items;
    const liqIds = liqRows.map(r => r.id);
    const terrIds = terrRows.map(r => r.id);
    expect(liqIds.indexOf('box112')).toBe(liqIds.indexOf('box86') - 1);
    expect(terrIds.indexOf('box112_territory')).toBe(terrIds.indexOf('box94') - 1);
    expect(liqRows.find(r => r.id === 'box112').cells[0]).toMatchObject({
      input: INPUT.FUEL_ADVANCE_PAYMENT, box: 112, nonNegative: true, liquidationOnly: true,
    });
    expect(terrRows.find(r => r.id === 'box112_territory').cells[0]).toMatchObject({
      input: INPUT.FUEL_ADVANCE_PAYMENT, box: 112, nonNegative: true, territoryOnly: true, variant: 'territory',
    });
    expect(liqRows.find(r => r.id === 'box86').formula).toBe('(84 + 659 − 85 − 112)');
    expect(terrRows.find(r => r.id === 'box94').formula).toBe('(92 + 659 − 93 − 112)');
    // only [112] is shown twice; the search finds the first one
    const boxes = layout.filter(b => b.kind === 'boxes')
      .flatMap(b => blockRows(b).flatMap(r => r.cells.map(cellBox))).filter(n => n != null);
    expect(boxes.filter(n => n === 112)).toHaveLength(2);
    expect(new Set(boxes).size).toBe(boxes.length - 1);
    expect(findBox('112', buildBoxIndex(layout))).toMatchObject({ box: 112, blockId: 'resultado_liquidacion' });
  });

  it('before the 2026 design (and with no payload yet) there is no [112] row', () => {
    for (const year of [2025, undefined, null]) {
      const rows = getLayout390(year).filter(b => b.kind === 'boxes').flatMap(blockRows);
      expect(rows.some(r => r.cells.some(c => cellBox(c) === 112)), String(year)).toBe(false);
      expect(rows.find(r => r.id === 'box86').formula).toBe('(84 + 659 − 85)');
    }
  });

  it('[112] is echoed and taken off [86] in liquidation and off [94] in territory (2026 design)', () => {
    const fuel = { [INPUT.FUEL_ADVANCE_PAYMENT]: '123.45' };
    const liq = deriveInputBoxes(computed, {}, {
      ...fuel, [INPUT.VAT_IMPORT]: '20.00', [INPUT.COMPENSATION]: '15.00',
    }, { layoutYear: 2026 }).boxes;
    expect(liq[112]).toBe(123.45);
    expect(liq[84]).toBe(300);
    expect(liq[86]).toBe(181.55); // 300 + 20 − 15 − 123.45

    const terr = deriveInputBoxes(computed, {}, {
      ...fuel, [INPUT.COMMON_TERRITORY]: '99', [INPUT.NAVARRA]: '1',
      [INPUT.VAT_IMPORT]: '2.00', [INPUT.COMMON_TERRITORY_COMPENSATION]: '3.00',
    }, { layoutYear: 2026 });
    expect(terr.boxes[112]).toBe(123.45);
    expect(terr.boxes[92]).toBe(297);    // 300 × 99 %
    expect(terr.boxes[94]).toBe(172.55); // 297 + 2 − 3 − 123.45
    expect(annualResultOf(terr.boxes, terr.mode)).toBe(172.55);

    // the boxes the server computed already carry the [112] they were computed with: [86] is
    // rebuilt from [84], so clearing it gives the result back
    const cleared = deriveInputBoxes({ ...computed, 86: '176.55', 112: '123.45' }, fuel, {},
      { layoutYear: 2026 }).boxes;
    expect(cleared[112]).toBeUndefined();
    expect(cleared[86]).toBe(300);
  });

  it('[112] larger than the result gives a signed, unclamped negative [86] / [94] (2026 design)', () => {
    const fuel = { [INPUT.FUEL_ADVANCE_PAYMENT]: '1000.00' };
    const liq = deriveInputBoxes(computed, {}, fuel, { layoutYear: 2026 });
    expect(liq.boxes[112]).toBe(1000);
    expect(liq.boxes[86]).toBe(-700); // 300 + 0 − 0 − 1000
    expect(annualResultOf(liq.boxes, liq.mode)).toBe(-700);

    const terr = deriveInputBoxes(computed, {}, {
      ...fuel, [INPUT.COMMON_TERRITORY]: '99', [INPUT.NAVARRA]: '1',
    }, { layoutYear: 2026 });
    expect(terr.boxes[112]).toBe(1000);
    expect(terr.boxes[94]).toBe(-703); // 297 + 0 − 0 − 1000
    expect(annualResultOf(terr.boxes, terr.mode)).toBe(-703);
  });

  it('[112] blank or 0 leaves [86] / [94] unchanged and is not echoed (2026 design)', () => {
    for (const value of ['', '0', '0.00', undefined]) {
      const liq = deriveInputBoxes(computed, {}, { [INPUT.FUEL_ADVANCE_PAYMENT]: value },
        { layoutYear: 2026 }).boxes;
      expect(liq[112], String(value)).toBeUndefined();
      expect(liq[86], String(value)).toBe(300);

      const terr = deriveInputBoxes(computed, {}, {
        [INPUT.FUEL_ADVANCE_PAYMENT]: value, [INPUT.COMMON_TERRITORY]: '99', [INPUT.NAVARRA]: '1',
      }, { layoutYear: 2026 }).boxes;
      expect(terr[112], String(value)).toBeUndefined();
      expect(terr[94], String(value)).toBe(297);
    }
  });

  it('[112] is ignored before the 2026 design, as the backend and classic do', () => {
    for (const options of [{ layoutYear: 2025 }, undefined]) {
      const { boxes } = deriveInputBoxes(computed, {}, { [INPUT.FUEL_ADVANCE_PAYMENT]: '50.00' }, options);
      expect(boxes[112]).toBeUndefined();
      expect(boxes[86]).toBe(300);
    }
  });

  it('[95] / [96] sum the monthly INGRESAR / DEVOLVER inputs', () => {
    const { boxes } = deriveInputBoxes(computed, {}, { INGRESAR_03: '100.10', INGRESAR_06: '50.20', DEVOLVER_12: '7.00' });
    expect(boxes[95]).toBe(150.3);
    expect(boxes[96]).toBe(7);
  });

  it('[108] replaces the inputs it was computed with by the current ones', () => {
    const { boxes } = deriveInputBoxes({ ...computed, 108: '1050.00' }, { [INPUT.OPS_SUJETAS_OSS]: '50.00' }, {
      [INPUT.OPS_INTRAGRUPO]: '20.00',
    });
    expect(boxes[108]).toBe(1020);
    expect(boxes[127]).toBeUndefined();
    expect(boxes[128]).toBe(20);
  });

  it('isTerritoryMode / territoryPercentSum', () => {
    expect(isTerritoryMode({})).toBe(false);
    expect(isTerritoryMode({ [INPUT.ALAVA]: '0.00' })).toBe(false);
    expect(isTerritoryMode({ [INPUT.ALAVA]: '10' })).toBe(true);
    expect(territoryPercentSum({ [INPUT.COMMON_TERRITORY]: '33.33', [INPUT.NAVARRA]: '66.67' })).toBe(100);
  });
});

describe('inputOrigin — legend', () => {
  it('manual without a preload; preloaded while equal; modified once changed', () => {
    expect(inputOrigin('TOTAL_LASTPERIOD', { TOTAL_LASTPERIOD: '1' }, null)).toBe('manual');
    expect(inputOrigin('TOTAL_LASTPERIOD', { TOTAL_LASTPERIOD: '1.00' }, { TOTAL_LASTPERIOD: '1' })).toBe('preloaded');
    expect(inputOrigin('TOTAL_LASTPERIOD', { TOTAL_LASTPERIOD: '2' }, { TOTAL_LASTPERIOD: '1' })).toBe('modified');
  });
});

describe('substitute flags and the saved manualData', () => {
  it('ordinary → no substitute flags', () => {
    expect(substitutiveFlags({})).toEqual({ ISSUPPLEMENTARY: 'N', ISRECTIFICATION: 'N', SUPPLEMENTARYNO: null });
  });

  it('substitute → ISSUPPLEMENTARY; by quota rectification → ISRECTIFICATION (exclusive in classic)', () => {
    expect(substitutiveFlags({ sustitutiva: true, formerStatement: '3901234567890' }))
      .toEqual({ ISSUPPLEMENTARY: 'Y', ISRECTIFICATION: 'N', SUPPLEMENTARYNO: '3901234567890' });
    expect(substitutiveFlags({ sustitutiva: true, rectificacionCuotas: true, formerStatement: '3901234567890' }, { ConcursoAcr: 'Y' }))
      .toEqual({ ISSUPPLEMENTARY: 'N', ISRECTIFICATION: 'Y', SUPPLEMENTARYNO: '3901234567890' });
  });

  it('rectification by quotas needs concurso de acreedores (AEAT art. 80.Tres) — otherwise plain substitute', () => {
    const ident = { sustitutiva: true, rectificacionCuotas: true, formerStatement: '3901234567890' };
    expect(isRectificationByQuotas(ident, { ConcursoAcr: 'Y' })).toBe(true);
    expect(isRectificationByQuotas(ident, { ConcursoAcr: 'N' })).toBe(false);
    expect(substitutiveFlags(ident, {})).toMatchObject({ ISSUPPLEMENTARY: 'Y', ISRECTIFICATION: 'N' });
  });

  it('buildManualData390 keeps unknown keys, writes identification + inputs, drops blanks', () => {
    const md = buildManualData390(
      { aeatPreloaded: { TOTAL_LASTPERIOD: '1' }, aeatInputs: { OLD: '1' } },
      { sustitutiva: false },
      { LIQANUAL_VAT_IMPORT: '40.00', EMPTY: '' },
    );
    expect(md).toEqual({
      aeatPreloaded: { TOTAL_LASTPERIOD: '1' },
      identification: { sustitutiva: false },
      aeatInputs: { LIQANUAL_VAT_IMPORT: '40.00', ISSUPPLEMENTARY: 'N', ISRECTIFICATION: 'N' },
    });
  });
});

describe('deadline and missing 303s', () => {
  it('the 390 of year N is due on January 30 of N+1', () => {
    expect(annualDeadline390(2026)).toEqual(new Date(2027, 0, 30));
  });

  it('missing303Periods: quarterly by default, monthly once the year has a monthly 303', () => {
    expect(missing303Periods([{ model: '303', year: 2026, period: 'T2' }], 2026)).toEqual(['T1', 'T3', 'T4']);
    expect(missing303Periods([{ model: '303', year: '2026', period: '01' }], 2026)).toHaveLength(11);
    expect(missing303Periods(null, 2026)).toEqual(['T1', 'T2', 'T3', 'T4']);
  });
});

describe('classic consistency of the manual inputs', () => {
  it('resultKind390: only the sign, never "a ingresar" / "a devolver"', () => {
    expect(resultKind390(10)).toBe('positive');
    expect(resultKind390(-0.01)).toBe('negative');
    expect(resultKind390(0, { hasActivity: true })).toBe('zero');
    expect(resultKind390(0)).toBe('N');
    expect(resultKind390(null)).toBeNull();
    expect(resultKind390('abc')).toBeNull();
  });

  it('sanitizeAeatInputs390 drops [85] in territory mode, DEVOLVER without the monthly flag, and ConcursoUltPer without concurso', () => {
    expect(sanitizeAeatInputs390({ LIQANUAL_COMPENSATION: '5.00', COMMON_TERRITORY: '60.00' }))
      .toEqual({ COMMON_TERRITORY: '60.00' });
    expect(sanitizeAeatInputs390({ LIQANUAL_COMPENSATION: '5.00' })).toEqual({ LIQANUAL_COMPENSATION: '5.00' });
    expect(sanitizeAeatInputs390({ DEVOLVER_01: '1.00', INGRESAR_01: '2.00' })).toEqual({ INGRESAR_01: '2.00' });
    expect(sanitizeAeatInputs390({ DEVOLVER_01: '1.00', ISMONTHLYRETURN: 'Y' })).toEqual({ DEVOLVER_01: '1.00', ISMONTHLYRETURN: 'Y' });
    expect(sanitizeAeatInputs390({ ConcursoUltPer: 'Y' })).toEqual({ ConcursoUltPer: 'N' });
    expect(sanitizeAeatInputs390({ ConcursoUltPer: 'Y', ConcursoAcr: 'Y' })).toEqual({ ConcursoUltPer: 'Y', ConcursoAcr: 'Y' });
    expect(sanitizeAeatInputs390(undefined)).toEqual({});
    // An old draft's obsolete [112] input is dropped on save.
    expect(sanitizeAeatInputs390({ '390OTHER_UEMENBER': '9.00', TOTAL_LASTPERIOD: '1.00' }))
      .toEqual({ TOTAL_LASTPERIOD: '1.00' });
  });

  it('buildManualData390 stores the sanitized inputs', () => {
    const md = buildManualData390({}, {}, { LIQANUAL_COMPENSATION: '5.00', NAVARRA: '100.00', DEVOLVER_12: '3.00' });
    expect(md.aeatInputs).toEqual({ NAVARRA: '100.00', ISSUPPLEMENTARY: 'N', ISRECTIFICATION: 'N' });
  });

  it('conflictingInput390: [85] and [93] exclude each other', () => {
    expect(conflictingInput390('LIQANUAL_COMPENSATION', { COMMON_TERRITORY_COMPENSATION: '1.00' })).toBe('COMMON_TERRITORY_COMPENSATION');
    expect(conflictingInput390('COMMON_TERRITORY_COMPENSATION', { LIQANUAL_COMPENSATION: '1.00' })).toBe('LIQANUAL_COMPENSATION');
    expect(conflictingInput390('LIQANUAL_COMPENSATION', { COMMON_TERRITORY_COMPENSATION: '0.00' })).toBeNull();
    expect(conflictingInput390('LIQANUAL_VAT_IMPORT', { LIQANUAL_COMPENSATION: '1.00' })).toBeNull();
  });

  it('inputMessages390: DEVOLVER_12 + [97] error, [98] + [96]/[97] warning', () => {
    expect(inputMessages390({})).toEqual([]);
    expect(inputMessages390({ DEVOLVER_12: '1', TOTAL_LASTPERIOD: '2' }).map(m => [m.id, m.level]))
      .toEqual([['devolver12_with_97', 'error']]);
    expect(inputMessages390({ DEVOLVER_03: '1', TOTAL_LASTPERIOD_DEVOLVER: '2' }).map(m => [m.id, m.level]))
      .toEqual([['box98_with_96_97', 'warning']]);
    expect(inputMessages390({ TOTAL_LASTPERIOD: '1', TOTAL_LASTPERIOD_DEVOLVER: '2' }).map(m => m.id))
      .toEqual(['box98_with_96_97']);
    expect(inputMessages390({ TOTAL_LASTPERIOD_DEVOLVER: '2' })).toEqual([]);
  });

  it('the DEVOLVER cells are flagged monthlyReturnOnly in the layout', () => {
    const block = getLayout390().find(b => b.id === 'resultado_liquidaciones');
    const devolver = blockRows(block).flatMap(r => r.cells).filter(c => c?.input?.startsWith('DEVOLVER_'));
    expect(devolver).toHaveLength(12);
    expect(devolver.every(c => c.monthlyReturnOnly)).toBe(true);
  });
});

describe('formatIaeEpigraph390 — epigraph as the AEAT form shows it', () => {
  it('dots a 4-digit epigraph before its last digit and leaves the rest as they are', () => {
    expect(formatIaeEpigraph390('6732')).toBe('673.2');
    expect(formatIaeEpigraph390('012')).toBe('012');
    expect(formatIaeEpigraph390(' 99 ')).toBe('99');
    expect(formatIaeEpigraph390(null)).toBe('');
  });
});
