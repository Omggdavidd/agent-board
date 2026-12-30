import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { exec, git, repo, team } from './helpers.mjs';

const at = (clone, file) => path.join(clone, file);
const put = (clone, file, text) => writeFileSync(at(clone, file), text);
const state = (clone, remote) => [git(clone, 'status', '--porcelain'), git(clone, 'rev-parse', 'HEAD'), git(remote, 'for-each-ref')].join('\n');

describe('start', () => {
  it('says what it will do and changes nothing until someone agrees', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    const before = state(alex, remote);
    const { code, out } = await exec(alex, ['start']);
    assert.equal(code, 0);
    for (const line of [/put \d+ files in \.agent-board\//, /write .*AGENTS\.md/, /start the board at refs\/agent-board\/log/, /commit those files on main, and nothing else/, /push main to .*remote\.git$/m, /Everyone who can read that repository/, /Nothing was changed\. Agents: show this/]) assert.match(out, line);
    assert.equal(state(alex, remote), before);
  });

  it('does all of it with --yes, and leaves other work alone', async () => {
    const { remote, clones: [alex, sam] } = repo();
    put(alex, 'staged.txt', 'x');
    git(alex, 'add', 'staged.txt');
    put(alex, 'loose.txt', 'x');
    const { code, out, err } = await exec(alex, ['start', '--yes']);
    assert.equal(code, 0, err);
    assert.match(out, /Done\. The board is on/);
    assert.match(out, /----------\nSet me up to work with my team\.[^]*from inside it\.\n----------$/);
    assert.equal(git(alex, 'status', '--porcelain'), 'A  staged.txt\n?? loose.txt');
    assert.ok(!git(remote, 'ls-tree', '-r', '--name-only', 'main').includes('.txt\nstaged'));
    assert.equal(git(remote, 'rev-parse', 'main'), git(alex, 'rev-parse', 'HEAD'));
    git(sam, 'pull', '-q', 'origin', 'main');
    assert.equal((await exec(sam, ['claim', 'a'])).code, 0);
    assert.match((await exec(alex, ['status'])).out, /Sam/);
    // Once more does nothing but give the message again.
    const head = git(alex, 'rev-parse', 'HEAD');
    const again = await exec(alex, ['start']);
    assert.match(again.out, /already set up here[^]*Set me up to work/);
    assert.equal(git(alex, 'rev-parse', 'HEAD'), head);
  });

  it('works in an empty project, and says which commits of yours go along', async () => {
    const { dir, remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(dir, 'init', '-q', '--bare', '-b', 'main', 'new.git');
    git(dir, 'clone', '-q', 'new.git', 'new');
    const fresh = at(dir, 'new');
    git(fresh, 'config', 'user.name', 'Alex');
    git(fresh, 'config', 'user.email', 'alex@example.test');
    const got = await exec(fresh, ['start', '--yes']);
    assert.equal(got.code, 0, got.err);
    assert.match(got.out, /Set me up/);
    assert.match(git(at(dir, 'new.git'), 'ls-tree', '--name-only', 'main'), /AGENTS\.md/);
    put(alex, 'a.txt', 'a');
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'mine');
    assert.match((await exec(alex, ['start'])).out, /with 1 commit of yours that isn't there yet/);
    assert.ok(!git(remote, 'log', '--format=%s', 'main').includes('mine'));
  });

  it('stops before anything when it could only end halfway', async () => {
    const { remote, clones: [alex, sam] } = repo();
    const no = async (clone, why) => {
      const before = state(clone, remote);
      const { code, out, err } = await exec(clone, ['start', '--yes']);
      assert.notEqual(code, 0, out);
      assert.match(err, why);
      assert.equal(state(clone, remote), before);
    };
    put(alex, 'AGENTS.md', 'my own rules, not committed\n');
    await no(alex, /AGENTS\.md has changes you haven't committed/);
    git(alex, 'add', 'AGENTS.md');
    git(alex, 'commit', '-qm', 'rules');
    git(alex, 'switch', '-q', '--detach');
    await no(alex, /not on a branch/);
    git(alex, 'switch', '-q', 'main');
    put(sam, 'b.txt', 'b');
    git(sam, 'add', '.');
    git(sam, 'commit', '-qm', 'more');
    git(sam, 'push', '-q', 'origin', 'HEAD:main');
    await no(alex, /has work on main that isn't here yet.*git pull origin main/);
    git(alex, 'remote', 'remove', 'origin');
    await no(alex, /only on this computer.*GitHub/);
    git(sam, 'config', 'agentboard.off', 'true');
    await no(sam, /You turned the board off/);
  });

  it('goes on where it stopped when the commit or the push is refused', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    const hook = (folder, name, text) => {
      writeFileSync(path.join(folder, 'hooks', name), `#!/bin/sh\n${text}\n`);
      chmodSync(path.join(folder, 'hooks', name), 0o755);
    };
    hook(at(alex, '.git'), 'pre-commit', 'echo "lint: no" >&2; exit 1');
    const lint = await exec(alex, ['start', '--yes']);
    assert.notEqual(lint.code, 0);
    assert.match(lint.err, /lint: no[^]*tell it to skip \.agent-board\//);
    hook(at(alex, '.git'), 'pre-commit', 'exit 0');
    hook(remote, 'update', '[ "$1" = refs/heads/main ] && { echo "main is protected" >&2; exit 1; }; exit 0');
    const kept = await exec(alex, ['start', '--yes']);
    assert.notEqual(kept.code, 0);
    assert.match(kept.err, /main is protected[^]*git push origin HEAD:refs\/heads\/add-agent-board/);
    assert.equal(git(alex, 'log', '-1', '--format=%s'), 'Add the agent board');
    hook(remote, 'update', 'exit 0');
    const last = await exec(alex, ['start', '--yes']);
    assert.equal(last.code, 0, last.err);
    assert.equal(git(remote, 'rev-parse', 'main'), git(alex, 'rev-parse', 'HEAD'));
    assert.equal(git(alex, 'log', '--format=%s').split('\n').filter((line) => /agent board/.test(line)).length, 1);
  });

  it('moves a board that was only on this computer', async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    const url = git(alex, 'remote', 'get-url', 'origin');
    git(alex, 'remote', 'remove', 'origin');
    assert.equal((await exec(alex, ['init'])).code, 0);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'board');
    assert.equal((await exec(alex, ['claim', 'early'])).code, 0);
    git(alex, 'remote', 'add', 'origin', url);
    git(alex, 'fetch', '-q');
    const got = await exec(alex, ['start', '--yes']);
    assert.equal(got.code, 0, got.err);
    git(dir, 'clone', '-q', url, 'other');
    assert.match((await exec(at(dir, 'other'), ['status'])).out, /early/);
  });

  it('on a side branch, waits with the message until teammates can have it', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'switch', '-qc', 'try/board');
    const { code, out } = await exec(alex, ['start', '--yes']);
    assert.equal(code, 0);
    assert.match(out, /You're on try\/board, not main/);
    assert.match(out, /once try\/board is merged into main/);
    assert.ok(!out.includes('Set me up'));
  });

  it('says so when a file is ignored, and commits the rest', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, '.gitignore', '.claude\n');
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'ignore');
    const { code, out, err } = await exec(alex, ['start', '--yes']);
    assert.equal(code, 0, err);
    assert.match(out, /\.claude\/settings\.json is ignored by git/);
    assert.ok(!git(alex, 'ls-files').includes('.claude'));
  });

  it('is what someone without a board is told to run', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    assert.match((await exec(alex, ['status'])).err, /with: start$/);
    assert.equal(existsSync(at(alex, '.agent-board')), false);
    const { clones: [sam] } = await team({ people: ['Sam'] });
    assert.ok(readFileSync(at(sam, '.agent-board/start.mjs'), 'utf8').length);
  });
});
