/**
 * Persistence for Skill Hub user configuration.
 *
 * Only one thing is stored: the extra install sources the user added through
 * the panel. Everything else is derived from the machine on each scan. The file
 * lives outside the plugin/session workspaces on purpose so it survives plugin
 * reinstalls and session changes.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONFIG_VERSION = 1;

export function configPath(home = os.homedir()) {
  return path.join(home, '.dsh', 'skill-hub.json');
}

export function emptyConfig() {
  return { version: CONFIG_VERSION, customSources: [] };
}

function defaultLabel() {
  return '自定义目录';
}

/**
 * Case/separator-insensitive key used for duplicate detection. On Windows
 * `C:\x`, `c:/x/` and `C:/x` are the same place.
 */
export function normalizeSourceKey(home, value) {
  let text = String(value || '').trim();
  if (!text) return '';
  if (text === '~' || text.startsWith('~/') || text.startsWith('~\\')) {
    text = path.join(home, text.slice(1));
  }
  const resolved = path.resolve(home, text);
  return process.platform === 'win32' ? resolved.toLowerCase().replace(/[\\/]+$/, '') : resolved;
}

export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') return emptyConfig();
  // Migration: the first plugin version stored plain extra roots under
  // `customSkillDirs`. They become labelled custom sources on the next write.
  const rawSources = Array.isArray(raw.customSources)
    ? raw.customSources
    : Array.isArray(raw.customSkillDirs)
      ? raw.customSkillDirs.map((value) => ({ path: value, label: defaultLabel() }))
      : [];
  const seen = new Set();
  const customSources = [];
  for (const item of rawSources) {
    const value = typeof item === 'string' ? item : item && item.path;
    const label = typeof item === 'object' && item && typeof item.label === 'string' ? item.label.trim() : '';
    const cleanPath = typeof value === 'string' ? value.trim() : '';
    if (!cleanPath) continue;
    const key = cleanPath.toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    customSources.push({ path: cleanPath, label: label || defaultLabel() });
    if (customSources.length >= 50) break;
  }
  return { version: CONFIG_VERSION, customSources };
}

/**
 * Read the config file. A missing file is normal (first run). A broken file is
 * reported as `warning` but treated as empty so the panel still opens.
 */
export function readConfig(home = os.homedir()) {
  const file = configPath(home);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { config: emptyConfig(), path: file };
    return { config: emptyConfig(), path: file, warning: '读取配置失败：' + (error && error.message ? error.message : error) };
  }
  try {
    return { config: normalizeConfig(JSON.parse(text)), path: file };
  } catch {
    return { config: emptyConfig(), path: file, warning: '配置文件不是合法 JSON，已按空配置处理' };
  }
}

export function writeConfig(home, config) {
  const file = configPath(home);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(normalizeConfig(config), null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
  return file;
}

/**
 * Add (or relabel) a custom source.
 * @returns {{ ok: boolean, error?: string, config?: object, entry?: object }}
 */
export function addCustomSource(home, config, input = {}) {
  const value = typeof input.path === 'string' ? input.path.trim() : '';
  if (!value) return { ok: false, error: '路径不能为空' };
  if (value.length > 512) return { ok: false, error: '路径过长' };

  const key = normalizeSourceKey(home, value);
  if (!key) return { ok: false, error: '路径无效' };

  const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 40) : defaultLabel();
  const base = normalizeConfig(config);
  const existing = base.customSources.find((item) => normalizeSourceKey(home, item.path) === key);
  const customSources = existing
    ? base.customSources.map((item) => (item === existing ? { path: item.path, label } : item))
    : base.customSources.concat({ path: value, label });

  const next = { version: CONFIG_VERSION, customSources };
  return { ok: true, config: next, entry: customSources.find((item) => normalizeSourceKey(home, item.path) === key) };
}

/**
 * Remove a custom source by its stored path (case/separator insensitive).
 */
export function removeCustomSource(home, config, value) {
  const key = normalizeSourceKey(home, value);
  if (!key) return { ok: false, error: '路径无效' };
  const base = normalizeConfig(config);
  const customSources = base.customSources.filter((item) => normalizeSourceKey(home, item.path) !== key);
  if (customSources.length === base.customSources.length) return { ok: false, error: '未找到该来源' };
  return { ok: true, config: { version: CONFIG_VERSION, customSources } };
}
