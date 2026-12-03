import { useEffect, useRef, useState } from 'react';
import { useUI } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const DEFAULT_MAX_HEIGHT = 820;

function PrintablePage({ html, title, pageWidth, pageHeight, scale, 'data-testid': testId }) {
  return (
    <div
      className="mx-auto overflow-hidden rounded-md border bg-white"
      style={{ width: pageWidth * scale, height: pageHeight * scale }}
    >
      <iframe
        title={title}
        srcDoc={html}
        sandbox=""
        scrolling="no"
        style={{ width: pageWidth, height: pageHeight, border: 0, transform: `scale(${scale})`, transformOrigin: 'top left' }}
        data-testid={testId}
      />
    </div>
  );
}

/**
 * A printable page laid out at its native size inside a sandboxed iframe. The inline preview
 * fits the available width and height; the dialog retains native size and scrolls on small screens.
 */
export default function PrintablePreviewFrame({
  html, title, pageWidth, pageHeight, maxHeight = DEFAULT_MAX_HEIGHT, testId = 'PrintablePreviewFrame',
}) {
  const ui = useUI();
  const [scale, setScale] = useState(1);
  const boxRef = useRef(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === 'undefined') return undefined;
    const fit = () => setScale(Math.min(1, box.clientWidth / pageWidth, maxHeight / pageHeight) || 1);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [pageWidth, pageHeight, maxHeight]);

  const page = { html, title, pageWidth, pageHeight };
  return (
    <div ref={boxRef} className="w-full space-y-2">
      <Dialog data-testid={`${testId}__dialog`}>
        <DialogTrigger asChild data-testid={`${testId}__expand-trigger`}>
          <Button type="button" variant="outline" size="sm" disabled={!html} data-testid={`${testId}__expand`}>
            {ui('documentTemplatesExpandPreview')}
          </Button>
        </DialogTrigger>
        <DialogContent className="w-[calc(100%-1rem)] sm:max-w-[75rem]" data-testid={`${testId}__expanded`}>
          <DialogTitle data-testid={`${testId}__expanded-title`}>{title}</DialogTitle>
          <DialogDescription className="sr-only" data-testid={`${testId}__expanded-description`}>
            {ui('documentTemplatesPreviewHint')}
          </DialogDescription>
          <div className="max-h-[calc(100dvh-8rem)] overflow-auto" tabIndex={0} role="region" aria-label={title}>
            <PrintablePage {...page} scale={1} data-testid={`${testId}__full-size`} />
          </div>
        </DialogContent>
      </Dialog>
      <PrintablePage {...page} scale={scale} data-testid={testId} />
    </div>
  );
}
