// @covers tools/app-shell/src/components/AppToast.jsx
//
// ETP-6516 — the design-system Alert used as a notification: tone, role, width, text and the dismiss ✕.
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import { fireEvent, render, screen } from '@testing-library/react';
import { AppToast, APP_TOAST_WIDTH_PX } from '../AppToast.jsx';

describe('AppToast', () => {
  it('renders the message at the Figma width with the success tone by default', () => {
    render(<AppToast message="Remesa creada correctamente." />);
    const root = screen.getByTestId('app-toast');
    expect(root).toHaveAttribute('data-tone', 'success');
    expect(root).toHaveAttribute('role', 'status');
    // Hugs its content: 417px is a minimum, the viewport (minus the gutters) the maximum.
    expect(root.style.width).toBe('fit-content');
    expect(root.style.minWidth).toBe(`${APP_TOAST_WIDTH_PX}px`);
    expect(root.style.maxWidth).toBe('calc(100vw - 32px)');
    expect(root.className).toContain('border-l-2');
    expect(root.className).toContain('bg-status-success');
    expect(screen.getByTestId('app-toast-message')).toHaveTextContent('Remesa creada correctamente.');
    expect(screen.getByTestId('app-toast-icon')).toBeInTheDocument();
  });

  it.each([
    ['success', 'status', 'bg-status-success'],
    ['info', 'status', 'bg-status-info'],
    ['warning', 'alert', 'bg-status-warning'],
    ['error', 'alert', 'bg-destructive/10'],
  ])('%s is a role="%s" strip using the shared status tokens', (tone, role, bg) => {
    render(<AppToast tone={tone} message="m" />);
    const root = screen.getByTestId('app-toast');
    expect(root).toHaveAttribute('role', role);
    expect(root.className).toContain(bg);
  });

  it('keeps the text on ONE line, cut with an ellipsis (full text in the title attribute) past the maximum', () => {
    render(<AppToast message="Remesa creada correctamente." />);
    const text = screen.getByTestId('app-toast-message');
    expect(text.className).toContain('whitespace-nowrap');
    expect(text.className).toContain('text-ellipsis');
    expect(text.className).toContain('overflow-hidden');
    expect(text).toHaveAttribute('title', 'Remesa creada correctamente.');
  });

  it('draws a title and a content part on the same line, title heavier, as one announced text', () => {
    render(<AppToast message="Remesa actualizada." content="1 añadidos, 0 modificados, 0 quitados." />);
    const text = screen.getByTestId('app-toast-message');
    expect(text.tagName).toBe('P');
    expect(text).toHaveTextContent('Remesa actualizada. 1 añadidos, 0 modificados, 0 quitados.');
    expect(text).toHaveAttribute('title', 'Remesa actualizada. 1 añadidos, 0 modificados, 0 quitados.');
    expect(screen.getByTestId('app-toast-title').className).toContain('font-semibold');
    expect(screen.getByTestId('app-toast-content').className).toContain('font-normal');
    expect(screen.getByTestId('app-toast-title')).toHaveTextContent('Remesa actualizada.');
    expect(screen.getByTestId('app-toast-content')).toHaveTextContent('1 añadidos, 0 modificados, 0 quitados.');
  });

  it('a plain message has no content part', () => {
    render(<AppToast message="m" />);
    expect(screen.queryByTestId('app-toast-content')).toBeNull();
  });

  it('the ✕ is named and calls onDismiss', () => {
    const onDismiss = vi.fn();
    render(<AppToast message="m" onDismiss={onDismiss} />);
    const close = screen.getByTestId('app-toast-dismiss');
    expect(close).toHaveAccessibleName('dismiss');
    fireEvent.click(close);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
