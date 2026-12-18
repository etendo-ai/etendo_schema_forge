// @covers tools/app-shell/src/pages/CustomFieldsSettingsPage.jsx
import { vi, describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const ui = vi.hoisted(() => (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key));
vi.mock('@/i18n', () => ({ useUI: () => ui, useMenuLabel: () => ui }));

const authState = vi.hoisted(() => ({ value: null }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => authState.value }));

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => apiFetch }));
vi.mock('@/components/layout/PageMetaContext', () => ({ useSetPageMeta: () => {} }));
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/observability.js', () => ({ track }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Radix menus do not open under jsdom pointer events; render the items inline.
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }) => <>{children}</>,
  DropdownMenuContent: ({ children }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onClick, ...rest }) => (
    <button type="button" role="menuitem" onClick={onClick} data-testid={rest['data-testid']}>{children}</button>
  ),
}));

// The page talks to the backend only through this module; its pure helpers stay real.
vi.mock('../custom-fields/customFieldsApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  listTargets: vi.fn(),
  listFields: vi.fn(),
  listOptions: vi.fn(),
  createField: vi.fn(),
  updateField: vi.fn(),
  deleteField: vi.fn(),
  saveOptions: vi.fn(),
  swapOrder: vi.fn(),
}));

// The tab rule reads the generated contracts; the page tests use made-up windows, so every one passes here
// (the rule itself: customFieldWindows.vitest.js).
vi.mock('../custom-fields/customFieldWindows.js', () => ({ keepTargetsWithTab: vi.fn(async targets => targets) }));

import CustomFieldsSettingsPage, { canManageCustomFields } from '../CustomFieldsSettingsPage.jsx';
import {
  createField, deleteField, listFields, listOptions, listTargets, saveOptions, swapOrder, updateField,
} from '../custom-fields/customFieldsApi.js';
import { toast } from 'sonner';

const ADMIN = { customFields: true, isAdminOrClientAdmin: true };
const TARGETS = [
  { spec: 'sales-order', specId: 'S1', label: 'Sales Order' },
  { spec: 'not-in-sidebar', specId: 'S2', label: 'Odd Window' },
];
const field = (over) => ({
  id: 'f1', name: 'Serie', searchKey: 'CF_1', dataType: 'T', active: true, sequenceNumber: 10,
  specId: 'S1', updated: 'u', valueCount: 0, ...over,
});

let fields;

function setup(capabilities = ADMIN) {
  authState.value = { capabilities };
  return userEvent.setup();
}

async function renderLoaded(rows = [field()], capabilities = ADMIN) {
  fields = rows;
  const user = setup(capabilities);
  render(<CustomFieldsSettingsPage />);
  await waitFor(() => expect(screen.queryByTestId('CustomFieldsSettingsPage__loading')).not.toBeInTheDocument());
  return user;
}

describe('CustomFieldsSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fields = [];
    listTargets.mockResolvedValue(TARGETS);
    listFields.mockImplementation(async () => fields);
    listOptions.mockResolvedValue([]);
    [createField, updateField, deleteField, saveOptions, swapOrder].forEach(fn => fn.mockResolvedValue(undefined));
  });

  describe('gate', () => {
    it('shows a skeleton and sends no request while capabilities are not loaded', () => {
      authState.value = { capabilities: null };
      render(<CustomFieldsSettingsPage />);
      expect(screen.getByTestId('CustomFieldsSettingsPage__pending')).toBeInTheDocument();
      expect(listTargets).not.toHaveBeenCalled();
      expect(listFields).not.toHaveBeenCalled();
      expect(apiFetch).not.toHaveBeenCalled();
    });

    it.each([
      ['the flag is off', { customFields: false, isAdminOrClientAdmin: true }],
      ['the user is not an administrator', { customFields: true, isAdminOrClientAdmin: false }],
      ['both are missing', {}],
    ])('shows the no-access card and sends no request when %s', (_label, caps) => {
      authState.value = { capabilities: caps };
      render(<CustomFieldsSettingsPage />);
      expect(screen.getByTestId('CustomFieldsSettingsPage__noAccess')).toBeInTheDocument();
      expect(screen.getByText('customFieldsNoAccessTitle')).toBeInTheDocument();
      expect(listTargets).not.toHaveBeenCalled();
      expect(listFields).not.toHaveBeenCalled();
    });

    it('canManageCustomFields needs both capabilities strictly true', () => {
      expect(canManageCustomFields(ADMIN)).toBe(true);
      expect(canManageCustomFields({ customFields: 'true', isAdminOrClientAdmin: true })).toBe(false);
      expect(canManageCustomFields(null)).toBe(false);
    });
  });

  describe('window list', () => {
    it('lists the windows, the unlisted one under the other group, and selects the first', async () => {
      await renderLoaded();
      expect(screen.getByTestId('CustomFieldsSettingsPage__window-sales-order')).toHaveAttribute('aria-current', 'page');
      expect(screen.getByTestId('CustomFieldsSettingsPage__window-not-in-sidebar')).toBeInTheDocument();
      expect(screen.getByText('customFieldsOtherWindows')).toBeInTheDocument();
    });

    it('shows the empty state with a create-first button for a window without fields', async () => {
      const user = await renderLoaded([]);
      expect(screen.getByTestId('CustomFieldsSettingsPage__empty')).toBeInTheDocument();
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__createFirst'));
      expect(await screen.findByTestId('CustomFieldDialog')).toBeInTheDocument();
    });

    it('shows the load error with a retry that reloads', async () => {
      listTargets.mockRejectedValueOnce(new Error('Backend down'));
      const user = setup();
      render(<CustomFieldsSettingsPage />);
      expect(await screen.findByText('Backend down')).toBeInTheDocument();
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__retry'));
      expect(await screen.findByTestId('CustomFieldsSettingsPage__windows')).toBeInTheDocument();
      expect(listTargets).toHaveBeenCalledTimes(2);
    });
  });

  describe('valueCount', () => {
    it('with values: no Eliminar in the menu, the value count is shown', async () => {
      await renderLoaded([field({ valueCount: 4 })]);
      expect(screen.queryByTestId('CustomFieldsSettingsPage__delete')).not.toBeInTheDocument();
      expect(screen.getByTestId('CustomFieldsSettingsPage__deactivate')).toBeInTheDocument();
      expect(screen.getByTestId('CustomFieldsSettingsPage__valueCount')).toHaveTextContent('customFieldsValueCount');
    });

    it('with exactly one value: singular count copy and still no delete', async () => {
      await renderLoaded([field({ valueCount: 1 })]);
      expect(screen.getByTestId('CustomFieldsSettingsPage__valueCount')).toHaveTextContent('customFieldsValueCountOne');
      expect(screen.queryByTestId('CustomFieldsSettingsPage__delete')).not.toBeInTheDocument();
    });

    it('with values: editing locks the type cards with the plural hint', async () => {
      const user = await renderLoaded([field({ valueCount: 3 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      expect(await screen.findByTestId('CustomFieldDialog__type-N')).toBeDisabled();
      expect(screen.getByTestId('CustomFieldDialog__typeLocked')).toHaveTextContent('customFieldsTypeLockedHint');
    });

    it('with one value: the lock hint is the singular one', async () => {
      const user = await renderLoaded([field({ valueCount: 1 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      expect(await screen.findByTestId('CustomFieldDialog__typeLocked')).toHaveTextContent('customFieldsTypeLockedHintOne');
    });

    it('with zero values: a plain delete confirmation with no deactivate alternative', async () => {
      const user = await renderLoaded([field({ valueCount: 0 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__delete'));
      expect(await screen.findByText('customFieldsDeleteEmptyDescription')).toBeInTheDocument();
      expect(screen.queryByTestId('CustomFieldsSettingsPage__deactivateInstead')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'delete' }));
      await waitFor(() => expect(deleteField).toHaveBeenCalledWith(apiFetch, ui, expect.objectContaining({ id: 'f1' })));
      expect(toast.success).toHaveBeenCalledWith('customFieldsDeleted');
    });

    it('absent: the warning dialog offers to deactivate instead', async () => {
      const user = await renderLoaded([field({ valueCount: null })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__delete'));
      expect(await screen.findByText('customFieldsDeleteDescription')).toBeInTheDocument();
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__deactivateInstead'));
      await waitFor(() => expect(updateField).toHaveBeenCalledWith(
        apiFetch, ui, expect.objectContaining({ id: 'f1' }), { active: false },
      ));
      expect(deleteField).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith('customFieldsDeactivated');
    });

    it('absent on an inactive field: the warning has no deactivate alternative', async () => {
      const user = await renderLoaded([field({ valueCount: null, active: false })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__delete'));
      expect(await screen.findByText('customFieldsDeleteDescription')).toBeInTheDocument();
      expect(screen.queryByTestId('CustomFieldsSettingsPage__deactivateInstead')).not.toBeInTheDocument();
    });
  });

  it('marks the mandatory fields in the list and only those (ETP-6693)', async () => {
    await renderLoaded([field({ id: 'f1', name: 'Zona', mandatory: true }), field({ id: 'f2', name: 'Serie', sequenceNumber: 20 })]);
    const badges = screen.getAllByTestId('CustomFieldsSettingsPage__mandatory');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('customFieldsMandatory');
  });

  describe('deactivate and reactivate', () => {
    it('confirms before deactivating', async () => {
      const user = await renderLoaded();
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__deactivate'));
      await user.click(await screen.findByRole('button', { name: 'customFieldsDeactivate' }));
      await waitFor(() => expect(updateField).toHaveBeenCalledWith(
        apiFetch, ui, expect.objectContaining({ id: 'f1' }), { active: false },
      ));
    });

    it('reactivates an inactive field from its row button without confirmation', async () => {
      const user = await renderLoaded([field({ active: false })]);
      expect(screen.getByTestId('CustomFieldsSettingsPage__inactive')).toBeInTheDocument();
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__reactivate'));
      await waitFor(() => expect(updateField).toHaveBeenCalledWith(
        apiFetch, ui, expect.objectContaining({ id: 'f1' }), { active: true },
      ));
      expect(toast.success).toHaveBeenCalledWith('customFieldsReactivated');
    });

    it('toasts the backend refusal of a write', async () => {
      updateField.mockRejectedValueOnce(new Error('Refused by backend'));
      const user = await renderLoaded([field({ active: false })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__reactivate'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        'customFieldsSaveFailed', { description: 'Refused by backend' },
      ));
    });
  });

  describe('create and edit', () => {
    it('creates a field in the selected window after the last one', async () => {
      const user = await renderLoaded([field({ sequenceNumber: 30 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__create'));
      await user.type(await screen.findByTestId('CustomFieldDialog__name'), 'Peso');
      await user.click(screen.getByTestId('CustomFieldDialog__type-N'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(createField).toHaveBeenCalledWith(apiFetch, ui, {
        specId: 'S1', name: 'Peso', dataType: 'N', sequenceNumber: 40, options: [], mandatory: false,
      }));
      expect(toast.success).toHaveBeenCalledWith(ui('customFieldsCreated', { name: 'Peso' }));
    });

    // ETP-6592 (KR3.2 usage): operation, window and data type only, never the field name.
    it('tracks custom_field_definition_saved on a create, without the name', async () => {
      const user = await renderLoaded([field({ sequenceNumber: 30 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__create'));
      await user.type(await screen.findByTestId('CustomFieldDialog__name'), 'Peso');
      await user.click(screen.getByTestId('CustomFieldDialog__type-N'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(track).toHaveBeenCalledWith('custom_field_definition_saved', {
        operation: 'create', specName: 'sales-order', type: 'N',
      }));
    });

    it('a tracker that throws does not turn a successful create into an error', async () => {
      track.mockImplementation(() => { throw new Error('tracker down'); });
      const user = await renderLoaded([field({ sequenceNumber: 30 })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__create'));
      await user.type(await screen.findByTestId('CustomFieldDialog__name'), 'Peso');
      await user.click(screen.getByTestId('CustomFieldDialog__type-N'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(screen.queryByTestId('CustomFieldDialog')).not.toBeInTheDocument());
      expect(track).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith(ui('customFieldsCreated', { name: 'Peso' }));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      track.mockReset();
    });

    it('shows a backend 422 message in the dialog, keeps it open and does not toast it as success', async () => {
      updateField.mockRejectedValueOnce(Object.assign(new Error('Type is locked: values exist'), { status: 422 }));
      const user = await renderLoaded([field({ valueCount: null })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.click(await screen.findByTestId('CustomFieldDialog__type-N'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      expect(await screen.findByRole('alert')).toHaveTextContent('Type is locked: values exist');
      expect(screen.getByTestId('CustomFieldDialog')).toBeInTheDocument();
      expect(toast.success).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalled();
    });

    it('edits only the changed properties and loads then saves the options of a list', async () => {
      listOptions.mockResolvedValue([{ id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 }]);
      const user = await renderLoaded([field({ dataType: 'L', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      const option = await screen.findByDisplayValue('Red');
      await user.clear(option);
      await user.type(option, 'Crimson');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(saveOptions).toHaveBeenCalledWith(
        apiFetch, ui, 'f1', [expect.objectContaining({ id: 'o1' })], [{ id: 'o1', name: 'Crimson' }],
      ));
      expect(updateField).not.toHaveBeenCalled();
    });

    it('turns a list mandatory only after saving its options (ETP-6693)', async () => {
      listOptions.mockResolvedValue([{ id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 }]);
      const order = [];
      saveOptions.mockImplementation(async () => { order.push('options'); });
      updateField.mockImplementation(async (_f, _u, target, changes) => {
        order.push(`update ${JSON.stringify(changes)}`);
        return { ...target, updated: 'u2' };
      });
      const user = await renderLoaded([field({ dataType: 'L', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await screen.findByDisplayValue('Red');
      await user.click(screen.getByTestId('CustomFieldDialog__mandatory'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(order).toEqual(['options', 'update {"mandatory":true}']));
    });

    async function convertMandatoryTextToList() {
      const user = await renderLoaded([field({ mandatory: true })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.click(await screen.findByTestId('CustomFieldDialog__type-L'));
      await user.type((await screen.findAllByTestId('CustomFieldDialog__option'))[0], 'Red');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    }

    it('restores a mandatory field turned into a list when its options fail (ETP-6693)', async () => {
      saveOptions.mockRejectedValue(new Error('Bad option'));
      updateField.mockImplementation(async (_f, _u, target) => ({ ...target, updated: 'u2' }));
      await convertMandatoryTextToList();
      await waitFor(() => expect(updateField).toHaveBeenCalledTimes(2));
      expect(updateField.mock.calls[0][3]).toEqual({ dataType: 'L', mandatory: false });
      expect(updateField.mock.calls[1][2]).toMatchObject({ id: 'f1', updated: 'u2' });
      expect(updateField.mock.calls[1][3]).toEqual({ dataType: 'T', mandatory: true });
      expect(toast.error).not.toHaveBeenCalledWith(ui('customFieldsMandatoryCleared', { name: 'Serie' }), expect.anything());
    });

    it('says the field is no longer mandatory when that restore fails too (ETP-6693)', async () => {
      saveOptions.mockRejectedValue(new Error('Bad option'));
      updateField.mockResolvedValueOnce({ updated: 'u2' }).mockRejectedValueOnce(new Error('cannot restore'));
      await convertMandatoryTextToList();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        ui('customFieldsMandatoryCleared', { name: 'Serie' }), { description: 'Bad option' },
      ));
    });

    it('turns a non list field mandatory or optional in the same update as its other changes (ETP-6693)', async () => {
      const user = await renderLoaded([field({ mandatory: true })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.click(await screen.findByTestId('CustomFieldDialog__mandatory'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(updateField).toHaveBeenCalledWith(
        apiFetch, ui, expect.objectContaining({ id: 'f1' }), { mandatory: false },
      ));
      expect(updateField).toHaveBeenCalledTimes(1);
    });

    it('loads the stored options of a non list field so switching back to a list diffs against them', async () => {
      // A field that was a list and became text still holds its options in the backend (QA BUG-1).
      listOptions.mockResolvedValue([{ id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 }]);
      const user = await renderLoaded([field({ dataType: 'T', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.click(await screen.findByTestId('CustomFieldDialog__type-L'));
      expect(await screen.findByDisplayValue('Red')).toBeInTheDocument();
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(saveOptions).toHaveBeenCalledWith(
        apiFetch, ui, 'f1', [expect.objectContaining({ id: 'o1', value: 'RED' })], [{ id: 'o1', name: 'Red' }],
      ));
    });

    it('does not create a list without options', async () => {
      const user = await renderLoaded([]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__createFirst'));
      await user.type(await screen.findByTestId('CustomFieldDialog__name'), 'Color');
      await user.click(screen.getByTestId('CustomFieldDialog__type-L'));
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      expect(createField).not.toHaveBeenCalled();
      expect(screen.getByText('customFieldsOptionsRequired')).toBeInTheDocument();
    });
  });

  describe('order', () => {
    it('disables the first up and the last down arrows and swaps with the neighbour', async () => {
      const user = await renderLoaded([
        field({ id: 'a', name: 'A', sequenceNumber: 10 }), field({ id: 'b', name: 'B', sequenceNumber: 20 }),
      ]);
      const [first, second] = screen.getAllByTestId('CustomFieldsSettingsPage__field');
      expect(within(first).getByTestId('CustomFieldsSettingsPage__moveUp')).toBeDisabled();
      expect(within(second).getByTestId('CustomFieldsSettingsPage__moveDown')).toBeDisabled();
      await user.click(within(first).getByTestId('CustomFieldsSettingsPage__moveDown'));
      await waitFor(() => expect(swapOrder).toHaveBeenCalledWith(
        apiFetch, ui, expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' }),
      ));
    });
  });
  describe('recovery and edge cases', () => {
    it('shows the options load failure with a retry, keeps Save disabled, and retry reloads the options', async () => {
      listOptions.mockRejectedValueOnce(new Error('Options down'));
      listOptions.mockResolvedValueOnce([{ id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 }]);
      const user = await renderLoaded([field({ dataType: 'L', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      expect(await screen.findByTestId('CustomFieldDialog__optionsError')).toHaveTextContent('Options down');
      expect(screen.getByTestId('CustomFieldDialog__submit')).toBeDisabled();
      await user.click(screen.getByTestId('CustomFieldDialog__optionsRetry'));
      expect(await screen.findByDisplayValue('Red')).toBeInTheDocument();
      expect(screen.queryByTestId('CustomFieldDialog__optionsError')).not.toBeInTheDocument();
      expect(screen.getByTestId('CustomFieldDialog__submit')).toBeEnabled();
      expect(listOptions).toHaveBeenCalledTimes(2);
    });

    it('after a failed edit save keeps the error, reloads and resets the dialog to the backend state', async () => {
      listOptions.mockResolvedValueOnce([{ id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 }]);
      listOptions.mockResolvedValueOnce([
        { id: 'o1', value: 'RED', name: 'Red', sequenceNumber: 10 },
        { id: 'o2', value: 'BLUE', name: 'Blue', sequenceNumber: 20 },
      ]);
      saveOptions.mockRejectedValueOnce(new Error('Option in use'));
      const user = await renderLoaded([field({ dataType: 'L', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      const option = await screen.findByDisplayValue('Red');
      await user.type(option, 'dish');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      expect(await screen.findByDisplayValue('Blue')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Red')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Option in use');
      expect(listFields).toHaveBeenCalledTimes(2);
      expect(listOptions).toHaveBeenCalledTimes(2);
    });

    it('closes the dialog after a failed save when the field no longer exists', async () => {
      updateField.mockImplementationOnce(async () => {
        fields = [];
        throw new Error('Gone');
      });
      const user = await renderLoaded([field({ valueCount: null })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.clear(await screen.findByTestId('CustomFieldDialog__name'));
      await user.type(screen.getByTestId('CustomFieldDialog__name'), 'Renamed');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(screen.queryByTestId('CustomFieldDialog')).not.toBeInTheDocument());
      expect(toast.error).toHaveBeenCalledWith(ui('customFieldsSaveFailed'), { description: 'Gone' });
    });

    it('closes the dialog and toasts the save error when the reload after a failed save fails too', async () => {
      updateField.mockRejectedValueOnce(new Error('Save refused'));
      const user = await renderLoaded([field({ valueCount: null })]);
      listFields.mockRejectedValueOnce(new Error('Reload down'));
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.clear(await screen.findByTestId('CustomFieldDialog__name'));
      await user.type(screen.getByTestId('CustomFieldDialog__name'), 'Renamed');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(screen.queryByTestId('CustomFieldDialog')).not.toBeInTheDocument());
      expect(toast.error).toHaveBeenCalledWith(ui('customFieldsSaveFailed'), { description: 'Save refused' });
    });

    it('ignores the options response of a dialog that was closed and reopened', async () => {
      let resolveFirst;
      listOptions.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
      listOptions.mockResolvedValueOnce([{ id: 'o2', value: 'NEW', name: 'Fresh', sequenceNumber: 10 }]);
      const user = await renderLoaded([field({ dataType: 'L', name: 'Color' })]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      await user.click(await screen.findByTestId('CustomFieldDialog__cancel'));
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__edit'));
      expect(await screen.findByDisplayValue('Fresh')).toBeInTheDocument();
      resolveFirst([{ id: 'o1', value: 'OLD', name: 'Stale', sequenceNumber: 10 }]);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(screen.queryByDisplayValue('Stale')).not.toBeInTheDocument();
      expect(screen.getByDisplayValue('Fresh')).toBeInTheDocument();
    });

    it('toasts a partially created field with its name and the refusal', async () => {
      createField.mockRejectedValueOnce(Object.assign(new Error('Option refused'), { partialCreate: true }));
      const user = await renderLoaded([]);
      await user.click(screen.getByTestId('CustomFieldsSettingsPage__createFirst'));
      await user.type(await screen.findByTestId('CustomFieldDialog__name'), 'Color');
      await user.click(screen.getByTestId('CustomFieldDialog__submit'));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
        ui('customFieldsPartiallyCreated', { name: 'Color' }), { description: 'Option refused' },
      ));
    });

    it('names an unknown data type instead of printing the raw code', async () => {
      await renderLoaded([field({ dataType: 'Z' })]);
      expect(screen.getByText(ui('customFieldsTypeUnknown', { type: 'Z' }))).toBeInTheDocument();
    });
  });
});
