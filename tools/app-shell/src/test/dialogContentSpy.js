import React from 'react';

/**
 * Records the props the shared `DialogContent` receives, so a test can assert `hideClose` for the real
 * reason (the DOM alone cannot prove the corner X is dropped when the installed core predates it).
 *
 * Usage in a test file:
 *   vi.mock('@/components/ui/dialog.jsx', async (importOriginal) =>
 *     (await import('@/test/dialogContentSpy.js')).withDialogContentSpy(importOriginal));
 *   import { dialogContentSpy } from '@/test/dialogContentSpy.js';
 *   expect(dialogContentSpy.last.hideClose).toBe(true);
 *
 * @covers tools/app-shell/src/components/ui/dialog.jsx
 */
export const dialogContentSpy = { last: null };

export async function withDialogContentSpy(importOriginal) {
  const actual = await importOriginal();
  return {
    ...actual,
    DialogContent: React.forwardRef((props, ref) => {
      dialogContentSpy.last = props;
      return React.createElement(actual.DialogContent, { ...props, ref });
    }),
  };
}
