/**
 * @covers tools/app-shell/src/lib/safeStorage.js
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installMemoryLocalStorage } from '@/test/localStorage.js';
import {
  getLocalStorage,
  safeGetItem,
  safeGetJSON,
  safeRemoveItem,
  safeSetItem,
  safeSetJSON,
} from '../safeStorage.js';

afterEach(() => {
  installMemoryLocalStorage();
});

describe('safeStorage', () => {
  describe('storage available', () => {
    it('round-trips values and reports success', () => {
      expect(safeSetItem('k', 'v')).toBe(true);
      expect(safeGetItem('k')).toBe('v');
      expect(safeRemoveItem('k')).toBe(true);
      expect(safeGetItem('k', 'fb')).toBe('fb');
    });

    it('round-trips JSON and falls back on invalid JSON', () => {
      expect(safeSetJSON('j', { a: 1 })).toBe(true);
      expect(safeGetJSON('j', null)).toEqual({ a: 1 });
      expect(safeSetJSON('u', undefined)).toBe(false);
      expect(globalThis.localStorage.getItem('u')).toBeNull();
      globalThis.localStorage.setItem('bad', '{nope');
      expect(safeGetJSON('bad', [])).toEqual([]);
      expect(safeGetJSON('missing', 'x')).toBe('x');
    });

    it('returns false when setItem throws (quota)', () => {
      vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      expect(safeSetItem('k', 'v')).toBe(false);
    });
  });

  describe.each([
    ['absent', () => Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true, writable: true })],
    ['throwing getter', () => Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('denied', 'SecurityError'); },
    })],
  ])('storage %s', (_name, breakStorage) => {
    it('never throws and degrades to fallbacks', () => {
      breakStorage();
      expect(getLocalStorage()).toBeNull();
      expect(safeGetItem('k', 'fb')).toBe('fb');
      expect(safeGetJSON('k', [])).toEqual([]);
      expect(safeSetItem('k', 'v')).toBe(false);
      expect(safeSetJSON('k', {})).toBe(false);
      expect(safeRemoveItem('k')).toBe(false);
    });
  });
});
