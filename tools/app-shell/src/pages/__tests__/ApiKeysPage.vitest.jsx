// @covers tools/app-shell/src/pages/ApiKeysPage.jsx
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, within, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import enDict from '../../locales/en_US.json';
import esDict from '../../locales/es_ES.json';

// Real locale strings with {param} interpolation, switchable per test.
const localeState = vi.hoisted(() => ({ dict: null }));
function lookup(dict, key) {
  if (dict[key] !== undefined) return dict[key];
  for (const v of Object.values(dict)) {
    if (v && typeof v === 'object' && v[key] !== undefined) return v[key];
  }
  return key;
}
// Locale keys live in a nested section: expose both dictionaries as flat key lookups.
const flat = (dict) => new Proxy({}, { get: (_t, key) => lookup(dict, key) });
const en = flat(enDict);
const es = flat(esDict);

// The page's load() callback depends on `ui`, so the translator must keep a stable identity.
function translate(key, params) {
  const raw = lookup(localeState.dict, key);
  return typeof raw === 'string'
    ? raw.replace(/\{(\w+)\}/g, (_, p) => params?.[p] ?? `{${p}}`)
    : key;
}
vi.mock('@/i18n', () => ({ useUI: () => translate }));

const authState = vi.hoisted(() => ({ value: null }));
vi.mock('@/auth/AuthContext.jsx', () => ({ useAuth: () => authState.value }));
const stableLogout = vi.hoisted(() => () => {});
vi.mock('@/auth/useLogout.js', () => ({ useLogout: () => stableLogout }));
vi.mock('@/auth/api.js', () => ({ createApiFetch: () => vi.fn() }));

const flagState = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/flags', () => ({
  useFeatureFlag: () => flagState.on,
  PUBLIC_API_KEYS: 'public-api-keys',
}));

vi.mock('@/lib/apiKeysApi.js', () => ({
  listApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  updateApiKey: vi.fn(),
  rotateApiKey: vi.fn(),
  revokeApiKeyTokens: vi.fn(),
  deleteApiKey: vi.fn(),
}));

// Radix menus do not open under jsdom pointer events; render the items inline.
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }) => <>{children}</>,
  DropdownMenuContent: ({ children }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onClick }) => <button type="button" role="menuitem" onClick={onClick}>{children}</button>,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ApiKeysPage from '../ApiKeysPage.jsx';
import {
  listApiKeys, createApiKey, updateApiKey, rotateApiKey, revokeApiKeyTokens, deleteApiKey,
} from '@/lib/apiKeysApi.js';
import { toast } from 'sonner';

const ADMIN = { isAdminOrClientAdmin: true, publicApiKeyManagement: true };
const KEY = {
  id: 'k1', name: 'Billing bot', clientId: 'client-id-123456789', capabilities: ['public-api:read'], isActive: true,
};

async function openRowMenu(user, label) {
  await user.click(await screen.findByRole('menuitem', { name: label }));
}

// Let any pending effect / promise continuation run so a late call would be observed.
async function flushEffects() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderLoaded() {
  const user = userEvent.setup();
  render(<ApiKeysPage />);
  await screen.findByText(KEY.name);
  return user;
}

describe('ApiKeysPage', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    localeState.dict = enDict;
    flagState.on = true;
    authState.value = { token: 't', capabilities: ADMIN };
    listApiKeys.mockResolvedValue([KEY]);
  });

  describe('self-gate', () => {
    it('renders the page when flag, admin and publicApiKeyManagement all hold', async () => {
      render(<ApiKeysPage />);
      expect(await screen.findByTestId('ApiKeysPage')).toBeInTheDocument();
      expect(screen.getByText(en.apiKeysTitle)).toBeInTheDocument();
    });

    it('renders nothing when the flag is off', async () => {
      flagState.on = false;
      const { container } = render(<ApiKeysPage />);
      expect(container).toBeEmptyDOMElement();
      await flushEffects();
      expect(listApiKeys).not.toHaveBeenCalled();
    });

    it.each([
      ['not admin', { isAdminOrClientAdmin: false, publicApiKeyManagement: true }],
      ['no key-management capability', { isAdminOrClientAdmin: true, publicApiKeyManagement: false }],
      ['truthy but not true', { isAdminOrClientAdmin: 'yes', publicApiKeyManagement: true }],
      ['no capabilities at all', undefined],
    ])('renders nothing and does not list keys when %s', async (_label, capabilities) => {
      authState.value = { token: 't', capabilities };
      const { container } = render(<ApiKeysPage />);
      expect(container).toBeEmptyDOMElement();
      await flushEffects();
      expect(listApiKeys).not.toHaveBeenCalled();
    });

    it('loads the list exactly once when capabilities arrive after the first render', async () => {
      authState.value = { token: 't', capabilities: undefined };
      const { rerender } = render(<ApiKeysPage />);
      await flushEffects();
      expect(listApiKeys).not.toHaveBeenCalled();
      authState.value = { token: 't', capabilities: ADMIN };
      rerender(<ApiKeysPage />);
      expect(await screen.findByText(KEY.name)).toBeInTheDocument();
      await flushEffects();
      expect(listApiKeys).toHaveBeenCalledTimes(1);
    });

    it('loads the list exactly once when the flag turns on after the first render', async () => {
      flagState.on = false;
      const { rerender } = render(<ApiKeysPage />);
      await flushEffects();
      expect(listApiKeys).not.toHaveBeenCalled();
      flagState.on = true;
      rerender(<ApiKeysPage />);
      expect(await screen.findByText(KEY.name)).toBeInTheDocument();
      await flushEffects();
      expect(listApiKeys).toHaveBeenCalledTimes(1);
    });
  });

  describe('list', () => {
    it('lists the keys with their capabilities and active/inactive badges', async () => {
      listApiKeys.mockResolvedValue([KEY, { ...KEY, id: 'k2', name: 'Old bot', isActive: false }]);
      await renderLoaded();
      expect(screen.getAllByText('public-api:read', { selector: '[data-testid="Badge__5d273f"]' })).toHaveLength(2);
      const activeRow = screen.getByText(KEY.name).closest('tr');
      const inactiveRow = screen.getByText('Old bot').closest('tr');
      expect(within(activeRow).getByText(en.active)).toBeInTheDocument();
      expect(within(inactiveRow).getByText(en.inactive)).toBeInTheDocument();
      expect(listApiKeys).toHaveBeenCalledTimes(1);
    });

    it('treats a key returned without isActive as active in the list badge', async () => {
      const { isActive: _omit, ...noFlag } = KEY;
      listApiKeys.mockResolvedValue([noFlag]);
      await renderLoaded();
      const row = screen.getByText(KEY.name).closest('tr');
      expect(within(row).getByText(en.active)).toBeInTheDocument();
      expect(within(row).queryByText(en.inactive)).not.toBeInTheDocument();
    });

    it('shows the empty state when there are no keys', async () => {
      listApiKeys.mockResolvedValue([]);
      render(<ApiKeysPage />);
      expect(await screen.findByText(en.apiKeysEmpty)).toBeInTheDocument();
    });

    it('shows a toast with the error when loading fails', async () => {
      listApiKeys.mockRejectedValue(new Error('boom'));
      render(<ApiKeysPage />);
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.apiKeysLoadFailed, { description: 'boom' }));
      expect(await screen.findByText(en.apiKeysEmpty)).toBeInTheDocument();
    });
  });

  describe('create', () => {
    it('creates with the chosen capabilities, no isActive, then reveals the secret and refreshes', async () => {
      const user = await renderLoaded();
      createApiKey.mockResolvedValue({ clientId: 'new-id', clientSecret: 'new-secret' });
      await user.click(screen.getByRole('button', { name: en.apiKeysCreate }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(en.name), '  Reports  ');
      // read is preselected; add write
      await user.click(within(dialog).getByText('public-api:write'));
      await user.click(within(dialog).getByRole('button', { name: en.apiKeysCreateKey }));

      await waitFor(() => expect(createApiKey).toHaveBeenCalledTimes(1));
      const [, payload] = createApiKey.mock.calls[0];
      expect(payload).toEqual({ name: 'Reports', capabilities: ['public-api:read', 'public-api:write'] });
      expect(payload).not.toHaveProperty('isActive');
      expect(await screen.findByText('new-secret')).toBeInTheDocument();
      expect(listApiKeys).toHaveBeenCalledTimes(2);
    });

    it('does not submit when every capability is unchecked', async () => {
      const user = await renderLoaded();
      await user.click(screen.getByRole('button', { name: en.apiKeysCreate }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(en.name), 'X');
      await user.click(within(dialog).getByText('public-api:read'));
      await user.click(within(dialog).getByRole('button', { name: en.apiKeysCreateKey }));
      expect(createApiKey).not.toHaveBeenCalled();
    });

    it('does not offer the Active switch in the create dialog', async () => {
      const user = await renderLoaded();
      await user.click(screen.getByRole('button', { name: en.apiKeysCreate }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByRole('switch')).not.toBeInTheDocument();
    });

    it('shows a toast when saving fails and keeps the dialog open', async () => {
      const user = await renderLoaded();
      createApiKey.mockRejectedValue(new Error('nope'));
      await user.click(screen.getByRole('button', { name: en.apiKeysCreate }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByLabelText(en.name), 'Z');
      await user.click(within(dialog).getByRole('button', { name: en.apiKeysCreateKey }));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.apiKeysSaveFailed, { description: 'nope' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });

  describe('edit', () => {
    it('shows the Active switch only when editing and PUTs name plus isActive', async () => {
      const user = await renderLoaded();
      updateApiKey.mockResolvedValue({});
      await openRowMenu(user, en.edit);
      const dialog = await screen.findByRole('dialog');
      const toggle = within(dialog).getByRole('switch');
      expect(toggle).toBeChecked();
      await user.click(toggle);
      const input = within(dialog).getByLabelText(en.name);
      await user.clear(input);
      await user.type(input, 'Renamed');
      await user.click(within(dialog).getByRole('button', { name: en.saveChanges }));

      await waitFor(() => expect(updateApiKey).toHaveBeenCalledTimes(1));
      expect(updateApiKey.mock.calls[0].slice(1)).toEqual(['k1', { name: 'Renamed', isActive: false }]);
      expect(toast.success).toHaveBeenCalledWith(en.apiKeysUpdated);
      await waitFor(() => expect(listApiKeys).toHaveBeenCalledTimes(2));
    });

    it('opens Edit with the Active switch checked for a key returned without isActive', async () => {
      const { isActive: _omit, ...noFlag } = KEY;
      listApiKeys.mockResolvedValue([noFlag]);
      const user = await renderLoaded();
      await openRowMenu(user, en.edit);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('switch')).toBeChecked();
    });

    it('does not offer capabilities when editing', async () => {
      const user = await renderLoaded();
      await openRowMenu(user, en.edit);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByText('public-api:write')).not.toBeInTheDocument();
    });
  });

  describe('row actions', () => {
    it('rotates the secret after confirming and shows the new secret', async () => {
      const user = await renderLoaded();
      rotateApiKey.mockResolvedValue({ clientId: 'c2', clientSecret: 'rotated-secret' });
      await openRowMenu(user, en.apiKeysRotate);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Rotate "Billing bot"?')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: en.apiKeysRotate }));
      expect(await screen.findByText('rotated-secret')).toBeInTheDocument();
      expect(rotateApiKey.mock.calls[0][1]).toBe('k1');
      expect(listApiKeys).toHaveBeenCalledTimes(2);
    });

    it('revokes tokens after confirming', async () => {
      const user = await renderLoaded();
      revokeApiKeyTokens.mockResolvedValue(null);
      await openRowMenu(user, en.revokeTokens);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Revoke tokens for "Billing bot"?')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: en.revokeTokens }));
      await waitFor(() => expect(revokeApiKeyTokens).toHaveBeenCalledTimes(1));
      expect(revokeApiKeyTokens.mock.calls[0][1]).toBe('k1');
      expect(toast.success).toHaveBeenCalledWith(en.apiKeysTokensRevoked);
    });

    it('deletes the key after confirming and refreshes the list', async () => {
      const user = await renderLoaded();
      deleteApiKey.mockResolvedValue(null);
      await openRowMenu(user, en.delete);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Delete "Billing bot"?')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: en.delete }));
      await waitFor(() => expect(deleteApiKey).toHaveBeenCalledTimes(1));
      expect(deleteApiKey.mock.calls[0][1]).toBe('k1');
      expect(toast.success).toHaveBeenCalledWith(en.apiKeysDeleted);
      await waitFor(() => expect(listApiKeys).toHaveBeenCalledTimes(2));
    });

    it.each([
      ['rotate', () => en.apiKeysRotate, rotateApiKey],
      ['revoke', () => en.revokeTokens, revokeApiKeyTokens],
      ['delete', () => en.delete, deleteApiKey],
    ])('shows an action error toast when %s fails and keeps the confirm open', async (_n, label, fn) => {
      const user = await renderLoaded();
      fn.mockRejectedValue(new Error('denied'));
      await openRowMenu(user, label());
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: label() }));
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.apiKeysActionFailed, { description: 'denied' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it.each([
      ['rotate', 'apiKeysRotate', 'apiKeysRotateTitle'],
      ['revoke', 'revokeTokens', 'apiKeysRevokeTitle'],
      ['delete', 'delete', 'apiKeysDeleteTitle'],
    ])('translates the %s confirmation title into Spanish with the key name', async (_n, menuKey, titleKey) => {
      localeState.dict = esDict;
      const user = await renderLoaded();
      await openRowMenu(user, es[menuKey]);
      const dialog = await screen.findByRole('dialog');
      const expected = es[titleKey].replace('{name}', KEY.name);
      expect(expected).toContain(KEY.name);
      expect(expected).not.toBe(en[titleKey].replace('{name}', KEY.name));
      expect(within(dialog).getByText(expected)).toBeInTheDocument();
    });
  });
});
