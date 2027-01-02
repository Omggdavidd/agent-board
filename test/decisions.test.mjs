// What a person decided: who may say yes, who hears of it, and that an old one never comes back.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { it, describe } from 'node:test';
import { BOARD, WINDOWS, bare, exec, git, repo } from './helpers.mjs';
import { ROOM, decided, near, start, toApprove } from '../tool/decisions.mjs';
import { orders } from '../tool/crew.mjs';
import { readEvent, replay } from '../tool/rules.mjs';
import { update } from '../tool/text.mjs';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sam = { person: 'Sam' };
const codex = { person: 'Sam', agent: 'Codex', worker: 'a1', session: 'a1' };
let at = 1_800_000_000_000;
const log = (...all) => replay(all.map(({ who = sam, ...rest }, i) => ({ id: `e${i}0`, raw: { v: 1, at: (at += 1000), who, type: 'decision', ...rest } })));
const yes = (name, text, more) => ({ act: 'approve', name, text, ...more });
const states = (board) => Object.fromEntries([...board.decisions.values()].map((one) => [one.name, one.state]));

describe('a decision', () => {
  it('is suggested by an agent and stands only once a person says yes', () => {
    const wish = { who: codex, act: 'suggest', name: 'cents', text: 'Prices are in cents' };
    assert.equal(decided(log(wish)).text, '');
    assert.match(toApprove(log(wish)), /"cents"/);
    const board = log(wish, yes('cents', 'Prices are in cents'));
    assert.match(decided(board).text, /"cents": "Prices are in cents" \("Sam"\)/);
    assert.equal(toApprove(board), '');
  });

  it("can't be approved, changed or ended by an agent, also not by an entry written by hand", () => {
    for (const who of [codex, { person: 'Sam', session: 'a1' }, { person: 'Sam', agentApp: true }]) {
      assert.deepEqual(states(log({ who, ...yes('cents', 'x') })), {});
      const board = log(yes('cents', 'In cents'), { who, ...yes('cents', 'In euros') }, { who, act: 'end', name: 'cents' });
      assert.equal(board.decisions.get('cents').text, 'In cents');
      assert.equal(board.decisions.get('cents').state, 'approved');
    }
  });

  it('are news only as they are now, and what no longer holds comes first', () => {
    const others = Array.from({ length: 7 }, (_, n) => yes(`rule-${n}`, `Rule ${n}`));
    const board = log(yes('first', 'x'), yes('sqlite', 'In SQLite'), ...others, { ...yes('postgres', 'In Postgres'), replaces: 'sqlite' });
    const told = update(board, { person: 'Sam', agent: 'Codex', worker: 'z', session: 'z' }, board.events[0].id, at).text;
    assert.match(told, /^- [^\n]*"postgres"[^\n]*in place of "sqlite"/m);
    assert.doesNotMatch(told, /In SQLite/);
    assert.ok(told.indexOf('postgres') < told.indexOf('rule-0'));
  });

  it('that an agent takes back or a person leaves out leaves what stands alone, and a person who ends it ends both', () => {
    const both = [yes('cents', 'In cents'), { who: codex, act: 'suggest', name: 'cents', text: 'In euros' }];
    for (const who of [codex, sam]) {
      const one = log(...both, { who, act: 'decline', name: 'cents' }).decisions.get('cents');
      assert.deepEqual([one.state, one.text, one.pending], ['approved', 'In cents', undefined]);
    }
    const ended = log(...both, { act: 'end', name: 'cents', why: 'x' }).decisions.get('cents');
    assert.deepEqual([ended.state, ended.pending], ['old', undefined]);
  });

  it('keeps its words while an agent suggests others', () => {
    const board = log(yes('cents', 'In cents'), { who: codex, act: 'suggest', name: 'cents', text: 'In euros' });
    assert.match(decided(board).text, /In cents/);
    assert.doesNotMatch(decided(board).text, /In euros/);
  });

  it('is never told once it was ended or something took its place', () => {
    const board = log(yes('sqlite', 'We use SQLite'), yes('ssr', 'Pages are made on the server'), yes('postgres', 'We use Postgres', { replaces: 'sqlite' }), { act: 'end', name: 'ssr', why: 'too slow' });
    assert.deepEqual(states(board), { sqlite: 'old', ssr: 'old', postgres: 'approved' });
    const { text } = start(board, { words: 'sqlite database pages' });
    assert.match(text, /Postgres/);
    assert.doesNotMatch(text, /SQLite|server/);
    assert.equal(board.decisions.get('sqlite').instead, 'postgres');
  });

  it("doesn't change a task or a time for a copy of the tool that doesn't know it", () => {
    const claim = { type: 'claim', task: 'web/a', who: codex };
    const all = [claim, yes('cents', 'In cents'), { ...claim, type: 'note', text: 'x' }].map(({ who = sam, ...rest }, i) => ({ id: `e${i}0`, raw: { v: 1, at: 1_800_000_000_000 + i * 1000, who, type: 'decision', ...rest } }));
    const tasks = (entries) => JSON.stringify([...replay(entries).tasks.values()]);
    assert.equal(tasks(all), tasks(all.filter(({ raw }) => raw.type !== 'decision')));
  });

  it('with a name or a text that is none is left out', () => {
    assert.equal(readEvent({ v: 1, at: 1, who: sam, type: 'decision', act: 'approve', name: 'a b' }), null);
    assert.equal(readEvent({ v: 1, at: 1, who: sam, type: 'decision', act: 'sure', name: 'a' }), null);
    assert.equal(readEvent({ v: 1, at: 1, who: sam, type: 'decision', act: 'approve', name: 'a', text: 'x'.repeat(900) }).text.length, 300);
  });
});

describe('what an agent is told', () => {
  const many = log(...Array.from({ length: 90 }, (_, i) => yes(`rule-${i}`, `Number ${i} says something about part ${i} of the shop, at some length so that it takes room`)), yes('cents', 'All prices are stored in cents', { about: 'money, amount' }), yes('always', 'No new packages', { everywhere: true }), ...Array.from({ length: 20 }, (_, i) => yes(`late-${i}`, `Something newer about thing ${i} that has nothing to do with it`)));

  it('has everything whole while it fits, and the rest by name', () => {
    const { text, names } = decided(many, { words: 'Prices on the checkout page' });
    assert.match(text, /"always": "No new packages"[\s\S]*"cents": "All prices are stored in cents"/);
    assert.ok(text.length < ROOM.work + 4000, String(text.length));
    assert.ok(names.length > 30 && names.length < 112);
    assert.match(text, /by name\. Before you start, read each one/);
    assert.match(decided(many, { words: 'how much money someone owes' }).names.join(), /cents/, 'by another word that was given for it');
  });

  it('is said once, and what fits the work once more when that begins', () => {
    const few = log(yes('cents', 'All prices are stored in cents'), yes('utc', 'Times are in UTC'));
    const told = decided(few).names;
    assert.equal(decided(few, { told }).text, '');
    const again = decided(few, { told, words: 'Prices on the checkout page' }).text;
    assert.match(again, /cents/);
    assert.doesNotMatch(again, /UTC/);
  });

  it('reaches those that a crew starts, and a check goes by it', () => {
    const task = { id: 'web/a', tries: 0 };
    const house = decided(log(yes('cents', 'All prices are stored in cents'))).text;
    assert.match(orders({ job: 'build', task, why: 'starts' }, { main: 'origin/main', house }), /stored in cents/);
    const check = orders({ job: 'check', task, result: { id: 'b'.repeat(40) }, why: 'checks' }, { main: 'origin/main', house });
    assert.match(check, /stored in cents[\s\S]*goes against one of those is not right/);
  });

  it('shows which of those that stand a new one may replace', () => {
    const board = log(yes('sqlite', 'Orders are kept in a SQLite database'), yes('utc', 'Times are in UTC'));
    assert.deepEqual(near(board, { name: 'postgres', text: 'Use Postgres as the database' }).map((one) => one.name), ['sqlite']);
  });
});

describe('the commands', () => {
  const agent = { AGENT_BOARD_AS: 'Codex#1' };
  /** A person at a terminal: the only one who can say yes. Each answer goes to the next question. */
  const TERMINAL = `import os, pty, sys
answers = sys.argv[1].split("|")
# A person's terminal wasn't started by an agent, and whoever runs these tests may be one: so this first lets go of it.
r, w = os.pipe()
if os.fork():
    os.close(w)
    while True:
        got = os.read(r, 65536)
        if not got: break
        sys.stdout.buffer.write(got)
    sys.exit(0)
if answers[:1] != ["AGENT"] and os.fork(): os._exit(0)
if answers[:1] == ["AGENT"]: answers.pop(0)
os.close(r)
pid, fd = pty.fork()
if pid == 0: os.execvp(sys.argv[2], sys.argv[2:])
out = b""
while True:
    try: got = os.read(fd, 4096)
    except OSError: break
    if not got: break
    out += got
    if answers and (b"later:" in got or b"for none:" in got): os.write(fd, answers.pop(0).encode() + b"\\n")
os.write(w, out)`;
  const typed = (cwd, args, answers) => new Promise((resolve) => {
    execFile('python3', ['-I', '-c', TERMINAL, answers.join('|'), process.execPath, BOARD, ...args], { cwd, env: bare, encoding: 'utf8', timeout: 30_000 }, (error, out, err) => resolve(out + err));
  });

  it('refuse an agent and anyone without a terminal, and tell them who can', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    assert.match((await exec(alex, ['decision', 'cents', 'All prices are in cents', '--about', 'money'], { env: agent })).out, /doesn't count yet[\s\S]*approve cents/);
    for (const env of [agent, {}, { AI_AGENT: '1', AGENT_BOARD_AS: 'me' }, { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', AGENT_BOARD_AS: 'me' }]) {
      const { code, err } = await exec(alex, ['approve', 'cents'], { env });
      assert.equal(code, 2);
      assert.match(err, /Only a person/);
    }
    assert.match((await exec(alex, ['decision', 'x', 'y'])).out, /doesn't count yet/, 'a person with no terminal only suggests');
    assert.match((await exec(alex, ['decision', 'long', 'x'.repeat(301)])).err, /at most 300/);
    assert.match((await exec(alex, ['decision', 'x', '--end', ''], { env: agent })).out, /Taken back/);
  });

  it('let a person decide, and tell every start, claim and check of it', { skip: WINDOWS && 'Windows has no such terminal' }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    writeFileSync(path.join(alex, 'GOALS.md'), '# Goals\n');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'goals');
    git(alex, 'push', '-q', 'origin', 'HEAD');
    await exec(alex, ['init']);
    assert.match(await typed(alex, ['decision', 'sqlite', 'Prices are kept in SQLite'], []), /Decided: sqlite/);
    await exec(alex, ['decision', 'cents', 'All prices are stored in cents'], { env: agent });
    assert.match(await typed(alex, ['approve'], ['y', '1']), /take the place[\s\S]*It stands/);
    const all = (await exec(alex, ['decisions'], { env: agent })).out;
    assert.match(all, /"cents"[\s\S]*No longer stands: "sqlite"/);
    assert.doesNotMatch(all, /SQLite/);
    for (const args of [['brief'], ['claim', 'web/checkout', '--title', 'Prices on the checkout page']]) {
      const { out } = await exec(alex, args, { env: agent });
      assert.match(out, /GOALS\.md[\s\S]*stored in cents/, args[0]);
      assert.doesNotMatch(out, /SQLite/);
    }
    await exec(alex, ['done', 'web/checkout', 'Shown', '--proof', 'looked at it'], { env: agent });
    assert.match((await exec(alex, ['show', 'web/checkout'], { env: { AGENT_BOARD_AS: 'Claude#1' } })).out, /stored in cents/);
    assert.doesNotMatch((await exec(alex, ['show', 'web/checkout'], { env: { AGENT_BOARD_AS: 'Claude#1', AGENT_BOARD_CREW: '1' } })).out, /stored in cents/, 'its orders say it already');
    assert.match((await exec(alex, ['check', 'web/checkout'], { env: { AGENT_BOARD_AS: 'Grok#1' } })).out, /stored in cents/, 'a checker may never ask for show');
  });

  it('say again what was changed, and that one ended, to a session that heard the old words', { skip: WINDOWS && 'Windows has no such terminal' }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    await typed(alex, ['decision', 'money', 'Amounts are whole cents'], []);
    await typed(alex, ['decision', 'zone', 'Times are in UTC'], []);
    const env = { CODEX_THREAD_ID: 'one', AGENT_BOARD_AS: undefined };
    assert.match((await exec(alex, ['brief'], { env })).out, /whole cents/);
    await typed(alex, ['decision', 'money', 'Amounts are decimal euros'], []);
    await typed(alex, ['decision', 'zone', '--end', 'local now'], []);
    const { out } = await exec(alex, ['claim', 'web/header'], { env });
    assert.match(out, /decimal euros/);
    assert.match(out, /a person has ended it[^\n]*"zone"/);
    assert.doesNotMatch((await exec(alex, ['claim', 'web/footer'], { env })).out, /zone|euros/, 'once is enough');
  });

  it('go on after one that can no longer be approved as it was suggested', { skip: WINDOWS && 'Windows has no such terminal' }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    await typed(alex, ['decision', 'sqlite', 'Orders are kept in SQLite'], []);
    for (const [name, text] of [['postgres', 'Orders are kept in Postgres'], ['mysql', 'Orders are kept in MySQL']]) await exec(alex, ['decision', name, text, '--replaces', 'sqlite'], { env: agent });
    await exec(alex, ['decision', 'utc', 'Times are in UTC'], { env: agent });
    const out = await typed(alex, ['approve'], ['y', 'y', '1', 'y']);
    assert.match(out, /sqlite had ended already/);
    const now = (await exec(alex, ['decisions'])).out;
    assert.match(now, /"mysql": [\s\S]*"utc": |"utc": [\s\S]*"mysql": /);
    assert.match(now, /No longer stand: [^\n]*"sqlite"[^\n]*"postgres"|No longer stand: [^\n]*"postgres"[^\n]*"sqlite"/);
  });

  it("refuse what an agent's own program started, also where nothing says that it is one", { skip: WINDOWS && 'Windows has no such terminal' }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    await exec(alex, ['decision', 'cents', 'All prices are in cents'], { env: agent });
    const bin = mkdtempSync(path.join(tmpdir(), 'agent-'));
    const run = (name) => new Promise((resolve) => {
      symlinkSync(process.execPath, path.join(bin, name));
      const inner = `require('node:child_process').spawnSync('python3', ['-I', '-c', process.env.PTY, 'AGENT|y', process.execPath, ${JSON.stringify(BOARD)}, 'approve', 'cents'], { stdio: 'inherit' })`;
      // Started loose from whoever runs the tests, for the same reason as above.
      execFile('python3', ['-I', '-c', 'import os, sys\nr, w = os.pipe()\nif os.fork():\n    os.close(w)\n    sys.stdout.buffer.write(os.fdopen(r, "rb").read())\n    sys.exit(0)\nif os.fork(): os._exit(0)\nos.dup2(w, 1)\nos.close(w)\nos.close(r)\nos.spawnv(os.P_WAIT, sys.argv[1], sys.argv[1:])', path.join(bin, name), '-e', inner], { cwd: alex, env: { ...bare, PTY: TERMINAL }, encoding: 'utf8', timeout: 30_000 }, (error, out, err) => resolve(out + err));
    });
    assert.match(await run('codex'), /Only a person approves/);
    assert.match(await run('Claude'), /It stands/, 'a desktop app has terminals that a person types in');
    rmSync(bin, { recursive: true, force: true });
  });

  it('wait for an answer, and never get stuck on one that ended', { skip: WINDOWS && 'Windows has no such terminal' }, async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    await typed(alex, ['decision', 'cents', 'All prices are in cents'], []);
    await exec(alex, ['decision', 'euros', 'Prices are in euros', '--replaces', 'cents'], { env: agent });
    await exec(alex, ['decision', 'cents', 'Prices in tenths of a cent'], { env: agent });
    await exec(alex, ['decision', 'utc', 'Times are in UTC'], { env: agent });
    assert.match(await typed(alex, ['approve', 'utc'], ['']), /It waits/);
    assert.match(await typed(alex, ['decision', 'cents', '--end', 'euros now'], []), /no longer stands[\s\S]*gone too/);
    assert.match((await exec(alex, ['decisions', 'cents'])).out, /"cents" no longer stands/);
    assert.match(await typed(alex, ['decision', 'cents', '--end', 'again'], []), /ended earlier/);
    const answers = await typed(alex, ['approve'], ['y', 'y']);
    assert.match(answers, /cents had ended already/);
    assert.equal(answers.match(/It stands/g).length, 2);
  });
});
