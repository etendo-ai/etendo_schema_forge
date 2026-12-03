// @covers artifacts/remittance/custom/RemittanceDueDateInfo.jsx
// @covers tools/app-shell/src/components/contract-ui/EntityForm.jsx
//
// The info icon beside «Fecha esperada» on the remittance header form, rendered inside the real
// EntityForm with the REAL LocaleProvider and the sliced core dictionaries (`@/i18n` is not mocked,
// so a missing key would show up as the raw key).
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => vi.fn() }));

import { LocaleProvider } from '@/i18n';
import { EntityForm } from '@/components/contract-ui/EntityForm.jsx';
import RemittanceDueDateInfo from '@generated/remittance/custom/RemittanceDueDateInfo.jsx';

const __dirname = dirname(fileURLToPath(import.meta.url));
const generatedDir = join(__dirname, '..', '..', '..', '..', 'locales', 'generated');
const core = (locale) => JSON.parse(readFileSync(join(generatedDir, `core.${locale}.json`), 'utf8'));
const DICTIONARIES = { es_ES: core('es_ES'), es_AR: core('es_AR'), en_US: core('en_US') };

const TEXT = {
  es_ES: 'Se ofrecen las facturas que vencen hasta esta fecha. También es la fecha con la que se registra el movimiento en la cuenta al marcar la remesa como cobrada o pagada. En el fichero SEPA, cada recibo lleva normalmente la fecha de vencimiento de su factura.',
  en_US: "Invoices due up to this date are offered. It is also the date of the account transaction recorded when the remittance is marked as collected or paid. In the SEPA file, each receipt normally carries its invoice's due date.",
};
TEXT.es_AR = TEXT.es_ES;
const INFO_LABEL = {
  es_ES: 'Más información sobre la fecha esperada',
  es_AR: 'Más información sobre la fecha esperada',
  en_US: 'More information about the expected date',
};
const LABEL = { es_ES: 'Fecha esperada', es_AR: 'Fecha esperada', en_US: 'Expected date' };

const dueDate = { key: 'dueDate', column: 'Duedate', type: 'date', label: 'Expected Date', required: true, customRenderer: RemittanceDueDateInfo, minDate: 'today' };
const plainDate = { key: 'dueDate', column: 'Duedate', type: 'date', label: 'Expected Date', required: true };

function renderForm(locale, { field = dueDate, readOnly = false, onSubmit = vi.fn() } = {}) {
  const utils = render(
    <LocaleProvider locale={locale} dictionaries={DICTIONARIES}>
      <form onSubmit={onSubmit}>
        <EntityForm
          fields={[field]}
          data={{ dueDate: '2026-12-31' }}
          onChange={vi.fn()}
          labelOverrides={{ [locale]: { Duedate: LABEL[locale] } }}
          readOnly={readOnly}
          apiBaseUrl="/sws/neo/remittance" />
      </form>
    </LocaleProvider>,
  );
  return { ...utils, onSubmit };
}

describe.each(['es_ES', 'es_AR', 'en_US'])('RemittanceDueDateInfo in the header form (%s)', (locale) => {
  it('shows an info button beside the label, opens on keyboard focus with the full text, Escape closes it', async () => {
    renderForm(locale);
    const button = screen.getByTestId('field-label-adornment-dueDate');
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAccessibleName(INFO_LABEL[locale]);
    // tab order: the info button comes before the date input
    await userEvent.tab();
    expect(button).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(TEXT[locale]);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });

  it('opens on click / tap, and does not submit the form', async () => {
    const { onSubmit } = renderForm(locale);
    const button = screen.getByTestId('field-label-adornment-dueDate');
    await userEvent.click(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(TEXT[locale]);
    // a second tap keeps it open (Radix would close it on the click without preventDefault)
    await userEvent.click(button);
    expect(screen.getByRole('tooltip')).toHaveTextContent(TEXT[locale]);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the input named by the label alone (info button outside the <label>)', () => {
    renderForm(locale);
    const input = screen.getByTestId('field-dueDate');
    expect(screen.getByLabelText(new RegExp(LABEL[locale]))).toBe(input);
    expect(screen.getByTestId('field-label-adornment-dueDate').closest('label')).toBeNull();
    expect(document.querySelector('label').textContent).toContain(LABEL[locale]);
    expect(document.querySelector('label').textContent).not.toContain(TEXT[locale].slice(0, 20));
  });

  it('is still there on a read-only (confirmed) remittance', async () => {
    renderForm(locale, { readOnly: true });
    await userEvent.click(screen.getByTestId('field-label-adornment-dueDate'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(TEXT[locale]);
  });

  it('a date field without the opt-in has no info button', () => {
    renderForm(locale, { field: plainDate });
    expect(screen.queryByTestId('field-label-adornment-dueDate')).toBeNull();
  });
});
