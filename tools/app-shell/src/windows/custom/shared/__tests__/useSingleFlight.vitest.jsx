// @covers tools/app-shell/src/windows/custom/shared/useSingleFlight.js
//
// Tested on the hook itself: the panels' click handlers discard the returned promise, so a rejected
// save cannot be contained from a panel spec without silencing process-wide unhandled rejections.
import { renderHook } from '@testing-library/react';
import { useSingleFlight } from '../useSingleFlight.js';

describe('useSingleFlight', () => {
  it('releases the guard when the awaited save rejects, so the next call saves again and opens the picker', async () => {
    const onSave = vi.fn()
      .mockRejectedValueOnce(new Error('save failed'))
      .mockResolvedValueOnce(true);
    const openPicker = vi.fn();
    // The shape of the panels' "add lines" trigger: save first, open only if it succeeded.
    const action = async () => {
      if (!(await onSave())) return;
      openPicker();
    };
    const { result } = renderHook(() => useSingleFlight(action));

    await expect(result.current()).rejects.toThrow('save failed');
    expect(openPicker).not.toHaveBeenCalled();

    await result.current();
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(openPicker).toHaveBeenCalledTimes(1);
  });
});
