// Live, read-only audit of the skill directories on this machine.
// Usage: node test/live-scan.mjs [projectDir ...]
// Prints every discovered skill (deduplicated by real path), grouped by
// discovery root, plus symlink aliases and the invocation flags.

import path from 'node:path';
import os from 'node:os';

import { scanSkills, summarize, normalizeKey } from '../lib/scan.js';

const projectDirs = process.argv.slice(2).map((dir) => path.resolve(dir));
if (projectDirs.length === 0) projectDirs.push(process.cwd());

const home = os.homedir();
const started = Date.now();
const inventory = scanSkills({ projectDirs, home, customDirs: [] });
const durationMs = Date.now() - started;
const stats = summarize(inventory.skills);

const aliasCount = inventory.skills.reduce((total, skill) => total + Math.max(0, skill.paths.length - 1), 0);

console.log(`Skill Hub live scan`);
console.log(`  home        ${home}`);
console.log(`  projects    ${projectDirs.join(', ')}`);
console.log(`  duration    ${durationMs} ms`);
console.log(`  skills      ${inventory.skills.length} (${aliasCount} extra aliases)`);
console.log(`  by origin   ${JSON.stringify(stats.origins)}`);
console.log(`  by level    ${JSON.stringify(stats.levels)}`);
console.log(`  callable    model=${stats.modelInvocable} user=${stats.userInvocable} bothOff=${stats.disabled}`);
console.log('');

const roots = inventory.roots;
for (const root of roots) {
  const own = inventory.skills.filter((skill) =>
    skill.paths.some((entry) => normalizeKey(entry.root) === normalizeKey(root.root)),
  );
  console.log(`[${root.exists ? 'found' : 'empty'}] ${root.origin}/${root.level}  ${root.root}  (${own.length} skill${own.length === 1 ? '' : 's'})`);
}

console.log('');
for (const skill of [...inventory.skills].sort((a, b) => a.name.localeCompare(b.name))) {
  const flags = [skill.modelInvocable ? 'model' : null, skill.userInvocable ? 'user' : 'user-off']
    .filter(Boolean)
    .join('+');
  const aliases = skill.paths.length > 1 ? ` aliases=${skill.paths.length}` : '';
  console.log(
    `- ${skill.name} [${skill.origin}/${skill.level}] ${flags}${aliases}\n    ${skill.realPath}` +
      (skill.description ? `\n    ${skill.description.slice(0, 90)}` : ''),
  );
}

if (inventory.warnings.length > 0) {
  console.log('\nwarnings:');
  for (const warning of inventory.warnings) console.log(`  ! ${warning}`);
}

const expectedDirs = [
  ['.dsh/skills', path.join(home, '.dsh', 'skills')],
  ['.agents/skills', path.join(home, '.agents', 'skills')],
  ['.trae/skills', path.join(home, '.trae', 'skills')],
  ['.workbuddy/skills', path.join(home, '.workbuddy', 'skills')],
];
console.log('\nDSH-visible roots:');
for (const [label, dir] of expectedDirs) {
  const found = inventory.skills.some((skill) => skill.paths.some((entry) => normalizeKey(entry.root) === normalizeKey(dir)));
  console.log(`  ${label.padEnd(18)} ${found ? 'has skills' : 'no skills found'}`);
}
