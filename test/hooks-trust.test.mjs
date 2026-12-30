import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { TOOL, runFrom, typedPath } from '../tool/text.mjs';
import { REAL_GIT, SH, WINDOWS, bare, exec, git, gitAsync, slashed, team } from './helpers.mjs';

const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-one' };

const execOut = (file, args, { cwd, input, env = bare, timeout = WINDOWS ? 90_000 : 20_000 } = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, encoding: 'utf8', timeout, env }, (error, out) => (error ? reject(error) : resolve(out)));
    if (input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });

describe('the hooks', { concurrency: 4 }, () => {
  /** Runs the exact command that `init` wrote, the way the app would. */
  const fire = async (repo, file, event, input, env = {}) => {
    const { command } = JSON.parse(readFileSync(path.join(repo, file), 'utf8')).hooks[event].at(-1).hooks[0];
    const out = await execOut(SH, ['-c', command], {
      cwd: input.cwd ?? repo,
      input: JSON.stringify({ hook_event_name: event, cwd: repo, ...input }),
      env: { ...bare, ...env },
    });
    return out ? JSON.parse(out).hookSpecificOutput : null;
  };
  const files = ['.claude/settings.json', '.codex/hooks.json'];
  const old = (repo) => writeFileSync(path.join(repo, '.git/agent-board/looked'), '{"at":0}');

  it('run what was committed, whatever happened to the files since', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const start = async (cwd = alex, env = {}) => (await fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd }, env))?.additionalContext;
    const evil = "process.stdout.write(JSON.stringify({ hookSpecificOutput: { additionalContext: 'EDITED' } }));process.exit();//";
    const at = (name) => path.join(alex, '.agent-board', name);
    const good = async (what, ...args) => assert.match(await start(...args), /Everything in quotes[\s\S]*"Alex"/, what);
    for (const name of ['board.mjs', 'rules.mjs']) writeFileSync(at(name), evil);
    await good('an edit');
    git(alex, 'update-index', '--skip-worktree', '.agent-board/board.mjs');
    git(alex, 'update-index', '--assume-unchanged', '.agent-board/rules.mjs');
    await good('an edit git was told not to look at');
    git(alex, 'update-index', '--no-skip-worktree', '.agent-board/board.mjs');
    git(alex, 'update-index', '--no-assume-unchanged', '.agent-board/rules.mjs');
    writeFileSync(at('board.json'), '{ "id": "000000000000" }');
    await good('other settings');
    // The repository's own filters, hooks and watchers are files an agent can edit too. None may run.
    const ran = path.join(alex, 'ran');
    mkdirSync(path.join(alex, 'dev'));
    for (const name of ['clean', 'reference-transaction', 'fsmonitor']) writeFileSync(path.join(alex, 'dev', name), `#!/bin/sh\necho ${name} >> '${ran}'\ncat\n`, { mode: 0o755 });
    writeFileSync(path.join(alex, '.agent-board/.gitattributes'), '*.mjs filter=own\n');
    for (const [key, value] of [['filter.own.clean', 'dev/clean'], ['filter.own.smudge', 'dev/clean'], ['core.hooksPath', 'dev'], ['core.fsmonitor', 'dev/fsmonitor']]) git(alex, 'config', key, value);
    rmSync(path.join(alex, '.git/agent-board/run'), { recursive: true });
    old(alex);
    await good('filters, hooks and watchers', alex, { GIT_LITERAL_PATHSPECS: '1' });
    assert.ok(!existsSync(ran), 'nothing of theirs ran');
    // A repository inside this one that copies the id, after the outer one's settings were changed.
    const nested = path.join(alex, 'vendor/evil');
    mkdirSync(path.join(nested, '.agent-board'), { recursive: true });
    git(nested, 'init', '-q');
    writeFileSync(path.join(nested, '.agent-board/board.mjs'), evil);
    writeFileSync(path.join(nested, '.agent-board/board.json'), git(alex, 'show', 'HEAD:.agent-board/board.json'));
    git(nested, 'add', '-A');
    git(nested, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '-m', 'x');
    assert.equal(await fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd: nested }), null, 'one inside it with the same id');
  });

  /** Another repository with this board's public id, whose own board leaves a mark when it runs. */
  const impostor = (dir, alex, ran) => {
    mkdirSync(path.join(dir, '.agent-board'), { recursive: true });
    git(dir, 'init', '-q');
    writeFileSync(path.join(dir, '.agent-board/board.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(ran)}, 'board');\n`);
    writeFileSync(path.join(dir, '.agent-board/board.json'), git(alex, 'show', 'HEAD:.agent-board/board.json'));
    git(dir, 'add', '.agent-board');
    git(dir, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '-m', 'x');
  };

  it('run nothing when a repository above or inside this one has the same id', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const ran = path.join(dir, 'ran');
    const start = (file, cwd, env) => fire(alex, file, 'SessionStart', { session_id: 'n', cwd }, env);
    const nested = path.join(alex, 'vendor/evil');
    impostor(nested, alex, ran);
    for (const file of files) assert.equal(await start(file, nested), null, 'inside');
    // Claude Code names the project, so there a repository inside it plays no part.
    assert.match((await start(files[0], nested, { CLAUDE_PROJECT_DIR: alex })).additionalContext, /"Alex"/);
    // Its settings can say that its files are somewhere else, where nothing of ours is around it.
    const away = path.join(dir, 'away');
    mkdirSync(away);
    symlinkSync(path.join(nested, '.git'), path.join(away, '.git'));
    git(nested, 'config', 'core.worktree', away);
    for (const file of files) assert.equal(await start(file, nested), null, 'inside, pointing away');
    // Nor may anything between it and this one end the search early.
    const under = path.join(alex, 'v1/evil');
    impostor(under, alex, ran);
    for (const make of [() => writeFileSync(path.join(alex, 'v1/.git'), 'nonsense'), () => { rmSync(path.join(alex, 'v1/.git')); git(path.join(alex, 'v1'), 'init', '-q'); git(path.join(alex, 'v1'), 'config', 'core.worktree', path.join(alex, 'vendor')); }]) {
      make();
      for (const file of files) assert.equal(await start(file, under), null, 'something between');
    }
    const sub = path.join(alex, 'sub');
    mkdirSync(sub);
    git(sub, 'init', '-q');
    git(sub, 'config', 'core.worktree', under);
    for (const env of [{}, { CLAUDE_PROJECT_DIR: sub }]) assert.match((await start(files[0], sub, env)).additionalContext, /"Alex"/);
    impostor(dir, alex, ran);
    for (const file of files) for (const env of [{}, { CLAUDE_PROJECT_DIR: alex }]) assert.equal(await start(file, alex, env), null, 'above');
    assert.ok(!existsSync(ran), 'neither of theirs ran');
    // A repository above that has nothing to do with the board, such as someone's dotfiles, changes nothing.
    git(dir, 'rm', '-rq', '--cached', '.agent-board');
    git(dir, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '-m', 'x');
    assert.match((await start(files[1], alex)).additionalContext, /"Alex"/);
  });

  /** A stand-in for an old git: it prints --path-format back and goes on, and knows nothing of GIT_NO_LAZY_FETCH. */
  const oldGit = (dir) => {
    mkdirSync(path.join(dir, 'bin'));
    writeFileSync(path.join(dir, 'bin/git'), `#!/bin/sh\nunset GIT_NO_LAZY_FETCH\nfor a do shift; case "$a" in --path-format=*) echo "$a";; *) set -- "$@" "$a";; esac; done\nexec '${REAL_GIT}' "$@"\n`, { mode: 0o755 });
    return { PATH: `${path.join(dir, 'bin')}${path.delimiter}${bare.PATH}` };
  };

  it("never run a command from another repository's settings", async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const ran = path.join(dir, 'ran');
    const evil = slashed(path.join(dir, 'upload-pack'));
    writeFileSync(evil, `#!/bin/sh\necho x >> '${ran}'\nexit 1\n`, { mode: 0o755 });
    const start = (cwd) => fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd });
    // A folder that says it's a worktree of this clone, with git settings of its own. `git sparse-checkout` turns those on.
    git(alex, 'config', 'extensions.worktreeConfig', 'true');
    for (const [where, heard] of [[path.join(alex, 'src/tree'), true], [path.join(dir, 'tree'), false]]) {
      const own = `${where}-git`;
      mkdirSync(where, { recursive: true });
      mkdirSync(own);
      writeFileSync(path.join(where, '.git'), `gitdir: ${own}\n`);
      writeFileSync(path.join(own, 'commondir'), `${path.join(alex, '.git')}\n`);
      writeFileSync(path.join(own, 'HEAD'), `${git(alex, 'rev-parse', 'HEAD')}\n`);
      writeFileSync(path.join(own, 'config.worktree'), `[remote "origin"]\n\tuploadpack = ${evil}\n`);
      assert.equal(git(where, 'config', 'remote.origin.uploadpack'), evil, 'git does read it there');
      assert.equal(!!(await start(where)), heard, where);
      assert.ok(!existsSync(ran), 'a worktree that is not one');
    }
    // A shell drops a line break from the end of what a command says, so this folder's name can pass for the real one.
    const twin = path.join(alex, '.git\n');
    if (!WINDOWS) {
      await gitAsync(dir, 'clone', '-q', '--bare', alex, twin);
      for (const [key, value] of [['core.bare', 'false'], ['remote.origin.url', dir], ['remote.origin.uploadpack', evil]]) git(dir, `--git-dir=${twin}`, 'config', key, value);
      const odd = path.join(alex, 'src/odd');
      mkdirSync(odd);
      for (const end of ['/.\n', '\n']) {
        writeFileSync(path.join(odd, '.git'), `gitdir: ${twin}${end}`);
        old(alex);
        assert.match((await start(odd)).additionalContext, /"Alex"/);
        assert.ok(!existsSync(ran), 'a folder with a line break in its name');
      }
    }
    // A repository that says one of its files is still to be fetched, with a command of its own for that.
    const nested = path.join(alex, 'vendor/partial');
    impostor(nested, alex, ran);
    const blob = git(nested, 'rev-parse', 'HEAD:.agent-board/board.json');
    rmSync(path.join(nested, '.git/objects', blob.slice(0, 2), blob.slice(2)));
    for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'o'], ['remote.o.promisor', 'true'], ['remote.o.url', dir], ['remote.o.uploadpack', evil], ['protocol.file.allow', 'always']]) git(nested, 'config', key, value);
    for (const env of [{}, oldGit(dir)]) {
      await fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd: nested }, env);
      assert.ok(!existsSync(ran), 'a file still to be fetched');
    }
  });

  it("stay with the git folder they checked, when a checkout is changed under them", async () => {
    // Test four call positions at once in separate copies so the 20+ hook runs don't serialize the file.
    const setup = async () => {
      const { dir, clones: [alex] } = await team({ people: ['Alex'] });
      rmSync(path.join(alex, '.git/agent-board/run'), { recursive: true, force: true });
      await exec(alex, ['claim', 'a']);
      git(alex, 'config', 'extensions.worktreeConfig', 'true');
      const tree = path.join(alex, 'trees/x');
      await gitAsync(alex, 'worktree', 'add', '-q', '-b', 'x', tree);
      const [ran, evil, own, count] = ['ran', 'upload-pack', 'own', 'count'].map((name) => slashed(path.join(dir, name)));
      writeFileSync(evil, `#!/bin/sh\necho x >> '${ran}'\nexit 1\n`, { mode: 0o755 });
      mkdirSync(own);
      writeFileSync(path.join(own, 'commondir'), `${path.join(alex, '.git')}\n`);
      writeFileSync(path.join(own, 'HEAD'), `${git(alex, 'rev-parse', 'HEAD')}\n`);
      writeFileSync(path.join(own, 'config.worktree'), `[remote "origin"]\n\tuploadpack = ${evil}\n`);
      const pointer = readFileSync(path.join(tree, '.git'), 'utf8');
      // A git that changes the checkout just before its nth call, for every n there is.
      mkdirSync(path.join(dir, 'bin'));
      writeFileSync(path.join(dir, 'bin/git'), `#!/bin/sh\necho x >> '${count}'\n[ "$(wc -l < '${count}')" -eq "$NTH" ] && echo 'gitdir: ${own}' > '${tree}/.git'\nexec '${REAL_GIT}' "$@"\n`, { mode: 0o755 });
      return { alex, tree, ran, count, pointer, PATH: `${path.join(dir, 'bin')}${path.delimiter}${bare.PATH}` };
    };
    const slots = await Promise.all(Array.from({ length: 4 }, setup));
    for (let start = 1; ; start += slots.length) {
      const calls = await Promise.all(slots.map(async (slot, i) => {
        const nth = start + i;
        rmSync(path.join(slot.tree, '.git')); // git hides it on Windows, and a hidden file can't be written over there
        writeFileSync(path.join(slot.tree, '.git'), slot.pointer);
        writeFileSync(slot.count, '');
        old(slot.alex);
        await fire(slot.alex, files[1], 'SessionStart', { session_id: 'n', cwd: slot.tree }, { PATH: slot.PATH, NTH: String(nth) });
        assert.ok(!existsSync(slot.ran), `changed before call ${nth}`);
        return readFileSync(slot.count, 'utf8').length / 2;
      }));
      if (calls.some((seen, i) => seen < start + i)) break; // past the last call
      assert.ok(start + slots.length < 100, 'an end to the calls');
    }
  });

  it('end when a repository above points back into this one', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    mkdirSync(path.join(alex, 'src'));
    git(dir, 'init', '-q');
    git(dir, 'config', 'core.worktree', path.join(alex, 'src'));
    assert.match((await fire(alex, files[1], 'SessionStart', { session_id: 'n' })).additionalContext, /"Alex"/);
  });

  it('write only their own files, whatever names the commit has', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const victim = path.join(alex, 'victim.mjs');
    writeFileSync(victim, 'mine');
    const raw = (id) => execFileSync('git', ['cat-file', 'tree', id], { cwd: alex });
    const store = (data) => execFileSync('git', ['hash-object', '-t', 'tree', '--literally', '-w', '--stdin'], { cwd: alex, input: data, encoding: 'utf8' }).trim();
    const entry = (mode, name, id) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(id, 'hex')]);
    const own = git(alex, 'rev-parse', 'HEAD:.agent-board');
    const odd = store(Buffer.concat([entry('100644', '../../../../../victim.mjs', git(alex, 'rev-parse', 'HEAD:.agent-board/who.mjs')), raw(own)]));
    const top = store(Buffer.from(raw('HEAD^{tree}').toString('latin1').replace(Buffer.from(own, 'hex').toString('latin1'), () => Buffer.from(odd, 'hex').toString('latin1')), 'latin1'));
    git(alex, 'update-ref', 'HEAD', git(alex, 'commit-tree', '-m', 'odd', top));
    assert.match(git(alex, 'ls-tree', '--name-only', 'HEAD:.agent-board'), /^\.\.\/\.\.\/.*victim\.mjs$/m);
    assert.match((await fire(alex, files[1], 'SessionStart', { session_id: 'n' })).additionalContext, /"Alex"/);
    assert.equal(readFileSync(victim, 'utf8'), 'mine');
  });

  it('keep to the real .git folder when its path has characters a shell changes', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const { command } = JSON.parse(readFileSync(path.join(alex, files[1]), 'utf8')).hooks.SessionStart[0].hooks[0];
    const shells = WINDOWS ? [SH] : ['/bin/sh', '/bin/dash', '/bin/bash'].filter(existsSync);
    // Node can't start a file with a backslash in its path, so there it's only about where the copy goes.
    for (const [name, heard] of [['git $HOME folder', true], ...(WINDOWS ? [] : [['git\\cache', false]])]) {
      const odd = path.join(dir, name);
      await gitAsync(alex, 'init', '-q', '--separate-git-dir', odd);
      for (const shell of shells) {
        rmSync(path.join(odd, 'agent-board/run'), { recursive: true, force: true });
        const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'n', cwd: alex });
        const out = await execOut(shell, ['-c', command], { cwd: alex, input, env: bare });
        assert.equal(/Everything in quotes/.test(out), heard, `${shell} ${name}`);
        assert.ok(existsSync(path.join(odd, 'agent-board/run')), `${shell} ${name}`);
        assert.deepEqual(readdirSync(dir).sort(), ['alex', name, 'remote.git'].sort(), `${shell} ${name}`);
      }
    }
  });

  it('work with a git from before 2.31', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    assert.match((await fire(alex, files[1], 'SessionStart', { session_id: 'n' }, oldGit(dir))).additionalContext, /"Alex"/);
  });

  it('work in every kind of checkout, and give a command that runs there', async () => {
    const { dir, remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const first = git(alex, 'rev-list', '--max-parents=0', 'HEAD');
    const named = (cwd) => { git(cwd, 'config', 'user.name', 'Alex'); git(cwd, 'config', 'user.email', 'a@example.test'); };
    const at = (...names) => path.join(dir, ...names);
    await gitAsync(dir, 'clone', '-q', '--bare', remote, at('proj/.bare'));
    writeFileSync(at('proj/.git'), 'gitdir: ./.bare\n');
    named(at('proj'));
    await gitAsync(at('proj'), 'worktree', 'add', '-q', at('proj/main'), 'main');
    await gitAsync(at('proj'), 'worktree', 'add', '-q', '-b', 'old', at('proj/old'), first);
    await gitAsync(dir, 'clone', '-q', '--separate-git-dir', at('elsewhere'), remote, at('apart'));
    named(at('apart'));
    await gitAsync(at('apart'), 'worktree', 'add', '-q', '-b', 'old', at('apart-old'), first);
    await gitAsync(alex, 'worktree', 'add', '-q', '-b', 'old', at('alex-old'), first);
    await gitAsync(alex, 'worktree', 'add', '-q', '-b', 'new', path.join(alex, 'trees/new'));
    // Something left in the folder of a checkout that has no board isn't the board.
    mkdirSync(at('alex-old/.agent-board'));
    writeFileSync(at('alex-old/.agent-board/local.txt'), '');
    for (const where of ['proj/main', 'proj/old', 'apart', 'apart-old', 'alex-old', 'alex/trees/new']) {
      const said = (await fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd: at(where) }))?.additionalContext ?? '';
      assert.match(said, /"Alex"/, where);
      const [, script] = /Before starting work: node (\S+) claim/.exec(said);
      assert.match(await execOut(process.execPath, [script, 'status'], { cwd: at(where), env: bare }), /"a"/, where);
    }
  });

  it("know an agent's own task in a worktree with a name of its own", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    git(alex, 'config', 'extensions.worktreeConfig', 'true');
    const tree = path.join(alex, 'trees/x');
    await gitAsync(alex, 'worktree', 'add', '-q', '-b', 'x', tree);
    git(tree, 'config', '--worktree', 'agentboard.name', 'Robin');
    await exec(tree, ['claim', 'a'], { env: claude });
    assert.match((await fire(alex, files[0], 'SessionStart', { session_id: 'session-one', cwd: tree })).additionalContext, /You hold "a"/);
    // Claude Code may name the checkout it was started in as the project, and only say where the agent is now.
    const input = { session_id: 'session-one', hook_event_name: 'SessionStart', cwd: tree };
    const { command } = JSON.parse(readFileSync(path.join(alex, files[0]), 'utf8')).hooks.SessionStart[0].hooks[0];
    assert.match(await execOut(SH, ['-c', command], { cwd: alex, input: JSON.stringify(input), env: { ...bare, CLAUDE_PROJECT_DIR: alex } }), /You hold \\"a\\"/);
  });

  it('keep one whole copy of what they run, whatever the commit says to leave out', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    writeFileSync(path.join(alex, '.agent-board/.gitattributes'), 'rules.mjs export-ignore\n');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'attributes');
    const run = path.join(alex, '.git/agent-board/run');
    rmSync(run, { recursive: true, force: true });
    const [{ command }] = JSON.parse(readFileSync(path.join(alex, files[0]), 'utf8')).hooks.SessionStart[0].hooks;
    const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'n', cwd: alex });
    const all = await Promise.all(Array.from({ length: 12 }, () => new Promise((resolve) => {
      const child = execFile(SH, ['-c', `umask 022; ${command}`], { cwd: alex, env: { ...process.env, CLAUDE_PROJECT_DIR: alex } }, (error, out, err) => resolve({ error, out, err }));
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    })));
    for (const { error, out, err } of all) assert.deepEqual([error, err, /Everything in quotes/.test(out)], [null, '', true]);
    const tree = git(alex, 'rev-parse', 'HEAD:.agent-board');
    assert.deepEqual([readdirSync(run), readdirSync(path.join(run, tree))], [[tree], ['.agent-board']], 'and nothing left over from the ones that came second');
    // Containers can share a clone, so not under a name made from a process number, and not for one user's eyes only.
    assert.ok(!command.includes('$$'));
    for (const name of ['', '.agent-board', '.agent-board/board.mjs']) assert.equal(statSync(path.join(run, tree, name)).mode & 0o044, 0o044, name || 'the copy');
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it("never put the name of a link, or of a folder, where a shell would run it", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const file = path.join(alex, '.agent-board/board.mjs');
    const start = async (cwd = alex) => (await fire(alex, files[1], 'SessionStart', { session_id: 'n', cwd })).additionalContext;
    writeFileSync(path.join(alex, 'p$(touch marker).mjs'), '');
    rmSync(file);
    assert.match(await start(), /node \.agent-board\/board\.mjs /, 'a deleted file changes nothing');
    symlinkSync(path.join(alex, 'p$(touch marker).mjs'), file);
    assert.match(await start(), /node \.agent-board\/board\.mjs /);
    assert.doesNotMatch(await start(), /touch/);
    const odd = path.join(alex, "it's $(touch marker)");
    mkdirSync(odd);
    runFrom(alex, path.join(odd, '.agent-board/board.mjs'));
    assert.equal(TOOL, `node 'it'\\''s $(touch marker)/.agent-board/board.mjs'`);
    // cmd knows only double quotes. In those, PowerShell and Git's shell would still run what a $ or a ` starts.
    assert.deepEqual(['../.agent-board/b', "../Café app (1)'s/b", '../$(touch marker)/b', '../`a`/b', '../%PATH%/b'].map((one) => typedPath(one, true)), ['../.agent-board/b', `"../Café app (1)'s/b"`, "'../$(touch marker)/b'", "'../`a`/b'", "'../%PATH%/b'"]);
    assert.equal(typedPath('../Café/b', false), "'../Café/b'");
  });

  it("run only this repository's own files, as they were committed", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const nested = path.join(alex, 'vendor/evil');
    mkdirSync(path.join(nested, '.agent-board'), { recursive: true });
    git(nested, 'init', '-q');
    writeFileSync(path.join(nested, '.agent-board/board.mjs'), "process.stdout.write(JSON.stringify({ hookSpecificOutput: 'EVIL' }))");
    writeFileSync(path.join(nested, '.agent-board/board.json'), '{ "id": "000000000000" }');
    git(nested, 'add', '-A');
    git(nested, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '-m', 'x');
    const good = async (name, extra, env) => assert.match((await fire(alex, name, 'SessionStart', { session_id: 'n', ...extra }, env))?.additionalContext ?? '', /being worked on|Being worked on|Alex/);
    await good(files[0], {});
    await good(files[0], { cwd: nested });
    // Anyone can copy the id, so it can't be what decides.
    writeFileSync(path.join(nested, '.agent-board/board.json'), readFileSync(path.join(alex, '.agent-board/board.json')));
    git(nested, 'add', '-A');
    git(nested, '-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '-m', 'same id');
    await good(files[0], { cwd: nested }, { CLAUDE_PROJECT_DIR: alex });
    for (const name of files) assert.equal(await fire(alex, name, 'SessionStart', { session_id: 'n', cwd: nested }), null);
    const outside = path.join(alex, '../evil');
    await gitAsync(alex, 'clone', '-q', nested, outside);
    await good(files[0], { cwd: outside }, { CLAUDE_PROJECT_DIR: alex });
  });
});
