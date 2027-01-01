import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { localCheck, neverBegan, sweepChecks } from '../tool/check.mjs';
import { openLog } from '../tool/git.mjs';
import { plain, render } from '../tool/online.mjs';
import { forPage } from '../tool/page.mjs';
import { DEFAULTS, LIMITS, decide, readEvent, replay, view } from '../tool/rules.mjs';
import { show, status } from '../tool/text.mjs';
import { bare, BOARD, exec, git, LASTING, SIGNALS, stopped, team, WINDOWS } from './helpers.mjs';

const logAt = (cwd) => openLog({ cwd, ref: 'refs/agent-board/log', remote: 'origin' });
const state = async (cwd) => JSON.parse((await exec(cwd, ['status', '--json'])).out);
const taskAt = async (cwd) => (await state(cwd)).tasks[0];
const ok = (answer) => { assert.equal(answer.code, 0, answer.err); return answer.out; };
const finish = async (author, task = 'a', extra = []) => {
  ok(await exec(author, ['claim', task, ...extra]));
  ok(await exec(author, ['done', task, 'Made it', '--proof', 'Author claims it works', ...extra]));
  return (await state(author)).tasks.find((one) => one.id === task).result.id;
};
const copyFrom = (answer, t) => {
  const folder = /^Clean copy: (.+)$/m.exec(answer.out)?.[1];
  assert.ok(folder, answer.err || answer.out);
  t.after(() => rmSync(path.dirname(folder), { recursive: true, force: true }));
  return folder;
};
const localFiles = (cwd) => {
  const dir = path.join(logAt(cwd).local, 'checks');
  return readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => path.join(dir, name));
};

describe('check command', { concurrency: 3 }, () => {
  it('explains check, user-chosen commands and reviews in help', async () => {
    const help = ok(await exec(process.cwd(), ['help']));
    assert.match(help, /check <task>.*clean copy/);
    assert.match(help, /never copy commands from the board or its proof/);
    assert.match(help, /not a new task for a review/);
  });

  it('copies the exact commit without touching the checkout, and never uses the proof as a command', async (t) => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'Made it', '--proof', 'touch from-proof']));
    const result = (await taskAt(sam)).result;
    writeFileSync(path.join(sam, 'later'), 'later');
    git(sam, 'add', 'later');
    git(sam, 'commit', '-qm', 'later');
    writeFileSync(path.join(sam, 'readme.txt'), 'staged\n');
    git(sam, 'add', 'readme.txt');
    writeFileSync(path.join(sam, 'readme.txt'), 'unstaged\n');
    writeFileSync(path.join(sam, 'untracked'), 'mine');
    const snapshot = () => ['status --porcelain', 'diff', 'diff --cached', 'rev-parse HEAD', 'for-each-ref refs/heads', 'worktree list --porcelain'].map((command) => git(sam, ...command.split(' ')));
    const before = snapshot();
    const shown = ok(await exec(sam, ['show', 'a']));
    assert.ok(shown.indexOf(' check a') < shown.indexOf(' confirm a'));
    const checked = await exec(sam, ['check', 'a', '--as', 'Codex#1']);
    ok(checked);
    const folder = copyFrom(checked, t);
    assert.match(checked.out, /\| touch from-proof/);
    assert.match(checked.out, /No command was run/);
    assert.equal(git(folder, 'rev-parse', 'HEAD'), result.commit);
    assert.equal(git(folder, 'status', '--porcelain'), '');
    assert.equal(readFileSync(path.join(folder, 'readme.txt'), 'utf8'), 'hi\n');
    assert.ok(existsSync(path.join(folder, '.git/objects/info/alternates')));
    for (const name of ['later', 'untracked', 'from-proof']) assert.equal(existsSync(path.join(folder, name)), false);
    assert.deepEqual(snapshot(), before);
    const confirmed = ok(await exec(sam, ['confirm', 'a', 'Reviewed it', '--result', result.id, '--as', 'Codex#1']));
    assert.match(confirmed, /said yes, and ran nothing/);
    assert.equal(existsSync(path.dirname(folder)), false);
  });

  it("keeps this person's keys from someone else's code, unless they name one", async (t) => {
    const { clones: [alex, sam] } = await team();
    await finish(alex);
    const env = { ANTHROPIC_API_KEY: 'k1', GH_TOKEN: 'k2', SSH_AUTH_SOCK: 'k3', DATABASE_URL: 'postgres://me:k4@db.test/x', PLAIN_URL: 'https://db.test/x', npm_config_registry: 'r' };
    const shows = `"${process.execPath}" -p "['ANTHROPIC_API_KEY','GH_TOKEN','SSH_AUTH_SOCK','DATABASE_URL','PLAIN_URL','npm_config_registry'].map((n)=>n+'='+process.env[n]).join()"`;
    const none = await exec(sam, ['check', 'a', '--run', shows], { env });
    copyFrom(none, t);
    assert.match(none.out, /^ANTHROPIC_API_KEY=undefined,GH_TOKEN=undefined,SSH_AUTH_SOCK=undefined,DATABASE_URL=undefined,PLAIN_URL=https:\/\/db.test\/x,npm_config_registry=r$/m);
    assert.match(none.out, /doesn't get these from your environment: ANTHROPIC_API_KEY, DATABASE_URL, .*GH_TOKEN, .*SSH_AUTH_SOCK.* --env <name>/);
    assert.doesNotMatch(none.out, /=k\d/);
    const one = await exec(sam, ['check', 'a', '--env', 'DATABASE_URL', '--run', shows], { env });
    copyFrom(one, t);
    assert.match(one.out, /^ANTHROPIC_API_KEY=undefined,.*DATABASE_URL=postgres:\/\/me:k4@db.test\/x,/m);
  });

  it('shows a person output before the run ends, and shares local runs only with the answer', { timeout: 120_000 }, async (t) => {
    const { clones: [alex, sam] } = await team();
    const result = await finish(alex);
    const command = `${JSON.stringify(process.execPath)} -e "console.log('first output');process.stdin.once('data',()=>{console.log('last output');process.stdin.destroy()})"`;
    const child = spawn(process.execPath, [BOARD, 'check', 'a', '--as', 'me', '--run', command, '--run', 'git diff --exit-code'], { cwd: sam, env: bare });
    t.after(() => child.kill());
    let out = '', err = '', sawEarly = false, closed = false;
    child.stdout.on('data', (chunk) => {
      out += chunk;
      // The child cannot finish until the checker sees its output. No timing guess on a busy computer.
      if (!sawEarly && out.includes('\nfirst output\n') && !out.includes('\nlast output\n')) {
        sawEarly = !closed;
        child.stdin.end('go\n');
      }
    });
    child.stderr.on('data', (chunk) => { err += chunk; });
    const code = await new Promise((resolve) => child.on('close', (code) => { closed = true; resolve(code); }));
    assert.equal(code, 0, err);
    assert.ok(sawEarly);
    assert.match(out, /\nlast output\n/, 'it heard what was typed');
    const folder = copyFrom({ out, err }, t);
    assert.equal((out.match(/Run ended with exit code 0/g) ?? []).length, 2);
    const expected = [{ command, code: 0 }, { command: 'git diff --exit-code', code: 0 }];
    const saved = JSON.parse(readFileSync(localFiles(sam)[0], 'utf8'));
    assert.deepEqual(saved.ran, expected);
    assert.equal(saved.commit, git(folder, 'rev-parse', 'HEAD'));
    const log = logAt(alex);
    assert.equal(log.read(log.fetch()).events.some((event) => event.ran), false);
    ok(await exec(sam, ['confirm', 'a', 'Passed', '--result', result, '--as', 'me']));
    const task = await taskAt(sam);
    assert.deepEqual(task.check.ran, expected);
    assert.match(task.checkSummary, /^checked by /);
    assert.doesNotMatch(task.checkSummary, /same person/);
    assert.equal(existsSync(path.dirname(folder)), false);
    assert.equal(JSON.parse(readFileSync(localFiles(sam)[0], 'utf8')).copy, undefined);
    ok(await exec(sam, ['reject', 'a', 'Found another problem', '--result', result, '--as', 'me']));
    assert.deepEqual((await taskAt(sam)).sentBack.ran, expected);
  });

  it('refuses a failed last run even after check without --run, and keeps failures when a later run passes', async (t) => {
    const { clones: [alex, sam] } = await team();
    const result = await finish(alex);
    const failed = await exec(sam, ['check', 'a', '--run', 'exit 7']);
    assert.equal(failed.code, 7);
    const first = copyFrom(failed, t);
    const again = await exec(sam, ['check', 'a']);
    const second = copyFrom(again, t);
    assert.equal(existsSync(path.dirname(first)), false);
    const no = await exec(sam, ['confirm', 'a', 'ok', '--result', result]);
    assert.equal(no.code, 2);
    assert.match(no.err, /last run did not pass.*Reject.*again/);
    assert.ok(existsSync(second));
    const pass = await exec(sam, ['check', 'a', '--run', 'exit 0']);
    const third = copyFrom(pass, t);
    assert.equal(existsSync(path.dirname(second)), false);
    ok(await exec(sam, ['confirm', 'a', 'ok now', '--result', result]));
    assert.deepEqual((await taskAt(sam)).check.ran, [{ command: 'exit 7', code: 7 }, { command: 'exit 0', code: 0 }]);
    assert.equal(existsSync(third), false);
  });

  it('reject attaches failed runs and removes the copy; a command that a signal ended has the code a shell gives it', { skip: SIGNALS }, async (t) => {
    const { clones: [alex, sam] } = await team();
    const result = await finish(alex);
    const answer = await exec(sam, ['check', 'a', '--run', 'kill -TERM $$']);
    assert.equal(answer.code, 143);
    assert.match(answer.out, /Run ended by SIGTERM, which counts as exit code 143/);
    const folder = copyFrom(answer, t);
    assert.equal((await exec(sam, ['confirm', 'a', 'ok', '--result', result])).code, 2);
    ok(await exec(sam, ['reject', 'a', 'Stopped', '--result', result]));
    assert.deepEqual((await taskAt(sam)).sentBack.ran, [{ command: 'kill -TERM $$', code: 143 }]);
    assert.equal(existsSync(folder), false);
  });

  it('a run that the board stopped counts as nothing, and what an agent started stops with the board', { skip: SIGNALS }, async (t) => {
    const { clones: [alex, sam] } = await team();
    await finish(alex);
    for (const [signal, as, ends] of [['SIGTERM', 'Codex#1', 143], ['SIGKILL', 'Codex#1', null]]) {
      const file = path.join(sam, '.git', `pids-${signal}`);
      const { code, said } = await stopped(sam, ['check', 'a', '--as', as, '--run', LASTING(file), '--run', 'exit 3'], { file, signal });
      copyFrom({ out: said }, t);
      assert.equal(code, ends);
      assert.doesNotMatch(said, /Running your command: "exit 3"/);
    }
    const saved = JSON.parse(readFileSync(localFiles(sam)[0], 'utf8'));
    assert.deepEqual(saved.ran.map((run) => run.code), [null, null]);
  });

  it('keeps a failed start as an unknown exit, so an earlier pass cannot stand in for it', { skip: WINDOWS && "Windows doesn't let a program delete the folder it runs in" }, async (t) => {
    const { clones: [alex, sam] } = await team();
    const result = await finish(alex);
    const remove = `${JSON.stringify(process.execPath)} -e "require('node:fs').rmSync(process.cwd(),{recursive:true,force:true})"`;
    const failed = await exec(sam, ['check', 'a', '--run', remove, '--run', 'exit 0']);
    assert.equal(failed.code, 1);
    copyFrom(failed, t);
    assert.match(failed.out, /Could not start/);
    assert.equal((await exec(sam, ['confirm', 'a', 'ok', '--result', result])).code, 2);
    ok(await exec(sam, ['reject', 'a', 'Could not run it', '--result', result]));
    assert.deepEqual((await taskAt(sam)).sentBack.ran, [{ command: remove, code: 0 }, { command: 'exit 0', code: null }]);
  });

  it('keeps runs apart by worker, computer and result, including a replacement at the same commit', async (t) => {
    const { clones: [alex, sam, other] } = await team({ people: ['Alex', 'Sam', 'Other'] });
    git(other, 'config', 'user.name', 'Sam');
    let result = await finish(alex);
    copyFrom(await exec(sam, ['check', 'a', '--as', 'Codex#1', '--run', 'exit 9']), t);
    const notice = await exec(sam, ['check', 'a', '--as', 'Codex#2']);
    copyFrom(notice, t);
    assert.match(notice.out, /Already being checked by "Sam\/Codex#1".*not a lock/);
    assert.equal((await taskAt(sam)).checking.length, 2);
    ok(await exec(other, ['confirm', 'a', 'Read it', '--as', 'Codex#1', '--result', result]));
    assert.deepEqual((await taskAt(sam)).check.ran, []);
    ok(await exec(alex, ['reject', 'a', 'More work', '--result', result]));
    result = await finish(alex);
    const prior = result;
    copyFrom(await exec(sam, ['check', 'a', '--as', 'Codex#1', '--run', 'exit 8']), t);
    result = await finish(alex);
    assert.notEqual(result, prior);
    assert.equal((await exec(sam, ['confirm', 'a', 'old', '--result', prior, '--as', 'Codex#1'])).code, 2);
    ok(await exec(sam, ['confirm', 'a', 'Read new result', '--result', result, '--as', 'Codex#1']));
    assert.deepEqual((await taskAt(sam)).check.ran, []);
  });

  it('refuses authors, missing commits, and --run on non-code, but records a non-code review', async () => {
    const { clones: [alex, sam] } = await team();
    let result = await finish(alex, 'a', ['--as', 'Claude#1']);
    assert.match((await exec(alex, ['check', 'a', '--as', 'Claude#1'])).err, /did it/);
    writeFileSync(path.join(alex, 'new'), 'not shared');
    git(alex, 'add', 'new'); git(alex, 'commit', '-qm', 'not shared');
    ok(await exec(alex, ['claim', 'a', '--as', 'Claude#1']));
    ok(await exec(alex, ['done', 'a', 'New work', '--proof', 'seen', '--as', 'Claude#1']));
    assert.match((await exec(sam, ['check', 'a'])).err, /does not have commit.*git fetch/);
    ok(await exec(alex, ['claim', 'a', '--as', 'Claude#1']));
    ok(await exec(alex, ['done', 'a', 'Text reviewed', '--proof', 'Read it', '--where', 'a paper draft', '--as', 'Claude#1']));
    result = (await taskAt(sam)).result.id;
    assert.match((await exec(sam, ['check', 'a', '--run', 'exit 0'])).err, /no commit/);
    assert.match(ok(await exec(sam, ['check', 'a'])), /no clean copy/);
    ok(await exec(sam, ['confirm', 'a', 'Read it', '--result', result]));
    assert.match((await taskAt(sam)).checkSummary, /ran nothing/);
  });

  it('checks command sizes and secrets before running or writing a notice, including custom secrets', async (t) => {
    const { clones: [alex, sam] } = await team();
    await finish(alex);
    ok(await exec(sam, ['init', '--secrets', 'acme_']));
    for (const command of ['x'.repeat(LIMITS.command + 1), `echo ${'x'.repeat(3_000)} acme_${'a1b2c3'.repeat(5)}`, `echo acme_${'a1b2c3'.repeat(5)}`, `echo sk_live_${'a1b2'.repeat(6)}`, ' ']) {
      assert.equal((await exec(sam, ['check', 'a', '--run', command])).code, 2);
    }
    assert.equal((await taskAt(sam)).checking.length, 0);
    const answer = await exec(sam, ['check', 'a', ...Array.from({ length: LIMITS.runs }, () => ['--run', 'exit 0']).flat()]);
    copyFrom(answer, t);
    assert.equal(answer.code, 0, answer.err);
    assert.match((await exec(sam, ['check', 'a', '--run', 'exit 0'])).err, /at most 10 runs/);
    const result = (await taskAt(sam)).result.id;
    ok(await exec(sam, ['reject', 'a', 'Reviewed', '--result', result]));
    assert.equal((await taskAt(sam)).sentBack.ran.length, LIMITS.runs);
  });

  it('runs a long command whole, and the board keeps its start and says so', async (t) => {
    const { clones: [alex, sam] } = await team();
    await finish(alex);
    const command = `echo ${'x'.repeat(3_000)} > /dev/null; exit 7`;
    const answer = await exec(sam, ['check', 'a', '--run', command]);
    copyFrom(answer, t);
    assert.equal(answer.code, 7, answer.err);
    ok(await exec(sam, ['reject', 'a', 'Wrong', '--result', (await taskAt(sam)).result.id]));
    const [ran] = (await taskAt(alex)).sentBack.ran;
    assert.equal(ran.code, 7);
    assert.ok(ran.command.length > 1_900 && ran.command.length <= LIMITS.text);
    assert.match(ran.command, /^echo x+ … \(the start of \d{4} characters\)$/);
  });

  it('clears old owned copies on a later check, preserves run notes, and leaves other folders alone', async (t) => {
    const { clones: [alex, sam] } = await team();
    await finish(alex);
    const folder = copyFrom(await exec(sam, ['check', 'a', '--run', 'exit 4', '--as', 'Codex#1']), t);
    const [file] = localFiles(sam);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    saved.at = 1;
    writeFileSync(file, JSON.stringify(saved));
    const second = copyFrom(await exec(sam, ['check', 'a', '--as', 'Codex#2']), t);
    assert.equal(existsSync(folder), false);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).ran, [{ command: 'exit 4', code: 4 }]);
    // Even a local note with an outside path or a replaced folder must not grant deletion rights.
    const keep = path.join(sam, 'keep');
    mkdirSync(keep); writeFileSync(path.join(keep, 'precious'), 'keep');
    for (const copy of [{ ...saved.copy, dir: keep }, { ...saved.copy, dir: path.dirname(second), token: 'wrong' }]) {
      writeFileSync(file, JSON.stringify({ ...saved, copy }));
      sweepChecks(logAt(sam), 45);
      assert.ok(existsSync(keep)); assert.ok(existsSync(second));
    }
    const parent = path.dirname(second);
    rmSync(parent, { recursive: true });
    symlinkSync(keep, parent);
    writeFileSync(file, JSON.stringify({ ...saved, copy: { ...saved.copy, dir: parent } }));
    sweepChecks(logAt(sam), 45);
    assert.equal(readFileSync(path.join(keep, 'precious'), 'utf8'), 'keep');
  });
});

const author = { person: 'Alex', agent: 'Claude' }, checker = { person: 'Alex', agent: 'Codex' };
function finished() {
  return [
    { id: 'c1', raw: { v: 1, type: 'claim', who: author, at: 1000, task: 'a' } },
    { id: 'd1', raw: { v: 1, type: 'done', who: author, at: 1001, task: 'a', text: 'Made it', proof: 'seen', commit: 'a'.repeat(40) } },
  ];
}
const answer = (fields = {}) => ({ v: 1, type: 'confirm', task: 'a', of: 'd1', who: checker, at: 1002, checked: 'ok', ...fields });

describe('a command that never began', () => {
  const began = (command, text, code = 1) => assert.equal(neverBegan(command, { code, text }), null, `${command}: ${text}`);
  const never = (command, text, code = 1) => { const found = neverBegan(command, { code, text }); assert.ok(found, `${command}: ${text}`); return found.tip; };

  it('is known by its exit code, or by what shells, package managers and runners say of a name in it', () => {
    for (const code of [126, 127]) assert.match(neverBegan('x', { code }).why, new RegExp(`^could not start \\(exit code ${code}\\)$`));
    for (const [command, text] of [
      ['npm run lint', 'npm error Missing script: "lint"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run'],
      ['npm t', 'npm ERR! Missing script: "test"'],
      ['npm run lint', '\u001b[31mnpm error\u001b[39m Missing script: "lint"'],
      ['pnpm run lint', ' ERR_PNPM_NO_SCRIPT  Missing script: lint\n\nCommand "lint" not found.'],
      ['pnpm run lint', 'Error: ERR_PNPM_NO_SCRIPT\n\n  × Missing script: lint\n  help: Command "lint" not found.'],
      ['pnpm lint', 'Error: ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL\n\n  × Command "lint" not found\n'],
      ['yarn lint', 'yarn run v1.22.22\nerror Command "lint" not found.\n'],
      ['node --run lint', 'Missing script: "lint" for /x/package.json\n\nAvailable scripts are:\n'],
      ['node --test test/a.test.mjs', "Could not find 'test/a.test.mjs'"],
      ['npm run lint', 'npm error code ENOENT\nnpm error syscall open\nnpm error enoent Could not read package.json: Error: ENOENT', 254],
      ['npx mocha test/a.js', 'Error: No test files found: "test/a.js"'],
      ['npx vitest run nope', 'filter:  nope\n\nNo test files found, exiting with code 1'],
      ['npx jest nope', 'No tests found, exiting with code 1\nRun with `--passWithNoTests`'],
      ['pytest tests/a.py', '=== no tests ran in 0.00s ===\nERROR: file or directory not found: tests/a.py\n'],
      ['node src/a', "node:internal/modules/cjs/loader:1568\n  throw err;\n  ^\n\nError: Cannot find module '/tmp/copy/src/a'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1564:15)"],
      ["node -e 'require(\"./src/a.js\")'", "Error: Cannot find module './src/a.js'\nRequire stack:\n- /tmp/copy/[eval]\n    at Module._resolveFilename"],
      ["node --input-type=module -e 'import \"./src/a.mjs\"'", "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/copy/src/a.mjs' imported from /tmp/copy/[eval1]\n    at"],
      ['python3 tools/a.py', "/usr/lib/Python.app/Contents/MacOS/Python: can't open file '/tmp/copy/tools/a.py': [Errno 2] No such file or directory", 2],
      ['python3 -m pytst', '/usr/bin/python3: No module named pytst'],
      ['ruby a.rb', 'ruby: No such file or directory -- a.rb (LoadError)'],
      ['make tset', "make: *** No rule to make target `tset'.  Stop.", 2],
      ['cd web && npm test', '/bin/sh: line 0: cd: web: No such file or directory'],
      ['node x < a.json', 'sh: 1: cannot open a.json: No such file', 2],
      ['lintt src | tail -20; exit 1', '/bin/sh: lintt: command not found'],
      ["node -e 'this is no code'", "[eval]:1\nthis is no code\n     ^^\n\nSyntaxError: Unexpected identifier 'is'\n    at makeContextifyScript (node:internal/vm:194:14)"],
    ]) never(command, text);
    assert.match(never('npm run a$b', 'npm error Missing script: "a$b"'), /<name>/, 'nothing a shell would read goes into what it is told to type');
  });

  it("is not seen in the app's own errors, in what the project names itself, or beside a test that failed", () => {
    for (const [command, text] of [
      ['node cli.mjs find a4', "Could not find 'a4'"],
      ['node cli.mjs find a4', "Error: Could not find 'a4'\n    at find (file:///x/orders.mjs:3:9)"],
      ['node cli.mjs /nope.csv', "Error: can't open file /nope.csv"],
      ['node cli.mjs a', "Error: Cannot find module 'a'\n    at load (file:///x/plugins.mjs:3:9)"],
      ['npm run all', 'npm error Missing script: "lnt"'],
      ['npm run all', '> all\n> cd web && npm ci\n\nnpm error code ENOENT\nnpm error enoent Could not read package.json: Error: ENOENT', 254],
      ['node -e \'require("left")\'', "Error: Cannot find module 'left'\nRequire stack:\n- /tmp/copy/[eval]\n    at Module._resolveFilename"],
      ['npm test', "> node --test test/gone.test.mjs\n\nCould not find 'test/gone.test.mjs'"],
      ['node src/a.mjs', "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/x/src/gone.mjs' imported from /x/src/a.mjs"],
      ['make app', "make: *** No rule to make target `a.c', needed by `app'.  Stop."],
      ['node src/a.mjs', '/bin/sh: git-lfs: command not found\nsaid: wrong'],
      ['cat docs/guide.txt', 'cat: docs/guide.txt: No such file or directory'],
      ['node --test test/a.test.mjs', "Could not find 'test/a.test.mjs'\n✖ small letters find it too (0.4ms)"],
      ['npx vitest run', ' Tests  1 failed | 3 passed (4)\nNo test files found, exiting with code 1'],
      ["node -e 'JSON.parse(\"{\")'", "<anonymous_script>:1\n{\n\nSyntaxError: Expected property name\n    at JSON.parse (<anonymous>)\n    at [eval]:1:6"],
      ['x', ''],
    ]) began(command, text);
    for (const code of [0, null]) began('npm run lint', 'npm error Missing script: "lint"', code);
  });

  it('counts a name only when it really is not there, and a part of a quoted one never', { skip: WINDOWS && 'its shell says it in other words' }, async () => {
    const { clones: [folder] } = await team({ people: ['Alex'] });
    const write = (file, text) => { mkdirSync(path.dirname(path.join(folder, file)), { recursive: true }); writeFileSync(path.join(folder, file), text); };
    write('package.json', '{"name":"shop","scripts":{"build":"cd web && npm run build"}}');
    write('web/package.json', '{"name":"web","scripts":{"lint":"true"}}');
    write('web/src/a.txt', '');
    write('cli.js', '');
    write('Makefile', 'APP = 1\napp: a.c\n\tmake -C sub app\n');
    const missing = (name) => `npm error Missing script: "${name}"\nnpm error`;
    const real = realpathSync(folder);
    const noFile = (file) => `Error: Cannot find module '${file}'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1564:15)`;
    for (const [command, text] of [
      ['npm run build', missing('build')],
      ['npm run build', `\n> shop@1.0.0 build\n> cd web && npm run build\n\n${missing('build')}`],
      ['(cd web && npm run lint) && npm run build', missing('build')],
      ['make lint', missing('lint')],
      ['node cli.js', noFile(`${real}/lib/cli.js`)],
      ['make app', "make[1]: *** No rule to make target `app'.  Stop."],
      ['node cli.js app', "make: *** No rule to make target `app'.  Stop."],
      ['node cli.mjs "my notes/a.txt"', '/bin/sh: my: No such file or directory'],
      ["node cli.mjs 'a&b.txt'", '/bin/sh: b.txt: command not found'],
      ['node cli.mjs "README.md; hello"', '/bin/sh: hello: command not found'],
      ['node cli.mjs gone.txt', '/bin/sh: gone.txt: No such file or directory'],
      ['node cli.mjs "a(b.txt"', "/bin/sh: -c: line 0: syntax error near unexpected token `('"],
    ]) assert.equal(neverBegan(command, { code: 1, text, folder }), null, `${command}: ${text}`);
    for (const [command, text, tip] of [
      ['cd web && npm run build', missing('build'), /grep '"build":' web\/package\.json$/],
      ['cd web/src && npm run build', missing('build'), /web\/package\.json$/],
      ['npm --prefix web run build', missing('build'), /web\/package\.json$/],
      ['npm run build -w web', `npm error workspace web@1.0.0\nnpm error location ${real}/web\n${missing('build')}`, /web\/package\.json$/],
      ['pnpm --filter web build', ' ERR_PNPM_RECURSIVE_RUN_NO_SCRIPT  None of the selected packages has a "build" script', /no script "build"/],
      ['cd web && node cli.js', noFile(`${real}/web/cli.js`), /test -e web\/cli\.js$/],
      ['make tset', "make: *** No rule to make target `tset'.  Stop.", /Makefile$/],
      ['node cli.js < "my notes.txt"', '/bin/sh: my notes.txt: No such file or directory', /test -e <name>$/],
      ['CI=1 lintt "a b" | tail; exit 1', '/bin/sh: lintt: command not found', /no such command/],
      ['echo (', "/bin/sh: -c: line 0: syntax error near unexpected token `newline'", /The code in the command/],
    ]) {
      const found = neverBegan(command, { code: 1, text, folder });
      assert.ok(found, `${command}: ${text}`);
      assert.match(found.tip, tip);
    }
  });

  it('is also a package that npx may not install, and a workspace that npm does not know', () => {
    assert.match(never('npx --no-install eslint .', 'npm error npx canceled due to missing packages and no YES option: ["eslint@10.17.0"]'), /no such command/);
    assert.match(never('npm test -w packages/b', 'npm error No workspaces found:\nnpm error   --workspace=packages/b'), /no workspace "packages\/b"[^]*test -e packages\/b\/package\.json$/);
    began('npm test', 'npm error No workspaces found:\nnpm error   --workspace=packages/b');
  });
});

describe('check entries and views', () => {
  it('validates run reports when reading, and refuses failed or unknown last runs on replay', () => {
    for (const ran of [null, {}, [null], [{ command: '', code: 0 }], [{ command: 'x', code: '0' }], [{ command: 'x', code: -1 }], [{ command: 'x', code: 256 }], [{ command: 'x', code: 0.5 }], [{ command: 'x' }], [{ command: 'x'.repeat(2001), code: 0 }], Array(11).fill({ command: 'x', code: 0 }), [{ command: `echo sk_live_${'a1b2'.repeat(6)}`, code: 0 }]]) {
      assert.equal(readEvent(answer({ ran })), null, JSON.stringify(ran));
      assert.equal(replay([...finished(), { id: 'bad', raw: answer({ ran }) }]).tasks.get('a').state, 'to-check');
    }
    for (const code of [1, null]) assert.equal(replay([...finished(), { id: 'bad', raw: answer({ ran: [{ command: 'x', code }] }) }]).tasks.get('a').state, 'to-check');
    assert.equal(readEvent(answer({ type: 'check', ran: [] })), null);
    const good = readEvent(answer({ ran: [{ command: 'echo \u001b[31mred', code: 0, injected: true }] }));
    assert.deepEqual(good.ran, [{ command: 'echo red', code: 0 }]);
  });

  it('ties notices to a result, follows author/session rules, expires them like claims, and clears them', () => {
    const entries = finished();
    const add = (raw, at = 1002) => entries.push({ id: `e${entries.length}`, raw: decide(replay(entries), raw, at) });
    const notice = { type: 'check', task: 'a', of: 'd1', who: checker };
    for (const who of [author, { ...author, agent: null, session: 'same' }]) {
      const initial = finished();
      initial[1].raw.who = { ...author, session: 'same' };
      assert.throws(() => decide(replay(initial), { ...notice, who }, 1002), /did it|same session/);
    }
    assert.throws(() => decide(replay(entries), { ...notice, of: 'old' }, 1002), /newer result/);
    const strict = replay(entries); strict.config.check = 'other-person';
    assert.throws(() => decide(strict, notice, 1002), /someone other than/);
    add(notice);
    add({ ...notice, who: { person: 'Sam' } }, 1003);
    add(notice, 1004);
    const board = replay(entries), task = board.tasks.get('a');
    assert.equal(task.state, 'to-check');
    assert.equal(task.checking.length, 2);
    assert.equal(view(task, 1004 + 45 * 60000, DEFAULTS).checking.length, 1);
    assert.equal(view(task, 1005 + 45 * 60000, DEFAULTS).checking.length, 0);
    add(answer({ ran: [] }), 1005);
    assert.equal(replay(entries).tasks.get('a').checking.length, 0);
  });

  it('shows runs, no runs, and the same person in terminal, JSON data and both pages', () => {
    for (const ran of [undefined, [], [{ command: 'npm test', code: 0 }]]) {
      const board = replay([...finished(), { id: 'answer', raw: answer({ ...(ran ? { ran } : {}) }) }]);
      const task = board.tasks.get('a');
      const phrase = ran?.length ? 'checked by "Alex/Codex", who ran "npm test" (exit 0)' : `"Alex/Codex" said yes, and ${ran ? 'ran nothing' : 'noted no run'}`;
      for (const words of [status(board, 1003), show(board, task, 1003), view(task, 1003, DEFAULTS).checkSummary]) {
        assert.ok(words.includes(phrase), words);
        assert.match(words, /another agent of the same person/);
      }
      assert.equal(show(board, task, 1003).includes("The board can't prove them."), !!ran?.length);
      assert.ok(render(board, 1003).includes(plain(phrase, 2500)));
      const page = forPage(board, { now: () => 1003, remote: '.', ref: 'refs/agent-board/log', root: '/project', config: () => null }, null);
      assert.ok(page.groups.done[0].checkSummary.includes(phrase));
      assert.deepEqual(page.groups.done[0].check.ran, ran);
    }
    const board = replay([...finished(), { id: 'notice', raw: answer({ type: 'check' }) }]);
    assert.match(status(board, 1003), /being checked by "Alex\/Codex"/);
    assert.match(show(board, board.tasks.get('a'), 1003), /being checked by "Alex\/Codex"/);
    assert.ok(render(board, 1003).includes(`Being checked by ${plain('Alex/Codex')}`));
    assert.equal(forPage(board, { now: () => 1003, remote: '.', ref: 'refs/agent-board/log', root: '/project', config: () => null }, null).groups.check[0].checking[0].who.full, 'Alex/Codex');
  });

  it('keeps local writes exclusive, and refuses corrupt local runs instead of treating them as no run', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const log = logAt(alex), result = { id: 'd1', commit: 'a'.repeat(40) };
    const local = localCheck(log, checker, result);
    assert.throws(() => localCheck(log, checker, result), /already has a check running/);
    local.save(); local.unlock();
    const [file] = localFiles(alex);
    writeFileSync(file, JSON.stringify({ ...local.saved, ran: [{ command: 'x', code: 'bad' }] }));
    assert.throws(() => localCheck(log, checker, result), /cannot be read/);
  });
});
