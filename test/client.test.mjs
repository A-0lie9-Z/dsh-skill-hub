// Client-half contract test: evaluates the prebuilt browser module with a fake
// __ModuleLoader__, then checks that apply() registers the sidebar entry and the
// main panel with the ids the host routes expect.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function createReactStub() {
  return {
    Fragment: Symbol('fragment'),
    createElement: (type, props) => ({ type, props }),
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
  };
}

function loadClientModule() {
  let captured = null;
  const documentStub = {
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', setAttribute() {} }),
    head: { appendChild() {} },
  };
  const sandbox = {
    console,
    document: documentStub,
    window: { __ModuleLoader__: { load: (definition) => (captured = definition) } },
  };
  vm.runInNewContext(source, sandbox, { filename: 'client.js' });
  assert.ok(captured, 'client module registers itself with __ModuleLoader__');
  assert.equal(captured.id, 'dsh-skill-hub');
  const loaded = captured.factory((name) => {
    if (name === 'react') return createReactStub();
    throw new Error('unexpected module request: ' + name);
  });
  return loaded;
}

test('client: exports inject=[slots] and registers panellist + main', () => {
  const loaded = loadClientModule();
  assert.deepEqual([...loaded.inject], ['slots']);

  const registrations = [];
  const slots = {
    inject(name, factory) {
      assert.ok(SLOT_NAMES.has(name), 'injects only known slots: ' + name);
      return factory();
    },
    register(description, component) {
      registrations.push({ description, component });
      return () => {};
    },
  };
  loaded.apply({ get: (name) => (name === 'slots' ? slots : undefined) });

  assert.equal(registrations.length, 2);

  const panel = registrations.find((item) => item.description.name === 'sidebar.panellist');
  assert.ok(panel, 'sidebar.panellist is registered');
  assert.equal(panel.description.id, 'skill-hub');
  assert.equal(panel.description.order, 15);
  assert.equal(panel.description.label(), 'Skill Hub');
  assert.equal(typeof panel.component, 'function');
  const icon = panel.component({ size: 20, active: true });
  assert.equal(icon.type, 'svg');

  const main = registrations.find((item) => item.description.name === 'main');
  assert.ok(main, 'main is registered');
  assert.equal(main.description.key, 'skill-hub', 'main key equals the panellist id');
  assert.equal(typeof main.component, 'function');
});

test('client: apply is a no-op without a slot service', () => {
  const loaded = loadClientModule();
  assert.doesNotThrow(() => loaded.apply({ get: () => undefined }));
  assert.doesNotThrow(() => loaded.apply(undefined));
});

const SLOT_NAMES = new Set(['sidebar.panellist', 'main']);
