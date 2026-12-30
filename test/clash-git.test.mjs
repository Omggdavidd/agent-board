// What `clash` says about random branches, against git really merging one into main and then trying the other. Branches
// are started from each other, merge each other, move files, and are pushed and then amended.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { findClashes } from '../tool/clash.mjs';
import { git, needsNewGit, repo } from './helpers.mjs';

const test = needsNewGit(nodeTest);

const SIZE = 16;

function build(cwd, seed) {
  let x = seed * 7919;
  const pick = (n) => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  const merge = (name) => { if (spawnSync('git', ['merge', '-q', '-m', 'm', name], { cwd }).status) spawnSync('git', ['merge', '--abort'], { cwd }); };
  const files = ['a.txt', 'b.txt', 'c.txt', 'd.txt'];
  for (const file of files) writeFileSync(path.join(cwd, file), Array.from({ length: 24 }, (_, i) => `${file} ${i}\n`).join(''));
  const save = (...how) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-q', '--allow-empty', '-m', 'x', ...how); };
  const change = (who) => {
    const file = path.join(cwd, files[pick(files.length)]), kind = pick(12);
    if (kind === 0 || !existsSync(file)) return writeFileSync(path.join(cwd, `new${pick(3)}.txt`), `${who}\n`);
    if (kind === 1) return rmSync(file);
    if (kind === 2) return renameSync(file, file.replace('.txt', `-${pick(3)}.txt`));
    const lines = readFileSync(file, 'utf8').split('\n');
    lines[pick(8) * 3] = `${who} ${pick(1000)}`;
    writeFileSync(file, lines.join('\n'));
  };
  save();
  const names = [];
  for (let i = 0; i < SIZE; i += 1) {
    git(cwd, 'switch', '-qc', `b${i}`, names.length && pick(3) === 0 ? names[pick(names.length)] : 'main');
    names.push(`b${i}`);
    change(`b${i}`);
    save();
    if (pick(5) === 0) merge(pick(2) ? 'main' : names[pick(names.length)]);
    if (pick(4) === 0) { git(cwd, 'push', '-q', 'origin', `b${i}`); change(`b${i}`); save('--amend'); }
    if (pick(6) === 0) { git(cwd, 'switch', '-q', 'main'); change('main'); save(); }
  }
  for (let n = SIZE; n; n -= 1) {
    const name = names[pick(names.length)];
    git(cwd, 'switch', '-q', name);
    change(`${name} later`);
    save();
    if (pick(4) === 0) merge(names[pick(names.length)]);
  }
  git(cwd, 'push', '-q', 'origin', 'main');
  return names;
}

test('random branches get the answer that git gives', { concurrency: 2 }, async (t) => {
  let clashing = 0;
  await Promise.all([13, 22].map((seed) => t.test(`seed ${seed}`, async () => {
    const { clones: [cwd] } = repo();
    const names = build(cwd, seed);
    const tries = (a, b) => spawnSync('git', ['merge-tree', '--write-tree', a, b], { cwd, encoding: 'utf8' });
    const report = await findClashes({ cwd, known: true, all: true });
    // Branches on the very same commit are compared once, under the first one's name.
    const name = (branch) => report.branches.find((b) => b.also?.includes(branch))?.name ?? branch;
    const ours = new Set(report.clashes.filter((c) => c.kind === 'conflict').map((c) => [c.left.name, c.right.name].sort().join(' ')));
    const alone = new Map(names.map((branch) => [branch, tries('main', branch)]));
    const free = names.filter((branch) => alone.get(branch).status === 0);
    assert.deepEqual(report.mainConflicts.map((b) => b.name).filter((branch) => free.includes(branch)), []);
    for (const first of free) {
      const main = git(cwd, 'commit-tree', alone.get(first).stdout.split('\n')[0], '-p', 'main', '-p', first, '-m', 'merged');
      for (const second of free) {
        if (first === second || git(cwd, 'rev-parse', first) === git(cwd, 'rev-parse', second)) continue;
        const real = tries(main, second).status === 1;
        clashing += real;
        assert.equal(ours.has([name(first), name(second)].sort().join(' ')), real, `${first} into main, then ${second}`);
      }
    }
  })));
  assert.ok(clashing > 40, `only ${clashing} clash, so this tried little`);
});
