// @covers tools/app-shell/src/windows/custom/fiscal-config/AddSiiDialog.jsx
//
// Render + behavior tests of the "Añadir SII" confirmation dialog on its own: what it shows,
// that Cancel activates nothing, that Confirm runs the activation and closes, that a refusal
// stays in the dialog, and that both buttons are locked while the activation is in flight.
// How FiscalConfigPage wires it to the configureFiscalSystem action is in FiscalConfigPage.vitest.jsx.

vi.mock('@/i18n', () => ({
  useUI: () => (key) => key,
}));

// Render the shadcn Dialog primitives inline (no portal / a11y machinery), as ChangeSifDialog's test.
vi.mock('@/components/ui/dialog.jsx', () => ({
  Dialog: ({ children, open, onOpenChange }) => (open ? (
    <div data-testid="dialog-root">
      {children}
      <button type="button" data-testid="dialog-dismiss" onClick={() => onOpenChange(false)} />
    </div>
  ) : null),
  DialogContent: ({ children, ...rest }) => <div {...rest}>{children}</div>,
  DialogDescription: ({ children, ...rest }) => <p {...rest}>{children}</p>,
  DialogFooter: ({ children, ...rest }) => <div {...rest}>{children}</div>,
  DialogHeader: ({ children, ...rest }) => <div {...rest}>{children}</div>,
  DialogTitle: ({ children, ...rest }) => <h2 {...rest}>{children}</h2>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, onClick, disabled, variant: _variant, ...rest }) => (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}>{children}</button>
  ),
}));

vi.mock('@/components/InfoBanner.jsx', () => ({
  InfoBanner: ({ children, tone, icon: _icon, dismissible: _dismissible, ...rest }) => (
    <div data-tone={tone} {...rest}>{children}</div>
  ),
}));

vi.mock('@phosphor-icons/react', () => ({
  WarningIcon: (props) => <svg {...props} />,
  CircleNotchIcon: (props) => <svg {...props} />,
}));

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddSiiDialog from '../AddSiiDialog.jsx';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function renderDialog(props = {}) {
  const onOpenChange = vi.fn();
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  const utils = render(
    <AddSiiDialog
      open
      onOpenChange={onOpenChange}
      isProduction={false}
      onConfirm={onConfirm}
      describeError={(err) => `described:${err.message}`}
      {...props}
    />,
  );
  return { ...utils, onOpenChange: props.onOpenChange ?? onOpenChange, onConfirm: props.onConfirm ?? onConfirm };
}

describe('AddSiiDialog', () => {
  describe('rendering', () => {
    it('renders nothing when closed', () => {
      renderDialog({ open: false });
      expect(screen.queryByTestId('AddSiiDialog__content')).toBeNull();
    });

    it('shows the title, the body and both buttons with their labels', () => {
      renderDialog();
      expect(screen.getByTestId('AddSiiDialog__title')).toHaveTextContent('fiscal.addComplementary.confirm.title');
      expect(screen.getByTestId('AddSiiDialog__description')).toHaveTextContent('fiscal.addComplementary.confirm.body');
      expect(screen.getByTestId('AddSiiDialog__cancel')).toHaveTextContent('fiscal.changeSif.cancel');
      expect(screen.getByTestId('AddSiiDialog__confirm')).toHaveTextContent('fiscal.addComplementary.confirm.action');
      expect(screen.queryByTestId('AddSiiDialog__error')).toBeNull();
    });

    it('shows the production warning when the configuration is in production', () => {
      renderDialog({ isProduction: true });
      const banner = screen.getByTestId('AddSiiDialog__productionWarning');
      expect(banner).toHaveTextContent('fiscal.addComplementary.confirm.production');
      expect(banner).toHaveAttribute('data-tone', 'warning');
    });

    it('does not show the production warning outside production', () => {
      renderDialog({ isProduction: false });
      expect(screen.queryByTestId('AddSiiDialog__productionWarning')).toBeNull();
    });
  });

  describe('Cancel', () => {
    it('closes the dialog without running the activation', () => {
      const { onOpenChange, onConfirm } = renderDialog();
      fireEvent.click(screen.getByTestId('AddSiiDialog__cancel'));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('dismissing the dialog (Esc / outside / close icon) does not run the activation either', () => {
      const { onOpenChange, onConfirm } = renderDialog();
      fireEvent.click(screen.getByTestId('dialog-dismiss'));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('Confirm', () => {
    it('runs the activation once and closes the dialog when it succeeds', async () => {
      const { onOpenChange, onConfirm } = renderDialog();
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('does not close before the activation has finished', async () => {
      const pending = deferred();
      const onConfirm = vi.fn(() => pending.promise);
      const { onOpenChange } = renderDialog({ onConfirm });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
      expect(onOpenChange).not.toHaveBeenCalled();
      pending.resolve();
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });
  });

  describe('a refused activation', () => {
    it('shows the described server message inside the dialog and keeps it open', async () => {
      const onConfirm = vi.fn().mockRejectedValue(new Error('modo prueba forzado'));
      const { onOpenChange } = renderDialog({ onConfirm });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      expect(await screen.findByTestId('AddSiiDialog__error')).toHaveTextContent('described:modo prueba forzado');
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('AddSiiDialog__content')).toBeInTheDocument();
    });

    it('falls back to the error message when no describeError is given', async () => {
      const onConfirm = vi.fn().mockRejectedValue(new Error('raw refusal'));
      renderDialog({ onConfirm, describeError: undefined });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      expect(await screen.findByTestId('AddSiiDialog__error')).toHaveTextContent('raw refusal');
    });

    it('re-enables both buttons so the user can retry or cancel', async () => {
      const onConfirm = vi.fn().mockRejectedValue(new Error('refused'));
      renderDialog({ onConfirm });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await screen.findByTestId('AddSiiDialog__error');
      expect(screen.getByTestId('AddSiiDialog__confirm')).toBeEnabled();
      expect(screen.getByTestId('AddSiiDialog__cancel')).toBeEnabled();
    });

    it('clears the previous message when the user confirms again', async () => {
      const pending = deferred();
      const onConfirm = vi.fn()
        .mockRejectedValueOnce(new Error('first refusal'))
        .mockImplementationOnce(() => pending.promise);
      renderDialog({ onConfirm });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await screen.findByTestId('AddSiiDialog__error');
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await waitFor(() => expect(screen.queryByTestId('AddSiiDialog__error')).toBeNull());
      pending.resolve();
    });

    it('clears the message when the dialog is cancelled', async () => {
      const onConfirm = vi.fn().mockRejectedValue(new Error('refused'));
      const { rerender, onOpenChange } = renderDialog({ onConfirm });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await screen.findByTestId('AddSiiDialog__error');
      fireEvent.click(screen.getByTestId('AddSiiDialog__cancel'));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      rerender(
        <AddSiiDialog open onOpenChange={onOpenChange} isProduction={false} onConfirm={onConfirm} />,
      );
      expect(screen.queryByTestId('AddSiiDialog__error')).toBeNull();
    });
  });

  describe('while the activation is in flight', () => {
    it('disables both buttons, shows the spinner and the busy label', async () => {
      const pending = deferred();
      renderDialog({ onConfirm: vi.fn(() => pending.promise) });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await waitFor(() => expect(screen.getByTestId('AddSiiDialog__confirm')).toBeDisabled());
      expect(screen.getByTestId('AddSiiDialog__cancel')).toBeDisabled();
      expect(screen.getByTestId('AddSiiDialog__spinner')).toBeInTheDocument();
      expect(screen.getByTestId('AddSiiDialog__confirm')).toHaveTextContent('fiscal.addComplementary.creating');
      pending.resolve();
      await waitFor(() => expect(screen.queryByTestId('AddSiiDialog__spinner')).toBeNull());
    });

    it('ignores a dismissal until the activation finishes', async () => {
      const pending = deferred();
      const { onOpenChange } = renderDialog({ onConfirm: vi.fn(() => pending.promise) });
      fireEvent.click(screen.getByTestId('AddSiiDialog__confirm'));
      await waitFor(() => expect(screen.getByTestId('AddSiiDialog__confirm')).toBeDisabled());
      fireEvent.click(screen.getByTestId('dialog-dismiss'));
      expect(onOpenChange).not.toHaveBeenCalled();
      pending.resolve();
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });
  });
});
