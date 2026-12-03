// @covers tools/app-shell/src/lib/notify.jsx
//
// ETP-6516 — the sonner-compatible `toast` facade: plain sonner by default (byte-for-byte today's behaviour),
// the centred AppToast only while a window opted in with useNotificationStyle('centered').
const mockSonner = vi.hoisted(() => ({
  success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn(), custom: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: mockSonner }));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));

import { render, renderHook } from '@testing-library/react';
import {
  notify, toast, useNotificationStyle, getNotificationStyle, setNotificationStyle,
  notifyAfterReload, flushPendingNotifications, PENDING_NOTIFICATIONS_KEY, PENDING_NOTIFICATION_MAX_AGE_MS,
} from '../notify.jsx';

beforeEach(() => {
  Object.values(mockSonner).forEach((fn) => fn.mockReset());
  setNotificationStyle('default');
});

describe('toast facade — default style', () => {
  it.each(['success', 'error', 'warning', 'info'])('%s goes to plain sonner with the same arguments', (tone) => {
    toast[tone]('hello', { id: 'x', description: 'd' });
    expect(mockSonner[tone]).toHaveBeenCalledWith('hello', { id: 'x', description: 'd' });
    expect(mockSonner.custom).not.toHaveBeenCalled();
  });

  it('message and dismiss are sonner\'s own', () => {
    toast.message('m');
    toast.dismiss('id');
    expect(mockSonner.message).toHaveBeenCalledWith('m');
    expect(mockSonner.dismiss).toHaveBeenCalledWith('id');
  });
});

describe('toast facade — centered style', () => {
  it('toned calls draw the AppToast bottom-centre, keeping id and duration', () => {
    setNotificationStyle('centered');
    toast.success('Hecho', { id: 'rec', duration: 3000 });
    expect(mockSonner.success).not.toHaveBeenCalled();
    const [render_, options] = mockSonner.custom.mock.calls[0];
    expect(options).toEqual({ position: 'bottom-center', id: 'rec', duration: 3000 });
    const { getByTestId } = render(render_('t1'));
    expect(getByTestId('app-toast')).toHaveAttribute('data-tone', 'success');
    expect(getByTestId('app-toast-message')).toHaveTextContent('Hecho');
  });

  it('passes the optional content on to the AppToast (title + content on one line)', () => {
    notify.success('Remesa actualizada.', { content: '1 añadidos, 0 modificados, 0 quitados.' });
    const [render_] = mockSonner.custom.mock.calls[0];
    const { getByTestId } = render(render_('t2'));
    expect(getByTestId('app-toast-title')).toHaveTextContent('Remesa actualizada.');
    expect(getByTestId('app-toast-content')).toHaveTextContent('1 añadidos, 0 modificados, 0 quitados.');
  });

  it('the default-style facade joins message and content into one sonner text (and drops only `content`)', () => {
    toast.success('Title.', { content: 'Body.', id: 'x' });
    expect(mockSonner.success).toHaveBeenCalledWith('Title. Body.', { id: 'x' });
    expect(mockSonner.custom).not.toHaveBeenCalled();
  });

  it('the ✕ dismisses that toast id', () => {
    notify.error('boom');
    const [render_] = mockSonner.custom.mock.calls[0];
    const { getByTestId } = render(render_('t9'));
    getByTestId('app-toast-dismiss').click();
    expect(mockSonner.dismiss).toHaveBeenCalledWith('t9');
  });

  it('message / dismiss still go to sonner', () => {
    setNotificationStyle('centered');
    toast.dismiss('z');
    expect(mockSonner.dismiss).toHaveBeenCalledWith('z');
  });
});

describe('useNotificationStyle', () => {
  it('sets the style while mounted and restores the previous one on unmount', () => {
    expect(getNotificationStyle()).toBe('default');
    const { unmount } = renderHook(() => useNotificationStyle('centered'));
    expect(getNotificationStyle()).toBe('centered');
    unmount();
    expect(getNotificationStyle()).toBe('default');
  });
});

// A caller that ends with window.location.reload() would destroy a toast raised just before: the notification is
// parked in sessionStorage and shown once by the reloaded page (useNotificationStyle('centered') flushes it).
describe('notifyAfterReload / flushPendingNotifications', () => {
  beforeEach(() => { window.sessionStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('stores the notification and does not show it now', () => {
    notifyAfterReload('success', 'Remesa actualizada.', { content: '1 añadidos.', duration: 6000 });
    expect(mockSonner.custom).not.toHaveBeenCalled();
    const [entry] = JSON.parse(window.sessionStorage.getItem(PENDING_NOTIFICATIONS_KEY));
    expect(entry).toMatchObject({ tone: 'success', message: 'Remesa actualizada.', content: '1 añadidos.', duration: 6000 });
  });

  it('flush shows it once through notify (AppToast, centred) and removes it', () => {
    notifyAfterReload('success', 'Remesa actualizada.', { content: '1 añadidos.' });
    expect(flushPendingNotifications()).toBe(1);
    const [render_, options] = mockSonner.custom.mock.calls[0];
    expect(options).toEqual({ position: 'bottom-center' });
    const { getByTestId } = render(render_('t1'));
    expect(getByTestId('app-toast-title')).toHaveTextContent('Remesa actualizada.');
    expect(getByTestId('app-toast-content')).toHaveTextContent('1 añadidos.');
    expect(window.sessionStorage.getItem(PENDING_NOTIFICATIONS_KEY)).toBeNull();
    expect(flushPendingNotifications()).toBe(0);
    expect(mockSonner.custom).toHaveBeenCalledTimes(1);
  });

  it('drops a notification older than 30 seconds (still removing it)', () => {
    notifyAfterReload('success', 'old');
    expect(flushPendingNotifications(Date.now() + PENDING_NOTIFICATION_MAX_AGE_MS + 1000)).toBe(0);
    expect(mockSonner.custom).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(PENDING_NOTIFICATIONS_KEY)).toBeNull();
  });

  it('ignores garbage in storage without throwing', () => {
    window.sessionStorage.setItem(PENDING_NOTIFICATIONS_KEY, '{not json');
    expect(() => flushPendingNotifications()).not.toThrow();
    window.sessionStorage.setItem(PENDING_NOTIFICATIONS_KEY, JSON.stringify([null, { tone: 'nope', message: 'x', at: Date.now() }, { tone: 'info', message: 'ok', at: Date.now() }]));
    expect(flushPendingNotifications()).toBe(1);
  });

  it('when storage throws, shows the notification at once instead and never throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => notifyAfterReload('success', 'now', { content: 'c' })).not.toThrow();
    expect(mockSonner.custom).toHaveBeenCalledTimes(1);
    expect(() => flushPendingNotifications()).not.toThrow();
  });

  it('useNotificationStyle(centered) flushes after the style is on; the default style does not', () => {
    vi.useFakeTimers();
    notifyAfterReload('success', 'later');
    renderHook(() => useNotificationStyle('default'));
    vi.advanceTimersByTime(1000);
    expect(mockSonner.custom).not.toHaveBeenCalled();
    const { unmount } = renderHook(() => useNotificationStyle('centered'));
    expect(mockSonner.custom).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(mockSonner.custom).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('unmounting before the flush leaves the notification for the next mount', () => {
    vi.useFakeTimers();
    notifyAfterReload('success', 'kept');
    renderHook(() => useNotificationStyle('centered')).unmount();
    vi.advanceTimersByTime(1000);
    expect(mockSonner.custom).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(PENDING_NOTIFICATIONS_KEY)).not.toBeNull();
  });
});
