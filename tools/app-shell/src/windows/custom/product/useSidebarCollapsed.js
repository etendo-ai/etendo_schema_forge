import { useCallback, useState } from 'react';
import { safeGetItem, safeSetItem } from '@/lib/safeStorage.js';

// Single global UI preference (not per product): is the product side panel collapsed to its strip
// (ETP-5908 RF-16). Storage can be unavailable or blocked, so every access is guarded and the
// state still works in memory.
export const SIDEBAR_COLLAPSED_KEY = 'etendo.product.sidebar.collapsed';

function readCollapsed() {
  return safeGetItem(SIDEBAR_COLLAPSED_KEY) === 'true';
}

function writeCollapsed(value) {
  safeSetItem(SIDEBAR_COLLAPSED_KEY, String(value));
}

export function useSidebarCollapsed() {
  // Lazy initialiser: read synchronously so a collapsed panel does not flash open on reload.
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const setCollapsed = useCallback((value) => {
    setCollapsedState(value);
    writeCollapsed(value);
  }, []);
  return [collapsed, setCollapsed];
}
