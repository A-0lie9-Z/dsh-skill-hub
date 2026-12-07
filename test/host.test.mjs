// Host-half smoke test: activation, route registration and route behaviour
// against a stub Cordis context. Read-only: the only spawned action tested is
// the rejection path of /skill-hub/open (no browser is launched).

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { apply } from '../index.js';

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-host-'));
  const dir = path.join(root, 'smoke-skill');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    '---\nname: smoke-skill\ndescription: fixture for the host smoke test\ncategory: testing\n---\n\nBody.\n',
    'utf8',
  );
  return root;
}

function makeContext(services) {
  const routes = [];
  const cleanups = [];
  const webServer = {
    register(route) {
      routes.push(route);
      return () => {
        route.disposed = true;
      };
    },
  };
  const ctx = {
    get(name) {
      if (name === 'webServer') return webServer;
      return services.has(name) ? services.get(name) : undefined;
    },
    effect(fn) {
      // Cordis runs the effect body immediately and keeps the returned disposer.
      cleanups.push(fn());
    },
  };
  return { ctx, routes, cleanups };
}

function makeRequest({ method = 'GET', url = '/skill-hub/skills', body = null, headers = {} } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = headers;
  req.destroy = () => {};
  process.nextTick(() => {
    if (body !== null) req.emit('data', Buffer.from(body, 'utf8'));
    req.emit('end');
  });
  return req;
}

function makeResponse() {
  const res = new EventEmitter();
  res.status = 0;
  res.headers = null;
  res.body = '';
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers;
  };
  res.end = (chunk) => {
    if (chunk) res.body += chunk.toString();
    res.emit('finish');
  };
  return res;
}

function call(route, options) {
  return new Promise((resolve, reject) => {
    const res = makeResponse();
    const timer = setTimeout(() => reject(new Error('route timed out')), 5000);
    res.on('finish', () => {
      clearTimeout(timer);
      resolve({ status: res.status, headers: res.headers, json: res.body ? safeParse(res.body) : null });
    });
    Promise.resolve(route.handler(makeRequest(options), res)).catch(reject);
  });
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function routeFor(routes, target) {
  const route = routes.find((item) => item.path === target);
  assert.ok(route, `route ${target} should be registered`);
  return route;
}

test('host: activation registers all routes and serves a scanned inventory', async () => {
  const customRoot = makeFixture();
  const services = new Map();
  const { ctx, routes, cleanups } = makeContext(services);

  apply(ctx, { customSkillDirs: [customRoot], home: fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-')) });
  assert.equal(routes.length, 9, 'all routes register synchronously when webServer exists');

  const result = await call(routeFor(routes, '/skill-hub/skills'));
  assert.equal(result.status, 200);
  assert.match(result.headers['Content-Type'], /application\/json/);
  assert.ok(result.json.scannedAt, 'inventory has a scan timestamp');
  assert.ok(result.json.stats.total >= 1, 'inventory includes at least the fixture skill');

  const fixture = result.json.skills.find((skill) => skill.name === 'smoke-skill');
  assert.ok(fixture, 'fixture skill is found through customSkillDirs');
  assert.equal(fixture.origin, 'custom');
  assert.equal(fixture.category, 'testing');
  assert.equal(fixture.typeKey, 'test', 'frontmatter category is classified');
  assert.equal(fixture.typeSource, 'frontmatter');
  assert.equal(fixture.levelLabel, '自定义目录');
  assert.ok(Array.isArray(result.json.taxonomy) && result.json.taxonomy.length === 11);
  assert.ok(
    result.json.taxonomy.every((entry) => typeof entry.tone === 'string' && /^#[0-9a-f]{6}$/i.test(entry.tone)),
    'every taxonomy entry carries a tone',
  );
  assert.deepEqual(result.json.customSources, []);
  assert.ok(result.json.trash && Array.isArray(result.json.trash.entries), 'inventory exposes the trash list');
  assert.ok(result.json.roots.every((root) => root.writable === true), 'all scanned roots are writable');
  // Catalog is absent in the stub: callability is inferred from the path set.
  assert.equal(fixture.callable, true);
  assert.equal(fixture.reasonKey, 'callable-inferred');
  assert.ok(result.json.callableCount >= 1);

  assert.equal(cleanups.length, 1, 'activation registers a disposer');
  cleanups[0]();
  for (const route of routes) assert.equal(route.disposed, true, 'routes are disposed');
});

test('host: source routes persist added sources and remove them again', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-'));
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-extra-'));
  fs.mkdirSync(path.join(extra, 'extra-skill'));
  fs.writeFileSync(path.join(extra, 'extra-skill', 'SKILL.md'), '---\\nname: extra-skill\\n---\\n');

  const { ctx, routes } = makeContext(new Map());
  apply(ctx, { customSkillDirs: [makeFixture()], home });

  assert.equal((await call(routeFor(routes, '/skill-hub/sources'), { method: 'GET' })).status, 405);

  const add = await call(routeFor(routes, '/skill-hub/sources'), {
    method: 'POST',
    body: JSON.stringify({ path: extra, label: '额外来源' }),
  });
  assert.equal(add.status, 200);
  assert.equal(add.json.ok, true);
  assert.deepEqual(add.json.customSources, [{ path: extra, label: '额外来源' }]);
  assert.ok(fs.existsSync(path.join(home, '.dsh', 'skill-hub.json')), 'config file is written under the home dir');

  const inventory = await call(routeFor(routes, '/skill-hub/skills'));
  assert.deepEqual(inventory.json.customSources, [{ path: extra, label: '额外来源' }]);
  assert.ok(inventory.json.skills.some((skill) => skill.name === 'extra-skill'), 'the added source is scanned');

  const invalid = await call(routeFor(routes, '/skill-hub/sources'), { method: 'POST', body: JSON.stringify({ path: '  ' }) });
  assert.equal(invalid.status, 400);

  const remove = await call(routeFor(routes, '/skill-hub/sources/remove'), {
    method: 'POST',
    body: JSON.stringify({ path: extra }),
  });
  assert.equal(remove.status, 200);
  assert.deepEqual(remove.json.customSources, []);
  const after = await call(routeFor(routes, '/skill-hub/skills'));
  assert.deepEqual(after.json.customSources, []);
});

test('host: /skill-hub/open rejects unlisted and non-https targets without spawning', async () => {
  const { ctx, routes } = makeContext(new Map());
  apply(ctx, { customSkillDirs: [makeFixture()] });

  const openRoute = routeFor(routes, '/skill-hub/open');

  const getResult = await call(openRoute, { method: 'GET' });
  assert.equal(getResult.status, 405);

  const javascriptUrl = await call(openRoute, {
    method: 'POST',
    body: JSON.stringify({ url: 'javascript:alert(1)' }),
  });
  assert.equal(javascriptUrl.status, 400);

  const foreignUrl = await call(openRoute, {
    method: 'POST',
    body: JSON.stringify({ url: 'https://example.com/' }),
  });
  assert.equal(foreignUrl.status, 400);

  const malformed = await call(openRoute, { method: 'POST', body: '{nope' });
  assert.equal(malformed.status, 400);
});

test('host: install, uninstall, restore and purge run through the mutation queue', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-'));
  const targetRoot = makeFixture();
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-src-'));
  const dir = path.join(source, 'lifecycle-skill');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: lifecycle-skill\n---\n');

  const { ctx, routes } = makeContext(new Map());
  apply(ctx, { customSkillDirs: [targetRoot], home });

  const installRoute = routeFor(routes, '/skill-hub/install');
  assert.equal((await call(installRoute, { method: 'GET' })).status, 405);

  const installed = await call(installRoute, {
    method: 'POST',
    body: JSON.stringify({ mode: 'local', source: dir, targetRoot }),
  });
  assert.equal(installed.status, 200);
  const dest = installed.json.entry.path;
  assert.ok(fs.existsSync(path.join(dest, 'SKILL.md')));

  const badTarget = await call(installRoute, {
    method: 'POST',
    body: JSON.stringify({ mode: 'local', source: dir, targetRoot: source }),
  });
  assert.equal(badTarget.status, 400);

  const removed = await call(routeFor(routes, '/skill-hub/uninstall'), {
    method: 'POST',
    body: JSON.stringify({ path: dest }),
  });
  assert.equal(removed.status, 200);
  assert.ok(!fs.existsSync(dest));
  assert.equal(removed.json.trashed.originalPath, dest);

  const inventory = await call(routeFor(routes, '/skill-hub/skills'));
  assert.equal(inventory.json.trash.entries.length, 1, 'inventory reports the trashed skill');

  const restored = await call(routeFor(routes, '/skill-hub/trash/restore'), {
    method: 'POST',
    body: JSON.stringify({ id: removed.json.trashed.id }),
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.restoredTo, dest);
  assert.ok(fs.existsSync(path.join(dest, 'SKILL.md')));

  const purge = await call(routeFor(routes, '/skill-hub/trash/empty'), {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
  });
  assert.equal(purge.status, 200);
  assert.equal(purge.json.removed, 0);
});

test('host: auth rejection and refresh flag are honoured', async () => {
  const { ctx, routes } = makeContext(
    new Map([['connection', { requestRejection: () => 'no credential' }]]),
  );
  apply(ctx, { customSkillDirs: [makeFixture()] });

  const denied = await call(routeFor(routes, '/skill-hub/skills'));
  assert.equal(denied.status, 403);

  const { ctx: openCtx, routes: openRoutes } = makeContext(new Map());
  apply(openCtx, { customSkillDirs: [makeFixture()] });
  const refreshed = await call(routeFor(openRoutes, '/skill-hub/skills'), { url: '/skill-hub/skills?refresh=1' });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.json.scannedAt);
});

test('host: session-only catalog entries appear as callable session rows', async () => {
  const customRoot = makeFixture();
  const services = new Map();
  services.set('skills', {
    async list() {
      return [
        {
          name: 'smoke-skill',
          description: 'fixture for the host smoke test',
          path: path.join(customRoot, 'smoke-skill', 'SKILL.md'),
          modelInvocable: true,
        },
        { name: 'bundled-skill', description: 'provided by the agent preset', modelInvocable: true },
      ];
    },
  });
  const { ctx, routes } = makeContext(services);

  apply(ctx, { customSkillDirs: [customRoot], home: fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-')) });
  const result = await call(routeFor(routes, '/skill-hub/skills'));
  assert.equal(result.status, 200);

  const fixture = result.json.skills.find((skill) => skill.name === 'smoke-skill');
  assert.ok(fixture, 'filesystem skill is listed');
  assert.equal(fixture.callable, true, 'catalog path match marks it callable');

  const bundled = result.json.skills.find((skill) => skill.name === 'bundled-skill');
  assert.ok(bundled, 'session-only entry is listed');
  assert.equal(bundled.origin, 'session');
  assert.equal(bundled.callable, true);
  assert.equal(result.json.stats.sessionOnly, 1);
  assert.ok(result.json.callableCount >= 2);
});

test('host: live Agent catalog reads the preset-scoped skills service', async () => {
  const calls = [];
  const agent = { id: 'session-1', session: { header: { cwd: 'C:/work' } } };
  const presetSkills = {
    async list(options) {
      calls.push(options);
      return [
        {
          name: 'brainstorming',
          description: 'preset bundled skill',
          modelInvocable: true,
          userInvocable: true,
        },
      ];
    },
  };
  const services = new Map([
    ['agents', { list: () => [agent] }],
    ['workingDirectory', { get: () => 'C:/work' }],
    [
      'agentPresets',
      {
        serviceFor(target, name) {
          return target === agent && name === 'skills' ? presetSkills : undefined;
        },
      },
    ],
    [
      'skills',
      {
        async list() {
          return [];
        },
      },
    ],
  ]);

  const { ctx, routes } = makeContext(services);
  apply(ctx, { home: fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-')) });
  const result = await call(routeFor(routes, '/skill-hub/skills'));

  assert.equal(result.status, 200);
  assert.equal(calls.length, 1, 'the preset service is read exactly once');
  assert.deepEqual(calls[0], { scope: agent, cwd: 'C:/work' });
  const brainstorming = result.json.skills.find((skill) => skill.name === 'brainstorming');
  assert.ok(brainstorming, 'preset skill is listed');
  assert.equal(brainstorming.origin, 'session');
  assert.equal(brainstorming.callable, true);
  assert.equal(result.json.catalog.mode, 'session');
  assert.equal(result.json.catalog.agents.length, 1);
  assert.equal(result.json.catalog.agents[0].id, 'session-1');
});

test('host: a failing Agent catalog does not hide other sessions', async () => {
  const bad = { id: 'session-bad', session: { header: { cwd: 'C:/bad' } } };
  const good = { id: 'session-good', session: { header: { cwd: 'C:/good' } } };
  const goodSkills = {
    async list() {
      return [{ name: 'preset-good', description: 'good', modelInvocable: true }];
    },
  };
  const services = new Map([
    ['agents', { list: () => [bad, good] }],
    ['workingDirectory', { get: (session) => (session === bad.session ? 'C:/bad' : 'C:/good') }],
    [
      'agentPresets',
      {
        serviceFor(target, name) {
          return target === good && name === 'skills' ? goodSkills : undefined;
        },
      },
    ],
    [
      'skills',
      {
        async list() {
          throw new Error('boom');
        },
      },
    ],
  ]);

  const { ctx, routes } = makeContext(services);
  apply(ctx, { home: fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-home-')) });
  const result = await call(routeFor(routes, '/skill-hub/skills'));

  const failed = result.json.catalog.agents.find((entry) => entry.id === 'session-bad');
  assert.ok(failed && failed.error, 'failure is recorded per agent');
  const recovered = result.json.skills.find((skill) => skill.name === 'preset-good');
  assert.ok(recovered, 'the healthy agent catalog is still merged');
});
