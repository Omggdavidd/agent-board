import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Refused, alike, clean, decide, isTaskId, readEvent, replay, trouble, view } from '../tool/rules.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-12-29T09:00:00Z');
const alex = { person: 'Alex', agent: 'Claude' };
const sam = { person: 'Sam', agent: 'Codex' };
const alexCodex = { person: 'Alex', agent: 'Codex' };
const human = { person: 'Alex' };

/** A board that writes the way the real one does: decide on the current log, then append. */
function board(options) {
  const log = [];
  if (options) log.push({ id: 'settings', raw: { v: 1, type: 'settings', at: T0, who: human, settings: options } });
  const read = () => replay(log);
  const act = (minute, who, type, task, given = {}) => {
    // A checker answers for the result that's there now, unless the test says otherwise.
    const of = ['confirm', 'reject'].includes(type) ? { of: read().tasks.get(task)?.result?.id } : {};
    const fields = { ...of, ...given };
    log.push({ id: `e${log.length}`, raw: decide(read(), { type, who, task, ...fields }, T0 + minute * MIN) });
  };
  const refuse = (pattern, ...args) => {
    const before = JSON.stringify([...read().tasks]);
    assert.throws(() => act(...args), (error) => error instanceof Refused && pattern.test(error.message), `expected ${pattern}`);
    assert.equal(JSON.stringify([...read().tasks]), before, 'a refusal changes nothing');
  };
  const at = (id, minute) => view(read().tasks.get(id), T0 + minute * MIN, read().config);
  return { log, read, act, refuse, at };
}
const PROOF = { text: 'Added the limiter', proof: 'npm test: 41 passed' };

describe('claiming', () => {
  it('gives a task to the first and tells the second who has it', () => {
    const b = board();
    b.act(0, alex, 'claim', 'api/limits');
    b.refuse(/"Alex\/Claude" already has api\/limits \(12 min/, 12, sam, 'claim', 'api/limits');
    assert.equal(b.at('api/limits', 12).holder.person, 'Alex');
  });

  it("refuses another agent of the same person, and a numbered worker of the same agent", () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.refuse(/already has a/, 1, alexCodex, 'claim', 'a');
    b.refuse(/already has a/, 1, { ...alex, worker: '2' }, 'claim', 'a');
  });

  it("lets a person move their own claim to another session, and nobody else's", () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.refuse(/same person, in another session/, 1, alexCodex, 'claim', 'a');
    b.refuse(/"Alex\/Claude" already has a \(/, 1, sam, 'claim', 'a', { take: true });
    b.act(2, alexCodex, 'claim', 'a', { take: true });
    assert.equal(b.at('a', 2).holder.agent, 'Codex');
    assert.equal(b.at('a', 2).tries, 0);
  });

  it('lets anyone take over once the holder has been quiet too long, not a moment before', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(20, alex, 'note', 'a', { text: 'still going' });
    b.refuse(/already has a/, 65, sam, 'claim', 'a');
    assert.equal(b.at('a', 65).stale, false);
    b.act(66, sam, 'claim', 'a');
    assert.equal(b.at('a', 66).holder.person, 'Sam');
    assert.equal(b.at('a', 66).tries, 1);
  });

  it("doesn't count the time after a claim went quiet, whoever picks it up next", () => {
    for (const next of [alex, sam]) {
      const b = board();
      b.act(0, alex, 'claim', 'a');
      assert.equal(b.at('a', 600).worked, 45 * MIN, 'nobody yet');
      b.act(600, next, 'claim', 'a');
      assert.equal(b.at('a', 600).worked, 45 * MIN, next.person);
    }
  });

  it('refuses a finished task and one waiting for a check', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(5, alex, 'done', 'a', PROOF);
    b.refuse(/waits for a check/, 6, sam, 'claim', 'a');
    b.act(7, sam, 'confirm', 'a', { checked: 'ran it' });
    b.refuse(/is done \("Alex\/Claude"\)/, 8, sam, 'claim', 'a');
  });
});

describe('clocks that disagree', () => {
  const YEAR = 365 * 24 * 60;

  it("don't let one computer from the future stop everyone else's claims going quiet", () => {
    const b = board();
    b.act(YEAR, sam, 'finding', undefined, { name: 'clock', state: 'untested', text: 'hi' });
    b.act(1, alex, 'claim', 'a');
    b.refuse(/already has a/, 2, sam, 'claim', 'a');
    b.act(60, sam, 'claim', 'a');
    assert.equal(b.at('a', 60).holder.person, 'Sam');
  });

  it('let someone take a task whose claim is dated in the future, but only on purpose', () => {
    const b = board();
    b.act(YEAR, sam, 'claim', 'a');
    b.refuse(/364 days in the future.*--take/, 5, alex, 'claim', 'a');
    b.act(6, alex, 'claim', 'a', { take: true });
    assert.equal(b.at('a', 6).holder.person, 'Alex');
    assert.equal(b.at('a', 52).stale, true);
  });
});

describe('two sessions nobody can tell apart', () => {
  it("aren't both told the task is theirs", () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.refuse(/already has a.*If that was you, carry on.*--as "Claude#2"/, 3, alex, 'claim', 'a');
    b.act(4, alex, 'note', 'a', { text: 'still me' });
    const known = { ...alex, worker: 'ab12' };
    b.act(5, known, 'claim', 'b');
    b.act(6, known, 'claim', 'b');
    assert.equal(b.at('b', 6).seen, T0 + 6 * MIN);
  });
});

describe('leaving a task', () => {
  it("won't take it back without what was tried and what to try next", () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.refuse(/what you tried/, 5, alex, 'release', 'a', { next: 'try redis' });
    b.refuse(/try next/, 5, alex, 'release', 'a', { tried: 'in-memory: resets on deploy' });
    b.refuse(/what you tried/, 5, alex, 'release', 'a', { tried: ' \u200b\n ', next: 'x' });
    b.act(5, alex, 'release', 'a', { tried: 'in-memory: resets on deploy', next: 'try redis' });
    assert.equal(b.at('a', 5).state, 'open');
    assert.equal(b.at('a', 5).notes.at(-1).next, 'try redis');
  });

  it('marks a task hard after two failed tries or an hour of work', () => {
    const b = board();
    for (const minute of [0, 10]) {
      b.act(minute, alex, 'claim', 'a');
      b.act(minute + 5, alex, 'release', 'a', { tried: 'x', next: 'y' });
    }
    assert.equal(trouble(b.at('a', 20)), 'hard');
    const long = board();
    long.act(0, alex, 'claim', 'b');
    long.act(30, alex, 'note', 'b', { text: 'going' });
    assert.equal(long.at('b', 59).hard, false);
    assert.equal(long.at('b', 60).hard, true);
  });
});

describe('done needs someone else to check it', () => {
  const finished = (options) => {
    const b = board(options);
    b.act(0, alex, 'claim', 'a');
    b.refuse(/how you know/, 5, alex, 'done', 'a', { text: 'did it' });
    b.act(5, alex, 'done', 'a', PROOF);
    return b;
  };

  it('waits for a check, and the one who did it cannot be the one who checks', () => {
    const b = finished();
    assert.equal(b.at('a', 5).state, 'to-check');
    b.refuse(/"Alex\/Claude" did it, so an agent or person other than them/, 6, alex, 'confirm', 'a', { checked: 'looks good' });
    b.refuse(/what you checked/, 6, sam, 'confirm', 'a', {});
    b.act(6, sam, 'confirm', 'a', { checked: 'ran npm test: 41 passed' });
    assert.equal(b.at('a', 6).state, 'done');
    assert.equal(b.at('a', 6).check.who.person, 'Sam');
  });

  it("counts the person themselves, or their other agent, as someone else unless the board says otherwise", () => {
    for (const who of [human, alexCodex]) {
      const b = finished();
      b.act(6, who, 'confirm', 'a', { checked: 'ran it' });
      assert.equal(b.at('a', 6).state, 'done');
      const strict = finished({ check: 'other-person' });
      strict.refuse(/someone other than/, 6, who, 'confirm', 'a', { checked: 'ran it' });
    }
  });

  it('sends a result back with a reason, and opens it again even after it was confirmed', () => {
    const b = finished();
    b.act(6, sam, 'reject', 'a', { why: 'fails with two users' });
    assert.equal(b.at('a', 6).state, 'open');
    assert.equal(trouble(b.at('a', 6)), 'sent back');
    b.act(7, alex, 'claim', 'a');
    b.act(8, alex, 'done', 'a', PROOF);
    assert.equal(b.at('a', 8).sentBack, null);
    b.act(9, sam, 'confirm', 'a', { checked: 'ran it' });
    b.act(10, sam, 'reject', 'a', { why: 'broke on staging' });
    assert.equal(b.at('a', 10).state, 'open');
    assert.equal(b.at('a', 10).check, null);
  });

  it('counts only for the result the checker looked at', () => {
    const b = finished();
    const first = b.read().tasks.get('a').result.id;
    b.refuse(/Look at the result first: show a/, 6, sam, 'confirm', 'a', { checked: 'ran it', of: undefined });
    b.act(7, human, 'reject', 'a', { why: 'wrong' });
    b.act(8, alex, 'claim', 'a');
    b.act(9, alex, 'done', 'a', PROOF);
    b.refuse(/newer result than the one you looked at/, 10, sam, 'confirm', 'a', { checked: 'ran it', of: first });
    b.refuse(/newer result/, 10, sam, 'reject', 'a', { why: 'bad', of: first });
    b.act(11, sam, 'confirm', 'a', { checked: 'ran it' });
  });

  it("doesn't count one session under two names as two", () => {
    const b = board();
    const me = { ...alex, worker: 'ab12', session: 'ab12' };
    b.act(0, me, 'claim', 'a');
    b.act(1, me, 'done', 'a', PROOF);
    for (const other of [{ person: 'Alex', session: 'ab12' }, { ...alex, worker: '2', session: 'ab12' }]) b.refuse(/this same session did it/, 2, other, 'confirm', 'a', { checked: 'x' });
    b.act(3, { ...alex, worker: 'cd34', session: 'cd34' }, 'confirm', 'a', { checked: 'ran it' });
  });

  it('can be switched off', () => {
    const b = finished({ check: 'off' });
    assert.equal(b.at('a', 5).state, 'done');
  });
});

describe('only the holder acts for a task', () => {
  it('refuses notes, help, release and done from anyone else', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.refuse(/"Alex\/Claude" has it/, 1, sam, 'note', 'a', { text: 'x' });
    b.refuse(/"Alex\/Claude" has it/, 1, sam, 'stuck', 'a', { text: 'x' });
    b.refuse(/"Alex\/Claude" has it/, 1, sam, 'release', 'a', { tried: 'x', next: 'y' });
    b.refuse(/"Alex\/Claude" has it/, 1, sam, 'done', 'a', PROOF);
    b.act(1, sam, 'say', 'a', { text: 'the key is in the wiki' });
    assert.equal(b.at('a', 1).talk[0].text, 'the key is in the wiki');
  });

  it('keeps a stuck task with its holder until they carry on', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'stuck', 'a', { text: 'need the staging key' });
    assert.equal(trouble(b.at('a', 2)), 'stuck');
    b.act(3, alex, 'note', 'a', { text: 'got it' });
    assert.equal(trouble(b.at('a', 4)), null);
  });
});

describe('asking for help', () => {
  it("doesn't turn hours of silence into work, and keeps what was asked for the next one", () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'stuck', 'a', { text: 'need the staging key' });
    b.act(600, alex, 'stuck', 'a', { text: 'still need the key' });
    assert.equal(b.at('a', 600).worked, 46 * MIN);
    b.act(700, sam, 'claim', 'a');
    assert.deepEqual(b.at('a', 700).notes.map((n) => n.need), ['need the staging key', 'still need the key']);
  });
});

describe('findings', () => {
  it('keeps who found it first when someone else checks it or marks it dead', () => {
    const b = board();
    b.act(0, alex, 'finding', undefined, { name: 'orders-v2', state: 'untested', text: 'v2 needs a version header' });
    b.act(5, sam, 'finding', undefined, { name: 'orders-v2', state: 'dead', text: 'the header is gone since Tuesday' });
    const found = b.read().findings.get('orders-v2');
    assert.equal(found.state, 'dead');
    assert.equal(found.firstBy.person, 'Alex');
    assert.equal(found.who.person, 'Sam');
  });
});

describe('settings', () => {
  it('apply from their own entry on, and a malformed one changes nothing', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'done', 'a', PROOF);
    b.act(2, human, 'settings', undefined, { settings: { check: 'off', staleMinutes: 10 } });
    assert.equal(b.at('a', 3).state, 'to-check', 'finished under the old rule');
    b.act(3, alex, 'claim', 'b');
    b.act(13, sam, 'say', 'b', { text: 'hi' });
    b.act(14, sam, 'claim', 'b');
    b.act(15, sam, 'done', 'b', PROOF);
    assert.equal(b.at('b', 15).state, 'done');
    for (const settings of [{ check: 'never' }, { staleMinutes: 0 }, { staleMinutes: '5' }, { constructor: 5 }, null]) {
      assert.throws(() => b.act(16, human, 'settings', undefined, { settings }), Refused);
    }
  });
});

describe('a log someone wrote by hand', () => {
  it('skips broken, unknown and rule-breaking entries, and reads the rest', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    const bad = [
      null, 7, 'claim', [], {}, { v: 0, type: 'claim', at: T0, who: alex, task: 'a' },
      { v: 1, type: 'explode', at: T0, who: alex, task: 'a' },
      { v: 1, type: 'claim', at: T0, who: { person: '\u001b[31mX' }, task: 'a' },
      { v: 1, type: 'claim', at: T0, who: sam, task: '../../etc' },
      { v: 1, type: 'claim', at: 'now', who: sam, task: 'a' },
      { v: 1, type: 'claim', at: T0, who: sam, task: 'a' }, // held
      { v: 1, type: 'done', at: T0, who: sam, task: 'a', text: 'x', proof: 'y' }, // not the holder
      { v: 1, type: 'confirm', at: T0, who: sam, task: '__proto__', checked: 'x' },
      { v: 1, type: 'claim', at: T0, who: { person: 'Sam', worker: { toString: null } }, task: 'b' },
      { v: 1, type: 'claim', at: T0, who: { person: 'Sam', worker: JSON.parse('['.repeat(20_000) + ']'.repeat(20_000)) }, task: 'b' },
      { v: 2 },
      { v: 2, type: 'claim', at: T0, who: 'nobody', task: 'b' },
    ];
    for (const raw of bad) b.log.push({ id: 'bad', raw });
    b.act(1, alex, 'note', 'a', { text: 'fine' });
    assert.equal(b.read().events.length, 2);
    assert.equal(b.at('a', 1).holder.person, 'Alex');
  });

  it('can be read when a newer version wrote in it, but not written to', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.log.push({ id: 'x', raw: { v: 2, type: 'claim', at: T0, who: sam, task: 'b' } });
    b.refuse(/"Sam\/Codex" uses a newer version.*settings skip=x/, 1, sam, 'claim', 'c');
    assert.equal(b.at('a', 1).holder.person, 'Alex');
    b.act(2, human, 'settings', undefined, { settings: { skip: 'zz' } });
    b.refuse(/newer version/, 3, sam, 'claim', 'c');
    b.log.push({ id: 'aa11', raw: { v: 2, type: 'claim', at: T0, who: sam, task: 'b' } });
    b.log.splice(b.log.findIndex((e) => e.id === 'x'), 1);
    b.act(4, human, 'settings', undefined, { settings: { skip: 'aa11' } });
    b.act(5, sam, 'claim', 'c');
  });

  it("can't move time backwards", () => {
    const b = board();
    b.act(10, alex, 'claim', 'a');
    b.log.push({ id: 'x', raw: { v: 1, type: 'note', at: T0, who: alex, task: 'a', text: 'old' } });
    assert.equal(b.read().tasks.get('a').seen, T0 + 10 * MIN);
  });
});

describe('text from other agents', () => {
  it('takes colours out of pasted test output, whole', () => {
    assert.equal(clean('\u001b[32m✔ works \u001b[90m(0.2ms)\u001b[39m\u001b[39m [1] ok'), '✔ works (0.2ms) [1] ok');
  });

  it('loses terminal escapes and hidden characters, and is cut to length', () => {
    assert.equal(clean('a\u001b[2Jb\u0007'), 'ab');
    assert.ok(!clean('\u001b\u001b[0m[2J').includes('\u001b'), 'taking one out must not leave another');
    assert.equal(clean('safe\u202egnp.exe\u200b'), 'safegnp.exe');
    assert.equal(clean('hi\u{e0041}\u{e0042}'), 'hi');
    assert.equal(clean('fine\u{e0101}\u{e0142}\ufe01\u3164'), 'fine');
    assert.equal(clean('one\n\ntwo', 100, true), 'one\n\ntwo');
    assert.equal(clean('one\n\ntwo'), 'one two');
    assert.equal(clean('x'.repeat(50), 10).length, 10);
  });

  it('keeps emoji and other scripts', () => {
    assert.equal(clean('修正 ✅ déjà vu'), '修正 ✅ déjà vu');
  });

  it('accepts only plain task ids', () => {
    for (const ok of ['a', 'api/rate-limits', 'v2.1', 'fix_it']) assert.ok(isTaskId(ok), ok);
    for (const bad of ['', '/a', 'a/', 'A', 'a//b', 'a/../b', '-x', 'a b', 'a\n', 'x'.repeat(81), null]) assert.ok(!isTaskId(bad), String(bad));
  });

  it('drops fields it does not know', () => {
    const event = readEvent({ v: 1, type: 'claim', at: T0, who: { ...alex, admin: true }, task: 'a', holder: 'me' });
    assert.deepEqual(Object.keys(event).sort(), ['at', 'task', 'type', 'who']);
    assert.equal(event.who.admin, undefined);
  });
});

describe('the same work under another name', () => {
  it('points at it, and stays quiet about unrelated tasks', () => {
    const b = board();
    b.act(0, alex, 'claim', 'api/rate-limits', { title: 'Rate limiting for the public API' });
    b.act(1, alex, 'claim', 'web/pricing-page', { title: 'Pricing page copy' });
    assert.deepEqual(alike(b.read(), 'limit-api-rates').map((t) => t.id), ['api/rate-limits']);
    assert.deepEqual(alike(b.read(), 'db/backups', 'Nightly backups'), []);
    b.act(2, alex, 'claim', 'maths/average', { title: 'Average of a list' });
    assert.deepEqual(alike(b.read(), 'maths/median', 'Median of a list'), []);
  });
});
