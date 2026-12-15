// @covers tools/app-shell/src/windows/custom/conversion-rates/CurrencyRatesList.jsx
// @covers tools/app-shell/src/windows/custom/conversion-rates/conversionRatesFormat.js

vi.mock('@/i18n', () => ({
  useLabel: () => (key) => key,
  useMenuLabel: () => (key) => key,
  useUI: () => (key) => key,
  useLocale: () => ({ genericLabels: {}, statuses: {} }),
  useLocaleSwitch: () => ({ locale: 'es_ES', setLocale: vi.fn() }),
}));

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ROW_LIFT_SHADOW, ROW_STICKY_ACTIONS } from '@/components/contract-ui/rowVisuals.js';
import { CurrencyRatesList, currencySubtitle, edgeRadius } from '../CurrencyRatesList.jsx';
import { createZoneView } from '../conversionRatesModel.js';

const MANUAL_ROW = {
  id: 'manual-1',
  toCurrency: 'usd-id',
  validFromDate: '2026-11-18T14:30:00',
  validToDate: '9999-12-31T00:00:00',
  multipleRateBy: 1.1,
  divideRateBy: 0.909091,
  etgoRateStatus: 'CURRENT',
  sMFCRSynced: false,
};
const SYNCED_ROW = {
  id: 'synced-1',
  toCurrency: 'usd-id',
  validFromDate: '2026-11-17T00:00:00',
  validToDate: '2026-11-17T00:00:00',
  multipleRateBy: 1234.5,
  divideRateBy: 0.00081,
  etgoRateStatus: 'HISTORIC',
  sMFCRSynced: true,
};
const ENTRY = {
  currencyId: 'usd-id', isoCode: 'USD', name: 'US Dollar', symbol: '$', automatic: false,
  rate: 1.1, validFrom: MANUAL_ROW.validFromDate, lastDownloadAt: null, rows: [MANUAL_ROW, SYNCED_ROW],
};

function renderList({ onToggle = vi.fn(), onNewRate = vi.fn(), entry = ENTRY, zone, ui = (key) => key } = {}) {
  render(
    <CurrencyRatesList
      entries={[entry]}
      orgIso="EUR"
      expanded={new Set(['usd-id'])}
      onToggle={onToggle}
      loading={false}
      loaded
      error={false}
      onNewRate={onNewRate}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      deletingId={null}
      zone={zone}
      ui={ui} />,
  );
}

describe('CurrencyRatesList — rate rows', () => {
  it.each([MANUAL_ROW.id, SYNCED_ROW.id])('row %s lifts with the shared shadow; its cells draw the line and hover background', (id) => {
    renderList();
    const row = screen.getByTestId(`convrate-row-${id}`);
    // The shared Shadows/lg and the card background ending the actions fade.
    for (const cls of [...ROW_LIFT_SHADOW.split(' '), 'hover:z-10', '[--row-hover-bg:hsl(var(--card))]']) {
      expect(row.classList.contains(cls)).toBe(true);
    }
    // border-separate: a <tr> paints no border, so the hairline and its hover hiding are on the cells.
    for (const cls of ['[&>td]:border-b', '[&:hover>td]:border-transparent', '[&:hover>td]:bg-card', 'hover:bg-transparent']) {
      expect(row.classList.contains(cls)).toBe(true);
    }
  });

  it('the manual row\'s hover actions are the shared "Sticky Acciones" band', () => {
    renderList();
    const band = within(screen.getByTestId(`convrate-row-${MANUAL_ROW.id}`)).getByTestId('TableCell__convrate-actions').firstElementChild;
    for (const cls of ['min-w-full', 'bg-[linear-gradient(90deg,rgba(255,255,255,0)_0%,var(--row-hover-bg,hsl(var(--card)))_10.58%)]']) {
      expect(ROW_STICKY_ACTIONS.split(' ')).toContain(cls);
      expect(band.classList.contains(cls)).toBe(true);
    }
  });

  it('a closed currency row lifts with the shared shadow; an open one stays flat and muted', () => {
    renderList({ entry: { ...ENTRY, currencyId: 'closed-id', isoCode: 'ARS' } });
    const closed = screen.getByTestId('convrate-currency-ARS');
    expect(ROW_LIFT_SHADOW.split(' ').every((c) => closed.classList.contains(c))).toBe(true);
    expect(closed.classList.contains('cursor-pointer')).toBe(true);
    cleanup();
    renderList();
    const open = screen.getByTestId('convrate-currency-USD');
    expect(ROW_LIFT_SHADOW.split(' ').some((c) => open.classList.contains(c))).toBe(false);
    expect(open.classList.contains('hover:bg-muted')).toBe(true);
  });

  it('a manual row offers Modificar and Eliminar; a downloaded row offers none', () => {
    renderList();
    expect(screen.getByTestId(`convrate-edit-${MANUAL_ROW.id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`convrate-delete-${MANUAL_ROW.id}`)).toBeInTheDocument();
    const synced = screen.getByTestId(`convrate-row-${SYNCED_ROW.id}`);
    expect(within(synced).queryAllByRole('button')).toHaveLength(0);
  });

  it('a manual (not synced) row of an automatic currency offers no actions', () => {
    renderList({ entry: { ...ENTRY, automatic: true } });
    const manual = screen.getByTestId(`convrate-row-${MANUAL_ROW.id}`);
    expect(within(manual).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId(`convrate-edit-${MANUAL_ROW.id}`)).toBeNull();
    expect(screen.queryByTestId(`convrate-delete-${MANUAL_ROW.id}`)).toBeNull();
  });

  it.each([
    ['open-ended manual range', MANUAL_ROW.id, '18/11/2026 · 14:30', '—', '1,1000'],
    ['downloaded daily range closing at 00:00', SYNCED_ROW.id, '17/11/2026 · 00:00', '17/11/2026 · 23:59', '1.234,5000'],
  ])('%s: dates and a 4-decimal rate as displayed', (_label, id, from, to, rate) => {
    renderList();
    const row = screen.getByTestId(`convrate-row-${id}`);
    expect(within(row).getByTestId('TableCell__convrate-from')).toHaveTextContent(from);
    expect(within(row).getByTestId('TableCell__convrate-to')).toHaveTextContent(to);
    expect(within(row).getByTestId('TableCell__convrate-rate')).toHaveTextContent(`${rate} USD`);
  });
});

describe('CurrencyRatesList — "+ Nueva tasa" on an expanded currency', () => {
  it('one click opens the dialog and never toggles the row (any event of the gesture)', () => {
    const onToggle = vi.fn();
    const onNewRate = vi.fn();
    renderList({ onToggle, onNewRate });
    const button = screen.getByTestId('convrate-currency-new-rate-USD');
    fireEvent.pointerDown(button);
    fireEvent.mouseDown(button);
    fireEvent.pointerUp(button);
    fireEvent.mouseUp(button);
    fireEvent.click(button);
    expect(onNewRate).toHaveBeenCalledTimes(1);
    expect(onNewRate).toHaveBeenCalledWith(ENTRY);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('the "+ Nueva tasa" hover is a darker grey than its resting #F3F5F9-like muted background', () => {
    renderList();
    const button = screen.getByTestId('convrate-currency-new-rate-USD');
    expect(button.className).toContain('bg-muted');
    expect(button.className).toContain('hover:bg-[#E3E6EC]');
    expect(button.className).not.toContain('hover:bg-muted/70');
  });

  it('the "+ Nueva tasa" button looks the same on an open row as on a closed one', () => {
    renderList();
    const button = screen.getByTestId('convrate-currency-new-rate-USD');
    expect(screen.getByTestId('convrate-currency-USD').getAttribute('data-expanded')).toBe('true');
    expect(button.className).toContain('bg-muted');
    expect(button.className).toContain('hover:bg-[#E3E6EC]');
    expect(button.className).not.toContain('bg-card');
    expect(button.className).not.toMatch(/\bborder\b/);
  });

  it('the list is flat in the page: no outer card around the table', () => {
    renderList();
    const wrapper = screen.getByTestId('convrate-list-card');
    expect(wrapper.className).not.toMatch(/border|shadow|rounded/);
  });

  it('an automatic currency has no "+ Nueva tasa" button at all', () => {
    renderList({ entry: { ...ENTRY, automatic: true, rows: [SYNCED_ROW] } });
    expect(screen.queryByTestId('convrate-currency-new-rate-USD')).toBeNull();
  });

  it('a click on the plain part of the currency row still toggles it', () => {
    const onToggle = vi.fn();
    renderList({ onToggle });
    fireEvent.click(screen.getByTestId('convrate-currency-USD'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('CurrencyRatesList — currency chip', () => {
  it.each(['ARS', 'XOF', 'QQQ'])('%s shows its ISO code in a decorative chip, never a flag', async (iso) => {
    renderList({ entry: { ...ENTRY, isoCode: iso, name: iso } });
    // Let any (wrongly) started flag loader settle before asserting.
    await new Promise((r) => { setTimeout(r, 50); });
    const chip = screen.getByTestId(`convrate-currency-avatar-${iso}`);
    expect(chip).toHaveTextContent(iso);
    expect(chip).toHaveAttribute('aria-hidden', 'true');
    expect(chip.querySelector('img')).toBeNull();
    expect(chip).not.toHaveAttribute('data-flag');
    expect(screen.queryByTestId(`convrate-flag-${iso}`)).toBeNull();
    expect(chip.className).toContain('h-10');
    expect(chip.className).toContain('w-10');
    expect(chip.className).toContain('bg-white');
    expect(chip.className).toContain('rounded-[8.89px]');
    expect(chip.classList.contains('rounded-full')).toBe(false);
  });
});

describe('CurrencyRatesList — separators around an open currency', () => {
  it('no line under the open row; the expanded block closes with its own', () => {
    renderList();
    const open = screen.getByTestId('convrate-currency-USD');
    expect(open.classList.contains('border-b-0')).toBe(true);
    expect(open.classList.contains('border-b')).toBe(false);
    expect(screen.getByTestId('convrate-expanded-USD').className).toContain('!border-b');
  });
});

describe('CurrencyRatesList — hovered row inside the rounded card', () => {
  /** Radius classes on the painted parts of a rate row: its corner cells and the sticky actions block. */
  function paintedRadius(id) {
    const row = screen.getByTestId(`convrate-row-${id}`);
    const actionsCell = within(row).getByTestId('TableCell__convrate-actions');
    const actionsBlock = actionsCell.firstElementChild;
    return {
      table: row.closest('table').classList.contains('border-separate'),
      firstCell: within(row).getByTestId('TableCell__convrate-from').classList.contains('rounded-bl-[7px]'),
      lastCell: actionsCell.classList.contains('rounded-br-[7px]'),
      actions: actionsBlock ? actionsBlock.classList.contains('rounded-br-[7px]') : null,
    };
  }

  it.each([
    ['a single rate row', [MANUAL_ROW], MANUAL_ROW.id],
    ['the last of several rows', [SYNCED_ROW, MANUAL_ROW], MANUAL_ROW.id],
  ])('%s rounds its bottom corner cells and its actions block to the card radius', (_label, rows, id) => {
    renderList({ entry: { ...ENTRY, rows } });
    expect(paintedRadius(id)).toEqual({ table: true, firstCell: true, lastCell: true, actions: true });
  });

  it('a row that is not the last keeps square corners', () => {
    renderList({ entry: { ...ENTRY, rows: [MANUAL_ROW, SYNCED_ROW] } });
    expect(paintedRadius(MANUAL_ROW.id)).toEqual({ table: true, firstCell: false, lastCell: false, actions: false });
    expect(edgeRadius(false)).toEqual({ row: '', firstCell: '', lastCell: '', actions: '' });
  });
});

describe('CurrencyRatesList — Vigente desde cell', () => {
  it('shows the time only in the row (clock icon, no zone) with the full text as accessible tooltip', () => {
    const zone = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-26T15:00:00Z'), 'es_ES');
    const ui = (key, p) => (key === 'convRateWithZone' ? `${p.text} (${p.zone})` : key);
    renderList({ entry: { ...ENTRY, validFrom: '2026-11-18T14:30:00' }, zone, ui });
    const line = screen.getByTestId('convrate-currency-subtitle-USD');
    expect(line).toHaveTextContent(/^11:30$/);
    expect(line).toHaveAttribute('title', `11:30 (${zone.label})`);
    expect(line.classList.contains('truncate')).toBe(true);
  });

  it('names the zone once, in the column header, and not at all without an active zone', () => {
    const zone = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-26T15:00:00Z'), 'es_ES');
    renderList({ entry: ENTRY, zone });
    expect(screen.getByTestId('convrate-since-zone')).toHaveTextContent(zone.headerLabel);
    expect(screen.getByTestId('convrate-since-zone')).toHaveAttribute('title', zone.label);
    cleanup();
    renderList({ entry: ENTRY });
    expect(screen.queryByTestId('convrate-since-zone')).toBeNull();
  });
});

describe('currencySubtitle — Desde of the rate in force', () => {
  // Server in UTC, viewer in Buenos Aires: 00:00 UTC of the 26th is 21:00 of the 25th there.
  const zone = createZoneView('UTC', 'America/Argentina/Buenos_Aires', new Date('2026-11-26T15:00:00Z'), 'es_ES');
  const ui = (key, p) => `${key}:${p?.date ?? ''}`;

  it('the start of the rate in force is converted to the viewer zone and named', () => {
    const entry = { automatic: false, validFrom: '2026-11-26T12:00:00', rows: [] };
    expect(currencySubtitle(entry, (key, p) => (key === 'convRateWithZone' ? `${p.text} (${p.zone})` : `${key}:${p.date}`), '2026-11-26', zone))
      .toBe(`convRateSince:26/11/2026 09:00 (${zone.label})`);
  });
});
