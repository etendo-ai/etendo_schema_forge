import { afterEach } from 'vitest';
import { installVitePreloadRecovery } from '../vitePreloadRecovery.js';
import { readFeatureFlag } from '../flags/index.js';
import { beginWork, resetWorkInProgress } from '../workInProgress.js';

vi.mock('../flags/index.js', () => ({ SAFE_SW_UPDATE: 'safe-sw-update', readFeatureFlag: vi.fn(() => false) }));

function fakeTarget() {
  const store = {};
  const listeners = {};
  return {
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    location: { reload: vi.fn() },
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: (n) => { delete listeners[n]; },
    fire: (n) => listeners[n]({ preventDefault: vi.fn() }),
    store,
  };
}

describe('installVitePreloadRecovery', () => {
  it('reloads once and marks the session', () => {
    const t = fakeTarget();
    installVitePreloadRecovery(t);
    t.fire('vite:preloadError');
    t.fire('vite:preloadError');
    expect(t.location.reload).toHaveBeenCalledTimes(1);
    expect(t.store['vite-preload-reloaded']).toBe('1');
  });

  it('does not reload when storage is unavailable', () => {
    const t = fakeTarget();
    t.sessionStorage.getItem = () => { throw new Error('denied'); };
    installVitePreloadRecovery(t);
    t.fire('vite:preloadError');
    expect(t.location.reload).not.toHaveBeenCalled();
  });
});

describe('installVitePreloadRecovery with safe-sw-update', () => {
  afterEach(() => { resetWorkInProgress(); vi.mocked(readFeatureFlag).mockReturnValue(false); });

  it('does not reload while work is in progress (flag on) and keeps the session unmarked', () => {
    vi.mocked(readFeatureFlag).mockReturnValue(true);
    beginWork('copilot-responding');
    const t = fakeTarget();
    installVitePreloadRecovery(t);
    t.fire('vite:preloadError');
    expect(t.location.reload).not.toHaveBeenCalled();
    expect(t.store['vite-preload-reloaded']).toBeUndefined();
  });

  it('reloads with the flag on when nothing is in progress', () => {
    vi.mocked(readFeatureFlag).mockReturnValue(true);
    const t = fakeTarget();
    installVitePreloadRecovery(t);
    t.fire('vite:preloadError');
    expect(t.location.reload).toHaveBeenCalledTimes(1);
  });

  it('flag off: reloads even with work in progress (current behaviour)', () => {
    beginWork('copilot-responding');
    const t = fakeTarget();
    installVitePreloadRecovery(t);
    t.fire('vite:preloadError');
    expect(t.location.reload).toHaveBeenCalledTimes(1);
  });
});
