import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  addCustomSource,
  configPath,
  emptyConfig,
  normalizeConfig,
  readConfig,
  removeCustomSource,
  writeConfig,
} from '../lib/config.js';

function makeTempRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'skillhub-' + prefix + '-'));
}

test('config: missing file reads as an empty config', () => {
  const home = makeTempRoot('cfg-missing');
  const result = readConfig(home);
  assert.deepEqual(result.config, emptyConfig());
  assert.equal(result.path, configPath(home));
  assert.equal(result.warning, undefined);
});

test('config: broken JSON is reported and treated as empty', () => {
  const home = makeTempRoot('cfg-broken');
  fs.mkdirSync(path.dirname(configPath(home)), { recursive: true });
  fs.writeFileSync(configPath(home), '{oops');
  const result = readConfig(home);
  assert.deepEqual(result.config, emptyConfig());
  assert.ok(result.warning);
});

test('config: write/read round-trips and normalizes entries', () => {
  const home = makeTempRoot('cfg-round');
  writeConfig(home, {
    customSources: [
      { path: 'E:/skills/one', label: 'One' },
      { path: 'E:/skills/two', label: '' },
      'E:/skills/one',
      { path: '' },
    ],
  });
  const { config } = readConfig(home);
  assert.deepEqual(config.customSources, [
    { path: 'E:/skills/one', label: 'One' },
    { path: 'E:/skills/two', label: '自定义目录' },
  ]);
});

test('config: duplicate keys ignore case, separators and trailing slashes', () => {
  const config = normalizeConfig({
    customSources: [
      { path: 'E:\\Skills\\One\\', label: 'A' },
      { path: 'e:/skills/one', label: 'B' },
    ],
  });
  assert.equal(config.customSources.length, 1);
  assert.equal(config.customSources[0].label, 'A');
});

test('config: add source stores it and relabels a duplicate', () => {
  const home = makeTempRoot('cfg-add');
  let config = emptyConfig();
  const first = addCustomSource(home, config, { path: 'E:/skills/a', label: 'A' });
  assert.equal(first.ok, true);
  config = first.config;
  assert.equal(config.customSources.length, 1);

  const again = addCustomSource(home, config, { path: 'e:\\skills\\a', label: 'B' });
  assert.equal(again.ok, true);
  assert.equal(again.config.customSources.length, 1);
  assert.equal(again.config.customSources[0].label, 'B');
  assert.equal(again.entry.label, 'B');
});

test('config: add source rejects empty paths', () => {
  assert.equal(addCustomSource(makeTempRoot('cfg-empty'), emptyConfig(), { path: '   ' }).ok, false);
});

test('config: remove source matches case/separators and reports misses', () => {
  const home = makeTempRoot('cfg-remove');
  const config = { customSources: [{ path: 'E:/skills/a', label: 'A' }, { path: 'E:/skills/b', label: 'B' }] };
  const removed = removeCustomSource(home, config, 'e:\\skills\\A\\');
  assert.equal(removed.ok, true);
  assert.deepEqual(removed.config.customSources.map((item) => item.label), ['B']);
  assert.equal(removeCustomSource(home, removed.config, 'E:/skills/a').ok, false);
});
