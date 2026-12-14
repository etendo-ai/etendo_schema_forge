// @covers tools/app-shell/src/windows/custom/calendar/YearCloseStatusBadge.jsx
// @covers tools/app-shell/src/windows/custom/calendar/yearPeriodStatus.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({
  useApiFetch: () => mockApiFetch,
}));

// Real LocaleProvider and locale JSON (same convention as *.i18n.vitest.jsx): a missing or
// misspelled translation key surfaces here instead of hiding behind an identity `ui()`.
import { LocaleProvider } from '@/i18n';
import YearCloseStatusBadge from '../YearCloseStatusBadge.jsx';
import { YEAR_PERIODS_CHANGED_EVENT, isYearClosed } from '../yearPeriodStatus.jsx';

const __dirname = dirname(fileURLToPath(import.meta.url));
const localesDir = join(__dirname, '..', '..', '..', '..', 'locales');
const DICTIONARIES = {
  es_ES: JSON.parse(readFileSync(join(localesDir, 'es_ES.json'), 'utf8')),
  en_US: JSON.parse(readFileSync(join(localesDir, 'en_US.json'), 'utf8')),
};

function renderWithLocale(locale, ui) {
  return render(<LocaleProvider locale={locale} dictionaries={DICTIONARIES}>{ui}</LocaleProvider>);
}

describe('isYearClosed', () => {
  it.each([[true, true], ['Y', true], [false, false], ['N', false], [undefined, false]])(
    'etgoIsClosed %j -> %s', (v, expected) => {
      expect(isYearClosed({ etgoIsClosed: v })).toBe(expected);
    });

  it('is false without a year', () => {
    expect(isYearClosed(undefined)).toBe(false);
  });
});

describe('YearCloseStatusBadge', () => {
  beforeEach(() => mockApiFetch.mockReset());

  it.each([
    ['N', 'Todos sin abrir'],
    ['O', 'Todos abiertos'],
    ['C', 'Todos cerrados'],
    ['P', 'Todos cerrados permanentemente'],
    ['M', 'Mixto'],
  ])('shows the %s status from the record in Spanish', (code, label) => {
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: code }} />);

    expect(screen.getByTestId('year-close-status')).toBeInTheDocument();
    expect(screen.getByTestId(`year-period-status-${code}`)).toHaveTextContent(label);
  });

  it('shows the English label under en_US', () => {
    renderWithLocale('en_US', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'P' }} />);

    expect(screen.getByTestId('year-period-status-P')).toHaveTextContent('All permanently closed');
  });

  it('makes no request', () => {
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'O' }} recordId="y1" apiBaseUrl="https://api.test" />);

    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it.each([[{ id: 'y1' }], [{ id: 'y1', etgoPeriodStatus: '' }], [undefined]])(
    'renders nothing without a status (%j)', (data) => {
      const { container } = renderWithLocale('es_ES', <YearCloseStatusBadge data={data} />);

      expect(container).toBeEmptyDOMElement();
    });

  it.each([['es_ES', 'Año cerrado'], ['en_US', 'Year closed']])(
    'shows the closed tag next to the status (%s)', (locale, label) => {
      renderWithLocale(locale, <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'C', etgoIsClosed: true }} />);

      expect(screen.getByTestId('year-period-status-C')).toBeInTheDocument();
      expect(screen.getByTestId('year-closed-tag')).toHaveTextContent(label);
    });

  it('shows only the closed tag when closed without a status', () => {
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoIsClosed: 'Y' }} />);

    expect(screen.getByTestId('year-closed-tag')).toBeInTheDocument();
    expect(screen.queryByTestId('year-period-status-C')).not.toBeInTheDocument();
  });

  it('has no closed tag when the year is not closed', () => {
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'O', etgoIsClosed: false }} />);

    expect(screen.queryByTestId('year-closed-tag')).not.toBeInTheDocument();
  });

  const fire = (yearId) => window.dispatchEvent(new CustomEvent(YEAR_PERIODS_CHANGED_EVENT, { detail: { yearId } }));

  it('re-reads the record only when the periods changed event is for its own year', () => {
    const onRefresh = vi.fn();
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'O' }} onRefresh={onRefresh} />);

    fire('other-year');
    expect(onRefresh).not.toHaveBeenCalled();
    fire('y1');
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('stops listening once unmounted', () => {
    const onRefresh = vi.fn();
    renderWithLocale('es_ES', <YearCloseStatusBadge data={{ id: 'y1', etgoPeriodStatus: 'O' }} onRefresh={onRefresh} />);
    cleanup();

    fire('y1');
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
