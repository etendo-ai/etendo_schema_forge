import { useCallback, useEffect, useRef, useState } from 'react';

/** Whether a drag carries files (not text or a link dragged from the page). */
export function dragHasFiles(event) {
  return Array.from(event?.dataTransfer?.types ?? []).includes('Files');
}

/**
 * ETP-6361 — blocks dropping a file anywhere the inbox did not take it. Without this the browser
 * opens (navigates to) a file dropped outside the drop zone, losing the page. It runs at `window`
 * level, AFTER the drop container's own handlers (they are React handlers, delegated at the root,
 * which is below `window`): an event the container already took (`defaultPrevented`) is left alone,
 * anything else carrying files is cancelled and shown with the "not allowed" cursor.
 */
function useBlockStrayFileDrops() {
  useEffect(() => {
    const onDragOver = (event) => {
      if (!dragHasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    const onDrop = (event) => {
      if (!dragHasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);
}

/**
 * ETP-6049 — drag-and-drop of files over the whole inbox. Returns the props to spread on the
 * drop container and whether the "drop to upload" overlay must show.
 *
 * Child elements fire their own dragenter/dragleave, so a depth counter (not the last event)
 * decides when the drag really left the container; without it the overlay flickers.
 *
 * ETP-6361: `enabled` turns the zone off while a panel or dialog covers it (the review drawer and the
 * confirm / discard dialogs render inside the container's React tree, so their drag events bubble
 * here): nothing is accepted and no overlay shows, and the window-level guard keeps the browser from
 * opening a file dropped there.
 *
 * ETP-6843: `onBlockedDrop` (optional) is called when files are dropped while the zone is off, so the page can say
 * why nothing was uploaded. While off the zone still cancels dragover (without a 'none' effect, which would turn the
 * drop into a dragleave in a real browser) and cancels the drop itself (the browser must not open the file).
 *
 * @param {(files: File[]) => void} onFiles
 * @param {{enabled?: boolean, onBlockedDrop?: () => void}} [options]
 */
export function useInboxFileDrop(onFiles, { enabled = true, onBlockedDrop } = {}) {
  const [dragging, setDragging] = useState(false);
  const depthRef = useRef(0);
  useBlockStrayFileDrops();

  // A panel opened mid-drag: forget the drag in progress, so nothing stays lit when it closes.
  useEffect(() => {
    if (enabled) return;
    depthRef.current = 0;
    setDragging(false);
  }, [enabled]);

  const onDragEnter = useCallback((event) => {
    if (!enabled || !dragHasFiles(event)) return;
    event.preventDefault();
    depthRef.current += 1;
    setDragging(true);
  }, [enabled]);

  const onDragOver = useCallback((event) => {
    if (!dragHasFiles(event)) return;
    // Required, or the browser opens the file instead of dropping it here. It also holds while the zone is
    // off: a drag whose effect ends up 'none' makes the browser fire `dragleave` instead of `drop`, so the
    // blocked-drop notice would never run. The drop is accepted by the browser and refused by onDrop.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDragLeave = useCallback((event) => {
    if (!enabled || !dragHasFiles(event)) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) setDragging(false);
  }, [enabled]);

  const onDrop = useCallback((event) => {
    if (!dragHasFiles(event)) return;
    if (!enabled) {
      // Cancelled so the browser does not open the file, then the page is told why nothing was uploaded.
      event.preventDefault();
      onBlockedDrop?.();
      return;
    }
    event.preventDefault();
    depthRef.current = 0;
    setDragging(false);
    onFiles(Array.from(event.dataTransfer.files ?? []));
  }, [enabled, onFiles, onBlockedDrop]);

  return { dragging, dropProps: { onDragEnter, onDragOver, onDragLeave, onDrop } };
}
