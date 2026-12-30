// What someone meets before they have a board, and in the minutes after.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { Agent, createServer, get } from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { bare, BOARD, exec, git, repo, SH, SIGNALS, team } from './helpers.mjs';

const board = (clone) => existsSync(path.join(clone, '.agent-board'));

describe('before there is a board', { concurrency: 4 }, () => {
  it('says what to do next in a sentence, wherever it is run', async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    const env = { GIT_CEILING_DIRECTORIES: path.dirname(dir) };
    const outside = await exec(dir, [], { env });
    assert.equal(outside.code, 0);
    assert.match(outside.out, /not in a git repository.*git init\n.*demo$/);
    const asked = await exec(dir, ['status'], { env });
    assert.deepEqual([asked.code, asked.out], [1, '']);
    assert.match(asked.err, /^This folder is not in a git repository\. [^\n]*$/);
    const inside = await exec(alex, []);
    assert.equal(inside.code, 0);
    assert.match(inside.out, /no board yet.*start\n/);
    const status = await exec(alex, ['status']);
    assert.equal(status.code, 1);
    assert.match(status.err, /^This repository has no board yet\. [^\n]*start$/);
    for (const { out, err } of [outside, asked, inside, status]) assert.doesNotMatch(out + err, /^\s+at |fatal:/m);
    assert.match((await exec(alex, ['help'])).out, /claim <task>/);
  });

  it("won't add a second copy in a clone that hasn't pulled the first, and leaves no trace of looking", async () => {
    const { clones: [alex, sam] } = repo();
    await exec(alex, ['init']);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'board');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    const before = git(sam, 'for-each-ref');
    for (const args of [['init'], ['init', '--dry-run']]) {
      const said = await exec(sam, args);
      assert.equal(said.code, 1);
      assert.match(said.err, /already has a board.*Nothing was written.*git pull origin main\n/);
    }
    assert.equal(board(sam), false);
    assert.equal(git(sam, 'status', '--porcelain'), '');
    assert.equal(git(sam, 'for-each-ref'), before);
    git(sam, 'pull', '-q', 'origin', 'main');
    assert.equal((await exec(sam, ['init'])).code, 0, 'an update is not in its way');
  });

  it('gives commands that put the board on the remote, also after a second init', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    mkdirSync(path.join(alex, 'src'));
    const { out } = await exec(path.join(alex, 'src'), ['init', '--apps', 'claude']);
    assert.match(out, /From the top folder/);
    const commands = out.split('\n').filter((line) => /^ {7}git /.test(line)).map((line) => line.trim());
    assert.equal(commands.length, 3, out);
    for (const command of commands) execFileSync(SH, ['-c', command], { cwd: alex, env: bare, stdio: 'ignore' });
    assert.equal(git(alex, 'status', '--porcelain'), '');
    assert.match(git(remote, 'ls-tree', '-r', '--name-only', git(alex, 'rev-parse', 'HEAD')), /^\.agent-board\/board\.json$/m);
    assert.equal(git(alex, 'rev-parse', 'HEAD'), git(alex, 'rev-parse', '@{upstream}'));
    assert.doesNotMatch((await exec(alex, ['init', '--apps', 'claude'])).out, /git add/);
  });

  it('finds the board on the usual branch when the remote names another as its main one', async () => {
    const { remote, clones: [alex, sam] } = repo();
    await exec(alex, ['init']);
    assert.match((await exec(sam, ['init', '--dry-run'])).out, /already exists there/);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'board');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/gone');
    assert.match((await exec(sam, ['init'])).err, /git pull origin main\n/);
    assert.equal(board(sam), false);
  });

  it('gives commands that work whatever git is set to show, for a fork, and with no branch checked out', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'config', 'status.showUntrackedFiles', 'no');
    git(alex, 'clone', '-q', '--bare', remote, `${remote}-team`);
    git(alex, 'remote', 'add', 'team', `${remote}-team`);
    assert.match((await exec(alex, ['init', '--remote', 'team'])).out, /git add -- \.agent-board .*AGENTS\.md\n.*\n +git push -u team HEAD\n/);
    git(alex, 'checkout', '-q', '--detach');
    const { out } = await exec(alex, ['init']);
    for (const [command] of out.matchAll(/(?<=^ {7})git .*$/gm)) execFileSync(SH, ['-c', command], { cwd: alex, env: bare, stdio: 'ignore' });
    assert.match(git(`${remote}-team`, 'ls-tree', '--name-only', 'add-agent-board'), /^\.agent-board$/m);
  });

  it('serves its own repository when run from outside, and leaves other trouble as it is', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    const run = (env) => new Promise((resolve) => execFile(process.execPath, [path.join(alex, '.agent-board/board.mjs')], { cwd: path.dirname(dir), env: { ...bare, ...env } }, (error, out, err) => resolve({ code: error?.code ?? 0, out, err })));
    assert.match((await run()).out, /claim <task>/);
    const none = await run({ PATH: '/nowhere' });
    assert.equal(none.code, 1);
    assert.doesNotMatch(none.out + none.err, /demo/);
  });

  it('tells agents to run it from the top folder', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    assert.match(readFileSync(path.join(alex, 'AGENTS.md'), 'utf8'), /from the top folder of the repository, not a subfolder/);
  });
});

describe('the demo', { concurrency: 4 }, () => {
  it('shows where every id comes from before it uses it', async () => {
    const { code, out } = await exec(process.cwd(), ['demo']);
    assert.equal(code, 0);
    const used = [...out.matchAll(/^\w+\/\w+\$ .*--result (\w+)$/gm)];
    assert.equal(used.length, 3);
    for (const { 1: id, index } of used) assert.match(out.slice(0, index), new RegExp(`^ .*--result ${id}$`, 'm'), 'shown by the board before anybody types it');
    assert.ok(out.split('\n').length < 90, `${out.split('\n').length} lines`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    it(`stops on one ${signal} with a tab open, and takes its folder along`, { skip: SIGNALS }, async () => {
      const { dir } = repo({ people: ['Alex'] });
      const child = spawn(process.execPath, [BOARD, 'demo', '--page'], { env: { ...bare, TMPDIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
      const url = await new Promise((resolve) => {
        let out = '';
        child.stdout.on('data', (chunk) => {
          out += chunk;
          if (/Stop it with/.test(out)) resolve(/http:\S+/.exec(out)[0]);
        });
      });
      const demos = () => readdirSync(dir).filter((name) => name.startsWith('agent-board-demo-'));
      assert.equal(demos().length, 1);
      const agent = new Agent({ keepAlive: true });
      await new Promise((resolve, reject) => get(url, { agent }, (r) => r.resume().on('end', resolve)).on('error', reject));
      const from = Date.now();
      child.kill(signal);
      await new Promise((resolve) => child.once('exit', resolve));
      agent.destroy();
      assert.ok(Date.now() - from < 5_000, `${Date.now() - from} ms`);
      assert.deepEqual(demos(), []);
    });
  }
});

describe('the page', () => {
  it('refuses a port that cannot be one', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const { code, err } = await exec(alex, ['page', '--port', '65536']);
    assert.equal(code, 2);
    assert.match(err, /up to 65535\.$/);
  });

  it('takes the next port when the one it wants is in use, and says so', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const other = createServer();
    const taken = await new Promise((resolve) => other.listen(0, '127.0.0.1', () => resolve(other.address().port)));
    const child = spawn(process.execPath, [BOARD, 'page', '--port', String(taken)], { cwd: alex, env: bare, stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      const said = await new Promise((resolve) => child.stdout.once('data', (chunk) => resolve(String(chunk))));
      const port = Number(/127\.0\.0\.1:(\d+)/.exec(said)[1]);
      assert.notEqual(port, taken);
      assert.match(said, new RegExp(`Port ${taken} is in use`));
    } finally {
      child.kill('SIGINT');
      await new Promise((resolve) => child.once('exit', resolve));
      other.close();
    }
  });
});
