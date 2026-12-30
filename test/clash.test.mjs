import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { performance } from 'node:perf_hooks';
import { canCompare, clashLines, findClashes, lookForClashes } from '../tool/clash.mjs';
import { NAMES, REAL_GIT, STAND_IN, exec, git, repo, team, needsNewGit } from './helpers.mjs';

const test = needsNewGit(nodeTest);

function write(cwd, file, text) {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), text);
}
function commit(cwd, file, text) {
  write(cwd, file, text);
  git(cwd, 'add', '--', file);
  git(cwd, 'commit', '-qm', 'change');
  return git(cwd, 'rev-parse', 'HEAD');
}
function fork(cwd, name, file, text) {
  git(cwd, 'switch', '-qc', name, 'origin/main');
  return commit(cwd, file, text);
}
const scan = (cwd, options = {}) => findClashes({ cwd, known: true, ...options });
const conflicts = (report) => report.clashes.filter((row) => row.kind === 'conflict');
function shim(dir, body) {
  const bin = path.join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'git'), `#!${process.execPath}\nimport { spawnSync } from 'node:child_process';\nimport { appendFileSync } from 'node:fs';\nconst args = process.argv.slice(2);\n${body}\nconst r = spawnSync(${JSON.stringify(REAL_GIT)}, args, { stdio: 'inherit' });\nprocess.exit(r.status ?? 1);\n`, { mode: 0o755 });
  // Extensionless Node programs need a nearby package type on older Node 22 releases.
  writeFileSync(path.join(bin, 'package.json'), '{"type":"module"}');
  return `${bin}${path.delimiter}${process.env.PATH}`;
}
async function withPath(value, run) {
  const saved = process.env.PATH;
  process.env.PATH = value;
  try { return await run(); } finally { process.env.PATH = saved; }
}
function unchanged(cwd) {
  return {
    head: git(cwd, 'rev-parse', 'HEAD'), refs: git(cwd, 'show-ref'),
    index: readFileSync(path.join(cwd, '.git/index')).toString('hex'),
    status: git(cwd, 'status', '--porcelain=v1', '-z'),
  };
}

test('old branches conflicting with main are not blamed on this checkout', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'old', 'readme.txt', 'old work\n');
  git(cwd, 'switch', 'main');
  commit(cwd, 'readme.txt', 'new main\n');
  git(cwd, 'push', '-q', 'origin', 'main');
  fork(cwd, 'ours', 'own.txt', 'our work\n');
  const report = await scan(cwd);
  assert.equal(conflicts(report).length, 0);
  assert.ok(report.mainConflicts.some((branch) => branch.branch === 'old'));
  assert.doesNotMatch(clashLines(report).join('\n'), /Conflict:.*old/);
});

test('the current branch conflicting with main is said first', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'ours', 'readme.txt', 'our work\n');
  git(cwd, 'switch', 'main');
  commit(cwd, 'readme.txt', 'new main\n');
  git(cwd, 'push', '-q', 'origin', 'main');
  git(cwd, 'switch', 'ours');
  const report = await scan(cwd);
  assert.ok(report.mainConflicts.some((branch) => branch.branch === 'ours'));
  assert.match(clashLines(report)[0], /main/i);
});

test('squash merged branches are left out', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'squashed', 'readme.txt', 'landed\n');
  git(cwd, 'switch', 'main');
  git(cwd, 'merge', '--squash', 'squashed');
  git(cwd, 'commit', '-qm', 'squash');
  commit(cwd, 'later.txt', 'later\n');
  git(cwd, 'push', '-q', 'origin', 'main');
  fork(cwd, 'ours', 'readme.txt', 'new work\n');
  const report = await scan(cwd);
  assert.equal(report.clashes.length, 0);
  assert.ok(!report.branches.some((branch) => branch.branch === 'squashed'));
});

test('real clashes carry author and exact board task and worker', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const board = { events: [
    { task: 'wrong', where: 'prefix-theirs', who: { person: 'Wrong' } },
    { task: 'work', where: 'theirs@abcdef1234', who: { person: 'Sam', agent: 'Claude', worker: '2' } },
  ] };
  const report = await scan(cwd, { board });
  assert.equal(conflicts(report).length, 1);
  assert.equal(report.clashes[0].right.branch, 'theirs');
  assert.equal(report.clashes[0].right.author, 'Alex');
  assert.deepEqual(report.clashes[0].files, ['readme.txt']);
  assert.deepEqual(report.clashes[0].right.tasks, [{ task: 'work', worker: 'Sam/Claude#2' }]);
});

test('a note from the form still says whose branch it is', async () => {
  const { clones: [cwd, sam] } = await team();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  git(cwd, 'push', '-q', 'origin', 'theirs');
  const claimed = await exec(cwd, ['claim', 'api/one']);
  assert.equal(claimed.code, 0, claimed.err);
  const form = (await exec(cwd, ['form', 'api/one'])).out;
  assert.match(form, /theirs@[0-9a-f]{10}\nFiles: readme\.txt$/);
  const note = await exec(cwd, ['note', 'api/one', '--form', '-'], { input: form.replaceAll('(fill in)', 'x') });
  assert.equal(note.code, 0, note.err);
  fork(sam, 'ours', 'readme.txt', 'ours\n');
  await exec(sam, ['status']); // clash goes by the board this clone last saw
  const { out } = await exec(sam, ['clash', '--json']);
  assert.deepEqual(JSON.parse(out).clashes[0].right.tasks.map(({ task }) => task), ['api/one'], out);
});

test('dirty staged, unstaged, untracked and deleted files leave no index or ref changes', async () => {
  const { clones: [cwd] } = repo();
  commit(cwd, 'deleted.txt', 'base\n');
  git(cwd, 'push', '-q', 'origin', 'main');
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  commit(cwd, 'new.txt', 'their new\n');
  commit(cwd, 'deleted.txt', 'their edit\n');
  git(cwd, 'switch', '-qc', 'ours', 'origin/main');
  write(cwd, 'readme.txt', 'staged\n');
  git(cwd, 'add', 'readme.txt');
  write(cwd, 'readme.txt', 'unstaged\n');
  write(cwd, 'new.txt', 'our new\n');
  rmSync(path.join(cwd, 'deleted.txt'));
  const before = unchanged(cwd);
  assert.deepEqual(conflicts(await scan(cwd))[0].files.sort(), ['deleted.txt', 'new.txt', 'readme.txt']);
  assert.deepEqual(unchanged(cwd), before);
  assert.equal(readdirSync(path.join(cwd, '.git')).some((name) => name.startsWith('agent-board-clash-')), false);
});

test('Git process count stays constant as branch count grows', { skip: STAND_IN }, async (t) => {
  const counts = [];
  for (const count of [5, 30]) {
    const { dir, clones: [cwd] } = repo();
    for (let i = 0; i < count; i += 1) fork(cwd, `branch-${i}`, `file-${i}`, `${i}\n`);
    fork(cwd, 'ours', 'own.txt', 'own\n');
    const calls = path.join(dir, 'calls');
    const envPath = shim(dir, `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');`);
    const started = performance.now();
    const report = await withPath(envPath, () => scan(cwd, { all: true }));
    assert.equal(report.clashes.length, 0);
    const asked = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(asked.filter((args) => args.includes('for-each-ref')).length, 1);
    assert.ok(asked.find((args) => args.includes('for-each-ref')).some((arg) => arg.startsWith('--no-merged')));
    counts.push(asked.length);
    t.diagnostic(`${count} branches: ${asked.length} Git processes, ${Math.round(performance.now() - started)} ms including test shim`);
  }
  assert.equal(counts[1], counts[0]);
});

test('cached branch notes are used and damaged notes are rebuilt', { skip: STAND_IN }, async () => {
  const { dir, clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const calls = path.join(dir, 'calls');
  const envPath = shim(dir, `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');`);
  const run = () => withPath(envPath, () => scan(cwd));
  const first = await run();
  const cold = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  writeFileSync(calls, '');
  assert.deepEqual((await run()).clashes, first.clashes);
  const warm = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(warm.length < cold.length);
  assert.equal(warm.filter((args) => args.includes('diff-tree')).length, 0);
  const notes = path.join(cwd, '.git/agent-board');
  for (const file of readdirSync(notes)) if (file.includes('clash') && file.endsWith('.json')) writeFileSync(path.join(notes, file), '{broken');
  writeFileSync(calls, '');
  assert.deepEqual((await run()).clashes, first.clashes);
  const rebuilt = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(rebuilt.some((args) => args.includes('diff-tree')));
});

test('known never fetches; normal clash fetches exactly once and records age', { skip: STAND_IN }, async () => {
  const { dir, clones: [cwd, other] } = repo();
  fork(other, 'remote-work', 'readme.txt', 'theirs\n');
  git(other, 'push', '-q', 'origin', 'remote-work');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const calls = path.join(dir, 'calls');
  const envPath = shim(dir, `appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');`);
  assert.equal((await scan(cwd)).clashes.length, 0);
  const fresh = await withPath(envPath, () => findClashes({ cwd }));
  assert.equal(conflicts(fresh).length, 1);
  assert.ok(fresh.ageMs < 5000);
  assert.equal(conflicts(await withPath(envPath, () => scan(cwd))).length, 1);
  const asked = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(asked.filter((args) => args.includes('fetch')).length, 1);
});

test('clean shared-file edits get one count line, and lock files stay out of real file warnings', async () => {
  const { clones: [cwd] } = repo();
  const base = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join('');
  commit(cwd, 'readme.txt', base);
  commit(cwd, 'pnpm-lock.yaml', base);
  git(cwd, 'push', '-q', 'origin', 'main');
  fork(cwd, 'clean-a', 'readme.txt', base.replace('line 28', 'a'));
  fork(cwd, 'clean-b', 'readme.txt', base.replace('line 27', 'b'));
  fork(cwd, 'conflict', 'readme.txt', base.replace('line 0', 'them'));
  commit(cwd, 'pnpm-lock.yaml', 'them\n');
  fork(cwd, 'ours', 'readme.txt', base.replace('line 0', 'us'));
  commit(cwd, 'pnpm-lock.yaml', 'us\n');
  const report = await scan(cwd);
  const text = clashLines(report).join('\n');
  assert.doesNotMatch(text, /pnpm-lock/);
  assert.doesNotMatch(text, /clean-a|clean-b/);
  assert.match(text, /2.*(?:clean|same|touch)/i);
});

test('all gives hotspots, busy branches and branches that can merge first', async () => {
  const { clones: [cwd] } = repo();
  for (const name of ['a', 'b', 'c']) fork(cwd, name, 'readme.txt', `${name}\n`);
  fork(cwd, 'safe', 'safe.txt', 'safe\n');
  git(cwd, 'switch', 'main');
  const report = await scan(cwd, { all: true });
  assert.equal(conflicts(report).length, 3);
  const text = clashLines(report).join('\n');
  assert.match(text, /readme.txt.*3 branches/);
  assert.match(text, /safe/);
});

test('names are quoted; board refs and origin HEAD are excluded; missing main is one line', { skip: NAMES }, async () => {
  const { clones: [cwd] } = repo();
  const file = '-name\nwith\tcontrols.txt';
  git(cwd, 'config', 'user.name', 'Alex\u001b[31mRED\u001b[0m');
  const oid = fork(cwd, '"theirs"', file, 'theirs\n');
  git(cwd, 'update-ref', 'refs/heads/agent-board', oid);
  git(cwd, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  fork(cwd, 'ours', file, 'ours\n');
  const report = await scan(cwd);
  assert.equal(conflicts(report).length, 1);
  const text = clashLines(report).join('\n');
  assert.match(text, /"'theirs'"/);
  assert.match(text, /"AlexRED"/);
  assert.doesNotMatch(text, /\u001b|\t/);
  const missing = await scan(cwd, { main: 'does-not-exist' });
  assert.equal(clashLines(missing).length, 1);
  assert.match(clashLines(missing)[0], /main|branch/i);
  assert.equal(clashLines(await scan(cwd, { remote: '.' })).length >= 1, true);
});

test('done warns while it pushes, and never waits long for the warning', { skip: STAND_IN }, async () => {
  const { dir, clones: [cwd] } = await team();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  await scan(cwd);
  const warned = lookForClashes({ root: cwd, remote: 'origin' }, { commit: git(cwd, 'rev-parse', 'HEAD'), patience: 20_000 });
  let said = '';
  await warned.tell((text) => { said += text; });
  assert.match(said, /^Clash with "theirs"/);
  // A git that hangs must not hold up the person or agent who finished.
  const envPath = shim(dir, `if (args.includes('for-each-ref')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);`);
  const slow = await withPath(envPath, async () => lookForClashes({ root: cwd, remote: 'origin' }, { commit: git(cwd, 'rev-parse', 'HEAD'), patience: 100 }));
  const start = performance.now();
  await slow.tell((text) => assert.fail(`said ${text}`));
  assert.ok(performance.now() - start < 1000);
  process.env.AGENT_BOARD_CLASH = 'off';
  try { await lookForClashes({ root: cwd, remote: 'origin' }, { commit: git(cwd, 'rev-parse', 'HEAD') }).tell((text) => assert.fail(`said ${text}`)); }
  finally { delete process.env.AGENT_BOARD_CLASH; }
});

test('CLI JSON preserves all clashes and returns zero; known works without remote access', async () => {
  const { clones: [cwd] } = await team();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  git(cwd, 'remote', 'set-url', 'origin', '/no/such/remote');
  const known = await exec(cwd, ['clash', '--known', '--json']);
  assert.equal(known.code, 0, known.err);
  assert.equal(JSON.parse(known.out).clashes[0].kind, 'conflict');
  assert.equal((await exec(cwd, ['clash'])).code, 1);
});

test('thirty conflicting branches use four pair batches and warm done stays bounded', { skip: STAND_IN }, async (t) => {
  const { dir, clones: [cwd] } = repo();
  for (let i = 0; i < 30; i += 1) fork(cwd, `branch-${i}`, 'readme.txt', `${i}\n`);
  const started = performance.now();
  const report = await scan(cwd, { all: true });
  assert.equal(conflicts(report).length, 435);
  const elapsed = performance.now() - started;
  t.diagnostic(`30 conflicting branches, 435 pairs: ${Math.round(elapsed)} ms`);
  // Other agents and the full suite share the CPU; measure the idle target separately.
  assert.ok(elapsed < 10000);
  const calls = path.join(dir, 'calls');
  const envPath = shim(dir, `if (args.includes('merge-tree')) appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');`);
  assert.equal(conflicts(await withPath(envPath, () => scan(cwd, { all: true }))).length, 435);
  assert.equal(existsSync(calls), false, 'pairs that were compared before are not compared again');
});

nodeTest('old Git says conflicts are unknown instead of claiming an exact comparison', { skip: STAND_IN }, async () => {
  const { dir, clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const envPath = shim(dir, `if (args.includes('--version')) { console.log('git version 2.44.0'); process.exit(0); }\nif (args.includes('merge-tree')) process.exit(99);`);
  const report = await withPath(envPath, () => scan(cwd));
  assert.equal(report.exact, false);
  assert.match(clashLines(report).join('\n'), /unknown|newer/i);
  assert.deepEqual(clashLines(report, { brief: true }), []);
  // `done` looks without a word, so doctor is where someone finds out why it never warns.
  assert.deepEqual(['git version 2.39.5 (Apple Git-154)', 'git version 2.44.0', 'git version 2.45.1.windows.1', 'git version 3.0.0', ''].map(canCompare), [false, false, true, true, false]);
});

test('stale remote tips and the board branch are not active', async () => {
  const { clones: [cwd] } = repo();
  const tip = fork(cwd, 'old', 'readme.txt', 'old\n');
  const tree = git(cwd, 'rev-parse', `${tip}^{tree}`);
  const parent = git(cwd, 'rev-parse', 'origin/main');
  const oid = execFileSync(REAL_GIT, ['commit-tree', tree, '-p', parent, '-m', 'old'], { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z' } }).trim();
  git(cwd, 'update-ref', 'refs/heads/old', oid);
  git(cwd, 'update-ref', 'refs/remotes/origin/stale', oid);
  git(cwd, 'update-ref', 'refs/remotes/origin/agent-board', tip);
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  assert.equal((await scan(cwd)).clashes.length, 0);
});

test('an unrelated orphan history does not stop the batched source comparison', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  git(cwd, 'checkout', '-q', '--orphan', 'site');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'separate site history');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const report = await scan(cwd);
  assert.equal(conflicts(report).length, 1);
  assert.equal(report.clashes[0].right.branch, 'theirs');
  assert.ok(!report.branches.some((branch) => branch.branch === 'site'));
});

test('renamed paths and file/directory conflicts are real clashes', async () => {
  const { clones: [cwd] } = repo();
  git(cwd, 'switch', '-qc', 'rename');
  git(cwd, 'mv', 'readme.txt', 'moved.txt');
  git(cwd, 'commit', '-qm', 'move');
  git(cwd, 'switch', '-qc', 'delete', 'origin/main');
  git(cwd, 'rm', 'readme.txt');
  git(cwd, 'commit', '-qm', 'delete');
  assert.equal(conflicts(await scan(cwd)).length, 1);
  const { clones: [other] } = repo();
  fork(other, 'file', 'x', 'file\n');
  fork(other, 'directory', 'x/y', 'child\n');
  assert.equal(conflicts(await scan(other)).length, 1);
});

test('what was remembered is not used after main moves', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'same words\n');
  fork(cwd, 'ours', 'readme.txt', 'other words\n');
  assert.equal(conflicts(await scan(cwd)).length, 1);
  // Main takes their change, so only our own branch still has a problem, and it's with main.
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'theirs');
  const after = await scan(cwd);
  assert.equal(conflicts(after).length, 0, 'their branch is in main now');
  assert.match(clashLines(after)[0], /^Your branch conflicts with main/);
});

const said = (report, options) => clashLines(report, options).join('\n');
/** One change to main by someone else, after the branches here were started. */
function mainMoves(cwd, file, text) {
  git(cwd, 'switch', '-q', 'main');
  if (text === null) { git(cwd, 'rm', '-q', file); git(cwd, 'commit', '-qm', 'gone'); } else commit(cwd, file, text);
  git(cwd, 'push', '-q', 'origin', 'main');
}

test('a clash with main that leaves main\'s own file in place is still said', async () => {
  const { clones: [cwd] } = repo();
  git(cwd, 'switch', '-qc', 'gone', 'origin/main');
  git(cwd, 'rm', '-q', 'readme.txt');
  git(cwd, 'commit', '-qm', 'gone');
  fork(cwd, 'picture', 'photo.png', 'a\0b');
  mainMoves(cwd, 'readme.txt', 'edited in main\n');
  mainMoves(cwd, 'photo.png', 'c\0d');
  git(cwd, 'switch', '-q', 'gone');
  assert.match(said(await scan(cwd)), /^Your branch conflicts with main: "readme.txt"/);
  git(cwd, 'switch', '-q', 'picture');
  assert.match(said(await scan(cwd)), /^Your branch conflicts with main: "photo.png"/);
  assert.match(said(await scan(cwd, { all: true })), /need main merged in \(2\)/);
});

test('a clone with part of the history says it cannot tell, and never "no clashes"', async () => {
  const { dir, remote, clones: [cwd] } = repo();
  for (const name of ['theirs', 'ours']) { fork(cwd, name, 'readme.txt', `${name}\n`); commit(cwd, 'more.txt', `${name}\n`); }
  mainMoves(cwd, 'main.txt', 'main\n');
  git(cwd, 'push', '-q', 'origin', 'theirs', 'ours');
  git(dir, 'clone', '-q', '--depth=1', '--no-single-branch', `file://${remote}`, 'part');
  git(path.join(dir, 'part'), 'switch', '-q', 'ours');
  const report = await scan(path.join(dir, 'part'));
  assert.equal(report.exact, false);
  assert.match(said(report), /only part of the history.*--unshallow/);
});

test('a file named like the inside of git output hides nothing', { skip: NAMES }, async () => {
  const { clones: [cwd] } = repo();
  git(cwd, 'switch', '-qc', 'theirs', 'origin/main');
  for (const name of ['0.txt', `${'a'.repeat(40)} ${'b'.repeat(40)}\nfake.txt`, 'z.txt']) commit(cwd, name, 'theirs\n');
  fork(cwd, 'ours', 'z.txt', 'ours\n');
  assert.match(said(await scan(cwd)), /^Clash with "theirs".*"z.txt"/);
});

test('one branch is one branch: its pushed copy, a second name for it, and an amended commit', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'ours', 'readme.txt', 'one\n');
  git(cwd, 'push', '-q', 'origin', 'ours');
  write(cwd, 'readme.txt', 'two\n');
  assert.equal((await scan(cwd)).clashes.length, 0, 'not committed yet');
  git(cwd, 'commit', '-qa', '--amend', '-m', 'again');
  assert.equal((await scan(cwd)).clashes.length, 0, 'amended');
  assert.deepEqual((await scan(cwd, { all: true })).branches.map((b) => b.name), ['ours']);
  // Someone else's branch: the copy with the newest work counts.
  fork(cwd, 'theirs', 'other.txt', 'harmless\n');
  const later = Math.floor(Date.now() / 1000) + 60;
  const tree = git(cwd, 'rev-parse', `${fork(cwd, 'draft', 'readme.txt', 'theirs\n')}^{tree}`);
  const newer = execFileSync('git', ['commit-tree', tree, '-p', 'origin/main', '-m', 'newer'], { cwd, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: `${later} +0000` } }).trim();
  git(cwd, 'update-ref', 'refs/remotes/origin/theirs', newer);
  git(cwd, 'switch', '-q', 'ours');
  git(cwd, 'branch', '-qD', 'draft');
  assert.equal((await scan(cwd)).clashes.length, 1);
});

test('a branch started from another one is compared from where they split', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'first', 'readme.txt', 'one\n');
  git(cwd, 'switch', '-qc', 'second');
  commit(cwd, 'readme.txt', 'two\n');
  assert.equal(conflicts(await scan(cwd)).length, 0, 'it already holds the other one');
  // The first goes on, in the file the second left alone since: git would merge that without a question.
  git(cwd, 'switch', '-qc', 'third', 'first');
  commit(cwd, 'other.txt', 'third\n');
  git(cwd, 'switch', '-q', 'first');
  commit(cwd, 'readme.txt', 'one, better\n');
  let report = await scan(cwd, { all: true });
  const met = () => conflicts(report).map((c) => [c.left.name, c.right.name].sort().join(' '));
  assert.deepEqual(met(), ['first second'], 'both changed the same line after the split');
  report = await scan(cwd, { all: true });
  assert.deepEqual(met(), ['first second'], 'the same from the notes');
});

test('an answer for one pair is not used for another with the same files', async () => {
  const { clones: [cwd] } = repo();
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const other = (at) => `${lines.map((line, i) => (i === at ? `changed ${i}` : line)).join('\n')}\n`;
  mainMoves(cwd, 'other.txt', other(-1));
  git(cwd, 'switch', '-qc', 'x', 'origin/main');
  write(cwd, 'other.txt', other(0));
  commit(cwd, 'readme.txt', 'x\n');
  git(cwd, 'commit', '-qam', 'both');
  mainMoves(cwd, 'readme.txt', 'main\n');
  const { tree } = (await scan(cwd, { all: true })).branches.find((b) => b.name === 'x');
  git(cwd, 'branch', 'y', git(cwd, 'commit-tree', tree, '-p', 'origin/main', '-m', 'y'));
  fork(cwd, 'z', 'readme.txt', 'z\n');
  await scan(cwd, { all: true });
  git(cwd, 'switch', '-q', 'y');
  const pair = (await scan(cwd)).clashes.find((c) => c.right.name === 'z');
  assert.deepEqual([pair.kind, pair.files], ['conflict', ['readme.txt']]);
});

test('half a merge goes by the last commit, and a settled one by its files', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  mainMoves(cwd, 'readme.txt', 'main\n');
  git(cwd, 'switch', '-q', 'ours');
  assert.throws(() => git(cwd, 'merge', 'origin/main'));
  const before = unchanged(cwd);
  let text = said(await scan(cwd));
  assert.match(text, /^A merge here has conflicts left, so this goes by your last commit\.\nYour branch conflicts with main/);
  assert.deepEqual(unchanged(cwd), before);
  write(cwd, 'readme.txt', 'both\n');
  git(cwd, 'add', 'readme.txt');
  text = said(await scan(cwd));
  assert.match(text, /^No clashes/);
});

test('done is judged by the commit it names, and one that is refused does not wait', { skip: STAND_IN }, async () => {
  const { dir, clones: [cwd] } = await team();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  fork(cwd, 'clean', 'clean.txt', 'clean\n');
  fork(cwd, 'ours', 'own.txt', 'ours\n');
  await scan(cwd);
  write(cwd, 'readme.txt', 'not committed\n');
  assert.equal((await scan(cwd)).clashes.length, 1, 'a look by hand counts what is not committed');
  assert.equal((await scan(cwd, { commit: git(cwd, 'rev-parse', 'HEAD') })).clashes.length, 0);
  assert.equal((await scan(cwd, { commit: git(cwd, 'rev-parse', 'theirs'), where: 'theirs' })).clashes.length, 0, 'not with itself');
  const env = { AGENT_BOARD_CLASH: undefined, PATH: shim(dir, `if (args.includes('--no-merged')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000);`) };
  const start = performance.now();
  const refused = await exec(cwd, ['done', 'nobody/has-it', 'x', '--proof', 'y', '--where', 'clean'], { env });
  assert.equal(refused.code, 2, refused.err);
  assert.ok(performance.now() - start < 5000, 'refused at once');
});

test('looking twice at the same uncommitted work compares it once, and old leftovers go', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'theirs', 'readme.txt', 'theirs\n');
  git(cwd, 'switch', '-qc', 'ours', 'origin/main');
  write(cwd, 'readme.txt', 'ours\n');
  const left = path.join(cwd, '.git/agent-board-clash-dead');
  mkdirSync(left);
  utimesSync(left, 1, 1);
  const first = await scan(cwd);
  assert.equal(existsSync(left), false);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await scan(cwd)).clashes[0].left.oid, first.clashes[0].left.oid);
  // A repository made inside this one has nothing git can add yet.
  git(cwd, 'init', '-q', 'inside');
  write(cwd, 'inside/a.txt', 'a\n');
  assert.equal(conflicts(await scan(cwd)).length, 1);
});

test('what someone set up to fetch stays, and main means the one on the remote', async () => {
  const { clones: [cwd, other] } = repo();
  git(cwd, 'config', '--add', 'remote.origin.fetch', '+refs/pull/*/head:refs/remotes/origin/pr/*');
  git(cwd, 'update-ref', 'refs/remotes/origin/pr/42', 'HEAD');
  await findClashes({ cwd });
  git(cwd, 'rev-parse', '--verify', 'refs/remotes/origin/pr/42');
  commit(other, 'readme.txt', 'newer main\n');
  git(other, 'push', '-q', 'origin', 'main');
  fork(cwd, 'ours', 'own.txt', 'ours\n');
  git(cwd, 'fetch', '-q');
  const report = await scan(cwd, { main: 'main', all: true });
  assert.equal(report.main, 'refs/remotes/origin/main');
  assert.deepEqual(report.branches.map((b) => b.name), ['ours']);
  await assert.rejects(scan(cwd, { days: ' ' }), /number of days/);
});

test('two names for one commit keep both tasks, and lock file clashes are not lost in the whole picture', async () => {
  const { clones: [cwd] } = repo();
  fork(cwd, 'a', 'readme.txt', 'a\n');
  git(cwd, 'branch', 'b');
  const event = { task: 'auth/fix', where: 'b@1234abcd', who: { person: 'Sam', agent: 'Codex', worker: '2' } };
  for (const [name, file] of [['lock-1', 'pnpm-lock.yaml'], ['lock-2', 'pnpm-lock.yaml'], ['ours', 'readme.txt']]) fork(cwd, name, file, `${name}\n`);
  const board = { events: [event] };
  assert.match(said(await scan(cwd, { board })), /auth\/fix/);
  const all = said(await scan(cwd, { board, all: true }));
  assert.match(all, /Clash only in lock or generated files, which a new install settles \(2\): "lock-1", "lock-2"/);
  assert.doesNotMatch(all, /go in first/);
  fork(cwd, 'free', 'free.txt', 'free\n');
  git(cwd, 'branch', 'twin');
  assert.match(said(await scan(cwd, { all: true })), /go in first \(2\): "free", "twin"/);
});

test('JSON for a program holds nothing that moves a terminal', async () => {
  const { clones: [cwd] } = await team();
  fork(cwd, 'theirs\u202e\u009b31m', 'readme.txt', 'theirs\n');
  fork(cwd, 'ours', 'readme.txt', 'ours\n');
  const { out } = await exec(cwd, ['clash', '--known', '--json']);
  assert.doesNotMatch(out, /[\u007f-\u009f\u202a-\u202e]/);
  assert.equal(JSON.parse(out).clashes[0].right.name, 'theirs\u202e\u009b31m');
});

test('a hundred branches that all clash are remembered whole', async (t) => {
  const { clones: [cwd] } = repo();
  const base = git(cwd, 'rev-parse', 'origin/main');
  for (let i = 0; i < 100; i += 1) {
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd, input: `${i}\n`, encoding: 'utf8' }).trim();
    const tree = execFileSync('git', ['mktree'], { cwd, input: `100644 blob ${blob}\treadme.txt\n`, encoding: 'utf8' }).trim();
    git(cwd, 'update-ref', `refs/heads/b/${i}`, git(cwd, 'commit-tree', tree, '-p', base, '-m', `${i}`));
  }
  assert.equal(conflicts(await scan(cwd, { all: true })).length, 4950);
  const notes = JSON.parse(readFileSync(path.join(cwd, '.git/agent-board/clash.json'), 'utf8'));
  assert.equal(Object.keys(notes.pairs).length, 9900);
  await scan(cwd, { days: 1 });
  const start = performance.now();
  assert.equal(conflicts(await scan(cwd, { all: true })).length, 4950);
  t.diagnostic(`again: ${Math.round(performance.now() - start)} ms`);
});
