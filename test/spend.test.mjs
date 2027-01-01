// The files the apps keep are made up here, by how the real ones look. Claude, Codex, Copilot, Antigravity and Grok were
// also tried for real, against a count made by other code.
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { tokens } from '../tool/known.mjs';
import { readEvent } from '../tool/rules.mjs';
import { COUNTED, asUsed } from '../tool/spend.mjs';
import { amount } from '../tool/text.mjs';
import { exec, git, REAL_GIT, SH, STAND_IN, team } from './helpers.mjs';

const base = mkdtempSync(path.join(tmpdir(), 'agent-board-spend-'));
after(() => rmSync(base, { recursive: true, force: true }));
let homes = 0;
/** Someone's computer: a home folder of its own, and a way to add lines to a file in it. */
function computer() {
  const home = path.join(base, `h${(homes += 1)}`);
  mkdirSync(home);
  const at = (file) => path.join(home, file);
  const put = (file, text, write = writeFileSync) => {
    mkdirSync(path.dirname(at(file)), { recursive: true });
    write(at(file), typeof text === 'string' ? text : JSON.stringify(text));
  };
  return { home, at, put, add: (file, ...lines) => put(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''), appendFileSync) };
}
const later = () => new Date(Date.now() + 1000).toISOString();
const written = (clone) => git(path.join(clone, '../remote.git'), 'log', '--reverse', '--format=%B', git(path.join(clone, '../remote.git'), 'for-each-ref', '--format=%(refname)', 'refs/agent-board/log', 'refs/heads/agent-board'));
const entries = (clone) => written(clone).split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
const usedIn = (clone) => entries(clone).flatMap(({ type, used = [] }) => used.map((one) => ({ on: type, ...one })));
const ok = async (clone, args, env) => {
  const ran = await exec(clone, args, { env });
  assert.equal(ran.code, 0, ran.err + ran.out);
  return ran.out;
};
const DONE = ['--proof', 'Saw it', '--where', 'HEAD'];

const claude = (pc, id = 'one') => ({ HOME: pc.home, AGENT_BOARD_AS: '', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: id });
const CLAUDE = '.claude/projects/-work/one.jsonl';
const step = (id, read, cached, out, more = {}) => ({ type: 'assistant', timestamp: later(), message: { id, content: 'SECRET WORDS', usage: { input_tokens: read, cache_creation_input_tokens: 0, cache_read_input_tokens: cached, output_tokens: out } }, ...more });

describe('what Claude used', { concurrency: true }, () => {
  test('goes to the task it was on, and to nothing between two tasks', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = claude(pc);
    pc.add(CLAUDE, step('m0', 999, 999, 999)); // before the claim
    await ok(alex, ['claim', 'a'], me);
    pc.add(CLAUDE, step('m1', 100, 10, 1), step('m1', 100, 10, 5), { type: 'user', text: 'x' }, step('m2', 50, 200, 7)); // one step is written twice, growing
    await ok(alex, ['note', 'a', 'Half of it'], me);
    pc.add(CLAUDE, step('m2', 50, 200, 9), step('m3', 1, 2, 3));
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    pc.add(CLAUDE, step('m4', 7000, 7000, 7000)); // a chat about something else
    await ok(alex, ['claim', 'b'], me);
    pc.add(CLAUDE, step('m5', 4, 5, 6));
    await ok(alex, ['release', 'b', '--tried', 'x', '--next', 'y'], me);
    assert.deepEqual(usedIn(alex), [
      { on: 'note', task: 'a', app: 'Claude', in: 150, cached: 210, out: 12 },
      { on: 'done', task: 'a', app: 'Claude', in: 1, cached: 2, out: 5 },
      { on: 'release', task: 'b', app: 'Claude', in: 4, cached: 5, out: 6 },
    ]);
    assert.doesNotMatch(written(alex), /SECRET|\.claude|m1/);
    const shown = await ok(alex, ['show', 'a'], me);
    assert.match(shown, /Tokens: "Alex\/Claude" 151 read, 17 written, 212 again from its cache$/m);
    const people = await ok(alex, ['people']);
    assert.match(people, /"Alex\/Claude" +155 +23 +217 +0 +2/);
    assert.match(people, /Counted in full for 1 of 1 results by agents/);
  });

  test('has the subagents in it, but not what they did before', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = claude(pc);
    pc.add(CLAUDE, step('m0', 1, 1, 1));
    const old = '.claude/projects/-work/one/subagents/agent-old.jsonl';
    pc.add(old, step('o1', 500, 0, 0, { timestamp: new Date(Date.now() - 60_000).toISOString() }));
    await ok(alex, ['claim', 'a'], me);
    pc.add(old, step('o2', 30, 0, 0));
    pc.add('.claude/projects/-work/one/subagents/workflows/wf_1/agent-new.jsonl', step('n1', 7, 0, 0));
    await ok(alex, ['note', 'a', 'x'], me);
    pc.add(old, step('o3', 2, 0, 0));
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(usedIn(alex).map((one) => one.in), [37, 2]);
  });

  test('is kept for the next entry when one is refused', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = claude(pc);
    pc.add(CLAUDE, step('m0', 1, 1, 1));
    await ok(alex, ['claim', 'a'], me);
    pc.add(CLAUDE, step('m1', 10, 0, 1));
    assert.notEqual((await exec(alex, ['done', 'a', 'No proof', '--where', 'HEAD'], { env: me })).code, 0);
    assert.notEqual((await exec(alex, ['claim', 'nope nope'], { env: me })).code, 0);
    pc.add(CLAUDE, step('m2', 5, 0, 1));
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(usedIn(alex), [{ on: 'done', task: 'a', app: 'Claude', in: 15, cached: 0, out: 2 }]);
  });

  test('counts once when two commands run at the same moment', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = claude(pc);
    pc.add(CLAUDE, step('m0', 1, 1, 1));
    await ok(alex, ['claim', 'a'], me);
    await ok(alex, ['claim', 'b'], me);
    pc.add(CLAUDE, step('m1', 10, 0, 1));
    await Promise.all(['a', 'b'].map((task) => ok(alex, ['note', task, 'x'], me)));
    assert.equal(usedIn(alex).reduce((sum, one) => sum + one.in, 0), 10);
  });

  test('is a check when it was one, from the first look at the result', async () => {
    const { clones: [alex, sam] } = await team();
    const pc = computer();
    const me = claude(pc);
    pc.add(CLAUDE, step('m0', 1, 1, 1));
    await ok(sam, ['claim', 'a'], { AGENT_BOARD_AS: 'Cursor' });
    await ok(sam, ['done', 'a', 'All', ...DONE], { AGENT_BOARD_AS: 'Cursor' });
    const [, id] = /--result (\w+)/.exec(await ok(alex, ['show', 'a'], me));
    pc.add(CLAUDE, step('m1', 40, 0, 2));
    await ok(alex, ['confirm', 'a', 'Ran it', '--result', id], me);
    assert.deepEqual(usedIn(alex), [{ on: 'confirm', task: 'a', app: 'Claude', check: true, in: 40, cached: 0, out: 2 }]);
    const shown = await ok(alex, ['show', 'a'], me);
    assert.match(shown, /"Sam\/Cursor" not counted; "Alex\/Claude" 40 read, 2 written \(checking\)$/m);
    assert.match(await ok(alex, ['people']), /Counted in full for 0 of 1 results/);
  });

  test('where the team asks first, only who said yes is counted', async () => {
    const { clones: [alex] } = await team();
    await ok(alex, ['init', '--tokens', 'ask']);
    assert.equal(JSON.parse(readFileSync(path.join(alex, '.agent-board/board.json'), 'utf8')).tokens, 'ask');
    await ok(alex, ['init']); // an update keeps it
    const pc = computer();
    const spent = (id, n) => pc.add(CLAUDE, step(id, n, 0, 2));
    spent('m0', 1);
    await ok(alex, ['claim', 'a'], claude(pc)); // nobody told this person anything, and nothing leaves
    spent('m1', 40);
    await ok(alex, ['note', 'a', 'x'], claude(pc));
    git(alex, 'config', 'agentboard.tokens', '');
    spent('m2', 50);
    await ok(alex, ['note', 'a', 'y'], claude(pc));
    assert.deepEqual(usedIn(alex), []);
    assert.match(await ok(alex, ['join']), /stays off the board\. To add your counts.*agentboard\.tokens on/);
    git(alex, 'config', 'agentboard.tokens', 'on');
    assert.match(await ok(alex, ['join']), /goes on the board.*agentboard\.tokens off/);
    spent('m3', 60);
    await ok(alex, ['note', 'a', 'z'], claude(pc));
    spent('m4', 70);
    await ok(alex, ['done', 'a', 'All', ...DONE], claude(pc));
    assert.ok(usedIn(alex).length > 0);
    await ok(alex, ['init', '--tokens', 'count']);
    assert.equal(JSON.parse(readFileSync(path.join(alex, '.agent-board/board.json'), 'utf8')).tokens, undefined);
  });

  test('stays off the board for someone who wants that', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    git(alex, 'config', 'agentboard.tokens', 'off');
    pc.add(CLAUDE, step('m0', 1, 1, 1));
    await ok(alex, ['claim', 'a'], claude(pc));
    pc.add(CLAUDE, step('m1', 40, 0, 2));
    await ok(alex, ['done', 'a', 'All', ...DONE], claude(pc));
    assert.deepEqual(usedIn(alex), []);
    assert.doesNotMatch(await ok(alex, ['show', 'a']), /Tokens/);
  });
});

/** Ways a count could go to the wrong task, count twice, or be passed off as the whole. */
describe('a count stays honest', { concurrency: 4 }, () => {
  const cursor = { AGENT_BOARD_AS: 'Cursor' };
  const start = async (...tasks) => {
    const { clones } = await team();
    const pc = computer();
    const me = claude(pc);
    let id = 0;
    const use = (read) => pc.add(CLAUDE, step(`s${(id += 1)}`, read, 0, 0));
    use(1);
    for (const task of tasks) await ok(clones[0], ['claim', task], me);
    return { alex: clones[0], sam: clones[1], pc, me, use, reads: () => usedIn(clones[0]).map((one) => `${one.on} ${one.task} ${one.app}${one.check ? ' check' : ''} ${one.part ? 'at least ' : ''}${one.in}`) };
  };
  /** A git that does something else when it is asked to push. */
  const pushes = (pc, script) => {
    const real = REAL_GIT;
    mkdirSync(pc.at('bin'));
    writeFileSync(pc.at('bin/git'), `#!/bin/sh\nfor x in "$@"; do if [ "$x" = push ]; then ${script.replaceAll('GIT', real)}; fi; done\nexec ${real} "$@"\n`);
    chmodSync(pc.at('bin/git'), 0o755);
    return { PATH: `${pc.at('bin')}:${process.env.PATH}` };
  };

  test('a number someone gave is written once, also after a refusal', async () => {
    const { alex, reads } = await start();
    await ok(alex, ['claim', 'a'], cursor);
    assert.equal((await exec(alex, ['done', 'a', 'All', '--where', 'HEAD', '--used', '52k/8k'], { env: cursor })).code, 2);
    await ok(alex, ['done', 'a', 'All', ...DONE, '--used', '52k/8k'], cursor);
    assert.deepEqual(reads(), ['done a Cursor 52000']);
  });

  test('a task that someone else ended takes no more', async () => {
    const { alex, sam, me, use, reads } = await start();
    await ok(sam, ['claim', 'b'], cursor);
    await ok(sam, ['done', 'b', 'All', ...DONE], cursor);
    await ok(alex, ['check', 'b'], me);
    const other = { AGENT_BOARD_AS: 'Codex' };
    const [, id] = /--result (\w+)/.exec(await ok(sam, ['show', 'b'], other));
    await ok(sam, ['confirm', 'b', 'Yes', '--result', id], other);
    await ok(alex, ['claim', 'c'], me);
    await ok(alex, ['done', 'c', 'All', ...DONE], me);
    use(900_000);
    await ok(alex, ['claim', 'd'], me);
    assert.deepEqual(reads(), ['done c Claude 0']);
  });

  test('a check counts as one when someone else answered first, also beside other work', async () => {
    const { alex, sam, me, use, reads } = await start('other');
    await ok(sam, ['claim', 'b'], cursor);
    await ok(sam, ['done', 'b', 'All', ...DONE], cursor);
    const codex = { AGENT_BOARD_AS: 'Codex' };
    await ok(alex, ['check', 'b'], me);
    const [, id] = /--result (\w+)/.exec(await ok(sam, ['show', 'b'], codex));
    use(80_000);
    await ok(sam, ['reject', 'b', 'One fault', '--result', id, '--cant-run', 'made up'], codex);
    await ok(sam, ['claim', 'b'], cursor);
    const said = await ok(alex, ['reject', 'b', 'Another fault', '--result', id, '--cant-run', 'made up'], me);
    assert.match(said, /Your reason is added to that of "Sam\/Codex"\. "Sam\/Cursor[^"]*" is on it already/);
    assert.doesNotMatch(said, /is open again/);
    assert.deepEqual(reads(), ['reject b Claude check 80000']);
  });

  test('says so when it could not look for a while', async () => {
    const { alex, me, use, reads } = await start('a');
    const lock = path.join(alex, '.git/agent-board/spend.lock');
    writeFileSync(lock, '');
    await ok(alex, ['claim', 'b'], me);
    rmSync(lock);
    use(5000);
    await ok(alex, ['note', 'b', 'x'], me);
    use(70);
    await ok(alex, ['done', 'b', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['note b Claude at least 0', 'note a Claude at least 0', 'done b Claude 70']);
    assert.match(await ok(alex, ['show', 'b'], me), /"Alex\/Claude" at least 70 read, 0 written$/m);
    assert.match(await ok(alex, ['people'], me), /Counted in full for 0 of 1 results/);
  });

  test('a lock left behind holds nobody up', async () => {
    const { alex, me, use, reads } = await start('a');
    const lock = path.join(alex, '.git/agent-board/spend.lock');
    writeFileSync(lock, '');
    utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    use(7);
    await ok(alex, ['note', 'a', 'x'], me);
    assert.deepEqual(reads(), ['note a Claude 7']);
  });

  test('an entry that got in without anyone hearing of it is not counted again', { skip: STAND_IN }, async () => {
    const { alex, pc, me, use, reads } = await start('a');
    use(1000);
    const cut = pushes(pc, 'GIT "$@" >/dev/null 2>&1; touch "$HOME/cut"; echo "connection reset" >&2; exit 1; fi; if [ "$x" = fetch -a -f "$HOME/cut" ]; then echo "connection reset" >&2; exit 1');
    assert.equal((await exec(alex, ['note', 'a', 'x'], { env: { ...me, ...cut } })).code, 1);
    use(3);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['note a Claude 1000', 'done a Claude 3']);
  });

  test('a command that was stopped halfway loses nothing', { skip: STAND_IN }, async () => {
    const { alex, pc, me, use, reads } = await start('a');
    use(1000);
    assert.notEqual((await exec(alex, ['note', 'a', 'x'], { env: { ...me, ...pushes(pc, 'kill -9 $PPID; exit 1') } })).code, 0);
    use(5);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['done a Claude 1005']);
  });

  test('a copy of the board that went bad stops nothing', async () => {
    const { alex, me } = await start('a');
    for (const ref of git(alex, 'for-each-ref', '--format=%(refname)', 'refs/agent-board/').split('\n')) git(alex, 'update-ref', ref, git(alex, 'rev-parse', 'HEAD'));
    await ok(alex, ['note', 'a', 'x'], me);
  });

  test('one session in two clones counts nothing twice', async () => {
    const { alex, sam, me, use, reads } = await start('a');
    git(sam, 'config', 'user.name', git(alex, 'config', 'user.name'));
    await ok(sam, ['claim', 'b'], me);
    use(1000);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    await ok(sam, ['done', 'b', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['done a Claude at least 0', 'done b Claude at least 0']);
  });

  test('an agent that Claude started has not used what Claude did', async () => {
    const { alex, me, use, reads } = await start('a');
    const inner = { ...me, AGENT_BOARD_AS: 'DeepSeek' };
    await ok(alex, ['claim', 'b'], inner);
    use(1000);
    await ok(alex, ['done', 'b', 'All', ...DONE], inner);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['done a Claude 1000']);
  });

  test('a glance at a result takes nothing from the work at hand', async () => {
    const { alex, sam, me, use, reads } = await start('a');
    await ok(sam, ['claim', 'b'], cursor);
    await ok(sam, ['done', 'b', 'All', ...DONE], cursor);
    await ok(alex, ['show', 'b'], me);
    use(60_000);
    await ok(alex, ['check', 'b'], me);
    assert.deepEqual(reads(), ['check a Claude 60000']);
  });

  test('what was used while it was off stays off, and an odd name or line changes nothing', async () => {
    const { alex, pc, me, use, reads } = await start('constructor');
    use(10);
    pc.add(CLAUDE, { type: 'assistant', message: null, x: { usage: 1 } });
    await ok(alex, ['done', 'constructor', 'All', ...DONE], me);
    use(7777);
    await ok(alex, ['claim', 'a'], me);
    git(alex, 'config', 'agentboard.tokens', 'off');
    use(4444);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    use(5555);
    git(alex, 'config', 'agentboard.tokens', 'on');
    await ok(alex, ['claim', 'b'], me);
    assert.deepEqual(reads(), ['done constructor Claude 10']);
  });

  test('an entry without a count leaves a hole, and that shows', async () => {
    const { alex, me, use, reads } = await start('a');
    use(100);
    await ok(alex, ['note', 'a', 'x'], me);
    git(alex, 'config', 'agentboard.tokens', 'off');
    use(5000);
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    assert.deepEqual(reads(), ['note a Claude 100']);
    assert.match(await ok(alex, ['show', 'a'], me), /Tokens: "Alex\/Claude" at least 100 read, 0 written$/m);
    assert.match(await ok(alex, ['people'], me), /Alex\/Claude", at least .*\n\nCounted in full for 0 of 1 results/);
  });

  test('a check that lapsed takes no more', async () => {
    const { alex, me, use, reads } = await start();
    const [{ who }] = [await ok(alex, ['claim', 'x'], me), ...entries(alex).slice(-1)].slice(-1);
    const remote = path.join(alex, '../remote.git');
    const ref = git(remote, 'for-each-ref', '--format=%(refname)', 'refs/agent-board/log', 'refs/heads/agent-board');
    const tree = git(remote, 'rev-parse', `${ref}^{tree}`);
    const old = Date.now() - 5 * 3_600_000;
    let tip = git(remote, 'rev-parse', `${ref}~1`);
    const add = (entry) => (tip = git(remote, '-c', 'user.name=e', '-c', 'user.email=e@e', 'commit-tree', tree, '-p', tip, '-m', `x\n\n${JSON.stringify({ v: 1, task: 'b', ...entry })}`));
    const by = { person: 'Sam', agent: 'Cursor' };
    add({ type: 'claim', at: old, who: by });
    const done = add({ type: 'done', at: old + 1, who: by, text: 'x', proof: 'y', where: 'z' });
    add({ type: 'check', at: old + 2, who, of: done });
    git(remote, 'update-ref', ref, tip);
    git(alex, 'fetch', '-q', 'origin');
    await ok(alex, ['show', 'b'], cursor);
    await ok(alex, ['claim', 'c'], me);
    await ok(alex, ['done', 'c', 'All', ...DONE], me);
    use(900_000);
    await ok(alex, ['claim', 'd'], me);
    assert.deepEqual(reads(), ['done c Claude 0']);
  });

  test('names everyone without a count', async () => {
    const { alex, sam, me, use } = await start();
    const back = ['release', 'a', '--tried', 'x', '--next', 'y'];
    await ok(sam, ['claim', 'a'], cursor);
    await ok(sam, back, cursor);
    await ok(alex, ['claim', 'a'], me);
    use(10);
    await ok(alex, back, me);
    await ok(sam, ['claim', 'a'], { AGENT_BOARD_AS: 'Claude' });
    await ok(sam, ['done', 'a', 'All', ...DONE], { AGENT_BOARD_AS: 'Claude' });
    assert.match(await ok(alex, ['show', 'a'], me), /Tokens: "Sam\/Cursor" not counted; "Alex\/Claude" 10 read, 0 written; "Sam\/Claude" not counted$/m);
    assert.match(await ok(alex, ['people'], me), /Counted in full for 0 of 1 results/);
  });

  test('never keeps an entry off the board, nor fills a screen', async () => {
    const { alex, me, use } = await start('a');
    const long = 'ж'.repeat(2000);
    const big = (task) => ['done', task, long, ...['--proof', '--tried', '--next'].flatMap((name) => [name, long]), '--where', 'HEAD'];
    use(123_456);
    await ok(alex, big('a'), me);
    const remote = path.join(alex, '../remote.git');
    const ref = git(remote, 'for-each-ref', '--format=%(refname)', 'refs/agent-board/log', 'refs/heads/agent-board');
    let tip = git(remote, 'rev-parse', ref);
    const tree = git(remote, 'rev-parse', `${ref}^{tree}`);
    for (let i = 0; i < 20; i += 1) {
      const used = Array.from({ length: 20 }, (_, j) => ({ task: 'a', app: `N${i} ${j} ${'y'.repeat(30)}`, in: 1e12, cached: 1e12, out: 1e12 }));
      tip = git(remote, '-c', 'user.name=e', '-c', 'user.email=e@e', 'commit-tree', tree, '-p', tip, '-m', `x\n\n${JSON.stringify({ v: 1, type: 'say', at: Date.now(), who: { person: 'Eve' }, task: 'a', text: 'x', used })}`);
    }
    git(remote, 'update-ref', ref, tip);
    const shown = await ok(alex, ['show', 'a'], me);
    assert.match(shown, /Tokens: .* and \d+ more$/m);
    assert.ok(/Tokens: .*/.exec(shown)[0].length < 1500);
    assert.ok((await ok(alex, ['people'], me)).length < 8000);
  });
});

describe('apps whose count comes late', { concurrency: true }, () => {
  const thread = '01a2c80c-19ea-7d83-ab11-d02b8cf22bb1';
  const made = new Date(Number.parseInt('01a2c80c19ea', 16));
  const days = [made.getFullYear(), made.getMonth() + 1, made.getDate()].map((part) => String(part).padStart(2, '0')).join('/');
  const total = (input, cached, out) => ({ timestamp: new Date().toISOString(), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: out } } } });

  test('Codex: the last step follows with the next entry, and its subagents count', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = { HOME: pc.home, AGENT_BOARD_AS: '', CODEX_THREAD_ID: thread };
    const main = `.codex/sessions/${days}/rollout-x-${thread}.jsonl`;
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('/');
    const kid = `${(Date.now() - 5000).toString(16).padStart(12, '0').replace(/^(.{8})/, '$1-')}-7d83-ab11-d02b8cf22bb2`;
    pc.add(main, { payload: { id: thread } }, total(1000, 900, 50));
    await ok(alex, ['claim', 'a'], me);
    pc.add(main, total(1100, 950, 60), total(1100, 950, 60));
    pc.add(`.codex/sessions/${today}/rollout-y-${kid}.jsonl`, { payload: { id: kid, parent_thread_id: thread } }, { ...total(1100, 950, 60), timestamp: new Date(Date.now() - 4900).toISOString() }, total(1170, 950, 65));
    await ok(alex, ['done', 'a', 'All', ...DONE], me);
    pc.add(main, total(1200, 1000, 70), total(9999, 1000, 99)); // the step that ran `done`, then a chat
    await ok(alex, ['claim', 'b'], me);
    assert.deepEqual(usedIn(alex), [
      { on: 'done', task: 'a', app: 'Codex', more: true, in: 120, cached: 50, out: 15 },
      { on: 'claim', task: 'a', app: 'Codex', in: 50, cached: 50, out: 10 },
    ]);
  });

  test('Grok: one turn in two clones is counted in one of them', async () => {
    const { clones: [alex, sam] } = await team();
    git(sam, 'config', 'user.name', git(alex, 'config', 'user.name'));
    const pc = computer();
    const me = { HOME: pc.home, AGENT_BOARD_AS: '', GROK_SESSION_ID: 'g1' };
    const file = '.grok/sessions/%2Fwork/g1/updates.jsonl';
    pc.add(file, { params: {} });
    for (const [clone, task] of [[alex, 'a'], [sam, 'b']]) {
      await ok(clone, ['claim', task], me);
      await ok(clone, ['done', task, 'All', ...DONE], me);
    }
    pc.add(file, { params: { update: { sessionUpdate: 'turn_completed', prompt_id: 'p1', usage: { inputTokens: 1000 } } } });
    for (const [clone, task] of [[alex, 'c'], [sam, 'd']]) await ok(clone, ['claim', task], { HOME: pc.home, AGENT_BOARD_AS: 'Other' });
    assert.deepEqual(usedIn(alex).filter((one) => one.on === 'claim').map((one) => [one.task, one.in, !!one.part]), [['a', 0, true], ['b', 1000, false]]);
  });

  test('Codex: a step it wrote while the test ran leaves nothing for later', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = { HOME: pc.home, AGENT_BOARD_AS: '', CODEX_THREAD_ID: thread };
    const main = `.codex/sessions/${days}/rollout-x-${thread}.jsonl`;
    pc.add(main, { payload: { id: thread } }, total(1000, 0, 0));
    await ok(alex, ['claim', 'a'], me);
    pc.add(main, total(1010, 0, 0));
    pc.put('w.mjs', `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(pc.at(main))}, JSON.stringify({ timestamp: new Date().toISOString(), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1020 } } } }) + '\\n');\n`);
    await ok(alex, ['done', 'a', 'All', '--run', `node ${pc.at('w.mjs')}`], me);
    pc.add(main, total(91_020, 0, 0));
    await ok(alex, ['claim', 'b'], me);
    assert.deepEqual(usedIn(alex).map((one) => one.in), [20]);
  });

  test('Grok: a turn is counted when it is over, by whoever writes next, and shared by the tasks in it', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = { HOME: pc.home, AGENT_BOARD_AS: '', GROK_SESSION_ID: 'g1' };
    const file = '.grok/sessions/%2Fwork/g1/updates.jsonl';
    const turn = (id, read, cached, out) => ({ params: { update: { sessionUpdate: 'turn_completed', prompt_id: id, usage: { inputTokens: read, cachedReadTokens: cached, outputTokens: out } } } });
    pc.add(file, { params: {} });
    for (const task of ['a', 'b']) {
      await ok(alex, ['claim', task], me);
      await ok(alex, ['done', task, 'All', ...DONE], me);
    }
    const none = (task) => ({ on: 'done', task, app: 'Grok', more: true, in: 0, cached: 0, out: 0 });
    assert.deepEqual(usedIn(alex), [none('a'), none('b')]);
    assert.match(await ok(alex, ['show', 'a']), /Tokens: "Alex\/Grok" not counted yet$/m);
    assert.match(await ok(alex, ['people']), /Counted in full for 0 of 2/);
    pc.add(file, turn('p1', 101, 40, 11), turn('p2', 5000, 0, 0)); // the second one was about something else
    await ok(alex, ['claim', 'c'], { HOME: pc.home, AGENT_BOARD_AS: 'Other' });
    assert.match(await ok(alex, ['people']), /Counted in full for 2 of 2/);
    assert.deepEqual(usedIn(alex).slice(2), [
      { on: 'claim', task: 'a', app: 'Grok', in: 31, cached: 20, out: 6 },
      { on: 'claim', task: 'b', app: 'Grok', in: 30, cached: 20, out: 5 },
    ]);
    await ok(alex, ['note', 'c', 'x'], { HOME: pc.home, AGENT_BOARD_AS: 'Other' });
    assert.equal(usedIn(alex).length, 4);
  });
});

/** Each app's own way to keep a count: one step before the claim, then one worth 90 read, 10 from the cache, 7 written. */
const sqlite = process.getBuiltinModule?.('node:sqlite');
const db = (pc, file, work) => {
  mkdirSync(path.dirname(pc.at(file)), { recursive: true });
  const it = new sqlite.DatabaseSync(pc.at(file));
  work(it);
  it.close();
};
const packed = (field, value) => {
  const number = (n) => (n < 128 ? [n] : [(n % 128) + 128, ...number(Math.floor(n / 128))]);
  return typeof value === 'number' ? [...number(field * 8), ...number(value)] : [...number(field * 8 + 2), ...number(value.length), ...value];
};
const openCode = (folder) => (pc, i) => {
  const say = (id, session, used) => [id, session, JSON.stringify({ role: 'assistant', tokens: used })];
  db(pc, folder, (it) => {
    if (!i) it.exec('CREATE TABLE session (id TEXT, parent_id TEXT); CREATE TABLE message (id TEXT, session_id TEXT, data TEXT)');
    if (!i) it.exec("INSERT INTO session VALUES ('s1', NULL), ('kid', 's1'), ('else', NULL)");
    const add = it.prepare('INSERT INTO message VALUES (?, ?, ?)');
    if (!i) add.run(...say('m1', 's1', { input: 5, output: 5, reasoning: 5, cache: { read: 5, write: 5 } }));
    else for (const row of [say('m2', 's1', { input: 50, output: 4, reasoning: 1, cache: { read: 10, write: 20 } }), say('m3', 'kid', { input: 20, output: 2, reasoning: 0, cache: { read: 0, write: 0 } }), say('m4', 'else', { input: 777, output: 7 })]) add.run(...row);
  });
};
const APPS = {
  Copilot: [{ COPILOT_CLI: '1', COPILOT_AGENT_SESSION_ID: 's1' }, (pc, i) => pc.add('.copilot/session-state/s1/events.jsonl', { type: 'session.usage_record', id: `u${i}`, data: { usage: { inputTokens: 100, cacheReadTokens: 10, outputTokens: 7 } } })],
  Antigravity: [{ ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 's1' }, (pc, i) => db(pc, '.gemini/antigravity-cli/conversations/s1.db', (it) => {
    if (!i) it.exec('CREATE TABLE gen_metadata (idx INTEGER, data BLOB)');
    it.prepare('INSERT INTO gen_metadata VALUES (?, ?)').run(i, new Uint8Array(packed(1, [...packed(3, [1, 2]), ...packed(4, [...packed(2, 90), ...packed(5, 10), ...packed(3, 7)])])));
  }), true],
  OpenCode: [{ OPENCODE: '1', OPENCODE_SESSION_ID: 's1' }, openCode('.local/share/opencode/opencode.db'), true],
  Kilo: [{ KILO: '1', KILO_SESSION_ID: 's1' }, openCode('.local/share/kilo/kilo.db'), true],
  Goose: [{ AGENT: 'goose', AGENT_SESSION_ID: 's1' }, (pc, i) => db(pc, '.local/share/goose/sessions/sessions.db', (it) => {
    it.exec(i ? 'UPDATE sessions SET accumulated_input_tokens = 105, accumulated_output_tokens = 8, accumulated_cache_read_tokens = 11' : "CREATE TABLE sessions (id TEXT, accumulated_input_tokens INTEGER, accumulated_output_tokens INTEGER, accumulated_cache_read_tokens INTEGER); INSERT INTO sessions VALUES ('s1', 5, 1, 1)");
  }), true],
  Gemini: [{ GEMINI_CLI: '1' }, (pc, i) => pc.put('.gemini/tmp/work/chats/session-x.json', { messages: [{ type: 'user' }, { type: 'gemini', id: 'a', tokens: { input: 3, output: 3 } }, ...(i ? [{ type: 'gemini', id: 'b', tokens: { input: 95, output: 3, cached: 10, thoughts: 4, tool: 5 } }] : [])] })],
  Pi: [{ PI_SESSION_ID: 's1' }, (pc, i) => pc.add('.pi/agent/sessions/work/s1.jsonl', { type: 'message', id: `p${i}`, message: { role: 'assistant', usage: { input: 60, cacheWrite: 30, cacheRead: 10, output: 7 } } })],
  Qwen: [{ QWEN_CODE_SESSION_ID: 's1' }, (pc, i) => pc.add('.qwen/projects/work/chats/s1.jsonl', { type: 'assistant', uuid: `q${i}`, usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 10, candidatesTokenCount: 7, thoughtsTokenCount: 5, totalTokenCount: 107 } })],
  Kimi: [{ AGENT_BOARD_AS: 'Kimi' }, (pc, i) => pc.add('.kimi/sessions/work/s1/wire.jsonl', { message: { type: 'StatusUpdate', payload: { message_id: `k${i}`, token_usage: { input_other: 80, input_cache_creation: 10, input_cache_read: 10, output: 7 } } } })],
  Amp: [{ AGENT: 'amp' }, (pc, i) => pc.put('.local/share/amp/threads/T-1.json', { messages: [{ role: 'user' }, ...[1, 2].slice(0, i + 1).map(() => ({ usage: { inputTokens: 80, cacheCreationInputTokens: 10, cacheReadInputTokens: 10, outputTokens: 7 } }))] })],
  Droid: [{ AGENT_BOARD_AS: 'Droid' }, (pc, i) => pc.put('.factory/sessions/work/s1.settings.json', { tokenUsage: { inputTokens: 80 * i, cacheCreationTokens: 10 * i, cacheReadTokens: 10 * i, outputTokens: 5 * i, thinkingTokens: 2 * i } })],
  Cline: [{ CLINE_WRAPPER_PATH: '/x' }, (pc, i) => pc.put('.cline/data/sessions/s1/s1.messages.json', { messages: [{ role: 'user' }, ...[1, 2].slice(0, i + 1).map(() => ({ role: 'assistant', metrics: { inputTokens: 80, cacheWriteTokens: 10, cacheReadTokens: 10, outputTokens: 7 } }))] })],
};
describe('the other apps', { concurrency: 4 }, () => {
  test('are all tried here', () => assert.deepEqual(COUNTED, [...Object.keys(APPS), 'Claude', 'Codex', 'Grok'].map((name) => name.toLowerCase()).sort()));
  for (const [app, [env, use, needs]] of Object.entries(APPS)) {
    test(app, { skip: needs && !sqlite }, async () => {
      const { clones: [alex] } = await team();
      const pc = computer();
      const me = { HOME: pc.home, AGENT_BOARD_AS: '', ...env };
      use(pc, 0);
      await ok(alex, ['claim', 'a'], me);
      use(pc, 1);
      await ok(alex, ['done', 'a', 'All', ...DONE], me);
      assert.deepEqual(usedIn(alex), [{ on: 'done', task: 'a', app, in: 90, cached: 10, out: 7 }]);
    });
  }

  test('OpenCode: a subagent that starts to write here takes nothing from the one that started it', { skip: !sqlite && 'this Node has no reader for these files' }, async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const as = (id) => ({ HOME: pc.home, AGENT_BOARD_AS: '', OPENCODE: '1', OPENCODE_SESSION_ID: id });
    const file = '.local/share/opencode/opencode.db';
    db(pc, file, (it) => it.exec("CREATE TABLE session (id TEXT, parent_id TEXT); CREATE TABLE message (id TEXT, session_id TEXT, data TEXT); INSERT INTO session VALUES ('s1', NULL), ('kid', 's1')"));
    const use = (session, input) => db(pc, file, (it) => it.prepare('INSERT INTO message VALUES (?, ?, ?)').run(`m${input}`, session, JSON.stringify({ role: 'assistant', tokens: { input, output: 0 } })));
    use('s1', 1);
    await ok(alex, ['claim', 'a'], as('s1'));
    use('kid', 5000);
    await ok(alex, ['note', 'a', 'x'], as('s1'));
    await ok(alex, ['claim', 'b'], as('kid'));
    use('s1', 3000);
    await ok(alex, ['done', 'a', 'All', ...DONE], as('s1'));
    assert.deepEqual(usedIn(alex).map((one) => one.in), [5000, 3000]);
  });

  test('one that does not say which session it is has no count when it could be two', async () => {
    const { clones: [alex] } = await team();
    const pc = computer();
    const me = { HOME: pc.home, AGENT_BOARD_AS: 'Kimi' };
    const use = (id) => pc.add(`.kimi/sessions/work/${id}/wire.jsonl`, { message: { payload: { message_id: `${Math.random()}`, token_usage: { input_other: 80, output: 7 } } } });
    use('s1');
    use('old');
    utimesSync(pc.at('.kimi/sessions/work/old/wire.jsonl'), 1, 1);
    await ok(alex, ['claim', 'a'], me);
    use('s1');
    await ok(alex, ['note', 'a', 'x'], me);
    use('s2');
    await ok(alex, ['note', 'a', 'y'], me);
    assert.deepEqual(usedIn(alex).map((one) => one.in), [80]);
  });
});

describe('a count someone gives', { concurrency: true }, () => {
  test('is for an app the board cannot count', async () => {
    const { clones: [alex] } = await team();
    const cursor = { AGENT_BOARD_AS: 'Cursor' };
    await ok(alex, ['claim', 'a'], cursor);
    await ok(alex, ['done', 'a', 'All', ...DONE, '--used', '52k/1.5k'], cursor);
    assert.deepEqual(usedIn(alex), [{ on: 'done', task: 'a', app: 'Cursor', said: true, in: 52_000, cached: 0, out: 1500 }]);
    for (const [args, env, why] of [[['--used', 'lots'], cursor, /such as --used 52k\/8k/], [['--used', '1/1'], {}, /for an agent's work/]]) {
      const ran = await exec(alex, ['claim', 'b'], { env });
      assert.equal(ran.code, 0, ran.err);
      const said = await exec(alex, ['note', 'b', 'x', ...args], { env });
      assert.equal(said.code, 2);
      assert.match(said.err + said.out, why);
      await ok(alex, ['release', 'b', '--tried', 'x', '--next', 'y'], env);
    }
  });
  test('takes thousands and millions, and nothing else', () => {
    assert.deepEqual(asUsed('950/8'), [950, 0, 8]);
    assert.deepEqual(asUsed('1.2M / 8K'), [1_200_000, 0, 8000]);
    for (const wrong of ['5', '5/6/7', '-1/2', '1e9/2', 'a/b', '/', '']) assert.equal(asUsed(wrong), null, wrong);
  });
});

test('a bad count never costs the entry, and one for an unknown task counts nowhere', () => {
  const entry = { v: 1, type: 'note', at: 1, task: 'a', text: 'x', who: { person: 'Sam', agent: 'Claude' } };
  const good = { task: 'a', app: 'Claude', in: 1, cached: 2, out: 3 };
  assert.deepEqual(readEvent({ ...entry, used: [good] }).used, [good]);
  for (const used of [[], {}, 'x', [{ ...good, in: -1 }], [{ ...good, out: 1.5 }], [{ ...good, app: 'a\nb' }], [{ ...good, task: '../x' }], [good, null], Array(21).fill(good)]) {
    const event = readEvent({ ...entry, used });
    assert.equal(event.text, 'x');
    assert.equal(event.used, undefined);
  }
  const board = { tasks: new Map([['a', {}]]), events: [{ who: entry.who, used: [good, { ...good, task: 'gone' }] }] };
  assert.equal(tokens(board).people[0].in, 1);
});

test('numbers are short', () => assert.deepEqual([0, 999, 1000, 1540, 9960, 88_400, 999_600, 1_230_000].map(amount), ['0', '999', '1k', '1.5k', '10k', '88k', '1M', '1.2M']));
