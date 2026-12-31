import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { next } from '../tool/next.mjs';
import { render } from '../tool/online.mjs';
import { forPage } from '../tool/page.mjs';
import { Refused, alike, clean, decide, isTaskId, readEvent, replay, takers, trouble, view } from '../tool/rules.mjs';
import { peopleText, status } from '../tool/text.mjs';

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

describe('handing back until something is there', () => {
  it('holds up the one whose work was sent back too, until that is done', () => {
    const b = board();
    for (const id of ['a', 'base']) b.act(0, human, 'add', id, { title: id });
    b.act(1, alex, 'claim', 'a');
    b.act(2, alex, 'done', 'a', PROOF);
    b.act(3, sam, 'reject', 'a', { why: 'It lacks the base' });
    b.act(4, alex, 'claim', 'a');
    b.act(5, alex, 'release', 'a', { tried: 'x', next: 'y', after: ['base'] });
    b.refuse(/comes after base/, 6, alex, 'claim', 'a');
    assert.deepEqual(next(b.read(), alex, T0 + 6 * MIN).map(({ task }) => task.id), ['base']);
    b.act(7, sam, 'claim', 'base');
    b.act(8, sam, 'done', 'base', PROOF);
    b.act(9, alex, 'confirm', 'base', { checked: 'ran it' });
    assert.equal(next(b.read(), alex, T0 + 10 * MIN)[0].task.id, 'a');
    b.act(10, alex, 'claim', 'a');
  });

  it('counts at the end of a very long chain too', () => {
    const add = (n) => ({ id: `t${n}`, raw: { v: 1, type: 'add', at: T0, who: human, task: `t/${n}`, title: 'x', ...(n ? { after: [`t/${n - 1}`] } : {}) } });
    const log = [...Array.from({ length: 6000 }, (_, n) => add(n)), { id: 'z', raw: { v: 1, type: 'add', at: T0, who: human, task: 'z', title: 'x' } }];
    log.push({ id: 'c', raw: { v: 1, type: 'claim', at: T0, who: alex, task: 'z' } }, { id: 'r', raw: { v: 1, type: 'release', at: T0 + 1, who: alex, task: 'z', tried: 'x', next: 'y', after: ['t/5999'] } });
    assert.deepEqual([replay(log).tasks.get('z').state, replay(log).tasks.get('z').after], ['open', ['t/5999']]);
  });
});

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
  it('keeps full commit ids and remote status, and skips bad fields on replay', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    for (const fields of [{ commit: 'abc' }, { commit: null }, { commit: 12 }, { commit: 'g'.repeat(40) }, { commit: 'a'.repeat(41) }, { commit: 'a'.repeat(40), pushed: 'no' }, { pushed: false }]) {
      const raw = { v: 1, type: 'done', who: alex, at: T0 + MIN, task: 'a', ...PROOF, ...fields };
      assert.equal(readEvent(raw), null);
      b.log.push({ id: `bad${b.log.length}`, raw });
      assert.equal(b.read().tasks.get('a').state, 'claimed');
    }
    b.act(2, alex, 'done', 'a', { ...PROOF, commit: 'a'.repeat(40), pushed: false, where: 'work' });
    assert.equal(b.read().tasks.get('a').result.commit, 'a'.repeat(40));
    assert.equal(b.read().tasks.get('a').result.pushed, false);
    b.act(3, alex, 'claim', 'a');
    b.act(4, alex, 'done', 'a', { ...PROOF, commit: 'b'.repeat(64), pushed: true });
    assert.equal(b.read().tasks.get('a').result.commit, 'b'.repeat(64));
    assert.equal(b.read().tasks.get('a').result.pushed, true);
  });

  it('lets only the same worker take back an unchecked result, without a failed try', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'done', 'a', PROOF);
    const of = b.read().tasks.get('a').result.id;
    for (const who of [sam, alexCodex, { ...alex, worker: '2' }]) {
      b.refuse(/waits for a check/, 2, who, 'claim', 'a', { take: true });
      b.log.push({ id: `bad${b.log.length}`, raw: { v: 1, type: 'claim', task: 'a', at: T0 + 2 * MIN, who, take: true } });
      assert.equal(b.read().tasks.get('a').state, 'to-check');
    }
    b.act(3, alex, 'claim', 'a');
    const taken = b.at('a', 3);
    assert.equal(taken.state, 'claimed');
    assert.equal(taken.result, null);
    assert.equal(taken.tries, 0);
    assert.equal(taken.takenBack[0].id, of);
    assert.equal(b.read().events.at(-1).tookBack, of);
    for (const type of ['confirm', 'reject']) {
      const fields = { of, checked: 'ran it', why: 'bad' };
      b.refuse(/taken back.*gone/, 4, sam, type, 'a', fields);
      b.log.push({ id: `bad${b.log.length}`, raw: { v: 1, type, task: 'a', who: sam, at: T0 + 4 * MIN, ...fields } });
      assert.equal(b.read().tasks.get('a').state, 'claimed');
    }
    b.act(5, alex, 'done', 'a', PROOF);
    b.refuse(/taken back.*gone/, 6, sam, 'confirm', 'a', { of, checked: 'ran it' });
    b.act(7, sam, 'confirm', 'a', { checked: 'ran the new work' });
    b.refuse(/is done/, 8, alex, 'claim', 'a');
  });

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
  it('lets only a person weaken checking, including when the log is replayed', () => {
    for (const who of [alex, { ...human, session: 'same' }, { ...human, agentApp: true }]) {
      for (const [from, to] of [['other-agent', 'off'], ['other-person', 'other-agent'], ['other-person', 'off']]) {
        const b = board({ check: from });
        b.refuse(/person has to run settings/, 1, who, 'settings', undefined, { settings: { check: to } });
        b.log.push({ id: 'bad', raw: { v: 1, type: 'settings', who, at: T0 + MIN, settings: { check: to, staleMinutes: 1 } } });
        assert.equal(b.read().config.check, from);
        assert.equal(b.read().config.staleMinutes, 45, 'a refused entry changes nothing');
        b.act(2, human, 'settings', undefined, { settings: { check: to } });
        assert.equal(b.read().config.check, to);
        b.act(3, who, 'settings', undefined, { settings: { check: 'other-person' } });
        assert.equal(b.read().config.check, 'other-person');
      }
    }
  });

  it('lets only a person allow a crew to merge, and anyone take that back', () => {
    const b = board();
    assert.equal(b.read().config.merge, 'person');
    b.refuse(/person has to run settings/, 1, alex, 'settings', undefined, { settings: { merge: 'crew' } });
    b.act(2, human, 'settings', undefined, { settings: { merge: 'crew' } });
    assert.equal(b.read().config.merge, 'crew');
    b.act(3, alex, 'settings', undefined, { settings: { merge: 'person' } });
    assert.equal(b.read().config.merge, 'person');
    // An older copy would skip both, and then not know about the check.
    b.log.push({ id: 'two', raw: { v: 1, type: 'settings', who: human, at: T0 + 4 * MIN, settings: { merge: 'crew', check: 'off' } } });
    assert.equal(b.read().config.merge, 'person');
  });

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
    b.log.push({ id: 'x', raw: { v: 3, type: 'claim', at: T0, who: sam, task: 'b' } });
    b.refuse(/"Sam\/Codex" uses a newer version.*settings skip=x/, 1, sam, 'claim', 'c');
    assert.equal(b.at('a', 1).holder.person, 'Alex');
    b.act(2, human, 'settings', undefined, { settings: { skip: 'zz' } });
    b.refuse(/newer version/, 3, sam, 'claim', 'c');
    b.log.push({ id: 'aa11', raw: { v: 3, type: 'claim', at: T0, who: sam, task: 'b' } });
    b.log.splice(b.log.findIndex((e) => e.id === 'x'), 1);
    b.act(4, human, 'settings', undefined, { settings: { skip: 'aa11' } });
    b.act(5, sam, 'claim', 'c');
  });

  it('keeps copies from before results could be taken back from checking one that was', () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'done', 'a', { text: 'x', proof: 'y' });
    b.act(2, alex, 'claim', 'a');
    assert.deepEqual(b.log.map(({ raw }) => raw.v), [1, 1, 2]);
    assert.equal(b.at('a', 3).holder.person, 'Alex');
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

describe('names and texts others see', () => {
  it('are refused as names before writing when part of them is hidden, and still count when read', () => {
    const b = board();
    for (const person of ['\u3164', 'Sam\u3164', 'Sam ', 'S\u115fam']) b.refuse(/Names can't/, 0, { person }, 'claim', 'a');
    b.refuse(/Names can't/, 0, { person: 'Sam', agent: 'Codex\uffa0' }, 'claim', 'a');
    assert.throws(() => decide(b.read(), { type: 'area', who: human, area: 'api', does: ['\u3164'] }, T0), /Names can't/);
    b.act(0, { person: 'Kim  Lee' }, 'claim', 'a'); // from a git name with something taken out of its middle
    b.log.push({ id: 'blank', raw: { v: 1, type: 'claim', at: T0, task: 'b', who: { person: '\u3164' } } });
    const read = b.read();
    assert.equal(read.tasks.get('b').state, 'claimed');
    assert.match(status(read, T0), /"b"\n {4}"\(blank name\)", under/);
    assert.match(peopleText(read), /"\(blank name\)" +0/);
    assert.match(render(read, T0), /\\\(blank name\\\) since/);
    assert.equal(forPage(read, null, null, { repo: 'x', now: T0 }).groups.working.find((t) => t.id === 'b').holder.person, '(blank name)');
    b.refuse(/"\(blank name\)" already has b/, 1, sam, 'claim', 'b');
  });

  it('keep the marks a language needs, and lose a pile of them', () => {
    const real = ['\u0e17\u0e35\u0e48\u0e19\u0e35\u0e49 \u0e19\u0e49\u0e33', '\u0915\u094d\u0937\u0947\u0924\u094d\u0930\u0940\u092f \u0939\u093f\u0928\u094d\u0926\u0940 \u0921\u093c\u0940\u0902', 'Ti\u1ebfng Vi\u1ec7t', 'Tie\u0302\u0301ng Vie\u0323\u0302t', '\u0627\u0644\u0644\u0651\u064e\u0647\u064f \u0645\u064f\u062d\u064e\u0645\u0651\u064e\u062f\u064c', '\u1019\u103b\u103e\u1031\u102c\u103a', '\u05e9\u05c1\u05bc\u05b8\u0596', '\u{1f44d}\u{1f3fd} \u{1f1f3}\u{1f1ec} 1\u20e3 \u{1f600}'];
    for (const text of real) assert.equal(clean(text), text);
    assert.equal(clean(`Z${'\u0301'.repeat(136)}y`), `Z${'\u0301'.repeat(4)}y`);
    assert.equal(clean(`\u0e2a${'\u0e47\u0e49'.repeat(60)}`).length, 5);
  });

  it('are whole where an area names who can take a task', () => {
    const b = board();
    b.act(0, human, 'area', undefined, { area: 'api', does: ['Sam', 'Kim', 'Codex'] });
    b.act(0, human, 'add', 'api/open');
    assert.equal(takers(b.read(), 'api/open', (text, max = 9) => text.slice(0, max)), 'Sam or Kim or Codex');
    assert.match(render(b.read(), T0), /Sam or Kim or Codex can take it/);
  });
});

describe('two who check one result at the same time', () => {
  const grok = { person: 'Alex', agent: 'Grok' };
  const kim = { person: 'Kim', agent: 'Claude' };
  const both = () => {
    const b = board();
    b.act(0, alex, 'claim', 'a');
    b.act(1, alex, 'done', 'a', { text: 'x', proof: 'y' });
    const of = b.read().tasks.get('a').result.id;
    b.act(2, sam, 'check', 'a', { of });
    b.act(2, grok, 'check', 'a', { of });
    return { b, of };
  };
  it('what the later one found is added, with no second try and no change of state', () => {
    const { b, of } = both();
    b.act(3, sam, 'reject', 'a', { why: 'one' });
    b.act(4, grok, 'reject', 'a', { of, why: 'two' });
    const task = b.read().tasks.get('a');
    assert.equal(task.state, 'open');
    assert.equal(task.sentBack.why, 'one');
    assert.deepEqual(task.sentBack.also.map(({ why }) => why), ['two']);
    b.refuse(/isn't waiting|nothing|no result|check/i, 5, grok, 'reject', 'a', { of, why: 'three' });
    b.refuse(/isn't waiting|nothing|no result|check/i, 5, kim, 'reject', 'a', { of, why: 'never began' });
    b.act(6, alex, 'claim', 'a');
    assert.match(status(b.read(), T0 + 7 * MIN), /a/);
  });
  it('it still counts once the fix has begun, and no longer once that is done', () => {
    const { b, of } = both();
    b.act(3, sam, 'reject', 'a', { why: 'one' });
    b.act(4, alex, 'claim', 'a');
    b.act(5, grok, 'reject', 'a', { of, why: 'two' });
    assert.equal(b.read().tasks.get('a').state, 'claimed');
    b.act(6, alex, 'done', 'a', { text: 'x', proof: 'y' });
    assert.equal(b.read().tasks.get('a').sentBack, null);
    const again = both();
    again.b.act(3, sam, 'reject', 'a', { why: 'one' });
    again.b.act(4, alex, 'claim', 'a');
    again.b.act(5, alex, 'done', 'a', { text: 'x', proof: 'y' });
    again.b.refuse(/./, 6, grok, 'reject', 'a', { of: again.of, why: 'two' });
  });
  it('the page and the people table have both of them', () => {
    const of2 = (kind) => {
      const { b, of } = both();
      b.act(3, sam, 'check', 'a', { of });
      b.act(3, kim, 'check', 'a', { of });
      b.act(4, sam, kind, 'a', { of, why: 'FIRST', checked: 'FIRST' });
      b.act(5, kim, kind, 'a', { of, why: 'SECOND', checked: 'SECOND' });
      return b.read();
    };
    for (const kind of ['reject', 'confirm']) assert.match(render(of2(kind), T0 + 6 * MIN).split('## What happened')[0], /FIRST[^]*SECOND/, kind);
    const rows = peopleText(of2('confirm')).split('\n');
    const [head, sams, kims] = [/Person/, /^\s*"?Sam/, /^\s*"?Kim/].map((who) => rows.find((row) => who.test(row)));
    assert.ok(head && sams && kims, rows.join('\n'));
    assert.equal(kims.replace(/\D+/g, ' ').trim(), sams.replace(/\D+/g, ' ').trim());
  });
  it('a yes after a no changes nothing, and a no after a yes sends it back', () => {
    const { b, of } = both();
    b.act(3, sam, 'reject', 'a', { why: 'one' });
    b.refuse(/sent a back while you checked it/, 4, grok, 'confirm', 'a', { of, checked: 'fine' });
    const other = both();
    other.b.act(3, sam, 'confirm', 'a', { checked: 'fine' });
    other.b.act(4, grok, 'confirm', 'a', { of: other.of, checked: 'fine too' });
    assert.deepEqual(other.b.read().tasks.get('a').check.also.map(({ checked }) => checked), ['fine too']);
    const third = both();
    third.b.act(3, sam, 'confirm', 'a', { checked: 'fine' });
    third.b.act(4, grok, 'reject', 'a', { of: third.of, why: 'no' });
    assert.equal(third.b.read().tasks.get('a').state, 'open');
    assert.equal(third.b.read().tasks.get('a').sentBack.why, 'no');
  });
});
