// @covers tools/app-shell/src/pages/custom-fields/CustomFieldDialog.jsx
import { vi, describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const ui = vi.hoisted(() => (key) => key);
vi.mock('@/i18n', () => ({ useUI: () => ui }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CustomFieldDialog from '../CustomFieldDialog.jsx';

const onSubmit = vi.fn();
const onCancel = vi.fn();

function renderDialog(props = {}) {
  return render(<CustomFieldDialog open onSubmit={onSubmit} onCancel={onCancel} {...props} />);
}

describe('CustomFieldDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('requires a name before submitting', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('customFieldsNameRequired')).toBeInTheDocument();
  });

  it('submits the trimmed name with the chosen type and no options for a non list type', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByTestId('CustomFieldDialog__name'), '  Serie ');
    await user.click(screen.getByTestId('CustomFieldDialog__type-N'));
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Serie', dataType: 'N', mandatory: false, options: [] });
  });

  it('submits the Mandatory switch and explains that existing records are not filled in (ETP-6693)', async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(screen.getByTestId('CustomFieldDialog__mandatoryHint')).toHaveTextContent('customFieldsMandatoryHint');
    expect(screen.getByTestId('CustomFieldDialog__mandatory')).toHaveAttribute('aria-describedby', 'custom-field-mandatory-hint');
    await user.type(screen.getByTestId('CustomFieldDialog__name'), 'Zona');
    await user.click(screen.getByTestId('CustomFieldDialog__mandatory'));
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Zona', dataType: 'T', mandatory: true, options: [] });
  });

  it('opens an existing mandatory field with the switch on and can turn it off (ETP-6693)', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'F1', name: 'Zona', dataType: 'T', mandatory: true, valueCount: 3 } });
    expect(screen.getByTestId('CustomFieldDialog__mandatory')).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('CustomFieldDialog__mandatory'));
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Zona', dataType: 'T', mandatory: false, options: [] });
  });

  it('blocks a list without options and says so', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByTestId('CustomFieldDialog__name'), 'Color');
    await user.click(screen.getByTestId('CustomFieldDialog__type-L'));
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('customFieldsOptionsRequired')).toBeInTheDocument();
  });

  it('submits a list with its filled options in order, dropping blank rows', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByTestId('CustomFieldDialog__name'), 'Color');
    await user.click(screen.getByTestId('CustomFieldDialog__type-L'));
    await user.type(screen.getAllByTestId('CustomFieldDialog__option')[0], 'Red{Enter}');
    await user.type(screen.getAllByTestId('CustomFieldDialog__option')[1], '   {Enter}');
    await user.type(screen.getAllByTestId('CustomFieldDialog__option')[2], ' Blue ');
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Color', dataType: 'L', mandatory: false, options: [{ id: undefined, name: 'Red' }, { id: undefined, name: 'Blue' }],
    });
  });

  it('keeps the id of an existing option and lets the user reorder it', async () => {
    const user = userEvent.setup();
    renderDialog({
      field: { id: 'F1', name: 'Color', dataType: 'L', valueCount: 0 },
      initialOptions: [{ id: 'o1', name: 'Red' }, { id: 'o2', name: 'Blue' }],
    });
    await user.click(screen.getAllByTestId('CustomFieldDialog__optionDown')[0]);
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Color', dataType: 'L', mandatory: false, options: [{ id: 'o2', name: 'Blue' }, { id: 'o1', name: 'Red' }],
    });
  });

  it('locks the other type cards and shows the plural hint when the field has values', () => {
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T', valueCount: 3 } });
    expect(screen.getByTestId('CustomFieldDialog__type-T')).toBeEnabled();
    expect(screen.getByTestId('CustomFieldDialog__type-N')).toBeDisabled();
    expect(screen.getByTestId('CustomFieldDialog__type-L')).toBeDisabled();
    expect(screen.getByTestId('CustomFieldDialog__typeLocked')).toHaveTextContent('customFieldsTypeLockedHint');
    expect(screen.getByTestId('CustomFieldDialog__typeLocked')).not.toHaveTextContent('customFieldsTypeLockedHintOne');
  });

  it('shows the singular hint for exactly one value', () => {
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T', valueCount: 1 } });
    expect(screen.getByTestId('CustomFieldDialog__typeLocked')).toHaveTextContent('customFieldsTypeLockedHintOne');
  });

  it.each([[0], [null], [undefined]])('keeps the type cards open when valueCount is %p', (valueCount) => {
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T', valueCount } });
    expect(screen.getByTestId('CustomFieldDialog__type-N')).toBeEnabled();
    expect(screen.queryByTestId('CustomFieldDialog__typeLocked')).not.toBeInTheDocument();
  });

  it('shows no code field for a new field or one without a search key', () => {
    renderDialog();
    expect(screen.queryByTestId('CustomFieldDialog__code')).not.toBeInTheDocument();
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T', searchKey: '' } });
    expect(screen.queryByTestId('CustomFieldDialog__code')).not.toBeInTheDocument();
    expect(screen.queryByTestId('CustomFieldDialog__copyCode')).not.toBeInTheDocument();
  });

  it('shows the code of an existing field read-only, with its hint, and never submits it', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'F1', name: 'Zona', dataType: 'T', searchKey: 'CF_ZONA' } });
    const code = screen.getByTestId('CustomFieldDialog__code');
    expect(code).toHaveValue('CF_ZONA');
    expect(code).toHaveAttribute('readonly');
    expect(screen.getByLabelText('customFieldsCode')).toBe(code);
    expect(screen.getByText('customFieldsCodeHint')).toBeInTheDocument();
    await user.type(code, 'X');
    expect(code).toHaveValue('CF_ZONA');
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Zona', dataType: 'T', mandatory: false, options: [] });
  });

  it('copies the code to the clipboard with the copy button', async () => {
    const user = userEvent.setup();
    // userEvent.setup() installs its own clipboard stub: replace it after setup().
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
    renderDialog({ field: { id: 'F1', name: 'Zona', dataType: 'T', searchKey: 'CF_ZONA' } });
    await user.click(screen.getByTestId('CustomFieldDialog__copyCode'));
    expect(writeText).toHaveBeenCalledWith('CF_ZONA');
  });

  it('shows the backend refusal in an alert', () => {
    renderDialog({ error: 'Cannot change the type' });
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot change the type');
  });

  it('does not submit while saving or while the options load', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'L' }, optionsLoading: true });
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeDisabled();
    await user.click(screen.getByTestId('CustomFieldDialog__submit'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('cancels through the cancel button', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByTestId('CustomFieldDialog__cancel'));
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the options load error for a list, blocks Save and calls onRetryOptions on retry', async () => {
    const user = userEvent.setup();
    const onRetryOptions = vi.fn();
    renderDialog({
      field: { id: 'F1', name: 'Color', dataType: 'L' }, optionsError: 'Options down', onRetryOptions,
    });
    expect(screen.getByTestId('CustomFieldDialog__optionsError')).toHaveTextContent('Options down');
    expect(screen.queryByTestId('CustomFieldDialog__option')).not.toBeInTheDocument();
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeDisabled();
    await user.click(screen.getByTestId('CustomFieldDialog__optionsRetry'));
    expect(onRetryOptions).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('does not block Save for a non list field when optionsError is set', () => {
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T' }, optionsError: 'stale' });
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeEnabled();
  });

  it('is one tab stop: only the checked type card is focusable and the arrow keys move the choice', async () => {
    const user = userEvent.setup();
    renderDialog();
    const card = type => screen.getByTestId(`CustomFieldDialog__type-${type}`);
    expect(['T', 'N', 'D', 'L'].map(type => card(type).tabIndex)).toEqual([0, -1, -1, -1]);
    card('T').focus();
    await user.keyboard('{ArrowRight}');
    expect(card('N')).toHaveAttribute('aria-checked', 'true');
    expect(card('N')).toHaveFocus();
    expect(card('N').tabIndex).toBe(0);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(card('L')).toHaveAttribute('aria-checked', 'true');
    await user.keyboard('{Home}');
    expect(card('T')).toHaveAttribute('aria-checked', 'true');
    expect(card('T')).toHaveFocus();
  });

  it('only blocks Save on loading options when the field is saved as a list', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T' }, optionsLoading: true });
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeEnabled();
    await user.click(screen.getByTestId('CustomFieldDialog__type-L'));
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeDisabled();
  });

  it('blocks Save and offers Retry when a non list field switches to a list whose options failed to load', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'F1', name: 'A', dataType: 'T' }, optionsError: 'Options down', onRetryOptions: vi.fn() });
    await user.click(screen.getByTestId('CustomFieldDialog__type-L'));
    expect(screen.getByTestId('CustomFieldDialog__optionsRetry')).toBeInTheDocument();
    expect(screen.getByTestId('CustomFieldDialog__submit')).toBeDisabled();
  });

  it('keeps the arrow keys on the checked card when the type is locked', async () => {
    const user = userEvent.setup();
    renderDialog({ field: { id: 'f1', name: 'Peso', dataType: 'N', valueCount: 2 } });
    const card = screen.getByTestId('CustomFieldDialog__type-N');
    card.focus();
    await user.keyboard('{ArrowRight}');
    expect(card).toHaveAttribute('aria-checked', 'true');
    expect(card).toHaveFocus();
  });
});
