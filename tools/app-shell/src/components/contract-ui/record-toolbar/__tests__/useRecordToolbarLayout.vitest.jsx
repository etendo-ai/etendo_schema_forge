// @covers tools/app-shell/src/components/contract-ui/record-toolbar/useRecordToolbarLayout.js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const phone = vi.hoisted(() => ({ on: false }));
const compute = vi.hoisted(() => vi.fn(() => ({ hiddenActions: [], hiddenBadges: [] })));

vi.mock('@/hooks/useIsPhoneViewport.js', () => ({ useIsPhoneViewport: () => phone.on }));
vi.mock('../recordToolbarLayout.js', async (importOriginal) => ({
  ...(await importOriginal()),
  computeRecordToolbarLayout: compute,
}));

import useRecordToolbarLayout from '../useRecordToolbarLayout.js';

function renderLayout() {
  const refs = {
    rowRef: { current: document.createElement('div') },
    leftRef: { current: document.createElement('div') },
    rightRef: { current: document.createElement('div') },
    itemsRef: { current: new Map() },
  };
  return renderHook(() => useRecordToolbarLayout({ ...refs, capActive: false, registryVersion: 0 }));
}

describe('useRecordToolbarLayout on a phone (ETP-6655)', () => {
  beforeEach(() => { compute.mockClear(); });

  it('asks for at least one visible badge on a phone', () => {
    phone.on = true;
    renderLayout();
    expect(compute).toHaveBeenCalled();
    expect(compute.mock.calls[0][0]).toMatchObject({ minBadges: 1 });
  });

  it('does not set minBadges on desktop', () => {
    phone.on = false;
    renderLayout();
    expect(compute).toHaveBeenCalled();
    expect(compute.mock.calls[0][0]).not.toHaveProperty('minBadges');
  });
});
