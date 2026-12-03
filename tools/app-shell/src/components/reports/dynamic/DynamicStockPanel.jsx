import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { PopupMultiSelector } from '@/components/reports/PopupMultiSelector.jsx';
import { useUI } from '@/i18n';
import { cn } from '@/lib/utils';
import DynamicReportPanel, { Section, selectClass } from './DynamicReportPanel.jsx';
import { MAX_PICKER_IDS } from './reportUrlState.js';

// The end-date shortcuts a contract offers on the stock date (`dateTo.shortcuts`), worded for the Stock report.
const SHORTCUT_KEYS = {
  today: 'stockReportToday',
  lastMonthEnd: 'stockReportLastMonthEnd',
  lastQuarterEnd: 'stockReportLastQuarterEnd',
  lastFiscalYearEnd: 'stockReportLastYearEnd',
};
const MEASURE_KEYS = { both: 'stockReportMeasureBoth', units: 'stockReportMeasureUnits', value: 'stockReportMeasureValue' };

/** The query string that narrows the product picker to the chosen categories (and warehouses, and the org): `&categoryIds=…`. */
export function productPickerQuery(state) {
  const add = (key, value) => (value ? `&${key}=${encodeURIComponent(value)}` : '');
  return `${add('categoryIds', state.M_Product_Category_ID)}${add('warehouseIds', state.M_Warehouse_ID)}${add('selectedOrgId', state.orgId)}`;
}

/** The selector a picker opens: with "Incluir productos sin stock" the product list is every product, not only the ones with stock. */
function selectorFor(picker, state) {
  return picker.selector === 'product' && state.includeZeroStock ? 'product-all' : picker.selector;
}

function ScopeSection({ state, onChange, pickers, label, sectionLabel, includeZeroLabel }) {
  return (
    <Section title={sectionLabel('alcance')} data-testid="Section__stockScope">
      {pickers.map((picker) => {
        const { name } = picker;
        const named = state[`_display_${name}`] ? '-named' : '';
        return (
          <div key={name} className="text-xs">
            <span>{label(name)}</span>
            <PopupMultiSelector
              // Remounts when the restored names land (the selector seeds its chips from props only once).
              key={`${state[name] ? 'set' : 'empty'}${named}-${selectorFor(picker, state)}`}
              selector={selectorFor(picker, state)}
              label={label(name)}
              value={state[name]}
              displayValue={state[`_display_${name}`]}
              displayNames={state[`_names_${name}`]}
              maxItems={MAX_PICKER_IDS}
              extraQuery={picker.selector === 'product' ? productPickerQuery(state) : ''}
              onChange={(ids, names, list) => onChange({ [name]: ids, [`_display_${name}`]: names, [`_names_${name}`]: list })}
              data-testid={`DynamicReportPanel__${name}`}
            />
          </div>
        );
      })}
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={Boolean(state.includeZeroStock)} onChange={(e) => onChange({ includeZeroStock: e.target.checked })} data-testid="DynamicReportPanel__toggle-includeZeroStock" />
        <span>{includeZeroLabel}</span>
      </label>
    </Section>
  );
}

function DateSection({ state, onChange, onShortcut, shortcut, shortcutDates, shortcuts, label, sectionLabel }) {
  const ui = useUI();
  return (
    <Section title={sectionLabel('fecha')} data-testid="Section__stockDate">
      <label className="text-xs">{label('dateTo')}
        <DateField value={state.dateTo} onChange={(v) => onChange({ dateTo: v })} data-testid="DynamicReportPanel__dateTo" />
      </label>
      <div className="grid grid-cols-2 gap-1" role="group">
        {shortcuts.filter((kind) => SHORTCUT_KEYS[kind]).map((kind) => (
          <button
            key={kind}
            type="button"
            aria-pressed={shortcut === kind}
            disabled={!shortcutDates[kind]}
            className={cn('py-1 px-1 text-xs rounded-lg border border-border disabled:opacity-50', shortcut === kind && 'bg-foreground text-background')}
            onClick={() => onShortcut(kind)}
            data-testid={`DynamicReportPanel__shortcut-${kind}`}
          >
            {ui(SHORTCUT_KEYS[kind])}
          </button>
        ))}
      </div>
    </Section>
  );
}

/** "Nivel": one button per level (the group levels and the items); the one the table is on is pressed. */
function LevelControl({ levels, level, onLevel }) {
  const ui = useUI();
  return (
    <div className="text-xs">
      <span id="DynamicStockPanel__levelLabel">{ui('stockReportLevel')}</span>
      <div className="mt-1 flex rounded-lg border border-border overflow-hidden" role="group" aria-labelledby="DynamicStockPanel__levelLabel" data-testid="DynamicStockPanel__level">
        {Array.from({ length: levels }, (_, i) => i + 1).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={level === k}
            aria-label={ui('stockReportLevelN', { level: k })}
            className={cn('flex-1 py-1 px-2 text-xs border-r border-border last:border-r-0', level === k && 'bg-foreground text-background')}
            onClick={() => onLevel(k)}
            data-testid={`DynamicStockPanel__level-${k}`}
          >
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}

function GroupingSection({ state, onChange, groupByOptions, thenByOptions, measureOptions, levels, level, onLevel, onExpandAll, onCollapseAll, label, sectionLabel }) {
  const ui = useUI();
  // "Y después por": any level but the one already chosen first.
  const thenBy = thenByOptions.filter((o) => o.value === 'none' || o.value !== state.groupBy);
  return (
    <Section title={sectionLabel('agrupacion')} data-testid="Section__stockGrouping">
      <label className="text-xs">{label('groupBy')}
        <select className={selectClass} value={state.groupBy} onChange={(e) => onChange({ groupBy: e.target.value })} data-testid="DynamicReportPanel__groupBy">
          {groupByOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {/* Always there: without a first level there is nothing to refine, so it is disabled, not hidden. */}
      <label className="text-xs">{label('thenBy')}
        <select className={selectClass} value={state.groupBy === 'none' ? 'none' : state.thenBy} disabled={state.groupBy === 'none'} onChange={(e) => onChange({ thenBy: e.target.value })} data-testid="DynamicReportPanel__thenBy">
          {thenBy.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <LevelControl levels={levels} level={level} onLevel={onLevel} data-testid="LevelControl__stock" />
      <div className="flex gap-2">
        <Button variant="outline" className="h-8 px-2 text-xs" onClick={onExpandAll} data-testid="DynamicReportPanel__expandAll">{ui('expandAll')}</Button>
        <Button variant="outline" className="h-8 px-2 text-xs" onClick={onCollapseAll} data-testid="DynamicReportPanel__collapseAll">{ui('collapseAll')}</Button>
      </div>
      <label className="text-xs">{label('measure')}
        <select className={selectClass} value={state.measure} onChange={(e) => onChange({ measure: e.target.value })} data-testid="DynamicReportPanel__measure">
          {measureOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
    </Section>
  );
}

function CompareSection({ state, onChange, compareOptions, compareHint, sectionLabel }) {
  const ui = useUI();
  return (
    <Section title={sectionLabel('comparacion')} data-testid="Section__stockCompare">
      <label className="text-xs">{ui('stockReportCompareWith')}
        <select className={selectClass} value={state.compare} onChange={(e) => onChange({ compare: e.target.value })} data-testid="DynamicReportPanel__compare">
          {compareOptions.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      {state.compare === 'custom' && (
        <label className="text-xs">{ui('stockReportCompareDate')}
          {/* DateField has no upper bound: the view brings a later day back to the stock date and says so below. */}
          <DateField value={state.compareDate} onChange={(v) => onChange({ compareDate: v })} data-testid="DynamicReportPanel__compareDate" />
        </label>
      )}
      {compareHint && <p role="status" className="text-xs text-muted-foreground" data-testid="DynamicReportPanel__compareHint">{compareHint}</p>}
    </Section>
  );
}

/** The options of the Mostrar select, labelled by the contract's own option labels. */
export function measureOptionsOf(contractOptions, ui, pickLabel) {
  const declared = contractOptions?.length ? contractOptions : Object.keys(MEASURE_KEYS).map((value) => ({ value }));
  return declared.map((o) => ({ value: o.value, label: pickLabel(o.label) || ui(MEASURE_KEYS[o.value]) }));
}

/**
 * ETP-6417 — "Personalizar informe" of the Stock report: Fecha / Alcance / Agrupación / Comparación. The header, the collapse
 * strip and "Limpiar filtros" are the dynamic panel's own; only the sections differ. Everything applies on change.
 */
export default function DynamicStockPanel({
  state, onChange, onShortcut, shortcut, shortcutDates, shortcuts, orgs, pickers, label, sectionLabel,
  groupByOptions, thenByOptions, measureOptions, compareOptions, compareHint, levels, level, onLevel, onExpandAll, onCollapseAll, onReset,
  collapsed, onToggleCollapsed, activeFilterCount, collapseRef, expandRef,
}) {
  const sections = (
    <>
      {orgs.length > 1 && (
        <Section title={label('orgId')} data-testid="Section__stockOrg">
          <select className={selectClass} value={state.orgId} onChange={(e) => onChange({ orgId: e.target.value })} aria-label={label('orgId')} data-testid="DynamicReportPanel__org">
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Section>
      )}
      <DateSection
        state={state}
        onChange={onChange}
        onShortcut={onShortcut}
        shortcut={shortcut}
        shortcutDates={shortcutDates}
        shortcuts={shortcuts}
        label={label}
        sectionLabel={sectionLabel}
        data-testid="DateSection__stock" />
      <ScopeSection
        state={state}
        onChange={onChange}
        pickers={pickers}
        label={label}
        sectionLabel={sectionLabel}
        includeZeroLabel={label('includeZeroStock')}
        data-testid="ScopeSection__stock" />
      <GroupingSection
        state={state}
        onChange={onChange}
        groupByOptions={groupByOptions}
        thenByOptions={thenByOptions}
        measureOptions={measureOptions}
        levels={levels}
        level={level}
        onLevel={onLevel}
        onExpandAll={onExpandAll}
        onCollapseAll={onCollapseAll}
        label={label}
        sectionLabel={sectionLabel}
        data-testid="GroupingSection__stock" />
      <CompareSection
        state={state}
        onChange={onChange}
        compareOptions={compareOptions}
        compareHint={compareHint}
        sectionLabel={sectionLabel}
        data-testid="CompareSection__stock" />
    </>
  );
  return (
    <DynamicReportPanel
      customSections={sections}
      onChange={onChange}
      onReset={onReset}
      state={state}
      collapsed={collapsed}
      onToggleCollapsed={onToggleCollapsed}
      activeFilterCount={activeFilterCount}
      collapseRef={collapseRef}
      expandRef={expandRef}
      orgs={orgs}
      label={label}
      sectionLabel={sectionLabel}
      data-testid="DynamicReportPanel__stock" />
  );
}
