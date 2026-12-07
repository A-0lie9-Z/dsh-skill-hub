/**
 * Pure filesystem inventory for Skill Hub.
 *
 * `scanSkills` knows nothing about Cordis or the DSH runtime: it takes plain
 * paths and returns plain records, so it can be unit-tested and dry-run from
 * a terminal. The host half adds the live DSH catalog verdict on top.
 *
 * Symlinks and junctions are first-class: a skill directory reached through a
 * link is recorded once (keyed by its resolved target) while every discovery
 * path is kept in `paths`, which is exactly what the "same skill installed by
 * two tools" case needs.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { parseFrontmatter, firstParagraph } from './frontmatter.js';

export const SKILL_FILE = 'SKILL.md';
export const MAX_SKILL_FILE_BYTES = 256 * 1024;

export const ORIGINS = {
  dsh: 'dsh-native',
  agents: 'agents',
  trae: 'trae',
  workbuddy: 'workbuddy',
  openclaw: 'openclaw',
  claude: 'claude',
  codex: 'codex',
  gemini: 'gemini',
  cursor: 'cursor',
  custom: 'custom',
};

export const ORIGIN_LABEL = {
  'dsh-native': 'DSH 原生',
  agents: '共享生态',
  trae: 'Trae 安装',
  workbuddy: 'WorkBuddy 安装',
  openclaw: 'OpenClaw',
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini',
  cursor: 'Cursor',
  custom: '自定义目录',
  session: '会话内置',
};

export const LEVEL_LABEL = {
  project: '项目级',
  user: '用户级',
  shared: '共享生态',
  trae: 'Trae',
  workbuddy: 'WorkBuddy',
  openclaw: 'OpenClaw',
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini',
  cursor: 'Cursor',
  custom: '自定义目录',
  session: '会话内置',
};

export function normalizeKey(target) {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function expandHome(input, home = os.homedir()) {
  const value = String(input == null ? '' : input).trim();
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  return value;
}

/**
 * DSH treats the project root as the nearest ancestor containing `.git` (a
 * directory, or the plain file a worktree uses); a directory without one is
 * its own root. Project-level `.dsh/skills` and `.agents/skills` are resolved
 * against that root, so the scan must mirror it or it looks in the wrong place
 * when DSH is opened from a subdirectory.
 */
export function findProjectRoot(start) {
  const resolved = path.resolve(expandHome(start));
  let current = resolved;
  for (;;) {
    try {
      if (fs.existsSync(path.join(current, '.git'))) return current;
    } catch {
      return resolved;
    }
    const parent = path.dirname(current);
    if (parent === current) return resolved;
    current = parent;
  }
}

/**
 * Build the ordered root list. Order is the "first discovered wins" priority:
 * project DSH roots, then user DSH roots, then shared `.agents` roots, then
 * custom directories (legacy `customDirs` plus labelled `customSources`), and
 * the third-party agent installs last.
 */
export function resolveRoots({ projectDirs = [], home = os.homedir(), customDirs = [], customSources = [] } = {}) {
  const specs = [];
  const push = (root, level, origin, label) => {
    if (!root) return;
    specs.push({ root: path.resolve(expandHome(root, home)), level, origin, ...(label ? { label } : {}) });
  };

  const seenProjects = new Set();
  for (const projectDir of projectDirs) {
    const dir = path.resolve(expandHome(projectDir, home));
    const key = normalizeKey(dir);
    if (seenProjects.has(key)) continue;
    seenProjects.add(key);
    push(path.join(dir, '.dsh', 'skills'), 'project', ORIGINS.dsh);
    push(path.join(dir, '.agents', 'skills'), 'shared', ORIGINS.agents);
  }

  push(path.join(home, '.dsh', 'skills'), 'user', ORIGINS.dsh);
  push(path.join(home, '.agents', 'skills'), 'shared', ORIGINS.agents);

  for (const custom of customDirs) {
    const dir = expandHome(custom, home);
    if (!dir) continue;
    push(dir, 'custom', ORIGINS.custom);
  }

  for (const source of customSources) {
    if (!source) continue;
    const dir = expandHome(source.path, home);
    if (!dir) continue;
    push(dir, 'custom', ORIGINS.custom, source.label);
  }

  push(path.join(home, '.trae', 'skills'), 'trae', ORIGINS.trae);
  push(path.join(home, '.workbuddy', 'skills'), 'workbuddy', ORIGINS.workbuddy);
  push(path.join(home, '.openclaw', 'skills'), 'openclaw', ORIGINS.openclaw);
  push(path.join(home, '.claude', 'skills'), 'claude', ORIGINS.claude);
  push(path.join(home, '.codex', 'skills'), 'codex', ORIGINS.codex);
  push(path.join(home, '.gemini', 'skills'), 'gemini', ORIGINS.gemini);
  push(path.join(home, '.cursor', 'skills'), 'cursor', ORIGINS.cursor);

  const byKey = new Map();
  for (const spec of specs) {
    const key = normalizeKey(spec.root);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, spec);
      continue;
    }
    // A labelled custom source upgrades a bare custom dir at the same path.
    if (!existing.label && spec.label) existing.label = spec.label;
  }
  return [...byKey.values()];
}

function isDirectoryLike(entryPath) {
  try {
    return fs.statSync(entryPath).isDirectory();
  } catch {
    return false;
  }
}

/** Case-insensitive lookup of SKILL.md inside an already-resolved directory. */
export function findSkillFile(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const direct = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === SKILL_FILE.toLowerCase());
    if (direct) return path.join(dir, direct.name);
    return null;
  } catch {
    return null;
  }
}

function readSkillSource(file) {
  const stat = fs.statSync(file);
  const length = Math.min(stat.size, MAX_SKILL_FILE_BYTES);
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buffer, 0, length, 0);
  } finally {
    fs.closeSync(fd);
  }
  return buffer.toString('utf8');
}

function asFlag(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return fallback;
}

/** Read one skill directory and derive the fields Skill Hub displays. */
export function readSkill(dir, fallbackName) {
  const skillFile = findSkillFile(dir);
  if (!skillFile) return null;
  let data = {};
  let body = '';
  let hasFrontmatter = false;
  try {
    const parsed = parseFrontmatter(readSkillSource(skillFile));
    data = parsed.data || {};
    body = parsed.body || '';
    hasFrontmatter = parsed.hasFrontmatter !== false;
  } catch (error) {
    return {
      name: fallbackName,
      description: '',
      category: '',
      type: '',
      tags: [],
      modelInvocable: true,
      userInvocable: true,
      hasFrontmatter: false,
      readError: error instanceof Error ? error.message : String(error),
      skillFile,
    };
  }

  const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : fallbackName;
  const description =
    typeof data.description === 'string' && data.description.trim()
      ? data.description.trim().replace(/\s+/g, ' ')
      : firstParagraph(body);

  const category = typeof data.category === 'string' ? data.category.trim() : '';
  const type = typeof data.type === 'string' ? data.type.trim() : '';
  let tags = data.tags;
  if (typeof tags === 'string') tags = tags.startsWith('[') ? tags.slice(1, -1).split(',') : tags.split(/[,\s]+/);
  if (!Array.isArray(tags)) tags = [];
  tags = tags
    .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
    .filter(Boolean)
    .slice(0, 8);

  const modelInvocable =
    asFlag(data['disable-model-invocation'], false) === true
      ? false
      : asFlag(data['disable_model_invocation'], false) === true
        ? false
        : asFlag(data['model-invocable'], true) !== false;

  const userInvocable =
    asFlag(data['user-invocable'], true) !== false && asFlag(data['user_invocable'], true) !== false;

  return {
    name,
    description,
    category,
    type,
    tags,
    modelInvocable,
    userInvocable,
    hasFrontmatter,
    skillFile,
  };
}

function entryPaths(root, entry) {
  const rawPath = path.join(root, entry.name);
  let realPath = rawPath;
  let viaLink = false;
  let linkTarget = '';
  try {
    const lstat = fs.lstatSync(rawPath);
    if (lstat.isSymbolicLink()) {
      viaLink = true;
      linkTarget = rawPath;
      realPath = fs.realpathSync.native(rawPath);
    } else {
      realPath = fs.realpathSync.native(rawPath);
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { rawPath, realPath, viaLink, linkTarget };
}

function buildRecord({ realPath, rawPath, viaLink, linkTarget, spec, meta }) {
  const key = normalizeKey(realPath);
  return {
    id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 12),
    key,
    name: meta.name,
    description: meta.description,
    category: meta.category,
    type: meta.type,
    tags: meta.tags,
    realPath,
    skillFile: meta.skillFile || path.join(realPath, SKILL_FILE),
    modelInvocable: meta.modelInvocable,
    userInvocable: meta.userInvocable,
    hasFrontmatter: meta.hasFrontmatter !== false,
    origin: spec.origin,
    level: spec.level,
    viaLink,
    linkTarget,
    readError: meta.readError || '',
    paths: [
      {
        path: rawPath,
        root: spec.root,
        origin: spec.origin,
        level: spec.level,
        viaLink,
        linkTarget,
        realPath,
      },
    ],
  };
}

/**
 * Scan every root and return deduplicated skill records plus per-root status.
 *
 * @param {{ projectDirs?: string[], home?: string, customDirs?: string[] }} options
 */
export function scanSkills({ projectDirs = [], home = os.homedir(), customDirs = [], customSources = [] } = {}) {
  const specs = resolveRoots({ projectDirs, home, customDirs, customSources });
  const agentsRoots = specs.filter((spec) => spec.origin === ORIGINS.agents).map((spec) => normalizeKey(spec.root));
  const byKey = new Map();
  const roots = [];
  const warnings = [];

  for (const spec of specs) {
    const rootRecord = {
      id: spec.origin + ':' + spec.level + ':' + roots.length,
      root: spec.root,
      label: spec.label || '',
      level: spec.level,
      origin: spec.origin,
      writable: true,
      originLabel: ORIGIN_LABEL[spec.origin] || spec.origin,
      exists: false,
      skillCount: 0,
      unreadable: 0,
    };
    roots.push(rootRecord);

    let entries = [];
    try {
      if (!fs.existsSync(spec.root)) continue;
      rootRecord.exists = true;
      entries = fs.readdirSync(spec.root, { withFileTypes: true });
    } catch (error) {
      rootRecord.exists = true;
      rootRecord.error = error instanceof Error ? error.message : String(error);
      warnings.push(spec.root + ': ' + rootRecord.error);
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const isLink = entry.isSymbolicLink();
      if (!isLink && !entry.isDirectory()) continue;

      const located = entryPaths(spec.root, entry);
      if (located.error) {
        rootRecord.unreadable += 1;
        warnings.push(path.join(spec.root, entry.name) + ': ' + located.error);
        continue;
      }
      if (!isDirectoryLike(located.realPath)) continue;

      const meta = readSkill(located.realPath, entry.name);
      if (!meta) continue;

      const key = normalizeKey(located.realPath);
      const existing = byKey.get(key);
      if (existing) {
        existing.paths.push({
          path: located.rawPath,
          root: spec.root,
          origin: spec.origin,
          level: spec.level,
          viaLink: located.viaLink,
          linkTarget: located.linkTarget,
          realPath: located.realPath,
          writable: true,
        });
        rootRecord.skillCount += 1;
        continue;
      }

      // A symlink that DSH discovers through a shared `.agents` root is
      // ecosystem-managed even when the physical directory lives elsewhere.
      let origin = spec.origin;
      let level = spec.level;
      if (located.viaLink && spec.origin === ORIGINS.dsh) {
        const targetKey = key;
        const inAgentsRoot = agentsRoots.some(
          (agentsRoot) => targetKey === agentsRoot || targetKey.startsWith(agentsRoot + path.sep),
        );
        if (inAgentsRoot) {
          origin = ORIGINS.agents;
          level = 'shared';
        }
      }

      const record = buildRecord({
        realPath: located.realPath,
        rawPath: located.rawPath,
        viaLink: located.viaLink,
        linkTarget: located.linkTarget,
        spec: { ...spec, origin, level },
        meta,
      });
      byKey.set(key, record);
      rootRecord.skillCount += 1;
    }
  }

  const skills = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { skills, roots, warnings };
}

/** Location-independent view used by the client: origin is the primary path's origin. */
export function summarize(skills) {
  const origins = {};
  const levels = {};
  for (const skill of skills) {
    origins[skill.origin] = (origins[skill.origin] || 0) + 1;
    levels[skill.level] = (levels[skill.level] || 0) + 1;
  }
  return {
    total: skills.length,
    origins,
    levels,
    modelInvocable: skills.filter((skill) => skill.modelInvocable).length,
    userInvocable: skills.filter((skill) => skill.userInvocable).length,
    disabled: skills.filter((skill) => !skill.modelInvocable && !skill.userInvocable).length,
  };
}
