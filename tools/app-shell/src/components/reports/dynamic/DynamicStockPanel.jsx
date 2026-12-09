import { Checkbox } from '@/components/ui/checkbox';
import { DateField } from '@/components/ui/date-field';
import { Field } from '@/components/forms/fields.jsx';
import SegmentedTabs from '@/components/contract-ui/SegmentedTabs.jsx';
import { PopupMultiSelector } from '@/components/reports/PopupMultiSelector.jsx';
import { useUI } from '@/i18n';
import DynamicReportPanel, { EndShortcuts, FoldButtons, Section, orgOptions } from './DynamicReportPanel.jsx';
import ReportSelect from './ReportSelect.jsx';
import { MAX_PICKER_IDS } from './reportUrlState.js';

const fieldId = (name) => `DynamicStockPanel__field-${name}`;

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
          <div key={name} className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">{label(name)}</span>
            <PopupMultiSelector
              // Remounts when the restored names land (the selector seeds its chips from props only once).
              key={`${state[name] ? 'set' : 'empty'}${named}-${selectorFor(picker, state)}`}
              selector={selectorFor(picker, state)}
              label={label(name)}
              value={state[name]}
              displayValue={state[`_display_${name}`]}
              displayNames={state[`_names_${name}`]}
              items={state[`_items_${name}`]}
              maxItems={MAX_PICKER_IDS}
              extraQuery={picker.selector === 'product' ? productPickerQuery(state) : ''}
              onChange={(ids, names, list, items) => onChange({ [name]: ids, [`_display_${name}`]: names, [`_names_${name}`]: list, [`_items_${name}`]: items ?? null })}
              data-testid={`DynamicReportPanel__${name}`}
            />
          </div>
        );
      })}
      <Checkbox className="text-sm" checked={Boolean(state.includeZeroStock)} onChange={(e) => onChange({ includeZeroStock: e.target.checked })} data-testid="DynamicReportPanel__toggle-includeZeroStock">
        {includeZeroLabel}
      </Checkbox>
    </Section>
  );
}

function DateSection({ state, onChange, onShortcut, shortcut, shortcutDates, shortcuts, label, sectionLabel }) {
  return (
    <Section title={sectionLabel('fecha')} data-testid="Section__stockDate">
      <Field
        label={label('dateTo')}
        htmlFor={fieldId('dateTo')}
        data-testid="Field__4b7aaa">
        <DateField id={fieldId('dateTo')} value={state.dateTo} onChange={(v) => onChange({ dateTo: v })} data-testid="DynamicReportPanel__dateTo" />
      </Field>
      <EndShortcuts
        kinds={shortcuts.filter((kind) => SHORTCUT_KEYS[kind])}
        keys={SHORTCUT_KEYS}
        shortcut={shortcut}
        dates={shortcutDates}
        onShortcut={onShortcut}
        ariaLabel={label('dateTo')}
        data-testid="EndShortcuts__4b7aaa" />
    </Section>
  );
}

/** "Nivel": one button per level (the group levels and the items); the one the table is on is pressed. */
function LevelControl({ levels, level, onLevel }) {
  const ui = useUI();
  return (
    <div className="space-y-1.5">
      <span id="DynamicStockPanel__levelLabel" className="block text-sm font-medium text-foreground">{ui('stockReportLevel')}</span>
      <SegmentedTabs
        toggle
        fill
        ariaLabelledby="DynamicStockPanel__levelLabel"
        testId="DynamicStockPanel__level"
        items={Array.from({ length: levels }, (_, i) => i + 1).map((k) => ({ key: String(k), label: String(k), ariaLabel: ui('stockReportLevelN', { level: k }), testId: `DynamicStockPanel__level-${k}` }))}
        active={level - 1}
        onChange={(i) => onLevel(i + 1)}
        data-testid="SegmentedTabs__4b7aaa" />
    </div>
  );
}

function GroupingSection({ state, onChange, groupByOptions, thenByOptions, measureOptions, levels, level, onLevel, onExpandAll, onCollapseAll, label, sectionLabel }) {
  const ui = useUI();
  // "Y después por": any level but the one already chosen first.
  const thenBy = thenByOptions.filter((o) => o.value === 'none' || o.value !== state.groupBy);
  return (
    <Section title={sectionLabel('agrupacion')} data-testid="Section__stockGrouping">
      <Field
        label={label('groupBy')}
        htmlFor={fieldId('groupBy')}
        data-testid="Field__4b7aaa">
        <ReportSelect
          id={fieldId('groupBy')}
          value={state.groupBy}
          onChange={(v) => onChange({ groupBy: v })}
          options={groupByOptions}
          testId="DynamicReportPanel__groupBy"
          data-testid="ReportSelect__4b7aaa" />
      </Field>
      {/* Always there: without a first level there is nothing to refine, so it is disabled, not hidden. */}
      <Field
        label={label('thenBy')}
        htmlFor={fieldId('thenBy')}
        data-testid="Field__4b7aaa">
        <ReportSelect
          id={fieldId('thenBy')}
          value={state.groupBy === 'none' ? 'none' : state.thenBy}
          disabled={state.groupBy === 'none'}
          onChange={(v) => onChange({ thenBy: v })}
          options={thenBy}
          testId="DynamicReportPanel__thenBy"
          data-testid="ReportSelect__4b7aaa" />
      </Field>
      <LevelControl levels={levels} level={level} onLevel={onLevel} data-testid="LevelControl__stock" />
      <FoldButtons
        ui={ui}
        onExpandAll={onExpandAll}
        onCollapseAll={onCollapseAll}
        data-testid="FoldButtons__4b7aaa" />
      <Field
        label={label('measure')}
        htmlFor={fieldId('measure')}
        data-testid="Field__4b7aaa">
        <ReportSelect
          id={fieldId('measure')}
          value={state.measure}
          onChange={(v) => onChange({ measure: v })}
          options={measureOptions}
          testId="DynamicReportPanel__measure"
          data-testid="ReportSelect__4b7aaa" />
      </Field>
    </Section>
  );
}

function CompareSection({ state, onChange, compareOptions, compareHint, sectionLabel }) {
  const ui = useUI();
  return (
    <Section title={sectionLabel('comparacion')} data-testid="Section__stockCompare">
      <Field
        label={ui('stockReportCompareWith')}
        htmlFor={fieldId('compare')}
        data-testid="Field__4b7aaa">
        <ReportSelect
          id={fieldId('compare')}
          value={state.compare}
          onChange={(v) => onChange({ compare: v })}
          options={compareOptions.map(([value, text]) => ({ value, label: text }))}
          testId="DynamicReportPanel__compare"
          data-testid="ReportSelect__4b7aaa" />
      </Field>
      {state.compare === 'custom' && (
        <Field
          label={ui('stockReportCompareDate')}
          htmlFor={fieldId('compareDate')}
          data-testid="Field__4b7aaa">
          {/* DateField has no upper bound: the view brings a later day back to the stock date and says so below. */}
          <DateField id={fieldId('compareDate')} value={state.compareDate} onChange={(v) => onChange({ compareDate: v })} data-testid="DynamicReportPanel__compareDate" />
        </Field>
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
          <ReportSelect
            value={state.orgId}
            onChange={(v) => onChange({ orgId: v })}
            options={orgOptions(orgs)}
            ariaLabel={label('orgId')}
            testId="DynamicReportPanel__org"
            data-testid="ReportSelect__4b7aaa" />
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
