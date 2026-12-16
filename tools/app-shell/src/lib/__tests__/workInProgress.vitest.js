// @covers tools/app-shell/src/lib/workInProgress.js
import { afterEach, describe, expect, it } from 'vitest';
import { beginWork, endWork, hasWorkInProgress, resetWorkInProgress } from '../workInProgress.js';
import { clearUnsavedChanges, setUnsavedChanges } from '../unsavedChanges.js';

describe('workInProgress', () => {
  afterEach(() => { resetWorkInProgress(); clearUnsavedChanges('f'); });

  it('is idle by default', () => {
    expect(hasWorkInProgress()).toBe(false);
  });

  it('counts begin/end per key', () => {
    beginWork('a'); beginWork('a');
    endWork('a');
    expect(hasWorkInProgress()).toBe(true);
    endWork('a'); endWork('a');
    expect(hasWorkInProgress()).toBe(false);
  });

  it('includes unsaved changes', () => {
    setUnsavedChanges('f', true);
    expect(hasWorkInProgress()).toBe(true);
  });
});
