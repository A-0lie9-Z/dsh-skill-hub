/**
 * Bridge between the filesystem inventory and DSH's live skill catalog.
 *
 * The live catalog is the ground truth for "this DSH session can actually load
 * and invoke this skill": it already applies the configured skill directories,
 * enable/disable overrides and the invocation policy. DSH's own `/` menu is
 * built from the same registry, so the panel must agree with it.
 *
 * Two provider shapes are supported:
 *   - `list({ cwd, scope })`  -> SkillSummary[] with a flat `modelInvocable`
 *   - `snapshot(options)`     -> { skills, complete } with nested `invocation`
 */

import fs from 'node:fs';
import path from 'node:path';

const SNAPSHOT_TIMEOUT_MS = 8000;

/** Origins that DSH itself scans; only these may fall back to name-only matches. */
const DSH_SCANNED_ORIGINS = new Set(['dsh-native', 'agents', 'custom']);

/** Third-party install roots that DSH does not read directly. */
const FOREIGN_ROOT_RE = /(^|[\\/])\.(trae|workbuddy|openclaw|cursor)[\\/]skills([\\/]|$)/i;

/** Bound provider discovery so one slow provider cannot hang the panel forever. */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + ' timed out after ' + ms + 'ms')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function normalizePath(target) {
  const absolute = path.resolve(target);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

/** Resolve a catalog entry path to a normalized skill directory. */
function entryDirectory(entryPath) {
  if (!entryPath || typeof entryPath !== 'string') return '';
  let absolute;
  try {
    absolute = path.resolve(entryPath);
  } catch {
    return '';
  }
  let dir = absolute;
  if (path.basename(dir).toLowerCase() === 'skill.md') dir = path.dirname(dir);
  try {
    dir = fs.realpathSync.native(dir);
  } catch {
    /* keep the unresolved path */
  }
  return normalizePath(dir);
}

/** Paths that may identify a catalog entry: real dir, raw dir, raw file. */
function candidatePaths(entryPath) {
  const out = new Set();
  if (!entryPath || typeof entryPath !== 'string') return out;
  const dir = entryDirectory(entryPath);
  if (dir) out.add(dir);
  try {
    const absolute = path.resolve(entryPath);
    out.add(normalizePath(absolute));
    if (path.basename(absolute).toLowerCase() === 'skill.md') out.add(normalizePath(path.dirname(absolute)));
  } catch {
    /* ignore */
  }
  return out;
}

function asBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

/** Accept both provider shapes and produce one flat record. */
function normalizeEntry(raw) {
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const invocation = raw.invocation && typeof raw.invocation === 'object' ? raw.invocation : {};
  const entryPath = typeof raw.path === 'string' ? raw.path : '';
  return {
    name: raw.name.trim(),
    description: typeof raw.description === 'string' ? raw.description : '',
    path: entryPath,
    dir: entryDirectory(entryPath),
    source: typeof raw.source === 'string' ? raw.source : '',
    modelInvocable: asBool(raw.modelInvocable, asBool(invocation.modelInvocable, true)),
    userInvocable: asBool(raw.userInvocable, asBool(invocation.userInvocable, true)),
  };
}

/** Key used to deduplicate catalog entries and to correlate them with scans. */
export function catalogEntryKey(entry) {
  if (!entry) return '';
  if (entry.dir) return entry.dir;
  if (entry.path) return normalizePath(entry.path);
  return 'name:' + entry.name.toLowerCase();
}

async function readProvider(registry, options, label) {
  if (registry && typeof registry.list === 'function') {
    const value = await withTimeout(registry.list(options), SNAPSHOT_TIMEOUT_MS, label + '.list');
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.skills)) return value.skills;
    return [];
  }
  if (registry && typeof registry.snapshot === 'function') {
    const value = await withTimeout(registry.snapshot(options), SNAPSHOT_TIMEOUT_MS, label + '.snapshot');
    if (value && Array.isArray(value.skills)) return value.skills;
    if (Array.isArray(value)) return value;
    return [];
  }
  throw new Error('skills registry has neither list() nor snapshot()');
}

function serviceOf(ctx, name) {
  try {
    return ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined;
  } catch {
    return undefined;
  }
}

function canList(registry) {
  return Boolean(registry && (typeof registry.list === 'function' || typeof registry.snapshot === 'function'));
}

/** The working directory `/` would resolve for this Agent. */
function agentCwd(ctx, agent) {
  const workingDirectory = serviceOf(ctx, 'workingDirectory');
  try {
    const current =
      workingDirectory && typeof workingDirectory.get === 'function' && agent && agent.session
        ? workingDirectory.get(agent.session)
        : undefined;
    if (typeof current === 'string' && current) return current;
  } catch {
    /* fall through */
  }
  const headerCwd = agent && agent.session && agent.session.header ? agent.session.header.cwd : undefined;
  if (typeof headerCwd === 'string' && headerCwd) return headerCwd;
  if (workingDirectory && typeof workingDirectory.defaultDirectory === 'string' && workingDirectory.defaultDirectory) {
    return workingDirectory.defaultDirectory;
  }
  return '';
}

/**
 * One catalog read target per live Agent, mirroring `/`'s SessionSkillCatalog:
 * `presets.serviceFor(agent, 'skills')` first, then `list({ cwd, scope: agent })`.
 * Without live Agents the read falls back to the global registry, which is all
 * a cold profile can answer.
 */
function resolveTargets(ctx, projectDirs) {
  const base = serviceOf(ctx, 'skills');
  const presets = serviceOf(ctx, 'agentPresets');
  const agents = serviceOf(ctx, 'agents');
  let liveAgents = [];
  try {
    if (agents && typeof agents.list === 'function') liveAgents = agents.list();
  } catch {
    liveAgents = [];
  }

  const targets = [];
  if (Array.isArray(liveAgents)) {
    for (const agent of liveAgents) {
      let registry = base;
      if (presets && typeof presets.serviceFor === 'function') {
        try {
          const scoped = presets.serviceFor(agent, 'skills');
          if (canList(scoped)) registry = scoped;
        } catch {
          /* keep the base registry */
        }
      }
      const cwd = agentCwd(ctx, agent);
      const options = { scope: agent };
      if (cwd) options.cwd = cwd;
      const id = agent && typeof agent.id === 'string' ? agent.id : '';
      targets.push({
        label: id ? 'agent:' + id : 'agent#' + targets.length,
        id,
        cwd,
        options,
        registry,
      });
    }
  }

  const mode = targets.length > 0 ? 'session' : 'global';
  if (targets.length === 0) {
    targets.push({ label: 'default', id: '', cwd: '', options: {}, registry: base });
    for (const cwd of projectDirs) {
      targets.push({ label: cwd, id: '', cwd, options: { cwd }, registry: base });
    }
  }
  return { targets, mode };
}

/** Convert `entry.path` into a short diagnosis line for the panel footer. */
export function catalogSample(catalog, limit = 3) {
  if (!catalog || !Array.isArray(catalog.entries)) return [];
  return catalog.entries
    .slice(0, Math.max(1, Math.min(8, limit)))
    .map((entry) => (entry.name || '?') + (entry.path ? ' @ ' + entry.path : ' (no path)'));
}

/**
 * Collect the live catalog for every project directory plus the default view.
 * Never throws: an unavailable service degrades to `available: false`.
 */
export async function collectCatalog(ctx, projectDirs = []) {
  const { targets, mode } = resolveTargets(ctx, projectDirs);
  const result = {
    available: targets.some((target) => canList(target.registry)),
    mode,
    complete: false,
    snapshots: 0,
    errors: [],
    agents: [],
    entries: [],
    names: new Map(),
    paths: new Set(),
    pathIndex: new Map(),
    customDirs: [],
    scope: mode === 'session' ? 'agent' : '',
    samples: [],
  };
  if (!result.available) {
    result.mode = 'unavailable';
    result.errors.push('skills service unavailable');
    return result;
  }

  const seen = new Set();
  for (const target of targets) {
    let count = 0;
    try {
      let list;
      try {
        list = await readProvider(target.registry, { ...target.options }, target.label);
      } catch (first) {
        // A scope from another registry can be rejected; retry without it.
        if (target.options.scope) {
          const bare = { ...target.options };
          delete bare.scope;
          list = await readProvider(target.registry, bare, target.label);
        } else {
          throw first;
        }
      }
      result.snapshots += 1;
      result.complete = true;
      if (!Array.isArray(list)) list = [];
      for (const raw of list) {
        const entry = normalizeEntry(raw);
        if (!entry) continue;
        const key = catalogEntryKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        count += 1;
        result.entries.push(entry);
        const lowerName = entry.name.toLowerCase();
        if (!result.names.has(lowerName)) result.names.set(lowerName, []);
        result.names.get(lowerName).push(entry);
        for (const candidate of candidatePaths(entry.path)) {
          result.paths.add(candidate);
          if (!result.pathIndex.has(candidate)) result.pathIndex.set(candidate, key);
        }
        if (entry.source === 'custom' && entry.path) {
          const dir = path.dirname(path.resolve(entry.path));
          if (!result.customDirs.includes(dir)) result.customDirs.push(dir);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.errors.push(target.label + ': ' + message);
      if (mode === 'session') {
        result.agents.push({ id: target.id || '', cwd: target.cwd || '', count, error: message });
      }
      continue;
    }
    if (mode === 'session') {
      result.agents.push({ id: target.id || '', cwd: target.cwd || '', count });
    }
  }
  result.samples = catalogSample(result, 3);
  return result;
}

/**
 * True when this inventory record is loadable in the current session.
 * `catalogKey` names the matched catalog entry so the caller can add the
 * remaining catalog entries as session-only rows.
 */
export function matchCatalog(record, catalog) {
  if (!catalog || !catalog.available) return { matched: false, known: false, catalogKey: '' };
  const keys = new Set([normalizePath(record.realPath)]);
  for (const entry of record.paths || []) {
    if (entry.path) keys.add(normalizePath(entry.path));
    if (entry.realPath) keys.add(normalizePath(entry.realPath));
  }
  for (const key of keys) {
    if (catalog.paths.has(key)) {
      const matchedKey = (catalog.pathIndex && catalog.pathIndex.get(key)) || key;
      return { matched: true, known: true, catalogKey: matchedKey };
    }
  }

  const byName = catalog.names.get(String(record.name).toLowerCase());
  if (!byName || byName.length === 0 || !DSH_SCANNED_ORIGINS.has(record.origin)) {
    return { matched: false, known: true, catalogKey: '' };
  }
  // Pathless entries are bundled/opaque providers; one by name is safe for
  // skills that live in a DSH-scanned root. Entries with a path may still be
  // session/preset-scoped (e.g. inside the profile node_modules); only accept
  // a unique name, and never a foreign install root.
  const candidates = byName.filter((entry) => !FOREIGN_ROOT_RE.test(entry.path || ''));
  const entry = candidates.length === 1 ? candidates[0] : candidates.find((candidate) => !candidate.path);
  if (entry && (byName.length === 1 || !entry.path)) {
    return { matched: true, known: true, catalogKey: catalogEntryKey(entry) };
  }
  return { matched: false, known: true, catalogKey: '' };
}

/**
 * The user-facing verdict for one skill.
 * `reasonKey` is translated by the client; `callable` drives the green dot.
 */
export function verdictFor(record, catalog) {
  if (!record.modelInvocable && !record.userInvocable) {
    return { callable: false, reasonKey: 'disabled', inCatalog: false, catalogKey: '' };
  }

  if (catalog.available) {
    const match = matchCatalog(record, catalog);
    if (!match.matched) {
      // DSH scans these roots itself. A skill that physically lives there is
      // loadable even when this process's catalog snapshot does not list it
      // (project roots of other windows, presets not yet loaded, provider
      // hiccups), so fall back to the directory as the source of truth.
      if (!DSH_SCANNED_ORIGINS.has(record.origin)) {
        return { callable: false, reasonKey: 'not-in-catalog', inCatalog: false, catalogKey: '' };
      }
      if (!record.modelInvocable) {
        return { callable: true, reasonKey: 'user-only-inferred', inCatalog: false, catalogKey: '' };
      }
      if (!record.userInvocable) {
        return { callable: true, reasonKey: 'model-only-inferred', inCatalog: false, catalogKey: '' };
      }
      return { callable: true, reasonKey: 'callable-inferred', inCatalog: false, catalogKey: '' };
    }
    if (!record.modelInvocable) {
      return { callable: true, reasonKey: 'user-only', inCatalog: true, catalogKey: match.catalogKey };
    }
    if (!record.userInvocable) {
      return { callable: true, reasonKey: 'model-only', inCatalog: true, catalogKey: match.catalogKey };
    }
    return { callable: true, reasonKey: 'callable', inCatalog: true, catalogKey: match.catalogKey };
  }

  if (!DSH_SCANNED_ORIGINS.has(record.origin)) {
    return { callable: false, reasonKey: 'not-dsh-scanned', inCatalog: false, catalogKey: '' };
  }
  if (!record.modelInvocable) {
    return { callable: true, reasonKey: 'user-only-inferred', inCatalog: false, catalogKey: '' };
  }
  if (!record.userInvocable) {
    return { callable: true, reasonKey: 'model-only-inferred', inCatalog: false, catalogKey: '' };
  }
  return { callable: true, reasonKey: 'callable-inferred', inCatalog: false, catalogKey: '' };
}
