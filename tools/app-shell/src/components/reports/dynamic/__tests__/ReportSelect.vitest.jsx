// @covers tools/app-shell/src/components/reports/dynamic/ReportSelect.jsx
// New file: no test covered ReportSelect (make find-tests found none); the panels' tests only drive it through the shim.
import { fireEvent, render, screen } from '@testing-library/react';
import { Field } from '@/components/forms/fields.jsx';

// Radix Select cannot be driven by jsdom: a native <select> double (trigger props reach it, items become <option>s).
vi.mock('@/components/ui/select', () => import('@/test/nativeSelectMock.jsx'));

import ReportSelect from '../ReportSelect.jsx';

const OPTIONS = [
  { value: '', label: 'Ninguna' },
  { value: 'month', label: 'Mes' },
  { value: 0, label: 'Cero' },
];

describe('ReportSelect', () => {
  it('carries the test id, id and data-value on its trigger', () => {
    render(<ReportSelect testId="sel" id="sel-id" value="month" onChange={vi.fn()} options={OPTIONS} ariaLabel="Agrupar" />);
    const sel = screen.getByTestId('sel');
    expect(sel).toHaveAttribute('id', 'sel-id');
    expect(sel).toHaveAttribute('data-value', 'month');
    expect(sel).toHaveAttribute('aria-label', 'Agrupar');
  });

  it('shows the empty value as the __empty__ sentinel while data-value stays plain', () => {
    render(<ReportSelect testId="sel" value="" onChange={vi.fn()} options={OPTIONS} />);
    const sel = screen.getByTestId('sel');
    expect(sel).toHaveValue('__empty__');
    expect(sel).toHaveAttribute('data-value', '');
    expect([...sel.querySelectorAll('option')].map((o) => [o.value, o.textContent])).toEqual([
      ['__empty__', 'Ninguna'], ['month', 'Mes'], ['0', 'Cero'],
    ]);
  });

  it('treats null/undefined as empty', () => {
    render(<ReportSelect testId="sel" value={null} onChange={vi.fn()} options={OPTIONS} />);
    expect(screen.getByTestId('sel')).toHaveValue('__empty__');
  });

  it('emits a plain value, and "" for the sentinel', () => {
    const onChange = vi.fn();
    render(<ReportSelect testId="sel" value="month" onChange={onChange} options={OPTIONS} />);
    fireEvent.change(screen.getByTestId('sel'), { target: { value: '__empty__' } });
    expect(onChange).toHaveBeenLastCalledWith('');
    fireEvent.change(screen.getByTestId('sel'), { target: { value: '0' } });
    expect(onChange).toHaveBeenLastCalledWith('0');
  });

  it('keeps a numeric 0 as the value "0", not empty', () => {
    render(<ReportSelect testId="sel" value={0} onChange={vi.fn()} options={OPTIONS} />);
    expect(screen.getByTestId('sel')).toHaveValue('0');
    expect(screen.getByTestId('sel')).toHaveAttribute('data-value', '0');
  });

  it('is disabled on request', () => {
    render(<ReportSelect testId="sel" value="" onChange={vi.fn()} options={OPTIONS} disabled />);
    expect(screen.getByTestId('sel')).toBeDisabled();
  });

  it('is named by a Field label through htmlFor', () => {
    render(<Field label="Agrupar por" htmlFor="grp"><ReportSelect testId="sel" id="grp" value="month" onChange={vi.fn()} options={OPTIONS} /></Field>);
    expect(screen.getByLabelText('Agrupar por')).toBe(screen.getByTestId('sel'));
  });
});
