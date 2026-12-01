/**
 * @covers tools/app-shell/src/lib/supportContext.js
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ACTIONS, MAX_ERRORS, __resetSupportContext, buildSupportContext, extractErrorMessage,
  newRequestId, normalizeApiPath, recordSupportAction, recordSupportFailedCall, recordSupportJsError,
} from '../supportContext.js';

beforeEach(() => __resetSupportContext());

test('sin ventana ni historial no manda nada', () => {
  assert.equal(buildSupportContext(null), undefined);
});

test('pantalla y registro: solo tipo, identificador y estado (nunca formValues)', () => {
  const ctx = buildSupportContext({
    spec: 'goods-shipment',
    tabTitle: 'Albarán de salida',
    selectedRecords: [{ documentNo: 'ALB-000123', documentStatus: 'DR', description: 'secreto' }],
    formValues: { description: 'texto del usuario' },
    isFormEditing: true,
  });
  assert.deepEqual(ctx, {
    screen: 'Albarán de salida',
    record: { type: 'goods-shipment', identifier: 'ALB-000123', status: 'DR' },
  });
  assert.ok(!JSON.stringify(ctx).includes('secreto'));
  assert.ok(!JSON.stringify(ctx).includes('texto del usuario'));
});

test('nombre de la ventana antes que el de la pestaña; número de documento antes que _identifier', () => {
  const ctx = buildSupportContext({
    spec: 'sales-invoice', tabTitle: 'Header', windowTitle: 'Factura de Venta',
    selectedRecords: [{ documentNo: '10000087', _identifier: '10000087 - 11-11-2026 - 0', documentStatus: 'DR' }],
  });
  assert.equal(ctx.screen, 'Factura de Venta');
  assert.equal(ctx.record.identifier, '10000087');
});

test('con varias filas seleccionadas no inventa un registro', () => {
  const ctx = buildSupportContext({ spec: 'sales-order', tabTitle: 'Pedidos', selectedRecords: [{}, {}] });
  assert.deepEqual(ctx, { screen: 'Pedidos' });
});

test('las rutas no llevan ids ni query string', () => {
  assert.equal(
    normalizeApiPath('/sws/neo/sales-invoice/0A1B2C3D4E5F60718293A4B5C6D7E8F9/lines?q=x'),
    '/sws/neo/sales-invoice/:id/lines',
  );
  assert.equal(normalizeApiPath('https://app.etendo.ai/sws/neo/order/42'), '/sws/neo/order/:id');
});

test('mensaje de error de las formas habituales del servidor', () => {
  assert.equal(extractErrorMessage({ response: { error: { message: 'A' } } }), 'A');
  assert.equal(extractErrorMessage({ error: { message: 'B' } }), 'B');
  assert.equal(extractErrorMessage({ error: 'C' }), 'C');
  assert.equal(extractErrorMessage({ message: 'D' }), 'D');
  assert.equal(extractErrorMessage(null), '');
});

test('llamada fallida: método, ruta normalizada, código y mensaje', () => {
  recordSupportFailedCall({
    method: 'post', path: '/sws/neo/goods-shipment/0A1B2C3D4E5F60718293A4B5C6D7E8F9/complete',
    status: 500, message: '@NoStandardCostDefined@ Queso Sardo',
  });
  const [e] = buildSupportContext(null).errors;
  assert.equal(e.method, 'POST');
  assert.equal(e.path, '/sws/neo/goods-shipment/:id/complete');
  assert.equal(e.http_status, 500);
  assert.equal(e.message, '@NoStandardCostDefined@ Queso Sardo');
  assert.ok(e.at);
});

test('las llamadas del propio chat de soporte no cuentan como error', () => {
  recordSupportFailedCall({ method: 'POST', path: '/sws/support/conversations', status: 500 });
  assert.equal(buildSupportContext(null), undefined);
});

test('buffers acotados y sin repeticiones seguidas', () => {
  for (let i = 0; i < MAX_ACTIONS + 5; i++) recordSupportAction(`Botón: ${i}`);
  recordSupportAction(`Botón: ${MAX_ACTIONS + 4}`);
  for (let i = 0; i < MAX_ERRORS + 3; i++) recordSupportJsError(`error ${i}`);
  const ctx = buildSupportContext(null);
  assert.equal(ctx.actions.length, MAX_ACTIONS);
  assert.equal(ctx.actions.at(-1), `Botón: ${MAX_ACTIONS + 4}`);
  assert.equal(ctx.errors.length, MAX_ERRORS);
  assert.equal(ctx.errors.at(-1).message, `error ${MAX_ERRORS + 2}`);
});

test('textos largos se recortan', () => {
  recordSupportFailedCall({ path: '/x', status: 400, message: 'a'.repeat(2000) });
  assert.ok(buildSupportContext(null).errors[0].message.length <= 500);
});

test('id de petición: se guarda con el error si tiene buena forma', () => {
  recordSupportFailedCall({ path: '/x', status: 500, requestId: '3f2a9c1e-7b4d-4e8a-9f10-1234567890ab' });
  recordSupportFailedCall({ path: '/y', status: 500, requestId: 'mal id\ncon salto' });
  const [a, b] = buildSupportContext(null).errors;
  assert.equal(a.request_id, '3f2a9c1e-7b4d-4e8a-9f10-1234567890ab');
  assert.equal(b.request_id, undefined);
});

test('newRequestId da un UUID distinto cada vez', () => {
  const a = newRequestId();
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.notEqual(a, newRequestId());
});

test('registro nuevo sin guardar: marca unsaved, no manda el número provisional y lista los obligatorios vacíos (solo nombres)', () => {
  const ctx = buildSupportContext({
    spec: 'sales-order', tabTitle: 'Header', windowTitle: 'Pedido de Venta',
    selectedRecords: [{ documentNo: '<1000044>', documentStatus: 'DR' }],
    isFormEditing: true, isNew: true,
    missingRequired: ['Contacto', 'Dirección', 'Almacén'], lineCount: 0,
  });
  assert.deepEqual(ctx, {
    screen: 'Pedido de Venta',
    record: { type: 'sales-order', status: 'DR', unsaved: true, missing_required: 'Contacto, Dirección, Almacén', lines: 0 },
  });
  assert.ok(!JSON.stringify(ctx).includes('1000044'));
});

test('registro guardado: sin unsaved y con el número; obligatorios vacíos solo si los hay', () => {
  const ctx = buildSupportContext({
    spec: 'sales-order', tabTitle: 'Header', selectedRecords: [{ documentNo: '1000044' }],
    isNew: false, missingRequired: [], lineCount: 2,
  });
  assert.deepEqual(ctx.record, { type: 'sales-order', identifier: '1000044', lines: 2 });
});

test('el mensaje de error del servidor se enmascara: emails, tokens, JWT y valores de Key (...)=(...)', () => {
  recordSupportFailedCall({
    method: 'POST', path: '/sws/neo/x', status: 409,
    message: 'duplicate key: Key (email)=(ana@example.com) already exists; user bob@corp.io token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123 id ' + 'sk_' + 'live_' + '4eC39HqLyjWDarjtT1zdp7dc' + ' Bearer abc123',
  });
  const msg = buildSupportContext(null)?.errors?.[0]?.message ?? buildSupportContext({ spec: 'x' }).errors[0].message;
  assert.ok(msg.includes('Key (email)=(***)'));
  for (const leak of ['ana@example.com', 'bob@corp.io', 'eyJhbGci', 'sk_live_4eC39', 'abc123']) {
    assert.ok(!msg.includes(leak), leak);
  }
});
