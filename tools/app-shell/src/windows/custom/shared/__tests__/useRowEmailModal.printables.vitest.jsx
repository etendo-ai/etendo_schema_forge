// @covers tools/app-shell/src/windows/custom/shared/useRowEmailModal.jsx
// @covers tools/app-shell/src/windows/custom/shared/documentPdf.js
// @covers tools/app-shell/src/windows/custom/shared/pdfUtils.js
// @covers tools/app-shell/src/components/contract-ui/SendDocumentModal.jsx
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { allIconsAs } from '@/test/iconMock.js';
import { useRowEmailModal } from '../useRowEmailModal.jsx';
import { usePurchaseOrderPdf } from '../usePurchaseOrderPdf.js';

const { translate, session, upload } = vi.hoisted(() => ({
  translate: key => key, session: { authRevision: 0 }, upload: vi.fn(),
}));
vi.mock('@etendo-ai/app-shell-core/auth', async original => ({
  ...(await original()), useAuthOptional: () => session,
}));
vi.mock('@/i18n', () => ({
  useUI: () => translate, useLocaleSwitch: () => ({ locale: 'es_ES' }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@phosphor-icons/react', async original => allIconsAs(() => null, original));
vi.mock('../PdfViewer.jsx', () => ({
  default: ({ url }) => <div data-testid="pdf-viewer" data-url={url} />,
}));
vi.mock('@/components/copilot/ocr/listAttachments.js', async original => ({
  ...(await original()), uploadAndMarkMainAttachment: upload,
}));

function Harness() {
  const { onEmail, emailModalPortal } = useRowEmailModal({
    usePdf: usePurchaseOrderPdf, windowName: 'purchase-order', documentType: 'Order',
    apiBaseUrl: '/sws/neo/purchase-order', token: null,
  });
  return (
    <>
      {['one', 'two'].map(id => (
        <button key={id} onClick={() => onEmail({ id, documentNo: id, businessPartner: id })}>{id}</button>
      ))}
      {emailModalPortal}
    </>
  );
}

const requests = [];
const blobs = new Map();
const legacy = () => fetch.mock.calls.filter(([path]) => path.endsWith('/render'));
const sends = () => fetch.mock.calls.filter(([path]) => path.endsWith('/send'));
const send = () => screen.getByRole('button', { name: 'sendModalSend' });
const download = () => screen.getByTestId('send-modal-download');

beforeEach(() => {
  vi.clearAllMocks();
  session.authRevision = 0;
  requests.length = 0;
  blobs.clear();
  upload.mockResolvedValue({ id: 'attached' });
  URL.createObjectURL = vi.fn(blob => {
    const url = 'blob:preview' + blobs.size;
    blobs.set(url, blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (path, opts) => {
    if (path.includes('/businessPartner/')) {
      const id = path.split('/').at(-1);
      return Response.json({ response: { data: [{ etgoEmail: id + '@example.com' }] } });
    }
    if (path.includes('/doctemplateconfig')) return Response.json({ configured: false });
    if (path === '/api/reports/printables') {
      return new Promise(resolve => requests.push({ body: JSON.parse(opts.body), resolve }));
    }
    if (path.endsWith('/render')) return new Response('legacy');
    if (blobs.has(path)) return { ok: true, blob: async () => blobs.get(path) };
    if (path.endsWith('/send')) return Response.json({ status: 'SENT' });
    throw new Error('Unexpected request');
  }));
});

afterEach(() => vi.unstubAllGlobals());

async function complete(index, status = 200) {
  await act(async () => requests[index].resolve(new Response('%PDF-' + index, {
    status, headers: { 'Content-Type': 'application/pdf' },
  })));
}

it('uses one authenticated document render for row preview, download and attachment', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByText('one'));
  await screen.findByText('one@example.com');
  expect(requests.map(r => r.body.recordIds)).toEqual([['one']]);
  expect(legacy()).toHaveLength(0);
  expect(send()).toBeDisabled();
  expect(download()).toBeDisabled();
  await complete(0);
  const url = (await screen.findByTestId('pdf-viewer')).getAttribute('data-url');
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await user.click(download());
  expect(click.mock.instances[0].href).toBe(url);
  click.mockRestore();
  await user.click(send());
  await waitFor(() => expect(sends()).toHaveLength(1));
  expect(upload).toHaveBeenCalledTimes(1);
  expect(upload.mock.calls[0][0].file).toBe(blobs.get(url));
  expect(upload.mock.calls[0][0].recordId).toBe('one');
  expect(requests).toHaveLength(1);
  expect(legacy()).toHaveLength(0);
});

it('never substitutes a legacy render or sends an unpreviewed file on failure', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByText('one'));
  await screen.findByText('one@example.com');
  await complete(0, 503);
  expect(requests).toHaveLength(1);
  expect(legacy()).toHaveLength(0);
  expect(send()).toBeDisabled();
  expect(download()).toBeDisabled();
  expect(upload).not.toHaveBeenCalled();
  expect(sends()).toHaveLength(0);
});

it('invalidates the displayed PDF and recipients when changing row or cookie session', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<Harness />);
  await user.click(screen.getByText('one'));
  await complete(0);
  await screen.findByTestId('pdf-viewer');
  await user.click(screen.getByText('two'));
  expect(screen.queryByTestId('pdf-viewer')).toBeNull();
  expect(screen.queryByText('one@example.com')).toBeNull();
  await screen.findByText('two@example.com');
  expect(send()).toBeDisabled();
  session.authRevision += 1;
  rerender(<Harness />);
  await waitFor(() => expect(requests.map(r => r.body.recordIds)).toEqual([['one'], ['two'], ['two']]));
  await complete(1);
  expect(screen.queryByTestId('pdf-viewer')).toBeNull();
  expect(send()).toBeDisabled();
  await complete(2);
  expect(await screen.findByTestId('pdf-viewer')).toHaveAttribute('data-url', 'blob:preview1');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview0');
  expect(legacy()).toHaveLength(0);
});

it('does not submit an email when the row changes during the preview upload', async () => {
  const user = userEvent.setup();
  let finishUpload;
  upload.mockImplementationOnce(() => new Promise(resolve => { finishUpload = resolve; }));
  render(<Harness />);
  await user.click(screen.getByText('one'));
  await screen.findByText('one@example.com');
  await complete(0);
  await screen.findByTestId('pdf-viewer');
  await user.click(send());
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
  await user.click(screen.getByText('two'));
  await act(async () => finishUpload({ id: 'previous-row-attachment' }));
  expect(sends()).toHaveLength(0);
  expect(screen.getByText('two@example.com')).toBeInTheDocument();
});
