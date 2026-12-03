import { useState, useEffect, useRef, useMemo } from 'react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useUI } from '@/i18n';

// Etendo context path prefix (e.g. "/etendo" in production, "" in local dev where
// Vite proxies /sws/* directly). Same logic as auth/api.js detectBaseUrl().
function getEtendoBase() {
  const path = window.location.pathname;
  const webIdx = path.indexOf('/web/');
  if (webIdx !== -1) return path.substring(0, webIdx);
  return import.meta.env.VITE_API_BASE || '';
}
export const ETENDO_BASE = getEtendoBase();

// ETP-6417: moved out of ReportViewerPage so the interactive reports' panels stop importing a page
// (the page re-exports it). `extraQuery` (ETP-6417, optional, e.g. `&categoryIds=a,b`) narrows the list the selector offers.
// Multi-select popup: shows selected tags + a "+" button that opens a modal with
// a searchable list and checkboxes. Used for Business Partner, Product, Project.
export function PopupMultiSelector({ selector, label, onChange, value = '', displayValue = '', displayNames = null, maxItems = Infinity, extraQuery = '' }) {
  const ui = useUI();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState([]);
  const [pending, setPending] = useState([]); // selection inside modal (not yet confirmed)
  // [{id, name}] committed to the report. Seeded once from `value`/`displayValue`
  // (the same comma / ", "-joined shape `confirm()` below writes into params/
  // `_display_<name>`) — without this, a deep-linked report (ETP-4898's "Open in
  // new tab" drill-down button, or any future one) renders correctly server-side
  // but this field shows empty chips, because this component otherwise never
  // reads its initial selection from props.
  const [confirmed, setConfirmed] = useState(() => {
    if (!value) return [];
    const ids = value.split(',').filter(Boolean);
    // `displayNames` (an array) is exact; the joined string splits wrongly on a name containing ", ".
    const names = displayNames ?? (displayValue ? displayValue.split(', ') : []);
    return ids.map((id, i) => ({ id, name: names[i] || id }));
  });
  // Frozen at openModal() time — "what was confirmed as of the last OK". Options matching
  // this snapshot float to the top of the list. Deliberately NOT derived from `pending`, so
  // checking a brand-new item mid-session doesn't make it jump up until the next reopen.
  const [openSnapshotIds, setOpenSnapshotIds] = useState(() => new Set());
  // ETP-5400 — without this, "options.length === 0 && query === ''" was the
  // ONLY signal the empty-state text relied on, so a selector with genuinely
  // zero records (e.g. no products assigned to any accounting entry) got
  // stuck on "Loading..." forever: the fetch had already resolved, but an
  // empty result looks identical to "still in flight" with no query typed.
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);
  const apiFetch = useApiFetch(ETENDO_BASE);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const t = setTimeout(() => {
      apiFetch(`/sws/report-selectors/${selector}?q=${encodeURIComponent(query)}${extraQuery}`)
        .then(r => r.json())
        .then(data => setOptions(Array.isArray(data) ? data : (data?.items ?? [])))
        .catch(() => setOptions([]))
        .finally(() => setLoading(false));
    }, query ? 300 : 0);
    return () => clearTimeout(t);
  }, [query, open, selector, apiFetch, extraQuery]);

  const openModal = () => {
    setPending([...confirmed]);
    setOpenSnapshotIds(new Set(confirmed.map(s => s.id)));
    setQuery('');
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const orderedOptions = useMemo(() => (
    [...options].sort((a, b) =>
      (openSnapshotIds.has(b.id) ? 1 : 0) - (openSnapshotIds.has(a.id) ? 1 : 0)
    )
  ), [options, openSnapshotIds]);

  const toggleItem = (item) => {
    const exists = pending.some(s => s.id === item.id);
    if (!exists && pending.length >= maxItems) return; // at the cap: the hint below says why
    setPending(exists ? pending.filter(s => s.id !== item.id) : [...pending, item]);
  };

  const confirm = () => {
    setConfirmed(pending);
    onChange(pending.map(s => s.id).join(','), pending.map(s => s.name).join(', '), pending.map(s => s.name));
    setOpen(false);
  };

  const removeConfirmed = (id) => {
    const next = confirmed.filter(s => s.id !== id);
    setConfirmed(next);
    onChange(next.map(s => s.id).join(','), next.map(s => s.name).join(', '), next.map(s => s.name));
  };

  const clearAll = () => {
    setConfirmed([]);
    onChange('', '', []);
  };

  const MAX_VISIBLE_TAGS = 3;
  const visibleTags = confirmed.slice(0, MAX_VISIBLE_TAGS);
  const hiddenCount = confirmed.length - MAX_VISIBLE_TAGS;

  // Sonar S3358 — extracted out of a nested ternary in the JSX below.
  let optionsListContent;
  if (loading) {
    optionsListContent = <p className="px-4 py-6 text-sm text-muted-foreground text-center">{ui('loading')}</p>;
  } else if (options.length === 0) {
    optionsListContent = <p className="px-4 py-6 text-sm text-muted-foreground text-center">{ui('noResults')}</p>;
  } else {
    optionsListContent = orderedOptions.map(o => {
      const isSelected = pending.some(s => s.id === o.id);
      return (
        <label key={o.id} data-testid="PopupMultiSelector__option" className={`flex items-center gap-3 px-4 py-2 hover:bg-muted/40 ${!isSelected && pending.length >= maxItems ? 'opacity-60' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={isSelected}
            disabled={!isSelected && pending.length >= maxItems}
            onChange={() => toggleItem(o)}
            className="w-4 h-4 accent-primary shrink-0"
          />
          <TruncatedText
            text={o.name}
            className="text-sm min-w-0"
            data-testid="TruncatedText__PopupMultiSelector" />
        </label>
      );
    });
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        {confirmed.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 mb-0.5">
            {visibleTags.map(s => (
              <span key={s.id} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-medium">
                {s.name}
                <button onClick={() => removeConfirmed(s.id)} className="ml-0.5 hover:text-destructive">&times;</button>
              </span>
            ))}
            {hiddenCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground text-[10px] font-medium">
                {ui('andNMore', { n: hiddenCount })}
              </span>
            )}
            <button
              onClick={clearAll}
              className="text-[10px] text-muted-foreground hover:text-destructive underline underline-offset-2 ml-1"
            >
              {ui('clearAll')}
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={openModal}
          data-testid="PopupMultiSelector__open"
          className="h-8 px-3 text-xs font-medium rounded-md border border-border bg-card hover:bg-muted/50 flex items-center gap-1.5 text-muted-foreground"
        >
          <span className="text-sm font-bold leading-none">+</span>
          {confirmed.length === 0 ? label : ui('editSelection')}
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/30" onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
          <div className="bg-card rounded-xl shadow-2xl w-[480px] max-h-[560px] flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
              <h3 className="text-sm font-semibold">{ui('selectLabelPrefix')} {label}</h3>
              <button onClick={() => setOpen(false)} className="text-lg leading-none text-muted-foreground hover:text-foreground">&times;</button>
            </div>
            <div className="px-4 py-2 border-b border-border/30">
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder={`${ui('Search')}...`}
                className="w-full h-8 px-2 text-sm border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-primary/30"
              />
            </div>
            <div className="flex-1 overflow-auto">
              {optionsListContent}
            </div>
            <div className="flex items-center justify-between px-4 py-3 border-t border-border/30 bg-muted/20">
              <span className="text-xs text-muted-foreground">{ui('selected', { count: pending.length })}<span role="status" data-testid="PopupMultiSelector__maxItems">{pending.length >= maxItems && ` · ${ui('dynamicReportMaxItems', { max: maxItems })}`}</span></span>
              <div className="flex gap-2">
                <button onClick={() => setOpen(false)} className="h-8 px-3 text-xs rounded-md border border-border hover:bg-muted/50">{ui('cancel')}</button>
                <button onClick={confirm} data-testid="PopupMultiSelector__confirm" className="h-8 px-3 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90">OK</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
