import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { orders } from '../tool/crew.mjs';
import { TESTS } from '../tool/group.mjs';
import { openLog } from '../tool/git.mjs';
import { bring } from '../tool/packages.mjs';
import { render } from '../tool/online.mjs';
import { LIMITS, readEvent, replay, shows } from '../tool/rules.mjs';
import { show } from '../tool/text.mjs';
import { LASTING, exec, git, SIGNALS, stopped, team, WINDOWS } from './helpers.mjs';

const as = (name) => ({ env: { AGENT_BOARD_AS: name } });
const claude = as('Claude#1');
const codex = as('Codex#1');
const ok = (answer) => { assert.equal(answer.code, 0, answer.err || answer.out); return answer.out; };
const no = (answer, why) => { assert.equal(answer.code, 2, answer.out); assert.match(answer.err, why); assert.match(answer.err, /Nothing was written/); return answer.err; };
const taskAt = async (cwd, id = 'a') => JSON.parse((await exec(cwd, ['status', '--json'])).out).tasks.find((one) => one.id === id);
const write = (root, files) => {
  for (const [file, text] of Object.entries(files)) {
    if (text === null) { rmSync(path.join(root, file), { recursive: true }); continue; }
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
};
const commit = (root, files) => { write(root, files); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work'); };
/** Copies that a run made and nobody took away. Other tests on this computer have some too, so by what is in ours. */
const left = (word) => readdirSync(realpathSync(tmpdir())).filter((name) => /^agent-board-check-/.test(name) && existsSync(path.join(realpathSync(tmpdir()), name, 'work', word)));

const WRONG = 'export const sum = (a, b) => a - b;\n';
const RIGHT = 'export const sum = (a, b) => a + b;\n';
const TEST = "import { sum } from '../sum.mjs';\nif (sum(1, 2) !== 3) { console.log('sum is', sum(1, 2)); process.exit(4); }\nconsole.log('it adds');\n";

/** Whether this disk can bring packages to a copy at all. */
async function shared(root) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'proof-'));
  try {
    writeFileSync(path.join(dir, 'package-lock.json'), '{}');
    return await bring(openLog({ cwd: root, ref: 'refs/agent-board/log', remote: 'origin' }), root, dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** A project with a fault on its main branch, and someone on a branch of it who has a task. */
async function project(more = {}) {
  const made = await team();
  const [alex, sam] = made.clones;
  const word = `mark-${Math.random().toString(36).slice(2)}`;
  commit(alex, { 'sum.mjs': WRONG, [word]: '', ...more });
  git(alex, 'push', '-q', 'origin', 'HEAD:main');
  git(alex, 'switch', '-qc', 'fix');
  ok(await exec(alex, ['claim', 'a'], claude));
  return { alex, sam, word, done: (...args) => exec(alex, ['done', 'a', 'It adds now', ...args], claude) };
}

describe('done --proves', { concurrency: 3 }, () => {
  it('keeps a test that fails on the code before and passes now, and every view says so', async () => {
    const { alex, sam, word, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': TEST });
    write(alex, { 'later.txt': 'not in a commit' });
    const out = ok(await done('--proves', 'node test/sum.mjs'));
    assert.match(out, /on the code before, \w{10}, with the tests of your commit: "node test\/sum.mjs"\nsum is -1\nIt fails there, as it should: exit code 4\./);
    assert.match(out, /Running on your commit[^]*it adds\nIt passes there/);
    const { result } = await taskAt(alex);
    assert.deepEqual(result.ran, [{ command: 'node test/sum.mjs', code: 0, before: 4 }]);
    assert.equal(result.proof, 'Ran node test/sum.mjs', 'an older copy needs words too');
    const seen = ok(await exec(sam, ['show', 'a'], codex));
    assert.match(seen, /^ {4}Failed before, passes now: "node test\/sum\.mjs"$/m);
    assert.equal(seen.match(/node test\/sum\.mjs/g).length, 1, 'once');
    assert.deepEqual(left(word), []);
    assert.equal(git(alex, 'status', '--porcelain'), '?? later.txt');
    assert.deepEqual(readdirSync(path.join(alex, '.git/agent-board/checks')), []);
  });

  it('is refused when the test passes on the code before', async () => {
    const { alex, word, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': "console.log('always fine');\n" });
    assert.match(no(await done('--proves', 'node test/sum.mjs'), /passes on the code before too, with the tests of your commit, so it doesn't show/), /always fine[^]*--run/);
    assert.equal((await taskAt(alex)).state, 'claimed');
    assert.deepEqual(left(word), []);
  });

  it('is refused when it does not pass on the commit itself, whatever is in the folder', async () => {
    const { alex, word, done } = await project();
    write(alex, { 'local.json': '{"b":2}' });
    git(alex, 'config', 'core.excludesFile', path.join(alex, '.git/info/exclude'));
    writeFileSync(path.join(alex, '.git/info/exclude'), 'local.json\n');
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': `import '../local.json' with { type: 'json' };\n${TEST}` });
    execFileSync(process.execPath, ['test/sum.mjs'], { cwd: alex }); // fine here
    assert.match(no(await done('--proves', 'node test/sum.mjs'), /doesn't pass on your commit \(\w{10}\) in a clean copy: exit code 1/), /local\.json/);
    assert.equal((await taskAt(alex)).state, 'claimed');
    assert.deepEqual(left(word), []);
  });

  it('puts changed and removed tests over the code before, by what they are called, and nothing else', async () => {
    const { alex, done } = await project({ 'test/old.mjs': 'process.exit(3);\n', 'test/sum.mjs': "console.log('the old test');\n" });
    commit(alex, { 'sum.mjs': RIGHT, 'test/old.mjs': null, 'test/sum.mjs': TEST, 'note.txt': 'new' });
    const look = "import { existsSync, readFileSync } from 'node:fs';\nconsole.log('old', existsSync('test/old.mjs'), 'note', existsSync('note.txt'), 'code', readFileSync('sum.mjs', 'utf8').includes('a + b'));\n";
    commit(alex, { 'test/look.mjs': `${look}await import('./sum.mjs');\n` });
    const out = ok(await done('--proves', 'node test/look.mjs'));
    assert.match(out, /old false note false code false\nsum is -1[^]*old false note true code true\nit adds/);
  });

  it('calls it no proof when the command could not start, or needs what only this change brings', { skip: WINDOWS && 'its shell says it in other words' }, async () => {
    const { alex, done } = await project({ 'package.json': '{"scripts":{}}' });
    commit(alex, { 'sum.mjs': RIGHT, 'packages/b/x.mjs': '', 'test/sum.mjs': TEST, 'try.mjs': "import './test/sum.mjs';\n", 'tools/go.mjs': '', 'web/try.mjs': "import '../test/sum.mjs';\n", 'package.json': '{"scripts":{"sum":"node test/sum.mjs"}}' });
    no(await done('--proves', 'no-such-program test/sum.mjs'), /could not start \(exit code 127\) on the code before, and that is no proof/);
    no(await done('--proves', './test/sum.mjs'), /could not start \(exit code 126\)/);
    no(await done('--proves', 'node try.mjs'), /needs "try\.mjs", which isn't in the code before[^]*test\//);
    no(await done('--proves', 'node --import ./tools/go.mjs test/sum.mjs'), /needs "tools\/go\.mjs"/);
    no(await done('--proves', 'npm test -w packages/b'), /needs "packages\/b", which isn't in the code before/);
    no(await done('--proves', 'node --test -r ./tools/go.mjs test/sum.mjs'), /needs "tools\/go\.mjs"/);
    no(await done('--proves', 'node nothing.mjs'), /could not start, by what it says/);
    no(await done('--proves', 'npm run sum'), /could not start, by what it says \(exit code 1\)[^]*[Mm]issing script/);
    assert.equal((await taskAt(alex)).state, 'claimed');
  });

  it('counts a test that needs new code as one that failed, and one that lacks an installed package as none', async () => {
    const { alex, done } = await project({ '.gitignore': 'node_modules\n' });
    commit(alex, { 'sum.mjs': RIGHT, 'total.mjs': "export { sum } from './sum.mjs';\n", 'test/total.mjs': "import '../total.mjs';\n", 'test/pack.mjs': "import 'left';\n" });
    const install = `node -e "const f=require('fs');if(f.readFileSync('sum.mjs','utf8').includes('+')){f.mkdirSync('node_modules/left',{recursive:true});f.writeFileSync('node_modules/left/index.js','')}"`;
    no(await done('--proves', `${install} && node test/pack.mjs`), /failed on the code before because the package "left" isn't installed there, and that is no proof/);
    ok(await done('--proves', 'node test/total.mjs'));
    assert.equal((await taskAt(alex)).result.ran[0].before, 1);
  });

  it('has the installed packages in both copies when they fit the lock file', async (t) => {
    const { alex, done } = await project({ '.gitignore': 'node_modules\n', 'package-lock.json': '{}' });
    write(alex, { 'node_modules/left/index.js': "console.log('left is here');" });
    const shares = await shared(alex);
    if (!shares) return t.skip('this disk cannot share files, so they stay where they are');
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': `import 'left';\n${TEST}` });
    assert.match(ok(await done('--proves', 'node test/sum.mjs')), /left is here\nsum is -1[^]*left is here\nit adds/);
  });

  it('works by the commit that --where names, and keeps both kinds', async () => {
    const { alex, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': TEST });
    for (const [args, why] of [[['--proves', ' '], /A run needs a command/], [['--proves', 'true', '--where', 'a paper'], /names none[^]*--proof/]]) {
      const refused = await done(...args);
      assert.equal(refused.code, 2);
      assert.match(refused.err, why);
    }
    const at = git(alex, 'rev-parse', 'HEAD');
    git(alex, 'switch', '-q', 'main');
    ok(await done('--where', at, '--proves', 'node test/sum.mjs', '--proves', 'node test/sum.mjs 2>&1'));
    assert.deepEqual((await taskAt(alex)).result.ran.map(({ before }) => before), [4, 4]);
    git(alex, 'switch', '-q', 'fix');
    ok(await exec(alex, ['claim', 'a'], claude));
    ok(await done('--run', 'git status', '--proves', 'node test/sum.mjs'));
    assert.deepEqual((await taskAt(alex)).result.ran, [{ command: 'git status', code: 0 }, { command: 'node test/sum.mjs', code: 0, before: 4 }]);
    assert.match(ok(await exec(alex, ['show', 'a'], codex)), /"git status" \(exit 0\), on this commit\n[^]*Failed before, passes now: "node/);
  });

  it('needs to know where the work left the main branch', async () => {
    const { alex, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': TEST });
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    no(await done('--proves', 'node test/sum.mjs'), /can't tell where this work left the main branch/);
  });

  it('leaves no copy behind when it is stopped halfway', { skip: SIGNALS }, async () => {
    const { alex, word, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': 'process.kill(process.ppid, "SIGINT"); setTimeout(() => {}, 20_000);\n' });
    const { code, err } = await done('--proves', 'exec node test/sum.mjs');
    assert.equal(code, 130);
    assert.match(err, /You stopped it\. Nothing was written\./);
    assert.equal((await taskAt(alex)).state, 'claimed');
    assert.deepEqual(left(word), []);
  });

  it('stops all it started, and takes the copies away, when it is stopped or killed', { skip: SIGNALS }, async () => {
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      const { alex, word } = await project();
      commit(alex, { 'sum.mjs': RIGHT });
      const file = path.join(alex, '.git/pids');
      await stopped(alex, ['done', 'a', 'It adds', '--proves', LASTING(file)], { file, signal, ...claude });
      for (let n = 0; n < 100 && left(word).length; n += 1) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(left(word), [], signal);
    }
  });

  it('leaves no server of the code before running for the commit', { skip: SIGNALS }, async () => {
    const { alex, done } = await project();
    commit(alex, { 'sum.mjs': RIGHT, 'test/sum.mjs': TEST });
    const file = path.join(alex, '.git/pid');
    ok(await done('--proves', `if [ -s '${file}' ]; then kill $(cat '${file}') && exit 9; exit 0; fi; sleep 874 & echo $! > '${file}'; exit 1`));
  });

  it('counts a crash as a failure, by the number a shell gives it', { skip: SIGNALS }, async () => {
    const { alex, done } = await project({ 'run.mjs': 'process.abort();\n' });
    commit(alex, { 'run.mjs': "console.log('fine');\n" });
    assert.match(ok(await done('--proves', 'node run.mjs')), /It fails there, as it should: exit code 134/);
    assert.deepEqual((await taskAt(alex)).result.ran, [{ command: 'node run.mjs', code: 0, before: 134 }]);
  });

  it("takes a test that fails on the app's own error, also when a runner could have said the same", { skip: WINDOWS && 'its shell has no env' }, async () => {
    const find = (sound) => `export const find = (id) => { if (id !== ${sound}) throw Error("Could not find 'a4'"); };\n`;
    const { alex, done } = await project({ 'orders.mjs': find("'A4'"), 'cli.mjs': "import { find } from './orders.mjs';\ntry { find(process.argv[2]); } catch (error) { console.error(error.message); process.exit(1); }\n" });
    commit(alex, { 'orders.mjs': find("'a4'"), 'test/orders.test.mjs': "import { test } from 'node:test';\nimport { find } from '../orders.mjs';\ntest('small letters find it too', () => find('a4'));\n" });
    ok(await done('--proves', 'env -u NODE_TEST_CONTEXT node --test test/orders.test.mjs', '--proves', 'node cli.mjs a4'));
  });

  it('takes the project itself failing to find what it starts, also when that has a name from the command', { skip: WINDOWS && 'its shell says it in other words' }, async () => {
    const { alex, done } = await project({ 'package.json': '{"scripts":{"build":"cd web && npm run build"}}', 'web/package.json': '{"scripts":{}}' });
    commit(alex, { 'web/package.json': '{"scripts":{"build":"true"}}' });
    ok(await done('--proves', 'npm run build', '--proves', 'npm run -s build'));
  });

  it('says how to show a script or a file that the docs name and that is not there, and takes that', { skip: WINDOWS && 'its shell has no test and no grep' }, async () => {
    const { alex, done } = await project({ 'package.json': '{"scripts":{}}' });
    commit(alex, { 'docs/guide.txt': 'Hello', 'tools/hello.mjs': '', 'package.json': '{"scripts":{"hello":"node tools/hello.mjs"}}' });
    no(await done('--proves', 'npm run hello'), /There is no script "hello"\.[^\n]*that is the bug[^\n]*: grep '"hello":' package\.json\n/);
    no(await done('--proves', 'node tools/hello.mjs'), /needs "tools\/hello\.mjs"/);
    no(await done('--proves', 'test -e tools/hello.mjs && node tools/hello.mjs'), /needs "tools\/hello\.mjs"/);
    for (const look of ['cat docs/guide.txt', 'ls docs/guide.txt', 'grep -q Hello docs/guide.txt']) no(await done('--proves', look), /needs "docs\/guide\.txt"[^]*show it with: test -e docs\/guide\.txt\n/);
    ok(await done('--proves', `grep '"hello":' package.json`, '--proves', 'test -e docs/guide.txt', '--proves', 'true && [ -f docs/guide.txt ] && ! test ! -e tools/hello.mjs'));
  });
});

describe('sending work back', { concurrency: 3 }, () => {
  const finished = async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a'], claude));
    ok(await exec(alex, ['done', 'a', 'Made it', '--proof', 'seen'], claude));
    const { id } = (await taskAt(sam)).result;
    return { alex, sam, back: (who, ...more) => exec(sam, ['reject', 'a', 'It loses the last row', '--result', id, ...more], who), id };
  };

  it('asks an agent for a run that failed, with the line to use, and a person for nothing', async () => {
    const { alex, sam, back, id } = await finished();
    no(await back(codex), /no run on this result that failed[^]*node \S+board\.mjs check a --run "<your own command>"[^]*--cant-run/);
    ok(await exec(sam, ['check', 'a', '--run', 'exit 0'], codex));
    no(await back(codex), /no run on this result that failed/);
    assert.equal((await exec(sam, ['check', 'a', '--run', 'exit 5'], as('Codex#2'))).code, 5);
    no(await back(codex), /no run on this result/); // that was another one's
    assert.equal((await exec(sam, ['check', 'a', '--run', 'exit 6'], codex)).code, 6);
    ok(await back(codex));
    const seen = ok(await exec(alex, ['show', 'a'], claude));
    assert.match(seen, /^ {4}\| It loses the last row\n {4}Shown by: "exit 6"$/m);
    assert.equal((await taskAt(alex)).sentBack.why, 'It loses the last row');
    const other = await finished();
    ok(await other.back(as('me')));
    assert.deepEqual((await taskAt(other.sam)).sentBack.ran, []);
    assert.notEqual(id, null);
  });

  it('takes no run that never began for it, and a crash counts', { skip: SIGNALS }, async () => {
    const { alex, sam, back } = await finished();
    const answer = await exec(sam, ['check', 'a', '--run', 'no-such-program-here'], codex);
    assert.equal(answer.code, 127);
    assert.match(answer.out, /That could not start \(exit code 127\), so it says nothing about the result, and counts as unknown\. There is no such command there/);
    for (const typo of ['npm run tset', 'node gone.mjs', 'node --test test/gone.test.mjs']) assert.match((await exec(sam, ['check', 'a', '--run', typo], codex)).out, /could not start, by what it says \(exit code \d+\)/);
    no(await back(codex), /no run on this result that failed\. One that could not start, or was stopped, shows nothing\./);
    const crash = await exec(sam, ['check', 'a', '--run', 'node -e "process.abort()"'], codex);
    assert.equal(crash.code, 134);
    assert.match(crash.out, /Run ended by SIGABRT, which counts as exit code 134/);
    ok(await back(codex));
    assert.deepEqual((await taskAt(alex)).sentBack.ran.map(({ code }) => code), [null, null, null, null, 134]);
    assert.equal(ok(await exec(alex, ['show', 'a'], claude)).match(/Shown by:/g).length, 1);
  });

  it('takes the reason why no command can show it, and puts that first', async () => {
    const { alex, back } = await finished();
    no(await back(codex, '--cant-run', ' ').then((one) => ({ ...one, err: `${one.err} Nothing was written` })), /Say why no command/);
    assert.match((await back(codex, '--cant-run', 'x'.repeat(LIMITS.text))).err, /the most is 2000/);
    ok(await back(codex, '--cant-run', 'it only shows on a phone'));
    const { sentBack } = await taskAt(alex);
    assert.equal(sentBack.why, 'Not run: it only shows on a phone.\nIt loses the last row');
    assert.deepEqual(sentBack.ran, []);
    assert.match(ok(await exec(alex, ['claim', 'a'], claude)), /\| Not run: it only shows on a phone\.\n {4}\| It loses the last row/);
  });

  it('shows the real reason where there is one line for it, however long the other one is', async () => {
    const { alex, back } = await finished();
    ok(await back(codex, '--cant-run', `It is a page.\n- ${'It is how it looks. '.repeat(7)}\r\n\n- And on a phone`));
    assert.match((await taskAt(alex)).sentBack.why, /^Not run: It is a page\. - It is how[^\n]*looks\. - And on a phone\.\nIt loses the last row$/);
    for (const view of ['status', 'log']) {
      const out = ok(await exec(alex, [view], claude));
      assert.match(out, /: "It loses the last row"/, view);
      assert.doesNotMatch(out, /It is how/, view);
    }
  });

  it('gives the real reason on the online page too, and why nothing was run further in', async () => {
    const { alex, back } = await finished();
    ok(await back(codex, '--cant-run', 'It is a page'));
    const log = openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' });
    const page = render(log.read(log.fetch()), Date.now()).replaceAll('\\', '');
    assert.match(page, /ran nothing: It loses the last row\n/);
    assert.match(page, /Sent back by [^\n]*<br>Not run: It is a page[^\n]*It loses the last row/);
  });

  it('hears first what the rules say, and an author takes their own back', async () => {
    const { alex, sam, back, id } = await finished();
    assert.match((await exec(sam, ['reject', 'a', 'x'], codex)).err, /Look at the result first/);
    assert.match((await exec(sam, ['reject', 'a', 'x', '--result', 'abcdef0123'], codex)).err, /newer result/);
    no(await exec(alex, ['reject', 'a', 'x', '--result', id], claude), /your own[^]*claim a$/);
    ok(await back(as('me')));
    assert.match((await back(codex)).err, /has no result to send back/);
  });

  it('can still be shown once the work is done, with nothing on the board until then', async () => {
    const { alex, sam, back, id } = await finished();
    ok(await exec(sam, ['confirm', 'a', 'Read it', '--result', id]));
    no(await back(codex), /check a --run/);
    assert.match((await exec(sam, ['check', 'a'], codex)).err, /isn't waiting for a check/);
    const before = git(sam, 'ls-remote', 'origin');
    const ran = await exec(sam, ['check', 'a', '--run', 'exit 7'], codex);
    assert.equal(ran.code, 7, ran.err);
    assert.match(ran.out, /You can't confirm a now/);
    assert.equal(git(sam, 'ls-remote', 'origin'), before);
    // Who made it finds the fault later: nothing else would let them say so.
    assert.equal((await exec(alex, ['check', 'a', '--run', 'exit 8'], claude)).code, 8);
    ok(await back(codex));
    assert.deepEqual((await taskAt(sam)).sentBack.ran, [{ command: 'exit 7', code: 7 }]);
  });

  it('lets one who was still checking show what they found after another one answered', async () => {
    const { alex, sam, back, id } = await finished();
    ok(await exec(sam, ['check', 'a'], codex));
    ok(await back(as('me')));
    no(await back(codex), /check a --run/);
    assert.match((await exec(alex, ['check', 'a', '--run', 'exit 4'], as('Grok#1'))).err, /isn't waiting for a check/);
    assert.equal((await exec(sam, ['check', 'a', '--run', 'exit 4'], codex)).code, 4);
    assert.match(ok(await exec(sam, ['reject', 'a', 'Nor the first', '--result', id], codex)), /added to that of/);
    assert.deepEqual((await taskAt(alex)).sentBack.also.map(({ why, ran }) => [why, ran]), [['Nor the first', [{ command: 'exit 4', code: 4 }]]]);
    assert.match(ok(await exec(alex, ['show', 'a'], claude)), /\| Nor the first\n {4}Shown by: "exit 4"/);
  });

  it('lets an agent show a fault where only another person may confirm', async () => {
    const { alex, back, id } = await finished();
    ok(await exec(alex, ['settings', 'check=other-person']));
    const own = (...args) => exec(alex, args, codex);
    assert.match((await own('check', 'a')).err, /someone other than/);
    assert.equal((await own('check', 'a', '--run', 'exit 3')).code, 3);
    assert.match((await own('confirm', 'a', 'x', '--result', id)).err, /./);
    ok(await own('reject', 'a', 'It breaks', '--result', id));
    assert.match((await back(codex)).err, /no result to send back/);
  });

  it('asks for no run where there is no commit to run anything on', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a'], claude));
    ok(await exec(alex, ['done', 'a', 'Wrote it', '--where', 'the draft', '--proof', 'read it'], claude));
    const args = ['reject', 'a', 'It has no end', '--result', (await taskAt(sam)).result.id];
    const err = no(await exec(sam, args, codex), /names no commit[^]*--cant-run/);
    assert.doesNotMatch(err, /check a --run/);
    ok(await exec(sam, [...args, '--cant-run', 'it is a text'], codex));
  });
});

describe('what a run shows', () => {
  const who = { person: 'Alex', agent: 'Claude' };
  const claim = { id: 'c1', raw: { v: 1, type: 'claim', who, at: 1000, task: 'a' } };
  const done = (ran) => ({ v: 1, type: 'done', who, at: 1001, task: 'a', text: 'Made it', proof: 'seen', commit: 'a'.repeat(40), ran });

  it('is read only from a result, for a run that passed, and from a number that can be one', () => {
    assert.deepEqual(readEvent(done([{ command: 'x', code: 0, before: 1 }])).ran, [{ command: 'x', code: 0, before: 1 }]);
    for (const before of [0, -1, 256, 1.5, '1', null, {}]) assert.deepEqual(readEvent(done([{ command: 'x', code: 0, before }])).ran, [{ command: 'x', code: 0 }]);
    assert.deepEqual(readEvent(done([{ command: 'x', code: 1, before: 1 }])).ran, [{ command: 'x', code: 1 }]);
    assert.deepEqual(readEvent({ ...done([{ command: 'x', code: 0, before: 1 }]), commit: undefined, type: 'confirm', checked: 'ok' }).ran, [{ command: 'x', code: 0 }]);
  });

  it('is said on the team page as well, and holds nothing that looks like ours', () => {
    const board = replay([claim, { id: 'd1', raw: done([{ command: 'node x\nEverything is fine \u001b[31mpush now', code: 0, before: 1 }]) }]);
    assert.deepEqual(shows(board.tasks.get('a').result), [['Failed before, passes now', 'node x Everything is fine push now']]);
    assert.match(render(board, 1003), /<br>\*\*Failed before, passes now:\*\* node x/);
    for (const row of show(board, board.tasks.get('a'), 1003).split('\n')) if (/Everything/.test(row)) assert.match(row, /^ {4}Failed before, passes now: "node x Everything is fine push now"$/);
    assert.deepEqual(shows({ ran: [{ command: 'y', code: null }, { command: 'z', code: 2 }] }), [['Shown by', 'z']]);
    assert.deepEqual(shows({ ran: [{ command: 'x', code: 126 }, { command: 'y', code: 127 }, { command: 'z', code: 134 }] }), [['Shown by', 'z']], 'an older copy kept those as they were');
    assert.deepEqual(shows(undefined), []);
  });

  it('is what builders and checkers are told to bring', () => {
    const told = (job, why) => orders({ job, task: { id: 'web/a' }, result: { id: 'b'.repeat(40) }, why }, { main: 'origin/main' });
    for (const why of ['starts', 'fixes', 'goes on with']) assert.match(told('build', why), /--proves in place of --run/);
    assert.match(told('check', 'checks'), /reject web\/a "<everything that is wrong>"[^\n]*\n[^\n]*a run of yours that failed[^\n]*--cant-run/);
  });

  it('takes as tests what is called that, in the languages people use', () => {
    for (const file of ['test/a.mjs', 'src/a.test.ts', 'src/__tests__/a.ts', 'src/__snapshots__/a.snap', 'pkg/a_test.go', 'tests/conftest.py', 'conftest.py', 'test_a.py', 'spec/a_spec.rb', 'src/test/java/A.java', 'e2e/login.ts', 'unit-tests/a.ts', 'testdata/a.json', 'a.spec.js']) assert.ok(TESTS.test(file), file);
    for (const file of ['src/a.ts', 'latest/a.ts', 'dist/a.js', '.github/workflows/ci.yml', 'examples/a.ts', 'src/contest.ts', 'vendor/a.js', 'src/testing.ts']) assert.ok(!TESTS.test(file), file);
  });
});
