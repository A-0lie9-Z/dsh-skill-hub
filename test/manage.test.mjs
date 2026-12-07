// Manage-layer tests: install / transfer / uninstall / restore / purge all run
// against temp directories, so no real skill root is touched.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ManageError,
  emptyTrash,
  installGit,
  installLocal,
  listTrash,
  restoreTrash,
  transferSkill,
  uninstallSkill,
} from '../lib/manage.js';

function skillDir(parent, name, description = 'fixture skill') {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${description}\n---\n\nBody of ${name}.\n`,
    'utf8',
  );
  return dir;
}

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-manage-home-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-manage-project-'));
  const dshRoot = path.join(project, '.dsh', 'skills');
  const agentsRoot = path.join(project, '.agents', 'skills');
  fs.mkdirSync(dshRoot, { recursive: true });
  fs.mkdirSync(agentsRoot, { recursive: true });
  const roots = [
    { root: dshRoot, origin: 'dsh-native', level: 'project' },
    { root: agentsRoot, origin: 'agents', level: 'project' },
  ];
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-manage-src-'));
  return { home, project, dshRoot, agentsRoot, roots, external };
}

test('installLocal copies a skill directory into the chosen root', async () => {
  const { home, dshRoot, roots, external } = setup();
  const source = skillDir(external, 'installed-one');

  const result = await installLocal({ source, targetRoot: dshRoot }, roots, home);

  const dest = path.join(dshRoot, 'installed-one');
  assert.equal(result.entry.path, dest);
  assert.equal(result.entry.name, 'installed-one');
  assert.ok(fs.existsSync(path.join(dest, 'SKILL.md')));
  assert.equal(result.trashed, null);
});

test('installLocal without overwrite refuses an existing target', async () => {
  const { home, dshRoot, roots, external } = setup();
  const source = skillDir(external, 'dup-skill');
  skillDir(dshRoot, 'dup-skill');

  await assert.rejects(
    () => installLocal({ source, targetRoot: dshRoot }, roots, home),
    (error) => error instanceof ManageError && error.status === 409,
  );
});

test('installLocal with overwrite moves the old directory to the trash', async () => {
  const { home, dshRoot, roots, external } = setup();
  const source = skillDir(external, 'new-copy', 'new description');
  const old = skillDir(dshRoot, 'new-copy', 'old description');
  fs.writeFileSync(path.join(old, 'old-marker.txt'), 'old', 'utf8');

  const result = await installLocal({ source, targetRoot: dshRoot, overwrite: true }, roots, home);

  assert.ok(result.trashed && result.trashed.id);
  assert.ok(!fs.existsSync(path.join(dshRoot, 'new-copy', 'old-marker.txt')));
  const trash = await listTrash(home);
  assert.equal(trash.entries.length, 1);
  assert.equal(trash.entries[0].name, 'new-copy');
});

test('installLocal rejects a target root outside the scanned roots', async () => {
  const { home, roots, external } = setup();
  const source = skillDir(external, 'stray');
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-hub-manage-outside-'));

  await assert.rejects(
    () => installLocal({ source, targetRoot: outside }, roots, home),
    (error) => error instanceof ManageError && error.status === 400,
  );
});

test('installLocal rejects a source without SKILL.md', async () => {
  const { home, dshRoot, roots, external } = setup();
  const source = path.join(external, 'no-skill-file');
  fs.mkdirSync(source, { recursive: true });

  await assert.rejects(
    () => installLocal({ source, targetRoot: dshRoot }, roots, home),
    (error) => error instanceof ManageError && error.status === 400,
  );
});

test('installLocal sanitizes a traversal-shaped directory name', async () => {
  const { home, dshRoot, roots, external } = setup();
  const source = skillDir(external, 'renamed-source');

  const result = await installLocal(
    { source, targetRoot: dshRoot, name: '..\\..\\escape' },
    roots,
    home,
  );

  const rel = path.relative(dshRoot, result.entry.path);
  assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  assert.ok(fs.existsSync(result.entry.path));
});

test('transferSkill copies without touching the source', async () => {
  const { home, dshRoot, agentsRoot, roots } = setup();
  skillDir(dshRoot, 'shared-skill');

  const result = await transferSkill(
    { path: path.join(dshRoot, 'shared-skill'), targetRoot: agentsRoot, mode: 'copy' },
    roots,
    home,
  );

  assert.ok(fs.existsSync(path.join(dshRoot, 'shared-skill')));
  assert.ok(fs.existsSync(path.join(agentsRoot, 'shared-skill')));
  assert.equal(result.entry.origin, 'agents');
});

test('transferSkill refuses a move into the same root', async () => {
  const { home, dshRoot, roots } = setup();
  skillDir(dshRoot, 'same-root');

  await assert.rejects(
    () =>
      transferSkill(
        { path: path.join(dshRoot, 'same-root'), targetRoot: dshRoot, mode: 'move' },
        roots,
        home,
      ),
    (error) => error instanceof ManageError && error.status === 400,
  );
});

test('uninstall moves a skill to trash and restore brings it back', async () => {
  const { home, dshRoot, roots } = setup();
  const dir = skillDir(dshRoot, 'restore-me');
  fs.writeFileSync(path.join(dir, 'marker.txt'), 'keep', 'utf8');

  await uninstallSkill({ path: dir }, roots, home);
  assert.ok(!fs.existsSync(dir));
  const trash = await listTrash(home);
  assert.equal(trash.entries.length, 1);

  const restored = await restoreTrash(home, trash.entries[0].id);
  assert.equal(restored.restoredTo, dir);
  assert.ok(fs.existsSync(path.join(dir, 'marker.txt')));
  assert.equal((await listTrash(home)).entries.length, 0);
});

test('restore refuses to overwrite a re-created original path', async () => {
  const { home, dshRoot, roots } = setup();
  const dir = skillDir(dshRoot, 'conflict');
  await uninstallSkill({ path: dir }, roots, home);
  skillDir(dshRoot, 'conflict');

  const trash = await listTrash(home);
  await assert.rejects(
    () => restoreTrash(home, trash.entries[0].id),
    (error) => error instanceof ManageError && error.status === 409,
  );
});

test('emptyTrash requires explicit confirmation', async () => {
  const { home, dshRoot, roots } = setup();
  await uninstallSkill({ path: skillDir(dshRoot, 'purge-me') }, roots, home);

  await assert.rejects(
    () => emptyTrash(home, false),
    (error) => error instanceof ManageError && error.status === 400,
  );
  const result = await emptyTrash(home, true);
  assert.equal(result.removed, 1);
  assert.equal((await listTrash(home)).entries.length, 0);
});

test('uninstall of a symlinked skill removes only the link', async () => {
  const { home, agentsRoot, roots, external } = setup();
  const target = skillDir(external, 'linked-skill');
  const link = path.join(agentsRoot, 'linked-skill');
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');

  const result = await uninstallSkill({ path: link }, roots, home);

  assert.equal(result.trashed.isLink, true);
  assert.ok(!fs.existsSync(link));
  assert.ok(fs.existsSync(path.join(target, 'SKILL.md')));
});

test('installGit validates the URL before touching the network', async () => {
  const { home, dshRoot, roots } = setup();
  await assert.rejects(
    () => installGit({ gitUrl: 'http://insecure.example/repo.git', targetRoot: dshRoot }, roots, home),
    (error) => error instanceof ManageError && error.status === 400,
  );
  await assert.rejects(
    () => installGit({ gitUrl: 'not-a-url', targetRoot: dshRoot }, roots, home),
    (error) => error instanceof ManageError && error.status === 400,
  );
});
