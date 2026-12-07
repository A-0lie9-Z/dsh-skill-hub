/**
 * dsh-skill-hub — host half.
 *
 * Scans the local Agent Skill directories once at activation, then only on an
 * explicit refresh, and exposes the inventory to the browser half over these
 * same-origin routes:
 *
 *   GET  /skill-hub/skills[?refresh=1]       -> inventory JSON
 *   POST /skill-hub/open                     -> open an allow-listed site externally
 *   POST /skill-hub/sources[/remove]         -> custom source list (config file only)
 *   POST /skill-hub/install                  -> install from a folder or Git repo
 *   POST /skill-hub/transfer                 -> copy/move a skill between roots
 *   POST /skill-hub/uninstall                -> move a skill into the trash
 *   POST /skill-hub/trash/restore|empty      -> recover or purge trashed skills
 *
 * All mutations are explicit, authenticated POSTs; uninstalls are recoverable
 * through ~/.dsh/skill-hub-trash. See lib/manage.js for the write-side rules.
 *
 * @module dsh-skill-hub
 */

import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { scanSkills, summarize, findProjectRoot, ORIGIN_LABEL, LEVEL_LABEL, normalizeKey, expandHome } from './lib/scan.js';
import { catalogEntryKey, collectCatalog, verdictFor } from './lib/catalog.js';
import { classifySkill, TAXONOMY } from './lib/classify.js';
import { addCustomSource, configPath, readConfig, removeCustomSource, writeConfig } from './lib/config.js';
import {
  ManageError,
  emptyTrash,
  installGit,
  installLocal,
  listTrash,
  restoreTrash,
  transferSkill,
  uninstallSkill,
} from './lib/manage.js';

export const name = 'skill-hub';

const ROUTE_SKILLS = '/skill-hub/skills';
const ROUTE_OPEN = '/skill-hub/open';
const ROUTE_SOURCES = '/skill-hub/sources';
const ROUTE_SOURCES_REMOVE = '/skill-hub/sources/remove';
const ROUTE_INSTALL = '/skill-hub/install';
const ROUTE_TRANSFER = '/skill-hub/transfer';
const ROUTE_UNINSTALL = '/skill-hub/uninstall';
const ROUTE_TRASH_RESTORE = '/skill-hub/trash/restore';
const ROUTE_TRASH_EMPTY = '/skill-hub/trash/empty';
const BODY_LIMIT = 4096;
const MAX_PROJECT_DIRS = 8;
const MAX_WARNINGS = 20;

const OPEN_ALLOWLIST = [
  'https://www.skills.sh/',
  'https://skills.sh/',
  'https://www.dshplugin.store/',
  'https://dshplugin.store/',
];

function log(message, error) {
  if (error) console.error('[skill-hub] ' + message, error);
  else console.log('[skill-hub] ' + message);
}

function timeout(ms, work) {
  const timer = setTimeout(work, ms);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function uniqueDirs(dirs) {
  const out = [];
  const seen = new Set();
  for (const dir of dirs) {
    if (!dir || typeof dir !== 'string') continue;
    const absolute = path.resolve(expandHome(dir));
    const key = normalizeKey(absolute);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(absolute);
  }
  return out;
}

/** Project directories of the sessions this DSH process currently knows. */
function collectProjectDirs(ctx) {
  const dirs = [];
  try {
    const workingDirectory = ctx.get('workingDirectory');
    if (workingDirectory && typeof workingDirectory.defaultDirectory === 'string') {
      dirs.push(workingDirectory.defaultDirectory);
    }
  } catch {
    /* service absent */
  }
  try {
    const sessions = ctx.get('sessions');
    if (sessions && typeof sessions.list === 'function') {
      for (const session of sessions.list()) {
        const cwd = session && session.header && session.header.cwd;
        if (typeof cwd === 'string' && cwd) dirs.push(cwd);
      }
    }
  } catch {
    /* service absent */
  }
  if (dirs.length === 0) dirs.push(process.cwd());
  // DSH resolves project-level skill roots from the nearest `.git` ancestor.
  return uniqueDirs(dirs.map((dir) => findProjectRoot(dir))).slice(0, MAX_PROJECT_DIRS);
}

function customDirsFromConfig(config) {
  const raw = config && config.customSkillDirs;
  if (!Array.isArray(raw)) return [];
  return raw.filter((value) => typeof value === 'string' && value.trim() !== '').map((value) => expandHome(value));
}

function resolveHome(config) {
  return config && typeof config.home === 'string' && config.home ? config.home : os.homedir();
}

function buildInventory(ctx, config) {
  const startedAt = Date.now();
  const projectDirs = collectProjectDirs(ctx);
  const home = resolveHome(config);
  const stored = readConfig(home);

  return Promise.resolve()
    .then(() => collectCatalog(ctx, projectDirs))
    .then(async (catalog) => {
      const customDirs = uniqueDirs([...customDirsFromConfig(config), ...catalog.customDirs]);
      const customSources = stored.config.customSources;
      const scan = scanSkills({ projectDirs, home, customDirs, customSources });
      const skills = scan.skills.map((record) => {
        const verdict = verdictFor(record, catalog);
        const classification = classifySkill(record);
        return {
          ...record,
          originLabel: ORIGIN_LABEL[record.origin] || record.origin,
          levelLabel: LEVEL_LABEL[record.level] || record.level,
          paths: record.paths.map((entry) => ({
            ...entry,
            originLabel: ORIGIN_LABEL[entry.origin] || entry.origin,
            levelLabel: LEVEL_LABEL[entry.level] || entry.level,
          })),
          ...classification,
          ...verdict,
        };
      });
      // Catalog entries without a filesystem twin (preset/bundled skills) are
      // still invocable in this session; show them so the panel matches `/`.
      const catalogKeys = new Set();
      for (const skill of skills) if (skill.catalogKey) catalogKeys.add(skill.catalogKey);
      let sessionOnly = 0;
      if (catalog.available) {
        for (const entry of catalog.entries) {
          const entryKey = catalogEntryKey(entry);
          if (!entryKey || catalogKeys.has(entryKey)) continue;
          catalogKeys.add(entryKey);
          const dir = entry.dir || '';
          const classification = classifySkill({
            name: entry.name,
            description: entry.description,
            category: '',
            type: '',
            tags: [],
          });
          skills.push({
            id: 'live-' + crypto.createHash('sha1').update(entryKey).digest('hex').slice(0, 12),
            key: 'live:' + entryKey,
            name: entry.name,
            description: entry.description,
            category: '',
            type: '',
            tags: [],
            realPath: dir,
            skillFile: entry.path || '',
            modelInvocable: entry.modelInvocable,
            userInvocable: entry.userInvocable,
            hasFrontmatter: true,
            origin: 'session',
            level: 'session',
            viaLink: false,
            linkTarget: '',
            readError: '',
            paths: [],
            originLabel: ORIGIN_LABEL.session,
            levelLabel: LEVEL_LABEL.session,
            ...classification,
            callable: true,
            reasonKey: entry.modelInvocable ? 'callable' : 'user-only',
            inCatalog: true,
            catalogKey: entryKey,
          });
          sessionOnly += 1;
        }
      }
      return {
        scannedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        projectDirs,
        customDirs,
        customSources,
        configFile: configPath(home),
        taxonomy: TAXONOMY.map((entry) => ({ key: entry.key, label: entry.label, tone: entry.tone })),
        trash: await listTrash(home),
        roots: scan.roots.map((root) => ({
          ...root,
          originLabel: ORIGIN_LABEL[root.origin] || root.origin,
          levelLabel: LEVEL_LABEL[root.level] || root.level,
        })),
        stats: { ...summarize(skills), sessionOnly },
        callableCount: skills.filter((skill) => skill.callable).length,
        catalog: {
          available: catalog.available,
          mode: catalog.mode,
          scope: catalog.scope || '',
          complete: catalog.complete,
          snapshots: catalog.snapshots,
          skillCount: catalog.entries.length,
          samples: catalog.samples || [],
          agents: catalog.agents || [],
          errors: catalog.errors.slice(0, 5),
        },
        warnings: (stored.warning ? [stored.warning] : []).concat(scan.warnings).slice(0, MAX_WARNINGS),
        skills,
      };
    });
}

function authorize(ctx, req) {
  try {
    const connection = ctx.get('connection');
    if (!connection || typeof connection.requestRejection !== 'function') return undefined;
    return connection.requestRejection({ headers: req.headers });
  } catch {
    return undefined;
  }
}

function openExternal(url) {
  const allowed = OPEN_ALLOWLIST.some((prefix) => url === prefix.slice(0, -1) || url.startsWith(prefix));
  if (!allowed) throw new Error('url is not allow-listed: ' + url);

  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'rundll32.exe';
    args = ['url.dll,FileProtocolHandler', url];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', (error) => log('failed to open ' + url, error));
  if (typeof child.unref === 'function') child.unref();
}

export function apply(ctx, config = {}) {
  let cache = null;
  let inflight = null;
  const disposers = [];
  let registered = false;

  const refresh = () => {
    if (inflight) return inflight;
    inflight = buildInventory(ctx, config)
      .then((inventory) => {
        cache = inventory;
        log(
          'scanned ' +
            inventory.stats.total +
            ' skills (' +
            inventory.callableCount +
            ' callable, ' +
            inventory.roots.length +
            ' roots, ' +
            inventory.durationMs +
            'ms)',
        );
        return inventory;
      })
      .catch((error) => {
        log('scan failed', error);
        throw error;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  const getInventory = async (force) => {
    if (!force && cache) return cache;
    return refresh();
  };

  const handleSkills = async (req, res) => {
    const rejection = await authorize(ctx, req);
    if (rejection) {
      sendJson(res, 403, { error: 'unauthorized' });
      return;
    }
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const force = url.searchParams.get('refresh') === '1';
      const inventory = await getInventory(force);
      sendJson(res, 200, inventory);
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleOpen = async (req, res) => {
    const rejection = await authorize(ctx, req);
    if (rejection) {
      sendJson(res, 403, { error: 'unauthorized' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const url = payload && typeof payload.url === 'string' ? payload.url.trim() : '';
      if (!/^https:\/\//i.test(url)) {
        sendJson(res, 400, { error: 'only https urls are accepted' });
        return;
      }
      openExternal(url);
      sendJson(res, 200, { ok: true, url });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  };

  const mutateSources = async (req, res, mutate) => {
    const rejection = await authorize(ctx, req);
    if (rejection) {
      sendJson(res, 403, { error: 'unauthorized' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const home = resolveHome(config);
      const current = readConfig(home);
      const result = mutate(home, current.config, payload);
      if (!result.ok) {
        sendJson(res, 400, { error: result.error || 'bad request' });
        return;
      }
      writeConfig(home, result.config);
      cache = null; // next read re-scans with the new source list
      sendJson(res, 200, {
        ok: true,
        customSources: result.config.customSources,
        configFile: configPath(home),
        entry: result.entry,
      });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleAddSource = (req, res) => mutateSources(req, res, (home, cfg, payload) => addCustomSource(home, cfg, payload));
  const handleRemoveSource = (req, res) =>
    mutateSources(req, res, (home, cfg, payload) =>
      removeCustomSource(home, cfg, typeof payload.path === 'string' ? payload.path.trim() : ''),
    );

  let mutationQueue = Promise.resolve();
  const runSerial = (work) => {
    const run = mutationQueue.then(work, work);
    mutationQueue = run.then(
      () => {},
      () => {},
    );
    return run;
  };

  const handleMutation = async (req, res, mutate) => {
    const rejection = await authorize(ctx, req);
    if (rejection) {
      sendJson(res, 403, { error: 'unauthorized' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const home = resolveHome(config);
      const result = await runSerial(async () => {
        const inventory = await getInventory(true);
        const roots = inventory.roots.map((root) => ({
          root: root.root,
          origin: root.origin,
          level: root.level,
        }));
        const output = await mutate(payload, roots, home);
        cache = null; // the next read reflects the mutation
        return output;
      });
      sendJson(res, 200, { ok: true, ...result, trash: await listTrash(home) });
    } catch (error) {
      const status = error instanceof ManageError ? error.status : 400;
      const body = { error: error instanceof Error ? error.message : String(error) };
      if (error && Array.isArray(error.candidates)) body.candidates = error.candidates;
      sendJson(res, status, body);
    }
  };

  const handleInstall = (req, res) =>
    handleMutation(req, res, (payload, roots, home) =>
      payload && payload.mode === 'git' ? installGit(payload, roots, home) : installLocal(payload, roots, home),
    );
  const handleTransfer = (req, res) => handleMutation(req, res, (payload, roots, home) => transferSkill(payload, roots, home));
  const handleUninstall = (req, res) =>
    handleMutation(req, res, (payload, roots, home) => uninstallSkill(payload, roots, home));
  const handleTrashRestore = (req, res) =>
    handleMutation(req, res, (payload, roots, home) => restoreTrash(home, payload && payload.id));
  const handleTrashEmpty = (req, res) =>
    handleMutation(req, res, (payload, roots, home) => emptyTrash(home, payload && payload.confirm));

  const tryRegister = () => {
    if (registered) return;
    let webServer;
    try {
      webServer = ctx.get('webServer');
    } catch {
      return;
    }
    if (!webServer || typeof webServer.register !== 'function') return;
    registered = true;
    try {
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_SKILLS, handler: (req, res) => void handleSkills(req, res) }),
      );
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_OPEN, handler: (req, res) => void handleOpen(req, res) }),
      );
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_SOURCES, handler: (req, res) => void handleAddSource(req, res) }),
      );
      disposers.push(
        webServer.register({
          kind: 'exact',
          path: ROUTE_SOURCES_REMOVE,
          handler: (req, res) => void handleRemoveSource(req, res),
        }),
      );
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_INSTALL, handler: (req, res) => void handleInstall(req, res) }),
      );
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_TRANSFER, handler: (req, res) => void handleTransfer(req, res) }),
      );
      disposers.push(
        webServer.register({ kind: 'exact', path: ROUTE_UNINSTALL, handler: (req, res) => void handleUninstall(req, res) }),
      );
      disposers.push(
        webServer.register({
          kind: 'exact',
          path: ROUTE_TRASH_RESTORE,
          handler: (req, res) => void handleTrashRestore(req, res),
        }),
      );
      disposers.push(
        webServer.register({
          kind: 'exact',
          path: ROUTE_TRASH_EMPTY,
          handler: (req, res) => void handleTrashEmpty(req, res),
        }),
      );
      log('routes registered');
    } catch (error) {
      registered = false;
      log('route registration failed', error);
    }
    if (registered) clearInterval(registrationTimer);
  };

  const registrationTimer = setInterval(tryRegister, 1000);
  if (typeof registrationTimer.unref === 'function') registrationTimer.unref();
  tryRegister();

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      clearInterval(registrationTimer);
      for (const dispose of disposers) {
        try {
          dispose();
        } catch {
          /* already gone */
        }
      }
    });
  }

  // First scan at activation; afterwards only an explicit refresh re-scans.
  timeout(0, () => {
    refresh().catch(() => {
      /* logged above */
    });
  });
}

export { scanSkills, summarize, collectCatalog, verdictFor };
