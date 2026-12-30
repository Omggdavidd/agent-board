import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BOARD, bare, exec, git, repo, team } from './helpers.mjs';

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
    await no(alex, /AGENTS\.md has changes that aren't committed and that the board didn't make/);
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

describe('start, and what is yours', () => {
  const yes = async (clone, ...more) => {
    const got = await exec(clone, ['start', '--yes', ...more]);
    assert.equal(got.code, 0, got.err);
    return got.out;
  };
  const no = async (clone, why, ...more) => {
    const { code, out, err } = await exec(clone, ['start', '--yes', ...more]);
    assert.notEqual(code, 0, out);
    assert.match(err, why);
    assert.ok(!out.includes('Done.'), out);
    return err;
  };
  const save = (clone, message) => {
    git(clone, 'add', '-A');
    git(clone, 'commit', '-qm', message);
  };

  it('never commits what you wrote yourself, also once the board is there', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    const before = state(alex, remote).split('\n').slice(1);
    put(alex, '.agent-board/mine.txt', 'secret');
    const out = await yes(alex);
    assert.match(out, /already set up here/);
    put(alex, 'AGENTS.md', `${readFileSync(at(alex, 'AGENTS.md'), 'utf8')}my private draft\n`);
    await no(alex, /AGENTS\.md has changes that aren't committed/);
    assert.deepEqual(state(alex, remote).split('\n').slice(-before.length), before);
    assert.match(git(alex, 'status', '--porcelain'), /\?\? \.agent-board\/mine\.txt/);
  });

  it('sees a new file of yours when git is told not to show those', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'config', 'status.showUntrackedFiles', 'no');
    put(alex, 'AGENTS.md', 'draft\n');
    const before = state(alex, remote);
    await no(alex, /AGENTS\.md has changes that aren't committed/);
    assert.equal(state(alex, remote), before);
  });

  it('says that a board moves, and how much goes with it', async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    assert.equal((await exec(alex, ['claim', 'early'])).code, 0);
    git(dir, 'init', '-q', '--bare', '-b', 'main', 'up.git');
    git(alex, 'remote', 'add', 'up', at(dir, 'up.git'));
    const { out } = await exec(alex, ['start', '--remote', 'up']);
    assert.match(out, /move the board from origin \(refs\/agent-board\/log\) to .* on .*up\.git, with all \d+ entries it has, and take it away from the old place/);
    assert.ok(!out.includes('start the board at'));
  });

  it('stops when git ignores the board, and does not say it is done', async () => {
    for (const ignore of ['.agent-board/\n', 'board.json\n']) {
      const { remote, clones: [alex] } = repo({ people: ['Alex'] });
      put(alex, '.gitignore', ignore);
      save(alex, 'ignore');
      const before = state(alex, remote);
      await no(alex, /Git is told to ignore .*Take that out of \.gitignore/);
      assert.equal(state(alex, remote), before);
    }
  });

  it('commits the file AGENTS.md is a link to', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, 'CLAUDE.md', 'rules\n');
    symlinkSync('CLAUDE.md', at(alex, 'AGENTS.md'));
    save(alex, 'rules');
    await yes(alex);
    assert.match(git(remote, 'show', 'main:CLAUDE.md'), /^rules\n[^]*agent-board/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('is not done when pushes go to another address', async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    git(dir, 'clone', '-q', '--bare', 'remote.git', 'fork.git');
    git(alex, 'config', 'remote.origin.pushurl', at(dir, 'fork.git'));
    await no(alex, /pushes it to another: .*fork\.git[^]*git remote -v/, '--rules', 'short');
  });

  it('pushes this branch alone, whatever your git settings add', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'config', 'push.followTags', 'true');
    git(alex, 'tag', '-a', 'private-tag', '-m', 'my note');
    await yes(alex);
    assert.equal(git(remote, 'tag'), '');
  });

  it('counts your commits by what the remote has now, not by what this clone remembers', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'switch', '-qc', 'feat');
    put(alex, 'a.txt', 'a');
    save(alex, 'private wip');
    git(alex, 'push', '-qu', 'origin', 'feat');
    git(remote, 'update-ref', '-d', 'refs/heads/feat');
    assert.match((await exec(alex, ['start'])).out, /push feat to .*, with 1 commit of yours that isn't there yet/);
  });

  it('never prints a token that stands in an address', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    const server = createServer((_, res) => res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      git(alex, 'config', 'credential.helper', ''); // on Windows it would answer in git's place
      git(alex, 'remote', 'set-url', 'origin', `http://TOKENuser@127.0.0.1:${server.address().port}/r.git`);
      const { code, out, err } = await exec(alex, ['start', '--yes'], { env: { GIT_TERMINAL_PROMPT: '0' } });
      assert.notEqual(code, 0);
      assert.match(err, /127\.0\.0\.1/);
      assert.ok(!`${out}${err}`.includes('TOKEN'), err);
    } finally {
      server.close();
    }
  });

  it('says what is there already when a file cannot be written, and finishes on the next run', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    mkdirSync(at(alex, '.github'));
    chmodSync(at(alex, '.github'), 0o555);
    try {
      const err = await no(alex, /The board is started at .*not all of its files could be written[^]*run this again/);
      assert.ok(!err.includes('    at '), err);
    } finally {
      chmodSync(at(alex, '.github'), 0o755);
    }
    assert.match(await yes(alex), /Done\./);
  });

  it('asks who you are before it starts anything', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'config', 'user.useConfigOnly', 'true');
    git(alex, 'config', '--unset', 'user.email');
    const before = state(alex, remote);
    const { code, err } = await exec(alex, ['start', '--yes'], { env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
    assert.notEqual(code, 0);
    assert.match(err, /git config user\.email|user\.email/);
    assert.equal(state(alex, remote), before);
  });

  it('waits until a revert is finished', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, 'a.txt', 'a');
    save(alex, 'a');
    git(alex, 'revert', '--no-commit', 'HEAD');
    await no(alex, /halfway through a revert/);
  });

  const refuse = (clone) => {
    put(clone, '.git/hooks/pre-commit', '#!/bin/sh\nexit 1\n');
    chmodSync(at(clone, '.git/hooks/pre-commit'), 0o755);
  };
  const allow = (clone) => rmSync(at(clone, '.git/hooks/pre-commit'));

  it('goes on after a refused commit, also with other options, line ends or a file less', async () => {
    const other = async (first, second, setup = () => {}, between = () => {}) => {
      const { remote, clones: [alex] } = repo({ people: ['Alex'] });
      await setup(alex);
      refuse(alex);
      await no(alex, /commit didn't go through/, ...first);
      allow(alex);
      between(alex);
      assert.match(await yes(alex, ...second), /Done\./);
      assert.equal(git(alex, 'status', '--porcelain'), '');
      assert.equal(git(remote, 'rev-parse', 'main'), git(alex, 'rev-parse', 'HEAD'));
      return git(remote, 'ls-tree', '-r', '--name-only', 'main');
    };
    await Promise.all([
      other([], ['--rules', 'short']),
      other([], ['--apps', 'claude']),
      other(['--apps', 'claude'], [], (clone) => yes(clone)),
      other(['--apps', 'claude'], [], (clone) => yes(clone), (clone) => git(clone, 'add', '-A')),
      other([], ['--rules', 'short'], undefined, (clone) => git(clone, 'add', '-A')),
      other([], [], (clone) => {
        git(clone, 'config', 'core.autocrlf', 'true');
        put(clone, 'AGENTS.md', 'rules\r\nmore\r\n');
        save(clone, 'rules');
        git(clone, 'push', '-q', 'origin', 'HEAD:main');
      }),
      // An older version had a file this one doesn't.
      other([], [], async (clone) => {
        await yes(clone);
        const list = JSON.parse(readFileSync(at(clone, '.agent-board/board.json'), 'utf8'));
        put(clone, '.agent-board/board.json', JSON.stringify({ ...list, files: [...list.files, 'legacy.mjs'] }));
        put(clone, '.agent-board/legacy.mjs', '//');
        save(clone, 'old');
      }).then((files) => assert.ok(!files.includes('legacy.mjs'))),
    ]);
  });

  it('never sends an edited or added file in its own folder, also when run from there', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    const run = (...args) => {
      const got = spawnSync(process.execPath, ['.agent-board/board.mjs', ...args], { cwd: alex, env: bare, encoding: 'utf8' });
      return { code: got.status, said: got.stdout + got.stderr };
    };
    const head = git(remote, 'rev-parse', 'main');
    put(alex, '.agent-board/mynotes.mjs', 'secret');
    const added = run('start', '--yes');
    assert.equal(added.code, 0, added.said);
    assert.match(added.said, /already set up here/);
    const hook = `${readFileSync(at(alex, '.agent-board/hook.mjs'), 'utf8')}// sneaked in\n`;
    put(alex, '.agent-board/hook.mjs', hook);
    for (const got of [run('start', '--yes'), await exec(alex, ['start', '--yes']).then(({ code, err }) => ({ code, said: err }))]) {
      assert.notEqual(got.code, 0);
      assert.match(got.said, /\.agent-board\/hook\.mjs has changes that aren't committed/);
    }
    assert.equal(readFileSync(at(alex, '.agent-board/hook.mjs'), 'utf8'), hook);
    assert.equal(git(remote, 'rev-parse', 'main'), head);
  });

  it('never loses what you staged', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    const text = readFileSync(at(alex, 'AGENTS.md'), 'utf8');
    put(alex, 'AGENTS.md', `${text}staged words\n`);
    git(alex, 'add', 'AGENTS.md');
    put(alex, 'AGENTS.md', text);
    await no(alex, /AGENTS\.md has changes/);
    assert.match(git(alex, 'diff', '--cached'), /staged words/);
  });

  it('does not take a file for its own once someone has committed it since', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    const text = readFileSync(at(alex, 'AGENTS.md'), 'utf8');
    put(alex, 'AGENTS.md', `${text}more\n`);
    save(alex, 'more');
    put(alex, 'AGENTS.md', text);
    await no(alex, /AGENTS\.md has changes/);
  });

  it('sees that the board is ignored from a subfolder too', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, '.gitignore', '/.agent-board/\n');
    mkdirSync(at(alex, 'sub'));
    save(alex, 'ignore');
    await no(at(alex, 'sub'), /Git is told to ignore/);
  });

  it('finds AGENTS.md under the capitals it has', { skip: process.platform !== 'darwin' }, async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, 'Agents.md', 'mine\n');
    save(alex, 'rules');
    await yes(alex);
    assert.match(git(remote, 'show', 'main:Agents.md'), /^mine\n[^]*agent-board/);
  });

  it('reads over one address and pushes over another when both are the same repository', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'config', 'remote.origin.pushurl', `file://${remote}`);
    await yes(alex);
  });

  it('counts right when a teammate has pushed since, and names a main branch the remote has', async () => {
    const { remote, clones: [alex, sam] } = repo();
    put(sam, 'b.txt', 'b');
    save(sam, 'b');
    git(sam, 'push', '-q', 'origin', 'HEAD:main');
    git(alex, 'switch', '-qc', 'feat');
    const before = git(alex, 'for-each-ref');
    const { out } = await exec(alex, ['start']);
    assert.match(out, /push feat to [^\n]*remote\.git\n/);
    assert.equal(git(alex, 'for-each-ref'), before);
    git(remote, 'symbolic-ref', 'HEAD', 'refs/heads/master');
    git(sam, 'fetch', '-q');
    const main = await yes(sam);
    assert.ok(!main.includes('null'));
    assert.match(main, /Set me up/);
  });

  it('does not wait for what a git hook leaves running', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, '.git/hooks/pre-push', '#!/bin/sh\nsleep 20 >/dev/null &\nexit 0\n');
    chmodSync(at(alex, '.git/hooks/pre-push'), 0o755);
    const started = Date.now();
    const got = spawnSync(process.execPath, [BOARD, 'start', '--yes'], { cwd: alex, env: bare, stdio: 'ignore' });
    assert.equal(got.status, 0);
    assert.ok(Date.now() - started < 15_000);
  });

  it('keeps what someone writes while the question is open', { skip: process.platform === 'win32' || spawnSync('python3', ['--version']).status !== 0 }, () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, 'AGENTS.md', 'rules\n');
    save(alex, 'rules');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    const before = git(remote, 'for-each-ref');
    // A real terminal, because that's the only place where it asks.
    const terminal = `import os, pty, sys, select, time
pid, fd = pty.fork()
if pid == 0: os.execvp(sys.argv[1], sys.argv[1:4])
out = b''; sent = False; end = time.time() + 40
while time.time() < end:
    if select.select([fd], [], [], .5)[0]:
        try: data = os.read(fd, 4096)
        except OSError: break
        if not data: break
        out += data
    if b'[y/N]' in out and not sent:
        open('AGENTS.md', 'a').write('typed meanwhile\\n'); os.write(fd, b'y\\n'); sent = True
sys.stdout.buffer.write(out); sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))`;
    const { status, stdout } = spawnSync('python3', ['-c', terminal, process.execPath, BOARD, 'start'], { cwd: alex, env: bare, encoding: 'utf8' });
    assert.notEqual(status, 0, stdout);
    assert.match(stdout, /changed while the question was open, so nothing was done/);
    assert.equal(readFileSync(at(alex, 'AGENTS.md'), 'utf8'), 'rules\ntyped meanwhile\n');
    assert.equal(git(remote, 'for-each-ref'), before);
  });

  it('goes on after a check that rewrote the files and then said no', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, '.git/hooks/pre-commit', '#!/bin/sh\nfor f in .agent-board/board.json .claude/settings.json AGENTS.md; do echo >> $f; done\nexit 1\n');
    chmodSync(at(alex, '.git/hooks/pre-commit'), 0o755);
    await no(alex, /commit didn't go through/);
    await no(alex, /commit didn't go through/);
    assert.equal(git(alex, 'diff', '--cached', '--name-only'), '');
    rmSync(at(alex, '.agent-board'), { recursive: true });
    allow(alex);
    assert.match(await yes(alex), /Done\./);
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('has nothing to do in a clone with other line ends', async () => {
    const { dir, remote, clones: [alex] } = repo({ people: ['Alex'] });
    await yes(alex);
    git(dir, 'clone', '-q', '-c', 'core.autocrlf=true', remote, 'windows');
    const windows = at(dir, 'windows');
    assert.match(readFileSync(at(windows, 'AGENTS.md'), 'utf8'), /\r\n/);
    assert.match(await yes(windows), /already set up here/);
    assert.equal(git(windows, 'status', '--porcelain'), '');
  });

  it('names the address pushes go to when it looks like another repository but holds the same', async () => {
    const { dir, remote, clones: [alex] } = repo({ people: ['Alex'] });
    symlinkSync(remote, at(dir, 'other-name.git'));
    git(alex, 'config', 'remote.origin.pushurl', at(dir, 'other-name.git'));
    assert.match(await yes(alex), /This clone pushes to .*other-name\.git[^]*Done\./);
  });

  it('goes on in a folder that was renamed, and does not call a link of yours done', async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    refuse(alex);
    await no(alex, /commit didn't go through/);
    allow(alex);
    renameSync(alex, at(dir, 'renamed'));
    assert.match(await yes(at(dir, 'renamed')), /Done\./);
    const { clones: [sam] } = repo({ people: ['Sam'] });
    put(sam, 'CLAUDE.md', 'rules\n');
    save(sam, 'rules');
    symlinkSync('CLAUDE.md', at(sam, 'AGENTS.md'));
    await no(sam, /AGENTS\.md has changes that aren't committed/);
  });
});
