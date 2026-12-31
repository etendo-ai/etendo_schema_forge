/**
 * @covers tools/app-shell/src/lib/lazyWithPreloadRecovery.js
 */
import React, { Component, Suspense, lazy } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { lazyWithPreloadRecovery, resolveLazyModule } from '../lazyWithPreloadRecovery.js';
import { installVitePreloadRecovery } from '../vitePreloadRecovery.js';

class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    return this.state.error ? <div data-testid="caught">{this.state.error.constructor.name}</div> : this.props.children;
  }
}

const tree = (Lazy) => (
  <Boundary><Suspense fallback="loading"><Lazy /></Suspense></Boundary>
);
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

describe('lazyWithPreloadRecovery', () => {
  it('resolveLazyModule passes a module through and holds back undefined/null', async () => {
    const mod = { default: () => null };
    expect(resolveLazyModule(mod)).toBe(mod);
    for (const empty of [undefined, null]) {
      const outcome = await Promise.race([
        resolveLazyModule(empty).then(() => 'settled'),
        new Promise((r) => setTimeout(() => r('pending'), 20)),
      ]);
      expect(outcome).toBe('pending');
    }
  });

  it('keeps the fallback instead of throwing when the import resolves undefined', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Lazy = lazyWithPreloadRecovery(() => Promise.resolve(undefined));
    render(tree(Lazy));
    await flush();
    expect(screen.getByText('loading')).toBeTruthy();
    expect(screen.queryByTestId('caught')).toBeNull();
  });

  it('documents the failure: a raw lazy throws a TypeError on an undefined module', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Raw = lazy(() => Promise.resolve(undefined)); // raw-lazy-ok: reproduces the bug
    render(tree(Raw));
    await flush();
    expect(screen.getByTestId('caught').textContent).toBe('TypeError');
  });

  it('renders a valid module', async () => {
    const Lazy = lazyWithPreloadRecovery(() => Promise.resolve({ default: () => <div>ok</div> }));
    render(tree(Lazy));
    await flush();
    expect(screen.getByText('ok')).toBeTruthy();
  });

  it('does not silence a rejected import', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Lazy = lazyWithPreloadRecovery(() => Promise.reject(new RangeError('chunk')));
    render(tree(Lazy));
    await flush();
    expect(screen.getByTestId('caught').textContent).toBe('RangeError');
  });

  it('stays on the fallback through a prevented vite:preloadError and reloads once', async () => {
    const listeners = {};
    const reload = vi.fn();
    const store = {};
    const target = {
      addEventListener: (n, fn) => { listeners[n] = fn; },
      removeEventListener: () => {},
      sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
      location: { reload },
    };
    installVitePreloadRecovery(target);
    // Mimics Vite's handlePreloadError: a prevented event makes the import resolve undefined.
    const factory = () => Promise.resolve().then(() => {
      const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      listeners['vite:preloadError'](event);
      if (!event.defaultPrevented) throw new Error('chunk');
    });
    const Lazy = lazyWithPreloadRecovery(factory);
    render(tree(Lazy));
    await flush();
    expect(screen.getByText('loading')).toBeTruthy();
    expect(screen.queryByTestId('caught')).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
