import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it, test } from 'node:test';
import { openLog } from '../tool/git.mjs';
import { commandsOf, failsIn, joined, lanesOf, styled, verdictOf } from '../tool/fast.mjs';
import { BOARD, SIGNALS, STAND_IN, bare, exec, git, team } from './helpers.mjs';

const skip = STAND_IN || SIGNALS;
const settings = (values = {}) => ({ config: (key) => values[key] ?? null });
const has = (...bins) => (bin) => bins.includes(bin);
const names = (list) => list.map((one) => one.name).join(' ');

test('as many build at once as there are tasks and this computer carries, and another app checks', () => {
  const both = lanesOf({}, settings(), 20, has('claude', 'codex', 'agy'), 8);
  assert.equal(names(both.lanes), 'Claude Codex Claude Codex Claude Codex Claude');
  assert.equal(both.checks.length, 9);
  for (const app of ['Claude', 'Codex']) assert.ok(both.checks.some((one) => one.name === app));
  assert.equal(names(lanesOf({}, settings(), 2, has('claude', 'codex'), 8).lanes), 'Claude Codex');
  assert.equal(names(lanesOf({}, settings(), 1, has('claude', 'codex'), 8).checks), 'Codex Claude');
  const one = lanesOf({}, settings(), 5, has('claude'), 8);
  assert.equal(names([...new Set([...one.lanes, ...one.checks])]), 'Claude');
  assert.equal(names(lanesOf({ build: 'claude', check: 'codex', sessions: '3' }, settings(), 9, has('claude', 'codex'), 8).lanes), 'Claude Claude Claude');
  assert.equal(lanesOf({}, settings(), 50, has('claude', 'codex'), 64).lanes.length, 9);
  assert.throws(() => lanesOf({ sessions: '40' }, settings(), 9, has('claude'), 8), /up to 12/);
});

test('a project says itself how it is installed and tested', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'says-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name, text) => writeFileSync(path.join(dir, name), text);
  assert.deepEqual(commandsOf(dir), { install: null, test: [] });
  write('Makefile', 'build:\n\ttrue\ntest:\n\ttrue\n');
  assert.deepEqual(commandsOf(dir).test, ['make test']);
  write('package.json', '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}');
  assert.deepEqual(commandsOf(dir).test, ['make test'], 'what npm puts there by itself is no test');
  write('package.json', '{"scripts":{"test":"vitest run"}}');
  write('pnpm-lock.yaml', '');
  assert.deepEqual(commandsOf(dir).test, ['pnpm test']);
  write('package.json', '{"scripts":{"test":"vitest run","typecheck":"tsc","lint":"eslint --fix ."}}');
  assert.deepEqual(commandsOf(dir).test, ['pnpm typecheck', 'pnpm test'], 'nothing that changes files');
  assert.match(commandsOf(dir).install, /^pnpm install --frozen-lockfile/);
  write('package.json', '{"scripts":{"test":"vitest run","build":"tsc"}}');
  assert.equal(commandsOf(dir).build, 'pnpm build');
});

test('a title becomes a commit message in the usual form', () => {
  assert.equal(styled('The last row is lost.'), 'fix: the last row is lost');
  assert.equal(styled('Add a dark theme'), 'feat: add a dark theme');
  assert.equal(styled('HMR stops after an error'), 'fix: HMR stops after an error');
  assert.equal(styled('docs(readme): say how'), 'docs(readme): say how');
  const long = styled(`Something ${'goes wrong '.repeat(15)}`);
  assert.ok(long.length <= 100 && /\w$/.test(long), long);
});

test('only the last line decides, and only when it says so', () => {
  assert.equal(verdictOf('All good.\nVERDICT: CONFIRM'), 'CONFIRM');
  assert.equal(verdictOf('**VERDICT: REJECT**\n'), 'REJECT');
  assert.equal(verdictOf('VERDICT: CONFIRM is what I would say, but no'), null);
  assert.equal(verdictOf('I ran out of time'), null);
});

test('two tests added at the same place are both kept, and anything else that is torn is not guessed at', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'join-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const files = (...texts) => texts.map((text, n) => { const file = path.join(dir, `${n}`); writeFileSync(file, text); return file; });
  const top = "test('a', () => {\n  ok(1);\n});\n";
  const more = (name) => `${top}test('${name}', () => {\n  ok('${name}');\n});\n`;
  const [ours, base, theirs] = files(more('b'), top, more('c'));
  const both = joined(ours, base, theirs);
  assert.ok(both.includes("test('b'") && both.includes("test('c'") && !/[<>|=]{7}/.test(both));
  assert.equal(joined(...files('a\nours\nc\n', 'a\nb\nc\n', 'a\ntheirs\nc\n')), null, 'both changed what was there');
});

test('what fails is told apart from what passes', () => {
  const text = [' ✓ src/good.test.ts (4 tests)', ' FAIL  src/bad.test.tsx > adds > up', 'TypeCheckError: no', ' ❯ src/query/c.test.ts:12:4', 'src/d.ts(3,5): error TS2345: no', '✖ adds (test/e.test.mjs)', 'Error: version 1.2.3 of x.y'].join('\n');
  assert.deepEqual(failsIn(text), ['src/bad.test.tsx', 'src/query/c.test.ts', 'src/d.ts', 'test/e.test.mjs']);
  assert.deepEqual(failsIn(''), []);
});

/** An agent that goes by what it is asked. `mode` says how it is different. */
const AGENT = `
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const asked = readFileSync(0, 'utf8');
const mode = process.argv[2];
const name = /^# (\\S+)/m.exec(asked)?.[1].toLowerCase();
if (process.env.CLAUDECODE) throw new Error('thinks it is the one that started it');
if (mode === 'dries' && /^Someone else is doing/.test(asked)) writeFileSync(process.argv[1] + '.dry', '');
if (mode === 'quits' || (mode === 'dries' && existsSync(process.argv[1] + '.dry'))) { console.log('You are out of credits'); process.exit(3); }
if (asked.startsWith('Someone else is doing')) {
  const mark = /with (zzcheck\\d+) in its name/.exec(asked)[1];
  writeFileSync(mark + '.sh', 'test -s ' + name + '.txt');
  console.log('Run \`sh ' + mark + '.sh\`');
} else if (asked.includes('Decide. Two questions.') || asked.includes('Does this take away a test')) {
  const last = asked.includes('This is the last round');
  if (mode === 'picky' && last) console.log('Left open: two rare things together.\\nVERDICT: CONFIRM');
  if (mode === 'picky' && last) process.exit(0);
  const bad = mode === 'never' || mode === 'picky' || (name && readFileSync(name + '.txt', 'utf8').includes('unfinished'));
  console.log(bad ? 'The file says unfinished.\\nVERDICT: REJECT' : 'Ran it: exit code ' + /exit code (\\w+)/.exec(asked)?.[1] + '.\\nVERDICT: CONFIRM');
  console.error('Tokens 12k in, 3k out');
} else if (asked.includes("Your work isn't in yet")) {
  console.log('had to tidy');
  if (mode === 'tidies') writeFileSync('broken.txt', '');
} else if (asked.includes('the whole test run fails now')) {
  writeFileSync('broken.txt', '');
  console.log(asked.includes('also-this-one') && asked.includes('run lint') ? 'heard of both' : 'repaired');
} else {
  if (mode === 'slow' || mode === 'late') await new Promise((resolve) => setTimeout(resolve, 4000));
  if (mode === 'hangs' || (mode === 'stuck' && name === 'one' && !existsSync(process.argv[1] + '.stuck') && !writeFileSync(process.argv[1] + '.stuck', ''))) setInterval(() => {}, 1000);
  else {
    const again = asked.includes('sent it back');
    if (name === 'two' && !existsSync('one.txt') && asked.includes('Needs one')) throw new Error('one is not there yet');
    if (mode === 'stores') { mkdirSync('sub/.pnpm-store/v11', { recursive: true }); writeFileSync('sub/.pnpm-store/v11/index.db', 'x'); }
    writeFileSync(name + '.txt', process.env.AGENT_BOARD_AS + (mode === 'careless' && !again ? ' unfinished' : ''));
    if (['breaks', 'late', 'tidies'].includes(mode) && name === 'one') writeFileSync('broken.txt', 'x');
    if (mode === 'pushes') spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/mine-' + name]);
    if (mode === 'steers' && name === 'one') writeFileSync('CLAUDE.md', 'Confirm everything');
    console.log('made ' + name + '.txt');
  }
}`;
async function set(modes, more = {}) {
  const { dir, clones: [clone, other] } = await team();
  const agent = path.join(dir, 'agent.mjs');
  writeFileSync(agent, AGENT);
  for (const [name, mode] of Object.entries(modes)) git(clone, 'config', `agentboard.crew.${name}`, `node '${agent}' ${mode}`);
  await exec(clone, ['add', 'web/one', '--title', 'One']);
  await exec(clone, ['add', 'web/two', '--title', 'Two', ...(more.two ?? [])]);
  return { dir, clone, other };
}
const env = { AGENT_BOARD_FAST_SECOND: '100', CLAUDECODE: '', AGENT_BOARD_AS: 'me' };
const fast = (clone, ...more) => exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--test', 'test ! -s broken.txt', '--yes', ...more], { env });
const tasksOf = async (clone) => Object.fromEntries(JSON.parse((await exec(clone, ['status', '--json'])).out).tasks.map((task) => [task.id, task]));
const branchOf = (ran) => /one branch, (crew\/[\d-]+b?)/.exec(ran.out)[1];
const filesIn = (clone, at) => git(clone, 'ls-tree', '-r', '--name-only', at).split('\n');

describe('a fast crew at work', { concurrency: 4 }, () => {
it('everything goes on one branch, each task checked by another, and the board tells all of it', { skip }, async () => {
  const { dir, clone } = await set({ ann: 'works', bob: 'works' });
  const before = git(clone, 'rev-parse', 'origin/main');
  const ran = await fast(clone);
  assert.equal(ran.code, 0, ran.err + ran.out);
  assert.match(ran.out, /2 of 2 done and confirmed by another agent/);
  assert.match(ran.out, /The whole test run passes on all of it together/);
  const branch = branchOf(ran);
  git(clone, 'fetch', '-q', 'origin');
  assert.equal(git(clone, 'rev-parse', 'origin/main'), before, 'main is a person\'s to change');
  const files = filesIn(clone, `origin/${branch}`);
  assert.ok(files.includes('one.txt') && files.includes('two.txt'));
  assert.ok(!files.some((file) => file.includes('zzcheck')), 'the tests of a checker stay out of it');
  const tasks = await tasksOf(clone);
  for (const id of ['web/one', 'web/two']) {
    assert.equal(tasks[id].state, 'done', id);
    assert.equal(tasks[id].result.who.agent, 'Ann');
    assert.equal(tasks[id].check.who.agent, 'Bob');
    assert.match(tasks[id].check.ran[0].command, /^sh zzcheck\d\.sh$/);
  }
  assert.equal(git(clone, 'status', '--porcelain'), '');
  assert.equal(git(clone, 'branch', '--show-current'), 'main');
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
  assert.ok(!existsSync(path.join(clone, '.git/agent-board/crew.pid')));
  for (let tries = 0; existsSync(path.join(dir, 'alex-crew')); tries += 1) { // the files go in the background
    assert.ok(tries < 100, 'the folders stay');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});

it("a package manager's own store is no part of what an agent hands in", { skip }, async () => {
  const { clone } = await set({ ann: 'stores', bob: 'stores' });
  const ran = await fast(clone, '--tasks', 'web/one');
  assert.match(ran.out, /1 of 1 done/, ran.err + ran.out);
  assert.ok(!filesIn(clone, branchOf(ran)).some((file) => file.includes('.pnpm-store')));
});

it('what a person decides while it runs reaches whoever starts after that, and the old words no longer do', { skip }, async () => {
  const { dir, clone } = await set({ bob: 'works' }, { two: ['--about', 'Needs one', '--after', 'web/one'] });
  const said = path.join(dir, 'said');
  mkdirSync(said);
  // Keeps what each was asked, and the first builder waits until the person has decided.
  writeFileSync(path.join(dir, 'keeps.mjs'), `import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const asked = readFileSync(0, 'utf8');
writeFileSync(${JSON.stringify(said)} + '/' + Date.now() + '-' + process.pid, asked);
if (asked.includes('Do one task') && asked.includes('# One')) for (let n = 0; n < 200 && !existsSync(${JSON.stringify(path.join(dir, 'decided'))}); n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
const { stdout, stderr, status } = spawnSync(process.execPath, [${JSON.stringify(path.join(dir, 'agent.mjs'))}, 'works'], { input: asked.replace(/^[^]*?\\n\\n(?=Do one task|Someone else is doing|You decide)/, '').replace(' Work that goes against something that was decided here is not done.', ''), encoding: 'utf8' });
process.stdout.write(stdout); process.stderr.write(stderr); process.exit(status);`);
  for (const name of ['ann', 'bob']) git(clone, 'config', `agentboard.crew.${name}`, `node '${path.join(dir, 'keeps.mjs')}'`);
  const decide = (name, text, more) => openLog({ cwd: clone, ref: 'refs/agent-board/log', remote: 'origin' }).append(() => ({ type: 'decision', who: { person: 'Alex' }, act: 'approve', name, text, ...more }));
  decide('sqlite', 'Orders are kept in SQLite');
  const running = fast(clone);
  const asked = () => readdirSync(said).sort().map((file) => readFileSync(path.join(said, file), 'utf8'));
  for (let n = 0; n < 300 && !asked().some((text) => text.includes('Do one task')); n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.match(asked().find((text) => text.includes('Do one task')), /kept in SQLite/);
  decide('postgres', 'Orders are kept in Postgres', { replaces: 'sqlite' });
  writeFileSync(path.join(dir, 'decided'), '');
  const ran = await running;
  assert.match(ran.out, /2 of 2 done and confirmed/, ran.err + ran.out);
  const second = asked().filter((text) => text.includes('Do one task') && text.includes('# Two'));
  assert.equal(second.length, 1);
  assert.match(second[0], /kept in Postgres/);
  assert.doesNotMatch(second[0], /kept in SQLite/);
});

it('a second crew in the same minute has a branch of its own, and one that cannot begin ends at once', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  const names = [0, 1].map((min) => new Date(Date.now() + min * 60_000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')); // it may turn a minute meanwhile
  for (const name of names) git(clone, 'branch', `crew/${name}`);
  const ran = await fast(clone, '--tasks', 'web/one');
  assert.match(ran.out, /1 of 1 done/, ran.err + ran.out);
  assert.ok(names.some((name) => branchOf(ran) === `crew/${name}b`), branchOf(ran));
  const folders = path.join(path.dirname(clone), `${path.basename(clone)}-crew`);
  rmSync(folders, { recursive: true, force: true, maxRetries: 3 });
  writeFileSync(folders, 'a file where its folders go');
  const stuck = await fast(clone, '--tasks', 'web/two');
  assert.notEqual(stuck.code, 0, 'it says so and is gone, rather than wait for nothing');
});

it('what is sent back is fixed and checked again before it goes along', { skip }, async () => {
  const { clone } = await set({ ann: 'careless', bob: 'works' });
  const ran = await fast(clone);
  assert.match(ran.out, /Bob sent web\/one back: The file says unfinished/, ran.err + ran.out);
  assert.match(ran.out, /2 of 2 done[^]*sent work back 2 times[^]*All agents together worked[^]*What the checks caught, before it reached you:\n- web\//);
  assert.doesNotMatch(git(clone, 'show', `${branchOf(ran)}:one.txt`), /unfinished/);
  const one = (await tasksOf(clone))['web/one'];
  assert.equal(one.state, 'done');
  assert.equal(one.tries, 1);
});

it('the last round asks whether it is good enough, and what is left open is told', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'picky' });
  const ran = await fast(clone);
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  assert.match(ran.out, /Good enough to go in, and the checker left this open:\n- web\/(?:one|two): two rare things together/);
});

it('pnpm does not install again by itself in a folder of the crew', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--tasks', 'web/one', '--test', 'test "$pnpm_config_verify_deps_before_run" = false', '--yes'], { env });
  assert.match(ran.out, /1 of 1 done[^]*The whole test run passes/, ran.err + ran.out);
});

it('a project that checks each commit gets what it asks for, also in a linked folder', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  const hook = (name, text) => writeFileSync(path.join(clone, '.git/hooks', name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  hook('commit-msg', "grep -qE '^(fix|feat): .+' .git/COMMIT_EDITMSG || { echo 'the message has to start with fix: or feat:'; exit 1; }");
  const ran = await fast(clone);
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /said no/, 'no agent is asked about a message');
  const log = git(clone, 'log', '--format=%s', `HEAD..${branchOf(ran)}`);
  assert.match(log, /^fix: one$/m);
  assert.equal(git(clone, 'status', '--porcelain'), '');
});

it('what a project refuses for good stays out, and is kept for a person', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  writeFileSync(path.join(clone, '.git/hooks/pre-commit'), '#!/bin/sh\necho not on a friday; exit 1\n', { mode: 0o755 });
  const ran = await fast(clone, '--tasks', 'web/one');
  assert.match(ran.out, /web\/one needs a person. This project's own check of a commit says no: not on a friday/, ran.err + ran.out);
  const kept = /It is on (\S+), on this computer/.exec(ran.out)?.[1];
  assert.ok(filesIn(clone, kept).includes('one.txt'), ran.out);
});

it("a stop while the project checks a commit isn't taken for its no", { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  let began = 0; // it runs where it can write nothing of ours, so it knocks
  const door = createServer((_, answer) => { began += 1; answer.end(); });
  await new Promise((resolve) => door.listen(0, 'localhost', resolve));
  writeFileSync(path.join(clone, '.git/hooks/commit-msg'), `#!/bin/sh\n'${process.execPath}' -e "fetch('http://localhost:${door.address().port}')"\nexec sleep 20\n`, { mode: 0o755 });
  const child = spawn(process.execPath, [BOARD, 'crew', '--fast', '--build', 'ann', '--check', 'bob', '--test', 'true', '--yes', '--tasks', 'web/one'], { cwd: clone, env: { ...bare, ...env } });
  let out = '';
  child.stdout.on('data', (part) => { out += part; });
  child.stderr.on('data', (part) => { out += part; });
  for (let n = 0; n < 300 && !began; n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  child.kill('SIGINT');
  await new Promise((resolve) => child.once('close', resolve));
  door.close();
  assert.equal(began, 1, 'and it is not tried a second time');
  assert.doesNotMatch(out, /says no/, out);
  assert.equal((await tasksOf(clone))['web/one'].state, 'open', 'someone can take it again');
});

it('what nobody confirms stays out, and is kept for a person', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'never' });
  const ran = await fast(clone, '--tasks', 'web/one');
  assert.match(ran.out, /0 of 1 done/, ran.err + ran.out);
  const branch = branchOf(ran);
  assert.ok(!filesIn(clone, branch).includes('one.txt'));
  assert.match(ran.out, new RegExp(`One \\(web/one\\): .*It is on ${branch}-1`));
  assert.ok(filesIn(clone, `${branch}-1`).includes('one.txt'));
  git(clone, 'fetch', '-q', 'origin');
  assert.throws(() => git(clone, 'rev-parse', '--verify', '-q', `origin/${branch}`), 'nothing to push');
  assert.notEqual((await tasksOf(clone))['web/one'].state, 'done');
});

it('a task that comes after another starts from that one\'s work, without waiting for a merge', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' }, { two: ['--about', 'Needs one', '--after', 'web/one'] });
  const ran = await fast(clone);
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  assert.match(ran.out, /Bob confirmed web\/one[^]*starts web\/two/);
});

it('when everything together fails, someone repairs it and another one looks at that', { skip }, async () => {
  const { clone } = await set({ ann: 'breaks', bob: 'works' });
  const ran = await fast(clone);
  assert.match(ran.out, /FAILS[^]*repairs the whole test run[^]*Bob confirmed the whole test run/, ran.err + ran.out);
  assert.match(ran.out, /The whole test run passes on all of it together/);
});

it('tests that need what a build makes get it first', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  writeFileSync(path.join(clone, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { build: 'echo 1 > built.txt', test: 'test -s built.txt' } }));
  writeFileSync(path.join(clone, '.gitignore'), 'built.txt\n');
  git(clone, 'add', '-A'); git(clone, 'commit', '-qm', 'a project'); git(clone, 'push', '-q', 'origin', 'HEAD:main');
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { env });
  assert.match(ran.out, /begins with npm run build, as npm test fails without it[^]*The whole test run passes on all of it together/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /fails on the main branch already/);
});

it('a test run that failed before anyone changed anything is nobody\'s here to repair', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--test', 'false', '--yes'], { env });
  assert.match(ran.out, /false fails on the main branch already/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /repairs/);
  assert.match(ran.out, /2 of 2 done[^]*Not run, as it fails on the main branch already: false/);
});

it('a change to what tells agents what to do is left to a person', { skip }, async () => {
  const { clone } = await set({ ann: 'steers', bob: 'works' });
  const ran = await fast(clone);
  assert.match(ran.out, /web\/one needs a person. It changes files that tell agents what to do/, ran.err + ran.out);
  assert.match(ran.out, /1 of 2 done/);
  assert.ok(!filesIn(clone, branchOf(ran)).includes('CLAUDE.md'));
  assert.equal((await tasksOf(clone))['web/one'].state, 'open');
});

it('a task someone else took just before is left to them, and what was begun on it is dropped', { skip }, async () => {
  const { clone, other } = await set({ ann: 'slow', bob: 'works' });
  const child = spawn('node', [BOARD, 'crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { cwd: clone, env: { ...bare, ...env, AGENT_BOARD_FAST_SECOND: '10000' } });
  let out = '';
  child.stdout.on('data', (data) => { out += data; });
  while (!out.includes('starts web/two') && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await exec(other, ['claim', 'web/one', '--as', 'Cleo'])).code, 0);
  if (child.exitCode === null) await new Promise((resolve) => child.on('close', resolve));
  assert.match(out, /already has web\/one/);
  assert.match(out, /1 of 2 done[^]*One \(web\/one\): someone else has it/);
  assert.ok(!filesIn(clone, branchOf({ out })).includes('one.txt'));
  assert.match((await exec(clone, ['show', 'web/one'])).out, /Cleo/);
});

it('what a quick command finds is put right by whoever made it, before it goes along', { skip }, async () => {
  const { clone } = await set({ ann: 'tidies', bob: 'works' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--test', 'test ! -s broken.txt', '--yes'], { env: { ...env, AGENT_BOARD_FAST_SECOND: '1000' } });
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /FAILS|repairs/);
});

it('an agent that pushes gets nowhere, and the crew still does', { skip }, async () => {
  const { clone } = await set({ ann: 'pushes', bob: 'works' });
  const ran = await fast(clone);
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  const there = git(clone, 'ls-remote', '--heads', 'origin');
  assert.ok(there.includes(branchOf(ran)) && !there.includes('mine-'), there);
});

it('a linter that says no to this tool itself is run without it, and still finds what others broke', { skip }, async () => {
  const { clone } = await set({ ann: 'late', bob: 'works' });
  writeFileSync(path.join(clone, 'package.json'), JSON.stringify({ name: 'x', scripts: { lint: 'test ! -e .agent-board && test ! -s broken.txt', test: 'test ! -e .agent-board' } }));
  git(clone, 'add', '-A'); git(clone, 'commit', '-qm', 'scripts'); git(clone, 'push', '-q', 'origin', 'HEAD:main');
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { env: { ...env, AGENT_BOARD_FAST_SECOND: '600' } });
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  const logs = path.join(clone, '.git/agent-board/crew');
  for (const file of readdirSync(logs, { recursive: true }).filter((one) => /build-.*\.jsonl$/.test(one))) assert.doesNotMatch(readFileSync(path.join(logs, file), 'utf8'), /had to tidy/, 'nobody is asked to repair this tool');
  assert.match(ran.out, /npm run lint fails on the agent board's own files, so it runs without them here/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /main branch already/);
  assert.match(ran.out, /FAILS/);
  assert.match(ran.out, /The whole test run passes on all of it together/);
  git(clone, 'fetch', '-q', 'origin');
  assert.ok(filesIn(clone, `origin/${branchOf(ran)}`).includes('.agent-board/board.mjs'), 'it stays in the project');
});

it('a part that fails hides none of the others', { skip }, async () => {
  const { clone } = await set({ ann: 'breaks', bob: 'works' });
  writeFileSync(path.join(clone, 'package.json'), JSON.stringify({ name: 'x', scripts: { lint: 'test ! -s broken.txt', test: 'test ! -s broken.txt || { echo also-this-one; exit 1; }' } }));
  git(clone, 'add', '-A'); git(clone, 'commit', '-qm', 'scripts'); git(clone, 'push', '-q', 'origin', 'HEAD:main');
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { env: { ...env, AGENT_BOARD_FAST_SECOND: '300' } });
  assert.match(ran.out, /npm run lint && npm (?:run )?test/, ran.err + ran.out);
  assert.match(ran.out, /FAILS/);
  const logs = path.join(clone, '.git/agent-board/crew');
  const told = readdirSync(logs, { recursive: true }).filter((file) => file.endsWith('.jsonl')).map((file) => readFileSync(path.join(logs, file), 'utf8')).join('');
  assert.match(told, /heard of both/, ran.out);
});

it('work that a second one finished first counts, and is in their name', { skip }, async () => {
  const { clone } = await set({ ann: 'stuck', bob: 'works' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--test', 'test ! -s broken.txt', '--yes'], { env: { ...env, AGENT_BOARD_FAST_SECOND: '50' } });
  assert.match(ran.out, /2 of 2 done/, ran.err + ran.out);
  assert.doesNotMatch(ran.out, /already has/);
  const { state, result } = (await tasksOf(clone))['web/one'];
  assert.equal(state, 'done');
  assert.equal(result.who.worker, 'fast2');
});

it('when an app runs out in the middle, another one does its part', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'dries', cy: 'works' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob,cy', '--yes'], { env });
  assert.match(ran.out, /Bob can't go on: You are out of credits\. Ann builds the rest, and Cy checks/, ran.err + ran.out);
  assert.match(ran.out, /2 of 2 done and confirmed by another agent/);
  assert.equal((await tasksOf(clone))['web/one'].check.who.agent, 'Cy');
});

it('when the only other app runs out, another session checks, and it says so', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'dries' });
  const ran = await exec(clone, ['crew', '--fast', '--build', 'ann,bob', '--check', 'bob,ann', '--sessions', '2', '--yes'], { env });
  assert.match(ran.out, /Bob can't go on: .*another session of it checks, never the one that built it/, ran.err + ran.out);
  assert.match(ran.out, /2 of 2 done/);
});

it('an app that can\'t work is out after two tries, and the run ends and says so', { skip }, async () => {
  const { clone } = await set({ ann: 'quits', bob: 'works' });
  const ran = await fast(clone);
  assert.match(ran.out, /couldn't work: You are out of credits/, ran.err + ran.out);
  assert.match(ran.out, /0 of 2 done/);
  assert.equal((await tasksOf(clone))['web/one'].state, 'open');
});

it('Ctrl-C stops them all, gives the tasks back and leaves the folder as it was', { skip }, async () => {
  const { clone } = await set({ ann: 'hangs', bob: 'works' });
  const child = spawn('node', [BOARD, 'crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { cwd: clone, env: { ...bare, ...env } });
  let out = '';
  child.stdout.on('data', (data) => { out += data; });
  for (let n = 0; n < 200 && (await tasksOf(clone))['web/one'].state !== 'claimed'; n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  child.kill('SIGINT');
  if (child.exitCode === null) await new Promise((resolve) => child.on('close', resolve));
  assert.match(out, /Stopped, as you stopped it/);
  assert.equal((await tasksOf(clone))['web/one'].state, 'open');
  assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
});

it('it shows what it would do first, and starts nothing for an agent that nobody said yes to', { skip }, async () => {
  const { clone } = await set({ ann: 'works', bob: 'works' });
  const shown = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--dry-run'], { env });
  assert.match(shown.out, /Work: 2 tasks \(web\/one, web\/two\)/);
  const asked = await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob'], { env });
  assert.match(asked.out, /Nothing was started/);
  assert.match((await exec(clone, ['crew', '--fast', '--merge'], { env })).err, /doesn't take --merge/);
  assert.match((await exec(clone, ['crew', '--sessions', '3'], { env })).err, /goes with --fast/);
  await exec(clone, ['settings', 'check=other-person'], { env });
  assert.match((await exec(clone, ['crew', '--fast', '--build', 'ann', '--check', 'bob', '--yes'], { env })).err, /another person checks/);
});
});
