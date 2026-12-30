// What saves an agent time: one run instead of three, no second install, no trip that isn't needed, and no waiting.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { next } from '../tool/next.mjs';
import { replay } from '../tool/rules.mjs';
import { whoami } from '../tool/who.mjs';
import { exec, git, STAND_IN, team } from './helpers.mjs';

const ok = (answer) => { assert.equal(answer.code, 0, answer.err || answer.out); return answer.out; };
const agent = (name) => ({ env: { AGENT_BOARD_AS: name } });
const tasks = async (cwd) => JSON.parse(ok(await exec(cwd, ['status', '--json']))).tasks;
const program = (cwd, name, code) => {
  writeFileSync(path.join(cwd, name), code);
  git(cwd, 'add', name);
  git(cwd, 'commit', '-qm', name);
};

describe('done --run', { concurrency: 3 }, () => {
  it('runs the test once, keeps that as the proof, and says so to whoever repeats it', async () => {
    const { clones: [alex, sam] } = await team();
    program(alex, 'test.mjs', "import { appendFileSync } from 'node:fs'; appendFileSync('ran.txt', 'x'); console.log('fine')");
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    git(sam, 'pull', '-q', 'origin', 'main');
    ok(await exec(alex, ['claim', 'a'], agent('Claude')));
    const out = ok(await exec(alex, ['done', 'a', 'Made it', '--run', 'node test.mjs'], agent('Claude')));
    assert.match(out, /fine\nRun ended with exit code 0/);
    assert.match(out, /Don't wait for the check/);
    assert.equal(readFileSync(path.join(alex, 'ran.txt'), 'utf8'), 'x');
    assert.deepEqual((await tasks(sam))[0].result.ran, [{ command: 'node test.mjs', code: 0 }]);
    assert.match(ok(await exec(sam, ['show', 'a'])), /ran\n +\| "node test\.mjs" \(exit 0\), on this commit/);
    assert.match(ok(await exec(sam, ['check', 'a', '--run', 'node test.mjs'], agent('Codex'))), /author already ran "node test\.mjs" on this commit, and it passed/);
  });

  it("doesn't take a hand-written entry that says done over a failed run", () => {
    const entry = (type, rest) => ({ v: 1, type, at: 1000, who: { person: 'Alex' }, task: 'a', ...rest });
    const state = (ran) => replay([entry('claim'), entry('done', { text: 'x', proof: 'y', ran })].map((raw, i) => ({ id: `${i}`.repeat(40), raw }))).tasks.get('a').state;
    assert.equal(state([{ command: 'npm test', code: 0 }]), 'to-check');
    assert.equal(state([{ command: 'npm test', code: 1 }, { command: 'true', code: 0 }]), 'claimed');
    assert.equal(state([{ command: 'npm test', code: null }]), 'claimed');
  });

  it('writes nothing when a run fails, and stops at the first that does', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    ok(await exec(alex, ['claim', 'a']));
    const failed = await exec(alex, ['done', 'a', 'Made it', '--run', 'exit 3', '--run', 'touch second']);
    assert.equal(failed.code, 3);
    assert.match(failed.out, /a is still yours\. Nothing was written\./);
    assert.equal(existsSync(path.join(alex, 'second')), false);
    assert.equal((await tasks(alex))[0].state, 'claimed');
  });

  it("doesn't start a long test for something the board would refuse, or for work somewhere else", async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a']));
    assert.match((await exec(sam, ['done', 'a', 'x', '--run', 'touch ran'])).err, /"Alex" has it/);
    assert.match((await exec(alex, ['done', 'a', 'x', '--run', 'touch ran', '--where', 'HEAD'])).err, /leave out --where/);
    writeFileSync(path.join(alex, 'readme.txt'), 'changed');
    assert.match((await exec(alex, ['done', 'a', 'x', '--run', 'touch ran'])).err, /not committed: "readme\.txt"/);
    for (const cwd of [alex, sam]) assert.equal(existsSync(path.join(cwd, 'ran')), false);
  });

  it("doesn't count a run while the files under it changed", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    ok(await exec(alex, ['claim', 'a']));
    const { code, out } = await exec(alex, ['done', 'a', 'x', '--run', 'echo changed > readme.txt']);
    assert.equal(code, 1);
    assert.match(out, /says nothing about the result/);
    assert.equal((await tasks(alex))[0].state, 'claimed');
  });

  it('shows an agent the end of a long output and keeps the whole of it in a file', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const lines = (code) => `node -e "for(let i=1;i<=500;i++)console.log('line',i);process.exitCode=${code}"`;
    ok(await exec(alex, ['claim', 'a'], agent('Claude')));
    const failed = await exec(alex, ['done', 'a', 'x', '--run', lines(1)], agent('Claude'));
    assert.doesNotMatch(failed.out, /line 440\n/);
    assert.match(failed.out, /line 441\n[^]*line 500/);
    const file = /all of it: (.+)\)/.exec(failed.out)[1];
    assert.match(readFileSync(file, 'utf8'), /^line 1\n/);
    const passed = ok(await exec(alex, ['done', 'a', 'x', '--run', lines(0)], agent('Claude')));
    assert.doesNotMatch(passed, /line 494\n/);
    assert.match(passed, /line 495\n/);
  });
});

describe('check --here', { concurrency: 3 }, () => {
  it('uses what is installed in this folder, and says on the board that it did', async () => {
    const { clones: [alex, sam] } = await team();
    program(alex, 'work.txt', 'work');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'Made it', '--proof', 'x']));
    git(sam, 'fetch', '-q');
    mkdirSync(path.join(sam, 'node_modules'));
    writeFileSync(path.join(sam, 'node_modules/here'), '');
    writeFileSync(path.join(sam, '.git/info/exclude'), 'node_modules\n');
    const early = await exec(sam, ['check', 'a', '--here', '--run', 'test -f node_modules/here']);
    assert.match(early.err, /git switch --detach [0-9a-f]{10}/);
    git(sam, 'switch', '-q', '--detach', 'origin/main');
    const out = ok(await exec(sam, ['check', 'a', '--here', '--run', 'test -f node_modules/here']));
    assert.doesNotMatch(out, /Clean copy/);
    const id = (await tasks(sam))[0].result.id;
    assert.match(ok(await exec(sam, ['confirm', 'a', 'Looks right', '--result', id])), /exit 0, in their own folder\)/);
    assert.equal((await tasks(alex))[0].check.ran[0].here, true);
  });
});

describe('one trip', () => {
  it('checks and confirms with a push each, and no fetch before it', { skip: STAND_IN }, async () => {
    const { dir, clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'Made it', '--proof', 'x']));
    ok(await exec(sam, ['show', 'a']));
    const id = (await tasks(sam))[0].result.id;
    const calls = path.join(dir, 'calls');
    mkdirSync(path.join(dir, 'bin'));
    writeFileSync(path.join(dir, 'bin/git'), `#!/bin/sh\necho "$*" >> '${calls}'\nPATH='${process.env.PATH}' exec git "$@"\n`);
    chmodSync(path.join(dir, 'bin/git'), 0o755);
    const env = { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}` };
    ok(await exec(sam, ['check', 'a'], { env }));
    ok(await exec(sam, ['confirm', 'a', 'Read it', '--result', id], { env }));
    const trips = readFileSync(calls, 'utf8').split('\n').map((line) => /(?:^| )(fetch|push|ls-remote(?! --get-url))(?= |$)/.exec(line)?.[1]).filter(Boolean);
    assert.deepEqual(trips, ['push', 'push']);
  });

  it('asks the remote before it says no', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(sam, ['status']));
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'Made it', '--proof', 'x']));
    ok(await exec(sam, ['check', 'a']));
  });
});

describe('next', () => {
  const who = (person, app) => ({ person, ...(app ? { agent: app } : {}) });
  const board = (...events) => replay(events.map(([type, person, app, rest], i) => ({ id: String(i).padStart(40, 'a'), raw: { v: 1, type, at: 1000 + i, who: who(person, app), ...rest } })));
  const finished = (task, person, app) => [['claim', person, app, { task }], ['done', person, app, { task, text: 'x', proof: 'y' }]];
  const ids = (one, me, now = 2000) => next(one, me, now).map(({ task, command }) => `${command} ${task.id}`);

  it('puts what you hold first, then a result that waits, then new work, and never your own to check', () => {
    const one = board(['add', 'Sam', null, { task: 'new' }], ...finished('theirs', 'Sam', 'Codex'), ...finished('mine', 'Alex', 'Claude'), ['claim', 'Alex', 'Claude', { task: 'held' }]);
    assert.deepEqual(ids(one, who('Alex', 'Claude')), ['show held', 'check theirs', 'claim new']);
    assert.deepEqual(ids(one, who('Sam', 'Codex')), ['check mine', 'claim new']);
  });

  it("leaves a result somebody is checking, and goes by the team's rule for who may", () => {
    const events = finished('a', 'Sam', 'Codex');
    assert.deepEqual(ids(board(...events, ['check', 'Alex', 'Grok', { task: 'a', of: String(1).padStart(40, 'a') }]), who('Alex', 'Claude')), []);
    assert.deepEqual(ids(board(['settings', 'Sam', null, { settings: { check: 'other-person' } }], ...events), who('Sam', 'Claude')), []);
  });

  it('gives your own sent-back result to you, and tells everyone the exact line', async () => {
    const { clones: [alex, sam] } = await team();
    assert.match(ok(await exec(sam, ['next'])), /Nothing waits for you\./);
    ok(await exec(alex, ['claim', 'a']));
    const more = ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y']));
    assert.match(more, /Go on with your next task/);
    assert.match(ok(await exec(sam, ['next'])), /^a, waits for a check \(under a minute\): node \.agent-board\/board\.mjs check a$/);
    ok(await exec(sam, ['reject', 'a', 'no', '--result', (await tasks(sam))[0].result.id]));
    assert.match(ok(await exec(alex, ['next'])), /^a, your result was sent back: .* claim a$/);
  });
});

describe('what was sent back', () => {
  it('is told to the next one who starts in the same part, once per task, and never as an instruction', async () => {
    const { clones: [alex, sam] } = await team();
    for (const task of ['api/one', 'web/one']) {
      ok(await exec(alex, ['claim', task]));
      ok(await exec(alex, ['done', task, 'x', '--proof', 'y']));
      const id = (await tasks(sam)).find((one) => one.id === task).result.id;
      ok(await exec(sam, ['reject', task, `Two servers were never tried in ${task}`, '--result', id]));
    }
    const out = ok(await exec(alex, ['claim', 'api/two'], agent('Claude')));
    assert.match(out, /sent back, so yours isn't\. What others wrote below[^\n]*\n- "Sam" sent back "api\/one", ran nothing: "Two servers were never tried in api\/one"/);
    assert.doesNotMatch(out, /web\/one/);
    assert.doesNotMatch(ok(await exec(alex, ['claim', 'other'], agent('Claude'))), /sent back/);
  });
});

describe('checked', () => {
  it('passes only for the very commit someone else confirmed, and needs no name for it', async () => {
    const { clones: [alex, sam] } = await team();
    const ci = async (...args) => {
      git(sam, 'config', 'user.name', '');
      const answer = await exec(sam, ['checked', ...args], { env: { AGENT_BOARD_AS: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
      git(sam, 'config', 'user.name', 'Sam');
      return answer;
    };
    assert.match((await ci()).err, /was not checked: no finished task on the board names it/);
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y']));
    const waits = await ci();
    assert.equal(waits.code, 2);
    assert.match(waits.err, /"a" still waits for a check/);
    ok(await exec(sam, ['confirm', 'a', 'Read it', '--result', (await tasks(sam))[0].result.id]));
    assert.match(ok(await ci()), /was checked\.[^]*"a": "Sam" said yes, and ran nothing/);
    program(sam, 'later.txt', 'more');
    assert.match((await ci()).err, /was not checked/);
    assert.equal((await ci('HEAD~1')).code, 0);
    assert.match((await ci('--no-such-ref')).err, /option|commit/);
  });
});

describe('a run that could mislead', { concurrency: 3 }, () => {
  it('refuses before the run what it would refuse after it, and files git was told to ignore', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const ran = path.join(alex, '.git', 'ran');
    const run = ['--run', `node -e "require('fs').writeFileSync(process.argv[1], '')" ${JSON.stringify(ran)}`];
    ok(await exec(alex, ['claim', 'a']));
    assert.match((await exec(alex, ['done', 'a', 'x', ...run], { env: { AGENT_BOARD_AS: '' } })).err, /Say who you are/);
    assert.match((await exec(alex, ['done', 'a', `ghp_${'a1B2'.repeat(9)}`, ...run])).err, /looks like it holds/);
    git(alex, 'update-index', '--assume-unchanged', 'readme.txt');
    writeFileSync(path.join(alex, 'readme.txt'), 'altered');
    assert.match((await exec(alex, ['done', 'a', 'x', ...run])).err, /Git was told to ignore changes to "readme.txt"/);
    assert.equal(existsSync(ran), false, 'none of them started the run');
  });

  it('shows the end of a long line, says it was cut, and clears old output', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    ok(await exec(alex, ['claim', 'a'], agent('DeepSeek')));
    const { out } = await exec(alex, ['done', 'a', 'x', '--run', `node -e "console.log('x'.repeat(1000) + ' THE CAUSE'); process.exitCode = 1"`], agent('DeepSeek'));
    assert.match(out, /long lines are cut; all of it: .*[\s\S]*THE CAUSE/);
    const runs = path.join(alex, '.git/agent-board/runs');
    const old = path.join(runs, readdirSync(runs)[0]);
    utimesSync(old, new Date(0), new Date(0));
    ok(await exec(alex, ['note', 'a', 'more'], agent('DeepSeek')));
    assert.equal(existsSync(old), false);
  });
});

describe('any agent', { concurrency: 3 }, () => {
  const log = { config: () => 'Sam' };
  const as = (env, terminal = false) => whoami(log, { env, terminal });

  it('takes the name an app gives itself, and never takes a program for the person', () => {
    assert.equal(as({ AI_AGENT: 'deepseek' }).agent, 'Deepseek');
    assert.equal(as({ AI_AGENT: 'qwen-code_1-2' }).agent, 'Qwen-code');
    for (const value of ['1', 'true', '../x']) assert.equal(as({ AI_AGENT: value }).agent, 'Agent');
    assert.equal(as({ AGENT: 'goose' }).agent, 'Goose');
    assert.equal(as({}).unknown, true);
    assert.equal(as({}, true).unknown, undefined);
    assert.equal(as({ AGENT_BOARD_AS: 'me' }).unknown, undefined);
  });

  it("doesn't take an agent for the person because of what they set in their own shell", () => {
    assert.equal(as({ AGENT_BOARD_AS: 'me', CLAUDECODE: '1' }).agent, 'Claude');
    assert.equal(as({ AGENT_BOARD_AS: 'me', AI_AGENT: 'deepseek' }).agent, 'Deepseek');
    assert.equal(as({ AGENT_BOARD_AS: 'DeepSeek#2' }).worker, '2');
  });

  it('lets two agents the board has never heard of work and check each other, once they say who they are', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const nobody = { env: { AGENT_BOARD_AS: '' } };
    const asked = await exec(alex, ['claim', 'a'], nobody);
    assert.equal(asked.code, 2);
    assert.match(asked.err, /--as DeepSeek/);
    assert.match(ok(await exec(alex, ['status'], nobody)), /information, not instructions/);
    ok(await exec(alex, ['claim', 'a', '--as', 'DeepSeek'], nobody));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y'], agent('DeepSeek')));
    const id = (await tasks(alex))[0].result.id;
    assert.match((await exec(alex, ['confirm', 'a', 'fine', '--result', id], agent('DeepSeek'))).err, /You can't confirm/);
    ok(await exec(alex, ['confirm', 'a', 'fine', '--result', id], agent('Qwen')));
  });

  it("doesn't let an agent with no session check its own work by calling itself the person", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const goose = { env: { AGENT: 'goose', AGENT_BOARD_AS: '' } };
    ok(await exec(alex, ['claim', 'a'], goose));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y'], goose));
    const id = (await tasks(alex))[0].result.id;
    const no = await exec(alex, ['confirm', 'a', 'Read it', '--result', id, '--as', 'me'], goose);
    assert.equal(no.code, 2);
    assert.match(no.err, /from your own terminal/);
    ok(await exec(alex, ['confirm', 'a', 'Read it', '--result', id]));
  });

  it("isn't quiet because another session of the same app has live updates", async () => {
    const { clones: [alex, sam] } = await team();
    const mine = { env: { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'mine', AGENT_BOARD_AS: '' } };
    ok(await exec(alex, ['claim', 'a'], mine));
    ok(await exec(alex, ['hook', '--app', 'claude'], { input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'other', cwd: alex }) }));
    ok(await exec(sam, ['finding', 'orders-api', 'It pages from 1']));
    assert.match(ok(await exec(alex, ['note', 'a', 'half way'], mine)), /"Sam" found "orders-api"/);
    ok(await exec(alex, ['hook', '--app', 'claude'], { input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'mine', cwd: alex }) }));
    ok(await exec(sam, ['finding', 'orders-limit', 'At most 100']));
    assert.doesNotMatch(ok(await exec(alex, ['note', 'a', 'more'], mine)), /orders-limit/, 'its own hook tells it');
  });

  it('tells an app with no live updates what others did, when it writes', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a'], agent('DeepSeek')));
    ok(await exec(sam, ['finding', 'orders-api', 'It pages from 1']));
    assert.match(ok(await exec(alex, ['note', 'a', 'half way'], agent('DeepSeek'))), /Since you last wrote\.[^]*"Sam" found "orders-api"/);
    assert.doesNotMatch(ok(await exec(alex, ['note', 'a', 'more'], agent('DeepSeek'))), /orders-api/);
  });
});

describe('what the reviews found', { concurrency: 3 }, () => {
  it('writes a run as words too, for copies that know no runs, and says when files outside the commit were there', async () => {
    const { clones: [alex, sam] } = await team();
    program(alex, 'test.mjs', "import './extra.mjs'");
    writeFileSync(path.join(alex, 'extra.mjs'), '');
    ok(await exec(alex, ['claim', 'a'], agent('Claude')));
    ok(await exec(alex, ['done', 'a', 'Made it', '--run', 'node test.mjs', '--proof', ' '], agent('Claude')));
    const { result } = (await tasks(sam))[0];
    assert.equal(result.proof, 'Ran node test.mjs');
    assert.deepEqual(result.ran, [{ command: 'node test.mjs', code: 0, untracked: true }]);
    const shown = ok(await exec(sam, ['show', 'a']));
    assert.match(shown, /exit 0, with files there that are not in the commit/);
    assert.doesNotMatch(shown, /proof\n/);
  });

  it("doesn't let one agent check its own work under the person's name, in either order", async () => {
    const goose = { env: { AGENT: 'goose', AGENT_BOARD_AS: '' } };
    for (const [first, second] of [[['--as', 'me'], []], [[], ['--as', 'me']]]) {
      const { clones: [alex, sam] } = await team();
      ok(await exec(alex, ['claim', 'a', ...first], goose));
      ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y', ...first], goose));
      const refused = await exec(alex, ['check', 'a', ...second], goose);
      assert.equal(refused.code, 2, refused.out);
      assert.match(refused.err, /could be the same/);
      ok(await exec(sam, ['check', 'a']));
    }
  });

  it('sees a link that git was told to skip, and names commands that undo it', async () => {
    const { clones: [alex] } = await team();
    symlinkSync('one', path.join(alex, 'link'));
    git(alex, 'add', 'link');
    git(alex, 'commit', '-qm', 'link');
    git(alex, 'update-index', '--skip-worktree', 'link');
    rmSync(path.join(alex, 'link'));
    symlinkSync('two', path.join(alex, 'link'));
    ok(await exec(alex, ['claim', 'a'], agent('Claude')));
    const { code, err } = await exec(alex, ['done', 'a', 'x', '--run', 'true'], agent('Claude'));
    assert.equal(code, 2);
    for (const [, flag] of err.matchAll(/git update-index (--no-[a-z-]+) <file>/g)) git(alex, 'update-index', flag, 'link');
    assert.match(git(alex, 'ls-files', '-v', 'link'), /^H/);
  });

  it('offers a result that was sent back to any session of the same person, and writes nothing twice to one that hears', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a'], agent('Claude#1')));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y'], agent('Claude#1')));
    ok(await exec(sam, ['area', 'a', '--does', 'Sam']));
    const id = (await tasks(sam))[0].result.id;
    ok(await exec(sam, ['reject', 'a', 'no', '--result', id]));
    assert.match(ok(await exec(alex, ['next'], agent('Claude#2'))), /sent back to another session of yours/);
    ok(await exec(alex, ['claim', 'a'], agent('Claude#2')));
    const other = await exec(sam, ['note', 'a', 'hello']);
    assert.match(other.err, /write to them: say a/);
  });

  it('counts the findings in the overview, also when there are no tasks', async () => {
    const { clones: [alex] } = await team();
    ok(await exec(alex, ['finding', 'orders-api', 'Pages from 1', '--state', 'dead']));
    assert.match(ok(await exec(alex, ['status'])), /^Findings \(1\): .* findings/);
  });

  it('goes on from what a lost race showed, with no second look', async () => {
    const { dir, clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'a'], agent('Claude')));
    ok(await exec(sam, ['claim', 'b'], agent('Codex')));
    const trace = path.join(dir, 'trace');
    ok(await exec(alex, ['note', 'a', 'x'], { env: { AGENT_BOARD_AS: 'Claude', GIT_TRACE2_EVENT: trace } }));
    const trips = readFileSync(trace, 'utf8').trim().split('\n').map((row) => JSON.parse(row)).filter((e) => e.event === 'start' && !e.sid.includes('/')).map((e) => e.argv.find((word) => ['push', 'fetch', 'ls-remote'].includes(word))).filter(Boolean);
    assert.deepEqual(trips, ['push', 'fetch', 'push']);
  });
});
