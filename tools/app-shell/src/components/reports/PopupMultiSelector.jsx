import { useState, useEffect, useRef, useMemo } from 'react';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { PlusIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tag } from '@/components/ui/tag';
import { TruncatedText } from '@/components/ui/truncated-text';
import { useUI } from '@/i18n';
import { prependCurrentSelection } from '@/components/contract-ui/selectorSelection.js';

// Etendo context path prefix (e.g. "/etendo" in production, "" in local dev where
// Vite proxies /sws/* directly). Same logic as auth/api.js detectBaseUrl().
function getEtendoBase() {
  const path = window.location.pathname;
  const webIdx = path.indexOf('/web/');
  if (webIdx !== -1) return path.substring(0, webIdx);
  return import.meta.env.VITE_API_BASE || '';
}
export const ETENDO_BASE = getEtendoBase();

// What `onChange` hands back as its 4th argument and the host passes back as `items`: `{ id, name }`, plus
// `active` ('Y' / 'N') only when the selector answered it. Callers that ignore it keep working.
const toItem = ({ id, name, active }) => (active === undefined ? { id, name } : { id, name, active });

// ETP-6417: moved out of ReportViewerPage so the interactive reports' panels stop importing a page
// (the page re-exports it). `extraQuery` (ETP-6417, optional, e.g. `&categoryIds=a,b`) narrows the list the selector offers.
// Multi-select popup: shows selected tags + a "+" button that opens a modal with
// a searchable list and checkboxes. Used for Business Partner, Product, Project.
export function PopupMultiSelector({ selector, label, onChange, value = '', displayValue = '', displayNames = null, items = null, maxItems = Infinity, extraQuery = '' }) {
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
  const [openSnapshot, setOpenSnapshot] = useState([]);
  const openSnapshotIds = useMemo(() => new Set(openSnapshot.map(s => s.id)), [openSnapshot]);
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
        .then(data => {
          setOptions(Array.isArray(data) ? data : (data?.items ?? []));
        })
        .catch(() => setOptions([]))
        .finally(() => setLoading(false));
    }, query ? 300 : 0);
    return () => clearTimeout(t);
  }, [query, open, selector, apiFetch, extraQuery]);

  // The chips are seeded from names only (and the picker remounts when they land), so a committed row takes its
  // `active` flag from the host's `items` (what an earlier pick or a link lookup answered): pinned on reopen it shows
  // the inactive marker as a search result does, and the next `onChange` hands the flag back for a row kept as it was.
  // No `items`, or no flag for that id: no marker, as before.
  const withActive = (list) => {
    const activeById = new Map((items ?? []).filter(i => i?.active !== undefined).map(i => [i.id, i.active]));
    return list.map(s => (s.active === undefined && activeById.has(s.id) ? { ...s, active: activeById.get(s.id) } : s));
  };

  const openModal = () => {
    const committed = withActive(confirmed);
    setPending(committed);
    setOpenSnapshot(committed);
    setQuery('');
    setOpen(true);
  };

  // The committed rows open checked and on top (CLAUDE.md "Pickers open on the committed value"). A committed row the
  // first page does not hold (a selector of hundreds of rows, e.g. System taxes) is pinned in front from the names the
  // chips already carry, through the shared `prependCurrentSelection` (no single committed value: `null`), so reopening
  // never depends on where the selection sorts. A typed search shows only what the server matched.
  const orderedOptions = useMemo(() => {
    const listed = query ? options : prependCurrentSelection(options, openSnapshot, null);
    return [...listed].sort((a, b) =>
      (openSnapshotIds.has(b.id) ? 1 : 0) - (openSnapshotIds.has(a.id) ? 1 : 0)
    );
  }, [options, openSnapshot, openSnapshotIds, query]);

  const toggleItem = (item) => {
    const exists = pending.some(s => s.id === item.id);
    if (!exists && pending.length >= maxItems) return; // at the cap: the hint below says why
    setPending(exists ? pending.filter(s => s.id !== item.id) : [...pending, item]);
  };

  const confirm = () => {
    setConfirmed(pending);
    onChange(pending.map(s => s.id).join(','), pending.map(s => s.name).join(', '), pending.map(s => s.name), pending.map(toItem));
    setOpen(false);
  };

  const removeConfirmed = (id) => {
    const next = withActive(confirmed.filter(s => s.id !== id));
    setConfirmed(next);
    onChange(next.map(s => s.id).join(','), next.map(s => s.name).join(', '), next.map(s => s.name), next.map(toItem));
  };

  const clearAll = () => {
    setConfirmed([]);
    onChange('', '', [], []);
  };

  const MAX_VISIBLE_TAGS = 3;
  const visibleTags = confirmed.slice(0, MAX_VISIBLE_TAGS);
  const hiddenCount = confirmed.length - MAX_VISIBLE_TAGS;

  // Sonar S3358 — extracted out of a nested ternary in the JSX below.
  let optionsListContent;
  if (loading) {
    optionsListContent = <p className="px-4 py-6 text-sm text-muted-foreground text-center">{ui('loading')}</p>;
  } else if (orderedOptions.length === 0) {
    optionsListContent = <p className="px-4 py-6 text-sm text-muted-foreground text-center">{ui('noResults')}</p>;
  } else {
    optionsListContent = orderedOptions.map(o => {
      const isSelected = pending.some(s => s.id === o.id);
      const atCap = !isSelected && pending.length >= maxItems;
      // The whole row is the Checkbox's label: one native toggle per click, no row handler to double-fire.
      return (
        <Checkbox
          key={o.id}
          checked={isSelected}
          disabled={atCap}
          onChange={() => toggleItem(o)}
          className={`w-full gap-3 px-4 py-2 hover:bg-muted/50 ${atCap ? 'opacity-60' : ''}`}
          data-testid="PopupMultiSelector__option"
        >
          <TruncatedText
            text={o.name}
            className="text-sm min-w-0"
            data-testid="TruncatedText__PopupMultiSelector" />
          {/* A selector that also lists inactive rows flags them (`active: 'N'`, e.g. a since-deactivated tax still on invoices). */}
          {o.active === 'N' && <span className="text-xs text-muted-foreground shrink-0" data-testid="PopupMultiSelector__inactive">{ui('selectorOptionInactive')}</span>}
        </Checkbox>
      );
    });
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        {confirmed.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 mb-0.5">
            {visibleTags.map(s => (
              <Tag
                key={s.id}
                variant="blue"
                className="gap-1 max-w-full min-w-0"
                data-testid="Tag__3060aa">
                <span className="truncate min-w-0">{s.name}</span>
                <button
                  type="button"
                  onClick={() => removeConfirmed(s.id)}
                  aria-label={ui('dynamicReportRemoveFilter', { label: s.name })}
                  className="rounded-full hover:text-destructive focus-visible:outline focus-visible:outline-2"
                >
                  <XIcon className="w-3 h-3" aria-hidden="true" data-testid="XIcon__3060aa" />
                </button>
              </Tag>
            ))}
            {hiddenCount > 0 && <Tag variant="neutral" data-testid="Tag__3060aa">{ui('andNMore', { n: hiddenCount })}</Tag>}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto px-1 text-xs text-muted-foreground"
              onClick={clearAll}
              data-testid="Button__3060aa">
              {ui('clearAll')}
            </Button>
          </div>
        )}
        <Button type="button" variant="outline" className="justify-start text-muted-foreground" onClick={openModal} data-testid="PopupMultiSelector__open">
          <PlusIcon aria-hidden="true" data-testid="PlusIcon__3060aa" />
          {confirmed.length === 0 ? label : ui('editSelection')}
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen} data-testid="Dialog__3060aa">
        {/* The core DialogContent brings its own (translated) close X; z-60 so it opens above a Sheet too. */}
        <DialogContent
          className="z-[60] flex max-h-[560px] max-w-[480px] flex-col gap-0 p-0"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => { e.preventDefault(); inputRef.current?.focus(); }}
          data-testid="DialogContent__3060aa">
          <DialogHeader
            className="px-4 py-3 border-b border-border-subtle"
            data-testid="DialogHeader__3060aa">
            <DialogTitle className="text-sm" data-testid="DialogTitle__3060aa">{ui('selectLabelPrefix')} {label}</DialogTitle>
          </DialogHeader>
          <div className="px-4 py-2 border-b border-border-subtle">
            <Input
              ref={inputRef}
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={`${ui('search')}...`}
              aria-label={ui('search')}
              data-testid="Input__3060aa" />
          </div>
          <div className="flex-1 overflow-auto">
            {optionsListContent}
          </div>
          <DialogFooter
            className="flex-row items-center justify-between sm:justify-between px-4 py-3 border-t border-border-subtle"
            data-testid="DialogFooter__3060aa">
            <span className="text-xs text-muted-foreground">{ui('selected', { count: pending.length })}<span role="status" data-testid="PopupMultiSelector__maxItems">{pending.length >= maxItems && ` · ${ui('dynamicReportMaxItems', { max: maxItems })}`}</span></span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOpen(false)}
                data-testid="Button__3060aa">{ui('cancel')}</Button>
              <Button type="button" size="sm" onClick={confirm} data-testid="PopupMultiSelector__confirm">{ui('accept')}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
