// @covers tools/app-shell/src/windows/custom/purchase-invoice/ImportDuaLinesSection.jsx
//
// The "Importación con DUA" switch must not be locked by the F5 the SIF tab set after the user
// checked it; only a legacy F5 / LC (stored check off) locks it. Unchecking writes the check off
// plus Tipo factura F1 in the same batch when the organization files SII. While checked, one block
// follows (the DUA section wrapping the import tax lines); DUA and Fecha DUA are required only when
// the organization files SII for the invoice (SII profile + accounting date on/after adoption).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fiscal = { profile: 'sii', earliestSiiCutoverDate: '2020-01-01' };
const caps = { importDua: true };
vi.mock('@/hooks/useCapabilitiesSafe.js', () => ({ useCapabilitiesSafe: () => ({ siiImportDua: true }) }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => ({ selectedOrg: { id: 'org-1' } }) }));
vi.mock('@/windows/custom/fiscal-config/useFiscalConfig.js', () => ({
  useFiscalConfig: () => ({
    profile: fiscal.profile, tbaiRecord: null, earliestSiiCutoverDate: fiscal.earliestSiiCutoverDate,
  }),
}));
// The two sections stubbed at their contract: the DUA section renders its children (one block).
vi.mock('@/windows/custom/shared/SiiImportDuaSection.jsx', async () => {
  const { createElement } = await import('react');
  return {
    default: ({ duaRequired, step, dateReference, readOnly, children }) => createElement('section', {
      'data-testid': 'stub-dua-block', 'data-required': String(duaRequired), 'data-step': String(step),
      'data-date-field': dateReference?.field, 'data-read-only': String(readOnly),
    }, children),
    // The real checkbox is covered in SiiImportDuaSection.vitest.js; here only its wiring.
    SiiMultiDuaCheckbox: ({ checked, onChange, readOnly }) => createElement('input', {
      type: 'checkbox', 'data-testid': 'Checkbox__siiMultiDua', checked, disabled: readOnly,
      onChange: e => onChange?.('aeatsiiMultiDua', e.target.checked),
    }),
    useSiiImportDuaEnabled: () => caps.importDua,
    duaDateReference: sii => (sii
      ? { field: 'aeatsiiFechaRegCont', hintKey: 'sifDataTabs.dua.dateAfterAccountingDate' }
      : { field: 'accountingDate', hintKey: 'sifDataTabs.dua.dateAfterAccountingDateNoSii' }),
  };
});
const importTaxesProps = { last: null };
vi.mock('@/windows/custom/shared/SiiImportTaxesSection.jsx', async () => {
  const { createElement } = await import('react');
  return {
    default: (props) => {
      importTaxesProps.last = props;
      const { duaRequired, step, accountingRegisterDate, dateHintKey, saveHeaderFirst, readOnly } = props;
      return createElement('div', {
      'data-testid': 'stub-import-taxes', 'data-required': String(duaRequired), 'data-step': String(step),
      'data-reference-date': accountingRegisterDate, 'data-hint-key': dateHintKey,
      'data-save-header-first': String(saveHeaderFirst), 'data-read-only': String(readOnly),
      });
    },
    useSiiDeferredVat: () => false,
  };
});

import { createElement as h } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ImportDuaLinesSection from '../ImportDuaLinesSection.jsx';

const draft = { id: 'inv-1', adOrgId: 'org-1', documentStatus: 'DR', processed: false };

function renderSection(data, onFieldChange = vi.fn(), extraProps = {}) {
  render(h(ImportDuaLinesSection, {
    data, recordId: 'inv-1', apiBaseUrl: '/api/purchase-invoice', onFieldChange, ...extraProps,
  }));
  return { onFieldChange, switchEl: screen.getByTestId('Switch__importDua') };
}

describe('ImportDuaLinesSection — lock and uncheck', () => {
  beforeEach(() => { fiscal.profile = 'sii'; });

  it('keeps the switch toggleable when the user checked it and the SIF tab set F5', () => {
    const { switchEl } = renderSection({ ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F5' });
    expect(switchEl).not.toBeDisabled();
  });

  it('labels the switch with no help text under it', () => {
    renderSection({ ...draft, etgoImportDua: false });
    expect(screen.getByTestId('Label__importDua')).toBeInTheDocument();
    expect(screen.queryByTestId('ImportDuaLinesSection__help')).not.toBeInTheDocument();
  });

  it('locks it on a legacy F5 / LC with the stored check off', () => {
    const { switchEl } = renderSection({ ...draft, etgoImportDua: false, aeatsiiClaveTipoFc: 'LC' });
    expect(switchEl).toBeDisabled();
  });

  it('unchecking writes the check off, then Tipo factura F1, in one batch', () => {
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: 'Y', aeatsiiClaveTipoFc: 'F5' });
    fireEvent.click(switchEl);
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', false], ['aeatsiiClaveTipoFc', 'F1']]);
  });

  it('writes only the check when the organization does not file SII', () => {
    fiscal.profile = 'unconfigured';
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F5' });
    fireEvent.click(switchEl);
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', false]]);
  });

  it('with manual tax lines, asks first and applies the same combined write on confirm', () => {
    const { switchEl, onFieldChange } = renderSection({
      ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F5', hasManualTaxLines: true,
    });
    fireEvent.click(switchEl);
    expect(onFieldChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('Button__importDuaUncheck-confirm'));
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', false], ['aeatsiiClaveTipoFc', 'F1']]);
  });
});

describe('ImportDuaLinesSection — one block, DUA required only for SII', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; });

  const checked = { ...draft, etgoImportDua: true, accountingDate: '2026-11-01' };

  // QA CP-40: the rows the import tax block re-reads reach the totals panel through this prop.
  it('passes onTaxRowsLoaded through to the import tax lines', () => {
    const onTaxRowsLoaded = vi.fn();
    renderSection(checked, vi.fn(), { onTaxRowsLoaded });
    expect(importTaxesProps.last.onTaxRowsLoaded).toBe(onTaxRowsLoaded);
  });

  it('renders the import tax lines inside the DUA block, with no step numbers', () => {
    renderSection(checked);
    const block = screen.getByTestId('stub-dua-block');
    expect(block).toContainElement(screen.getByTestId('stub-import-taxes'));
    expect(block).toHaveAttribute('data-step', 'undefined');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-step', 'undefined');
  });

  it('requires the DUA for an organization in SII adopted on or before the accounting date', () => {
    renderSection(checked);
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'true');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-required', 'true');
  });

  it('keeps the DUA optional for an organization not in SII', () => {
    fiscal.profile = 'verifactu';
    renderSection(checked);
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'false');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-required', 'false');
  });

  it('keeps it optional for an invoice dated before the SII adoption', () => {
    fiscal.earliestSiiCutoverDate = '2027-01-01';
    renderSection(checked);
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'false');
  });

  it('shows no block while unchecked', () => {
    renderSection({ ...draft, etgoImportDua: false });
    expect(screen.queryByTestId('stub-dua-block')).toBeNull();
  });
});

describe('ImportDuaLinesSection — check on, availability and read-only', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; caps.importDua = true; });

  it('turning the switch on writes only etgoImportDua=true', () => {
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: false, aeatsiiClaveTipoFc: 'F1' });
    expect(switchEl).not.toBeDisabled();
    fireEvent.click(switchEl);
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', true]]);
  });

  it('renders nothing when the siiImportDua capability is off', () => {
    caps.importDua = false;
    const { container } = render(h(ImportDuaLinesSection, {
      data: { ...draft, etgoImportDua: true }, recordId: 'inv-1', apiBaseUrl: '/api/purchase-invoice', onFieldChange: vi.fn(),
    }));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('Switch__importDua')).toBeNull();
  });

  it.each([
    ['sent to SII', { aeatsiiIssent: 'Y' }, {}],
    ['sent to SII (boolean)', { aeatsiiIssent: true }, {}],
    ['processed', { processed: true }, {}],
    ['completed (document read-only)', { documentStatus: 'CO' }, { isDocumentReadOnly: true }],
    ['opened by a read-only role', {}, { windowReadOnly: true }],
  ])('disables the switch on an invoice %s', (_label, patch, extraProps) => {
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: true, ...patch }, vi.fn(), extraProps);
    expect(switchEl).toBeDisabled();
    fireEvent.click(switchEl);
    expect(onFieldChange).not.toHaveBeenCalled();
  });
});

describe('ImportDuaLinesSection — registral-error correction (QA CP-27)', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; caps.importDua = true; });

  it('lets a reactivated draft flagged with registral error edit its tax rows, header DUA stays locked', () => {
    const { switchEl } = renderSection({
      ...draft, etgoImportDua: true, aeatsiiIssent: 'Y', aeatsiiErrorRegistral: true,
    });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-read-only', 'false');
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-read-only', 'true');
    expect(switchEl).toBeDisabled();
  });

  it('keeps the tax rows locked on a sent draft without the registral-error flag', () => {
    renderSection({ ...draft, etgoImportDua: true, aeatsiiIssent: 'Y', aeatsiiErrorRegistral: false });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-read-only', 'true');
  });

  it('keeps the tax rows locked on a completed invoice flagged with registral error', () => {
    renderSection({
      ...draft, etgoImportDua: true, documentStatus: 'CO', processed: true, aeatsiiIssent: 'Y',
      aeatsiiErrorRegistral: 'Y',
    }, vi.fn(), { isDocumentReadOnly: true });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-read-only', 'true');
  });
});

describe('ImportDuaLinesSection — uncheck edge cases', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; caps.importDua = true; });

  it('writes only etgoImportDua=false while the fiscal config is still loading (no F1)', () => {
    fiscal.profile = undefined;
    fiscal.earliestSiiCutoverDate = undefined;
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F5' });
    fireEvent.click(switchEl);
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', false]]);
  });

  it('unchecking an LC the user had checked (stored Y) writes the check off plus F1', () => {
    const { switchEl, onFieldChange } = renderSection({ ...draft, etgoImportDua: 'Y', aeatsiiClaveTipoFc: 'LC' });
    expect(switchEl).not.toBeDisabled();
    fireEvent.click(switchEl);
    expect(onFieldChange.mock.calls).toEqual([['etgoImportDua', false], ['aeatsiiClaveTipoFc', 'F1']]);
  });
});

describe('ImportDuaLinesSection — DUA required boundaries', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; caps.importDua = true; });

  it('requires the DUA when the accounting date is exactly the SII adoption date', () => {
    fiscal.earliestSiiCutoverDate = '2026-11-01';
    renderSection({ ...draft, etgoImportDua: true, accountingDate: '2026-11-01' });
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'true');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-required', 'true');
  });

  it('without an accounting date, judges by the invoice date (required on or after adoption)', () => {
    fiscal.earliestSiiCutoverDate = '2026-11-01';
    renderSection({ ...draft, etgoImportDua: true, accountingDate: null, invoiceDate: '2026-11-01' });
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'true');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-required', 'true');
  });

  it('keeps the DUA optional while the fiscal config is still loading', () => {
    fiscal.profile = undefined;
    fiscal.earliestSiiCutoverDate = undefined;
    renderSection({ ...draft, etgoImportDua: true, accountingDate: '2026-11-01' });
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-required', 'false');
  });
});

describe('ImportDuaLinesSection — Fecha DUA reference date (QA obs a)', () => {
  beforeEach(() => { fiscal.profile = 'sii'; });

  const dated = { ...draft, etgoImportDua: true, accountingDate: '2026-11-10', aeatsiiFechaRegCont: '2026-11-20' };

  it('an organization in SII checks the DUA date against Fecha registro contable', () => {
    renderSection(dated);
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-date-field', 'aeatsiiFechaRegCont');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-reference-date', '2026-11-20');
    expect(screen.getByTestId('stub-import-taxes'))
      .toHaveAttribute('data-hint-key', 'sifDataTabs.dua.dateAfterAccountingDate');
  });

  it('an organization not in SII checks it against the header Fecha contable', () => {
    fiscal.profile = 'unconfigured';
    renderSection(dated);
    expect(screen.getByTestId('stub-dua-block')).toHaveAttribute('data-date-field', 'accountingDate');
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-reference-date', '2026-11-10');
    expect(screen.getByTestId('stub-import-taxes'))
      .toHaveAttribute('data-hint-key', 'sifDataTabs.dua.dateAfterAccountingDateNoSii');
  });
});

// FC1000070: the import tax rows save on their own, so they must wait for the check to be saved.
describe('ImportDuaLinesSection — import taxes wait for the saved check', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; });

  const edited = { ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F1' };

  it('keeps the tax block waiting while the check is on only in the unsaved form', () => {
    renderSection(edited, vi.fn(), { savedData: { ...draft, etgoImportDua: false, aeatsiiClaveTipoFc: 'F1' } });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-save-header-first', 'true');
  });

  it('lets the tax block edit once the saved record has the check on', () => {
    renderSection(edited, vi.fn(), { savedData: { ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F1' } });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-save-header-first', 'false');
  });

  it('a saved legacy F5 counts as saved import', () => {
    renderSection({ ...draft, etgoImportDua: true, aeatsiiClaveTipoFc: 'F5' }, vi.fn(),
      { savedData: { ...draft, etgoImportDua: false, aeatsiiClaveTipoFc: 'F5' } });
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-save-header-first', 'false');
  });

  it('does not wait when the caller does not pass the saved record', () => {
    renderSection(edited);
    expect(screen.getByTestId('stub-import-taxes')).toHaveAttribute('data-save-header-first', 'false');
  });
});

describe('ImportDuaLinesSection — grey container header: Múltiples DUA checkbox and collapse chevron', () => {
  beforeEach(() => { fiscal.profile = 'sii'; fiscal.earliestSiiCutoverDate = '2020-01-01'; });

  const checked = { ...draft, etgoImportDua: true, accountingDate: '2026-11-01' };

  it('switch off: the grey bar shows the switch and an inert chevron, no checkbox, no body', () => {
    renderSection({ ...draft, etgoImportDua: false });
    const container = screen.getByTestId('ImportDuaLinesSection__container');
    expect(container).toContainElement(screen.getByTestId('Switch__importDua'));
    const chevron = screen.getByTestId('Button__importDuaCollapse');
    expect(container).toContainElement(chevron);
    expect(chevron).toBeDisabled();
    expect(chevron).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('Checkbox__siiMultiDua')).toBeNull();
    expect(screen.queryByTestId('ImportDuaLinesSection__body')).toBeNull();
  });

  it('switch on: header carries the Múltiples DUA checkbox bound to aeatsiiMultiDua', () => {
    const { onFieldChange } = renderSection({ ...checked, aeatsiiMultiDua: 'N' });
    const header = screen.getByTestId('ImportDuaLinesSection__header');
    const box = screen.getByTestId('Checkbox__siiMultiDua');
    expect(header).toContainElement(box);
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(onFieldChange).toHaveBeenCalledWith('aeatsiiMultiDua', true);
  });

  it('shows the checkbox checked for a stored Y and read-only on a sent invoice', () => {
    renderSection({ ...checked, aeatsiiMultiDua: 'Y', aeatsiiIssent: 'Y' });
    const box = screen.getByTestId('Checkbox__siiMultiDua');
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
  });

  it('the chevron folds and unfolds the body without writing, and keeps it mounted', () => {
    const { onFieldChange } = renderSection(checked);
    const chevron = screen.getByTestId('Button__importDuaCollapse');
    const body = screen.getByTestId('ImportDuaLinesSection__body');
    expect(chevron).not.toBeDisabled();
    expect(chevron).toHaveAttribute('aria-expanded', 'true');
    expect(chevron).toHaveAttribute('aria-controls', body.id);
    expect(body).not.toHaveAttribute('hidden');
    const collapseLabel = chevron.getAttribute('aria-label');
    expect(collapseLabel).toBeTruthy();

    fireEvent.click(chevron);
    expect(chevron).toHaveAttribute('aria-expanded', 'false');
    expect(chevron.getAttribute('aria-label')).toBeTruthy();
    expect(chevron.getAttribute('aria-label')).not.toBe(collapseLabel);
    expect(body).toHaveAttribute('hidden');
    // Folded, not unmounted: unsaved import tax rows survive; the switch stays on.
    expect(screen.getByTestId('stub-import-taxes')).toBeInTheDocument();
    expect(screen.getByTestId('Switch__importDua')).toBeChecked();
    expect(screen.getByTestId('Checkbox__siiMultiDua')).toBeInTheDocument();

    fireEvent.click(chevron);
    expect(chevron).toHaveAttribute('aria-expanded', 'true');
    expect(body).not.toHaveAttribute('hidden');
    expect(onFieldChange).not.toHaveBeenCalled();
  });
});
