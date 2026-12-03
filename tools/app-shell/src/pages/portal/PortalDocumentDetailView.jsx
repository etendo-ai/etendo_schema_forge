import {
  ArrowLeftIcon,
  FileXIcon,
  CornersOutIcon,
  DotsThreeVerticalIcon,
  DownloadSimpleIcon,
  MagnifyingGlassMinusIcon,
  MagnifyingGlassPlusIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useUI } from '@/i18n';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import PdfViewer, { usePdfZoom } from '@/windows/custom/shared/PdfViewer.jsx';
import FileLightbox from '@/windows/custom/shared/FileLightbox.jsx';
import { formatGroupedNumber } from '@/lib/formatCurrency.js';
import {
  PORTAL_ERROR, fetchPortalDocument, fetchPortalDocumentPdf,
} from '@/lib/portal/portalApi.js';
import { portalPdfFileName } from '@/lib/portal/portalInvoices.js';
import { saveBlobAsFile } from '@/lib/portal/portalDownload.js';
import {
  PortalDate, PortalDocumentStatus, PortalMain, PortalMoney, PortalPaymentStatus, PORTAL_SECTION_TITLE,
  PORTAL_FIGMA_BUTTON_SECONDARY, PORTAL_FIGMA_SHADOW, PortalCreatedWithHeaderLink, PORTAL_MOBILE_NO_SCROLLBAR,
} from './PortalBits.jsx';

import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  Sheet, SheetOverlay, SheetPortal, SheetTitle,
} from '@/components/ui/sheet';
import { PORTAL_KIND_META, documentLabelKey } from './portalPresentation.js';
import PortalDecisionActions from './PortalDecisionActions.jsx';
import { PortalDetailsCard, PortalRelatedList } from './PortalDetailPanel.jsx';

/** Quantities may be fractional (kg, hours): never round them to an integer. */
function formatQuantity(value) {
  return value == null ? '—'
    : formatGroupedNumber(value, { minimumFractionDigits: 0, maximumFractionDigits: 4 });
}

/**
 * One document, read-only (design Documento / Movil-Documento).
 *
 * Desktop: the header (back, "<Kind> <Nº>", breadcrumb); the real printable on the left — the
 * document's main attachment, the very file the email links to — in the app's PDF viewer with
 * zoom in / full screen / zoom out; on the right the title with "Emitido por", "Descargar PDF",
 * the summary card and "Documentos relacionados". Only when the document has no printable does
 * the left pane fall back to a sheet drawn from the data, under a "PDF no disponible" note.
 *
 * Mobile (light redesign, 2026-12-03): a header with back, title and "Emitido por" (no company
 * logo), then the grey full-width "Descargar PDF" pill; the summary card; "Ver PDF" (the printable
 * at full screen); the related documents; and, for a quotation the customer can answer, the fixed
 * Aceptar / Rechazar bar over the bottom navigation. No lines, no comments.
 *
 * Comments and Accept / Reject (quotations) are agreed OUT items (Part C), so their slots are
 * left out.
 */
/**
 * The desktop drawer the detail opens in (Figma prototype, 2026-11-17): over the list it was opened
 * from, a dimming backdrop over the whole viewport and "Panel PDC" as a sheet 8px from the top,
 * right and bottom edges, 1008px wide at 1440 (70% of the viewport, 720–1344px; the side panel
 * stays 320px). Closes with the panel's X, Escape or a click on the backdrop; Radix traps the focus
 * inside and gives it back to what opened it (the list row). A 200ms slide-in, only without
 * reduced motion. Built on the shared `Sheet` pieces with the Radix content directly, like the
 * invoice inbox's review drawer, because `SheetContent` draws its own close button.
 */
const DETAIL_DRAWER = [
  'fixed bottom-2 right-2 top-2 z-50 flex w-[clamp(720px,70vw,1344px)] max-w-[calc(100vw-16px)] flex-col',
  'overflow-hidden rounded-xl outline-none',
  'motion-safe:data-[state=open]:[animation:slide-in-from-right_200ms_ease-out]',
].join(' ');

function PortalDetailDrawer({ title, onClose, children }) {
  return (
    <Sheet open onOpenChange={(next) => { if (!next) onClose(); }} data-testid="Sheet__6a1d3b">
      <SheetPortal data-testid="SheetPortal__6a1d3b">
        <SheetOverlay className="bg-[hsl(var(--scrim)/0.35)]" data-testid="portal-detail-backdrop" />
        <DialogPrimitive.Content aria-describedby={undefined} className={DETAIL_DRAWER} data-testid="portal-detail-drawer">
          <SheetTitle className="sr-only" data-testid="SheetTitle__6a1d3b">{title}</SheetTitle>
          {children}
        </DialogPrimitive.Content>
      </SheetPortal>
    </Sheet>
  );
}

export default function PortalDocumentDetailView({
  apiFetch, token, kind, id, identity, logoUrl, onNavigate, onInvalid,
  listGroup = null, presentation = 'page', origin = null,
}) {
  const ui = useUI();
  const [document, setDocument] = useState(null);
  const [state, setState] = useState('loading');
  const [pdf, setPdf] = useState({ status: 'idle', blob: null, url: null });
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // ETP-6209 KPIs: where this open came from (`?origin=`), read once per document: a later change of
  // the navigation state must not refetch it.
  const originRef = useRef(origin);
  originRef.current = origin;

  useEffect(() => {
    let active = true;
    setState('loading');
    setDocument(null);
    fetchPortalDocument(apiFetch, token, kind, id, { origin: originRef.current }).then((loaded) => {
      if (!active) return;
      setDocument(loaded);
      setState('ready');
    }).catch((error) => {
      if (!active) return;
      if (error?.code === PORTAL_ERROR.invalidLink) {
        onInvalid();
        return;
      }
      setState(error?.status === 404 ? 'notFound' : 'failed');
    });
    return () => { active = false; };
  }, [apiFetch, token, kind, id, onInvalid]);

  /**
   * The printable is fetched as soon as the detail says there is one (stored, or renderable: the
   * server renders and stores a missing one on this request, ETP-6209): it is the left pane itself.
   * The blob is rebuilt as `application/pdf` whatever the server labelled it, so a main attachment
   * that is not a PDF is handed to the PDF renderer — where it fails to render — and never parsed
   * as a document that could run script in the SPA's origin (review N-d).
   */
  useEffect(() => {
    if (!document?.hasPdf) return undefined;
    let active = true;
    let objectUrl = null;
    setPdf({ status: 'loading', blob: null, url: null });
    // The automatic preview is not a download (ETP-6209 KPIs): `purpose=preview`.
    fetchPortalDocumentPdf(apiFetch, token, kind, id, { purpose: 'preview' }).then((blob) => {
      if (!active) return;
      const typed = new Blob([blob], { type: 'application/pdf' });
      objectUrl = URL.createObjectURL(typed);
      setPdf({ status: 'ready', blob: typed, url: objectUrl });
    }).catch((error) => {
      if (!active) return;
      if (error?.code === PORTAL_ERROR.invalidLink) {
        onInvalid();
        return;
      }
      // 404: the document has no printable and the server could not render one (ETP-6209: it
      // renders a missing PDF on this request) — "PDF no disponible", not a download error.
      setPdf({ status: error?.status === 404 ? 'unavailable' : 'failed', blob: null, url: null });
    });
    // An object URL pins its blob until released.
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiFetch, token, kind, id, document?.hasPdf, onInvalid]);

  const fileName = portalPdfFileName(document ?? { id });
  // The Download button re-requests the printable as a `download` (ETP-6209 KPIs: the preview is
  // not a download). Should that request fail, the preview's copy is still saved: the customer
  // gets the file either way.
  const downloadPdf = useCallback(() => {
    if (!pdf.blob) return;
    const fallback = pdf.blob;
    fetchPortalDocumentPdf(apiFetch, token, kind, id, { purpose: 'download', origin: 'detail' })
      .then((blob) => saveBlobAsFile(new Blob([blob], { type: 'application/pdf' }), fileName))
      .catch((error) => {
        if (error?.code === PORTAL_ERROR.invalidLink) {
          onInvalid();
          return;
        }
        saveBlobAsFile(fallback, fileName);
      });
  }, [pdf.blob, fileName, apiFetch, token, kind, id, onInvalid]);

  // "Documentos relacionados" refresh: re-reads the document quietly (no loading screen) and
  // keeps everything else on the page as it is.
  const [refreshingRelated, setRefreshingRelated] = useState(false);
  const refreshRelated = useCallback(() => {
    setRefreshingRelated(true);
    fetchPortalDocument(apiFetch, token, kind, id, { origin: 'refresh' }).then(setDocument).catch((error) => {
      if (error?.code === PORTAL_ERROR.invalidLink) onInvalid();
    }).finally(() => setRefreshingRelated(false));
  }, [apiFetch, token, kind, id, onInvalid]);

  const plural = ui(PORTAL_KIND_META[kind].pluralKey);
  // Back to the list underneath, on the tab it was opened from.
  const back = () => onNavigate(listGroup ? { view: 'list', kind, group: listGroup } : { view: 'list', kind });
  const drawer = presentation === 'drawer';

  if (state !== 'ready') {
    const notReady = (
      <DocumentNotReady
        state={state}
        title={ui(PORTAL_KIND_META[kind].singularKey)}
        plural={plural}
        onBack={back}
        onNavigate={onNavigate}
        data-testid="DocumentNotReady__6a1d3b" />
    );
    if (!drawer) return notReady;
    return (
      <PortalDetailDrawer title={ui(PORTAL_KIND_META[kind].singularKey)} onClose={back} data-testid="PortalDetailDrawer__6a1d3b">
        <div className="flex min-h-0 flex-1 flex-col rounded-xl bg-card p-2">{notReady}</div>
      </PortalDetailDrawer>
    );
  }

  const title = `${ui(documentLabelKey(document))} ${document.documentNo ?? ''}`.trim();
  const issuer = document.issuer || identity?.tenantName || '';
  const pdfReady = pdf.status === 'ready';
  const showSheet = !document.hasPdf || pdf.status === 'failed' || pdf.status === 'unavailable';

  const lightbox = pdfReady ? (
    <FileLightbox
      open={lightboxOpen}
      onClose={() => setLightboxOpen(false)}
      file={{ objectUrl: pdf.url, fileName, mimeType: 'application/pdf' }}
      data-testid="portal-pdf-lightbox"
    />
  ) : null;

  // The page presentation (mobile, and desktop when not in the drawer) keeps its own headers: the
  // mobile top bar and the desktop back + breadcrumb. The drawer has neither (Figma prototype).
  const pageHeaders = (
    <>
      {/* Mobile header (light redesign 2026-12-03): back, title and "Emitido por"; no company logo
          (user decision 2026-12-03, over CP-46) and no download circle (invisible in the design).
          Then "Descargar PDF" as a grey full-width pill: prominent, but not blue (Aceptar is). */}
      <header className="flex shrink-0 flex-col gap-3 border-b border-[#E3E7EC] bg-white px-4 pb-5 pt-4 md:hidden">
        <div className="flex h-10 min-w-0 items-center gap-3">
          <button
            type="button"
            aria-label={ui('portalBack', { list: plural })}
            onClick={back}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#81848F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="portal-back-mobile"
          >
            <ArrowLeftIcon size={22.22} aria-hidden="true" data-testid="ArrowLeft__6a1d3b" />
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className="truncate text-base font-medium leading-6 tracking-[-0.005em] text-[#1B1A1F] [font-family:inherit]">{title}</h1>
            {/* "Emitido por Mi Empresa SL", no colon, as the mobile Figma (2026-12-03); the desktop
                panel keeps `portalIssuedBy` ("Emitido por: …"). */}
            <span className="truncate text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalIssuedByMobile', { name: issuer })}</span>
          </div>
        </div>
        {document.hasPdf ? (
          <button
            type="button"
            onClick={downloadPdf}
            disabled={!pdfReady}
            className="flex h-10 w-full items-center justify-center rounded-full bg-[#F3F5F9] px-3 py-2 text-sm font-medium leading-6 text-[#1B1A1F] hover:bg-[#E3E7EC] disabled:opacity-50"
            data-testid="portal-download-pdf-mobile"
          >
            <DownloadSimpleIcon size={20} className="shrink-0 text-[#81848F]" aria-hidden="true" data-testid="Download__6a1d3b" />
            <span className="px-2">{ui('portalDownloadPdf')}</span>
          </button>
        ) : null}
      </header>

      <DesktopHeader
        title={title}
        breadcrumb={`${ui('portalNavMyDocuments')} / ${plural} / ${document.documentNo ?? ''}`}
        plural={plural}
        onBack={back}
        data-testid="DesktopHeader__6a1d3b" />
    </>
  );

  const main = (
      <main
        // Desktop: the Figma's "Panel PDC" — the PDF area and the 320px side panel side by side,
        // full height, rounded only at the outer ends; the shell's 8px padding frames it.
        className={`flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-28 md:flex-row md:items-stretch md:gap-0 md:overflow-hidden md:p-0 ${PORTAL_MOBILE_NO_SCROLLBAR}`}
        data-testid="portal-document-detail"
      >
        {/* Left pane: the printable, or the data sheet when there is none */}
        <section
          aria-label={ui('portalPreviewLabel')}
          className="relative isolate hidden min-w-0 flex-1 overflow-hidden rounded-l-xl bg-[#E3E7EC] md:flex md:flex-col"
          data-testid="portal-document-preview"
        >
          <PreviewPane
            showSheet={showSheet}
            pdf={pdf}
            document={document}
            issuer={issuer}
            logoUrl={logoUrl}
            onFullScreen={() => setLightboxOpen(true)}
            onDownload={downloadPdf}
            data-testid="PreviewPane__6a1d3b" />
        </section>

        {/* Right pane */}
        <aside className="flex min-w-0 flex-col gap-4 md:w-[320px] md:flex-none md:gap-0 md:overflow-y-auto md:rounded-r-xl md:bg-white">
          {/* Desktop panel (Figma, 2026-11-17): the title with "Emitido por" and the close button,
              then "Botones principales" — Aceptar / Rechazar where they apply, Descargar PDF. */}
          {/* Cabecera: 68px, padding 12px, the close button 36×36 at the top right. */}
          <div className="relative hidden h-[68px] shrink-0 flex-col justify-center border-b border-[#E3E7EC] p-3 pr-12 md:flex">
            <h2 className="truncate text-xl font-semibold leading-7 tracking-[-0.005em] text-[#1B1A1F]" data-testid="portal-panel-title">{title}</h2>
            <span className="truncate text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalIssuedBy', { name: issuer })}</span>
            <button
              type="button"
              aria-label={ui('close')}
              title={ui('close')}
              onClick={back}
              className="absolute right-2 top-1 flex h-9 w-9 items-center justify-center rounded-lg text-[#81848F] hover:bg-[#F3F5F9]"
              data-testid="portal-panel-close"
            >
              <XIcon size={20} aria-hidden="true" data-testid="X__6a1d3b" />
            </button>
          </div>
          <div className="hidden flex-wrap gap-2 px-3 pt-2 md:flex" data-testid="portal-panel-buttons">
            <PortalDecisionActions
              apiFetch={apiFetch}
              token={token}
              document={document}
              tenantName={identity?.tenantName}
              onInvalid={onInvalid}
              variant="inline"
              data-testid="PortalDecisionActions__6a1d3b" />
            {document.hasPdf ? (
              <button type="button" className={PORTAL_FIGMA_BUTTON_SECONDARY} onClick={downloadPdf} disabled={!pdfReady} data-testid="portal-download-pdf">
                <DownloadSimpleIcon size={20} className="text-[#81848F]" aria-hidden="true" data-testid="DownloadSimple__6a1d3b" />
                <span className="px-1">{ui('portalDownloadPdf')}</span>
              </button>
            ) : null}
          </div>

          {/* "Tabla": the details card and the related documents (desktop). */}
          <div className="hidden flex-col gap-4 py-3 md:flex" data-testid="portal-document-details">
            <div className="px-3">
              <PortalDetailsCard document={document} data-testid="PortalDetailsCard__6a1d3b" />
            </div>
            {document.kind === 'INVOICE' && document.installments.length > 1 ? (
              <div className="px-3"><Installments document={document} data-testid="Installments__6a1d3b" /></div>
            ) : null}
            <div className="px-3">
              <PortalRelatedList
                related={document.related}
                refreshing={refreshingRelated}
                onRefresh={refreshRelated}
                onOpen={(item) => onNavigate({ view: 'doc', kind: item.kind, id: item.id, ...(listGroup && item.kind === kind ? { group: listGroup } : {}) }, 'related')}
                data-testid="PortalRelatedList__6a1d3b" />
            </div>
          </div>

          {/* Mobile (light redesign, 2026-12-03; body gap 8px): the summary card (16px 16px 0
              around it), "Ver PDF", the related documents and, for a quotation the customer can
              answer, the fixed Aceptar / Rechazar bar. No lines and no comments box: both are out of
              the portal's scope (PO decision). */}
          <div className="flex flex-col gap-2 pb-4 md:hidden" data-testid="portal-document-cards-panel">
            <div className="px-4 pt-4">
              <PortalSummary document={document} data-testid="PortalSummary__6a1d3b" />
            </div>
            {document.hasPdf ? (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                disabled={!pdfReady}
                className="mx-4 self-end text-sm font-medium leading-6 text-[#1B1A1F] underline underline-offset-2 disabled:opacity-50"
                data-testid="portal-view-pdf"
              >
                {ui('portalViewPdf')}
              </button>
            ) : null}
            {document.kind === 'INVOICE' && document.installments.length > 1 ? (
              <div className="px-4"><Installments document={document} data-testid="Installments__6a1d3b" /></div>
            ) : null}
            <PortalRelatedList
              variant="mobile"
              related={document.related}
              refreshing={refreshingRelated}
              onRefresh={refreshRelated}
              onOpen={(item) => onNavigate({ view: 'doc', kind: item.kind, id: item.id }, 'related')}
              data-testid="PortalRelatedList__6a1d3b" />
            {/* Part C on mobile: the bottom action bar (fixed; or, when the quotation cannot be
                answered, today's in-flow notices). */}
            <div className="px-4">
              <PortalDecisionActions
                apiFetch={apiFetch}
                token={token}
                document={document}
                tenantName={identity?.tenantName}
                onInvalid={onInvalid}
                variant="bar"
                data-testid="PortalDecisionActions__6a1d3b" />
            </div>
          </div>
        </aside>
      </main>
  );

  if (drawer) {
    return (
      <PortalDetailDrawer title={title} onClose={back} data-testid="PortalDetailDrawer__6a1d3b">
        {main}
        {lightbox}
      </PortalDetailDrawer>
    );
  }
  return (
    <>
      {pageHeaders}
      {main}
      {lightbox}
    </>
  );
}

function DesktopHeader({ title, breadcrumb, plural, onBack }) {
  const ui = useUI();
  return (
    <header className="hidden items-center gap-3 px-1 pb-3 pt-1 md:flex" data-testid="portal-view-header">
      <button
        type="button"
        aria-label={ui('portalBack', { list: plural })}
        onClick={onBack}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card"
        data-testid="portal-back"
      >
        <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" data-testid="ArrowLeft__6a1d3b" />
      </button>
      <div className="flex min-w-0 flex-col">
        <h1 className="truncate text-lg font-semibold leading-7" data-testid="portal-view-title">{title}</h1>
        <span className="truncate text-xs leading-4 text-muted-foreground" data-testid="portal-breadcrumb">{breadcrumb}</span>
      </div>
      {/* The Etendo link on the right, as in the home and list headers. */}
      <div className="ml-auto flex shrink-0 items-center">
        <PortalCreatedWithHeaderLink data-testid="PortalCreatedWithHeaderLink__6a1d3b" />
      </div>
    </header>
  );
}

/** The PDF area's padding (Figma "Panel PDC": 24px top, 28px sides, none at the bottom). */
const PREVIEW_PADDING = Object.freeze({ top: 24, right: 28, bottom: 0, left: 28 });

/** One 44×38 button of the toolbar group. */
const PREVIEW_TOOL = 'flex h-[38px] w-11 items-center justify-center bg-white text-[#81848F] hover:bg-[#F3F5F9] disabled:cursor-not-allowed disabled:opacity-40';

/**
 * The printable in the app's PDF viewer (`PdfViewer`, as the invoice and file previews use it),
 * laid out as the Figma's "Panel PDC" PDF area: on #E3E7EC, the page fills the area's width minus
 * its 28px sides, starts 24px from the top and runs into the bottom edge, scrolling inside the area
 * (the page keeps the viewer's own white sheet and shadow-md). `usePdfZoom`'s scale multiplies that
 * fitted width.
 *
 * The toolbar is the Figma's button group at the area's top right: zoom in, full screen (the app's
 * `FileLightbox`, as before), zoom out and a kebab. The design gives the kebab no behaviour, so it
 * offers only what the portal already does for this document: "Descargar PDF".
 */
function PortalPdfPreview({ url, onFullScreen, onDownload }) {
  const ui = useUI();
  const zoom = usePdfZoom();
  const divider = 'w-px self-stretch bg-[#E3E7EC]';
  return (
    <div className="relative min-h-0 flex-1" data-testid="portal-pdf-pane">
      <div
        className={`absolute right-2 top-2 z-10 flex overflow-hidden rounded-lg border border-[#C7CBD3] p-px ${PORTAL_FIGMA_SHADOW}`}
        data-testid="portal-pdf-controls"
      >
        <button type="button" onClick={zoom.zoomIn} disabled={!zoom.canZoomIn} aria-label={ui('pdfViewerZoomIn')} className={`${PREVIEW_TOOL} rounded-l-[7px]`} data-testid="portal-pdf-zoom-in">
          <MagnifyingGlassPlusIcon size={20} aria-hidden="true" data-testid="MagnifyingGlassPlus__6a1d3b" />
        </button>
        <span className={divider} aria-hidden="true" />
        <button type="button" onClick={onFullScreen} aria-label={ui('portalFullScreen')} className={PREVIEW_TOOL} data-testid="portal-pdf-full-screen">
          <CornersOutIcon size={20} aria-hidden="true" data-testid="CornersOut__6a1d3b" />
        </button>
        <span className={divider} aria-hidden="true" />
        <button type="button" onClick={zoom.zoomOut} disabled={!zoom.canZoomOut} aria-label={ui('pdfViewerZoomOut')} className={PREVIEW_TOOL} data-testid="portal-pdf-zoom-out">
          <MagnifyingGlassMinusIcon size={20} aria-hidden="true" data-testid="MagnifyingGlassMinus__6a1d3b" />
        </button>
        <span className={divider} aria-hidden="true" />
        <DropdownMenu data-testid="DropdownMenu__6a1d3b">
          <DropdownMenuTrigger asChild data-testid="DropdownMenuTrigger__6a1d3b">
            <button type="button" aria-label={ui('moreOptions')} className={`${PREVIEW_TOOL} rounded-r-[7px]`} data-testid="portal-pdf-more">
              <DotsThreeVerticalIcon size={20} aria-hidden="true" data-testid="DotsThreeVertical__6a1d3b" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" data-testid="DropdownMenuContent__6a1d3b">
            <DropdownMenuItem onSelect={onDownload} data-testid="portal-pdf-more-download">
              <DownloadSimpleIcon size={16} className="mr-2 text-[#81848F]" aria-hidden="true" data-testid="DownloadSimple__6a1d3b" />
              {ui('portalDownloadPdf')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="absolute inset-0">
        <PdfViewer
          url={url}
          zoom={zoom}
          hideToolbar
          contentPadding={PREVIEW_PADDING}
          data-testid="PdfViewer__6a1d3b" />
      </div>
    </div>
  );
}

/**
 * The mobile summary card (designer's redesign, 2026-11-25; light redesign 2026-12-03): "Importe
 * total" (12/16) and the amount (500 30/32, -0.015em) with the 28px bordered status badge on the
 * right, over a 1px #E3E7EC rule; then 20px label / value rows, 12px apart (14/20, label #6B7280,
 * value right):
 * Fecha, the kind's own date (Válido hasta, Vencimiento), an invoice's payment state and
 * outstanding, Método de pago, Base imponible and Impuestos (with the tax name when there is one).
 * A shipment has no amounts: only its status and date.
 */
function PortalSummary({ document }) {
  const ui = useUI();
  const hasAmounts = document.kind !== 'SHIPMENT';
  const isInvoice = document.kind === 'INVOICE';
  const taxesTotal = document.taxes.reduce((sum, tax) => sum + (tax.taxAmount ?? 0), 0);
  const taxNames = document.taxes.map((tax) => tax.tax).filter(Boolean);
  const taxesLabel = taxNames.length === 1
    ? `${ui('portalFieldTaxes')} (${taxNames[0]})` : ui('portalFieldTaxes');
  const rows = [
    { key: 'date', label: ui('date'), value: <PortalDate value={document.date} data-testid="PortalDate__6a1d3b" /> },
    document.kind === 'QUOTATION'
      ? { key: 'validUntil', label: ui('portalColValidUntil'), value: <PortalDate value={document.validUntil} data-testid="PortalDate__6a1d3b" /> }
      : null,
    isInvoice
      ? { key: 'dueDate', label: ui('portalColDueDate'), value: <PortalDate value={document.dueDate} data-testid="PortalDate__6a1d3b" /> }
      : null,
    isInvoice
      ? {
        key: 'paymentStatus',
        label: ui('portalColPaymentStatus'),
        value: <PortalPaymentStatus
          document={document}
          installments={document.installments}
          palette="figma"
          className="rounded-full font-normal"
          data-testid="PortalPaymentStatus__6a1d3b" />,
      }
      : null,
    isInvoice
      ? { key: 'outstanding', label: ui('portalColOutstanding'), value: <PortalMoney currency={document.currency} value={document.outstandingAmount} data-testid="PortalMoney__6a1d3b" /> }
      : null,
    document.paymentMethod
      ? { key: 'paymentMethod', label: ui('portalFieldPaymentMethod'), value: document.paymentMethod }
      : null,
    hasAmounts
      ? { key: 'taxBase', label: ui('portalColTaxBase'), value: <PortalMoney currency={document.currency} value={document.taxBase} data-testid="PortalMoney__6a1d3b" /> }
      : null,
    hasAmounts
      ? { key: 'taxes', label: taxesLabel, value: <PortalMoney currency={document.currency} value={taxesTotal} data-testid="PortalMoney__6a1d3b" /> }
      : null,
  ].filter(Boolean);
  return (
    <section className="flex flex-col rounded-xl bg-white px-4 pb-2 pt-4" data-testid="portal-mobile-summary">
      <div className="flex items-start justify-between gap-3 border-b border-[#E3E7EC] pb-3">
        {hasAmounts ? (
          <div className="flex min-w-0 flex-col">
            <span className="text-xs leading-4 tracking-[-0.005em] text-[#6B7280]">{ui('portalSummaryTotal')}</span>
            <PortalMoney
              currency={document.currency}
              value={document.grandTotal}
              className="truncate text-[30px] font-medium leading-8 tracking-[-0.015em] tabular-nums text-[#1B1A1F]"
              testId="portal-mobile-summary-total"
              data-testid="PortalMoney__6a1d3b" />
          </div>
        ) : <span />}
        <PortalDocumentStatus
          status={document.documentStatus}
          palette="figma"
          className="box-border h-7 shrink-0 rounded-full px-3 py-[3px] text-sm font-normal leading-5"
          data-testid="PortalDocumentStatus__6a1d3b" />
      </div>
      <dl className="flex flex-col gap-3 py-3">
        {rows.map((row) => (
          <div key={row.key} className="flex min-h-5 items-center justify-between gap-3 text-sm leading-5" data-testid={`portal-mobile-summary-${row.key}`}>
            <dt className="text-[#6B7280]">{row.label}</dt>
            <dd className="min-w-0 truncate text-right text-[#1B1A1F] tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** An invoice's instalments, when there is more than one. */
/**
 * Pairs each row with a React key built from its own content (the API sends no line id), with a
 * counter only for rows that are identical, so a key never depends on the row's position alone.
 */
function withStableKeys(items, keyOf) {
  const seen = new Map();
  return (items ?? []).map((item) => {
    const base = keyOf(item);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { item, key: count ? `${base}#${count}` : base };
  });
}

const installmentKey = (installment) => `${installment.dueDate}|${installment.amount}`;
const lineKey = (line) => `${line.productCode}|${line.product}|${line.description}|${line.quantity}|${line.amount}`;

/** The detail while it loads, or when it is not found or failed to load. */
function DocumentNotReady({ state, title, plural, onBack, onNavigate }) {
  const ui = useUI();
  return (
    <>
      <DesktopHeader
        title={title}
        breadcrumb={`${ui('portalNavMyDocuments')} / ${plural}`}
        plural={plural}
        onBack={onBack}
        data-testid="DesktopHeader__6a1d3b" />
      <PortalMain className="p-6" data-testid="PortalMain__6a1d3b">
        {state === 'loading' ? (
          <p className="text-sm text-muted-foreground" data-testid="portal-document-loading">{ui('loading')}</p>
        ) : (
          <div className="flex flex-col items-center px-6 py-12 text-center" data-testid="portal-document-unavailable">
            <FileXIcon
              className="h-8 w-8 text-muted-foreground"
              aria-hidden="true"
              data-testid="FileX__6a1d3b" />
            <p className="mt-3 font-medium">
              {ui(state === 'notFound' ? 'portalDocumentNotFoundTitle' : 'portalLoadErrorTitle')}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {ui(state === 'notFound' ? 'portalDocumentNotFoundDescription' : 'portalLoadErrorDescription')}
            </p>
            <Button
              variant="outline"
              className="mt-4"
              onClick={() => onNavigate({ view: 'home' })}
              data-testid="Button__6a1d3b">
              {ui('portalBackToHome')}
            </Button>
          </div>
        )}
      </PortalMain>
    </>
  );
}

/** The left pane: the data sheet when there is no printable, else the PDF once it arrives. */
function PreviewPane({ showSheet, pdf, document, issuer, logoUrl, onFullScreen, onDownload }) {
  const ui = useUI();
  if (showSheet) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        <p className="mx-auto w-full max-w-[640px] text-sm text-muted-foreground" data-testid="portal-pdf-unavailable">
          <span className="font-medium text-foreground">{ui('portalPdfUnavailable')}</span>
          {' · '}{ui(pdf.status === 'failed' ? 'portalDownloadFailed' : 'portalPdfUnavailableHint')}
        </p>
        <DocumentSheet
          document={document}
          issuer={issuer}
          logoUrl={logoUrl}
          data-testid="DocumentSheet__6a1d3b" />
      </div>
    );
  }
  if (pdf.status === 'ready') {
    return (
      <PortalPdfPreview
        url={pdf.url}
        onFullScreen={onFullScreen}
        onDownload={onDownload}
        data-testid="PortalPdfPreview__6a1d3b" />
    );
  }
  return <p className="m-auto text-sm text-muted-foreground" data-testid="portal-pdf-loading">{ui('loading')}</p>;
}

function Installments({ document }) {
  const ui = useUI();
  return (
    <div className="flex flex-col gap-2">
      <h2 className={`${PORTAL_SECTION_TITLE} text-muted-foreground`}>{ui('portalInstallments')}</h2>
      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-3 py-2.5 md:rounded-lg">
        {withStableKeys(document.installments, installmentKey).map(({ item: installment, key }) => (
          <div key={key} className="flex justify-between gap-3 text-sm tabular-nums" data-testid="portal-installment">
            <PortalDate value={installment.dueDate} data-testid="PortalDate__6a1d3b" />
            <span>
              <PortalMoney
                currency={document.currency}
                value={installment.amount}
                data-testid="PortalMoney__6a1d3b" />
              {' · '}{ui('portalColOutstanding')}{' '}
              <PortalMoney
                currency={document.currency}
                value={installment.outstandingAmount}
                data-testid="PortalMoney__6a1d3b" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The fallback left pane when the document has no printable: a sheet drawn from its data. */
function DocumentSheet({ document, issuer, logoUrl }) {
  const ui = useUI();
  const hasAmounts = document.kind !== 'SHIPMENT';
  const taxesTotal = document.taxes.reduce((sum, tax) => sum + (tax.taxAmount ?? 0), 0);
  const label = 'text-[10px] uppercase tracking-[0.06em] text-muted-foreground';
  return (
    <article
      className="mx-auto flex w-full max-w-[640px] flex-col gap-5 rounded-md bg-card px-10 py-9 text-xs leading-[18px] shadow-sm"
      data-testid="portal-document-sheet"
    >
      <div className="flex items-center justify-between gap-4 rounded-[10px] border border-border px-5 py-[18px]">
        <div className="flex items-center gap-3.5">
          {logoUrl ? <img src={logoUrl} alt="" className="h-11 w-11 rounded-lg object-contain" /> : null}
          <b className="text-sm font-semibold">{issuer}</b>
        </div>
        <div className="flex flex-col items-end border-l border-border pl-[18px]">
          <span className={label}>{ui(documentLabelKey(document))}</span>
          <span className="text-xl font-bold leading-[26px]">{document.documentNo}</span>
          {document.currency ? <span className="text-muted-foreground">{document.currency}</span> : null}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3.5">
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-border px-4 py-3.5">
          <span className={cn(label, 'mb-1.5')}>{ui('portalCustomerData')}</span>
          <span><b className="font-semibold">{ui('portalCustomerLabel')}:</b> {document.customer.name}</span>
          {document.customer.address ? <span><b className="font-semibold">{ui('portalAddressLabel')}:</b> {document.customer.address}</span> : null}
        </div>
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-border px-4 py-3.5">
          <span className={cn(label, 'mb-1.5')}>{ui('portalDocumentData')}</span>
          <span><b className="font-semibold">{ui('portalFieldDate')}:</b> <PortalDate value={document.date} data-testid="PortalDate__6a1d3b" /></span>
          {document.validUntil ? <span><b className="font-semibold">{ui('portalColValidUntil')}:</b> <PortalDate value={document.validUntil} data-testid="PortalDate__6a1d3b" /></span> : null}
          {document.paymentMethod ? <span><b className="font-semibold">{ui('portalFieldPaymentMethod')}:</b> {document.paymentMethod}</span> : null}
        </div>
      </div>
      {document.lines.length === 0 ? (
        <p className="text-muted-foreground">{ui('portalNoLines')}</p>
      ) : (
        <table className="w-full border-collapse" data-testid="portal-document-lines">
          <thead>
            <tr className={cn(label, 'border-b border-border text-left')}>
              <th className="py-2 pr-1.5 font-medium">{ui('portalLineCode')}</th>
              <th className="px-1.5 py-2 font-medium">{ui('portalLineDescription')}</th>
              <th className="px-1.5 py-2 text-right font-medium">{ui('portalLineQuantity')}</th>
              {hasAmounts ? <th className="px-1.5 py-2 text-right font-medium">{ui('portalLinePrice')}</th> : null}
              {document.kind === 'QUOTATION' || document.kind === 'ORDER'
                ? <th className="px-1.5 py-2 text-right font-medium">{ui('portalLineDiscount')}</th> : null}
              {hasAmounts ? <th className="px-1.5 py-2 font-medium">{ui('portalLineTax')}</th> : null}
              {hasAmounts ? <th className="py-2 pl-1.5 text-right font-medium">{ui('portalTotal')}</th> : null}
            </tr>
          </thead>
          <tbody>
            {withStableKeys(document.lines, lineKey).map(({ item: line, key }) => (
              <tr key={key}>
                <td className="py-2.5 pr-1.5 text-muted-foreground">{line.productCode || '—'}</td>
                <td className="px-1.5 py-2.5 font-semibold">{line.product || line.description}</td>
                <td className="px-1.5 py-2.5 text-right tabular-nums">
                  {formatQuantity(line.quantity)}{!hasAmounts && line.uom ? ` ${line.uom}` : ''}
                </td>
                {hasAmounts ? (
                  <td className="px-1.5 py-2.5 text-right tabular-nums"><PortalMoney
                    currency={document.currency}
                    value={line.unitPrice}
                    data-testid="PortalMoney__6a1d3b" /></td>
                ) : null}
                {document.kind === 'QUOTATION' || document.kind === 'ORDER' ? (
                  <td className="px-1.5 py-2.5 text-right tabular-nums">
                    {line.discount ? formatGroupedNumber(line.discount, { maximumFractionDigits: 2 }) : '–'}
                  </td>
                ) : null}
                {hasAmounts ? <td className="px-1.5 py-2.5">{line.tax || '—'}</td> : null}
                {hasAmounts ? (
                  <td className="py-2.5 pl-1.5 text-right tabular-nums"><PortalMoney
                    currency={document.currency}
                    value={line.amount}
                    data-testid="PortalMoney__6a1d3b" /></td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {hasAmounts ? (
        <div className="flex justify-end border-t border-border pt-3">
          <div className="flex w-[260px] flex-col gap-1">
            <div className="flex justify-between"><span>{ui('portalSubtotal')}</span><PortalMoney
              currency={document.currency}
              value={document.taxBase}
              data-testid="PortalMoney__6a1d3b" /></div>
            <div className="flex justify-between"><span>{ui('portalFieldTaxes')}</span><PortalMoney
              currency={document.currency}
              value={taxesTotal}
              data-testid="PortalMoney__6a1d3b" /></div>
            <div className="mt-1 flex justify-between border-t border-border pt-2 text-sm font-bold">
              <span>{ui('portalTotal')}</span><PortalMoney
              currency={document.currency}
              value={document.grandTotal}
              data-testid="PortalMoney__6a1d3b" />
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
