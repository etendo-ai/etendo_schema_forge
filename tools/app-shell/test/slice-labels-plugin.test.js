// @covers tools/app-shell/vite-plugins/slice-labels.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sliceLabelsPlugin, { invalidateSlicedModules, sliceAllLabels } from '../vite-plugins/slice-labels.js';

// ETP-4300: the plugin is a thin adapter — it wires the pure `sliceAll()` slicer
// into Vite's `buildStart`. These smoke tests assert the plugin contract without
// invoking `buildStart` (which performs real IO over the committed dictionaries).
describe('sliceLabelsPlugin', () => {
  it('returns a Vite plugin object with the expected name', () => {
    const plugin = sliceLabelsPlugin();
    assert.equal(plugin.name, 'etp-4300-slice-labels');
  });

  it('exposes an async buildStart hook', () => {
    const plugin = sliceLabelsPlugin();
    assert.equal(typeof plugin.buildStart, 'function');
    assert.equal(plugin.buildStart.constructor.name, 'AsyncFunction');
  });

  // ETP-5695 — vitest imports the slices too, so its global setup runs the same slicer
  // instead of depending on an earlier `vite build` (pwa.test.js used to provide one in CI).
  it('exports the slicer that vitest\'s global setup runs before any test file', async () => {
    assert.equal(typeof sliceAllLabels, 'function');
    assert.equal(sliceAllLabels.constructor.name, 'AsyncFunction');
    const setup = await readFile(new URL('../src/test/global-setup.js', import.meta.url), 'utf8');
    assert.match(setup, /import \{ sliceAllLabels \} from '\.\.\/\.\.\/vite-plugins\/slice-labels\.js'/);
    const config = await readFile(new URL('../vitest.config.js', import.meta.url), 'utf8');
    assert.match(config, /globalSetup: \['\.\/src\/test\/global-setup\.js'\]/);
  });

  // ETP-4830 — buildStart alone only re-slices once, at dev-server boot. Editing a
  // top-level locale file (e.g. adding a new genericLabels key) while `make dev` is
  // already running never re-triggers it, so the derived core.<locale>.json stays
  // silently stale for the rest of that session. configureServer watches the locale
  // source files directly and re-slices on change instead.
  it('exposes a configureServer hook that watches the locale source files', () => {
    const plugin = sliceLabelsPlugin();
    assert.equal(typeof plugin.configureServer, 'function');

    const watched = [];
    const listeners = {};
    const fakeServer = {
      watcher: {
        add: (pattern) => watched.push(pattern),
        on: (event, cb) => { listeners[event] = cb; },
      },
      ws: { send: () => {} },
    };
    plugin.configureServer(fakeServer);

    // ETP-6247: Vite's watcher runs with `disableGlobbing: true`, so a `*.json` glob is watched as a
    // literal file and never fires; the plugin must watch the locales DIRECTORY itself.
    assert.ok(watched.length > 0, 'should watch something');
    assert.ok(watched.every((p) => !/[*?[\]{}]/.test(p)), `no glob patterns (Vite disables globbing): ${watched}`);
    assert.ok(watched.some((p) => /[\\/]src[\\/]locales$/.test(p)), 'should watch the locales directory');
    assert.equal(typeof listeners.change, 'function');
  });

  it('invalidates the cached transforms of the sliced dictionaries and only those', () => {
    const invalidated = [];
    const mods = [
      { file: '/app/src/locales/generated/core.es_ES.json' },
      { file: '/repo/artifacts/remittance/generated/web/remittance/labels.js' },
      { file: '/app/src/locales/es_ES.json' },
      { file: '/app/src/locales/generated-old/core.es_ES.json' },
      { file: '/repo/artifacts/remittance/custom/RemittanceSepaFileData.jsx' },
      { file: null },
    ];
    const server = { moduleGraph: { idToModuleMap: new Map(mods.map((m, i) => [String(i), m])), invalidateModule: (m) => invalidated.push(m.file) } };
    assert.equal(invalidateSlicedModules(server, '/app/src/locales/generated'), 2);
    assert.deepEqual(invalidated, ['/app/src/locales/generated/core.es_ES.json', '/repo/artifacts/remittance/generated/web/remittance/labels.js']);
    assert.equal(invalidateSlicedModules({}), 0);
  });

  it('is a fresh object per invocation (no shared mutable state)', () => {
    assert.notEqual(sliceLabelsPlugin(), sliceLabelsPlugin());
  });

  it('uses the configured local core checkout in LOCAL_CORE mode', async () => {
    const source = await readFile(new URL('../vite-plugins/slice-labels.js', import.meta.url), 'utf8');
    assert.match(source, /process\.env\.SCHEMA_FORGE_CORE/);
  });
});
