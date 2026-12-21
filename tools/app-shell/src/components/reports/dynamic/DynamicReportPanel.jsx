import { CaretLeftIcon, CaretRightIcon, SlidersHorizontalIcon } from '@phosphor-icons/react';
import { badgeVariants } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DateField } from '@/components/ui/date-field';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/forms/fields.jsx';
import SegmentedTabs from '@/components/contract-ui/SegmentedTabs.jsx';
import { PopupMultiSelector } from '@/components/reports/PopupMultiSelector.jsx';
import { MAX_PICKER_IDS } from './reportUrlState.js';
import ReportSelect from './ReportSelect.jsx';
import { ReportIconButton } from './reportChrome.jsx';
import { useUI } from '@/i18n';
import { cn } from '@/lib/utils';

const SHORTCUTS = [
  ['month', 'dynamicReportMonth'],
  ['quarter', 'dynamicReportQuarter'],
  ['year', 'dynamicReportYear'],
];
// ETP-6083: the end-date shortcuts a contract offers on Hasta (`dateTo.shortcuts`).
const END_SHORTCUTS = {
  today: 'dynamicReportToday',
  lastMonthEnd: 'dynamicReportLastMonthEnd',
  lastQuarterEnd: 'dynamicReportLastQuarterEnd',
  lastFiscalYearEnd: 'dynamicReportLastFiscalYearEnd',
};
/** The compact end-date shortcut wording ("Fin mes ant.") of the single-date reports (Stock, Aging). */
export const SHORT_END_SHORTCUT_KEYS = Object.freeze({
  today: 'stockReportToday',
  lastMonthEnd: 'stockReportLastMonthEnd',
  lastQuarterEnd: 'stockReportLastQuarterEnd',
  lastFiscalYearEnd: 'stockReportLastYearEnd',
});
const COMPARISONS = [
  ['', 'dynamicReportNoComparison'],
  ['same-last-year', 'dynamicReportSamePeriodLastYear'],
  ['previous', 'dynamicReportPreviousPeriod'],
];

const COLUMN_OPTIONS = [
  ['total', 'dynamicReportColumnsTotal'],
  ['month', 'dynamicReportColumnsMonth'],
  ['quarter', 'dynamicReportColumnsQuarter'],
];

const PANEL_ID = 'dynamic-report-panel';
// The core Input fills with `bg-muted` (the grey of a form field on the page); inside this card the other controls (date, select) are white, so a number input there would read as read-only. Merged over the default by `cn`.
export const PANEL_INPUT_CLASS = 'bg-card';
const DEFAULT_PICKERS = Object.freeze([{ name: 'bPartnerId', selector: 'bpartner' }, { name: 'productId', selector: 'product' }]);
// An account range bound is one account; every other filter (the ledger's account list too) takes a list.
const maxItemsOf = ({ selector, multi }) => (selector === 'account' && !multi ? 1 : MAX_PICKER_IDS);
const fieldId = (name) => `DynamicReportPanel__field-${name}`;

export function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border/40 px-3 py-3 first:border-t-0">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** ETP-6513: a contract `list` parameter as checkboxes; the value is the checked values comma-joined (none = no filter). */
function ListFilter({ name, label, options, value, onChange }) {
  const checked = new Set(String(value || '').split(',').filter(Boolean));
  const flip = (v) => {
    if (checked.has(v)) checked.delete(v); else checked.add(v);
    // Kept in the options' order, so the same choice is always the same value (URL, request, cache).
    onChange({ [name]: options.map((o) => o.value).filter((o) => checked.has(o)).join(',') });
  };
  return (
    <fieldset data-testid={`DynamicReportPanel__list-${name}`}>
      <legend className="text-sm font-medium text-foreground">{label}</legend>
      <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 mt-1.5">
        {options.map((o) => (
          <Checkbox key={o.value} className="text-sm" checked={checked.has(o.value)} onChange={() => flip(o.value)} data-testid={`DynamicReportPanel__list-${name}-${o.value}`}>
            {o.label}
          </Checkbox>
        ))}
      </div>
    </fieldset>
  );
}

/** ETP-6618: a contract `select` parameter the view offers in the panel, as a single select. */
function SelectFilter({ name, label, options, value, onChange }) {
  return (
    <Field label={label} htmlFor={fieldId(name)} data-testid="Field__f52339">
      <ReportSelect
        id={fieldId(name)}
        value={value ?? ''}
        onChange={(v) => onChange({ [name]: v })}
        options={options}
        testId={`DynamicReportPanel__select-${name}`}
        data-testid="ReportSelect__f52339" />
    </Field>
  );
}

/** The `selects` of one section, in the order the view lists them. */
const selectsIn = (selects, section) => selects.filter((s) => (s.section ?? 'filters') === section);

/** The org picker's options. */
export const orgOptions = (orgs) => orgs.map((o) => ({ value: o.id, label: o.name }));

/** The expand-all / collapse-all buttons, shared by every panel. */
export function FoldButtons({ ui, onExpandAll, onCollapseAll }) {
  return (
    <div className="flex gap-2">
      <Button variant="outline" size="sm" onClick={onExpandAll} data-testid="DynamicReportPanel__expandAll">{ui('expandAll')}</Button>
      <Button variant="outline" size="sm" onClick={onCollapseAll} data-testid="DynamicReportPanel__collapseAll">{ui('collapseAll')}</Button>
    </div>
  );
}

/** The end-date shortcuts (ETP-6083) as a 2-column pressed-button group; a shortcut with no date is disabled. `keys` maps kind → i18n key. */
export function EndShortcuts({ kinds, keys, shortcut, dates, onShortcut, ariaLabel }) {
  const ui = useUI();
  return (
    <SegmentedTabs
      toggle
      columns={2}
      ariaLabel={ariaLabel}
      items={kinds.map((kind) => ({ key: kind, label: ui(keys[kind]), disabled: !dates[kind], testId: `DynamicReportPanel__shortcut-${kind}` }))}
      active={kinds.indexOf(shortcut)}
      onChange={(i) => onShortcut(kinds[i])}
      data-testid="SegmentedTabs__f52339" />
  );
}

/**
 * ETP-6080 — "Personalizar informe" for the dynamic view: every control applies on change (there is
 * no "Generar informe"). Labels come from the report contract (`label(name)`, `sectionLabel(id)`)
 * where it has them. The org picker only shows when the role reaches more than one organization.
 *
 * ETP-6084: the filters (`pickers`), the option toggles (`toggles`) and the grouping options (`groupByOptions`)
 * come from the report's contract; the defaults are the P&L's own (contact and product, nothing else).
 *
 * ETP-6417: `customSections` (a node) replaces the accounting sections between the header and "Limpiar filtros": the Stock
 * report's panel keeps the header, the collapse strip and the reset button of this one and brings its own sections.
 *
 * ETP-6513: `lists` (a contract `list` parameter: `{ name, options: [{ value, label }] }`, its value the checked
 * values comma-joined, none = no filter) and `numbers` (a contract `number` parameter, digits only) add filters;
 * the account level select shows only when the report has levels.
 *
 * ETP-6618: `selects` (`{ name, options: [{ value, label }], section }`) adds single selects: `section: 'periodo'` at the
 * end of the period, `'filters'` (the default) at the end of the filters, any other id in a section of its own after the
 * filters, titled `sectionLabel(id)`. `groupByNone: false` drops the "Sin agrupar" option of the grouping (a report whose
 * view is always grouped). Both default to what the panel did before.
 */
export default function DynamicReportPanel({
  state, onChange, onShortcut, onPickYear, onLevel, onExpandAll, onCollapseAll, onReset,
  shortcut, yearId, years, orgs, splitDimensions, levelOptions, label, sectionLabel, noFiscalYear, selectorOf, endShortcuts = null, ledgerStart = false, compareOptions = null, endShortcutDates = {},
  offers = { columns: true, compare: true, splitBy: true }, pickers = DEFAULT_PICKERS, toggles = [], groupByOptions = null, collapsed = false, onToggleCollapsed, activeFilterCount = 0, collapseRef, expandRef,
  side = 'left', lists = [], numbers = [], selects = [], groupByNone = true,
  customSections = null,
}) {
  const ui = useUI();
  // ETP-6511: the panel sits on `side` (REPORT_LAYOUT.filtersSide); its border faces the report and collapsing points to its edge.
  const right = side === 'right';
  const edgeBorder = right ? 'md:border-l' : 'md:border-r';
  const ExpandIcon = right ? CaretLeftIcon : CaretRightIcon;
  const CollapseIcon = right ? CaretRightIcon : CaretLeftIcon;
  const toggleLabel = ui(collapsed ? 'dynamicReportShowPanel' : 'dynamicReportHidePanel');
  const selectFilter = (sel) => <SelectFilter key={sel.name} name={sel.name} label={label(sel.name)} options={sel.options} value={state[sel.name]} onChange={onChange} data-testid="SelectFilter__f52339" />;
  const ownSections = [...new Set(selects.map((sel) => sel.section ?? 'filters'))].filter((id) => id !== 'periodo' && id !== 'filters');
  if (collapsed) {
    // Desktop: a narrow strip; mobile: a bar across the top. Both keep the filters one click away.
    return (
      <aside className={cn('shrink-0 flex md:flex-col items-center gap-2 bg-card border-b md:border-b-0 border-border/30 px-3 py-2 md:w-10 md:px-0 md:py-3', edgeBorder)} data-testid="DynamicReportPanel__strip">
        <ReportIconButton
          buttonRef={expandRef}
          aria-expanded={false}
          label={toggleLabel}
          className="relative max-md:w-full max-md:justify-start max-md:px-2"
          onClick={() => onToggleCollapsed?.(false)}
          testId="DynamicReportPanel__expand"
          data-testid="ReportIconButton__f52339">
          <ExpandIcon className="hidden md:block" data-testid="ChevronRight__panel" />
          <SlidersHorizontalIcon className="md:hidden" data-testid="SlidersHorizontal__panel" />
          {activeFilterCount > 0 && (
            // A span (not Badge's div): it sits inside a <button>, which only takes phrasing content.
            <span className={cn(badgeVariants(), 'absolute -top-1 -right-1 h-4 min-w-4 justify-center rounded-full px-1 py-0 text-xs leading-4 shadow-none')} aria-label={ui('dynamicReportActiveFilters', { count: activeFilterCount })} data-testid="DynamicReportPanel__activeCount">
              {activeFilterCount}
            </span>
          )}
          <span className="text-sm font-semibold md:hidden">{ui('customizeReport')}</span>
        </ReportIconButton>
      </aside>
    );
  }
  return (
    <aside id={PANEL_ID} className={cn('w-full md:w-72 shrink-0 flex flex-col bg-card border-b md:border-b-0 border-border/30 overflow-y-auto max-h-[60vh] md:max-h-none', edgeBorder)} data-testid="DynamicReportPanel">
      <div className="px-3 pt-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{ui('customizeReport')}</h2>
          <p className="text-xs text-muted-foreground mt-1">{ui('dynamicReportLiveHint')}</p>
        </div>
        {onToggleCollapsed && (
          <ReportIconButton
            buttonRef={collapseRef}
            aria-expanded
            aria-controls={PANEL_ID}
            label={toggleLabel}
            onClick={() => onToggleCollapsed(true)}
            testId="DynamicReportPanel__collapse"
            data-testid="ReportIconButton__f52339">
            <CollapseIcon data-testid="ChevronLeft__panel" />
          </ReportIconButton>
        )}
      </div>

      {customSections ?? (<>
      <Section title={sectionLabel('periodo')} data-testid="Section__f52339">
        <div className="grid grid-cols-1 gap-2">{/* stacked: two dates side by side clip the year (ETP-6722 obs 7) */}
          <Field
            label={ledgerStart ? ui('dynamicReportLedgerStart') : label('dateFrom')}
            htmlFor={fieldId('dateFrom')}
            data-testid="Field__f52339">
            <DateField id={fieldId('dateFrom')} value={state.dateFrom} onChange={(v) => onChange({ dateFrom: v })} data-testid="DynamicReportPanel__dateFrom" />
          </Field>
          <Field
            label={label('dateTo')}
            htmlFor={fieldId('dateTo')}
            data-testid="Field__f52339">
            <DateField id={fieldId('dateTo')} value={state.dateTo} onChange={(v) => onChange({ dateTo: v })} data-testid="DynamicReportPanel__dateTo" />
          </Field>
        </div>
        {ledgerStart && <p className="text-xs text-muted-foreground" data-testid="DynamicReportPanel__ledgerStartHint">{ui('dynamicReportLedgerStartHint')}</p>}
        {endShortcuts ? (
          <EndShortcuts
            kinds={endShortcuts.filter((kind) => END_SHORTCUTS[kind])}
            keys={END_SHORTCUTS}
            shortcut={shortcut}
            dates={endShortcutDates}
            onShortcut={onShortcut}
            ariaLabel={label('dateTo')}
            data-testid="EndShortcuts__f52339" />
        ) : (
          <SegmentedTabs
            toggle
            fill
            ariaLabel={sectionLabel('periodo')}
            items={SHORTCUTS.map(([kind, key]) => ({ key: kind, label: ui(key), testId: `DynamicReportPanel__shortcut-${kind}` }))}
            active={SHORTCUTS.findIndex(([kind]) => kind === shortcut)}
            onChange={(i) => onShortcut(SHORTCUTS[i][0])}
            data-testid="SegmentedTabs__f52339" />
        )}
        {years.length > 0 && (
          <Field
            label={ui('dynamicReportFiscalYear')}
            htmlFor={fieldId('year')}
            data-testid="Field__f52339">
            <ReportSelect
              id={fieldId('year')}
              value={yearId ?? ''}
              onChange={(v) => onPickYear(years.find((y) => y.id === v))}
              options={[{ value: '', label: ui('selectPlaceholder') }, ...years.map((y) => ({ value: y.id, label: y.name }))]}
              testId="DynamicReportPanel__year"
              data-testid="ReportSelect__f52339" />
          </Field>
        )}
        {noFiscalYear && <p className="text-xs text-muted-foreground" data-testid="DynamicReportPanel__noFiscalYear">{ui('dynamicReportNoFiscalYear')}</p>}
        {selectsIn(selects, 'periodo').map(selectFilter)}
      </Section>

      <Section title={ui('filters')} data-testid="Section__f52339">
        {orgs.length > 1 && (
          <Field
            label={label('orgId')}
            htmlFor={fieldId('orgId')}
            data-testid="Field__f52339">
            <ReportSelect
              id={fieldId('orgId')}
              value={state.orgId}
              onChange={(v) => onChange({ orgId: v })}
              options={orgOptions(orgs)}
              testId="DynamicReportPanel__org"
              data-testid="ReportSelect__f52339" />
          </Field>
        )}
        {pickers.map((picker) => {
          const { name, selector } = picker;
          const named = state[`_display_${name}`] ? '-named' : '';
          return (
          <div key={name} className="space-y-1.5" data-testid={`DynamicReportPanel__picker-${name}`}>
            <span className="text-sm font-medium text-foreground">{label(name)}</span>
            <PopupMultiSelector
              // Remounts when the restored names land (the selector seeds its chips from props only once).
              key={`${state[name] ? 'set' : 'empty'}${named}`}
              selector={selectorOf?.(name) ?? selector}
              label={label(name)}
              value={state[name]}
              displayValue={state[`_display_${name}`]}
              displayNames={state[`_names_${name}`]}
              items={state[`_items_${name}`]}
              maxItems={maxItemsOf(picker)}
              paged={picker.paged !== false}
              secondaryKey={picker.secondaryKey ?? null}
              onChange={(ids, names, list, items) => onChange({ [name]: ids, [`_display_${name}`]: names, [`_names_${name}`]: list, [`_items_${name}`]: items ?? null })}
              data-testid={`DynamicReportPanel__${name}`}
            />
          </div>
          );
        })}
        {numbers.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            {numbers.map((name) => (
              <Field
                key={name}
                label={label(name)}
                htmlFor={fieldId(name)}
                data-testid="Field__f52339">
                <Input
                  id={fieldId(name)}
                  type="text"
                  inputMode="numeric"
                  className={PANEL_INPUT_CLASS}
                  value={state[name] ?? ''}
                  onChange={(e) => onChange({ [name]: e.target.value.replace(/\D/g, '').slice(0, 9) })}
                  data-testid={`DynamicReportPanel__number-${name}`}
                />
              </Field>
            ))}
          </div>
        )}
        {lists.map(({ name, options }) => (
          <ListFilter key={name} name={name} label={label(name)} options={options} value={state[name]} onChange={onChange} data-testid="ListFilter__f52339" />
        ))}
        {selectsIn(selects, 'filters').map(selectFilter)}
      </Section>

      {ownSections.map((id) => (
        <Section key={id} title={sectionLabel(id)} data-testid="Section__f52339">
          {selectsIn(selects, id).map(selectFilter)}
        </Section>
      ))}

      <Section title={sectionLabel('agrupacion')} data-testid="Section__f52339">
        {levelOptions.length > 0 && <Field
          label={label('accountLevel')}
          htmlFor={fieldId('level')}
          data-testid="Field__f52339">
          <ReportSelect
            id={fieldId('level')}
            value={state.level}
            onChange={onLevel}
            options={levelOptions}
            testId="DynamicReportPanel__level"
            data-testid="ReportSelect__f52339" />
        </Field>}
        <FoldButtons
          ui={ui}
          onExpandAll={onExpandAll}
          onCollapseAll={onCollapseAll}
          data-testid="FoldButtons__f52339" />
        {groupByOptions && <Field
          label={label('groupBy')}
          htmlFor={fieldId('groupBy')}
          data-testid="Field__f52339">
          <ReportSelect
            id={fieldId('groupBy')}
            value={state.groupBy ?? ''}
            onChange={(v) => onChange({ groupBy: v })}
            options={!groupByNone || groupByOptions.some((o) => o.value === '') ? groupByOptions : [{ value: '', label: ui('dynamicReportNoGrouping') }, ...groupByOptions]}
            testId="DynamicReportPanel__groupBy"
            data-testid="ReportSelect__f52339" />
        </Field>}
        {offers.splitBy && <Field
          label={ui('dynamicReportSplitBy')}
          htmlFor={fieldId('splitBy')}
          data-testid="Field__f52339">
          <ReportSelect
            id={fieldId('splitBy')}
            value={state.splitBy}
            onChange={(v) => onChange({ splitBy: v })}
            options={[{ value: '', label: ui('dynamicReportNoSplit') }, ...splitDimensions]}
            testId="DynamicReportPanel__splitBy"
            data-testid="ReportSelect__f52339" />
        </Field>}
      </Section>

      {toggles.length > 0 && <Section title={sectionLabel('opciones') || ui('dynamicReportOptions')} data-testid="Section__f52339">
        {toggles.map((name) => (
          <Checkbox key={name} className="text-sm" checked={Boolean(state[name])} onChange={(e) => onChange({ [name]: e.target.checked })} data-testid={`DynamicReportPanel__toggle-${name}`}>
            {label(name)}
          </Checkbox>
        ))}
      </Section>}

      {(offers.columns || offers.compare) && <Section title={sectionLabel('comparacion') || ui('dynamicReportComparison')} data-testid="Section__f52339">
        {offers.columns && <Field
          label={ui('dynamicReportColumns')}
          htmlFor={fieldId('columns')}
          data-testid="Field__f52339">
          <ReportSelect
            id={fieldId('columns')}
            value={state.columns}
            onChange={(v) => onChange({ columns: v })}
            options={COLUMN_OPTIONS.map(([value, key]) => ({ value, label: ui(key) }))}
            testId="DynamicReportPanel__columns"
            data-testid="ReportSelect__f52339" />
        </Field>}
        {offers.compare && <Field
          label={label('compareTo')}
          htmlFor={fieldId('compare')}
          data-testid="Field__f52339">
          <ReportSelect
            id={fieldId('compare')}
            value={state.compare}
            onChange={(v) => onChange({ compare: v })}
            options={(compareOptions ?? COMPARISONS.map(([value, key]) => [value, ui(key)])).map(([value, text]) => ({ value, label: text }))}
            testId="DynamicReportPanel__compare"
            data-testid="ReportSelect__f52339" />
        </Field>}
        {offers.compare && offers.movements && state.compare && (
          <Checkbox className="text-sm" checked={Boolean(state.compareMovements)} onChange={(e) => onChange({ compareMovements: e.target.checked })} data-testid="DynamicReportPanel__compareMovements">
            {ui('dynamicReportCompareMovements')}
          </Checkbox>
        )}
      </Section>}

      </>)}

      <div className="px-3 py-3 border-t border-border/40">
        <Button variant="outline" className="w-full" onClick={onReset} data-testid="DynamicReportPanel__reset">{ui('resetFilters')}</Button>
      </div>
    </aside>
  );
}
