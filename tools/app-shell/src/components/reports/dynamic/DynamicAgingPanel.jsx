import { DateField } from '@/components/ui/date-field';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/forms/fields.jsx';
import { PopupMultiSelector } from '@/components/reports/PopupMultiSelector.jsx';
import { useUI } from '@/i18n';
import DynamicReportPanel, { EndShortcuts, FoldButtons, PANEL_INPUT_CLASS, SHORT_END_SHORTCUT_KEYS, Section, orgOptions } from './DynamicReportPanel.jsx';
import ReportSelect from './ReportSelect.jsx';
import { BRACKET_PARAMS } from './agingReport.js';
import { MAX_PICKER_IDS } from './reportUrlState.js';

const fieldId = (name) => `DynamicAgingPanel__field-${name}`;

function PeriodSection({ state, onChange, shortcuts, shortcutDates, shortcut, onShortcut, label, sectionLabel }) {
  return (
    <Section title={sectionLabel('periodo')} data-testid="Section__agingPeriod">
      <Field label={label('currentDate')} htmlFor={fieldId('dateTo')} data-testid="Field__agingDate">
        <DateField id={fieldId('dateTo')} value={state.dateTo} onChange={(v) => onChange({ dateTo: v })} data-testid="DynamicReportPanel__dateTo" />
      </Field>
      <EndShortcuts
        kinds={shortcuts}
        keys={SHORT_END_SHORTCUT_KEYS}
        shortcut={shortcut}
        dates={shortcutDates}
        onShortcut={onShortcut}
        ariaLabel={label('currentDate')}
        data-testid="EndShortcuts__aging" />
    </Section>
  );
}

function ScopeSection({ state, onChange, pickers, label, sectionLabel, overdueOnly, onOverdueOnly }) {
  const ui = useUI();
  return (
    <Section title={sectionLabel('alcance')} data-testid="Section__agingScope">
      {pickers.map((picker) => {
        const { name, selector } = picker;
        const named = state[`_display_${name}`] ? '-named' : '';
        return (
          <div key={name} className="space-y-1.5" data-testid={`DynamicReportPanel__picker-${name}`}>
            <span className="text-sm font-medium text-foreground">{label(name)}</span>
            <PopupMultiSelector
              // Remounts when the restored names land (the selector seeds its chips from props only once).
              key={`${state[name] ? 'set' : 'empty'}${named}`}
              selector={selector}
              label={label(name)}
              value={state[name]}
              displayValue={state[`_display_${name}`]}
              displayNames={state[`_names_${name}`]}
              items={state[`_items_${name}`]}
              maxItems={MAX_PICKER_IDS}
              onChange={(ids, names, list, items) => onChange({ [name]: ids, [`_display_${name}`]: names, [`_names_${name}`]: list, [`_items_${name}`]: items ?? null })}
              data-testid={`DynamicReportPanel__${name}`}
            />
          </div>
        );
      })}
      <Checkbox className="text-sm" checked={overdueOnly} onChange={(e) => onOverdueOnly(e.target.checked)} data-testid="DynamicReportPanel__toggle-overdueOnly">
        {ui('agingOverdueOnly')}
      </Checkbox>
    </Section>
  );
}

function BracketsSection({ state, onChange, label, sectionLabel, bracketDefaults, bracketsError }) {
  const ui = useUI();
  return (
    <Section title={sectionLabel('tramos')} data-testid="Section__agingBrackets">
      <div className="grid grid-cols-2 gap-2">
        {BRACKET_PARAMS.map((name) => (
          <Field key={name} label={label(name)} htmlFor={fieldId(name)} data-testid="Field__agingBracket">
            <Input
              id={fieldId(name)}
              type="text"
              inputMode="numeric"
              className={PANEL_INPUT_CLASS}
              value={state[name] ?? ''}
              placeholder={name === 'column1' ? (bracketDefaults?.[name] ?? '') : ''}
              aria-invalid={bracketsError ? true : undefined}
              onChange={(e) => onChange({ [name]: e.target.value.replace(/\D/g, '').slice(0, 9) })}
              data-testid={`DynamicReportPanel__number-${name}`}
            />
          </Field>
        ))}
      </div>
      {bracketsError && <p role="alert" className="text-xs text-destructive" data-testid="DynamicAgingPanel__bracketsError">{ui('agingBracketsOrder')}</p>}
    </Section>
  );
}

/**
 * ETP-6631 — "Personalizar informe" of the aging report: Periodo (one date) / Alcance (the contact) / Tramos (the four
 * limits) / Detalle (expand or collapse every contact). The header, the collapse strip and "Limpiar filtros" are the
 * dynamic panel's own; only the sections differ. Everything applies on change, there is no "Generar informe".
 */
export default function DynamicAgingPanel({
  state, onChange, onReset, onExpandAll, onCollapseAll, shortcuts, shortcutDates, shortcut, onShortcut, overdueOnly = false, onOverdueOnly, orgs, pickers, label, sectionLabel,
  collapsed, onToggleCollapsed, activeFilterCount, collapseRef, expandRef, bracketDefaults = null, bracketsError = null,
}) {
  const ui = useUI();
  const sections = (
    <>
      {orgs.length > 1 && (
        <Section title={label('orgId')} data-testid="Section__agingOrg">
          <ReportSelect
            value={state.orgId}
            onChange={(v) => onChange({ orgId: v })}
            options={orgOptions(orgs)}
            ariaLabel={label('orgId')}
            testId="DynamicReportPanel__org"
            data-testid="ReportSelect__aging" />
        </Section>
      )}
      <PeriodSection state={state} onChange={onChange} shortcuts={shortcuts} shortcutDates={shortcutDates} shortcut={shortcut} onShortcut={onShortcut} label={label} sectionLabel={sectionLabel} data-testid="PeriodSection__aging" />
      <ScopeSection state={state} onChange={onChange} pickers={pickers} overdueOnly={overdueOnly} onOverdueOnly={onOverdueOnly} label={label} sectionLabel={sectionLabel} data-testid="ScopeSection__aging" />
      <BracketsSection state={state} onChange={onChange} label={label} sectionLabel={sectionLabel} bracketDefaults={bracketDefaults} bracketsError={bracketsError} data-testid="BracketsSection__aging" />
      <Section title={sectionLabel('detalle') || ui('dynamicReportOptions')} data-testid="Section__agingDetail">
        <FoldButtons ui={ui} onExpandAll={onExpandAll} onCollapseAll={onCollapseAll} data-testid="FoldButtons__aging" />
      </Section>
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
      data-testid="DynamicReportPanel__aging" />
  );
}
