// @covers tools/app-shell/src/windows/custom/financial-account/ToleranceStepper.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToleranceStepper, nextStepValue, splitUnitLabel } from '../ToleranceStepper.jsx';

describe('splitUnitLabel', () => {
  it('splits the trailing unit from the name', () => {
    expect(splitUnitLabel('Tolerancia de fechas (días)')).toEqual({ name: 'Tolerancia de fechas', unit: '(días)' });
  });
  it('returns the whole label when there are no parentheses', () => {
    expect(splitUnitLabel('Tolerance')).toEqual({ name: 'Tolerance', unit: '' });
  });
  it('does not split a nested parenthesis', () => {
    expect(splitUnitLabel('Tol (a (b))')).toEqual({ name: 'Tol (a (b))', unit: '' });
  });
  it('ignores trailing spaces after the unit', () => {
    expect(splitUnitLabel('Tol (days)   ')).toEqual({ name: 'Tol', unit: '(days)' });
  });
  it('handles empty and undefined labels', () => {
    expect(splitUnitLabel('')).toEqual({ name: '', unit: '' });
    expect(splitUnitLabel(undefined)).toEqual({ name: '', unit: '' });
  });
});

describe('nextStepValue', () => {
  const opts = { min: 0, max: 10, step: 1 };
  it('steps up and down', () => {
    expect(nextStepValue('3', 1, opts)).toBe(4);
    expect(nextStepValue('3', -1, opts)).toBe(2);
  });
  it('clamps to min and max', () => {
    expect(nextStepValue('0', -1, opts)).toBe(0);
    expect(nextStepValue('10', 1, opts)).toBe(10);
  });
  it('avoids float noise', () => {
    expect(nextStepValue('0.2', 1, { min: 0, max: 5, step: 0.1 })).toBe(0.3);
    expect(nextStepValue('0.1', 1, { min: 0, max: 5, step: 0.1 })).toBe(0.2);
  });
  it('treats empty and NaN raw values as 0', () => {
    expect(nextStepValue('', 1, opts)).toBe(1);
    expect(nextStepValue('abc', 1, opts)).toBe(1);
  });
});

describe('ToleranceStepper', () => {
  const setup = (props = {}) => {
    const onChange = vi.fn();
    render(
      <ToleranceStepper
        label="Tolerancia (días)" value="3" onChange={onChange} min={0} max={5} testId="tol"
        decreaseLabel="dec" increaseLabel="inc" {...props} />,
    );
    return onChange;
  };

  it('renders the name, the unit and the input value', () => {
    setup();
    expect(screen.getByText('Tolerancia')).toBeInTheDocument();
    expect(screen.getByText('(días)')).toBeInTheDocument();
    expect(screen.getByTestId('tol')).toHaveValue(3);
  });

  it('calls onChange with the stepped string from the - and + buttons', async () => {
    const user = userEvent.setup();
    const onChange = setup();
    await user.click(screen.getByRole('button', { name: 'inc' }));
    expect(onChange).toHaveBeenLastCalledWith('4');
    await user.click(screen.getByRole('button', { name: 'dec' }));
    expect(onChange).toHaveBeenLastCalledWith('2');
  });

  it('clamps at the bounds', async () => {
    const user = userEvent.setup();
    const onChange = setup({ value: '5' });
    await user.click(screen.getByTestId('tol-increase'));
    expect(onChange).toHaveBeenLastCalledWith('5');
  });

  it('forwards typed input as the raw string', async () => {
    const user = userEvent.setup();
    const onChange = setup({ value: '' });
    await user.type(screen.getByTestId('tol'), '2');
    expect(onChange).toHaveBeenCalledWith('2');
  });

  it('renders the error node', () => {
    setup({ error: <p data-testid="tol-error">bad</p> });
    expect(screen.getByTestId('tol-error')).toHaveTextContent('bad');
  });
});
