// @covers tools/app-shell/src/components/contract-ui/listModalBreadcrumb.js
import { describe, it, expect } from 'vitest';
import { buildListModalBreadcrumb } from '../listModalBreadcrumb.js';

// Translator stub that makes the translation observable.
const tMenu = (s) => `t(${s})`;
const identity = (s) => s;

describe('buildListModalBreadcrumb', () => {
  it('falls back to the label when there is no breadcrumb', () => {
    expect(buildListModalBreadcrumb(undefined, 'Match Rule', tMenu, '/financial-account')).toBe('Match Rule');
  });

  it('falls back to the label when the breadcrumb is an empty string', () => {
    expect(buildListModalBreadcrumb('', 'Match Rule', tMenu, '/financial-account')).toBe('Match Rule');
  });

  it('returns the plain translated " / " string when backTo is absent', () => {
    expect(buildListModalBreadcrumb('A / B / C', 'L', tMenu)).toBe('t(A) / t(B) / t(C)');
  });

  it('returns a string for a single level even with backTo', () => {
    expect(buildListModalBreadcrumb('Only', 'L', tMenu, '/parent')).toBe('t(Only)');
  });

  it('links the first level when there are two levels and backTo', () => {
    expect(buildListModalBreadcrumb('Parent / Current', 'L', identity, '/parent')).toEqual([
      { label: 'Parent', href: '/parent' },
      { label: 'Current' },
    ]);
  });

  it('puts href only on the penultimate item for three levels', () => {
    const result = buildListModalBreadcrumb('Treasury / Accounts / Match Rule', 'L', tMenu, '/financial-account');
    expect(result).toEqual([
      { label: 't(Treasury)' },
      { label: 't(Accounts)', href: '/financial-account' },
      { label: 't(Match Rule)' },
    ]);
    expect(result[0]).not.toHaveProperty('href');
    expect(result[2]).not.toHaveProperty('href');
  });

  it('puts href only on the penultimate item for four levels', () => {
    const result = buildListModalBreadcrumb('A / B / C / D', 'L', identity, '/c');
    expect(result.map((i) => i.href)).toEqual([undefined, undefined, '/c', undefined]);
  });

  it('trims every segment before translating it', () => {
    const seen = [];
    buildListModalBreadcrumb('  A  /  B  / C ', 'L', (s) => { seen.push(s); return s; }, '/x');
    expect(seen).toEqual(['A', 'B', 'C']);
  });
});
