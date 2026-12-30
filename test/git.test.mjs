import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { BoardError, openLog, webOrigin } from '../tool/git.mjs';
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
    assert.throws(() => log(clones[0]).append(claim('Alex', 'a')), /no board on origin/);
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

describe('what is on the remote, not what git said', () => {
  it("doesn't start the board again in a place it was just taken away from", () => {
    const { clones: [alex, sam], remote } = team(2);
    log(alex).append(() => ({ type: 'claim', who: { person: 'Alex' }, task: 'a' }), { create: true });
    const late = log(sam);
    // Sam has read the board and decided; before the push arrives, Alex takes the board away.
    assert.throws(() => late.append(() => {
      git(remote, 'update-ref', '-d', REF);
      return { type: 'claim', who: { person: 'Sam' }, task: 'b' };
    }), /was deleted from origin, or someone moved it/);
    assert.equal(git(remote, 'for-each-ref', REF), '');
  });

  it("never takes a dropped connection for a board that's gone", () => {
    const { clones: [alex] } = team(1);
    const mine = log(alex);
    mine.append(() => ({ type: 'claim', who: { person: 'Alex' }, task: 'a' }), { create: true });
    const tip = mine.remoteTip();
    git(alex, 'remote', 'set-url', 'origin', '/nowhere/at/all.git');
    assert.throws(() => mine.close(tip), BoardError);
    assert.throws(() => mine.remoteTip(), BoardError);
  });

  it("won't call a task yours when it was pushed somewhere nobody reads", () => {
    const { remote, clones } = team(2);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    const fork = path.join(remote, '../fork.git');
    git(base, 'clone', '-q', '--mirror', remote, fork);
    git(clones[1], 'remote', 'set-url', '--push', 'origin', fork);
    assert.throws(() => log(clones[1]).append(claim('Sam', 'b')), /read from one place and pushed to another/);
    git(clones[1], 'remote', 'set-url', '--push', 'origin', `${remote}/`);
    assert.equal(log(clones[1]).append(claim('Sam', 'c')).board.tasks.get('c').holder.person, 'Sam');
  });

  it('counts an entry that landed although the push took too long', () => {
    const { remote, clones } = team(1);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    writeFileSync(path.join(remote, 'hooks/post-receive'), '#!/bin/sh\nsleep 5\n', { mode: 0o755 });
    const slow = openLog({ cwd: clones[0], ref: REF, remote: 'origin', timeout: 2_000 });
    const { board } = slow.append(() => ({ type: 'note', who: { person: 'Alex' }, task: 'a', text: 'did it' }));
    assert.equal(board.tasks.get('a').notes.length, 1);
  });

  it('gives up with the reason when nobody else is writing', () => {
    const { remote, clones } = team(1);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    writeFileSync(path.join(remote, 'hooks/pre-receive'), '#!/bin/sh\necho "cannot lock ref: no space" >&2\nexit 1\n', { mode: 0o755 });
    const from = Date.now();
    assert.throws(() => log(clones[0]).append(claim('Alex', 'b')), /couldn't be written/);
    assert.ok(Date.now() - from < 15_000);
  });

  it("leaves a real branch alone, whatever it's called", () => {
    const { remote, clones } = team(1);
    git(clones[0], 'push', '-q', 'origin', 'HEAD:refs/heads/agent-board');
    const before = git(remote, 'rev-parse', 'agent-board');
    const branch = openLog({ cwd: clones[0], ref: 'refs/heads/agent-board', remote: 'origin' });
    assert.throws(() => branch.append(claim('Alex', 'a'), { create: true }), /holds something other than a board/);
    assert.equal(git(remote, 'rev-parse', 'agent-board'), before);
  });

  it('skips an entry far too big to be ours', () => {
    const { clones } = team(1);
    const mine = log(clones[0]);
    const { board } = mine.append(claim('Alex', 'a'), { create: true });
    const huge = JSON.stringify({ v: 1, type: 'say', at: Date.now(), who: { person: 'Sam' }, task: 'a', text: 'x'.repeat(200_000) });
    const message = path.join(clones[0], 'huge.txt');
    writeFileSync(message, huge);
    git(clones[0], 'push', '-q', 'origin', `${git(clones[0], 'commit-tree', `${board.tip}^{tree}`, '-p', board.tip, '-F', message)}:${REF}`);
    const next = log(clones[0]).append(claim('Alex', 'b')).board;
    assert.deepEqual([...next.tasks.keys()], ['a', 'b']);
    assert.equal(next.tasks.get('a').talk.length, 0);
  });

  it('puts a deleted log back from a clone that has it, and never starts an empty one by itself', () => {
    const { remote, clones } = team(2);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    log(clones[1]).fetch();
    git(remote, 'update-ref', '-d', REF);
    const mine = log(clones[1]);
    assert.throws(() => mine.append(claim('Sam', 'a'), { create: true }), /was deleted from origin.*init --restore/);
    mine.restore(mine.deleted());
    assert.throws(() => log(clones[1]).append(claim('Sam', 'a')), Refused);
  });
});

describe('the time', () => {
  it("comes from the git host when this computer's clock is wrong", async () => {
    const { clones } = team(1);
    const server = createServer((_, reply) => reply.writeHead(200, { date: new Date(Date.now() - 3_600_000).toUTCString() }).end());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      git(clones[0], 'remote', 'set-url', 'origin', `http://127.0.0.1:${server.address().port}/team/app.git`);
      const mine = log(clones[0]);
      await mine.syncClock();
      assert.ok(Math.abs(mine.now() - (Date.now() - 3_600_000)) < 5_000);
      assert.ok(Math.abs(log(clones[0]).now() - mine.now()) < 5_000, 'kept for the next command');
    } finally {
      server.close();
    }
  });

  it('asks only the host in the address', () => {
    for (const [url, origin] of [
      ['https://github.com/a/b.git', 'https://github.com'], ['https://me:pw@git.example.com:8443/a', 'https://git.example.com:8443'],
      ['git@github.com:a/b.git', 'https://github.com'], ['ssh://git@git.example.com:22/a/b', 'https://git.example.com'],
      ['work:a/b.git', null], ['/srv/git/app.git', null], ['../app.git', null], ['C:\\repos\\app', null], ['', null],
    ]) assert.equal(webOrigin(url), origin, url);
  });
});

describe('a shared log that was rewritten', () => {
  it("notices when a merge hides the old entries behind it", () => {
    const { clones } = team(2);
    log(clones[0]).append(claim('Alex', 'a'), { create: true });
    const seen = log(clones[1]).fetch();
    const other = openLog({ cwd: clones[1], ref: 'refs/agent-board/other', remote: '.' });
    const empty = other.git(['commit-tree', `${seen}^{tree}`, '-m', '{}']).out.trim();
    const merge = other.git(['commit-tree', `${seen}^{tree}`, '-p', empty, '-p', seen, '-m', '{}']).out.trim();
    git(clones[1], 'push', '-q', 'origin', `${merge}:${REF}`);
    const next = log(clones[1]);
    next.fetch();
    assert.equal(next.rewritten(), seen);
  });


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
    for (const line of said) if (line !== 'got it') assert.match(line, new RegExp(`^Refused: "${winner}" already has the-task`));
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
