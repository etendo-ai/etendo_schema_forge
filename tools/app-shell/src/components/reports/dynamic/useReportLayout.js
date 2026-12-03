import { useEffect, useMemo, useRef } from 'react';
import { REPORT_LAYOUT, resolveReportLayout } from './reportLayout.js';
import { useReportPanelCollapsed } from './useReportPanelCollapsed.js';
import { REPORT_EVENTS } from './reportTelemetry.js';

/**
 * ETP-6511 — the template's state, for any dynamic report view: the resolved `layout` opt-outs and
 * the "Personalizar informe" panel (collapsed or not, focus, `report_panel_toggled`).
 *
 * - `togglePanel(collapsed, trigger?, opts?)`: a user or automatic hide/show; emits the event and moves
 *   focus to the button that replaces the one the user was on (ETP-6239 D8).
 * - `autoCollapse(key)`: hides the panel for the session when `key` is in `layout.autoCollapseOn`
 *   (`trigger: 'auto_<key>'`, nothing saved).
 * - `restored`: `{ [key]: boolean }`, what was already on when the view mounted (a restored link).
 *   Such a key hides the panel silently, once: nothing the user did, so no event and no focus move.
 *
 * A `fixed` panel never collapses and a `none` panel does not exist: both ignore the stored state.
 */
export function useReportLayout(report, { emit, restored = {} } = {}) {
  const layout = useMemo(() => resolveReportLayout(report), [report]);
  const collapsible = layout.filters === 'collapsible';
  const panel = useReportPanelCollapsed();
  const collapsed = collapsible && panel.collapsed;
  const collapseRef = useRef(null);
  const expandRef = useRef(null);
  const focusAfter = useRef(null);

  const togglePanel = (next, trigger, opts) => {
    if (!collapsible) return;
    emit?.(REPORT_EVENTS.PANEL_TOGGLED, { panelState: next ? 'collapsed' : 'expanded', trigger: trigger ?? 'user', outcome: 'success' });
    focusAfter.current = next ? expandRef : collapseRef;
    panel.setCollapsed(next, opts);
  };
  const autoCollapse = (key) => {
    if (layout.autoCollapseOn.includes(key) && !collapsed) togglePanel(true, `auto_${key}`, { persist: false });
  };

  const restoredOnMount = useRef(restored);
  useEffect(() => {
    if (collapsible && !panel.collapsed && layout.autoCollapseOn.some((key) => restoredOnMount.current[key])) {
      panel.setCollapsed(true, { persist: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);
  useEffect(() => {
    focusAfter.current?.current?.focus();
    focusAfter.current = null;
  }, [collapsed]);

  // The panel's collapse button only exists on a collapsible panel.
  const onToggleCollapsed = collapsible ? togglePanel : undefined;
  return { layout, side: REPORT_LAYOUT.filtersSide, collapsed, collapsible, collapseRef, expandRef, togglePanel, onToggleCollapsed, autoCollapse };
}
