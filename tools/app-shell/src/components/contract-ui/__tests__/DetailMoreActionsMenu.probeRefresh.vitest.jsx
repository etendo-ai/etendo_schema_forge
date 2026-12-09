// @covers tools/app-shell/src/components/contract-ui/DetailMoreActionsMenu.jsx
// @covers tools/app-shell/src/components/contract-ui/record-toolbar/RecordToolbarRow.jsx
// @covers tools/app-shell/src/components/contract-ui/record-toolbar/ToolbarItem.jsx
/**
 * ETP-5562 — the kebab of a freshly created record must appear without a reload.
 *
 * `customMenuContent` renders null for an unsaved header (`recordId === 'new'`), so the hidden
 * probe measured "no content". The early `return null` then unmounted the probe, and the stale
 * verdict kept the kebab hidden after the first save until the page was reloaded.
 *
 * ETP-5612 — the responsive record toolbar feeds the kebab with overflowed actions. Outside an
 * opted-in window every toolbar piece must be a pass-through, and an overflowed action must always
 * fire the handler of the trigger currently mounted.
 */
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/i18n', () => ({ useUI: () => (key) => key }));
vi.mock('./../DetailView.jsx', () => ({ resolveHideMoreMenu: () => false }));
vi.mock('./../detailViewHelpers.jsx', () => ({ maybeSaveBeforeConfirm: vi.fn() }));
vi.mock('@/lib/backendErrors.js', () => ({ translateBackendError: (m) => m }));
// jsdom has no layout: pin a STABLE layout object so the toolbar decides "act is overflowed"
// without measuring, exactly as the real hook does while the id lists do not change.
const FIXED_LAYOUT = Object.freeze({ hiddenActions: ['act'], hiddenBadges: [] });
vi.mock('../record-toolbar/useRecordToolbarLayout.js', () => ({ default: () => FIXED_LAYOUT }));

import { DetailMoreActionsMenu } from '../DetailMoreActionsMenu.jsx';
import RecordToolbarRow, { RecordToolbarActions, RecordToolbarBadges } from '../record-toolbar/RecordToolbarRow.jsx';
import { ToolbarAction, ToolbarBadge } from '../record-toolbar/ToolbarItem.jsx';

function CustomMenu({ recordId }) {
  if (!recordId || recordId === 'new') return null;
  return <button type="button">custom-action</button>;
}

const baseProps = {
  apiBaseUrl: '/sws/neo/physical-inventory',
  customMenuContent: CustomMenu,
  docAction: { loading: false, execute: vi.fn() },
  hook: {},
  menuActions: [],
  neoAction: { loading: false, execute: vi.fn() },
  setDocsRefreshSignal: vi.fn(),
  sqBtnSize: 'h-9 w-9',
  statusField: 'processed',
  token: 't',
  ui: (k) => k,
  windowReadOnly: false,
};

describe('DetailMoreActionsMenu probe refresh (ETP-5562)', () => {
  it('hides the kebab on a new record and shows it once the record has an id, without remounting', () => {
    const { rerender } = render(
      <DetailMoreActionsMenu {...baseProps} recordId="new" data={{}} />,
    );
    expect(screen.queryByTestId('action-more')).toBeNull();

    rerender(<DetailMoreActionsMenu {...baseProps} recordId="ABC123" data={{ id: 'ABC123', processed: false }} />);
    expect(screen.getByTestId('action-more')).toBeTruthy();
  });

  it('still hides the kebab when the custom content has nothing to show for a saved record', () => {
    const Empty = () => null;
    render(<DetailMoreActionsMenu {...baseProps} customMenuContent={Empty} recordId="ABC123" data={{ id: 'ABC123' }} />);
    expect(screen.queryByTestId('action-more')).toBeNull();
  });
});

describe('record toolbar without the provider is a pass-through (ETP-5612)', () => {
  const child = <button type="button" data-testid="child">c</button>;
  it.each([
    ['RecordToolbarRow (enabled=false)', <RecordToolbarRow className="row">{child}</RecordToolbarRow>,
      '<div class="row"><button type="button" data-testid="child">c</button></div>'],
    ['RecordToolbarBadges', <RecordToolbarBadges>{child}</RecordToolbarBadges>,
      '<div class="flex items-center gap-2"><button type="button" data-testid="child">c</button></div>'],
    ['RecordToolbarActions', <RecordToolbarActions>{child}</RecordToolbarActions>,
      '<div class="flex items-center gap-2 min-w-0"><button type="button" data-testid="child">c</button></div>'],
    ['ToolbarAction', <ToolbarAction id="a" label="A" onSelect={() => {}}>{child}</ToolbarAction>,
      '<button type="button" data-testid="child">c</button>'],
    ['ToolbarBadge', <ToolbarBadge>{child}</ToolbarBadge>,
      '<button type="button" data-testid="child">c</button>'],
  ])('%s renders the legacy markup', (_name, element, html) => {
    const { container } = render(element);
    expect(container.innerHTML).toBe(html);
  });

  it('DetailMoreActionsMenu shows no overflow section', () => {
    render(
      <DetailMoreActionsMenu
        {...baseProps}
        customMenuContent={null}
        menuActions={[{ key: 'own', label: 'Own' }]}
        recordId="R1"
        data={{ id: 'R1' }}
      />,
    );
    fireEvent.click(screen.getByTestId('action-more'));
    expect(screen.getByTestId('menu-action-own')).toBeTruthy();
    expect(screen.queryByTestId('menu-overflow-separator')).toBeNull();
    expect(document.querySelector('[data-testid^="menu-overflow-"]')).toBeNull();
  });
});

describe('overflowed action in the kebab (ETP-5612)', () => {
  function Toolbar({ generation, onSelect }) {
    return (
      <RecordToolbarRow enabled>
        <RecordToolbarActions>
          <ToolbarAction key={generation} id="act" label="Act" onSelect={onSelect}>
            <button type="button">act</button>
          </ToolbarAction>
          <DetailMoreActionsMenu {...baseProps} customMenuContent={null} recordId="R1" data={{ id: 'R1' }} />
        </RecordToolbarActions>
      </RecordToolbarRow>
    );
  }

  it('calls the handler of the remounted trigger, not the unmounted one', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Toolbar generation={1} onSelect={first} />);
    fireEvent.click(screen.getByTestId('action-more'));
    fireEvent.click(screen.getByTestId('menu-overflow-act'));
    expect(first).toHaveBeenCalledTimes(1);

    // Same id, same layout object, new mount: the kebab must resolve the new descriptor.
    rerender(<Toolbar generation={2} onSelect={second} />);
    fireEvent.click(screen.getByTestId('action-more'));
    fireEvent.click(screen.getByTestId('menu-overflow-act'));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });
});
