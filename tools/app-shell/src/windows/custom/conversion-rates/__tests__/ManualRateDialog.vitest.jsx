// @covers tools/app-shell/src/windows/custom/conversion-rates/ManualRateDialog.jsx

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
}));

// The date-time field has its own suite; here it is a plain input bound to the same props.
vi.mock('@/components/ui/date-time-field', () => ({
  DateTimeField: ({ value, onChange, onBlur, readOnly, suffix, 'data-testid': testId }) => (
    <>
      <input
        data-testid={testId}
        value={value ?? ''}
        readOnly={readOnly}
        onChange={(e) => onChange?.(e.target.value)}
        onBlur={onBlur} />
      {suffix ? <span data-testid={`${testId}-suffix`}>{suffix}</span> : null}
    </>
  ),
}));

vi.mock('@/components/contract-ui/CreatableSearchSelect.jsx', () => ({
  CreatableSearchSelect: ({ staticOptions, onChange, optionLeading }) => (
    <div>
      {staticOptions.map((o) => (
        <button key={o.id} type="button" data-testid={`stub-dest-${o.id}`} onClick={() => onChange(o.id)}>
          {optionLeading?.(o)}
          {o.name}
        </button>
      ))}
    </div>
  ),
}));

const api = vi.hoisted(() => ({
  fetchServerClock: vi.fn(),
  fetchManualCurrencyOptions: vi.fn(),
  previewManualRate: vi.fn(),
  createManualCurrency: vi.fn(),
  createManualRate: vi.fn(),
  updateManualRate: vi.fn(),
}));
vi.mock('../conversionRatesApi.js', () => api);

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ManualRateDialog, DIALOG_MODES, isEnterSubmitKey } from '../ManualRateDialog.jsx';
import { createZoneView } from '../conversionRatesModel.js';

const SERVER_NOW = '2026-11-20T10:00:00';
const USD = { currencyId: 'usd-id', isoCode: 'USD', name: 'US Dollar', rate: 1.1, validFrom: '2026-11-01T00:00:00' };
const ROW = {
  id: 'rate-1',
  multipleRateBy: 1.1,
  divideRateBy: 0.909091,
  validFromDate: '2026-11-01T00:00:00',
  validToDate: '9999-12-31T00:00:00',
  sMFCRSynced: false,
};
const OK = { res: { ok: true, status: 200 }, data: {} };
const PROPOSAL = {
  res: { ok: true, status: 200 },
  data: { proposal: { forward: { old: 1.1, new: 1.3 }, inverse: { old: 0.909091, new: 0.769231 } } },
};

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** Calls made by a user action; the debounced live proposal passes an AbortSignal as 3rd argument. */
function submitCalls(mock) {
  return mock.mock.calls.filter((call) => call[2] === undefined);
}

function renderDialog(mode, extra = {}) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const apiFetch = vi.fn();
  const { unmount } = render(
    <ManualRateDialog
      open
      mode={mode}
      orgIso="EUR"
      orgName="Euro"
      currency={mode === DIALOG_MODES.NEW_CURRENCY ? undefined : USD}
      row={mode === DIALOG_MODES.EDIT ? ROW : undefined}
      apiFetch={apiFetch}
      onClose={onClose}
      onSaved={onSaved}
      ui={(key) => key}
      {...extra} />,
  );
  return { onSaved, onClose, unmount };
}

async function typeRate(user, text) {
  const input = screen.getByTestId('convrate-dialog-rate');
  await user.clear(input);
  await user.type(input, text);
  return input;
}

/** Fills the dialog so it can be submitted (the edit mode changes the rate 1,1 → 1,3). */
async function fillValid(user, mode) {
  if (mode === DIALOG_MODES.NEW_CURRENCY) {
    await user.click(await screen.findByTestId('stub-dest-gbp-id'));
  }
  // The server clock answer replaces "Válido desde"; wait for it so it cannot land mid-test.
  if (mode !== DIALOG_MODES.EDIT) {
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-valid-from-input')).toHaveValue(SERVER_NOW));
  }
  await typeRate(user, '1,3');
  await waitFor(() => expect(screen.getByTestId('convrate-dialog-submit')).toBeEnabled());
}

/** Two clicks inside one act: the second lands before React re-renders the disabled button. */
function fastDoubleClick(element) {
  act(() => {
    element.click();
    element.click();
  });
}

const WRITE_BY_MODE = {
  [DIALOG_MODES.NEW_CURRENCY]: () => api.createManualCurrency,
  [DIALOG_MODES.NEW_RATE]: () => api.createManualRate,
  [DIALOG_MODES.EDIT]: () => api.updateManualRate,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchServerClock.mockResolvedValue({ now: SERVER_NOW, timeZone: null });
  api.fetchManualCurrencyOptions.mockResolvedValue([{ id: 'gbp-id', isoCode: 'GBP', name: 'Pound' }]);
  api.previewManualRate.mockResolvedValue({ creates: [] });
  api.createManualCurrency.mockResolvedValue(OK);
  api.createManualRate.mockResolvedValue(OK);
  api.updateManualRate.mockResolvedValue(PROPOSAL);
});

describe('isEnterSubmitKey', () => {
  function setup() {
    const form = document.createElement('form');
    const input = document.createElement('input');
    const button = document.createElement('button');
    form.append(input, button);
    const outside = document.createElement('input');
    return { form, input, button, outside };
  }

  it.each([
    ['plain Enter on an input of the form', {}, 'input', true],
    ['a key other than Enter', { key: 'a' }, 'input', false],
    ['Shift+Enter', { shiftKey: true }, 'input', false],
    ['Alt+Enter', { altKey: true }, 'input', false],
    ['Ctrl+Enter', { ctrlKey: true }, 'input', false],
    ['Meta+Enter', { metaKey: true }, 'input', false],
    ['Enter while an IME composition is open', { nativeEvent: { isComposing: true } }, 'input', false],
    ['Enter on a button', {}, 'button', false],
    ['Enter on an input outside the form', {}, 'outside', false],
  ])('%s → %s', (_label, overrides, targetName, expected) => {
    const nodes = setup();
    const event = { key: 'Enter', target: nodes[targetName], nativeEvent: {}, ...overrides };
    expect(isEnterSubmitKey(event, nodes.form)).toBe(expected);
  });

  it('does not submit while the input has its option list open', () => {
    const { form, input } = setup();
    input.setAttribute('aria-expanded', 'true');
    expect(isEnterSubmitKey({ key: 'Enter', target: input, nativeEvent: {} }, form)).toBe(false);
    input.setAttribute('aria-expanded', 'false');
    expect(isEnterSubmitKey({ key: 'Enter', target: input, nativeEvent: {} }, form)).toBe(true);
  });

  it('is false without a form', () => {
    const { input } = setup();
    expect(isEnterSubmitKey({ key: 'Enter', target: input, nativeEvent: {} }, null)).toBe(false);
  });
});

describe.each([
  ['Nueva divisa', DIALOG_MODES.NEW_CURRENCY, 'convRateCreateCurrency'],
  ['Nueva tasa', DIALOG_MODES.NEW_RATE, 'convRateCreateRate'],
  ['Modificar tasa', DIALOG_MODES.EDIT, 'convRateSaveChanges'],
])('ManualRateDialog — %s', (_name, mode, submitLabel) => {
  it('Enter in the rate field submits once when the form is valid', async () => {
    const user = userEvent.setup();
    renderDialog(mode);
    await fillValid(user, mode);

    fireEvent.keyDown(screen.getByTestId('convrate-dialog-rate'), { key: 'Enter' });

    const write = WRITE_BY_MODE[mode]();
    await waitFor(() => expect(submitCalls(write)).toHaveLength(1));
    expect(submitCalls(write)[0][1]).toMatchObject({ multipleRateBy: 1.3 });
  });

  it('Enter with an empty rate only marks the rate as touched', async () => {
    const user = userEvent.setup();
    renderDialog(mode);
    if (mode === DIALOG_MODES.NEW_CURRENCY) await user.click(await screen.findByTestId('stub-dest-gbp-id'));
    const input = await typeRate(user, '1');
    await user.clear(input);
    expect(screen.queryByTestId('convrate-dialog-rate-error')).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByTestId('convrate-dialog-rate-error')).toHaveTextContent('convRateRateRequired');
    expect(submitCalls(WRITE_BY_MODE[mode]())).toHaveLength(0);
  });

  it(`a fast double click on ${submitLabel} sends one request`, async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const write = WRITE_BY_MODE[mode]();
    write.mockImplementation((_fetch, _body, signal) => (signal ? Promise.resolve(PROPOSAL) : pending.promise));
    renderDialog(mode);
    await fillValid(user, mode);

    fastDoubleClick(screen.getByTestId('convrate-dialog-submit'));

    await waitFor(() => expect(submitCalls(write)).toHaveLength(1));
    expect(screen.getByTestId('convrate-dialog-submit')).toBeDisabled();
    await act(async () => { pending.resolve(mode === DIALOG_MODES.EDIT ? PROPOSAL : OK); });
    expect(submitCalls(write)).toHaveLength(1);
  });
});

describe('ManualRateDialog — "Monedas" avatars', () => {
  it('Nueva tasa: the EUR origin shows the EU flag and the USD destination the US one', async () => {
    renderDialog(DIALOG_MODES.NEW_RATE);
    expect(await screen.findByTestId('convrate-flag-EUR')).toHaveAttribute('alt', '');
    expect(screen.getByTestId('convrate-dialog-origin-avatar')).toHaveAttribute('data-flag', 'eu');
    expect(await screen.findByTestId('convrate-flag-USD')).toHaveAttribute('src');
    expect(screen.getByTestId('convrate-dialog-destination-avatar')).toHaveAttribute('data-flag', 'us');
  });

  it('Nueva divisa: each destination option leads with its currency avatar (flag)', async () => {
    renderDialog(DIALOG_MODES.NEW_CURRENCY);
    const option = await screen.findByTestId('stub-dest-gbp-id');
    expect(await within(option).findByTestId('convrate-flag-GBP')).toHaveAttribute('alt', '');
    expect(within(option).getByTestId('convrate-dest-avatar-GBP')).toHaveAttribute('data-flag', 'gb');
  });

  it('Nueva tasa: a non-country (X…) destination keeps the ISO square', async () => {
    renderDialog(DIALOG_MODES.NEW_RATE, { currency: { ...USD, isoCode: 'XOF', name: 'Franco CFA' } });
    await screen.findByTestId('convrate-flag-EUR');
    const avatar = screen.getByTestId('convrate-dialog-destination-avatar');
    expect(avatar).toHaveTextContent('XOF');
    expect(avatar.querySelector('img')).toBeNull();
  });
});

describe('ManualRateDialog — Modificar tasa confirmation', () => {
  async function openConfirmation(user) {
    const handlers = renderDialog(DIALOG_MODES.EDIT);
    await fillValid(user, DIALOG_MODES.EDIT);
    await user.click(screen.getByTestId('convrate-dialog-submit'));
    await screen.findByTestId('convrate-confirm-dialog');
    return handlers;
  }

  const confirmCalls = () => api.updateManualRate.mock.calls.filter((call) => call[1]?.confirm === true);

  it('a fast double click on Confirmar cambio sends one confirmed update', async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const { onSaved } = await openConfirmation(user);
    api.updateManualRate.mockImplementation((_fetch, body) => (body.confirm ? pending.promise : Promise.resolve(PROPOSAL)));

    fastDoubleClick(screen.getByTestId('convrate-confirm-submit'));

    expect(confirmCalls()).toHaveLength(1);
    expect(confirmCalls()[0][1]).toMatchObject({ id: 'rate-1', multipleRateBy: 1.3 });
    await act(async () => { pending.resolve({ res: { ok: true, status: 200 }, data: { saved: true } }); });
    expect(confirmCalls()).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('Volver closes the confirmation and saves nothing', async () => {
    const user = userEvent.setup();
    const { onSaved } = await openConfirmation(user);

    await user.click(screen.getByTestId('convrate-confirm-back'));

    await waitFor(() => expect(screen.queryByTestId('convrate-confirm-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('convrate-dialog')).toBeInTheDocument();
    expect(confirmCalls()).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe('ManualRateDialog — times in the viewer zone', () => {
  // Server in UTC, browser in Buenos Aires (3 h behind): the server's 10:00 is the viewer's 07:00.
  // Spanish names, so the lowercase sentence label and the capitalised field hint differ.
  const zone = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-20T10:00:00Z'), 'es_ES');
  const sentenceUi = (key, params) => {
    if (key === 'convRateWithZone') return `${params.text} (${params.zone})`;
    return params ? `${key}${JSON.stringify(params)}` : key;
  };

  it('the rate in force of the Monedas block names the readable zone, never a GMT offset', async () => {
    renderDialog(DIALOG_MODES.NEW_RATE, { zone, ui: sentenceUi });
    const since = await screen.findByTestId('convrate-dialog-current-since');
    // USD.validFrom 2026-11-01 00:00 UTC is 31/10/2026 21:00 in Buenos Aires.
    expect(since).toHaveTextContent(`31/10/2026 · 21:00 (${zone.label})`);
    expect(since).not.toHaveTextContent(/GMT/);
    // The zone name is one unbreakable unit: no-break spaces inside the parentheses.
    expect(since.textContent).toContain(`(${zone.label.replaceAll(' ', '\u00A0')})`);
  });

  it('with no known server zone, the Zona horaria field is not shown', async () => {
    renderDialog(DIALOG_MODES.NEW_RATE);
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-valid-from-input')).toHaveValue(SERVER_NOW));
    expect(screen.queryByText('convRateTimeZone')).toBeNull();
    expect(screen.queryByTestId('convrate-dialog-valid-from-zone')).toBeNull();
    expect(screen.queryByText('convRateTimeZoneHelp')).toBeNull();
  });

  it('starts at the server minute shown in the viewer zone and sends it back as server wall clock', async () => {
    const user = userEvent.setup();
    const { onSaved } = renderDialog(DIALOG_MODES.NEW_RATE, { zone });
    const start = screen.getByTestId('convrate-dialog-valid-from-input');
    await waitFor(() => expect(start).toHaveValue('2026-11-20T07:00:00'));
    // The field holds date and time only; the zone is named below it, never as a GMT offset.
    expect(screen.queryByTestId('convrate-dialog-valid-from-input-suffix')).toBeNull();
    // The standalone, informational Zona horaria field: disabled select look, not an input.
    const zoneField = screen.getByLabelText('convRateTimeZone');
    expect(zoneField).toHaveAttribute('aria-disabled', 'true');
    expect(zoneField).toHaveAttribute('aria-readonly', 'true');
    expect(zoneField.tagName).not.toBe('INPUT');
    expect(zoneField).toHaveTextContent(zone.fieldHint);
    expect(screen.getByTestId('convrate-dialog-valid-from-zone')).not.toHaveTextContent('GMT');
    expect(screen.getByText(/^convRateValidFrom$/, { selector: 'label' })).not.toHaveTextContent('GMT');
    await typeRate(user, '1,3');
    // The debounced preview asks the server with its own wall clock.
    await waitFor(() => expect(api.previewManualRate).toHaveBeenCalled());
    expect(api.previewManualRate.mock.calls.at(-1)[1]).toMatchObject({ validFromDate: '2026-11-20T10:00:00' });

    await user.click(screen.getByTestId('convrate-dialog-submit'));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.createManualRate.mock.calls[0][1]).toMatchObject({ validFromDate: '2026-11-20T10:00:00' });
  });

  // QA pass 3: only the forward rate is listed (the server still writes the inverse). QA pass 4:
  // inside a sentence the zone is lowercase (`label`, never the capitalised `fieldHint`); the
  // create line names it once at its end, the closing line after each of its two datetimes.
  it('the preview shows only the forward rate, its time in the viewer zone and that zone named', async () => {
    const user = userEvent.setup();
    api.previewManualRate.mockResolvedValue({
      creates: [
        { fromIso: 'EUR', toIso: 'USD', rate: 1.3, validFrom: '2026-11-20T10:00:00', validTo: null },
        { fromIso: 'USD', toIso: 'EUR', rate: 0.769231, validFrom: '2026-11-20T10:00:00', validTo: null },
      ],
      closes: [{ id: 'old', fromIso: 'EUR', toIso: 'USD', validFrom: '2026-11-01T10:00:00', newValidTo: '2026-11-20T09:59:00' }],
    });
    renderDialog(DIALOG_MODES.NEW_RATE, { zone, ui: sentenceUi });
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-valid-from-input')).toHaveValue('2026-11-20T07:00:00'));
    await typeRate(user, '1,3');

    const summary = await screen.findByTestId('convrate-dialog-summary');
    expect(screen.getAllByTestId('convrate-dialog-summary-create')).toHaveLength(1);
    expect(summary).toHaveTextContent('EUR → USD');
    expect(summary).not.toHaveTextContent('USD → EUR');
    expect(screen.getByTestId('convrate-dialog-summary-create')).toHaveTextContent('20/11/2026 07:00');
    expect(zone.label).not.toBe(zone.fieldHint);
    const create = screen.getByTestId('convrate-dialog-summary-create');
    expect(create).toHaveTextContent('20/11/2026 07:00');
    expect(create).toHaveTextContent(new RegExp(`\\(${zone.label}\\)$`));
    expect(create).not.toHaveTextContent(zone.fieldHint);
    const close = screen.getByTestId('convrate-dialog-summary-close');
    expect(close).toHaveTextContent(JSON.stringify({
      currency: 'USD',
      from: `01/11/2026 07:00 (${zone.label})`,
      to: `20/11/2026 06:59 (${zone.label})`,
    }));
    expect(close).not.toHaveTextContent(zone.fieldHint);
    expect(summary).not.toHaveTextContent('GMT');
  });

  it('Modificar shows the same read-only Zona horaria field, and none without a known zone', async () => {
    const { unmount } = renderDialog(DIALOG_MODES.EDIT, { zone });
    expect(screen.getByLabelText('convRateTimeZone')).toHaveTextContent(zone.fieldHint);
    expect(screen.getByText('convRateTimeZoneHelp')).toBeInTheDocument();
    expect(screen.queryByTestId('convrate-dialog-valid-to-zone')).toBeNull();
    unmount();
    renderDialog(DIALOG_MODES.EDIT);
    expect(screen.queryByTestId('Field__convrate-zone')).toBeNull();
  });

  it('the confirmation of Modificar names the zone of its period', async () => {
    const user = userEvent.setup();
    renderDialog(DIALOG_MODES.EDIT, { zone, ui: sentenceUi });
    await fillValid(user, DIALOG_MODES.EDIT);
    await user.click(screen.getByTestId('convrate-dialog-submit'));

    const period = await screen.findByTestId('convrate-confirm-period');
    expect(period).toHaveTextContent(`(${zone.label})`);
    expect(period).not.toHaveTextContent(zone.fieldHint);
    expect(period).not.toHaveTextContent('GMT');
  });

  it('a start after the server minute in the viewer zone is refused, though earlier than its server wall clock', async () => {
    const user = userEvent.setup();
    renderDialog(DIALOG_MODES.NEW_RATE, { zone });
    const start = screen.getByTestId('convrate-dialog-valid-from-input');
    await waitFor(() => expect(start).toHaveValue('2026-11-20T07:00:00'));
    await typeRate(user, '1,3');

    fireEvent.change(start, { target: { value: '2026-11-20T08:00:00' } });

    expect(await screen.findByTestId('convrate-dialog-date-error')).toHaveTextContent('convRateValidFromFuture');
    expect(screen.getByTestId('convrate-dialog-submit')).toBeDisabled();
  });
});

describe('ManualRateDialog — the overlap refusal in the viewer zone (QA CP-13)', () => {
  // Server in UTC, browser in Buenos Aires: the server's 12:00 is the viewer's 09:00.
  const zone = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-26T15:00:00Z'), 'es_ES');
  const ui = (key, params) => {
    if (key === 'convRateWithZone') return `${params.text} (${params.zone})`;
    return params ? `${key}${JSON.stringify(params)}` : key;
  };
  const DETAILS = {
    conflictFrom: '2026-11-26T12:00:00', conflictTo: null, conflictOpen: true,
    // The earliest valid start: one minute after the open range's start (QA pass 3).
    suggestedFrom: '2026-11-26T12:01:00', timeZone: 'UTC',
  };
  const SERVER_TEXT = 'Ya existe … a partir del 26/11/2026 12:01. Las horas están en la zona horaria del servidor (UTC).';

  it('a refused preview is worded from its instants, converted and with the viewer zone', async () => {
    const user = userEvent.setup();
    api.previewManualRate.mockResolvedValue({
      creates: [], closes: [], error: SERVER_TEXT, errorKey: 'ETGO_ConvRateOverlap', errorField: 'validFromDate', errorDetails: DETAILS,
    });
    renderDialog(DIALOG_MODES.NEW_RATE, { zone, ui });
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-valid-from-input')).toHaveValue('2026-11-20T07:00:00'));
    await typeRate(user, '1,3');

    const box = await screen.findByTestId('convrate-dialog-error');
    expect(box).toHaveTextContent('convRateOverlapError');
    expect(box).toHaveTextContent(`26/11/2026 09:01 (${zone.label})`);
    expect(box).not.toHaveTextContent('12:00');
  });

  it('a write refused with the overlap is worded the same way', async () => {
    const user = userEvent.setup();
    const body = { error: { message: SERVER_TEXT, messageKeys: ['ETGO_ConvRateOverlap'], field: 'validFromDate', details: DETAILS } };
    api.createManualRate.mockResolvedValue({
      res: { ok: false, status: 409, clone: () => ({ json: async () => body }) }, data: null,
    });
    renderDialog(DIALOG_MODES.NEW_RATE, { zone, ui });
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-valid-from-input')).toHaveValue('2026-11-20T07:00:00'));
    await typeRate(user, '1,3');
    await waitFor(() => expect(screen.getByTestId('convrate-dialog-submit')).toBeEnabled());

    await user.click(screen.getByTestId('convrate-dialog-submit'));

    const box = await screen.findByTestId('convrate-dialog-error');
    expect(box).toHaveTextContent(`26/11/2026 09:01 (${zone.label})`);
    expect(box).not.toHaveTextContent('12:00');
  });
});

describe('ManualRateDialog — Modificar tasa shows only the modified rate', () => {
  it('the summary and the confirmation list EUR → USD only', async () => {
    const user = userEvent.setup();
    renderDialog(DIALOG_MODES.EDIT);
    await fillValid(user, DIALOG_MODES.EDIT);
    const summary = screen.getByTestId('convrate-dialog-summary');
    expect(summary).toHaveTextContent('EUR → USD');
    expect(summary).not.toHaveTextContent('USD → EUR');

    await user.click(screen.getByTestId('convrate-dialog-submit'));

    const confirm = await screen.findByTestId('convrate-confirm-summary');
    expect(confirm).toHaveTextContent('EUR → USD');
    expect(confirm).not.toHaveTextContent('USD → EUR');
  });
});
