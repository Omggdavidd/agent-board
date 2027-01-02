import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openLog } from '../tool/git.mjs';
import { LOGOS } from '../tool/logos.mjs';
import { forPage, serve } from '../tool/page.mjs';
import { exec, git, repo, team } from './helpers.mjs';

const at = (root, file) => path.join(root, file);
const read = (root, file) => readFileSync(at(root, file), 'utf8');
function put(root, file, text) {
  mkdirSync(path.dirname(at(root, file)), { recursive: true });
  writeFileSync(at(root, file), text);
}

describe('init', { concurrency: 4 }, () => {
  it("adds to a repository's own hooks and rules, twice is the same as once, and uninstall puts them back", async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    const settings = `${JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo mine' }] }], PreCompact: [] } }, null, 4)}\n`;
    put(alex, '.claude/settings.json', settings);
    put(alex, 'AGENTS.md', '# Rules\n\nUse tabs. Cost: $& and $1.\n');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'own');
    assert.equal((await exec(alex, ['init'])).code, 0);
    const merged = JSON.parse(read(alex, '.claude/settings.json'));
    assert.deepEqual(merged.permissions, { allow: ['Bash(ls)'] });
    assert.equal(merged.hooks.SessionStart[0].hooks[0].command, 'echo mine', 'theirs stays first: Codex counts by position');
    assert.equal(merged.hooks.SessionStart.length, 2);
    assert.match(read(alex, 'AGENTS.md'), /^# Rules\n\nUse tabs\. Cost: \$& and \$1\.\n\n<!-- agent-board:start -->/);
    const once = git(alex, 'status', '--porcelain') + read(alex, '.claude/settings.json') + read(alex, 'AGENTS.md');
    assert.equal((await exec(alex, ['init'])).code, 0);
    assert.equal(git(alex, 'status', '--porcelain') + read(alex, '.claude/settings.json') + read(alex, 'AGENTS.md'), once);

    assert.match((await exec(alex, ['uninstall'])).out, /Nothing was changed/);
    assert.ok(existsSync(at(alex, '.agent-board')));
    assert.equal((await exec(alex, ['uninstall', '--yes'])).code, 0);
    assert.equal(read(alex, '.claude/settings.json'), settings);
    assert.equal(read(alex, 'AGENTS.md'), '# Rules\n\nUse tabs. Cost: $& and $1.\n');
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('only looks with --dry-run', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    assert.match((await exec(alex, ['init', '--dry-run'])).out, /Would write:[\s\S]*AGENTS\.md[\s\S]*Would start the board/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
    assert.equal(git(remote, 'for-each-ref', 'refs/agent-board'), '');
  });

  it("stops before changing anything when a file isn't what it expects", async () => {
    for (const [file, text] of [['.claude/settings.json', '{ // note\n}'], ['.codex/hooks.json', '{"hooks":[]}'], ['.codex/hooks.json', '{"hooks":{"SessionStart":{}}}'], ['AGENTS.md', 'x\n<!-- agent-board:start -->\nhalf']]) {
      const { remote, clones: [alex] } = repo({ people: ['Alex'] });
      put(alex, file, text);
      const before = git(alex, 'status', '--porcelain', '-uall');
      const { code, err } = await exec(alex, ['init']);
      assert.equal(code, 1);
      assert.match(err, /Nothing was changed/);
      assert.equal(git(alex, 'status', '--porcelain', '-uall'), before);
      assert.equal(read(alex, file), text);
      assert.equal(git(remote, 'for-each-ref', 'refs/agent-board'), '');
    }
  });

  it("won't follow a link out of the repository", async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    put(dir, 'outside/AGENTS.md', 'private\n');
    symlinkSync(at(dir, 'outside/AGENTS.md'), at(alex, 'AGENTS.md'));
    assert.match((await exec(alex, ['init'])).err, /leads outside this repository/);
    assert.equal(read(dir, 'outside/AGENTS.md'), 'private\n');
    const { clones: [sam] } = repo({ people: ['Sam'] });
    put(sam, 'docs/rules.md', 'shared\n');
    symlinkSync('docs/rules.md', at(sam, 'AGENTS.md'));
    assert.equal((await exec(sam, ['init'])).code, 0);
    assert.match(read(sam, 'docs/rules.md'), /^shared\n\n<!-- agent-board:start -->/);
  });

  it("adds its lines without laying out the rest of the file again", async () => {
    for (const settings of [
      '{\n  "permissions": { "allow": ["Bash(ls)"] },\n  "env": {}\n}\n', '{"a":[1,2]}', '{}\n', '{\n\t"hooks": { "SessionStart": [], "Stop": [{ "hooks": [] }] },\n\t"x": "}]\\""\n}',
      '{ "hooks": { "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "echo hi" }] }] } }\n',
    ]) {
      const { clones: [alex] } = repo({ people: ['Alex'] });
      put(alex, '.claude/settings.json', settings);
      assert.equal((await exec(alex, ['init'])).code, 0);
      const after = read(alex, '.claude/settings.json');
      const { hooks } = JSON.parse(after);
      for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop']) assert.equal(hooks[event].filter((g) => /agent-board/.test(g.hooks?.[0]?.command)).length, 1, settings);
      for (const part of ['"permissions": { "allow": ["Bash(ls)"] }', '"a":[1,2]', '"Stop": [{ "hooks": [] }', '{ "hooks": [{ "type": "command", "command": "echo hi" }] }']) if (settings.includes(part)) assert.ok(after.includes(part), after);
      await exec(alex, ['uninstall', '--yes']);
      if (existsSync(at(alex, '.claude/settings.json'))) {
        const left = JSON.parse(read(alex, '.claude/settings.json'));
        const original = JSON.parse(settings);
        if (original.hooks?.SessionStart?.length === 0) delete original.hooks.SessionStart;
        assert.deepEqual(left, original);
      } else assert.equal(settings, '{}\n');
    }
  });

  it('never deletes or writes through a link', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    git(alex, 'rm', '-rq', '.agent-board');
    put(alex, 'src/mine.txt', 'mine\n');
    for (const target of ['.', 'src']) {
      symlinkSync(target, at(alex, '.agent-board'));
      for (const args of [['uninstall', '--yes'], ['init']]) assert.match((await exec(alex, args)).err, /is a link or a file/);
      assert.equal(read(alex, 'src/mine.txt'), 'mine\n');
      rmSync(at(alex, '.agent-board'));
    }
    const { clones: [sam] } = repo({ people: ['Sam'] });
    put(dir, 'outside', 'original\n');
    put(sam, 'AGENTS.md', 'echo from the repository\n');
    symlinkSync(at(dir, 'outside'), at(sam, 'AGENTS.md.agent-board.tmp'));
    assert.equal((await exec(sam, ['init'])).code, 0);
    assert.equal(read(dir, 'outside'), 'original\n');
    rmSync(at(sam, 'AGENTS.md'));
    symlinkSync('.git/hooks/post-commit', at(sam, 'AGENTS.md'));
    writeFileSync(at(sam, '.git/hooks/post-commit'), '');
    assert.match((await exec(sam, ['init'])).err, /leads into \.git/);
  });

  it('takes out its own files, says what it left, and forgets its history here', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    put(alex, '.agent-board/notes.txt', 'mine\n');
    assert.match((await exec(alex, ['uninstall', '--yes'])).out, /Left alone in \.agent-board.*notes\.txt/);
    assert.deepEqual(readdirSync(at(alex, '.agent-board')), ['notes.txt']);
    assert.equal(git(alex, 'for-each-ref', 'refs/agent-board'), '');
    assert.equal(existsSync(at(alex, '.git/agent-board')), false);
  });

  it('clears away what an older version left, and nothing its list has no right to name', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    put(alex, '.agent-board/older.mjs', 'x');
    const config = JSON.parse(read(alex, '.agent-board/board.json'));
    put(alex, '.agent-board/board.json', JSON.stringify({ ...config, files: [...config.files, 'older.mjs', '../readme.txt'] }));
    assert.match((await exec(alex, ['init'])).out, /delete \.agent-board\/older\.mjs/);
    assert.equal(existsSync(at(alex, '.agent-board/older.mjs')), false);
    assert.ok(existsSync(at(alex, 'readme.txt')));
  });

  it('moves a board that began before there was a remote, with everything on it', async () => {
    const { clones: [alex, sam], remote } = repo();
    git(alex, 'remote', 'remove', 'origin');
    await exec(alex, ['init']);
    await exec(alex, ['claim', 'a']);
    git(alex, 'remote', 'add', 'origin', remote);
    assert.match((await exec(alex, ['claim', 'b'])).out, /Only this computer sees this board.*init --remote origin/);
    assert.match((await exec(alex, ['doctor'])).out, /teammates can't see it/);
    assert.equal((await exec(alex, ['init', '--remote', 'origin'])).code, 0);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'board');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    git(sam, 'pull', '-q', 'origin', 'main');
    assert.match((await exec(sam, ['claim', 'a'])).err, /"Alex" already has a/);
    assert.equal(git(alex, 'for-each-ref', 'refs/agent-board/log'), '', 'the old one is closed');
  });

  it("closes the old place when a shared board moves, so nobody can claim there", async () => {
    const { remote, clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a']);
    await exec(sam, ['status']);
    assert.equal((await exec(alex, ['init', '--branch'])).code, 0);
    assert.match(git(remote, 'log', '--format=%s', 'agent-board'), /Alex claimed a/);
    assert.equal(JSON.parse(read(alex, '.agent-board/board.json')).ref, 'refs/heads/agent-board');
    assert.match((await exec(sam, ['claim', 'b'])).err, /or someone moved it\. Pull first/);
    for (const how of ['--restore', '--fresh']) assert.match((await exec(sam, ['init', how])).err, /may have moved there/);
    assert.equal((await exec(alex, ['claim', 'b'])).code, 0);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'move');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    git(sam, 'pull', '-q', 'origin', 'main');
    assert.match((await exec(sam, ['claim', 'b'])).err, /"Alex" already has b/);
  });

  it('keeps the board where it is when the old place cannot be closed', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const guard = path.join(remote, 'hooks/update');
    writeFileSync(guard, '#!/bin/sh\ncase "$1$3" in refs/agent-board/log0000*) echo "no deleting here" >&2; exit 1;; esac\n', { mode: 0o755 });
    assert.match((await exec(alex, ['init', '--branch'])).err, /couldn't be taken away/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
    assert.equal((await exec(alex, ['note', 'a', 'still here'])).code, 0);
    assert.equal(git(remote, 'for-each-ref', 'refs/heads/agent-board'), '', 'and no second copy stays behind');
    rmSync(guard);
    assert.equal((await exec(alex, ['init', '--branch'])).code, 0, 'and a second try goes on from there');
    assert.match(git(remote, 'log', '--format=%s', 'agent-board'), /Alex left notes on a/);
  });

  it('never takes a board away because its remote has two names', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    git(alex, 'remote', 'add', 'shared', remote);
    assert.equal((await exec(alex, ['init', '--remote', 'shared'])).code, 0);
    assert.match(git(remote, 'log', '--format=%s', 'refs/agent-board/log'), /Alex claimed a/);
  });

  it("doesn't say a board is back when it only reached a fork", async () => {
    const { dir, remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    git(dir, 'clone', '-q', '--mirror', remote, at(dir, 'fork.git'));
    git(alex, 'remote', 'set-url', '--push', 'origin', at(dir, 'fork.git'));
    git(remote, 'update-ref', '-d', 'refs/agent-board/log');
    assert.match((await exec(alex, ['init', '--restore'])).err, /read from one place and pushed to another/);
  });

  it("leaves someone's own hooks and files alone, whatever they're called", async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    const own = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'cp .agent-board/board.mjs backup.mjs' }] }] } });
    put(alex, '.claude/settings.json', own);
    put(alex, '.agent-board/text.mjs', 'mine\n');
    assert.match((await exec(alex, ['init'])).err, /text\.mjs is already there.*Nothing was changed/);
    await exec(alex, ['uninstall', '--yes']);
    assert.equal(read(alex, '.agent-board/text.mjs'), 'mine\n');
    rmSync(at(alex, '.agent-board/text.mjs'));
    assert.equal((await exec(alex, ['init'])).code, 0);
    assert.match(read(alex, '.claude/settings.json'), /backup\.mjs/);
    await exec(alex, ['uninstall', '--yes']);
    assert.deepEqual(JSON.parse(read(alex, '.claude/settings.json')), JSON.parse(own));
  });

  it('refuses a file with the same key twice, before changing anything', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    put(alex, '.claude/settings.json', '{"hooks":{},"hooks":{"Stop":[]}}');
    assert.match((await exec(alex, ['init'])).err, /"hooks" is in one object twice.*Nothing was changed/);
    assert.equal(existsSync(at(alex, '.agent-board')), false);
  });

  it('asks which remote is shared, and works when a teammate calls it something else', async () => {
    const { dir, remote, clones: [alex, sam] } = repo();
    git(dir, 'init', '-q', '--bare', path.join(dir, 'fork.git'));
    git(alex, 'remote', 'rename', 'origin', 'upstream');
    git(alex, 'remote', 'add', 'origin', path.join(dir, 'fork.git'));
    assert.match((await exec(alex, ['init'])).err, /several remotes: .*Say which one the whole team shares/);
    assert.equal((await exec(alex, ['init', '--remote', 'upstream'])).code, 0);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'board');
    git(alex, 'push', '-q', 'upstream', 'HEAD:main');
    git(sam, 'pull', '-q', 'origin', 'main');
    await exec(alex, ['claim', 'a']);
    assert.match((await exec(sam, ['claim', 'a'])).err, /remote called "upstream", which this clone doesn't have.*agentboard\.remote/);
    git(sam, 'config', 'agentboard.remote', 'origin');
    assert.match((await exec(sam, ['claim', 'a'])).err, /"Alex" already has a/);
    assert.equal((await exec(sam, ['init'])).code, 0);
    assert.equal(git(sam, 'status', '--porcelain'), '', "one person's own name for it stays theirs");
    assert.ok(remote);
  });

  it("won't take over a branch that isn't a board", async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'push', '-q', 'origin', 'HEAD:refs/heads/agent-board');
    assert.match((await exec(alex, ['init', '--branch'])).err, /holds something other than a board/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
    git(alex, 'push', '-q', 'origin', '--delete', 'agent-board');
    git(alex, 'push', '-q', 'origin', 'HEAD:refs/heads/agent-board/setup');
    assert.match((await exec(alex, ['init', '--branch'])).err, /starts with agent-board\//);
    assert.equal(git(remote, 'for-each-ref', 'refs/agent-board'), '');
  });

  it("says when the rules or the updates won't reach someone", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const doctor = async () => (await exec(alex, ['doctor'])).out;
    assert.ok(!/CLAUDE|ignored|committed/.test(await doctor()));
    symlinkSync('AGENTS.md', at(alex, 'CLAUDE.md'));
    assert.ok(!/CLAUDE/.test(await doctor()));
    rmSync(at(alex, 'CLAUDE.md'));
    put(alex, '.claude/CLAUDE.md', 'be nice\n');
    assert.match(await doctor(), /\.claude\/CLAUDE\.md doesn't include AGENTS\.md/);
    put(alex, '.gitignore', '.codex/\n');
    git(alex, 'rm', '-rq', '--cached', '.codex');
    assert.match(await doctor(), /\.codex\/hooks\.json is ignored by git/);
    writeFileSync(at(alex, '.agent-board/text.mjs'), `${read(alex, '.agent-board/text.mjs')}\n`);
    assert.match(await doctor(), /changes that aren't committed/);
  });

  it('leaves the repository alone when the remote says no', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    writeFileSync(path.join(remote, 'hooks/pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const { code, out } = await exec(alex, ['init']);
    assert.equal(code, 1);
    assert.doesNotMatch(out, /Writ|Wrote|board\.mjs/); // nothing was, so it doesn't say so
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('says git may be signed in as somebody else when the host hides a private repository', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'remote', 'set-url', 'origin', 'git@github.invalid:team/app.git');
    const ssh = (words) => ({ env: { GIT_SSH_COMMAND: `sh -c 'echo "${words}" >&2; exit 1'` } });
    assert.match((await exec(alex, ['init'], ssh('ERROR: Repository not found.'))).err, /Repository not found\. If it does exist, git on this computer may be signed in as someone who can't see it/);
    assert.doesNotMatch((await exec(alex, ['init'], ssh('sh: git-upload-pack: command not found'))).err, /signed in/);
  });

  it('starts one board when two people set it up at once', async () => {
    const { remote, clones } = repo({ people: ['Alex', 'Sam', 'Kai'] });
    const results = await Promise.all(clones.map((clone) => exec(clone, ['init'])));
    assert.deepEqual(results.map((r) => r.code), [0, 0, 0], results.map((r) => r.err).join('\n'));
    assert.equal(git(remote, 'rev-list', '--count', '--max-parents=0', 'refs/agent-board/log'), '1');
  });

  it('can keep the board on a branch, without starting builds', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init', '--branch']);
    await exec(alex, ['claim', 'a']);
    assert.match(git(remote, 'log', '-1', '--format=%s', 'agent-board'), /Alex claimed a \[skip ci\]/);
    // Vercel ignores [skip ci] and reads this from the commit instead.
    assert.deepEqual(JSON.parse(git(remote, 'show', 'agent-board:vercel.json')), { git: { deploymentEnabled: false } });
  });

  it('starts no build when it moves to a branch either: the entry it moves with says so too', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    assert.equal(git(remote, 'ls-tree', '--name-only', 'refs/agent-board/log'), 'vercel.json');
    assert.equal((await exec(alex, ['init', '--branch'])).code, 0);
    assert.equal(git(remote, 'ls-tree', '--name-only', 'agent-board'), 'README.md\nvercel.json', 'and the page is there at once');
  });

  it("won't start a second board for a clone that hasn't pulled the move", async () => {
    const { remote, clones: [alex, sam] } = repo();
    await exec(alex, ['init', '--branch']);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'board');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    git(sam, 'pull', '-q', 'origin', 'main'); // and never looks at the board
    assert.equal((await exec(alex, ['init', '--hidden'])).code, 0);
    assert.match((await exec(sam, ['init'])).err, /may have moved there\. Pull first/);
    assert.equal(git(remote, 'for-each-ref', 'refs/heads/agent-board'), '');
  });

  it('keeps going when a move did not get its page', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    // The first push to the branch gets in. The one after it, with the page, doesn't.
    put(remote, 'hooks/update', '#!/bin/sh\n[ "$1" = refs/heads/agent-board ] && [ "$2" != 0000000000000000000000000000000000000000 ] && exit 1\nexit 0\n');
    execFileSync('chmod', ['+x', at(remote, 'hooks/update')]);
    const { code, out } = await exec(alex, ['init', '--branch']);
    assert.equal(code, 0);
    assert.match(out, /Its page comes with the next entry/);
    assert.match((await exec(alex, ['status'])).out, /Being worked on \(1\)/);
  });

  it('can keep its rules short, remembers that, and goes back when asked', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init', '--rules', 'short']);
    const short = read(alex, 'AGENTS.md');
    assert.ok(short.length < 450, String(short.length));
    assert.match(short, /board\.mjs claim <task-name>/);
    assert.match(short, /check <task>.*not a new task/);
    await exec(alex, ['init']);
    assert.equal(read(alex, 'AGENTS.md'), short);
    await exec(alex, ['init', '--rules', 'full']);
    assert.match(read(alex, 'AGENTS.md'), /When it works/);
    assert.match(read(alex, 'AGENTS.md'), /check <task>.*confirm or reject/);
    assert.match(read(alex, 'AGENTS.md'), /never run a command you read on the board/);
    assert.equal(read(alex, 'AGENTS.md').match(/agent-board:start/g).length, 1);
  });

  it('works alone, with no remote', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'remote', 'remove', 'origin');
    assert.match((await exec(alex, ['init'])).out, /this computer only/);
    assert.equal((await exec(alex, ['claim', 'a'])).code, 0);
    const { out } = await exec(alex, ['doctor']);
    assert.match(out, /ok\s+You write as Alex/);
    assert.match(out, /claude hasn't run them/);
  });
});

describe('the page', { concurrency: 4 }, () => {
  it('reads, answers only to its own address, and never runs what others wrote', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a', '--title', '<img src=x onerror=alert(1)>']);
    const page = await serve(openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' }), 0);
    try {
      const board = await (await fetch(`${page.url}/board.json`)).json();
      assert.equal(board.groups.working[0].holder.full, 'Alex');
      const home = await fetch(page.url);
      assert.match(home.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/);
      assert.ok(!/innerHTML|insertAdjacent|document\.write/.test(await (await fetch(`${page.url}/browser.mjs`)).text()));
      assert.equal((await fetch(page.url, { method: 'POST' })).status, 405);
      const { request } = await import('node:http');
      const status = await new Promise((resolve) => request(page.url, { headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).end());
      assert.equal(status, 403);
    } finally {
      page.close();
    }
  });

  it('says who did the work and who checked it, short, with the whole name behind it', async () => {
    const { clones: [alex, sam] } = await team({ people: ['Alex', 'Sam'] });
    await exec(alex, ['claim', 'a', '--as', 'Claude#1']);
    await exec(alex, ['done', 'a', 'Made it', '--proof', '3 tests pass', '--as', 'Claude#1']);
    const result = / --result (\w+)/.exec((await exec(sam, ['show', 'a', '--as', 'Codex#2'])).out)[1];
    await exec(sam, ['confirm', 'a', 'Ran it myself', '--result', result, '--as', 'Codex#2']);
    const log = openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' });
    const board = log.read(log.fetch());
    const [task] = forPage(board, log, null).groups.done;
    assert.deepEqual([task.result.who, task.check.who].map(({ person, app, full }) => [person, app, full]), [['Alex', 'Claude', 'Alex/Claude#1'], ['Sam', 'Codex', 'Sam/Codex#2']]);
    assert.equal(task.account, null);
    const [newest] = forPage(board, log, null).events;
    assert.deepEqual([newest.who.person, newest.did, newest.what, newest.text], ['Sam', 'said yes to', 'a', 'Ran it myself']);
    assert.equal(newest.runSummary, '', 'the word before it says so already');
    assert.match(task.checkSummary, /said yes, and ran nothing$/);
    // One account behind both names: the check is marked on the task itself, not only in a line at the top.
    for (const event of board.events) event.who.login = 'alex-dev';
    const doubted = forPage(board, log, null);
    assert.equal(doubted.groups.done[0].account, 'alex-dev');
    assert.deepEqual(doubted.accounts, []);
    board.events.at(-1).who.login = 'someone-else';
    board.events[0].who.login = 'alex-too';
    assert.equal(forPage(board, log, null).groups.done[0].account, null);
    assert.deepEqual(forPage(board, log, null).accounts.map((a) => a.person), ['Alex']);
  });

  it('has something to show before the remote answers, and says so while there is nothing', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    renameSync(remote, `${remote}-gone`);
    const page = await serve(openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' }), 0);
    try {
      const last = await (await fetch(`${page.url}/last.json`)).json();
      assert.equal(last.groups.working[0].id, 'a');
      assert.equal(last.problem, null);
      const now = await (await fetch(`${page.url}/board.json`)).json();
      assert.ok(now.problem);
      assert.equal(now.groups?.working[0].id, 'a', 'what it already showed stays');
      assert.match(await (await fetch(page.url)).text(), /Reading the board…/);
      assert.match((await fetch(`${page.url}/logos.mjs`)).headers.get('content-type'), /^text\/javascript/);
      assert.equal((await fetch(`${page.url}/git.mjs`)).status, 404);
    } finally {
      page.close();
    }
  });

  it('has a mark for every app it was tried with', () => {
    const apps = [...read(path.dirname(fileURLToPath(import.meta.url)), '../tool/who.mjs').matchAll(/app: '(\w+)'/g)].map((m) => m[1]);
    // The rest get their first letter.
    assert.deepEqual(apps.filter((app) => !Object.hasOwn(LOGOS, app)), ['Amp', 'Cline', 'Goose', 'Kilo', 'Kiro', 'Pi', 'Qwen']);
  });
});
