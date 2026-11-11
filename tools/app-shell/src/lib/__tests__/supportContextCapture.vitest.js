// @covers tools/app-shell/src/lib/supportContext.js
import {
  __resetSupportContext, buildSupportContext, installSupportActionCapture,
} from '../supportContext.js';

let uninstall;
beforeEach(() => {
  __resetSupportContext();
  document.body.innerHTML = `
    <button id="b1">Completar</button>
    <button id="b2" aria-label="Eliminar registro"><svg></svg></button>
    <div role="listbox"><button id="opt" role="option">Renz SLA</button></div>
    <button id="combo" role="combobox">Lucas Martín Palacios</button>
    <table><tr><td><button id="cell">FC-2026-0042</button></td></tr></table>
    <div class="sc-overlay"><button id="chat">Enviar</button></div>
    <label for="f1">Fecha contable</label><input id="f1" value="03/11/2026" />
    <input id="pw" type="password" name="clave" />`;
  uninstall = installSupportActionCapture(document);
});
afterEach(() => uninstall());

const click = (id) => document.getElementById(id).dispatchEvent(new MouseEvent('click', { bubbles: true }));
const change = (id) => document.getElementById(id).dispatchEvent(new Event('change', { bubbles: true }));

it('apunta nombres de botones y etiquetas de campos, nunca valores', () => {
  click('b1'); click('b2'); change('f1');
  expect(buildSupportContext(null).actions).toEqual([
    'Botón: Completar', 'Botón: Eliminar registro', 'Campo: Fecha contable',
  ]);
  expect(JSON.stringify(buildSupportContext(null))).not.toContain('03/11/2026');
});

it('ignora opciones de desplegables, el propio desplegable, celdas, el chat y contraseñas', () => {
  click('opt'); click('combo'); click('cell'); click('chat'); change('pw');
  expect(buildSupportContext(null)).toBeUndefined();
});

it('quita el contador de las pestañas', () => {
  document.body.innerHTML = '<button id="t" role="tab">Adjuntos<span>0</span></button>';
  click('t');
  expect(buildSupportContext(null).actions).toEqual(['Botón: Adjuntos']);
});
