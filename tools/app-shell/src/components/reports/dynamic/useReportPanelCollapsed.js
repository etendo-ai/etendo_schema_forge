import { useCallback, useEffect, useState } from 'react';
import { useAuthOptional } from '@etendo-ai/app-shell-core/auth';

const PREFIX = 'etendo.reports.panel.collapsed:';
const keyOf = (username) => `${PREFIX}${username || 'anonymous'}`;

// Tailwind's `md`, where the panel switches from a bar on top to a side column.
const MOBILE_QUERY = '(max-width: 767px)';

/** ETP-6511: with nothing stored, a phone-width screen starts with the panel collapsed. */
function viewportDefault() {
  try { return window.matchMedia?.(MOBILE_QUERY).matches ?? false; } catch { return false; }
}

// Storage can be absent or throw (private window, blocked site data): the panel works without it.
// A stored choice always wins over the viewport default.
function read(username) {
  let stored = null;
  try { stored = localStorage.getItem(keyOf(username)); } catch { /* no storage */ }
  return stored === null ? viewportDefault() : stored === '1';
}
function write(username, collapsed) {
  try { localStorage.setItem(keyOf(username), collapsed ? '1' : '0'); } catch { /* not remembered */ }
}

/**
 * ETP-6239 D8 — whether "Personalizar informe" is hidden, remembered per username (the favorites
 * pattern). `setCollapsed(v, { persist })`: a manual toggle persists (default); the automatic hide on
 * Mes/Trimestre passes `persist: false`, so it lasts for the session only.
 */
export function useReportPanelCollapsed() {
  const username = useAuthOptional()?.username ?? null;
  const [collapsed, setState] = useState(() => read(username));
  useEffect(() => { setState(read(username)); }, [username]);
  const setCollapsed = useCallback((value, { persist = true } = {}) => {
    setState(value);
    if (persist) write(username, value);
  }, [username]);
  return { collapsed, setCollapsed };
}
