import React, { useState } from 'react';
import { requestPrintable } from '@/lib/printables.js';
import { useUI } from '@/i18n';

export function use349Pdf() {
  const ui = useUI();
  const [pdfUrl,  setPdfUrl]  = useState(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);

  // Revoke the object URL when the component unmounts to avoid memory leaks
  React.useEffect(() => {
    return () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); };
  }, [pdfUrl]);

  async function generatePdf(decl, operators = []) {
    setLoading(true);
    setError(null);
    try {
      // Preserve the edited draft rows. The server resolves the organization
      // and calculates totals, and only renders the known 349 layout.
      const response = await requestPrintable({
        kind: 'model-349', spec: 'fiscal-models', format: 'pdf',
        meta: {
          year: decl.year, period: decl.period,
          contact: decl.contact ?? '', phone: decl.phone ?? '',
        },
        rows: operators.map(({ key, name, nif, base }) => ({
          key: key ?? '', name: name ?? '', nif: nif ?? '', base: Number(base ?? 0),
        })),
      }, { translate: ui });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(url);
      return url;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  }

  function clearPdf() {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    setPdfUrl(null);
    setError(null);
  }

  return { pdfUrl, loading, error, generatePdf, clearPdf };
}
