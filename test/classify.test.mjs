import test from 'node:test';
import assert from 'node:assert/strict';

import { classifySkill, TAXONOMY } from '../lib/classify.js';

test('taxonomy: dev/doc/data/slides/network/browser/test/design/memory/office/other', () => {
  assert.deepEqual(
    TAXONOMY.map((entry) => entry.key),
    ['dev', 'docs', 'data', 'slides', 'network', 'browser', 'test', 'design', 'memory', 'office', 'other'],
  );
});

test('classify: frontmatter category wins and is marked as frontmatter', () => {
  const result = classifySkill({
    name: 'anything',
    description: 'unrelated words',
    category: '网络运维',
  });
  assert.equal(result.typeKey, 'network');
  assert.equal(result.typeLabel, '网络运维');
  assert.equal(result.typeSource, 'frontmatter');
});

test('classify: tags map to the right bucket', () => {
  assert.equal(classifySkill({ name: 'x', tags: ['browser', 'playwright'] }).typeKey, 'browser');
  assert.equal(classifySkill({ name: 'x', tags: ['xlsx', 'spreadsheet'] }).typeKey, 'data');
  assert.equal(classifySkill({ name: 'x', tags: ['memory', 'recall'] }).typeKey, 'memory');
});

test('classify: name/description heuristics when frontmatter is absent', () => {
  assert.equal(classifySkill({ name: 'docx', description: 'create Word documents' }).typeKey, 'docs');
  assert.equal(classifySkill({ name: 'network-command-kb', description: '交换机与路由命令知识库' }).typeKey, 'network');
  assert.equal(classifySkill({ name: 'pptx-deck' }).typeKey, 'slides');
  assert.equal(classifySkill({ name: 'seo-audit', description: 'review and test pages' }).typeKey, 'test');
  assert.equal(classifySkill({ name: 'ui-ux-pro-max', description: 'design system' }).typeKey, 'design');
  assert.equal(classifySkill({ name: 'office-docx' }).typeKey, 'docs');
});

test('classify: short ascii keywords do not match inside other words', () => {
  // "ui" must not match "build"; the description carries no real signal here.
  assert.equal(classifySkill({ name: 'build-tools', description: 'helper' }).typeKey, 'other');
});

test('classify: unknown or empty input falls back to other', () => {
  const empty = classifySkill({});
  assert.equal(empty.typeKey, 'other');
  assert.equal(empty.typeSource, 'fallback');
  const unknown = classifySkill({ name: 'zzz', description: 'qqq', category: 'nonsense' });
  assert.deepEqual(unknown, { typeKey: 'other', typeLabel: '其他', typeSource: 'fallback' });
});

test('taxonomy entries each carry a six-digit hex tone', () => {
  for (const entry of TAXONOMY) {
    assert.match(entry.tone, /^#[0-9a-f]{6}$/i);
  }
  assert.equal(new Set(TAXONOMY.map((entry) => entry.tone)).size, TAXONOMY.length);
});
