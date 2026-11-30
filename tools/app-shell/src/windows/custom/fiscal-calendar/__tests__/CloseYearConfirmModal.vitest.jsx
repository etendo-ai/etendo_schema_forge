// @covers tools/app-shell/src/windows/custom/fiscal-calendar/CloseYearConfirmModal.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CloseYearConfirmModal from '../CloseYearConfirmModal.jsx';

// No dictionary in unit tests: echo the key plus its interpolated count so the warning is assertable.
vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal()),
  useUI: () => (key, params) => (params?.count != null ? `${key}:${params.count}` : key),
}));

// periodControl's LIST wraps rows as { response: { data: [...] } } — the classic NEO
// DefaultJsonDataService envelope, not a flat { data: [...] } (confirmed live).
const expectedYearCriteria = encodeURIComponent(JSON.stringify([{ fieldName: 'year', operator: 'equals', value: 'year1' }]));

beforeEach(() => {
  global.fetch = vi.fn((url) => {
    if (url.includes('/periodControl')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: [{ id: 'p1', status: 'C' }, { id: 'p2', status: 'P' }] } }) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  });
});

describe('CloseYearConfirmModal', () => {
  it('enables confirm only once all periods are closed, then POSTs closeYear', async () => {
    const onSaved = vi.fn();
    render(
      <CloseYearConfirmModal
        direction="close"
        isOpen
        currentRecord={{ id: 'year1' }}
        token="tok"
        apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}}
        onSaved={onSaved}
        data-testid="CloseYearConfirmModal__test" />
    );
    await waitFor(() => expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled());
    // The periodControl status check must hit the open-close-period-control spec (unchanged
    // by the ETP-4478 rework), not fiscal-calendar — those are two separate specs now. It must
    // also use the classic Openbravo `criteria` param, not `?year=` (silently ignored live by
    // NEO's generic DefaultJsonDataService — confirmed it returns every period unfiltered).
    expect(global.fetch).toHaveBeenCalledWith(
      `https://api.test/open-close-period-control/periodControl?criteria=${expectedYearCriteria}`,
      expect.anything()
    );
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/periodControl?year='), expect.anything());
    fireEvent.click(screen.getByTestId('close-year-confirm'));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test/fiscal-calendar/year/year1/action/closeYear',
      expect.objectContaining({ method: 'POST' })
    ));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('warns how many periods will be closed and keeps confirm enabled when periods are open', async () => {
    global.fetch = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: [
      { id: 'p1', status: 'O' }, { id: 'p2', status: 'N' }, { id: 'p3', status: 'C' }, { id: 'p4', status: 'P' },
    ] } }) }));
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal2" />
    );
    const warning = await screen.findByTestId('close-year-open-periods-warning');
    expect(warning.textContent).toBe('closeYearOpenPeriodsWarning:2');
    expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled();
  });

  it('drops the previous year\'s warning while another year loads', async () => {
    const open = [{ id: 'p1', status: 'O' }];
    global.fetch = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: open } }) }));
    const props = { direction: 'close', isOpen: true, token: 'tok', apiBaseUrl: 'https://api.test/fiscal-calendar', onClose: () => {}, onSaved: () => {} };
    const { rerender } = render(<CloseYearConfirmModal {...props} currentRecord={{ id: 'year1' }} />);
    await screen.findByTestId('close-year-open-periods-warning');
    global.fetch = vi.fn(() => new Promise(() => {}));
    rerender(<CloseYearConfirmModal {...props} currentRecord={{ id: 'year2' }} />);
    await waitFor(() => expect(screen.queryByTestId('close-year-open-periods-warning')).toBeNull());
  });

  it('shows no warning when every period is already closed', async () => {
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal3" />
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(screen.queryByTestId('close-year-open-periods-warning')).toBeNull();
  });

  it('does not query the periods for the undo direction', async () => {
    render(
      <CloseYearConfirmModal direction="undo" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal4" />
    );
    expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining('/periodControl'), expect.anything());
  });

  it('enables confirm for the undo direction and POSTs undoCloseYear', async () => {
    const onSaved = vi.fn();
    render(
      <CloseYearConfirmModal
        direction="undo"
        isOpen
        currentRecord={{ id: 'year1' }}
        token="tok"
        apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}}
        onSaved={onSaved}
        data-testid="modal5" />
    );
    await waitFor(() => expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('close-year-confirm'));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test/fiscal-calendar/year/year1/action/undoCloseYear',
      expect.objectContaining({ method: 'POST' })
    ));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('disables the confirm button while a submission is in flight (no double-submit)', async () => {
    let resolveAction;
    global.fetch = vi.fn((url) => {
      if (url.includes('/periodControl')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: [{ id: 'p1', status: 'C' }] } }) });
      }
      return new Promise((resolve) => { resolveAction = resolve; });
    });
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal6" />
    );
    await waitFor(() => expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled());

    fireEvent.click(screen.getByTestId('close-year-confirm'));
    await waitFor(() => expect(screen.getByTestId('close-year-confirm')).toBeDisabled());

    resolveAction({ ok: true, json: () => Promise.resolve({}) });
  });

  it('rewrites a host-less apiBaseUrl (e.g. "/fiscal-calendar") to the correct period-control base', async () => {
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal7" />
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      `/open-close-period-control/periodControl?criteria=${expectedYearCriteria}`,
      expect.anything()
    ));
  });

  it('keeps confirm enabled and shows no warning when the periodControl lookup fails', async () => {
    global.fetch = vi.fn(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }));
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal9" />
    );
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(screen.queryByTestId('close-year-open-periods-warning')).toBeNull();
    expect(screen.getByTestId('close-year-confirm')).not.toBeDisabled();
  });

  it('shows the backend message (not the generic error) when the close action is refused', async () => {
    global.fetch = vi.fn((url) => {
      if (url.includes('/periodControl')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: [] } }) });
      }
      return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: { message: 'The year is not balanced' } }) });
    });
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={() => {}} onSaved={() => {}} data-testid="modal11" />
    );
    fireEvent.click(screen.getByTestId('close-year-confirm'));
    const err = await screen.findByTestId('close-year-submit-error');
    expect(err.textContent).toContain('The year is not balanced');
  });

  it('shows an error and does not call onSaved/onClose when the close action POST fails', async () => {
    global.fetch = vi.fn((url) => {
      if (url.includes('/periodControl')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ response: { data: [{ id: 'p1', status: 'C' }] } }) });
      }
      return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) });
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl="https://api.test/fiscal-calendar"
        onClose={onClose} onSaved={onSaved} data-testid="modal10" />
    );
    fireEvent.click(screen.getByTestId('close-year-confirm'));
    await waitFor(() => screen.getByTestId('close-year-submit-error'));
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('throws instead of silently misrouting when apiBaseUrl is undefined', () => {
    // Documents current behavior: apiBaseUrl is always a string when this modal is mounted by
    // the generated YearPage, so this path is unreachable in practice — but a broken invariant
    // must surface as a loud failure, not a silently wrong fetch URL.
    expect(() => render(
      <CloseYearConfirmModal direction="close" isOpen currentRecord={{ id: 'year1' }} token="tok" apiBaseUrl={undefined}
        onClose={() => {}} onSaved={() => {}} data-testid="modal8" />
    )).toThrow();
  });
});
