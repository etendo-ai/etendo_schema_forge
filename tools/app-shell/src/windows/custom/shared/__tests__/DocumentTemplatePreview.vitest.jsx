// ETP-5988 — the preview of a printable variant: classic renders with no configuration (the current
// document), the others with theirs; a render failure is shown, not swallowed.
// @covers tools/app-shell/src/windows/custom/shared/DocumentTemplatePreview.jsx
// @covers tools/app-shell/src/windows/custom/shared/PrintablePreviewFrame.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const renderHtml = vi.hoisted(() => ({ state: { calls: [], impl: null } }));
const t = vi.hoisted(() => (key) => key);
vi.mock('@/i18n', () => ({ useUI: () => t }));
const company = vi.hoisted(() => ({ session: null }));
vi.mock('@etendo-ai/app-shell-core/auth/api', () => ({
  apiFetch: async (path, opts) => {
    renderHtml.state.calls.push(JSON.parse(opts.body));
    return { ok: true, text: () => renderHtml.state.impl() };
  },
}));
import { buildPrintable } from '../../../../../../../templates/reports/printables.js';
const sample = () => buildPrintable(renderHtml.state.calls[0], {
  company: company.session?.organization, logo: company.session ? 'data:image/png;base64,AAAA' : null,
}).data;

import DocumentTemplatePreview from '../DocumentTemplatePreview.jsx';

describe('DocumentTemplatePreview', () => {
  it('prints the sample with the company name and logo of the session', async () => {
    company.session = { organization: { name: 'Mi Empresa' }, yourCompanyDocumentImageId: 'LOGO1' };
    renderHtml.state.impl = async () => '<p>x</p>';
    render(<DocumentTemplatePreview settings={{ variant: 'classic' }} />);
    await waitFor(() => expect(renderHtml.state.calls.length).toBeGreaterThan(0));
    const data = sample();
    expect(data.companyName).toBe('Mi Empresa');
    expect(data.companyLogoDataUrl).toBe('data:image/png;base64,AAAA');
    expect(data.customerName).toBe('Cliente de ejemplo S.A.');
  });

  beforeEach(() => { renderHtml.state.calls = []; company.session = null; });

  it('renders the current document (no configuration) for classic', async () => {
    renderHtml.state.impl = async () => '<p>classic</p>';
    render(<DocumentTemplatePreview settings={{ variant: 'classic' }} />);
    await waitFor(() => expect(screen.getByTestId('DocumentTemplatePreview__frame').getAttribute('srcdoc')).toBe('<p>classic</p>'));
    expect(renderHtml.state.calls[0]).toEqual({
      kind: 'document-preview', format: 'html', locale: 'es_ES', settings: { variant: 'classic' },
    });
    expect(sample().documentNo).toBe('F-2026/0001');
  });

  it('renders with the chosen variant and no scripts allowed in the frame', async () => {
    renderHtml.state.impl = async () => '<p>modern</p>';
    render(<DocumentTemplatePreview settings={{ variant: 'modern', color: '#0F766E', footerText: 'IBAN' }} />);
    await waitFor(() => expect(renderHtml.state.calls.length).toBeGreaterThan(0));
    expect(renderHtml.state.calls[0].settings).toEqual({ variant: 'modern', color: '#0F766E', footerText: 'IBAN' });
    expect(screen.getByTestId('DocumentTemplatePreview__frame').getAttribute('sandbox')).toBe('');
  });

  it('enlarges the rendered preview without making a second render request', async () => {
    renderHtml.state.impl = async () => '<p>preview</p>';
    render(<DocumentTemplatePreview settings={{ variant: 'modern' }} />);
    const expand = screen.getByRole('button', { name: 'documentTemplatesExpandPreview' });
    await waitFor(() => expect(expand).toBeEnabled());
    fireEvent.click(expand);
    const dialog = screen.getByRole('dialog', { name: 'documentTemplatesPreviewTitle' });
    expect(dialog.querySelector('iframe')).toHaveAttribute('srcdoc', '<p>preview</p>');
    expect(dialog.querySelector('iframe').style.transform).toBe('scale(1)');
    expect(renderHtml.state.calls).toHaveLength(1);
  });

  it('shows the failure instead of an empty frame', async () => {
    renderHtml.state.impl = async () => { throw new Error('jsreport 502'); };
    render(<DocumentTemplatePreview settings={{ variant: 'compact' }} />);
    const error = await screen.findByTestId('DocumentTemplatePreview__error');
    expect(error.textContent).toContain('jsreport 502');
  });
});
