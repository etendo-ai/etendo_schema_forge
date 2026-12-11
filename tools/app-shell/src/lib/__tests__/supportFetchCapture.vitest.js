// @covers tools/app-shell/src/lib/supportContext.js
import {
  __resetSupportContext, buildSupportContext, installSupportFetchCapture,
} from '../supportContext.js';

const ORIGIN = 'http://app.test';

function fakeWindow(respond) {
  const calls = [];
  const win = {
    location: { origin: ORIGIN, href: `${ORIGIN}/web/sales-invoice` },
    fetch: vi.fn(async (input, init) => {
      calls.push({ input, init });
      return respond(input, init);
    }),
  };
  return { win, calls };
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers });

beforeEach(() => __resetSupportContext());

it('apunta el fallo de una llamada que no pasa por useApiFetch (PDF por jsreport, 11-19)', async () => {
  const { win, calls } = fakeWindow(() => new Response('Error rendering report', { status: 500 }));
  const uninstall = installSupportFetchCapture(win);
  const res = await win.fetch('/jsreport/api/report', { method: 'POST', body: '{}' });
  expect(res.status).toBe(500);
  expect(await res.text()).toBe('Error rendering report'); // respuesta intacta para la pantalla
  await vi.waitFor(() => expect(buildSupportContext(null)?.errors).toHaveLength(1));
  const [err] = buildSupportContext(null).errors;
  expect(err).toMatchObject({
    method: 'POST', path: '/jsreport/api/report', http_status: 500, message: 'Error rendering report',
  });
  const sentId = new Headers(calls[0].init.headers).get('X-Request-Id');
  expect(sentId).toMatch(/^[0-9a-f-]{36}$/);
  expect(err.request_id).toBe(sentId);
  uninstall();
});

it('mensaje del servidor, ruta sin ids, y el id que devolvió el servidor', async () => {
  const { win } = fakeWindow(() => json(422, { error: { message: 'Falta el tercero' } },
    { 'X-Request-Id': 'srv-logged-id-123' }));
  installSupportFetchCapture(win);
  await win.fetch(`${ORIGIN}/etendo/sws/neo/sales-invoice/0123456789abcdef0123456789abcdef/complete`, { method: 'POST' });
  await vi.waitFor(() => expect(buildSupportContext(null)?.errors).toHaveLength(1));
  expect(buildSupportContext(null).errors[0]).toMatchObject({
    path: '/etendo/sws/neo/sales-invoice/:id/complete', message: 'Falta el tercero', request_id: 'srv-logged-id-123',
  });
});

it('no apunta 401, respuestas correctas, ni el propio chat de soporte', async () => {
  const { win } = fakeWindow((input) => {
    if (input.includes('401')) return json(401, {});
    if (input.includes('support')) return json(500, {});
    return json(200, {});
  });
  installSupportFetchCapture(win);
  await win.fetch('/sws/neo/401');
  await win.fetch('/sws/neo/ok');
  await win.fetch('/sws/support/conversations', { method: 'POST' });
  await new Promise((r) => setTimeout(r, 10));
  expect(buildSupportContext(null)).toBeUndefined();
});

it('no toca terceros ni archivos estáticos: sin cabecera y sin apuntar', async () => {
  const { win, calls } = fakeWindow(() => json(500, {}));
  installSupportFetchCapture(win);
  await win.fetch('https://api-eu.mixpanel.com/track', { method: 'POST', headers: { a: '1' } });
  await win.fetch('/assets/logo.png');
  await new Promise((r) => setTimeout(r, 10));
  expect(calls[0].init).toEqual({ method: 'POST', headers: { a: '1' } });
  expect(calls[1].init).toBeUndefined();
  expect(buildSupportContext(null)).toBeUndefined();
});

it('respeta las cabeceras y el id del llamador', async () => {
  const { win, calls } = fakeWindow(() => json(200, {}));
  installSupportFetchCapture(win);
  await win.fetch('/sws/neo/x', { headers: { Authorization: 'Bearer t', 'X-Request-Id': 'mine-12345678' } });
  const sent = new Headers(calls[0].init.headers);
  expect(sent.get('Authorization')).toBe('Bearer t');
  expect(sent.get('X-Request-Id')).toBe('mine-12345678');
});

it('se instala una sola vez y al desinstalar deja el fetch original', async () => {
  const { win } = fakeWindow(() => json(200, {}));
  const original = win.fetch;
  const uninstall = installSupportFetchCapture(win);
  const wrapped = win.fetch;
  expect(wrapped).not.toBe(original);
  installSupportFetchCapture(win)();
  expect(win.fetch).toBe(wrapped);
  uninstall();
  expect(win.fetch).toBe(original);
});

it('si fetch falla por red, el error llega al llamador igual que antes', async () => {
  const { win } = fakeWindow(() => { throw new TypeError('Failed to fetch'); });
  installSupportFetchCapture(win);
  await expect(win.fetch('/sws/neo/x')).rejects.toThrow('Failed to fetch');
});

it('no apunta los chequeos de salud que hace la app sola (jsreport ping, 11-27)', async () => {
  const { win } = fakeWindow(() => new Response('down', { status: 500 }));
  const uninstall = installSupportFetchCapture(win);
  await win.fetch('/jsreport/api/ping');
  await win.fetch('/sws/health');
  await new Promise((r) => setTimeout(r, 20));
  expect(buildSupportContext(null)).toBeUndefined();
  uninstall();
});
