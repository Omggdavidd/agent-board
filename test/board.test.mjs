import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findSecret } from '../tool/secrets.mjs';
import { BOARD, REAL_GIT, SH, STAND_IN, bare, exec, git, repo, slashed, team } from './helpers.mjs';

const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-one' };
const claude2 = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-two' };
const codex = { CODEX_THREAD_ID: 'thread-one' };

/** The id of the result a checker would see, from the line `show` gives. */
const result = async (repo, task) => ['--result', / --result (\w+)/.exec((await exec(repo, ['show', task])).out)[1]];

describe('the commands', { concurrency: 4 }, () => {
  it("doesn't break when what reads it stops early, as `head` does", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const child = spawn(process.execPath, [BOARD, 'claim', 'a'], { cwd: alex, env: bare });
    child.stdout.destroy();
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk));
    assert.deepEqual([await new Promise((resolve) => child.on('close', resolve)), err], [0, '']);
    assert.match((await exec(alex, ['status'])).out, /Being worked on \(1\)/);
  });

  it('take a task from claim to checked, across two computers', async () => {
    const { clones: [alex, sam] } = await team();
    assert.match((await exec(alex, ['claim', 'api/limits', '--title', 'Rate limits'], { env: claude })).out, /api\/limits is yours/);
    const no = await exec(sam, ['claim', 'api/limits'], { env: codex });
    assert.equal(no.code, 2);
    assert.match(no.err, /"Alex\/Claude#\w{4}" already has api\/limits/);
    const done = await exec(alex, ['done', 'api/limits', 'Added it', '--proof', 'npm test: ok'], { env: claude });
    assert.match(done.out, /waits for a check/);
    assert.match((await exec(sam, ['confirm', 'api/limits', 'fine'], { env: codex })).err, /Look at the result first/);
    const seen = await result(sam, 'api/limits');
    assert.match((await exec(alex, ['confirm', 'api/limits', 'fine', ...seen], { env: claude })).err, /"Alex\/Claude#\w{4}" did it/);
    assert.match((await exec(alex, ['confirm', 'api/limits', 'fine', '--as', 'me', ...seen], { env: claude })).err, /this same session did it/);
    assert.equal((await exec(sam, ['confirm', 'api/limits', 'ran npm test: ok', ...seen], { env: codex })).code, 0);
    const status = JSON.parse((await exec(sam, ['status', '--json'], { env: codex })).out);
    assert.equal(status.tasks[0].state, 'done');
    assert.match(status.tasks[0].result.where, /^main@[0-9a-f]{10}$/);
    assert.equal(status.tasks[0].result.commit, git(alex, 'rev-parse', 'HEAD'));
    assert.equal(status.tasks[0].result.pushed, true);
  });

  it('say in one line what was wrong, and why nothing was run only where there is room', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'web/a'], { env: claude });
    await exec(alex, ['done', 'web/a', 'Did it', '--proof', 'looked'], { env: claude });
    await exec(alex, ['unread'], { env: claude });
    const why = 'It is how the page looks on a phone, where the button sits under the keyboard and nobody can reach it, '.repeat(2);
    assert.equal((await exec(sam, ['reject', 'web/a', 'An empty list throws', ...await result(sam, 'web/a'), '--cant-run', why], { env: codex })).code, 0);
    for (const [args, short] of [[['status'], /sent back by "Sam\/Codex#\w+": "An empty list throws"/], [['log'], /sent back "web\/a", ran nothing: "An empty list throws"/], [['form', 'web/a'], /sent it back: "An empty list throws"/]]) {
      const { out } = await exec(alex, args);
      assert.match(out, short);
      assert.doesNotMatch(out, /Not run/, args[0]);
    }
    assert.match((await exec(alex, ['unread'], { env: claude })).out, /Not run: It is how[^]*An empty list throws/, 'its author gets all of it');
    assert.match((await exec(alex, ['show', 'web/a'])).out, /\| Not run: It is how[^\n]*\n\s+\| An empty list throws/);
  });

  it('name only commands that work for a result without a commit', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'docs/c'], { env: claude });
    await exec(alex, ['done', 'docs/c', 'Wrote it', '--proof', 'read it', '--where', 'https://example.test/d'], { env: claude });
    const shown = async () => (await exec(sam, ['show', 'docs/c'])).out;
    assert.match(await shown(), /Start a check:\n[^]*reject docs\/c "<what is wrong>" --result \w+ --cant-run "<why no command can show it>"/);
    assert.equal((await exec(sam, ['confirm', 'docs/c', 'read it', ...await result(sam, 'docs/c')], { env: codex })).code, 0);
    const done = await shown();
    assert.match(done, /If it turns out wrong: node \S+ reject docs\/c "<what is wrong>" --result \w+ --cant-run "<why no command can show it>"/);
    assert.doesNotMatch(done, / check docs\/c/);
    assert.equal((await exec(sam, ['reject', 'docs/c', 'It names the wrong port', ...await result(sam, 'docs/c'), '--cant-run', 'it is a text'], { env: codex })).code, 0);
  });

  it("tell two sessions of one app apart, and move a claim only when asked", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a'], { env: claude });
    assert.match((await exec(alex, ['claim', 'a'], { env: claude2 })).err, /same person, in another session/);
    assert.equal((await exec(alex, ['claim', 'a', '--take'], { env: claude2 })).code, 0);
    assert.equal((await exec(alex, ['note', 'a', 'x'], { env: claude })).code, 2);
  });

  it('refuse tracked changes before writing, naming at most five paths', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const before = git(remote, 'rev-parse', 'refs/agent-board/log');
    for (let i = 0; i < 6; i += 1) writeFileSync(path.join(alex, `file-${i}`), 'first');
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'files');
    for (let i = 0; i < 6; i += 1) writeFileSync(path.join(alex, `file-${i}`), 'changed');
    for (const staged of [false, true]) {
      if (staged) git(alex, 'add', '.');
      const no = await exec(alex, ['done', 'a', 'x', '--proof', 'y']);
      assert.equal(no.code, 2);
      assert.match(no.err, /not committed/);
      for (let i = 0; i < 5; i += 1) assert.ok(no.err.includes(`file-${i}`));
      assert.ok(!no.err.includes('file-5'));
      assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), before);
    }
  });

  it('allow untracked files and keep the unpublished warning for the checker', async () => {
    const { remote, clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a']);
    writeFileSync(path.join(alex, 'readme.txt'), 'changed');
    git(alex, 'commit', '-qam', 'local only');
    const commit = git(alex, 'rev-parse', 'HEAD');
    writeFileSync(path.join(alex, 'scratch.txt'), 'not in git');
    const done = await exec(alex, ['done', 'a', 'x', '--proof', 'y']);
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, /Untracked files/);
    assert.match(done.out, /not known to be on the remote yet/);
    assert.match((await exec(sam, ['show', 'a'])).out, /not known to be on the remote yet when/);
    const seen = await result(sam, 'a');
    const before = git(remote, 'rev-parse', 'refs/agent-board/log');
    const no = await exec(sam, ['confirm', 'a', 'ran it', ...seen]);
    assert.equal(no.code, 2);
    assert.match(no.err, /does not have commit.*git fetch origin/);
    assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), before);
    git(alex, 'push', '-q', 'origin', 'HEAD:work');
    git(sam, 'fetch', '-q', 'origin');
    assert.notEqual(git(sam, 'rev-parse', 'HEAD'), commit);
    assert.equal((await exec(sam, ['confirm', 'a', 'ran the fetched commit', ...seen])).code, 0);
    assert.match((await exec(sam, ['show', 'a'])).out, /not known to be on the remote yet when/);
  });

  it('resolve explicit work despite dirty files, including branches, tags, and full ids', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const commit = git(alex, 'rev-parse', 'HEAD');
    git(alex, 'branch', 'work');
    git(alex, 'tag', '-am', 'work', 'work-tag');
    writeFileSync(path.join(alex, 'readme.txt'), 'someone else is working');
    assert.match((await exec(alex, ['done', 'a', 'x', '--proof', 'y', '--where', ' '])).err, /--where needs/);
    for (const [i, where] of ['work', 'work-tag', commit, 'https://example.test/review', 'meeting notes'].entries()) {
      const id = `a${i}`;
      await exec(alex, ['claim', id]);
      const done = await exec(alex, ['done', id, 'x', '--proof', 'y', '--where', where]);
      assert.equal(done.code, 0, done.err);
      const task = JSON.parse((await exec(alex, ['status', '--json'])).out).tasks.find((t) => t.id === id);
      assert.equal(task.result.where, where);
      assert.equal(task.result.commit, i < 3 ? commit : undefined);
      const shown = (await exec(alex, ['show', id])).out;
      if (i >= 3) {
        assert.match(shown, /names no commit/);
        assert.match(done.out, /names no commit/);
      } else {
        assert.ok(shown.includes(commit));
        assert.ok(done.out.includes(commit));
      }
    }
    await exec(alex, ['claim', 'local']);
    git(alex, 'commit', '-qam', 'local');
    writeFileSync(path.join(alex, 'readme.txt'), 'another agent');
    const local = await exec(alex, ['done', 'local', 'x', '--proof', 'y', '--where', 'HEAD']);
    assert.equal(local.code, 0, local.err);
    assert.match(local.out, /not known to be on the remote yet/);
    const seen = await result(alex, 'local');
    assert.equal((await exec(alex, ['confirm', 'local', 'ran it here', '--as', 'Codex#2', ...seen])).code, 0, 'another worker in this clone can check an unpushed commit');
  });

  it('let an author take back a result, tell readers, and refuse old answers', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    await exec(alex, ['done', 'a', 'x', '--proof', 'y'], { env: claude });
    const seen = await result(sam, 'a');
    await exec(sam, ['unread']);
    assert.equal((await exec(alex, ['claim', 'a', '--take'], { env: claude2 })).code, 2);
    const back = await exec(alex, ['claim', 'a'], { env: claude });
    assert.equal(back.code, 0, back.err);
    assert.match(back.out, /took back your unchecked result/);
    assert.match((await exec(sam, ['show', 'a'])).out, /was taken back/);
    assert.match((await exec(sam, ['unread'])).out, /took back the result/);
    assert.match((await exec(sam, ['unread', '--as', 'New'])).out, /result was taken back/);
    for (const command of ['confirm', 'reject']) assert.match((await exec(sam, [command, 'a', 'ran it', ...seen])).err, /taken back.*gone/);
    await exec(alex, ['done', 'a', 'fixed', '--proof', 'y'], { env: claude });
    assert.match((await exec(sam, ['confirm', 'a', 'ran it', ...seen])).err, /taken back.*gone/);
    const task = JSON.parse((await exec(sam, ['status', '--json'])).out).tasks[0];
    assert.equal(task.tries, 0);
  });

  it('go by what pushes from here have shown', async () => {
    const { clones: [alex, sam] } = await team();
    const first = git(alex, 'rev-parse', 'HEAD');
    writeFileSync(path.join(sam, 'readme.txt'), 'newer work');
    git(sam, 'commit', '-qam', 'newer');
    git(sam, 'push', '-q', 'origin', 'HEAD:main');
    await exec(alex, ['claim', 'old']);
    const old = await exec(alex, ['done', 'old', 'x', '--proof', 'y']);
    assert.equal(old.code, 0, old.err);
    assert.doesNotMatch(old.out, /not known to be on the remote/);
    assert.equal(git(alex, 'rev-parse', 'HEAD'), first, 'HEAD stays where it was');

    writeFileSync(path.join(alex, 'readme.txt'), 'local work');
    git(alex, 'commit', '-qam', 'local');
    git(alex, 'push', '-q', 'origin', 'HEAD:work');
    git(sam, 'push', '-q', 'origin', '--delete', 'work');
    assert.ok(git(alex, 'branch', '-r', '--contains', 'HEAD').includes('origin/work'), 'the local tracking ref is stale');
    await exec(alex, ['claim', 'local']);
    const local = await exec(alex, ['done', 'local', 'x', '--proof', 'y']);
    assert.equal(local.code, 0, local.err);
    assert.doesNotMatch(local.out, /not known to be on the remote/);
    git(alex, 'update-ref', '-d', 'refs/remotes/origin/work');
    await exec(alex, ['claim', 'local']);
    git(alex, 'push', '-q', 'origin', 'HEAD:kept');
    const kept = await exec(alex, ['done', 'local', 'x', '--proof', 'y']);
    assert.equal(kept.code, 0, kept.err);
    assert.doesNotMatch(kept.out, /not known to be on the remote/);
    const tasks = JSON.parse((await exec(alex, ['status', '--json'])).out).tasks;
    assert.ok(tasks.every((task) => task.result.pushed === true));
  });

  it('refuse weaker checks from agent apps, even under a person name', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    for (const env of [claude, { GEMINI_CLI: '1' }, { AI_AGENT: '1' }]) {
      await exec(alex, ['settings', 'check=other-person']);
      const before = git(remote, 'rev-parse', 'refs/agent-board/log');
      for (const args of [['settings', 'check=off'], ['settings', 'check=other-agent', '--as', 'me']]) {
        const no = await exec(alex, args, { env });
        assert.equal(no.code, 2);
        assert.match(no.err, /person has to run settings/);
        assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), before);
      }
      assert.equal((await exec(alex, ['settings', 'check=off'])).code, 0);
      assert.equal((await exec(alex, ['settings', 'check=other-agent'], { env })).code, 0);
      assert.equal((await exec(alex, ['settings', 'check=other-person'], { env })).code, 0);
    }
  });

  it('refuse missing commit ids without writing a result', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const before = git(remote, 'rev-parse', 'refs/agent-board/log');
    for (const id of ['1a2b3c4d5e', 'a'.repeat(40), 'B'.repeat(64)]) {
      const no = await exec(alex, ['done', 'a', 'x', '--proof', 'y', '--where', id]);
      assert.equal(no.code, 2);
      assert.match(no.err, /does not have commit.*git fetch/);
      assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), before);
    }
  });

  it('say nothing about pushing on a board with no remote', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'remote', 'remove', 'origin');
    assert.equal((await exec(alex, ['init'])).code, 0);
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'board');
    await exec(alex, ['claim', 'a']);
    const done = await exec(alex, ['done', 'a', 'x', '--proof', 'y']);
    assert.equal(done.code, 0, done.err);
    assert.doesNotMatch(done.out, /remote|[Pp]ush/);
    assert.ok(done.out.includes(git(alex, 'rev-parse', 'HEAD')));
    const task = JSON.parse((await exec(alex, ['status', '--json'])).out).tasks[0];
    assert.equal(Object.hasOwn(task.result, 'pushed'), false);
    assert.doesNotMatch((await exec(alex, ['show', 'a'])).out, /remote|[Pp]ush/);
  });

  it('look once at working files, and never ask the remote where the commit is', { skip: STAND_IN }, async () => {
    const { dir, remote, clones: [alex, sam] } = await team();
    const bin = path.join(dir, 'bin');
    mkdirSync(bin);
    const calls = path.join(dir, 'calls');
    const real = REAL_GIT;
    writeFileSync(path.join(bin, 'git'), `#!${process.execPath}
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
const child = spawnSync(${JSON.stringify(real)}, args, { stdio: 'inherit' });
process.exit(child.status ?? 1);
`, { mode: 0o755 });
    const env = { PATH: `${bin}:${bare.PATH}` };
    const run = async (id) => {
      await exec(alex, ['claim', id]);
      writeFileSync(calls, '');
      const done = await exec(alex, ['done', id, 'x', '--proof', 'y'], { env });
      assert.equal(done.code, 0, done.err);
      const asked = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(asked.filter((args) => args.includes('status')).length, 1);
      assert.equal(asked.filter((args) => args.includes('fetch')).length, 0, 'the claim just before it read the board');
      return { done, looks: asked.filter((args) => args.includes('ls-remote')).length };
    };
    assert.equal((await run('known')).looks, 0, 'tracking refs suffice');
    const tree = git(sam, 'rev-parse', 'HEAD^{tree}');
    for (let i = 0; i < 8; i += 1) {
      const commit = git(sam, 'commit-tree', tree, '-p', 'HEAD', '-m', `other ${i}`);
      git(remote, 'fetch', '-q', sam, `${commit}:refs/heads/other-${i}`);
    }
    writeFileSync(path.join(alex, 'readme.txt'), 'local work');
    git(alex, 'commit', '-qam', 'local');
    git(alex, 'update-ref', 'refs/remotes/elsewhere/work', 'HEAD');
    const unknown = await run('unknown');
    assert.equal(unknown.looks, 0, 'finishing never waits for a look');
    assert.match(unknown.done.out, /not known to be on the remote/);
    assert.match((await exec(alex, ['show', 'unknown'])).out, /not known to be on the remote/);
  });

  it('read text from standard input as it is', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const input = 'ran `rm -rf $HOME` "quoted"\nsecond line';
    assert.equal((await exec(alex, ['note', 'a', '-'], { input })).code, 0);
    assert.match((await exec(alex, ['show', 'a'])).out, /ran `rm -rf \$HOME` "quoted"\n    \| second line/);
  });

  it('refuse a secret in any text, without repeating it, and write nothing', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const count = git(remote, 'rev-list', '--count', 'refs/agent-board/log');
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    for (const args of [['note', 'a', `used ${secret}`], ['release', 'a', '--tried', 'x', '--next', secret], ['claim', 'b', '--title', secret], ['finding', 'f', secret]]) {
      const { code, err } = await exec(alex, args);
      assert.equal(code, 2);
      assert.match(err, /GitHub token/);
      assert.ok(!err.includes(secret));
    }
    assert.equal(git(remote, 'rev-list', '--count', 'refs/agent-board/log'), count);
  });

  it("refuse a team's own tokens, once it said how they start, and keep that through an update", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const token = `acme_runner_${'aB3dE6gH'.repeat(5)}`;
    await exec(alex, ['claim', 'a']);
    assert.equal((await exec(alex, ['init', '--secrets', 'acme_, acme-live-'])).code, 0);
    for (const _ of [1, 2]) {
      const { code, err } = await exec(alex, ['done', 'a', 'works', '--proof', `login ok: ${token}`, '--where', 'HEAD']);
      assert.equal(code, 2);
      assert.match(err, /one of your own tokens \(acme_…\)/);
      assert.ok(!err.includes(token));
      assert.equal((await exec(alex, ['init'])).code, 0);
    }
    assert.equal((await exec(alex, ['note', 'a', 'tokens start with acme_runner_'])).code, 0);
    for (const hidden of [`\u001b[32m${token}\u001b[0m`, `\u001b[1;32msb_secret_${'a1B2c'.repeat(5)}\u001b[0m`, `\u001b[32mre_a1B2c3D4_${'a1B2c'.repeat(5)}`, token.replace('runner', 'run\u200bner'), token.replace('aB', 'a\u200bB')]) {
      assert.equal((await exec(alex, ['note', 'a', '-'], { input: hidden })).code, 2, JSON.stringify(hidden));
    }
    const known = () => JSON.parse(readFileSync(path.join(alex, '.agent-board/board.json'), 'utf8')).secrets;
    await exec(alex, ['init', '--secrets', 'other_,acme_']);
    assert.deepEqual(known(), ['acme_', 'acme-live-', 'other_']);
    const short = `acme_connect_${'aB3dE6gH1jK'.repeat(2)}`; // fits in a name
    for (const [args, env] of [[['claim', 'b', '--as', short]], [['claim', 'b'], { AGENT_BOARD_NAME: short }], [['init', '--as', short]]]) {
      assert.match((await exec(alex, args, { env })).err, args[0] === 'init' ? /Unknown option|one of your own tokens/ : /one of your own tokens/);
    }
    await exec(alex, ['init', '--secrets', 'none']);
    assert.equal(known(), undefined);
    assert.match((await exec(alex, ['init', '--secrets', 'acme_.*'])).err, /--secrets takes how your own tokens start/);
  });

  it("don't take git's lock on the index, so another session can commit meanwhile", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const index = path.join(alex, '.git/index');
    const { command } = JSON.parse(readFileSync(path.join(alex, '.claude/settings.json'), 'utf8')).hooks.SessionStart[0].hooks[0];
    const old = new Date(Date.now() - 86_400_000);
    const looks = {
      'git status': () => git(alex, 'status'),
      'the hook': () => new Promise((resolve, reject) => {
        const child = execFile(SH, ['-c', command], { cwd: alex, env: bare }, (error) => (error ? reject(error) : resolve()));
        child.stdin.on('error', () => {});
        child.stdin.end('{"hook_event_name":"SessionStart","session_id":"s"}');
      }),
      doctor: () => exec(alex, ['doctor']),
    };
    for (const [name, look] of Object.entries(looks)) {
      // A new time on a file makes git want to write the index again, which is when it takes the lock.
      old.setSeconds(old.getSeconds() + 5);
      utimesSync(path.join(alex, '.agent-board/board.mjs'), old, old);
      const before = readFileSync(index);
      await look();
      assert.equal(readFileSync(index).equals(before), name !== 'git status', name);
    }
  });

  it('say how to use a command that was typed wrong, and change nothing', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    for (const [args, says] of [
      [['explode'], /no "explode" command/],
      [['constructor'], /no "constructor" command/],
      [['claim'], /Missing the task: claim <task>/],
      [['claim', 'Bad Name'], /small letters/],
      [['note', 'a', 'two', 'words'], /Put text in quotes/],
      [['claim', 'a', '--nope'], /Unknown option/],
      [['note', 'a', 'x'.repeat(2001)], /the most is 2000/],
      [['settings', 'check=never'], /not valid/],
      [['settings', 'staleMinutes=0'], /not valid/],
    ]) {
      const { code, err } = await exec(alex, args);
      assert.equal(code, 2, args.join(' '));
      assert.match(err, says);
      assert.ok(!/\n\s+at /.test(err), 'no stack trace');
    }
  });

  it('keep settings for the whole team', async () => {
    const { clones: [alex, sam] } = await team();
    assert.match((await exec(alex, ['settings', 'check=other-person'])).out, /check=other-person/);
    await exec(alex, ['claim', 'a'], { env: claude });
    await exec(alex, ['done', 'a', 'x', '--proof', 'y'], { env: claude });
    const seen = await result(sam, 'a');
    assert.match((await exec(alex, ['confirm', 'a', 'z', ...seen], { env: codex })).err, /someone other than/);
    assert.equal((await exec(sam, ['confirm', 'a', 'z', ...seen], { env: codex })).code, 0);
  });

  it('keep separate names separate, even when one is given by hand', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a', '--as', 'Claude'], { env: claude });
    assert.match((await exec(alex, ['claim', 'a', '--as', 'Claude'], { env: claude2 })).err, /another session/);
    await exec(alex, ['claim', 'b'], { env: { GEMINI_CLI: '1' } });
    assert.match((await exec(alex, ['claim', 'b'], { env: { GEMINI_CLI: '1' } })).err, /--as "Gemini#2"/);
  });

  it('take text that starts with a dash', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    assert.equal((await exec(alex, ['note', 'a', '- fixed the parser. Then ran it', '--tried', '-x flag'])).code, 0);
    assert.equal((await exec(alex, ['done', 'a', 'x', '--proof', '--- 12 passed'])).code, 0);
    const { out } = await exec(alex, ['show', 'a']);
    assert.match(out, /did\n    \| - fixed the parser/);
    assert.match(out, /tried\n    \| -x flag/);
    assert.match(out, /proof\n    \| --- 12 passed/);
    assert.match((await exec(alex, ['claim', 'b', '--title', '--take'])).err, /See:/, 'a forgotten text is still noticed');
  });

  it("don't call a task untried once someone has handed it back", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['add', 'a']);
    assert.match((await exec(sam, ['status'])).out, /nobody has tried it/);
    await exec(alex, ['claim', 'a']);
    await exec(alex, ['release', 'a', '--tried', 'the wrong file', '--next', 'the other one']);
    const { out } = await exec(sam, ['status']);
    assert.match(out, /"Alex" tried: "the wrong file/);
    assert.doesNotMatch(out, /nobody has tried it/);
  });

  it('show what an earlier try learned, dead ends too', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'cache'], { env: claude });
    await exec(alex, ['finding', 'redis-cluster', 'loses keys on failover', '--state', 'dead', '--task', 'cache'], { env: claude });
    await exec(alex, ['claim', 'cache', '--take', '--as', 'me']);
    const { out } = await exec(alex, ['claim', 'cache', '--take'], { env: claude2 });
    assert.match(out, /^cache is yours\.\n"Alex" had it\./);
    assert.match(out, /"redis-cluster" \(dead end/);
    assert.equal((await exec(sam, ['claim', 'cache'])).code, 2);
  });

  it("give ssh less time than git gets, so it doesn't stay behind", async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    const log = slashed(path.join(dir, 'ssh-args'));
    git(alex, 'remote', 'set-url', 'origin', 'git@git.example.test:team/app.git');
    git(alex, 'config', 'core.sshCommand', `sh -c 'echo "$@" >> ${log}; exit 255' ssh`);
    await exec(alex, ['status']);
    await exec(alex, ['hook', '--app', 'claude'], { input: '{"hook_event_name":"SessionStart","session_id":"s"}' });
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    assert.match(lines[0], /-oBatchMode=yes -oConnectTimeout=10 /);
    assert.match(lines.at(-1), /-oConnectTimeout=3 /);
    git(alex, 'config', '--unset', 'core.sshCommand');
    const fake = slashed(path.join(dir, 'ssh')); // one given in the environment gets the same limits, a script of someone's own doesn't
    const other = slashed(path.join(dir, 'my-ssh'));
    for (const file of [fake, other]) writeFileSync(file, `#!/bin/sh\necho "$@" >> ${log}\nexit 255\n`, { mode: 0o755 });
    for (const [command, limited] of [[fake, true], [`${fake} -4`, true], [other, false]]) {
      await exec(alex, ['status'], { env: { GIT_SSH_COMMAND: command } });
      assert.equal(/-oConnectTimeout=10/.test(readFileSync(log, 'utf8').trim().split('\n').at(-1)), limited, command);
    }
  });

  it("keep \"#\" out of a commit message, where GitHub would link it to an issue", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a', '--as', 'Claude#2']);
    git(alex, 'fetch', '-q', 'origin', 'refs/agent-board/log');
    const message = git(alex, 'log', '-1', '--format=%B', 'FETCH_HEAD');
    assert.match(message, /^Alex\/Claude 2 claimed a\n/);
    assert.ok(!message.includes('#'));
    assert.match((await exec(sam, ['status'])).out, /"Alex\/Claude#2"/, 'the name itself is kept');
  });

  it('say what went wrong over ssh, and what Codex can do about it', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    git(alex, 'remote', 'set-url', 'origin', 'git@git.example.test:team/app.git');
    const { err } = await exec(alex, ['status'], { env: { ...codex, GIT_SSH_COMMAND: "sh -c 'echo ssh: Could not resolve hostname git.example.test: nodename nor servname provided >&2; exit 255'" } });
    assert.match(err, /Could not resolve hostname git\.example\.test/);
    assert.match(err, /outside the sandbox/);
    assert.match(err, /git fetch origin/);
  });

  it('show only what is new, and findings by word', async () => {
    const { clones: [alex, sam] } = await team();
    assert.match((await exec(sam, ['unread'])).out, /first look/);
    await exec(alex, ['finding', 'orders-api', 'v2 needs a version header', '--state', 'checked']);
    assert.match((await exec(sam, ['unread'])).out, /"Alex" found "orders-api"/);
    assert.equal((await exec(sam, ['unread'])).out, 'Nothing new.');
    assert.match((await exec(sam, ['findings', 'version header'])).out, /"orders-api" \(checked by the one who found it, "Alex"\)/);
    assert.equal((await exec(sam, ['findings', 'nothing-like-it'])).out, 'Nothing found.');
    for (let i = 0; i < 11; i += 1) await exec(alex, ['finding', `more-${i}`, `the whole text of number ${i} is here`]);
    for (const args of [['findings'], ['unread', '--as', 'New']]) {
      const { out } = await exec(sam, args);
      for (let i = 0; i < 11; i += 1) assert.ok(out.includes(`"the whole text of number ${i} is here"`), `${args[0]} ${i}`);
    }
  });

  it("won't pass a planted ref or remote to git", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    for (const bad of [{ ref: 'refs/agent-board/log', remote: '--upload-pack=touch pwned' }, { ref: 'refs/agent-board/log', remote: 'ext::sh -c id' }, { ref: '--all', remote: 'origin' }, { ref: 'refs/heads/../x', remote: 'origin' }, { ref: 'refs/tags/v1', remote: 'origin' }, { ref: 'refs/heads/main', remote: 'origin' }, { ref: 'refs/agent-board/seen', remote: '.' }]) {
      writeFileSync(path.join(alex, '.agent-board/board.json'), JSON.stringify(bad));
      assert.match((await exec(alex, ['status'])).err, /can't use/);
    }
  });

  it('play the demo', async () => {
    const { code, out } = await exec(process.cwd(), ['demo']);
    assert.equal(code, 0);
    assert.match(out, /already has api\/rate-limits/);
    assert.match(out, /so an agent or person other than them has to check it/);
    assert.match(out, /, checked by /);
    assert.match(out, /board check api\/rate-limits --run "node two-servers.mjs"/);
    assert.match(out, /Run ended with exit code 0/);
  });
});

describe('secrets', () => {
  it("don't take minutes to look for in a long text", () => {
    const from = Date.now();
    for (const part of ['a-', 'a://', '://a:', 'token', '--key ', 'bearer a', 'acme_', 're_aaaaaaaa', 'sb_secret_']) findSecret(part.repeat(200_000 / part.length), ['acme_']);
    assert.ok(Date.now() - from < 2_000, `${Date.now() - from} ms`);
  });

  it('are caught', () => {
    for (const text of [
      `AKIA${'ABCD1234'.repeat(2)}`, `sk-proj-${'a1b2c3'.repeat(5)}`, `sk_live_${'a1b2'.repeat(6)}`, 'postgres://admin:hunter2pass@db.example.com/x',
      '-----BEGIN OPENSSH PRIVATE KEY-----', 'DB_PASSWORD=correct4horse7battery', 'api_key: "9f8e7d6c5b4a3f2e"', 'Authorization: Bearer abc123def456ghi789jkl012',
      'DB_PASSWORD_PROD=Xk29dkslq1Zz', 'SECRET_KEY_BASE=abcdef1234567890', 'deploy --password Xk29dkslq1Zz', `key sb_secret_${'a1B2c'.repeat(5)}`, `re_${'a1B2c3D4'}_${'a1B2c'.repeat(5)}`, 'Authorization: Basic YWxhZGRpbjpvcGVu',
      'https://a1b2c3d4e5f6a1b2c3d4@git.example.com/x', 'postgres://app:Hunter/22x@db/x',
    ]) assert.ok(findSecret(text), text);
  });

  it("aren't seen in ordinary notes", () => {
    for (const text of [
      'npm test: 41 passed in 3.2s', 'the token expires after 15 minutes', 'set API_KEY=$STAGING_KEY first', 'password: <ask Sam>', 'fixed at 3a4760681ab2c3d4e5f60718293a4b5c6d7e8f90',
      'see https://example.com/docs:8080/a@b', 'use process.env.SECRET_KEY', 'postgres://localhost:5432/test', 'https://user:****@host/x', 'max_tokens: 4096',
      'see https://localhost:5432/a@b', 'the token authentication-v2 test failed', 'password reset2024-flow is broken', 'npm i https://github.com/a/b@v2', 'the acme_ prefix', 'acme_runner_x', 'set re_export_all in the config', 'xacme_0123456789012345678901',
    ]) assert.equal(findSecret(text, ['acme_']), null, text);
  });
});
