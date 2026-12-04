// @covers tools/app-shell/src/components/contract-ui/RecordLink.jsx
// @covers tools/app-shell/src/components/contract-ui/RecordPreviewContext.js
//
// The shared «open this record» link: underlined value + ↗, used by the lines grid's `link` cell
// and the document picker's Documento column. Rendered inside a real MemoryRouter; the route the
// router lands on is what proves the navigation.
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RecordLink } from '../RecordLink.jsx';
import { RecordPreviewContext } from '../RecordPreviewContext.js';

function CurrentPath() {
  return <span data-testid="current-path">{useLocation().pathname}</span>;
}

function renderLink(props = {}, { onParentClick = vi.fn() } = {}) {
  render(
    <MemoryRouter initialEntries={['/remittance/rem-1']}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <CurrentPath />
              {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
              <div data-testid="parent-row" onClick={onParentClick}>
                <RecordLink to="/sales-invoice/INV-1" {...props}>FAC-001</RecordLink>
              </div>
            </>
          )} />
      </Routes>
    </MemoryRouter>,
  );
  return { onParentClick };
}

describe('RecordLink', () => {
  it('renders the value as an underlined button with the ↗ icon', () => {
    renderLink();
    const link = screen.getByTestId('record-link');
    expect(link.tagName).toBe('BUTTON');
    expect(link).toHaveAttribute('type', 'button');
    expect(link).toHaveTextContent('FAC-001');
    expect(link).toHaveClass('underline');
    expect(screen.getByTestId('ArrowUpRight__record-link')).toBeInTheDocument();
  });

  it('navigates to the route on click', () => {
    renderLink();
    expect(screen.getByTestId('current-path')).toHaveTextContent('/remittance/rem-1');
    fireEvent.click(screen.getByTestId('record-link'));
    expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV-1');
  });

  it('stops the click from reaching the row it sits in', () => {
    const { onParentClick } = renderLink();
    fireEvent.click(screen.getByTestId('record-link'));
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('runs onNavigate before navigating (a modal closes itself there)', () => {
    let pathAtCallback = null;
    const onNavigate = vi.fn(() => { pathAtCallback = screen.getByTestId('current-path').textContent; });
    renderLink({ onNavigate });
    fireEvent.click(screen.getByTestId('record-link'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(pathAtCallback).toBe('/remittance/rem-1');
    expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV-1');
  });

  // ETP-6516 — opt-in preview: an `onPreview` prop or a RecordPreviewContext host opens a preview
  // instead of navigating. With neither (every test above), the link is untouched.
  describe('preview opt-in', () => {
    it('onPreview receives the route and the click does not navigate nor run onNavigate', () => {
      const onPreview = vi.fn();
      const onNavigate = vi.fn();
      renderLink({ onPreview, onNavigate });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(onPreview).toHaveBeenCalledWith('/sales-invoice/INV-1');
      expect(onNavigate).not.toHaveBeenCalled();
      expect(screen.getByTestId('current-path')).toHaveTextContent('/remittance/rem-1');
    });

    it('still stops the click from reaching the row it sits in', () => {
      const { onParentClick } = renderLink({ onPreview: vi.fn() });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(onParentClick).not.toHaveBeenCalled();
    });

    it('onPreview returning false declines: the link navigates as usual', () => {
      const onNavigate = vi.fn();
      renderLink({ onPreview: vi.fn(() => false), onNavigate });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV-1');
    });

    function renderWithHost(open, props = {}) {
      render(
        <MemoryRouter initialEntries={['/remittance/rem-1']}>
          <RecordPreviewContext.Provider value={{ open }}>
            <CurrentPath />
            <RecordLink to="/sales-invoice/INV-1" {...props}>FAC-001</RecordLink>
          </RecordPreviewContext.Provider>
        </MemoryRouter>,
      );
    }

    it('a RecordPreviewContext host opens the preview and the link does not navigate', () => {
      const open = vi.fn(() => true);
      const onNavigate = vi.fn();
      renderWithHost(open, { onNavigate });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(open).toHaveBeenCalledWith('/sales-invoice/INV-1');
      expect(onNavigate).not.toHaveBeenCalled();
      expect(screen.getByTestId('current-path')).toHaveTextContent('/remittance/rem-1');
    });

    it('a host that declines the route (returns false) leaves the link navigating', () => {
      const open = vi.fn(() => false);
      const onNavigate = vi.fn();
      renderWithHost(open, { onNavigate });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(open).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV-1');
    });

    it('the onPreview prop wins over the host', () => {
      const open = vi.fn(() => true);
      const onPreview = vi.fn();
      renderWithHost(open, { onPreview });
      fireEvent.click(screen.getByTestId('record-link'));
      expect(onPreview).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
    });

    it('a null context (no host) is the default and navigates', () => {
      render(
        <MemoryRouter initialEntries={['/remittance/rem-1']}>
          <RecordPreviewContext.Provider value={null}>
            <CurrentPath />
            <RecordLink to="/sales-invoice/INV-1">FAC-001</RecordLink>
          </RecordPreviewContext.Provider>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByTestId('record-link'));
      expect(screen.getByTestId('current-path')).toHaveTextContent('/sales-invoice/INV-1');
    });
  });

  it('takes a custom test id and icon test id', () => {
    renderLink({ 'data-testid': 'line-link-invoice', iconTestId: 'ArrowUpRight__3b7ec2' });
    expect(screen.getByTestId('line-link-invoice')).toBeInTheDocument();
    expect(screen.getByTestId('ArrowUpRight__3b7ec2')).toBeInTheDocument();
    expect(screen.queryByTestId('record-link')).toBeNull();
    expect(screen.queryByTestId('ArrowUpRight__record-link')).toBeNull();
  });
});
