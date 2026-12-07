/**
 * Skill Hub write-side operations.
 *
 * Everything the panel can change on disk lives here: installing a skill from a
 * local folder or a Git repository, copying/moving an existing skill between
 * agent roots, and uninstalling into a recoverable trash directory.
 *
 * Safety rules shared by every entry point:
 *  - a source entry must live directly inside one of the scanned skill roots;
 *  - a root itself can never be moved, copied over or deleted;
 *  - destination names are sanitized and may not escape the target root;
 *  - existing destinations are only replaced after moving them to the trash;
 *  - symlinks are treated as links (uninstall moves the link, not its target);
 *    copies are dereferenced so the destination is a standalone skill.
 *
 * @module dsh-skill-hub/manage
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { SKILL_FILE, normalizeKey, readSkill } from './scan.js';

const TRASH_DIR_NAME = 'skill-hub-trash';
const TRASH_INDEX = 'index.json';
const MANIFEST_VERSION = 1;
const CLONE_TIMEOUT_MS = 120000;

export class ManageError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ManageError';
    this.status = status;
  }
}

export function trashDir(home = os.homedir()) {
  return path.join(home, '.dsh', TRASH_DIR_NAME);
}

function sanitizeFragment(value) {
  return String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
    .slice(0, 60);
}

export function sanitizeName(input, fallback = 'skill') {
  const raw = String(input == null ? '' : input).trim();
  const base = path.basename(raw).replace(/\.\./g, '').trim();
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, '-');
  const trimmed = cleaned.replace(/^[.\-]+|[.\-]+$/g, '');
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    const fb = sanitizeFragment(fallback);
    return fb && fb !== '.' && fb !== '..' ? fb : 'skill';
  }
  return trimmed.slice(0, 80);
}

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function findRoot(roots, targetRoot) {
  const key = normalizeKey(path.resolve(targetRoot || ''));
  const root = (roots || []).find((entry) => normalizeKey(entry.root) === key);
  if (!root) throw new ManageError(400, '目标目录不在可用的 Skill 根目录列表中');
  return root;
}

function assertEntry(entryPath, roots) {
  if (!entryPath || typeof entryPath !== 'string') throw new ManageError(400, '缺少 Skill 路径');
  const resolved = path.resolve(entryPath);
  const parent = path.dirname(resolved);
  const root = (roots || []).find((entry) => normalizeKey(entry.root) === normalizeKey(parent));
  if (!root) throw new ManageError(400, '只能操作 Skill 根目录下的条目');
  if (normalizeKey(resolved) === normalizeKey(root.root)) throw new ManageError(400, '不能操作 Skill 根目录本身');
  let stat;
  try {
    stat = fs.lstatSync(resolved);
  } catch {
    throw new ManageError(404, 'Skill 路径不存在');
  }
  if (!stat.isDirectory() && !stat.isSymbolicLink()) throw new ManageError(400, '目标不是 Skill 目录或链接');
  const real = fs.existsSync(resolved) ? fs.realpathSync(resolved) : resolved;
  let realStat;
  try {
    realStat = fs.statSync(real);
  } catch {
    throw new ManageError(400, '链接目标不存在');
  }
  if (!realStat.isDirectory()) throw new ManageError(400, '链接目标不是目录');
  const meta = readSkill(real, path.basename(resolved));
  if (!meta) throw new ManageError(400, '目标目录缺少可解析的 ' + SKILL_FILE);
  return { root, real, meta, isLink: stat.isSymbolicLink() };
}

async function assertSourceDir(sourceDir) {
  if (!sourceDir || typeof sourceDir !== 'string') throw new ManageError(400, '缺少来源路径');
  let stat;
  try {
    stat = fs.statSync(path.resolve(sourceDir));
  } catch {
    throw new ManageError(400, '来源目录不存在');
  }
  if (!stat.isDirectory()) throw new ManageError(400, '来源必须是目录');
  const real = fs.realpathSync(sourceDir);
  const meta = readSkill(real, path.basename(sourceDir));
  if (!meta) throw new ManageError(400, '来源目录缺少可解析的 ' + SKILL_FILE);
  return { real, meta };
}

async function ensureTarget(targetRoot) {
  await fsp.mkdir(targetRoot, { recursive: true });
  return targetRoot;
}

async function copySkillTree(sourceDir, destDir, { skipGit = true } = {}) {
  await fsp.cp(sourceDir, destDir, {
    recursive: true,
    dereference: true,
    force: false,
    errorOnExist: true,
    filter: (entry) => !(skipGit && path.basename(entry) === '.git'),
  });
}

async function trashIndexFile(home) {
  return path.join(trashDir(home), TRASH_INDEX);
}

async function readTrashIndex(home) {
  try {
    const raw = await fsp.readFile(await trashIndexFile(home), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries)) return parsed;
  } catch {
    /* no index yet */
  }
  return { version: MANIFEST_VERSION, entries: [] };
}

async function writeTrashIndex(home, index) {
  const dir = trashDir(home);
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, TRASH_INDEX);
  const tmp = file + '.' + process.pid + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(index, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

function makeTrashId(name) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const slug = sanitizeFragment(name).toLowerCase() || 'skill';
  return stamp + '-' + slug + '-' + Math.random().toString(16).slice(2, 6);
}

export async function listTrash(home = os.homedir(), limit = 100) {
  const index = await readTrashIndex(home);
  const entries = index.entries
    .filter((entry) => entry && typeof entry.id === 'string')
    .sort((a, b) => String(b.removedAt).localeCompare(String(a.removedAt)))
    .slice(0, limit)
    .map((entry) => ({
      id: entry.id,
      name: entry.name || '',
      originalPath: entry.originalPath || '',
      removedAt: entry.removedAt || '',
      origin: entry.origin || '',
      isLink: Boolean(entry.isLink),
    }));
  return { dir: trashDir(home), entries };
}

async function moveEntry(src, dest, isLink) {
  try {
    await fsp.rename(src, dest);
  } catch (error) {
    if (!error || error.code !== 'EXDEV') throw error;
    if (isLink) {
      const target = await fsp.readlink(src);
      await fsp.symlink(target, dest);
      await fsp.unlink(src);
    } else {
      await fsp.cp(src, dest, { recursive: true, dereference: false, errorOnExist: true });
      await fsp.rm(src, { recursive: true, force: true });
    }
  }
}

export async function moveToTrash(entryPath, { home = os.homedir(), origin = '', isLink = false } = {}) {
  const resolved = path.resolve(entryPath);
  const meta = (() => {
    try {
      return readSkill(resolved, path.basename(resolved));
    } catch {
      return null;
    }
  })();
  const id = makeTrashId(meta && meta.name ? meta.name : path.basename(resolved));
  const dir = trashDir(home);
  await fsp.mkdir(dir, { recursive: true });
  const dest = path.join(dir, id);
  await moveEntry(resolved, dest, isLink);
  const index = await readTrashIndex(home);
  const entry = {
    id,
    name: (meta && meta.name) || path.basename(resolved),
    originalPath: resolved,
    removedAt: new Date().toISOString(),
    origin,
    isLink,
    entryName: path.basename(dest),
  };
  index.entries.push(entry);
  await writeTrashIndex(home, index);
  return entry;
}

export async function restoreTrash(home, id) {
  const clean = String(id || '').trim();
  if (!clean || !/^[0-9a-zA-Z._-]+$/.test(clean)) throw new ManageError(400, '回收站条目 ID 不合法');
  const index = await readTrashIndex(home);
  const entry = index.entries.find((item) => item.id === clean);
  if (!entry) throw new ManageError(404, '回收站中找不到该条目');
  const source = path.join(trashDir(home), entry.entryName || entry.id);
  if (!fs.existsSync(source)) throw new ManageError(404, '回收站条目文件已丢失');
  const target = path.resolve(entry.originalPath || '');
  if (!target) throw new ManageError(400, '条目缺少原始路径');
  if (fs.existsSync(target)) throw new ManageError(409, '原始位置已存在同名条目，请先移走它');
  await fsp.mkdir(path.dirname(target), { recursive: true });
  let isLink = false;
  try {
    isLink = fs.lstatSync(source).isSymbolicLink();
  } catch {
    /* treat as directory */
  }
  await moveEntry(source, target, isLink);
  index.entries = index.entries.filter((item) => item.id !== clean);
  await writeTrashIndex(home, index);
  return { restoredTo: target };
}

export async function emptyTrash(home, confirm) {
  if (confirm !== true) throw new ManageError(400, '清空回收站需要确认');
  const index = await readTrashIndex(home);
  let removed = 0;
  for (const entry of index.entries) {
    const target = path.join(trashDir(home), entry.entryName || entry.id);
    try {
      await fsp.rm(target, { recursive: true, force: true });
      removed += 1;
    } catch {
      /* keep going, report count actually removed */
    }
  }
  await writeTrashIndex(home, { version: MANIFEST_VERSION, entries: [] });
  return { removed };
}

async function placeSkill({ sourceDir, sourceMeta, root, name, overwrite, home, origin, skipGit }) {
  const targetRoot = await ensureTarget(root.root);
  const finalName = sanitizeName(name, path.basename(sourceDir));
  const dest = path.join(targetRoot, finalName);
  const realSource = fs.realpathSync(sourceDir);
  if (normalizeKey(dest) === normalizeKey(realSource)) throw new ManageError(400, '来源与目标位置相同');
  if (inside(realSource, dest)) throw new ManageError(400, '不能把 Skill 复制进它自己的子目录');
  let trashed = null;
  if (fs.existsSync(dest)) {
    if (!overwrite) throw new ManageError(409, '目标位置已存在同名 Skill；勾选“覆盖”会先把旧版本移入回收站');
    trashed = await moveToTrash(dest, { home, origin });
  }
  try {
    await copySkillTree(realSource, dest, { skipGit: skipGit !== false });
    if (!readSkill(dest, finalName)) {
      await fsp.rm(dest, { recursive: true, force: true });
      throw new ManageError(400, '复制后的目录缺少可解析的 ' + SKILL_FILE);
    }
  } catch (error) {
    try {
      await fsp.rm(dest, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    if (error instanceof ManageError) throw error;
    throw new ManageError(500, '复制失败：' + (error instanceof Error ? error.message : String(error)));
  }
  return {
    entry: {
      path: dest,
      name: (sourceMeta && sourceMeta.name) || finalName,
      origin: origin || root.origin,
      root: root.root,
    },
    trashed,
  };
}

export async function installLocal({ source, targetRoot, name, overwrite }, roots, home) {
  const root = findRoot(roots, targetRoot);
  const { real, meta } = await assertSourceDir(source);
  return placeSkill({
    sourceDir: real,
    sourceMeta: meta,
    root,
    name,
    overwrite: Boolean(overwrite),
    home,
    origin: root.origin,
    skipGit: false,
  });
}

export async function transferSkill({ path: entryPath, targetRoot, mode = 'copy', name, overwrite }, roots, home) {
  const root = findRoot(roots, targetRoot);
  const source = assertEntry(entryPath, roots);
  const moving = mode === 'move';
  if (moving && normalizeKey(root.root) === normalizeKey(source.root.root)) {
    throw new ManageError(400, '复制和移动的目标不能是来源所在的同一个根目录');
  }
  const placed = await placeSkill({
    sourceDir: source.real,
    sourceMeta: source.meta,
    root,
    name,
    overwrite: Boolean(overwrite),
    home,
    origin: root.origin,
    skipGit: true,
  });
  if (!moving) return placed;
  const trashed = await moveToTrash(entryPath, {
    home,
    origin: source.root.origin,
    isLink: source.isLink,
  });
  return { ...placed, trashed };
}

export async function uninstallSkill({ path: entryPath }, roots, home) {
  const source = assertEntry(entryPath, roots);
  const entry = await moveToTrash(entryPath, {
    home,
    origin: source.root.origin,
    isLink: source.isLink,
  });
  return { trashed: entry };
}

function gitCandidates() {
  const names = process.platform === 'win32' ? ['git.exe', 'git'] : ['git'];
  const dirs = String(process.env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean)
    .concat(
      process.platform === 'win32'
        ? ['C:\\Program Files\\Git\\cmd', 'C:\\Program Files (x86)\\Git\\cmd']
        : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'],
    );
  const out = [];
  for (const dir of dirs) {
    for (const name of names) out.push(path.join(dir, name));
  }
  return out;
}

async function resolveGit() {
  for (const candidate of gitCandidates()) {
    try {
      if (!fs.existsSync(candidate)) continue;
      await runGit(candidate, ['--version'], 10000);
      return candidate;
    } catch {
      /* try next */
    }
  }
  throw new ManageError(400, '未找到 git，请改用“本地目录”安装');
}

function runGit(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || error.message || '').trim().split(/\r?\n/).slice(-3).join(' ');
          reject(new Error(detail || 'git command failed'));
          return;
        }
        resolve(String(stdout || ''));
      },
    );
  });
}

async function walkSkillDirs(rootDir, maxDepth = 3, depth = 0, out = []) {
  if (depth > maxDepth) return out;
  let entries;
  try {
    entries = await fsp.readdir(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === '.git' || entry.name === 'node_modules' || entry.name.startsWith('.')) {
      continue;
    }
    const dir = path.join(rootDir, entry.name);
    if (readSkill(dir, entry.name)) out.push(dir);
    else await walkSkillDirs(dir, maxDepth, depth + 1, out);
  }
  return out;
}

export async function installGit({ gitUrl, subdir, targetRoot, name, overwrite }, roots, home) {
  const root = findRoot(roots, targetRoot);
  const url = String(gitUrl || '').trim();
  if (!/^https:\/\/[^\s]+$/i.test(url)) throw new ManageError(400, '仅支持 https:// 开头的 Git 仓库地址');
  const git = await resolveGit();
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'skill-hub-clone-'));
  try {
    await runGit(git, ['clone', '--depth', '1', '--', url, tmp], CLONE_TIMEOUT_MS);
    const wantsSubdir = String(subdir || '').trim();
    let sourceDir;
    if (wantsSubdir) {
      if (wantsSubdir.includes('..')) throw new ManageError(400, '子目录不能包含 ..');
      sourceDir = path.join(tmp, wantsSubdir);
      if (!inside(tmp, sourceDir) || !fs.existsSync(sourceDir)) throw new ManageError(400, '仓库中不存在该子目录');
      if (!readSkill(sourceDir, path.basename(sourceDir))) throw new ManageError(400, '该子目录缺少可解析的 ' + SKILL_FILE);
    } else if (readSkill(tmp, path.basename(url))) {
      sourceDir = tmp;
    } else {
      const candidates = await walkSkillDirs(tmp);
      if (candidates.length === 0) throw new ManageError(400, '仓库中未找到包含 ' + SKILL_FILE + ' 的目录');
      if (candidates.length > 1) {
        const relative = candidates.map((dir) => path.relative(tmp, dir).split(path.sep).join('/'));
        const error = new ManageError(400, '仓库包含多个 Skill，请填写“子目录”后重试');
        error.candidates = relative.slice(0, 20);
        throw error;
      }
      sourceDir = candidates[0];
    }
    const meta = readSkill(sourceDir, path.basename(sourceDir));
    const placed = await placeSkill({
      sourceDir,
      sourceMeta: meta,
      root,
      name,
      overwrite: Boolean(overwrite),
      home,
      origin: root.origin,
      skipGit: true,
    });
    return placed;
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}
