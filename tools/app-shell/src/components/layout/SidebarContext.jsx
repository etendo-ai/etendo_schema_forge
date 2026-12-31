import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { safeGetItem, safeSetItem } from '@/lib/safeStorage.js';

const SidebarContext = createContext(null);

const STORAGE_KEY = 'sidebar-expanded';

function readInitialExpanded() {
  return safeGetItem(STORAGE_KEY) === 'true';
}

export function SidebarProvider({ children }) {
  const [expanded, setExpanded] = useState(readInitialExpanded);

  const toggle = useCallback(() => {
    setExpanded((prev) => {
      const next = !prev;
      safeSetItem(STORAGE_KEY, String(next));
      return next;
    });
  }, []);

  const value = useMemo(() => ({ expanded, toggle }), [expanded, toggle]);

  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function useSidebar() {
  const ctx = useContext(SidebarContext);
  if (!ctx) {
    return { expanded: false, toggle: () => {} };
  }
  return ctx;
}
