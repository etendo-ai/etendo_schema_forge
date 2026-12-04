import React, { useCallback, useContext, useMemo, useRef, useState } from 'react';
import useMediaQuery from '@/hooks/useMediaQuery.js';
import { RecordToolbarContext, BadgeScopeContext } from './RecordToolbarContext.js';
import { RECORD_TOOLBAR_BREAKPOINT } from './recordToolbarLayout.js';
import useRecordToolbarLayout from './useRecordToolbarLayout.js';
import OtherStatusesPanel, { PlusPillProbe } from './OtherStatusesPanel.jsx';

// Today's group markup (DetailView), kept verbatim for windows that did not opt in.
const BADGES_GROUP_CLS = 'flex items-center gap-2';
const ACTIONS_GROUP_CLS = 'flex items-center gap-2 min-w-0';

function ResponsiveRow({ className, children }) {
  const rowRef = useRef(null);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const itemsRef = useRef(new Map());
  const [registryVersion, setRegistryVersion] = useState(0);
  const registerItem = useCallback((id, entry) => {
    itemsRef.current.set(id, entry);
    setRegistryVersion((v) => v + 1);
  }, []);
  const unregisterItem = useCallback((id) => {
    if (itemsRef.current.delete(id)) setRegistryVersion((v) => v + 1);
  }, []);
  const capActive = useMediaQuery(`(max-width: ${RECORD_TOOLBAR_BREAKPOINT}px)`);
  const layout = useRecordToolbarLayout({ rowRef, leftRef, rightRef, itemsRef, capActive, registryVersion });

  const value = useMemo(() => {
    const descriptorRefs = (ids) => ids.map((id) => itemsRef.current.get(id)?.descriptorRef).filter(Boolean);
    return {
      registerItem,
      unregisterItem,
      leftRef,
      rightRef,
      hiddenActions: new Set(layout.hiddenActions),
      hiddenBadges: new Set(layout.hiddenBadges),
      overflowed: descriptorRefs(layout.hiddenActions),
      collapsedBadges: descriptorRefs(layout.hiddenBadges),
    };
    // registryVersion: an item that remounts under the same id brings a new descriptorRef while the
    // layout (id lists) stays the same object; without it the kebab would keep the unmounted item's
    // ref and call its stale onSelect.
  }, [layout, registryVersion, registerItem, unregisterItem]);

  return (
    <RecordToolbarContext.Provider value={value}>
      <div ref={rowRef} className={className} data-testid="record-toolbar" data-responsive="true">{children}</div>
    </RecordToolbarContext.Provider>
  );
}

/**
 * The record (form view) toolbar row of DetailView (ETP-5612). With `enabled` false — every window
 * that did not set `window.recordToolbarOverflow` — it renders exactly the row DetailView always
 * rendered. With `enabled` it provides the responsive toolbar context: right-group actions beyond
 * the cap move into ⋮ and left-group badges that do not fit collapse into "+N" (rules in
 * recordToolbarLayout.js).
 */
export default function RecordToolbarRow({ enabled = false, className, children }) {
  if (!enabled) return <div className={className}>{children}</div>;
  return <ResponsiveRow className={className} data-testid="ResponsiveRow__recordToolbar">{children}</ResponsiveRow>;
}

/** Left group: Cancel + status badges (+ "+N" when they collapse). */
export function RecordToolbarBadges({ children }) {
  const ctx = useContext(RecordToolbarContext);
  if (!ctx) return <div className={BADGES_GROUP_CLS}>{children}</div>;
  const collapsed = ctx.collapsedBadges.map((ref) => ref.current);
  return (
    <div ref={ctx.leftRef} className={`relative ${BADGES_GROUP_CLS} min-w-0`}>
      <BadgeScopeContext.Provider value>
        {children}
      </BadgeScopeContext.Provider>
      {collapsed.length > 0 && <OtherStatusesPanel badges={collapsed} data-testid="OtherStatusesPanel__recordToolbar" />}
      <PlusPillProbe count={Math.max(ctx.hiddenBadges.size, 9)} data-testid="PlusPillProbe__recordToolbar" />
    </div>
  );
}

/** Right group: actions, ⋮, save/process buttons, primary slot, indicator. */
export function RecordToolbarActions({ children }) {
  const ctx = useContext(RecordToolbarContext);
  if (!ctx) return <div className={ACTIONS_GROUP_CLS}>{children}</div>;
  return <div ref={ctx.rightRef} className={`relative ${ACTIONS_GROUP_CLS}`}>{children}</div>;
}
