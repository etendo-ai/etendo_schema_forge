// @covers tools/app-shell/src/windows/custom/invoice-inbox/useInboxFileDrop.js
// New file justification: the drop hook had no suite; ETP-6361 added the window-level guard and the `enabled` switch.
import { renderHook, act } from '@testing-library/react';
import { useInboxFileDrop, dragHasFiles } from '../useInboxFileDrop.js';

/** A drag-like event: `types` is what the browser reports, `defaultPrevented` is real (cancelable). */
function dragEvent(type, { types = ['Files'], files = [] } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.dataTransfer = { types, files, dropEffect: 'move' };
  return event;
}
const reactEvent = (type, opts) => {
  const event = dragEvent(type, opts);
  return Object.assign(event, { preventDefault: vi.fn(event.preventDefault.bind(event)) });
};

describe('dragHasFiles', () => {
  it('is true only when the drag carries Files', () => {
    expect(dragHasFiles(dragEvent('dragenter'))).toBe(true);
    expect(dragHasFiles(dragEvent('dragenter', { types: ['text/plain', 'Files'] }))).toBe(true);
    expect(dragHasFiles(dragEvent('dragenter', { types: ['text/plain'] }))).toBe(false);
    expect(dragHasFiles({})).toBe(false);
    expect(dragHasFiles(null)).toBe(false);
  });
});

describe('useInboxFileDrop — the zone', () => {
  it('a file drag over the zone lights the overlay; leaving it (depth 0) turns it off', () => {
    const { result } = renderHook(() => useInboxFileDrop(vi.fn()));
    expect(result.current.dragging).toBe(false);
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    expect(result.current.dragging).toBe(true);
    // A child element's enter/leave pair must not flicker the overlay.
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    act(() => result.current.dropProps.onDragLeave(reactEvent('dragleave')));
    expect(result.current.dragging).toBe(true);
    act(() => result.current.dropProps.onDragLeave(reactEvent('dragleave')));
    expect(result.current.dragging).toBe(false);
  });

  it('a drag that is not a file (text, a link) does nothing', () => {
    const { result } = renderHook(() => useInboxFileDrop(vi.fn()));
    const event = reactEvent('dragenter', { types: ['text/plain'] });
    act(() => result.current.dropProps.onDragEnter(event));
    expect(result.current.dragging).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('dragover is cancelled and shows the copy cursor', () => {
    const { result } = renderHook(() => useInboxFileDrop(vi.fn()));
    const event = reactEvent('dragover');
    result.current.dropProps.onDragOver(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.dataTransfer.dropEffect).toBe('copy');
  });

  it('a drop hands the files over, turns the overlay off and cancels the browser default', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useInboxFileDrop(onFiles));
    const file = new File(['x'], 'a.pdf');
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    const event = reactEvent('drop', { files: [file] });
    act(() => result.current.dropProps.onDrop(event));
    expect(event.preventDefault).toHaveBeenCalled();
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(result.current.dragging).toBe(false);
  });

  it('a drop with no files list hands an empty array', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useInboxFileDrop(onFiles));
    const event = reactEvent('drop');
    event.dataTransfer.files = undefined;
    act(() => result.current.dropProps.onDrop(event));
    expect(onFiles).toHaveBeenCalledWith([]);
  });
});

describe('useInboxFileDrop — enabled=false (a panel or dialog covers the zone)', () => {
  it('shows no overlay and uploads nothing; dragenter is left alone, dragover and drop are cancelled so the browser never opens the file', () => {
    const onFiles = vi.fn();
    const { result } = renderHook(() => useInboxFileDrop(onFiles, { enabled: false }));
    const enter = reactEvent('dragenter');
    const over = reactEvent('dragover');
    const drop = reactEvent('drop', { files: [new File(['x'], 'a.pdf')] });
    act(() => {
      result.current.dropProps.onDragEnter(enter);
      result.current.dropProps.onDragOver(over);
      result.current.dropProps.onDrop(drop);
    });
    expect(result.current.dragging).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
    expect(enter.preventDefault).not.toHaveBeenCalled();
    expect(over.preventDefault).toHaveBeenCalled();
    expect(drop.preventDefault).toHaveBeenCalled();
  });

  it('a file dragover while off is cancelled with the copy effect, never none (a "none" drag fires dragleave instead of drop)', () => {
    const { result } = renderHook(() => useInboxFileDrop(vi.fn(), { enabled: false }));
    const over = dragEvent('dragover');
    result.current.dropProps.onDragOver(over);
    // the window-level guard runs after the zone: it must leave the zone's cursor alone
    window.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer.dropEffect).toBe('copy');
  });

  it('a dragover that is not a file is left alone while off', () => {
    const { result } = renderHook(() => useInboxFileDrop(vi.fn(), { enabled: false }));
    const over = reactEvent('dragover', { types: ['text/plain'] });
    result.current.dropProps.onDragOver(over);
    expect(over.preventDefault).not.toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe('move');
  });

  it('a file drop while off tells the page (onBlockedDrop) once, cancels the event and uploads nothing', () => {
    const onFiles = vi.fn();
    const onBlockedDrop = vi.fn();
    const { result } = renderHook(() => useInboxFileDrop(onFiles, { enabled: false, onBlockedDrop }));
    const drop = reactEvent('drop', { files: [new File(['x'], 'a.pdf')] });
    act(() => result.current.dropProps.onDrop(drop));
    expect(onBlockedDrop).toHaveBeenCalledTimes(1);
    expect(onFiles).not.toHaveBeenCalled();
    expect(drop.preventDefault).toHaveBeenCalled();
  });

  it('a drop that carries no files (text, a link) while off does not call onBlockedDrop and is not cancelled', () => {
    const onBlockedDrop = vi.fn();
    const { result } = renderHook(() => useInboxFileDrop(vi.fn(), { enabled: false, onBlockedDrop }));
    const drop = reactEvent('drop', { types: ['text/plain'] });
    act(() => result.current.dropProps.onDrop(drop));
    expect(onBlockedDrop).not.toHaveBeenCalled();
    expect(drop.preventDefault).not.toHaveBeenCalled();
  });

  it('while ON the drop uploads and never calls onBlockedDrop; while off without the option nothing throws', () => {
    const onFiles = vi.fn();
    const onBlockedDrop = vi.fn();
    const on = renderHook(() => useInboxFileDrop(onFiles, { enabled: true, onBlockedDrop }));
    act(() => on.result.current.dropProps.onDrop(reactEvent('drop', { files: [new File(['x'], 'a.pdf')] })));
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onBlockedDrop).not.toHaveBeenCalled();
    const off = renderHook(() => useInboxFileDrop(onFiles, { enabled: false }));
    expect(() => act(() => off.result.current.dropProps.onDrop(reactEvent('drop', { files: [new File(['x'], 'a.pdf')] })))).not.toThrow();
  });

  it('turning it off mid-drag forgets the drag: the overlay goes out', () => {
    const { result, rerender } = renderHook(({ enabled }) => useInboxFileDrop(vi.fn(), { enabled }), { initialProps: { enabled: true } });
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    expect(result.current.dragging).toBe(true);
    rerender({ enabled: false });
    expect(result.current.dragging).toBe(false);
  });

  it('turning it back on starts a clean drag count', () => {
    const { result, rerender } = renderHook(({ enabled }) => useInboxFileDrop(vi.fn(), { enabled }), { initialProps: { enabled: true } });
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    rerender({ enabled: false });
    rerender({ enabled: true });
    act(() => result.current.dropProps.onDragEnter(reactEvent('dragenter')));
    act(() => result.current.dropProps.onDragLeave(reactEvent('dragleave')));
    expect(result.current.dragging).toBe(false);
  });
});

describe('useInboxFileDrop — window-level guard against stray drops', () => {
  it('cancels a file dragover outside the zone and shows the "not allowed" cursor', () => {
    renderHook(() => useInboxFileDrop(vi.fn()));
    const event = dragEvent('dragover');
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(event.dataTransfer.dropEffect).toBe('none');
  });

  it('cancels a file drop outside the zone so the browser does not open the file', () => {
    renderHook(() => useInboxFileDrop(vi.fn()));
    const event = dragEvent('drop', { files: [new File(['x'], 'a.pdf')] });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves a non-file drag alone', () => {
    renderHook(() => useInboxFileDrop(vi.fn()));
    const over = dragEvent('dragover', { types: ['text/plain'] });
    const drop = dragEvent('drop', { types: ['text/uri-list'] });
    window.dispatchEvent(over);
    window.dispatchEvent(drop);
    expect(over.defaultPrevented).toBe(false);
    expect(over.dataTransfer.dropEffect).toBe('move');
    expect(drop.defaultPrevented).toBe(false);
  });

  it('leaves an event the zone already took (defaultPrevented) with its own cursor', () => {
    renderHook(() => useInboxFileDrop(vi.fn()));
    const event = dragEvent('dragover');
    event.dataTransfer.dropEffect = 'copy';
    event.preventDefault();
    window.dispatchEvent(event);
    expect(event.dataTransfer.dropEffect).toBe('copy');
  });

  it('keeps guarding while the zone is disabled (a panel is open)', () => {
    renderHook(() => useInboxFileDrop(vi.fn(), { enabled: false }));
    const event = dragEvent('drop', { files: [new File(['x'], 'a.pdf')] });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('removes its listeners on unmount', () => {
    const { unmount } = renderHook(() => useInboxFileDrop(vi.fn()));
    unmount();
    const over = dragEvent('dragover');
    const drop = dragEvent('drop');
    window.dispatchEvent(over);
    window.dispatchEvent(drop);
    expect(over.defaultPrevented).toBe(false);
    expect(drop.defaultPrevented).toBe(false);
  });

  it('adds exactly one dragover and one drop listener, and removes the same ones', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = renderHook(() => useInboxFileDrop(vi.fn()));
    const added = add.mock.calls.filter(([type]) => type === 'dragover' || type === 'drop');
    expect(added.map(([type]) => type).sort()).toEqual(['dragover', 'drop']);
    unmount();
    for (const [type, handler] of added) expect(remove).toHaveBeenCalledWith(type, handler);
    add.mockRestore();
    remove.mockRestore();
  });
});
