import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findSecret } from '../tool/secrets.mjs';
import { BOARD, bare, exec, git, team } from './helpers.mjs';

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
    assert.match(no.err, /Alex\/Claude#\w{4} already has api\/limits/);
    const done = await exec(alex, ['done', 'api/limits', 'Added it', '--proof', 'npm test: ok'], { env: claude });
    assert.match(done.out, /waits for a check/);
    assert.match((await exec(sam, ['confirm', 'api/limits', 'fine'], { env: codex })).err, /Look at the result first/);
    const seen = await result(sam, 'api/limits');
    assert.match((await exec(alex, ['confirm', 'api/limits', 'fine', ...seen], { env: claude })).err, /Alex\/Claude#\w{4} did it/);
    assert.match((await exec(alex, ['confirm', 'api/limits', 'fine', '--as', 'me', ...seen], { env: claude })).err, /this same session did it/);
    assert.equal((await exec(sam, ['confirm', 'api/limits', 'ran npm test: ok', ...seen], { env: codex })).code, 0);
    const status = JSON.parse((await exec(sam, ['status', '--json'], { env: codex })).out);
    assert.equal(status.tasks[0].state, 'done');
    assert.match(status.tasks[0].result.where, /^main@[0-9a-f]{10}$/);
  });

  it("tell two sessions of one app apart, and move a claim only when asked", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a'], { env: claude });
    assert.match((await exec(alex, ['claim', 'a'], { env: claude2 })).err, /same person, in another session/);
    assert.equal((await exec(alex, ['claim', 'a', '--take'], { env: claude2 })).code, 0);
    assert.equal((await exec(alex, ['note', 'a', 'x'], { env: claude })).code, 2);
  });

  it('say what is not committed or pushed when work is finished', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    writeFileSync(path.join(alex, 'readme.txt'), 'changed\n');
    git(alex, 'commit', '-q', '-am', 'local only');
    writeFileSync(path.join(alex, 'readme.txt'), 'changed again\n');
    const { out } = await exec(alex, ['done', 'a', 'x', '--proof', 'y']);
    assert.match(out, /not committed/);
    assert.match(out, /isn't on the remote yet/);
  });

  it('read text from standard input as it is', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const input = 'ran `rm -rf $HOME` "quoted"\nsecond line';
    assert.equal((await exec(alex, ['note', 'a', '-'], { input })).code, 0);
    assert.match((await exec(alex, ['show', 'a'])).out, /ran `rm -rf \$HOME` "quoted"\n\s+second line/);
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
    assert.match((await exec(alex, ['claim', 'b'], { env: { GEMINI_CLI: '1' } })).err, /--as Gemini#2/);
  });

  it('take text that starts with a dash', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    assert.equal((await exec(alex, ['note', 'a', '- fixed the parser. Then ran it', '--tried', '-x flag'])).code, 0);
    assert.equal((await exec(alex, ['done', 'a', 'x', '--proof', '--- 12 passed'])).code, 0);
    const { out } = await exec(alex, ['show', 'a']);
    assert.match(out, /did: - fixed the parser/);
    assert.match(out, /tried: -x flag/);
    assert.match(out, /proof: --- 12 passed/);
    assert.match((await exec(alex, ['claim', 'b', '--title', '--take'])).err, /See:/, 'a forgotten text is still noticed');
  });

  it("don't call a task untried once someone has handed it back", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['add', 'a']);
    assert.match((await exec(sam, ['status'])).out, /nobody has tried it/);
    await exec(alex, ['claim', 'a']);
    await exec(alex, ['release', 'a', '--tried', 'the wrong file', '--next', 'the other one']);
    const { out } = await exec(sam, ['status']);
    assert.match(out, /Alex tried: .?the wrong file/);
    assert.doesNotMatch(out, /nobody has tried it/);
  });

  it('show what an earlier try learned, dead ends too', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'cache'], { env: claude });
    await exec(alex, ['finding', 'redis-cluster', 'loses keys on failover', '--state', 'dead', '--task', 'cache'], { env: claude });
    await exec(alex, ['claim', 'cache', '--take', '--as', 'me']);
    const { out } = await exec(alex, ['claim', 'cache', '--take'], { env: claude2 });
    assert.match(out, /^cache is yours\.\nAlex had it\./);
    assert.match(out, /redis-cluster \(dead end/);
    assert.equal((await exec(sam, ['claim', 'cache'])).code, 2);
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
    assert.match((await exec(sam, ['unread'])).out, /Alex found orders-api/);
    assert.equal((await exec(sam, ['unread'])).out, 'Nothing new.');
    assert.match((await exec(sam, ['findings', 'version header'])).out, /orders-api \(checked, Alex\)/);
    assert.equal((await exec(sam, ['findings', 'nothing-like-it'])).out, 'Nothing found.');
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
  });
});

describe('secrets', () => {
  it("don't take minutes to look for in a long text", () => {
    const from = Date.now();
    for (const part of ['a-', 'a://', '://a:', 'token', '--key ', 'bearer a']) findSecret(part.repeat(200_000 / part.length));
    assert.ok(Date.now() - from < 2_000, `${Date.now() - from} ms`);
  });

  it('are caught', () => {
    for (const text of [
      `AKIA${'ABCD1234'.repeat(2)}`, `sk-proj-${'a1b2c3'.repeat(5)}`, `sk_live_${'a1b2'.repeat(6)}`, 'postgres://admin:hunter2pass@db.example.com/x',
      '-----BEGIN OPENSSH PRIVATE KEY-----', 'DB_PASSWORD=correct4horse7battery', 'api_key: "9f8e7d6c5b4a3f2e"', 'Authorization: Bearer abc123def456ghi789jkl012',
      'DB_PASSWORD_PROD=Xk29dkslq1Zz', 'SECRET_KEY_BASE=abcdef1234567890', 'deploy --password Xk29dkslq1Zz', 'Authorization: Basic YWxhZGRpbjpvcGVu',
      'https://a1b2c3d4e5f6a1b2c3d4@git.example.com/x', 'postgres://app:Hunter/22x@db/x',
    ]) assert.ok(findSecret(text), text);
  });

  it("aren't seen in ordinary notes", () => {
    for (const text of [
      'npm test: 41 passed in 3.2s', 'the token expires after 15 minutes', 'set API_KEY=$STAGING_KEY first', 'password: <ask Sam>', 'fixed at 3a4760681ab2c3d4e5f60718293a4b5c6d7e8f90',
      'see https://example.com/docs:8080/a@b', 'use process.env.SECRET_KEY', 'postgres://localhost:5432/test', 'https://user:****@host/x', 'max_tokens: 4096',
      'see https://localhost:5432/a@b', 'the token authentication-v2 test failed', 'password reset2024-flow is broken', 'npm i https://github.com/a/b@v2',
    ]) assert.equal(findSecret(text), null, text);
  });
});
