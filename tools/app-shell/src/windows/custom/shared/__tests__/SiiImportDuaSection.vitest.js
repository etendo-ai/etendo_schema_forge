// @covers tools/app-shell/src/windows/custom/shared/SiiImportDuaSection.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';

const flag = { enabled: true };
// The feature is the `siiImportDua` capability (backend flag sii-import-dua), read off the auth map.
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => ({ siiImportDua: flag.enabled }) }));

import { createElement as h } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  isDuaDateAfterAccountingDate, isLcNumberPrefixOff, lcHintKey, LC_PREFIXES,
} from '../SiiImportDuaSection.jsx';
import SiiImportDuaSection, {
  SiiLcPrefixHint, SiiMultiDuaCheckbox, DUA_DATE_REFERENCE, duaDateReference,
} from '../SiiImportDuaSection.jsx';

describe('isDuaDateAfterAccountingDate — DUA date vs accounting register date hint', () => {
  it('warns only when the DUA date is a later calendar day', () => {
    expect(isDuaDateAfterAccountingDate('2026-11-06', '2026-11-05')).toBe(true);
    expect(isDuaDateAfterAccountingDate('2026-11-05', '2026-11-05')).toBe(false);
    expect(isDuaDateAfterAccountingDate('2026-11-04', '2026-11-05')).toBe(false);
  });

  it('compares calendar days, ignoring a time part', () => {
    expect(isDuaDateAfterAccountingDate('2026-11-05T23:30:00Z', '2026-11-05')).toBe(false);
  });

  it('never warns when either date is empty', () => {
    expect(isDuaDateAfterAccountingDate('', '2026-11-05')).toBe(false);
    expect(isDuaDateAfterAccountingDate('2026-11-06', null)).toBe(false);
  });
});

describe('LC number prefix hint (Tipo factura LC)', () => {
  it('declares the accepted prefixes per tax type, frozen', () => {
    expect(LC_PREFIXES).toEqual({
      IVA: ['LC', 'A01', 'A02', 'QZC', 'QRC', 'QCL', 'Q7C'], IGIC: ['CLC', '599'],
    });
    expect(Object.isFrozen(LC_PREFIXES)).toBe(true);
  });

  it('IVA accepts LC/A01/A02 (case- and whitespace-insensitive) and flags the rest', () => {
    expect(isLcNumberPrefixOff(' lc123 ', 'IVA')).toBe(false);
    expect(isLcNumberPrefixOff('A02XYZ', 'IVA')).toBe(false);
    expect(isLcNumberPrefixOff('599123', 'IVA')).toBe(true);
    expect(isLcNumberPrefixOff('X123', 'IVA')).toBe(true);
  });

  it('IVA accepts the QZC/QRC/QCL/Q7C liquidation numbers the AEAT accepts (QA CP-30)', () => {
    expect(isLcNumberPrefixOff('QZC766148759194413', 'IVA')).toBe(false);
    for (const v of ['QRC123', 'qcl123', ' Q7C123 ']) expect(isLcNumberPrefixOff(v, 'IVA')).toBe(false);
    expect(isLcNumberPrefixOff('QZC1', null)).toBe(false);
    expect(isLcNumberPrefixOff('QZC1', 'IGIC')).toBe(true);
  });

  it('still warns on an invoice number entered as the LC number (QA CP-9)', () => {
    expect(isLcNumberPrefixOff('FC1000093', 'IVA')).toBe(true);
    expect(isLcNumberPrefixOff('Q123', 'IVA')).toBe(true);
  });

  it('IGIC accepts CLC/599 only', () => {
    expect(isLcNumberPrefixOff('CLC1', 'IGIC')).toBe(false);
    expect(isLcNumberPrefixOff('599', 'IGIC')).toBe(false);
    expect(isLcNumberPrefixOff('A01', 'IGIC')).toBe(true);
  });

  it('an unknown tax type accepts either set; an empty value never warns', () => {
    expect(isLcNumberPrefixOff('A01', null)).toBe(false);
    expect(isLcNumberPrefixOff('599', undefined)).toBe(false);
    expect(isLcNumberPrefixOff('ZZZ', null)).toBe(true);
    expect(isLcNumberPrefixOff('   ', 'IVA')).toBe(false);
    expect(isLcNumberPrefixOff(null, 'IGIC')).toBe(false);
  });

  it('lcHintKey names the hint for the tax type', () => {
    expect(lcHintKey('IVA')).toBe('sifDataTabs.dua.lcHintIva');
    expect(lcHintKey('IGIC')).toBe('sifDataTabs.dua.lcHintIgic');
    expect(lcHintKey(null)).toBe('sifDataTabs.dua.lcHintAny');
  });
});

describe('SiiImportDuaSection — rendering', () => {
  const ui = key => key;
  function renderCard({ values = {}, ...props } = {}) {
    const onChange = vi.fn();
    const getVal = key => values[key];
    const utils = render(h(SiiImportDuaSection, {
      ui, siiTypeKey: 'F5', getVal, getDateVal: getVal, onChange, readOnly: false, ...props,
    }));
    return { ...utils, onChange };
  }

  beforeEach(() => { flag.enabled = true; });

  it('renders nothing with the flag off; without an SII type it still renders (independent of SII)', () => {
    flag.enabled = false;
    expect(renderCard().container).toBeEmptyDOMElement();
    flag.enabled = true;
    renderCard({ siiTypeKey: null });
    expect(screen.getByTestId('SiiImportDuaSection__fields')).toBeInTheDocument();
  });

  it('F5: shows the DUA fields and the 18-char hint only for a wrong-length DUA', () => {
    const { unmount } = renderCard({ values: { aeatsiiDua: 'SHORT' } });
    expect(screen.getByTestId('SiiImportDuaSection__fields')).toBeInTheDocument();
    expect(screen.getByTestId('SiiImportDuaSection__duaCounter')).toHaveTextContent('5 / 18');
    expect(screen.getByTestId('SiiImportDuaSection__duaHint')).toBeInTheDocument();
    expect(screen.queryByTestId('SiiImportDuaSection__lcHint')).toBeNull();
    unmount();
    renderCard({ values: { aeatsiiDua: '26ES00281111111111' } });
    expect(screen.queryByTestId('SiiImportDuaSection__duaHint')).toBeNull();
  });

  it('with Múltiples DUA on, hides the header DUA fields (the checkbox lives in the container header)', () => {
    renderCard({ values: { aeatsiiMultiDua: 'Y' } });
    expect(screen.queryByTestId('SiiImportDuaSection__fields')).toBeNull();
    expect(screen.queryByTestId('Checkbox__siiMultiDua')).toBeNull();
  });

  it('labels the single-DUA field with sifDataTabs.field.dua (Número DUA) and keeps the Fecha DUA label', () => {
    renderCard();
    expect(screen.getByTestId('Label__siiDua_sif-dua')).toHaveTextContent('sifDataTabs.field.dua');
    expect(screen.getByTestId('Label__siiDua_sif-duaDate')).toHaveTextContent('sifDataTabs.field.duaDate');
  });

  it('LC: no counter and no prefix warning in the card (it lives in the SIF tab)', () => {
    renderCard({ siiTypeKey: 'LC', values: { aeatsiiDua: 'X123' } });
    expect(screen.queryByTestId('SiiImportDuaSection__duaCounter')).toBeNull();
    expect(screen.queryByTestId('SiiImportDuaSection__lcHint')).toBeNull();
  });

  it('shows the DUA-date banner only when the DUA date is after the accounting register date', () => {
    const { unmount } = renderCard({ values: { aeatsiiFechaDua: '2026-11-06', aeatsiiFechaRegCont: '2026-11-05' } });
    expect(screen.getByTestId('SiiImportDuaSection__dateHint')).toHaveTextContent('sifDataTabs.dua.dateAfterAccountingDate');
    unmount();
    renderCard({ values: { aeatsiiFechaDua: '2026-11-05', aeatsiiFechaRegCont: '2026-11-05' } });
    expect(screen.queryByTestId('SiiImportDuaSection__dateHint')).toBeNull();
  });
});

describe('SiiImportDuaSection — Fecha DUA names the date the user sees (QA obs a)', () => {
  const ui = key => key;
  const render2 = (values, props = {}) => {
    const getVal = key => values[key];
    return render(h(SiiImportDuaSection, {
      ui, siiTypeKey: 'F5', getVal, getDateVal: getVal, onChange: vi.fn(), readOnly: false, ...props,
    }));
  };

  beforeEach(() => { flag.enabled = true; });

  it('duaDateReference: SIF-tab Fecha registro contable in SII, header Fecha contable otherwise', () => {
    expect(duaDateReference(true)).toBe(DUA_DATE_REFERENCE.sii);
    expect(duaDateReference(false)).toBe(DUA_DATE_REFERENCE.accounting);
    expect(DUA_DATE_REFERENCE.sii.field).toBe('aeatsiiFechaRegCont');
    expect(DUA_DATE_REFERENCE.accounting.field).toBe('accountingDate');
  });

  it('outside SII: helper and warning name Fecha contable and compare against accountingDate', () => {
    const { unmount } = render2(
      { aeatsiiFechaDua: '2026-11-06', accountingDate: '2026-11-05', aeatsiiFechaRegCont: '2026-11-30' },
      { dateReference: DUA_DATE_REFERENCE.accounting },
    );
    expect(screen.getByTestId('DuaField__sif-duaDate_helper')).toHaveTextContent('sifDataTabs.dua.dateHelperAccountingDate');
    expect(screen.getByTestId('SiiImportDuaSection__dateHint')).toHaveTextContent('sifDataTabs.dua.dateAfterAccountingDateNoSii');
    expect(screen.queryByText('sifDataTabs.dua.dateHelper')).toBeNull();
    unmount();
    // The SIF-tab register date is ignored outside SII.
    render2(
      { aeatsiiFechaDua: '2026-11-06', accountingDate: '2026-11-30', aeatsiiFechaRegCont: '2026-11-01' },
      { dateReference: DUA_DATE_REFERENCE.accounting },
    );
    expect(screen.queryByTestId('SiiImportDuaSection__dateHint')).toBeNull();
  });
});

describe('SiiImportDuaSection — one block, DUA required only for SII', () => {
  const ui = key => key;
  const getVal = () => '';
  const base = { ui, siiTypeKey: 'F5', getVal, getDateVal: getVal, onChange: vi.fn(), readOnly: false };

  beforeEach(() => { flag.enabled = true; });

  it('renders the import tax lines in the same body, after the DUA fields, with no card or title', () => {
    render(h(SiiImportDuaSection, base, h('div', { 'data-testid': 'stub-import-taxes' })));
    const card = screen.getByTestId('SiiImportDuaSection__body');
    expect(screen.queryByTestId('SiiImportDuaSection__card')).toBeNull();
    expect(screen.queryByText('sifDataTabs.option.importDua')).toBeNull();
    const fields = screen.getByTestId('SiiImportDuaSection__fields');
    const taxes = screen.getByTestId('stub-import-taxes');
    expect(card).toContainElement(fields);
    expect(card).toContainElement(taxes);
    // eslint-disable-next-line no-bitwise
    expect(fields.compareDocumentPosition(taxes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('SiiImportDuaSection__card__step')).toBeNull();
  });

  it('shows no card subtitle, but keeps the Fecha DUA helper', () => {
    render(h(SiiImportDuaSection, base));
    expect(screen.queryByTestId('SiiImportDuaSection__card__subtitle')).toBeNull();
    expect(screen.queryByText('sifDataTabs.dua.subtitle')).toBeNull();
    expect(screen.getByTestId('DuaField__sif-duaDate_helper')).toHaveTextContent('sifDataTabs.dua.dateHelper');
  });

  it('marks DUA and Fecha DUA required (asterisk + outline) only when SII requires them', () => {
    const { unmount } = render(h(SiiImportDuaSection, { ...base, duaRequired: true }));
    expect(screen.getByTestId('RequiredMark__sif_sif-dua')).toBeInTheDocument();
    expect(screen.getByTestId('RequiredMark__sif_sif-duaDate')).toBeInTheDocument();
    expect(screen.getByTestId('Input__siiDua')).toHaveAttribute('aria-invalid', 'true');
    unmount();
    render(h(SiiImportDuaSection, { ...base, duaRequired: false }));
    expect(screen.queryByTestId('RequiredMark__sif_sif-dua')).toBeNull();
    expect(screen.queryByTestId('RequiredMark__sif_sif-duaDate')).toBeNull();
    expect(screen.getByTestId('Input__siiDua')).not.toHaveAttribute('aria-invalid');
  });

  it('defaults to optional, and Multiple DUA or read-only drop the requirement', () => {
    const { unmount } = render(h(SiiImportDuaSection, base));
    expect(screen.queryByTestId('RequiredMark__sif_sif-dua')).toBeNull();
    unmount();
    render(h(SiiImportDuaSection, { ...base, duaRequired: true, readOnly: true }));
    expect(screen.queryByTestId('RequiredMark__sif_sif-dua')).toBeNull();
  });
});

describe('SiiLcPrefixHint — the LC prefix warning of the SIF tab', () => {
  const ui = key => key;
  it('warns on LC with a wrong prefix, with the tax-type text', () => {
    render(h(SiiLcPrefixHint, { ui, siiTypeKey: 'LC', dua: 'X123', multiDua: false, siiTaxType: 'IVA' }));
    expect(screen.getByTestId('SiiImportDuaSection__lcHint')).toHaveTextContent('sifDataTabs.dua.lcHintIva');
  });

  it('stays silent on a right prefix, another type or Multiple DUA', () => {
    const { container: a } = render(h(SiiLcPrefixHint, { ui, siiTypeKey: 'LC', dua: 'LC123', siiTaxType: 'IVA' }));
    const { container: b } = render(h(SiiLcPrefixHint, { ui, siiTypeKey: 'F5', dua: 'X123' }));
    const { container: c } = render(h(SiiLcPrefixHint, { ui, siiTypeKey: 'LC', dua: 'X123', multiDua: true }));
    expect(a).toBeEmptyDOMElement();
    expect(b).toBeEmptyDOMElement();
    expect(c).toBeEmptyDOMElement();
  });
});

describe('SiiMultiDuaCheckbox — the Múltiples DUA control of the container header', () => {
  const ui = key => key;

  it('is a checkbox (id sif-multiDua) that writes aeatsiiMultiDua both ways', () => {
    const onChange = vi.fn();
    const { unmount } = render(h(SiiMultiDuaCheckbox, { ui, checked: false, onChange, readOnly: false }));
    const box = screen.getByTestId('Checkbox__siiMultiDua');
    expect(box).toHaveAttribute('id', 'sif-multiDua');
    expect(box).toHaveTextContent('sifDataTabs.field.multiDua');
    const input = box.querySelector('input[type="checkbox"]');
    expect(input).not.toBeChecked();
    fireEvent.click(input);
    expect(onChange).toHaveBeenCalledWith('aeatsiiMultiDua', true);
    unmount();
    const onChange2 = vi.fn();
    render(h(SiiMultiDuaCheckbox, { ui, checked: true, onChange: onChange2, readOnly: false }));
    fireEvent.click(screen.getByTestId('Checkbox__siiMultiDua').querySelector('input'));
    expect(onChange2).toHaveBeenCalledWith('aeatsiiMultiDua', false);
  });

  it('is disabled when read-only', () => {
    render(h(SiiMultiDuaCheckbox, { ui, checked: true, onChange: vi.fn(), readOnly: true }));
    expect(screen.getByTestId('Checkbox__siiMultiDua').querySelector('input')).toBeDisabled();
  });
});
