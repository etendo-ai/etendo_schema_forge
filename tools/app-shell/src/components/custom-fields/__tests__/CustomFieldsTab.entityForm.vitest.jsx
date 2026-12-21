// @covers tools/app-shell/src/components/custom-fields/CustomFieldsTab.jsx
// @covers tools/app-shell/src/components/custom-fields/customFieldsRecord.js
//
// CustomFieldsTab with the REAL EntityForm and the REAL unsaved-changes guard (CustomFieldsTab.vitest.jsx stubs
// both): per-type inputs, the wire payload they produce, and the navigation guard registration.
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockApiFetch = vi.fn();
vi.mock('@/auth/useApiFetch.js', () => ({ useApiFetch: () => mockApiFetch }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The menu dictionary knows "Products": a user-defined option label must never go through it.
vi.mock('@/i18n', () => {
  const ui = (k) => k;
  const menu = (k) => (k === 'Products' ? 'Productos' : k);
  return {
    useUI: () => ui, useLabel: () => ui, useMenuLabel: () => menu,
    useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
  };
});
vi.mock('@/lib/backendErrors.js', () => ({
  extractBackendErrorCode: () => null, extractBackendMessageKeys: () => undefined, hasMappedMessageKey: () => false,
  isDuplicateConflict: () => false, translateBackendErrorBody: (body, ui, fallback) => body?.error?.message ?? fallback,
}));
vi.mock('@/lib/selectorCatalog.js', () => ({ getCatalogOptions: () => [] }));

import CustomFieldsTab from '../CustomFieldsTab.jsx';
import { CUSTOM_FIELD_TEXT_MAX_LENGTH } from '../customFieldsRecord.js';
import {
  resetUnsavedChangesForTests, hasUnsavedChanges, canSaveUnsavedChanges,
  requestNavigation, subscribeNavigationPrompt, savePendingNavigation,
} from '@/lib/unsavedChanges.js';

// ETP-6747: the wire shape of the record's own window (`attrValues=true`, com.etendoerp.go CustomFieldValuesPayload).
const wire = ({ id, spec, editable, definitions, _attributes }) => ({
  response: {
    status: 0,
    customFields: { spec, definitions },
    data: [{
      id, updated: 'upd', _customFieldsVersion: 'ver', _customFieldsEditable: editable,
      _customFields: Object.fromEntries(Object.entries(_attributes).map(([key, { value }]) => [key, value])),
    }],
  },
});
const ok = (record) => ({ ok: true, status: 200, json: async () => wire(record) });
const DEFS = [
  { id: 'T1', name: 'Reference', dataType: 'T', sequenceNumber: 10 },
  { id: 'N1', name: 'Quantity', dataType: 'N', sequenceNumber: 20 },
  { id: 'D1', name: 'Due date', dataType: 'D', sequenceNumber: 30 },
  {
    id: 'L1', name: 'Kind', dataType: 'L', sequenceNumber: 40,
    options: [{ value: 'P', label: 'Products' }, { value: 'S', label: 'Services' }],
  },
];
const record = (overrides = {}) => ({ id: 'R1', spec: 'sales-order', editable: true, definitions: DEFS, _attributes: {}, ...overrides });
const props = (extra = {}) => ({ recordId: 'R1', data: { id: 'R1' }, spec: 'sales-order', entity: 'header', ...extra });
const writeBody = () => JSON.parse(mockApiFetch.mock.calls.find(([, options]) => options?.method === 'PATCH')[1].body);

describe('CustomFieldsTab with the real EntityForm (ETP-6590)', () => {
  const originalTz = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'America/Argentina/Buenos_Aires'; });
  afterAll(() => { process.env.TZ = originalTz; });
  beforeEach(() => { mockApiFetch.mockReset(); resetUnsavedChangesForTests(); });

  describe('number (N)', () => {
    it('accepts an es_ES comma entry and posts it as a JSON number', async () => {
      const user = userEvent.setup();
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-N1');
      await user.type(input, '1234,56');
      expect(input).toHaveValue('1234,56');
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { N1: { value: 1234.56 } } })));
      await user.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()).toEqual({ updated: 'upd', _customFieldsVersion: 'ver', _customFields: { N1: 1234.56 } });
      expect(typeof writeBody()._customFields.N1).toBe('number');
    });

    it('shows a stored decimal in the localized plain form while read-only (comma, no raw dot)', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false, _attributes: { N1: { value: 12.5 } } })));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-N1');
      expect(input).toBeDisabled();
      expect(input.value).toBe('12,5');
    });

    it('shows a stored number in the editable input with the comma decimal', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { N1: { value: 12.5 } } })));
      render(<CustomFieldsTab {...props()} />);
      expect((await screen.findByTestId('field-N1')).value).toBe('12,5');
    });
  });

  describe('date (D)', () => {
    it('does not shift the day of a yyyy-MM-ddTHH:mm stored value under a negative UTC offset', async () => {
      expect(new Date(2026, 7, 10).getTimezoneOffset()).toBeGreaterThan(0);
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false, _attributes: { D1: { value: '2026-08-10T00:00' } } })));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-D1');
      expect(input.value).toBe('10/08/2026');
    });

    it('posts a changed date as yyyy-MM-dd', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { D1: { value: '2026-08-10T00:00' } } })));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-D1');
      const user = userEvent.setup();
      await user.clear(input);
      await user.type(input, '11/08/2026');
      await user.tab();
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      await user.click(await screen.findByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ D1: '2026-08-11' });
    });
  });

  describe('list (L)', () => {
    async function openList() {
      const user = userEvent.setup();
      render(<CustomFieldsTab {...props()} />);
      // A committed value shows as a chip, an empty list as a combobox input.
      const trigger = await screen.findByTestId(/^field-L1(-chip)?$/);
      await user.click(trigger);
      return { user, listbox: await screen.findByTestId('options-L1') };
    }

    it('opens on the committed value, marked selected', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { L1: { value: 'S' } } })));
      const { listbox } = await openList();
      expect(within(listbox).getByTestId('option-L1-S')).toHaveAttribute('aria-selected', 'true');
      expect(within(listbox).getByTestId('option-L1-P')).toHaveAttribute('aria-selected', 'false');
    });

    it('does not translate an option label that equals a menu label', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { listbox } = await openList();
      expect(within(listbox).getByTestId('option-L1-P')).toHaveTextContent('Products');
      expect(within(listbox).queryByText('Productos')).toBeNull();
    });

    it('offers a clear option that posts null for the list', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { L1: { value: 'S' } } })));
      const { user, listbox } = await openList();
      await user.click(within(listbox).getByTestId('option-L1-__empty__'));
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      await user.click(await screen.findByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ L1: null });
    });

    it('picking an option posts its key', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      const { user, listbox } = await openList();
      await user.click(within(listbox).getByTestId('option-L1-S'));
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { L1: { value: 'S' } } })));
      await user.click(await screen.findByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ L1: 'S' });
    });
  });

  describe('text (T)', () => {
    it('a whitespace-only entry over a stored value posts null', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'abc' } } })));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('field-T1'), { target: { value: '   ' } });
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(2));
      expect(writeBody()._customFields).toEqual({ T1: null });
    });

    it('shows a field refusal under its input and none under the others', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('field-T1'), { target: { value: 'x' } });
      mockApiFetch.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: { message: 'Too long', field: 'T1' } }) });
      fireEvent.click(screen.getByTestId('custom-fields-save'));
      expect(await screen.findByText('Too long')).toBeTruthy();
      expect(screen.getAllByText('Too long')).toHaveLength(1);
    });
  });

  // ETP-6747: a text over the value column answered a raw 500; the input now stops at the column's length.
  describe('text length limit (T)', () => {
    it('caps only the text input at the value column length', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      expect(await screen.findByTestId('field-T1')).toHaveAttribute('maxLength', String(CUSTOM_FIELD_TEXT_MAX_LENGTH));
      expect(screen.getByTestId('field-N1')).not.toHaveAttribute('maxLength');
    });

    it('stops typing at the limit and says so for that field only', async () => {
      const user = userEvent.setup();
      const almost = 'x'.repeat(CUSTOM_FIELD_TEXT_MAX_LENGTH - 1);
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: almost } } })));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-T1');
      expect(screen.queryByTestId('custom-fields-at-limit-T1')).toBeNull();
      await user.type(input, 'abc');
      expect(input.value).toHaveLength(CUSTOM_FIELD_TEXT_MAX_LENGTH);
      expect(screen.getByTestId('custom-fields-at-limit-T1')).toHaveTextContent('fieldMaxLengthReached');
      expect(screen.queryByTestId('custom-fields-at-limit-N1')).toBeNull();
    });

    it('shows no limit hint on a record that cannot change', async () => {
      const full = 'x'.repeat(CUSTOM_FIELD_TEXT_MAX_LENGTH);
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false, _attributes: { T1: { value: full } } })));
      render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('custom-fields-locked-hint');
      expect(screen.queryByTestId('custom-fields-at-limit-T1')).toBeNull();
    });
  });

  describe('unsaved-changes guard', () => {
    it('registers a dirty form with a saver only while the draft differs, and clears it on discard', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      const input = await screen.findByTestId('field-T1');
      expect(hasUnsavedChanges()).toBe(false);
      fireEvent.change(input, { target: { value: 'draft' } });
      await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
      expect(canSaveUnsavedChanges()).toBe(true);
      fireEvent.click(screen.getByTestId('custom-fields-discard'));
      await waitFor(() => expect(hasUnsavedChanges()).toBe(false));
    });

    it('does not register a read-only form', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record({ editable: false })));
      render(<CustomFieldsTab {...props()} />);
      await screen.findByTestId('field-T1');
      expect(hasUnsavedChanges()).toBe(false);
    });

    it('leaving with a dirty draft prompts, and Save and continue saves then navigates', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('field-T1'), { target: { value: 'keep me' } });
      await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
      const prompt = vi.fn();
      const unsubscribe = subscribeNavigationPrompt(prompt);
      const perform = vi.fn();
      requestNavigation(perform);
      expect(prompt).toHaveBeenCalledWith(true);
      expect(perform).not.toHaveBeenCalled();
      mockApiFetch.mockResolvedValueOnce(ok(record({ _attributes: { T1: { value: 'keep me' } } })));
      await expect(savePendingNavigation()).resolves.toBe(true);
      expect(writeBody()._customFields).toEqual({ T1: 'keep me' });
      expect(perform).toHaveBeenCalledTimes(1);
      unsubscribe?.();
    });

    it('a refused save keeps the navigation held', async () => {
      mockApiFetch.mockResolvedValueOnce(ok(record()));
      render(<CustomFieldsTab {...props()} />);
      fireEvent.change(await screen.findByTestId('field-T1'), { target: { value: 'nope' } });
      await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
      subscribeNavigationPrompt(vi.fn());
      const perform = vi.fn();
      requestNavigation(perform);
      mockApiFetch.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ error: { message: 'Refused', field: 'T1' } }) });
      await savePendingNavigation();
      expect(perform).not.toHaveBeenCalled();
      expect(await screen.findByText('Refused')).toBeTruthy();
    });
  });
});
