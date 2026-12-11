// @covers tools/app-shell/src/components/contract-ui/SegmentedTabs.jsx
//
// The shared segmented control (ETP-5736): ListView's subset tabs and custom windows' top bars.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import SegmentedTabs from '../SegmentedTabs.jsx';

const ITEMS = [
  { key: 'all', label: 'Todos', testId: 'tab-all' },
  { key: 'invoice', label: 'Factura', testId: 'tab-invoice' },
  { key: 'credit', label: 'Rectificativa', testId: 'tab-credit' },
];

function renderTabs(props = {}) {
  const onChange = vi.fn();
  render(<SegmentedTabs items={ITEMS} active={1} onChange={onChange} ariaLabel="Filtros" {...props} />);
  return onChange;
}

describe('SegmentedTabs', () => {
  it('renders one labelled group with a button per item, by test id', () => {
    renderTabs();
    const group = screen.getByRole('group', { name: 'Filtros' });
    expect(group).toHaveClass('h-10');
    expect(group.querySelectorAll('button')).toHaveLength(3);
    expect(screen.getByTestId('tab-invoice')).toHaveTextContent('Factura');
  });

  it('raises only the active item on a card', () => {
    renderTabs();
    expect(screen.getByTestId('tab-invoice')).toHaveClass('bg-card', 'shadow-sm');
    expect(screen.getByTestId('tab-all')).not.toHaveClass('bg-card');
    expect(screen.getByTestId('tab-credit')).not.toHaveClass('bg-card');
  });

  it('sizes every tab at 32px with the Figma line height', () => {
    renderTabs();
    for (const { testId } of ITEMS) {
      expect(screen.getByTestId(testId)).toHaveClass('h-8', 'text-sm', 'leading-6', 'font-medium');
    }
  });

  it('reports the clicked index', () => {
    const onChange = renderTabs();
    fireEvent.click(screen.getByTestId('tab-credit'));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('never submits an enclosing form', () => {
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <SegmentedTabs items={ITEMS} active={0} onChange={() => {}} ariaLabel="Filtros" />
      </form>,
    );
    fireEvent.click(screen.getByTestId('tab-invoice'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not forward unknown props to the DOM', () => {
    renderTabs({ 'data-testid': 'SegmentedTabs__hash' });
    expect(screen.queryByTestId('SegmentedTabs__hash')).toBeNull();
  });

  it('renders an empty group when there are no items', () => {
    renderTabs({ items: [] });
    expect(screen.getByRole('group', { name: 'Filtros' }).querySelectorAll('button')).toHaveLength(0);
  });

  describe('per-item count badge', () => {
    it('renders a decorative badge plus visually hidden accessible text with the count label', () => {
      renderTabs({ items: [{ ...ITEMS[0], count: 12, countLabel: '12 documents', countTestId: 'count-all' }, ITEMS[1]] });
      const badge = screen.getByTestId('count-all');
      expect(badge).toHaveTextContent('12');
      expect(badge).toHaveAttribute('aria-hidden', 'true');
      expect(badge).not.toHaveAttribute('aria-label');
      const button = screen.getByTestId('tab-all');
      expect(button).toContainElement(badge);
      const hidden = button.querySelector('.sr-only');
      expect(hidden).toHaveTextContent(', 12 documents');
    });

    it('falls back to the bare number as hidden text when there is no countLabel', () => {
      renderTabs({ items: [{ ...ITEMS[0], count: 7, countTestId: 'count-all' }] });
      expect(screen.getByTestId('tab-all').querySelector('.sr-only')).toHaveTextContent(', 7');
    });

    it('renders a zero count (0 is a number, not "no count")', () => {
      renderTabs({ items: [{ ...ITEMS[0], count: 0, countTestId: 'count-all' }] });
      expect(screen.getByTestId('count-all')).toHaveTextContent('0');
    });

    it('renders exactly the label when the item has no count', () => {
      renderTabs({ items: [ITEMS[0]] });
      const button = screen.getByTestId('tab-all');
      expect(button.querySelector('span')).toBeNull();
      expect(button.querySelector('.sr-only')).toBeNull();
      expect(button).toHaveTextContent(/^Todos$/);
    });

    it('renders no badge while the count is null (still loading)', () => {
      renderTabs({ items: [{ ...ITEMS[0], count: null, countTestId: 'count-all' }] });
      expect(screen.queryByTestId('count-all')).toBeNull();
      expect(screen.getByTestId('tab-all')).toHaveTextContent(/^Todos$/);
    });

    it('still calls onChange with the index when the badge itself is clicked', () => {
      const onChange = renderTabs({ items: [ITEMS[0], { ...ITEMS[1], count: 3, countTestId: 'count-invoice' }] });
      fireEvent.click(screen.getByTestId('count-invoice'));
      expect(onChange).toHaveBeenCalledWith(1);
    });
  });

  describe('toggle, fill, columns, disabled and ariaLabel (dynamic-report shortcuts)', () => {
    it('marks each button aria-pressed only in toggle mode, and only the active one is pressed', () => {
      renderTabs({ toggle: true });
      expect(screen.getByTestId('tab-invoice')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('tab-all')).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId('tab-credit')).toHaveAttribute('aria-pressed', 'false');
    });

    it('presses nothing when active is -1', () => {
      renderTabs({ toggle: true, active: -1 });
      for (const { testId } of ITEMS) expect(screen.getByTestId(testId)).toHaveAttribute('aria-pressed', 'false');
    });

    it('leaves aria-pressed off outside toggle mode', () => {
      renderTabs();
      expect(screen.getByTestId('tab-invoice')).not.toHaveAttribute('aria-pressed');
    });

    it('does not report a click on a disabled item', () => {
      const onChange = renderTabs({ items: ITEMS.map((i) => (i.key === 'credit' ? { ...i, disabled: true } : i)) });
      expect(screen.getByTestId('tab-credit')).toBeDisabled();
      fireEvent.click(screen.getByTestId('tab-credit'));
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('tab-all')).toBeEnabled();
    });

    it('gives an item its own accessible name', () => {
      renderTabs({ items: ITEMS.map((i) => (i.key === 'all' ? { ...i, ariaLabel: 'Ver todos' } : i)) });
      expect(screen.getByRole('button', { name: 'Ver todos' })).toBe(screen.getByTestId('tab-all'));
    });

    it('lays the buttons on a 2- or 3-column grid and lets labels wrap', () => {
      const { unmount } = render(<SegmentedTabs items={ITEMS} active={0} onChange={vi.fn()} ariaLabel="g2" columns={2} testId="grid" />);
      const group = screen.getByTestId('grid');
      expect(group).toHaveClass('grid', 'grid-cols-2', 'w-full');
      expect(screen.getByTestId('tab-all')).toHaveClass('whitespace-normal');
      expect(screen.getByTestId('tab-all')).not.toHaveClass('h-8');
      unmount();
      render(<SegmentedTabs items={ITEMS} active={0} onChange={vi.fn()} ariaLabel="g3" columns={3} testId="grid" />);
      expect(screen.getByTestId('grid')).toHaveClass('grid-cols-3');
    });

    it('stretches to the container with equal buttons when fill is set', () => {
      render(<SegmentedTabs items={ITEMS} active={0} onChange={vi.fn()} ariaLabel="f" fill testId="fill" />);
      expect(screen.getByTestId('fill')).toHaveClass('flex', 'w-full');
      expect(screen.getByTestId('tab-all')).toHaveClass('flex-1');
    });

    it('can be named by another element through ariaLabelledby', () => {
      render(
        <>
          <span id="lbl">Periodo</span>
          <SegmentedTabs items={ITEMS} active={0} onChange={vi.fn()} ariaLabelledby="lbl" />
        </>,
      );
      expect(screen.getByRole('group', { name: 'Periodo' })).toBeInTheDocument();
    });
  });
});
