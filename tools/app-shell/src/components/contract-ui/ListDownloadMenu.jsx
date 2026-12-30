import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CaretDownIcon,
  CircleNotchIcon,
  FileCsvIcon,
  FilePdfIcon,
  FileXlsIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button.jsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.jsx';
import { useApiFetch } from '@/auth/useApiFetch.js';
import { useUI } from '@/i18n';
import {
  fetchAllRecords, loadListingConfig, logListingDesign, printListQuery,
  requestListing, resolveRows, saveListingFile, useListingCellContext,
} from './listingExport.js';

const DOWNLOAD_FORMATS = [
  { id: 'pdf', labelKey: 'downloadPdf', icon: FilePdfIcon },
  { id: 'xlsx', labelKey: 'downloadExcel', icon: FileXlsIcon },
  { id: 'csv', labelKey: 'downloadCsv', icon: FileCsvIcon },
];

// The two looks of the button: the list toolbar's, and the floating selection bar's (icon only, like the
// bar's other secondary actions; `index.css` `.selection-toolbar` gives it the bar's hover color).
const VARIANTS = {
  toolbar: {
    testId: 'list-download',
    side: 'bottom',
    button: {
      variant: 'outline',
      size: 'sm',
      className: 'group/export h-10 gap-1 rounded-lg border-[#C7CBD3] bg-card px-3 py-2 text-sm font-medium leading-6 text-foreground shadow-[0_1px_2px_rgba(27,26,31,0.05)] [&_svg]:size-5 [&_svg]:text-[#81848F] hover:bg-[var(--surface-subtle)] hover:text-foreground data-[state=open]:bg-[var(--surface-subtle)] aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-card data-[toolbar-compact=true]:w-10 data-[toolbar-compact=true]:p-0',
    },
  },
  selection: {
    testId: 'selection-download',
    side: 'top',
    button: {
      variant: 'ghost',
      size: 'icon',
      className: 'data-[state=open]:bg-[hsl(var(--floating-toolbar-fg)/0.1)] aria-disabled:pointer-events-none aria-disabled:opacity-50',
    },
  },
};

const MENU_SHADOW = 'shadow-[0_0_0_1px_rgba(27,26,31,0.1),0_24px_48px_rgba(27,26,31,0.03),0_10px_18px_rgba(27,26,31,0.03),0_5px_8px_rgba(27,26,31,0.04),0_2px_4px_rgba(27,26,31,0.04)]';

/** The listing's rows: the ones the caller holds (`getRows`), or every record of the list query. */
async function loadRawRows({ getRows, apiFetch, entity, buildListQuery, filterRows, isCurrent }) {
  if (getRows) return getRows();
  return fetchAllRecords(apiFetch, entity, printListQuery(buildListQuery), { shouldContinue: isCurrent, filterRows });
}

function renderErrorMessage(error, ui) {
  return error.status >= 500 ? ui('reportServiceUnavailable') : error.message;
}

/**
 * Fetches, renders and saves the file. When `isCurrent` turns false, a late answer is dropped without a
 * file or a toast.
 */
async function downloadListing({ format, source, cellContext, apiFetch, ui, isCurrent }) {
  const { windowName, title, columns, activeFilters, apiBaseUrl, token } = source;
  let rows;
  let settings;
  try {
    const [rawRows, config] = await Promise.all([
      loadRawRows({ ...source, apiFetch, isCurrent }),
      loadListingConfig(apiBaseUrl, token),
    ]);
    if (!isCurrent()) return;
    rows = resolveRows(rawRows, columns || [], cellContext.current);
    settings = config;
  } catch (error) {
    console.error('[list-print] the records could not be read', error);
    if (isCurrent()) toast.error(ui('exportError'));
    return;
  }
  if (rows.length === 0) {
    toast.info(ui('noDataToDisplay'));
    return;
  }
  logListingDesign(settings);
  try {
    const response = await requestListing({
      format, spec: windowName, title, filters: activeFilters, columns, rows, settings,
    }, { apiFetch, ui });
    const blob = await response.blob();
    if (isCurrent()) saveListingFile(blob, windowName, format);
  } catch (error) {
    if (isCurrent()) toast.error(renderErrorMessage(error, ui));
  }
}

/**
 * The list's "Export" button: downloads the same listing the report drawer renders, without
 * opening it (ETP-6745). Not to be confused with `ListExportButton`, the import round-trip export.
 * `compact` leaves only the icon, in a square, when the toolbar has no room (`useListToolbarTabsFit`); the
 * accessible name stays. `disabled` is for a host whose rows are not ready. Busy or disabled, the button stays
 * focusable (`aria-disabled`, so the menu can give focus back to it) and its menu stays closed.
 *
 * `variant="selection"` is the floating selection bar's button (icon only, `iconClassName` sizes it, the menu
 * opens upwards). Its host gives the selected records through `getRows`. They are read on click, so its
 * download never goes stale: the file still arrives after the bar closes. The toolbar's download is dropped
 * once the button is gone or serves another window.
 */
export default function ListDownloadMenu({
  variant = 'toolbar', iconClassName, compact = false, disabled = false, windowName, title, columns, apiBaseUrl, entity, token,
  buildListQuery, filterRows, getRows, activeFilters,
}) {
  const ui = useUI();
  const apiFetch = useApiFetch(apiBaseUrl);
  const cellContext = useListingCellContext();
  const [exporting, setExporting] = useState(false);
  const activeRequest = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const blocked = exporting || disabled;
  const isSelection = variant === 'selection';
  const { testId, side, button } = VARIANTS[variant];

  // Forget an open menu that can no longer be shown, so it does not come back by itself.
  useEffect(() => {
    if (blocked) setMenuOpen(false);
  }, [blocked]);

  useEffect(() => () => {
    activeRequest.current = null;
    setExporting(false);
  }, [windowName]);

  const handleDownload = useCallback(async (format) => {
    if (activeRequest.current) return;
    const request = {};
    activeRequest.current = request;
    const isCurrent = () => activeRequest.current === request;
    setExporting(true);
    try {
      await downloadListing({
        format,
        source: {
          windowName, title, columns, activeFilters, apiBaseUrl, entity, token, buildListQuery, filterRows,
          getRows,
        },
        cellContext,
        apiFetch,
        ui,
        isCurrent: isSelection ? () => true : isCurrent,
      });
    } finally {
      if (isCurrent()) {
        activeRequest.current = null;
        setExporting(false);
      }
    }
  }, [windowName, title, columns, activeFilters, apiBaseUrl, entity, token, buildListQuery, filterRows, getRows,
    isSelection, cellContext, apiFetch, ui]);

  const LeadingIcon = exporting ? CircleNotchIcon : UploadSimpleIcon;
  const leadingIconClass = [iconClassName, exporting && 'animate-spin'].filter(Boolean).join(' ') || undefined;

  return (
    <DropdownMenu
      open={menuOpen && !blocked}
      onOpenChange={(next) => setMenuOpen(next && !blocked)}
      data-testid="DropdownMenu__ListDownload">
      <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__ListDownload">
        <Button
          type="button"
          variant={button.variant}
          size={button.size}
          aria-disabled={blocked || undefined}
          aria-busy={exporting}
          aria-label={ui('export')}
          title={compact || isSelection ? ui('export') : undefined}
          className={button.className}
          data-toolbar-compact={compact || undefined}
          data-testid={`${testId}-button`}>
          <LeadingIcon
            className={leadingIconClass}
            data-testid="LeadingIcon__ListDownload" />
          {!isSelection && (
            <>
              {/* Hidden by the button's `data-toolbar-compact`, not removed: the toolbar fit takes that
                  attribute off to measure the full button. */}
              <span className="px-1 group-data-[toolbar-compact=true]/export:hidden">{ui('export')}</span>
              <CaretDownIcon
                className="group-data-[toolbar-compact=true]/export:hidden"
                data-testid="CaretDown__ListDownload" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side={side}
        className={`w-[172px] rounded-lg border-0 px-0 py-2 ${MENU_SHADOW}`}
        data-testid="DropdownMenuContent__ListDownload">
        {DOWNLOAD_FORMATS.map(({ id, labelKey, icon: Icon }) => (
          <DropdownMenuItem
            key={id}
            onClick={() => handleDownload(id)}
            className="h-8 gap-0 rounded-none px-2 py-1 text-sm font-normal leading-6 text-foreground focus:bg-[var(--surface-subtle)] focus:text-foreground [&>svg]:size-5"
            data-testid={`${testId}-${id}`}>
            <Icon className="ml-1 text-[#81848F]" data-testid="Icon__ListDownload" />
            <span className="whitespace-nowrap pl-2 pr-4">{ui(labelKey)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
