/**
 * The text a list cell shows, as a string (ETP-6745). The grid renderers (`DataTable.cellRenderers.jsx`) draw these
 * same values with their pills and dots, and the list export (`ReportDrawer`) writes them as they are, so a status, a
 * code or a date reads the same on screen and in the file, in the UI language.
 *
 * A column whose cell is its own `render` cannot be read from here: it says its text with `exportText(row)`.
 */
import { clampPercent } from '@/components/contract-ui/ProgressRing.jsx';
import { formatAmount } from '@/lib/formatAmount.js';
import { formatSignedDelta } from '@/lib/formatSigned.js';
import { resolveIdentifier } from '@/lib/resolveIdentifier.js';
import { resolveRowCurrency } from '@/lib/rowCurrency.js';
import { statusLabel } from '@/lib/statusBadge.js';
import { isPostedBooleanValue, isPostedStatusColumn, postedStatusLabel, resolvePostedStatus } from '@/lib/postedStatus.js';

const EMPTY_CELL = '\u2014';

export function isTruthyBoolean(value) {
  return value === true || value === 'Y' || value === 'true';
}

export function isFalsyBoolean(value) {
  return value === false || value === 'N' || value === 'false';
}

/** A `badgeLabels` side, which is a plain string or a per-locale map. */
export function resolveBadgeLabel(raw, locale, fallback) {
  if (raw && typeof raw === 'object') return raw[locale] ?? raw.en_US ?? fallback;
  return raw ?? fallback;
}

/** The two labels of a boolean badge column. */
export function booleanBadgeLabels(col, locale, ui) {
  return {
    trueLabel: resolveBadgeLabel(col.badgeLabels?.true, locale, ui('statusComplete')),
    falseLabel: resolveBadgeLabel(col.badgeLabels?.false, locale, ui('statusInProcess')),
  };
}

/** The label of a `Y`/`N` posting badge. */
export function postedBadgeLabel(value, col, locale, ui) {
  return isTruthyBoolean(value)
    ? resolveBadgeLabel(col.badgeLabels?.true, locale, ui('postedStatus'))
    : resolveBadgeLabel(col.badgeLabels?.false, locale, ui('notPostedStatus'));
}

export function createGridDateFormatter(locale) {
  return new Intl.DateTimeFormat(locale.replace('_', '-'), { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function formatDateCellText(raw, dateFormatter) {
  if (!raw) return EMPTY_CELL;
  // A calendar date is read as local midnight: `new Date('yyyy-MM-dd')` is UTC and shifts the day.
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw);
  return Number.isNaN(parsed.getTime()) ? EMPTY_CELL : dateFormatter.format(parsed);
}

export function enumCellText(raw, col, tMenu) {
  return tMenu(col.enumLabels?.[raw] ?? raw);
}

export function percentCellText(value) {
  return `${clampPercent(value).pct}%`;
}

function booleanCellText(value, col, { locale, ui }) {
  const yesNo = () => {
    if (isTruthyBoolean(value)) return ui('yes');
    return isFalsyBoolean(value) ? ui('no') : EMPTY_CELL;
  };
  // A switch has no text: on is Yes, anything else is off.
  if (col.toggle) return isTruthyBoolean(value) ? ui('yes') : ui('no');
  if (isPostedStatusColumn(col.column)) {
    const posted = resolvePostedStatus(col.column, value);
    if (posted) return postedStatusLabel(posted, ui);
    return col.badge && isPostedBooleanValue(value) ? postedBadgeLabel(value, col, locale, ui) : yesNo();
  }
  if (col.badge && (isTruthyBoolean(value) || isFalsyBoolean(value))) {
    const { trueLabel, falseLabel } = booleanBadgeLabels(col, locale, ui);
    return isTruthyBoolean(value) ? trueLabel : falseLabel;
  }
  return yesNo();
}

const TYPE_TEXT = {
  status: (row, col, { dictionary, ui }) => statusLabel(row[col.key], dictionary, ui, col.enumLabels),
  enum: (row, col, { tMenu }) => enumCellText(row[col.key], col, tMenu),
  boolean: (row, col, ctx) => booleanCellText(row[col.key], col, ctx),
  date: (row, col, { dateFormatter }) => formatDateCellText(row[col.key], dateFormatter),
  amount: (row, col, { sessionCurrency }) => formatAmount(row[col.key], resolveRowCurrency(row, col, sessionCurrency)),
  percent: (row, col) => percentCellText(row[col.key]),
  signedDelta: (row, col) => formatSignedDelta(row[col.key]).text,
  multiField: (row, col) => [row[col.title], col.subtitle && row[col.subtitle]].filter(Boolean).join(' \u00b7 '),
};

/**
 * @param {object} row   the record as the list returns it
 * @param {object} col   the table's column descriptor
 * @param {{ locale: string, ui: Function, tMenu: Function, dictionary: object, dateFormatter: Intl.DateTimeFormat,
 *   sessionCurrency: string|null }} ctx
 */
export function gridCellText(row, col, ctx) {
  if (col.exportText) return col.exportText(row) ?? '';
  const text = TYPE_TEXT[col.type];
  if (text) return text(row, col, ctx) ?? '';
  const display = resolveIdentifier(row, col.key);
  // The default cell hands the value to React, which draws nothing for a bare boolean.
  return typeof display === 'boolean' ? '' : display ?? '';
}
