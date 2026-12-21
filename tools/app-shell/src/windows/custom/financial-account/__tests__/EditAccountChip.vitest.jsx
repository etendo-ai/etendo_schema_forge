// @covers tools/app-shell/src/windows/custom/financial-account/EditAccountChip.jsx
import { render, screen } from '@testing-library/react';
import { EditAccountChip } from '../EditAccountChip.jsx';

describe('EditAccountChip', () => {
  it.each([
    ['gray', '--status-gray-bg', '--status-gray-fg'],
    ['orange', '--status-peach-bg', '--status-peach-fg'],
    ['green', '--status-success-bg', '--status-success-fg'],
  ])('renders the %s tone with its status palette classes', (tone, bg, fg) => {
    render(<EditAccountChip tone={tone} testId="chip">label</EditAccountChip>);
    const chip = screen.getByTestId('chip');
    expect(chip).toHaveTextContent('label');
    expect(chip.className).toContain(`bg-[var(${bg})]`);
    expect(chip.className).toContain(`text-[var(${fg})]`);
  });

  it('shows the check icon only when check is set', () => {
    const { rerender } = render(<EditAccountChip tone="green" testId="chip">ok</EditAccountChip>);
    expect(screen.queryByTestId('EditAccountChipCheck__73027d')).not.toBeInTheDocument();
    rerender(<EditAccountChip tone="green" check testId="chip">ok</EditAccountChip>);
    expect(screen.getByTestId('EditAccountChipCheck__73027d')).toBeInTheDocument();
  });

  it('is a pill by default and rounded-md when shape is rounded', () => {
    const { rerender } = render(<EditAccountChip tone="gray" testId="chip">x</EditAccountChip>);
    expect(screen.getByTestId('chip').className).toContain('rounded-full');
    rerender(<EditAccountChip tone="gray" shape="rounded" testId="chip">x</EditAccountChip>);
    expect(screen.getByTestId('chip').className).toContain('rounded-md');
  });
});
