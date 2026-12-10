// @covers tools/app-shell/src/windows/custom/financial-account/EditAccountFooter.jsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditFooter } from '../EditAccountFooter.jsx';

const ui = (key) => key;

function setup(props = {}) {
  const handlers = {
    onArchive: vi.fn(), onDelete: vi.fn(), onDisconnect: vi.fn(), onDeleteConnection: vi.fn(),
    onCancel: vi.fn(), onSave: vi.fn(),
  };
  render(
    <EditFooter
      ui={ui} account={{ id: 'a1', active: true }} connected={false} reconnectable={false}
      busy={false} canSave deleteMode={false} {...handlers} {...props} />,
  );
  return handlers;
}

const openMenu = (user) => user.click(screen.getByTestId('edit-account-more-actions'));

describe('EditFooter', () => {
  it('renders Save as the primary button and wires save / cancel', async () => {
    const user = userEvent.setup();
    const h = setup();
    const save = screen.getByTestId('edit-account-save');
    expect(save.className).toContain('bg-primary');
    expect(save).toBeEnabled();
    await user.click(save);
    await user.click(screen.getByTestId('edit-account-cancel'));
    expect(h.onSave).toHaveBeenCalledTimes(1);
    expect(h.onCancel).toHaveBeenCalledTimes(1);
  });

  it('disables Save when canSave is false and the menu when busy', () => {
    setup({ canSave: false, busy: true });
    expect(screen.getByTestId('edit-account-save')).toBeDisabled();
    expect(screen.getByTestId('edit-account-more-actions')).toBeDisabled();
  });

  it('keeps the menu closed until clicked, then toggles it', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.queryByTestId('edit-account-more-actions-menu')).not.toBeInTheDocument();
    await openMenu(user);
    expect(screen.getByTestId('edit-account-more-actions-menu')).toBeInTheDocument();
    await openMenu(user);
    expect(screen.queryByTestId('edit-account-more-actions-menu')).not.toBeInTheDocument();
  });

  it('shows only the account group and no divider when there is no connection', async () => {
    const user = userEvent.setup();
    setup();
    await openMenu(user);
    expect(screen.getByTestId('edit-account-more-actions-archive')).toBeInTheDocument();
    expect(screen.queryByTestId('bank-connection-disconnect')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bank-connection-delete-only')).not.toBeInTheDocument();
    expect(screen.queryByTestId('edit-account-more-actions-divider')).not.toBeInTheDocument();
    expect(screen.queryByTestId('edit-account-more-actions-delete')).not.toBeInTheDocument();
  });

  it('offers disconnect and delete-connection with a divider when connected, and calls the handlers', async () => {
    const user = userEvent.setup();
    const h = setup({ connected: true });
    await openMenu(user);
    expect(screen.getByTestId('edit-account-more-actions-divider')).toBeInTheDocument();
    await user.click(screen.getByTestId('bank-connection-disconnect'));
    expect(h.onDisconnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('edit-account-more-actions-menu')).not.toBeInTheDocument();
    await openMenu(user);
    await user.click(screen.getByTestId('bank-connection-delete-only'));
    expect(h.onDeleteConnection).toHaveBeenCalledTimes(1);
  });

  it('offers only delete-connection for a deactivated (reconnectable) link', async () => {
    const user = userEvent.setup();
    setup({ reconnectable: true });
    await openMenu(user);
    expect(screen.queryByTestId('bank-connection-disconnect')).not.toBeInTheDocument();
    expect(screen.getByTestId('bank-connection-delete-only')).toBeInTheDocument();
    expect(screen.getByTestId('edit-account-more-actions-divider')).toBeInTheDocument();
  });

  it('archives and deletes the account through their handlers', async () => {
    const user = userEvent.setup();
    const account = { id: 'a1', active: true };
    const h = setup({ deleteMode: true, account });
    await openMenu(user);
    await user.click(screen.getByTestId('edit-account-more-actions-archive'));
    expect(h.onArchive).toHaveBeenCalledWith(account);
    await openMenu(user);
    await user.click(screen.getByTestId('edit-account-more-actions-delete'));
    expect(h.onDelete).toHaveBeenCalledWith(account);
  });

  it('shows unarchive and hides delete for an archived account', async () => {
    const user = userEvent.setup();
    const account = { id: 'a1', active: false };
    const h = setup({ deleteMode: true, account });
    await openMenu(user);
    expect(screen.queryByTestId('edit-account-more-actions-archive')).not.toBeInTheDocument();
    expect(screen.queryByTestId('edit-account-more-actions-delete')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('edit-account-more-actions-unarchive'));
    expect(h.onArchive).toHaveBeenCalledWith(account);
  });
});
