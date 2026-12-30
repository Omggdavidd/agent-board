import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BoardError, openLog } from '../tool/git.mjs';
import { Refused } from '../tool/rules.mjs';

const REF = 'refs/agent-board/log';
const base = mkdtempSync(path.join(tmpdir(), 'agent-board-'));
after(() => rmSync(base, { recursive: true, force: true }));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let count = 0;
/** A shared remote and `n` clones of it, each with one commit on main. */
function team(n) {
  const dir = path.join(base, `team-${(count += 1)}`);
  const remote = path.join(dir, 'remote.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  const clones = [];
  for (let i = 0; i < n; i += 1) {
    const clone = path.join(dir, `clone-${i}`);
    git(base, 'clone', '-q', remote, clone);
    git(clone, 'config', 'user.name', `Person ${i}`);
    git(clone, 'config', 'user.email', `p${i}@example.test`);
    if (i === 0) {
      writeFileSync(path.join(clone, 'file.txt'), 'one\n');
      git(clone, 'add', '.');
      git(clone, 'commit', '-q', '-m', 'first');
      git(clone, 'push', '-q', 'origin', 'HEAD:main');
    }
    clones.push(clone);
  }
  return { remote, clones };
}
const log = (cwd) => openLog({ cwd, ref: REF, remote: 'origin' });
const claim = (person, task) => () => ({ type: 'claim', who: { person }, task });

const worker = path.join(base, 'worker.mjs');
writeFileSync(
  worker,
  `import { openLog } from ${JSON.stringify(new URL('../tool/git.mjs', import.meta.url).href)};
const [cwd, person, task] = process.argv.slice(2);
try {
  openLog({ cwd, ref: '${REF}', remote: 'origin' }).append(() => ({ type: 'claim', who: { person }, task }));
  console.log('got it');
} catch (error) { console.log(error.constructor.name + ': ' + error.message); }`,
);
const race = (jobs) =>
  Promise.all(
    jobs.map(
      (args) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [worker, ...args]);
          let out = '';
          child.stdout.on('data', (chunk) => (out += chunk));
          child.stderr.on('data', (chunk) => (out += chunk));
          child.on('close', () => resolve(out.trim()));
        }),
    ),
  );

describe('the log in git', () => {
  it('reads back in another clone what one clone wrote', () => {
    const { clones } = team(2);
    assert.equal(log(clones[0]).fetch(), null);
    assert.throws(() => log(clones[0]).append(claim('Alex', 'a')), /no board in this repository/);
    log(clones[0]).append(claim('Zoë 修', 'a'), { create: true });
    const there = log(clones[1]);
    assert.equal(there.read(there.fetch()).tasks.get('a').holder.person, 'Zoë 修');
    assert.throws(() => there.append(claim('Sam', 'a')), Refused);
  });

  it('leaves the working tree, the index, HEAD and every branch alone', () => {
    const { remote, clones } = team(1);
    writeFileSync(path.join(clones[0], 'file.txt'), 'half-finished\n');
    writeFileSync(path.join(clones[0], 'staged.txt'), 'staged\n');
    git(clones[0], 'add', 'staged.txt');
    const look = () => [git(clones[0], 'status', '--porcelain'), git(clones[0], 'rev-parse', 'HEAD'), git(clones[0], 'branch', '-a'), git(remote, 'for-each-ref', 'refs/heads'), git(clones[0], 'stash', 'list')];
    const before = look();
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    log(clones[0]).append(claim('Alex', 'b'));
    assert.deepEqual(look(), before);
    assert.equal(git(remote, 'rev-list', '--count', REF), '2');
  });

  it('works from a subfolder, a linked worktree and a shallow clone, past settings that would get in the way', () => {
    const { remote, clones } = team(1);
    const [main] = clones;
    for (const [key, value] of [['commit.gpgsign', 'true'], ['push.gpgSign', 'if-asked'], ['push.followTags', 'true'], ['fetch.prune', 'true'], ['log.showSignature', 'true'], ['push.default', 'nothing'], ['core.hooksPath', path.join(main, 'hooks')], ['i18n.commitEncoding', 'ISO-8859-1']]) git(main, 'config', key, value);
    execFileSync('mkdir', ['-p', path.join(main, 'hooks'), path.join(main, 'deep/er')]);
    writeFileSync(path.join(main, 'hooks/pre-push'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    log(path.join(main, 'deep/er')).append(claim('Zoë', 'a'), { create: true });
    git(main, 'worktree', 'add', '-q', path.join(main, '../linked'));
    log(path.join(main, '../linked')).append(claim('Sam', 'b'));
    const shallow = path.join(main, '../shallow');
    git(base, 'clone', '-q', '--depth', '1', `file://${remote}`, shallow);
    const read = log(shallow).append(claim('Kai', 'c')).board;
    assert.deepEqual([...read.tasks.keys()], ['a', 'b', 'c']);
    assert.equal(read.tasks.get('a').holder.person, 'Zoë');
    assert.equal(git(shallow, 'rev-parse', '--is-shallow-repository'), 'true');
  });

  it('works with no remote at all, between worktrees of one clone', () => {
    const { clones } = team(1);
    const solo = (cwd) => openLog({ cwd, ref: REF, remote: '.' });
    solo(clones[0]).append(claim('Alex', 'a'), { create: true });
    assert.throws(() => solo(clones[0]).append(claim('Sam', 'a')), Refused);
  });

  it('says what went wrong when the remote is gone, and writes nothing', () => {
    const { remote, clones } = team(1);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    rmSync(remote, { recursive: true });
    assert.throws(() => log(clones[0]).append(claim('Alex', 'b')), (e) => e instanceof BoardError && /couldn't be read from origin/.test(e.message));
  });

  it("says so when it isn't allowed to write, instead of trying again and again", () => {
    const { remote, clones } = team(1);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    writeFileSync(path.join(remote, 'hooks/pre-receive'), '#!/bin/sh\necho "protected by policy"\nexit 1\n', { mode: 0o755 });
    assert.throws(() => log(clones[0]).append(claim('Alex', 'b')), (e) => e instanceof BoardError && /couldn't be written/.test(e.message));
  });
});

describe('a shared log that was rewritten', () => {
  it('says so once, and keeps what this clone had read', () => {
    const { remote, clones } = team(2);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    log(clones[0]).append(claim('Alex', 'b'));
    const mine = log(clones[1]);
    const seen = mine.fetch();
    assert.equal(mine.rewritten(), null);
    git(remote, 'update-ref', REF, git(remote, 'rev-parse', `${REF}~1`));
    const next = log(clones[1]);
    next.fetch();
    assert.equal(next.rewritten(), seen);
    assert.equal(git(clones[1], 'rev-parse', `refs/agent-board/before-${seen.slice(0, 10)}`), seen);
    const later = log(clones[1]);
    later.fetch();
    assert.equal(later.rewritten(), null);
  });
});

describe('writing at the same time', () => {
  it("never tells two agents they both won when they write the same words", async () => {
    const { clones } = team(6);
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    for (const clone of clones) git(clone, 'config', 'user.name', 'Same'), git(clone, 'config', 'user.email', 'same@example.test');
    const said = await race(clones.map((clone) => [clone, 'Same', 'twin']));
    const { events } = log(clones[0]).read(log(clones[0]).fetch());
    assert.equal(events.filter((e) => e.task === 'twin').length, said.filter((line) => line === 'got it').length);
  });

  it('lets exactly one of eight have the task, and tells the rest who won', async () => {
    const { clones } = team(8);
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    const said = await race(clones.map((clone, i) => [clone, `P${i}`, 'the-task']));
    const won = said.filter((line) => line === 'got it');
    assert.equal(won.length, 1, said.join('\n'));
    const board = log(clones[0]).read(log(clones[0]).fetch());
    const winner = board.tasks.get('the-task').holder.person;
    for (const line of said) if (line !== 'got it') assert.match(line, new RegExp(`^Refused: ${winner} already has the-task`));
  });

  it('loses nothing when eight write different things, even on an empty board or in one clone', async () => {
    const { remote, clones } = team(4);
    const said = await race(Array.from({ length: 8 }, (_, i) => [clones[i % 4], `P${i}`, `task-${i}`]).map((job) => job));
    // On an empty board `append` refuses to create one, so seed first when nobody could.
    assert.ok(said.every((line) => /no board/.test(line)));
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    const again = await race(Array.from({ length: 8 }, (_, i) => [clones[i % 4], `P${i}`, `task-${i}`]));
    assert.deepEqual(again, Array(8).fill('got it'));
    const board = log(clones[0]).read(log(clones[0]).fetch());
    assert.equal(board.tasks.size, 9);
    assert.equal(git(remote, 'rev-list', '--count', '--min-parents=2', REF), '0');
  });
});
