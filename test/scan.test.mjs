import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseFrontmatter } from '../lib/frontmatter.js';
import { scanSkills, resolveRoots, normalizeKey, findProjectRoot } from '../lib/scan.js';
import { verdictFor, matchCatalog } from '../lib/catalog.js';

function makeTempRoot(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-' + label + '-'));
  return dir;
}

function writeSkill(dir, frontmatter, body = '') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\n' + frontmatter + '\n---\n\n' + body, 'utf8');
}

function linkDir(target, linkPath) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

test('frontmatter: scalars, inline arrays, folded block scalar, booleans', () => {
  const source = [
    '---',
    'name: demo',
    'description: "quoted: value with colon"',
    'category: writing',
    'tags: [alpha, beta]',
    'user-invocable: false',
    'disable-model-invocation: true',
    'notes: >',
    '  folded text',
    '  across lines',
    '---',
    '',
    '# Body',
  ].join('\n');
  const parsed = parseFrontmatter(source);
  assert.equal(parsed.data.name, 'demo');
  assert.equal(parsed.data.description, 'quoted: value with colon');
  assert.equal(parsed.data.category, 'writing');
  assert.deepEqual(parsed.data.tags, ['alpha', 'beta']);
  assert.equal(parsed.data['user-invocable'], false);
  assert.equal(parsed.data['disable-model-invocation'], true);
  assert.equal(parsed.data.notes, 'folded text across lines\n');
  assert.match(parsed.body, /# Body/);
});

test('frontmatter: missing block falls back to body', () => {
  const parsed = parseFrontmatter('# Only a body\n\nSome text.');
  assert.deepEqual(parsed.data, {});
  assert.equal(parsed.hasFrontmatter, false);
});

test('scan: same target via two tools is recorded once with two paths', () => {
  const home = makeTempRoot('home');
  const real = path.join(home, 'outside', 'alpha');
  writeSkill(real, 'name: alpha\ndescription: shared skill');

  writeSkill(path.join(home, '.agents', 'skills', 'alpha'), 'name: alpha\ndescription: shared skill');
  linkDir(real, path.join(home, '.trae', 'skills', 'alpha'));
  // Make both discovery paths resolve to the same physical directory.
  fs.rmSync(path.join(home, '.agents', 'skills', 'alpha'), { recursive: true, force: true });
  linkDir(real, path.join(home, '.agents', 'skills', 'alpha'));

  const { skills } = scanSkills({ projectDirs: [], home });
  const alpha = skills.filter((skill) => skill.name === 'alpha');
  assert.equal(alpha.length, 1, 'expected one deduplicated record, got ' + JSON.stringify(alpha.map((s) => s.paths)));
  assert.equal(alpha[0].paths.length, 2);
  assert.equal(alpha[0].origin, 'agents');
  assert.equal(alpha[0].realPath, fs.realpathSync.native(real));
  assert.equal(alpha[0].level, 'shared');
});

test('scan: self-referencing symlink is skipped without hanging', () => {
  const home = makeTempRoot('loop');
  fs.mkdirSync(path.join(home, '.trae', 'skills'), { recursive: true });
  const loop = path.join(home, '.trae', 'skills', 'self');
  fs.symlinkSync(loop, loop, process.platform === 'win32' ? 'junction' : 'dir');

  const { skills } = scanSkills({ projectDirs: [], home });
  assert.equal(skills.length, 0);
});

test('scan: frontmatter flags drive invocation policy and fallbacks fill gaps', () => {
  const home = makeTempRoot('flags');
  writeSkill(
    path.join(home, '.dsh', 'skills', 'model-off'),
    'description: user only\nuser-invocable: true\ndisable-model-invocation: true',
  );
  writeSkill(path.join(home, '.dsh', 'skills', 'both-off'), 'name: both-off\ndescription: nope\nuser-invocable: false\ndisable-model-invocation: true');
  const noMetaDir = path.join(home, '.dsh', 'skills', 'no-meta');
  fs.mkdirSync(noMetaDir, { recursive: true });
  fs.writeFileSync(path.join(noMetaDir, 'SKILL.md'), '# No Meta\n\nFirst paragraph as description.\n', 'utf8');

  const { skills } = scanSkills({ projectDirs: [], home, customDirs: [] });
  const byName = new Map(skills.map((skill) => [skill.name, skill]));

  const modelOff = byName.get('model-off');
  assert.ok(modelOff, 'name should fall back to directory name');
  assert.equal(modelOff.modelInvocable, false);
  assert.equal(modelOff.userInvocable, true);

  const bothOff = byName.get('both-off');
  assert.equal(bothOff.modelInvocable, false);
  assert.equal(bothOff.userInvocable, false);

  const noMeta = byName.get('no-meta');
  assert.equal(noMeta.description, 'First paragraph as description.');
  assert.equal(noMeta.hasFrontmatter, false);
  assert.equal(noMeta.modelInvocable, true);
  assert.equal(noMeta.userInvocable, true);
});

test('scan: project roots take priority over user roots; category is parsed', () => {
  const home = makeTempRoot('project');
  const project = path.join(home, 'work', 'demo-project');
  writeSkill(path.join(project, '.dsh', 'skills', 'house'), 'name: house\ndescription: project skill\ncategory: writing');
  writeSkill(path.join(home, '.dsh', 'skills', 'user-own'), 'name: user-own\ndescription: user skill');

  const { skills, roots } = scanSkills({ projectDirs: [project], home });
  const house = skills.find((skill) => skill.name === 'house');
  assert.equal(house.level, 'project');
  assert.equal(house.origin, 'dsh-native');
  assert.equal(house.category, 'writing');

  const userOwn = skills.find((skill) => skill.name === 'user-own');
  assert.equal(userOwn.level, 'user');

  const projectRoot = roots.find((root) => root.root === path.join(project, '.dsh', 'skills'));
  assert.equal(projectRoot.exists, true);
  assert.equal(projectRoot.skillCount, 1);
});

test('roots: custom dirs are expanded, de-duplicated and ordered after shared roots', () => {
  const home = makeTempRoot('roots');
  const custom = path.join(home, 'my-skills');
  const specs = resolveRoots({ projectDirs: [path.join(home, 'p1'), path.join(home, 'p1')], home, customDirs: [custom, '~/' + path.basename(custom)] });
  const roots = specs.map((spec) => spec.root);
  assert.equal(new Set(roots.map((root) => (process.platform === 'win32' ? root.toLowerCase() : root))).size, roots.length);
  assert.ok(roots.indexOf(custom) < roots.indexOf(path.join(home, '.trae', 'skills')));
  assert.ok(roots.indexOf(path.join(home, '.agents', 'skills')) < roots.indexOf(custom));
});

test('roots: third-party agent skill roots are scanned by default', () => {
  const home = makeTempRoot('agentroots');
  const roots = resolveRoots({ home }).map((spec) => spec.root);
  for (const name of ['.openclaw', '.claude', '.codex', '.gemini', '.cursor']) {
    assert.ok(roots.includes(path.join(home, name, 'skills')), name + ' root missing');
  }
});

test('scan: custom sources keep their label and deduplicate with custom dirs', () => {
  const home = makeTempRoot('customsource');
  const extra = path.join(home, 'extra-skills');
  writeSkill(path.join(extra, 'alpha'), 'name: alpha');

  const { skills, roots } = scanSkills({
    projectDirs: [],
    home,
    customDirs: [extra],
    customSources: [{ path: extra, label: '我的来源' }],
  });
  const root = roots.find((entry) => entry.root === path.resolve(extra));
  assert.ok(root, 'custom source root is present');
  assert.equal(root.label, '我的来源');
  assert.equal(root.origin, 'custom');
  assert.equal(roots.filter((entry) => entry.root === path.resolve(extra)).length, 1, 'root is deduplicated');
  assert.equal(skills.filter((skill) => skill.name === 'alpha').length, 1);
});

test('verdict: catalog path match wins over a same-named foreign install', () => {
  const agentsDir = path.join(os.tmpdir(), 'agents-home', '.agents', 'skills', 'docx');
  const workbuddyDir = path.join(os.tmpdir(), 'wb-home', '.workbuddy', 'skills', 'docx');
  const catalog = {
    available: true,
    names: new Map([
      [
        'docx',
        [
          {
            name: 'docx',
            path: agentsDir,
            source: 'user-agents',
            invocation: { modelInvocable: true, userInvocable: true },
          },
        ],
      ],
    ]),
    paths: new Set([process.platform === 'win32' ? path.resolve(agentsDir).toLowerCase() : path.resolve(agentsDir)]),
  };
  const record = {
    name: 'docx',
    realPath: workbuddyDir,
    paths: [{ path: workbuddyDir, realPath: workbuddyDir }],
    modelInvocable: true,
    userInvocable: true,
    origin: 'workbuddy',
  };
  const verdict = verdictFor(record, catalog);
  assert.equal(verdict.callable, false);
  assert.equal(verdict.reasonKey, 'not-in-catalog');
});

test('verdict: pathless bundled entry only matches DSH-scanned origins', () => {
  const catalog = {
    available: true,
    names: new Map([['docx', [{ name: 'docx', path: '' }]]]),
    paths: new Set(),
  };
  const foreignPath = path.resolve('/skills/workbuddy/docx');
  const foreign = {
    name: 'docx',
    realPath: foreignPath,
    paths: [{ path: foreignPath, realPath: foreignPath }],
    modelInvocable: true,
    userInvocable: true,
    origin: 'workbuddy',
  };
  assert.equal(verdictFor(foreign, catalog).callable, false, 'foreign same-name install stays grey');

  const scannedPath = path.resolve('/skills/agents/docx');
  const scanned = {
    name: 'docx',
    realPath: scannedPath,
    paths: [{ path: scannedPath, realPath: scannedPath }],
    modelInvocable: true,
    userInvocable: true,
    origin: 'agents',
  };
  assert.equal(verdictFor(scanned, catalog).callable, true, 'DSH-scanned skill may match a pathless entry');
});

test('verdict: invocation flags and catalog availability shape the reason', () => {
  const gemPath = path.resolve('/skills/gem');
  const record = {
    name: 'gem',
    realPath: gemPath,
    paths: [{ path: gemPath, realPath: gemPath }],
    modelInvocable: false,
    userInvocable: true,
    origin: 'agents',
  };
  const available = {
    available: true,
    names: new Map([['gem', [{ name: 'gem', path: gemPath }]]]),
    paths: new Set([normalizeKey(gemPath)]),
  };
  const verdict = verdictFor(record, available);
  assert.equal(verdict.callable, true);
  assert.equal(verdict.reasonKey, 'user-only');
  assert.equal(verdict.inCatalog, true);

  const disabled = { ...record, modelInvocable: false, userInvocable: false };
  assert.equal(verdictFor(disabled, available).reasonKey, 'disabled');

  const foreign = { ...record, origin: 'trae' };
  assert.equal(verdictFor(foreign, { available: false, names: new Map(), paths: new Set() }).reasonKey, 'not-dsh-scanned');

  const inferred = verdictFor({ ...record, origin: 'dsh-native' }, { available: false, names: new Map(), paths: new Set() });
  assert.equal(inferred.callable, true);
  assert.equal(inferred.reasonKey, 'user-only-inferred');
});

test('verdict: a unique bundled path matches a DSH-scanned skill by name', () => {
  const dir = path.resolve('/skills/agents/brainstorming');
  const record = {
    name: 'brainstorming',
    realPath: dir,
    paths: [{ path: dir, realPath: dir }],
    modelInvocable: true,
    userInvocable: true,
    origin: 'agents',
  };
  const catalog = {
    available: true,
    names: new Map([['brainstorming', [{ name: 'brainstorming', path: 'C:/profile/node_modules/bundled/brainstorming/SKILL.md' }]]]),
    paths: new Set(),
    pathIndex: new Map(),
  };
  assert.equal(verdictFor(record, catalog).callable, true);
});

test('verdict: a same-named entry under a foreign root never matches the path', () => {
  const dir = path.resolve('/skills/agents/docx');
  const record = {
    name: 'docx',
    realPath: dir,
    paths: [{ path: dir, realPath: dir }],
    modelInvocable: true,
    userInvocable: true,
    origin: 'agents',
  };
  const catalog = {
    available: true,
    names: new Map([['docx', [{ name: 'docx', path: 'C:/Users/x/.workbuddy/skills/docx/SKILL.md' }]]]),
    paths: new Set(),
    pathIndex: new Map(),
  };
  assert.equal(matchCatalog(record, catalog).matched, false, 'the foreign entry is not the same install');
  // The skill still lives in a DSH-scanned root, so the directory decides.
  assert.equal(verdictFor(record, catalog).callable, true);
  assert.equal(verdictFor(record, catalog).reasonKey, 'callable-inferred');
});

test('verdict: DSH-scanned roots stay callable when the live catalog is silent', () => {
  const dir = path.resolve('/skills/agents/brainstorming');
  const base = {
    name: 'brainstorming',
    realPath: dir,
    paths: [{ path: dir, realPath: dir }],
    origin: 'agents',
    modelInvocable: true,
    userInvocable: true,
  };
  const catalog = { available: true, names: new Map(), paths: new Set(), pathIndex: new Map() };

  let verdict = verdictFor(base, catalog);
  assert.equal(verdict.callable, true);
  assert.equal(verdict.reasonKey, 'callable-inferred');
  assert.equal(verdict.inCatalog, false);

  verdict = verdictFor({ ...base, modelInvocable: false }, catalog);
  assert.equal(verdict.callable, true);
  assert.equal(verdict.reasonKey, 'user-only-inferred');

  verdict = verdictFor({ ...base, userInvocable: false }, catalog);
  assert.equal(verdict.callable, true);
  assert.equal(verdict.reasonKey, 'model-only-inferred');

  verdict = verdictFor({ ...base, modelInvocable: false, userInvocable: false }, catalog);
  assert.equal(verdict.callable, false);
  assert.equal(verdict.reasonKey, 'disabled');

  verdict = verdictFor({ ...base, origin: 'trae' }, catalog);
  assert.equal(verdict.callable, false);
  assert.equal(verdict.reasonKey, 'not-in-catalog');
});

test('findProjectRoot: nearest .git ancestor wins, otherwise the directory itself', () => {
  const root = makeTempRoot('projroot');
  const looseRoot = makeTempRoot('nogit');
  try {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    const nested = path.join(root, 'packages', 'app', 'src');
    fs.mkdirSync(nested, { recursive: true });
    assert.equal(normalizeKey(findProjectRoot(nested)), normalizeKey(root));
    assert.equal(normalizeKey(findProjectRoot(root)), normalizeKey(root));

    // A worktree uses a plain `.git` file instead of a directory.
    const worktree = path.join(looseRoot, 'worktree');
    fs.mkdirSync(path.join(worktree, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: C:/repo/.git/worktrees/wt\n', 'utf8');
    assert.equal(normalizeKey(findProjectRoot(path.join(worktree, 'sub'))), normalizeKey(worktree));

    const loose = path.join(looseRoot, 'a', 'b');
    fs.mkdirSync(loose, { recursive: true });
    assert.equal(normalizeKey(findProjectRoot(loose)), normalizeKey(loose));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(looseRoot, { recursive: true, force: true });
  }
});
