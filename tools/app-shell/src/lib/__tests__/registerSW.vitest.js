// @covers tools/app-shell/public/registerSW.js
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SRC = readFileSync(resolve(import.meta.dirname, '../../../public/registerSW.js'), 'utf8');

/** Service worker registration script: success, retry on start timeout, no leaks. */
describe('registerSW.js', () => {
  let register;
  let original;
  let unhandled;
  let loadListeners;
  const onUnhandled = (reason) => unhandled.push(reason);

  const flush = () => vi.advanceTimersByTimeAsync(0);
  const boot = async () => {
    new Function(SRC)();
    window.dispatchEvent(new Event('load'));
    await flush();
  };
  const abort = () => new DOMException('Timed out while trying to start the Service Worker.', 'AbortError');

  beforeEach(() => {
    vi.useFakeTimers();
    unhandled = [];
    // Each evaluation adds a window 'load' listener: track and remove them so tests stay isolated.
    loadListeners = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => {
      if (type === 'load') loadListeners.push(fn);
      add(type, fn, opts);
    });
    process.on('unhandledRejection', onUnhandled);
    original = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    register = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
  });

  afterEach(() => {
    loadListeners.forEach((fn) => window.removeEventListener('load', fn));
    vi.restoreAllMocks();
    process.off('unhandledRejection', onUnhandled);
    if (original) Object.defineProperty(navigator, 'serviceWorker', original);
    else delete navigator.serviceWorker;
    vi.useRealTimers();
  });

  it('registers /sw.js with scope / on window load', async () => {
    register.mockResolvedValue({});
    new Function(SRC)();
    expect(register).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    await flush();
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
  });

  it.each([
    ['AbortError', abort],
    ['TimeoutError', () => new DOMException('timeout', 'TimeoutError')],
  ])('retries once after 30 s on %s without an unhandled rejection', async (_n, make) => {
    register.mockRejectedValueOnce(make()).mockResolvedValue({});
    await boot();
    expect(register).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29000);
    expect(register).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(register).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(unhandled).toEqual([]);
  });

  it('does not retry a second time when the retry also fails', async () => {
    register.mockRejectedValue(abort());
    await boot();
    await vi.advanceTimersByTimeAsync(120000);
    expect(register).toHaveBeenCalledTimes(2);
    expect(unhandled).toEqual([]);
  });

  it.each([
    ['TypeError', () => new TypeError('unknown error fetching the script')],
    ['SecurityError', () => new DOMException('denied', 'SecurityError')],
  ])('does not retry on %s and leaks nothing', async (_n, make) => {
    register.mockRejectedValue(make());
    await boot();
    await vi.advanceTimersByTimeAsync(120000);
    expect(register).toHaveBeenCalledTimes(1);
    expect(unhandled).toEqual([]);
  });

  it('does nothing in a browser without serviceWorker', () => {
    delete navigator.serviceWorker;
    expect(() => {
      new Function(SRC)();
      window.dispatchEvent(new Event('load'));
    }).not.toThrow();
  });
});
