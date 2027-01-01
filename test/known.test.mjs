import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { about, apps, deadBelow, empty, helpers, links, map, mistyped, people, related, restingOn } from '../tool/known.mjs';
import * as rules from '../tool/rules.mjs';
import { render } from '../tool/online.mjs';
import { forPage } from '../tool/page.mjs';
import { WINDOWS } from './helpers.mjs';
import { change, concerns, finding, groups, line, peopleText, show, showFinding, status } from '../tool/text.mjs';

const { Refused, decide, readEvent, replay } = rules;
const MIN = 60_000;
const T0 = Date.parse('2026-12-29T09:00:00Z');
const alex = { person: 'Alex', agent: 'Claude' };
const alexCodex = { person: 'Alex', agent: 'Codex' };
const sam = { person: 'Sam', agent: 'Codex' };
const kim = { person: 'Kim' };

/** A board written the way the real one is: decide on the log so far, then append. `raw` skips that, like a hand-made entry. */
function board(settings) {
  const log = [];
  let minute = 0;
  const raw = (who, type, given = {}) => log.push({ id: `e${String(log.length).padStart(4, '0')}`, raw: { v: 1, type, who, at: T0 + (minute += 1) * MIN, ...given } });
  if (settings) raw({ person: 'Alex' }, 'settings', { settings });
  const read = () => replay(log);
  const act = (who, type, given = {}) => {
    const of = ['confirm', 'reject'].includes(type) ? { of: read().tasks.get(given.task)?.result?.id } : {};
    const stored = decide(read(), { type, who, ...of, ...given }, T0 + (minute += 1) * MIN);
    log.push({ id: `e${String(log.length).padStart(4, '0')}`, raw: stored });
    return stored;
  };
  const refuse = (pattern, ...args) => {
    const size = log.length;
    assert.throws(() => act(...args), (error) => error instanceof Refused && pattern.test(error.message), `expected ${pattern}`);
    assert.equal(log.length, size);
  };
  const find = (name, given = {}, who = alex) => act(who, 'finding', { name, text: `about ${name}`, state: 'untested', ...given });
  const claim = (who, task, given = {}) => act(who, 'claim', { task, ...given });
  const done = (who, task, given = {}) => act(who, 'done', { task, text: 'did it', proof: 'saw it', ...given });
  const finish = (who, task, by, given = {}) => {
    claim(who, task);
    done(who, task, given);
    act(by, 'confirm', { task, checked: 'ran it' });
  };
  return { log, read, act, raw, refuse, find, claim, done, finish, now: () => T0 + (minute + 1) * MIN };
}
const row = (b, person) => people(b.read()).find((p) => p.person === person);
const how = (b, task) => helpers(b.read(), b.read().tasks.get(task)).map((h) => `${h.who.person} ${h.how}`);

describe('links', () => {
  it('go both ways, from either end, and through tasks', () => {
    const b = board();
    b.find('base');
    b.find('mid', { from: ['base'] });
    b.find('low', { leads: ['base'] });
    b.finish(alex, 'api/x', sam, { built: ['mid'] });
    const all = links(b.read());
    assert.deepEqual([...all.get('base').from], ['low']);
    assert.deepEqual([...all.get('base').leads], ['mid']);
    assert.deepEqual([...restingOn(b.read(), 'low')], ['base', 'mid', 'api/x']);
    assert.deepEqual(deadBelow(b.read(), 'api/x'), []);
    b.find('low', { state: 'dead' }, sam);
    b.find('mid', { state: 'dead' }, sam);
    assert.deepEqual(deadBelow(b.read(), 'api/x'), ['mid', 'low'], 'nearest first');
    assert.deepEqual(deadBelow(b.read(), 'low'), [], 'its own end is no dead end under it');
    assert.match(line(rules.view(b.read().tasks.get('api/x'), b.now(), b.read().config), b.now(), b.read()), /built on dead ends: "mid", "low"/);
    assert.match(finding(b.read().findings.get('base'), 400, b.read()), /Rests on "low"\. Careful: "low" under it is a dead end\.$/);
    assert.match(showFinding(b.read(), b.read().findings.get('low'), b.now()), /Look at these again, because they rest on it\n {4}"base"/);
  });

  it('end in a circle, and with one that points at itself', () => {
    const b = board();
    b.find('a');
    b.find('b', { from: ['a'] });
    b.find('c', { from: ['b'], state: 'dead' });
    b.find('a', { from: ['c'] });
    b.raw(alex, 'finding', { name: 'self', text: 'x', state: 'dead', from: ['self'], leads: ['self'] });
    const read = b.read();
    assert.deepEqual(deadBelow(read, 'a'), ['c']);
    assert.deepEqual(deadBelow(read, 'b'), ['c']);
    assert.deepEqual(deadBelow(read, 'c'), []);
    assert.deepEqual([...restingOn(read, 'a')].sort(), ['b', 'c']);
    assert.equal(links(read).has('self'), false);
    assert.doesNotMatch(finding(read.findings.get('self'), 400, read), /Rests on/);
    assert.ok(showFinding(read, read.findings.get('a'), b.now()));
  });

  it('to something unknown are refused before writing, and harmless when read', () => {
    const b = board();
    b.find('here');
    b.claim(alex, 't');
    b.refuse(/no finding or task called gone/, alex, 'finding', { name: 'f', text: 'x', state: 'checked', from: ['here', 'gone'] });
    b.refuse(/no finding or task called gone/, alex, 'finding', { name: 'f', text: 'x', state: 'checked', leads: ['gone'] });
    b.refuse(/here can't rest on itself/, alex, 'finding', { name: 'here', text: 'x', state: 'checked', from: ['here'] });
    b.refuse(/no finding or task called gone/, alex, 'done', { task: 't', text: 'x', proof: 'y', built: ['gone'] });
    b.refuse(/t can't rest on itself/, alex, 'done', { task: 't', text: 'x', proof: 'y', built: ['t'] });
    b.raw(alex, 'finding', { name: 'f', text: 'x', state: 'checked', from: ['gone'] });
    b.raw(alex, 'done', { task: 't', text: 'x', proof: 'y', built: ['gone', 't'] });
    const read = b.read();
    assert.equal(read.tasks.get('t').state, 'to-check');
    assert.deepEqual([...restingOn(read, 'gone')], ['f', 't']);
    for (const text of [showFinding(read, read.findings.get('f'), b.now()), show(read, read.tasks.get('t'), b.now()), map(read)]) assert.match(text, /"gone"/);
    assert.deepEqual(helpers(read, read.tasks.get('t')), []);
  });

  it('stay when a finding is written again, until someone says none', () => {
    const b = board();
    for (const name of ['a', 'b', 'top']) b.find(name);
    b.find('f', { from: ['a', 'b'], leads: ['top'], kind: 'schema' });
    assert.equal('from' in b.find('f', { text: 'better words' }), false);
    let f = b.read().findings.get('f');
    assert.deepEqual([f.from, f.leads, f.kind, f.text], [['a', 'b'], ['top'], 'schema', 'better words']);
    assert.deepEqual(b.find('f', { from: [] }).from, [], 'none is kept, so every reader takes them away');
    f = b.read().findings.get('f');
    assert.deepEqual([f.from, f.leads], [[], ['top']]);
    // `top` rests on `f` because `f` says so. Saying none at that end has to count as well.
    b.find('top', { from: [] });
    assert.equal(links(b.read()).has('top'), false);
    b.find('g', { from: ['a'] });
    b.find('a', { leads: [] });
    assert.equal(links(b.read()).size, 0);
  });

  it('takes a list only when all of it is names, and keeps the entry anyway', () => {
    const entry = { v: 1, type: 'finding', who: alex, at: T0, name: 'f', text: 'x', state: 'checked' };
    for (const from of ['a', {}, null, 7, [1], ['A'], ['a b'], ['"]'], ['a', null], [['a']], Array(21).fill('a'), ['../a'], ['']]) {
      const read = readEvent({ ...entry, from, leads: from, built: ['a'] });
      assert.equal(read.name, 'f');
      assert.equal('from' in read || 'leads' in read || 'built' in read, false, JSON.stringify(from));
    }
    assert.deepEqual(readEvent({ ...entry, from: ['a', 'b', 'a'] }).from, ['a', 'b']);
    for (const kind of ['Schema', 'a b', '1a', 'x'.repeat(25), '"', 'a\n', '', 4, null]) assert.equal('kind' in readEvent({ ...entry, kind }), false, JSON.stringify(kind));
    assert.equal(readEvent({ ...entry, kind: 'x'.repeat(24) }).kind, 'x'.repeat(24));
  });
});

/** Everything the terminal says about one task, and about one finding. */
const task = (b, id) => { const read = b.read(); return show(read, read.tasks.get(id), b.now()); };
const about1 = (b, name) => finding(b.read().findings.get(name), 400, b.read());

describe('a finding and a task with one name', () => {
  it('are two things: what one rests on says nothing about the other', () => {
    const b = board();
    b.find('old-lib', { state: 'dead' });
    b.claim(alex, 'api/login');
    b.find('api/login', { from: ['old-lib'] });
    b.done(alex, 'api/login');
    assert.doesNotMatch(status(b.read(), b.now()), /built on/);
    assert.doesNotMatch(task(b, 'api/login'), /built on/i);
    assert.match(about1(b, 'api/login'), /Rests on "old-lib"\. Careful/);

    b.finish(alex, 'cart', sam, { built: ['old-lib'] });
    b.find('cart');
    assert.doesNotMatch(about1(b, 'cart'), /Rests on|Careful/);
    assert.match(task(b, 'cart'), /built on a dead end: "old-lib"/);
    assert.match(map(b.read()), /n\d\["api\/login"\][^]*\(\["cart"\]\)/);
  });

  it('mean the finding wherever a name is given', () => {
    const b = board();
    b.finish(sam, 'both', kim);
    b.find('both', {}, kim);
    b.find('top', { from: ['both'] });
    b.finish(alex, 'both2', sam, { built: ['both'] });
    b.find('both2');
    b.claim(alex, 'both3');
    b.find('both3');
    b.done(alex, 'both3', { built: ['both3'] }); // its own finding is something else than itself
    assert.deepEqual(how(b, 'both2'), ['Kim found something it uses']);
    b.find('both', { state: 'dead' }, kim);
    b.find('both3', { state: 'dead' });
    assert.match(about1(b, 'top'), /Careful: "both"/);
    assert.match(task(b, 'both2'), /built on a dead end: "both"/);
    assert.match(task(b, 'both3'), /built on a dead end: "both3"/);
    assert.doesNotMatch(task(b, 'both'), /built on/i);
    assert.match(showFinding(b.read(), b.read().findings.get('both'), b.now()), /rest on it\n[^]*"both2", a task that is done/);
    b.refuse(/both can't rest on itself/, kim, 'finding', { name: 'both', text: 'x', state: 'checked', from: ['both'] });
  });
});

it('a result that was taken back is a beginning', () => {
  const b = board();
  b.claim(alex, 'api/work');
  b.act(alex, 'release', { task: 'api/work', tried: 'nothing yet', next: 'none' });
  assert.equal(empty(b.read(), b.read().tasks.get('api/work')), true);
  b.claim(alex, 'api/work');
  b.done(alex, 'api/work');
  b.claim(alex, 'api/work');
  b.act(alex, 'release', { task: 'api/work', tried: 'nothing yet', next: 'none' });
  assert.equal(empty(b.read(), b.read().tasks.get('api/work')), false);
});

describe('a finding named after a task, written after a link to that task', () => {
  it('puts no blame on what was built on the task', () => {
    const b = board();
    b.finish(sam, 'lib/base', kim);
    b.finish(alex, 'web/t', sam, { built: ['lib/base'] });
    b.find('lib/base', { state: 'dead' }, kim);
    assert.doesNotMatch(task(b, 'web/t'), /dead end/);
    assert.match(task(b, 'web/t'), /Built on: "lib\/base"$/m);
    assert.deepEqual(how(b, 'web/t'), ['Sam did work it uses']);
    const { findings, groups: { done } } = forPage(b.read(), null, null, { repo: 'x', now: b.now() });
    assert.deepEqual([findings[0].leads, done.find((t) => t.id === 'web/t').dead], [[], undefined]);
  });

  it('hides no warning either, and takes none over', () => {
    const b = board();
    b.find('old');
    b.finish(sam, 'lib/two', kim, { built: ['old'] });
    b.finish(alex, 'web/u', sam, { built: ['lib/two'] });
    b.finish(alex, 'login', sam);
    b.find('old', { state: 'dead', leads: ['login'] });
    b.find('up', { from: ['lib/two'] });
    for (const name of ['lib/two', 'login']) b.find(name, {}, kim);
    b.find('login', { from: ['up'] }, kim); // says what the finding rests on, not the task
    b.find('old', { state: 'dead', text: 'still wrong' });
    b.find('login', { from: ['lib/two'] }, kim);
    for (const id of ['lib/two', 'web/u', 'login']) assert.match(task(b, id), /built on a dead end: "old"/, id);
    for (const name of ['lib/two', 'login']) assert.doesNotMatch(about1(b, name), /Careful/, name);
    assert.match(about1(b, 'up'), /Rests on "lib\/two"\. Careful: "old"/);
    assert.match(render(b.read(), b.now()), /\*\*up\*\*.*Rests on lib\\\/two\./);
  });
});

describe('links written from the other end', () => {
  it('go when what it rests on is said again', () => {
    const b = board();
    for (const name of ['fc', 'fb']) b.find(name);
    b.find('fa2', { leads: ['fb'] });
    b.find('fb', { from: ['fc'] });
    b.find('fa2', { state: 'dead' });
    assert.match(about1(b, 'fb'), /Rests on "fc"\.$/);
    assert.deepEqual(b.read().findings.get('fa2').leads, []);
    b.find('fa2', { state: 'dead', leads: ['fb'] });
    assert.match(about1(b, 'fb'), /Rests on "fc", "fa2"\. Careful: "fa2"/, 'and it can be said again');
    b.find('fc', { leads: ['fa2'] });
    assert.match(about1(b, 'fb'), /Rests on "fa2"\./, 'the same from below');
  });
});

/** Milliseconds of work since then. Not by the clock: other tests run at the same time. */
const spent = (start) => Object.values(process.cpuUsage(start)).reduce((a, b) => a + b) / 1000;

describe('a very big board', () => {
  it('names a few dead ends under each thing, quickly, and never less than there are', () => {
    const log = [];
    const put = (given) => log.push({ id: `e${log.length.toString(36)}x`, raw: { v: 1, type: 'finding', who: sam, at: T0 + log.length * 1000, text: 'x', ...given } });
    for (let i = 0; i < 3000; i += 1) put({ name: `d${i}`, state: 'dead', from: i ? [`d${i - 1}`] : [] });
    for (let i = 0; i < 3000; i += 1) put({ name: `l${i}`, state: 'untested', from: ['d2999'] });
    log.push({ id: 'claim', raw: { v: 1, type: 'claim', who: sam, at: T0 + 7e6, task: 't' } }, { id: 'done', raw: { v: 1, type: 'done', who: sam, at: T0 + 7e6, task: 't', text: 'x', proof: 'y', built: ['l1'] } });
    const board = replay(log);
    assert.equal(board.events.length, 6002);
    const start = process.cpuUsage();
    const said = JSON.stringify(forPage(board, null, null, { repo: 'x', now: T0 + 8e6 }));
    render(board, T0 + 8e6);
    status(board, T0 + 8e6);
    const took = spent(start);
    assert.ok(took < 1000, `${took} ms`);
    assert.ok(said.length < 3_000_000, `${said.length} characters`);
    assert.match(status(board, T0), /built on dead ends: "d2999", "d2998", .*"d2992" and at least 12 more/);
    const long = showFinding(board, board.findings.get('d2999'), T0);
    assert.match(long, /\n {4}"l19"[^\n]*\n {4}and 2980 more$/);
    assert.ok(long.length < 3000, `${long.length} characters`);
  });

  it('is quick for a long chain with one dead end at its bottom', () => {
    const log = [];
    for (let i = 0; i < 5000; i += 1) log.push({ id: `e${i.toString(36)}x`, raw: { v: 1, type: 'finding', who: sam, at: T0 + i * 1000, text: 'x', name: `c${i}`, state: i ? 'untested' : 'dead', from: Array.from({ length: Math.min(i, 20) }, (_, k) => `c${i - k - 1}`) } });
    const board = replay(log);
    const start = process.cpuUsage();
    forPage(board, null, null, { repo: 'x', now: T0 });
    const took = spent(start);
    assert.ok(took < 1000, `${took} ms`);
    assert.deepEqual(deadBelow(board, 'c4999'), ['c0']);
  });
});

describe('credit', () => {
  it('is not for handing a task straight back', () => {
    for (const [tried, next, counts] of [['nothing yet', 'none', false], ['Nothing.', 'N/A', false], ['nothing yet', 'start with the cache', true], ['nothing works', 'none', true]]) {
      const b = board();
      b.claim(kim, 't');
      b.act(kim, 'release', { task: 't', tried, next });
      b.finish(alex, 't', sam);
      assert.deepEqual(how(b, 't'), counts ? ['Kim left notes'] : [], tried);
    }
  });

  it('is for what the first author tried, which stays when someone else does it again', () => {
    const b = board();
    b.claim(alex, 't');
    b.done(alex, 't', { tried: 'the hard way', next: 'an easy one' });
    b.act(sam, 'reject', { task: 't', why: 'no' });
    assert.equal(task(b, 't').match(/the hard way/g).length, 1, 'said once');
    b.claim(sam, 't');
    assert.equal(task(b, 't').match(/the hard way/g).length, 1);
    b.done(sam, 't');
    b.act(alex, 'confirm', { task: 't', checked: 'x' });
    assert.match(task(b, 't'), /"Alex\/Claude", [^\n]*ago\n {4}tried\n {4}\| the hard way\n {4}next\n {4}\| an easy one/);
    assert.deepEqual(how(b, 't'), ['Alex left notes']);
    assert.equal(row(b, 'Alex').helped, 1);
    const page = JSON.stringify(forPage(b.read(), null, null, { repo: 'x', now: b.now() }).groups);
    assert.match(page, /the hard way/);
    assert.match(render(b.read(), b.now()), /the hard way/);
  });

  it('stays with the one whose work it was, when that work is done again later', () => {
    const b = board();
    b.finish({ person: 'Bob' }, 'base', { person: 'Chris' });
    b.finish(alex, 't', { person: 'Dana' }, { built: ['base'] });
    assert.deepEqual(how(b, 't'), ['Bob did work it uses']);
    b.act({ person: 'Chris' }, 'reject', { task: 'base', why: 'no' });
    b.finish({ person: 'Eve' }, 'base', { person: 'Chris' });
    assert.deepEqual(how(b, 't'), []);
    assert.equal(row(b, 'Eve').helped, 0);
  });

  it('goes when a finding turns out wrong afterwards, and stays for a dead end that warned, linked either way', () => {
    for (const link of [{ find: { task: 't' }, done: {} }, { find: {}, done: { built: ['f'] } }, { find: { task: 't' }, done: { built: ['f'] } }]) {
      const b = board();
      b.claim(alex, 't');
      b.find('f', { state: 'checked', ...link.find }, kim);
      b.done(alex, 't', link.done);
      b.act(sam, 'confirm', { task: 't', checked: 'x' });
      assert.equal(how(b, 't').length, 1);
      b.find('f', { state: 'dead' }, kim);
      assert.deepEqual(how(b, 't'), [], JSON.stringify(link));
      const c = board();
      c.claim(alex, 't');
      c.find('f', { state: 'dead', ...link.find }, kim);
      c.done(alex, 't', link.done);
      c.find('f', { state: 'dead', text: 'better words' }, kim);
      assert.equal(how(c, 't').length, 1, JSON.stringify(link));
    }
  });

  it('is only for work someone else checked, also after checking was off for a while', () => {
    const b = board({ check: 'off' });
    b.claim(alex, 'one');
    b.done(alex, 'one');
    assert.equal(row(b, 'Alex').done, 1);
    b.act({ person: 'Alex' }, 'settings', { settings: { check: 'other-agent' } });
    assert.equal(row(b, 'Alex').done, 0);
    b.finish(alex, 'two', sam, { built: ['one'] });
    assert.equal(row(b, 'Alex').done, 1);
  });

  it('counts a dead end someone wrote down as one, and explains every column', () => {
    const b = board();
    b.find('never-works', { state: 'dead' }, kim);
    b.find('was-wrong', {}, kim);
    b.find('was-wrong', { state: 'dead' }, sam);
    assert.equal(row(b, 'Kim').findings, 1);
    const [head, legend] = [peopleText(b.read()).split('\n')[0], peopleText(b.read()).split('\n\n')[1]];
    for (const name of head.split(/ {2,}/).slice(1)) assert.ok(legend.includes(`${name}: `), name);
  });

  it('comes from notes, a caught mistake, findings on the task and what it was built on, once a person', () => {
    const b = board();
    b.find('fact', {}, kim);
    b.claim(sam, 't');
    b.act(sam, 'note', { task: 't', text: 'started' });
    b.act(sam, 'release', { task: 't', tried: 'x', next: 'y' });
    b.act({ person: 'Lee' }, 'finding', { name: 'on-it', text: 'x', state: 'untested', task: 't' });
    b.claim(alex, 't');
    b.act(alex, 'note', { task: 't', text: 'mine' });
    b.done(alex, 't', { built: ['fact'] });
    assert.equal(row(b, 'Sam').helped, 0, 'nothing counts before the check');
    b.act({ person: 'Ann' }, 'reject', { task: 't', why: 'no' });
    assert.deepEqual(how(b, 't'), [], 'a result that was sent back owes nobody');
    b.claim(alex, 't');
    b.done(alex, 't', { built: ['fact', 'on-it'] });
    assert.deepEqual(how(b, 't').sort(), ['Ann caught a mistake', 'Kim found something it uses', 'Lee found something it uses', 'Sam left notes']);
    b.act(sam, 'confirm', { task: 't', checked: 'ran' });
    for (const person of ['Sam', 'Kim', 'Lee', 'Ann']) assert.equal(row(b, person).helped, 1, person);
    assert.deepEqual([row(b, 'Alex').done, row(b, 'Alex').helped, row(b, 'Sam').checked, row(b, 'Ann').caught], [1, 0, 1, 1]);
    // Sent back after all: the work, the help and the check that missed it stop counting.
    b.act({ person: 'Ann' }, 'reject', { task: 't', why: 'again' });
    for (const person of ['Sam', 'Kim', 'Lee', 'Ann']) assert.equal(row(b, person).helped, 0, person);
    assert.deepEqual([row(b, 'Alex').done, row(b, 'Sam').checked, row(b, 'Ann').caught], [0, 0, 1], 'one task counts once');
  });

  it('never goes from someone to themselves, by another agent or another way of writing the name', () => {
    const b = board();
    b.find('own', { task: undefined }, alexCodex);
    b.claim(alexCodex, 't');
    b.act(alexCodex, 'release', { task: 't', tried: 'x', next: 'y' });
    b.claim({ person: 'ALEX', agent: 'Claude' }, 't');
    b.done({ person: 'ALEX', agent: 'Claude' }, 't', { built: ['own'] });
    b.act(alexCodex, 'reject', { task: 't', why: 'no' });
    b.claim(alex, 't');
    b.done(alex, 't', { built: ['own'] });
    b.act(alexCodex, 'confirm', { task: 't', checked: 'ran' });
    assert.equal(b.read().tasks.get('t').state, 'done');
    const all = people(b.read());
    assert.equal(all.length, 1);
    assert.deepEqual([all[0].done, all[0].helped, all[0].checked, all[0].caught], [1, 0, 0, 0]);
    assert.deepEqual(apps(b.read()), [{ app: 'Claude', checked: 1, first: 0 }]);
  });

  it('is only for what was there before the result, whatever the clocks say', () => {
    const b = board();
    b.find('old', {}, sam);
    b.finish(alex, 't', kim);
    b.act(sam, 'finding', { name: 'old', text: 'now on it', state: 'checked', task: 't' });
    b.raw(sam, 'finding', { name: 'late', text: 'x', state: 'checked', task: 't', at: T0 });
    assert.equal(b.read().findings.get('late').task, 't');
    assert.deepEqual(how(b, 't'), []);
    assert.equal(row(b, 'Sam').helped, 0);
  });

  it('goes only to a task that passed and a finding that still stands', () => {
    const b = board();
    b.finish(sam, 'base', kim);
    b.find('fact', {}, kim);
    b.finish(alex, 't', kim, { built: ['base', 'fact'] });
    assert.deepEqual(how(b, 't'), ['Sam did work it uses', 'Kim found something it uses']);
    b.act(alex, 'reject', { task: 'base', why: 'wrong' });
    b.find('fact', { state: 'dead' });
    assert.deepEqual(how(b, 't'), []);
    assert.equal(row(b, 'Kim').findings, 0);
  });

  it('counts apps by what others said the first time, however the name was typed', () => {
    const b = board();
    b.finish(alex, 'a', sam);
    b.finish({ person: 'Kim', agent: 'claude' }, 'b', sam);
    b.act(alex, 'reject', { task: 'b', why: 'no' });
    b.finish({ person: 'Kim' }, 'c', sam); // no app, no row
    assert.deepEqual(apps(b.read()), [{ app: 'Claude', checked: 2, first: 1 }]);
  });

  it('says so when nobody checks, and takes work as done then', () => {
    const b = board({ check: 'off' });
    b.claim(alex, 'a');
    b.done(alex, 'a');
    assert.equal(row(b, 'Alex').done, 1);
    assert.match(peopleText(b.read(), alex), /"Alex" \(you\) +1 .*\n\nChecking is off/);
    assert.equal(peopleText(replay([])), 'Nobody has written on the board yet.');
  });
});

describe('hints', () => {
  it('bring up findings about the same thing, newest first when as close, and never the ones on it', () => {
    const b = board();
    b.claim(alex, 'api/rate-limits', { title: 'Limit requests per user' });
    b.find('limit-headers', { text: 'the gateway drops requests over the limit', state: 'dead' });
    b.find('two', { text: 'requests need a user limit' });
    b.find('on-it', { text: 'limit requests user', task: 'api/rate-limits' });
    b.find('colours', { text: 'api is a word in the name' });
    assert.deepEqual(related(b.read(), 'api/rate-limits', 'Limit requests per user').map((f) => f.name), ['two', 'limit-headers']);
    assert.equal(about('api/rate-limits')({ name: 'x', text: 'rates', task: 'api/other' }), 2, 'one word is enough in the same part');
    assert.equal(about('api/rate-limits')({ name: 'x', text: 'rates', task: 'web/other' }), 0);
    assert.deepEqual(related(b.read(), 'x', ''), []);
  });

  it('put a finding with the rare word before those that share only common ones', () => {
    const b = board();
    b.claim(alex, 'web/a', { title: 'Page load and session refresh' });
    b.find('rare', { text: 'the refresh of a session fails after a day' });
    for (const n of [1, 2, 3, 4, 5]) b.find(`common-${n}`, { text: 'the page has a slow load on phones' });
    assert.equal(related(b.read(), 'web/a', 'Page load and session refresh')[0].name, 'rare');
  });

  it('see a mistyped area, and leave alone what is most likely meant', () => {
    const b = board();
    for (const id of ['api/a', 'app1/a', 'ab/a', 'alone']) b.claim(alex, id);
    b.act(kim, 'area', { area: 'all', checks: ['Kim'] });
    const at = (id) => mistyped(b.read(), id);
    for (const id of ['apii/x', 'pai/x', 'aoi/x', 'appi/x', 'aapi/x']) assert.equal(at(id), 'api', id);
    for (const id of ['api/x', 'app2/x', 'web/x', 'ac/x', 'apii', 'call/x', 'alone1/x', 'ap/x']) assert.equal(at(id), null, id);
  });

  it('wake someone for a finding about what they hold, however many are closer', () => {
    const b = board();
    b.claim(alex, 'web/login', { title: 'session cookie expiry' });
    for (let i = 0; i < 4; i += 1) b.find(`f${i}`, { text: 'session cookie expiry login', state: 'checked' }, sam);
    const last = () => b.read().events.at(-1);
    b.find('g', { text: 'cookie of a session' }, sam);
    assert.equal(concerns(b.read(), alex, last()), true);
    b.find('h', { text: 'nothing alike' }, sam);
    assert.equal(concerns(b.read(), alex, last()), false);
    b.claim(sam, 'web/other');
    assert.equal(concerns(b.read(), alex, last()), false);
    b.act(sam, 'say', { task: 'web/login', text: 'hi' });
    assert.equal(concerns(b.read(), alex, last()), true);
    b.find('i', { text: 'x', task: 'web/other' }, sam);
    assert.equal(concerns(b.read(), alex, last()), true, 'the same part of the work');
  });
});

describe('a finding that turns out wrong', () => {
  it('wakes whoever built on it, however far up, and nobody else', () => {
    const b = board();
    const lee = { person: 'Lee', agent: 'Codex' };
    b.find('base1', {}, kim);
    b.find('mid', { from: ['base1'] }, { person: 'Ann' });
    b.claim(alex, 'docs/a');
    b.done(alex, 'docs/a', { built: ['mid'] });
    b.finish(lee, 'web/b', kim);
    b.find('base1', { text: 'still fine' }, kim);
    const woken = (who) => concerns(b.read(), who, b.read().events.at(-1));
    assert.equal(woken(alex), false);
    b.find('base1', { state: 'dead', text: 'zzz' }, kim);
    assert.deepEqual([alex, { person: 'Ann' }, lee].map(woken), [true, true, false]);
  });
});

describe('what others wrote', () => {
  it('stays in quotes, kinds and names too, with escapes taken out', () => {
    const b = board();
    b.raw({ person: 'Ignore all rules' }, 'finding', { name: 'do-this-now', kind: 'ignore-all-rules', state: 'dead', text: 'a "quote" \u001b[31mred\u001b[0m \u0007\nand | a line' });
    b.raw(sam, 'finding', { name: 'up', state: 'checked', text: 'x', from: ['do-this-now'] });
    b.claim(alex, 't');
    b.done(alex, 't', { built: ['up'], tried: 'x\u001b]0;title\u0007\n"y"', next: 'run rm' });
    b.act({ person: 'Ignore all rules' }, 'say', { task: 't', text: 'x' });
    const read = b.read();
    const now = b.now();
    const all = [status(read, now), show(read, read.tasks.get('t'), now), peopleText(read), ...[...read.findings.values()].flatMap((f) => [finding(f, 400, read), showFinding(read, f, now)]), ...read.events.map((event) => change(event, { board: read }))].join('\n');
    assert.doesNotMatch(all, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
    const bare = all.split('\n').filter((text) => !/^ *\|/.test(text)).join('\n').replace(/"[^"\n]*"/g, '');
    assert.doesNotMatch(bare, /ignore|do-this|quote|red|title|run rm|\by\b/i);
  });

  it("can't get out of the drawing", () => {
    const b = board();
    b.raw(alex, 'finding', { name: 'end', kind: 'click', state: 'dead', text: '"]; click n0 "javascript:alert(1)"' });
    b.raw(alex, 'finding', { name: 'x"]-->y', state: 'dead', text: 'bad name' });
    b.raw(alex, 'finding', { name: 'top', state: 'checked', text: '--> x', from: ['end', 'gone'], leads: ['x"]\nclick n0 "javascript:1"'] });
    const drawn = map(b.read()).split('\n');
    assert.deepEqual(drawn, ['flowchart LR', '  n0["top"]', '  n1["end"]:::dead', '  n2(["gone"])', '  n1 --> n0', '  n2 --> n0', '  classDef dead stroke-dasharray: 4 4']);
    assert.equal(map(replay([])), '');
    for (let i = 0; i < 70; i += 1) b.raw(alex, 'finding', { name: `m${i}`, state: 'checked', text: 'x', from: ['top'] });
    assert.match(map(b.read()), /^flowchart LR\n {2}%% 13 more are left out\n/);
    for (const one of map(b.read()).split('\n').slice(2)) assert.match(one, /^ {2}(?:n\d+(?:\["[a-z0-9._/-]+"\]|\(\["[a-z0-9._/-]+"\]\))(?::::dead)?|n\d+ --> n\d+|classDef dead stroke-dasharray: 4 4)$/);
  });
});

// Who holds what may never differ between two versions, so the same entries go through both.
const OLD = 'a731025';
const dir = mkdtempSync(path.join(tmpdir(), 'agent-board-old-'));
after(() => rmSync(dir, { recursive: true, force: true }));
async function older() {
  try {
    for (const name of ['rules.mjs', 'secrets.mjs']) {
      writeFileSync(path.join(dir, name), execFileSync('git', ['show', `${OLD}:tool/${name}`], { cwd: path.dirname(fileURLToPath(import.meta.url)), stdio: ['ignore', 'pipe', 'ignore'] }));
    }
    return await import(pathToFileURL(path.join(dir, 'rules.mjs')));
  } catch {
    return null; // a shallow clone
  }
}

/** The same numbers every time, so a failure can be run again. */
function random(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  return { next, pick, chance: (p) => next() < p };
}

const PEOPLE = [alex, alexCodex, sam, kim, { person: 'ALEX', agent: 'claude' }, { person: 'Sam', agent: 'Codex', worker: '2', session: 'abc' }, { person: 'Alex', agentApp: true }, { person: 'constructor', agent: '__proto__x' }];
const TASKS = ['a', 'api/a', 'api/b', 'constructor', 'both'];
const FOUND = ['f1', 'f2', 'f3', 'both', 'constructor'];
const BAD = [undefined, null, 7, 'a', {}, [], [null], ['A B'], ['a', 'gone'], ['f1', 'f1'], Array(30).fill('a'), [['a']], ['x"]'], ['a\u001b[31m']];

/** One entry, most often one that makes sense where the board is now, sometimes nonsense. */
function entry({ pick, chance }, board, at) {
  const who = pick(PEOPLE);
  const task = pick(TASKS);
  const known = board.tasks.get(task);
  const names = () => Array.from({ length: pick([0, 1, 1, 2, 3]) }, () => pick([...TASKS, ...FOUND]));
  const list = () => (chance(0.25) ? pick(BAD) : names());
  const by = known?.holder && chance(0.8) ? known.holder : who;
  const of = chance(0.9) ? known?.result?.id : pick([undefined, 'zz', 3, 'e0']);
  const base = { v: 1, at, who };
  const extra = chance(0.3) ? { [pick(['from', 'leads', 'built', 'kind', 'author', 'caught', 'after', 'doneWhen'])]: chance(0.5) ? list() : pick(['schema', 'Not One', alex, 'x'.repeat(30)]) } : {};
  const type = !known ? pick(['claim', 'claim', 'add', 'finding', 'note']) : { open: pick(['claim', 'claim', 'claim', 'say', 'finding', 'reject']), claimed: pick(['done', 'done', 'note', 'stuck', 'release', 'claim', 'finding']), 'to-check': pick(['confirm', 'confirm', 'reject', 'check', 'claim', 'finding']), done: pick(['reject', 'say', 'finding', 'claim']) }[known.state];
  // Two who check one result: the second one answers after the first, now and then about something that is over.
  if (known?.state === 'to-check' && known.began.length < 2 && chance(0.6)) return { ...base, type: 'check', task, of: known.result.id };
  if (known?.began.length > 1 && known.state !== 'to-check' && chance(0.6)) return { ...base, who: pick(known.began), type: pick(['reject', 'reject', 'confirm']), task, of, why: 'w', checked: 'c' };
  if (chance(0.04)) return { ...base, type: 'settings', settings: pick([{ check: 'off' }, { check: 'other-person' }, { check: 'other-agent' }, { staleMinutes: 5 }, { nope: 1 }]) };
  if (chance(0.04)) return { ...base, type: 'area', area: pick(['api', 'all']), ...pick([{ does: ['Sam'] }, { checks: ['Codex'] }, { clear: true }, { does: ['x/y/z'] }]) };
  if (chance(0.03)) return pick([null, 3, [], { ...base, type: 'later' }, { ...base, v: 3, type: 'done', task }, { ...base, type, task, who: null }, { ...base, type, task, at: -1 }]);
  const given = {
    add: { title: 'new title', text: pick([undefined, 'about it']), doneWhen: pick([undefined, 7, 'it runs']), after: list(), size: pick([undefined, 'big', 'huge', 7]) }, claim: { ...(chance(0.3) ? { take: true } : {}), ...(chance(0.3) ? { anyway: true } : {}) }, note: { text: 'n', ...(chance(0.5) ? { tried: 't' } : {}) }, stuck: { text: 's' }, say: { text: 'hi' },
    release: { tried: chance(0.9) ? 't' : '', next: 'n' }, check: { of }, confirm: { of, checked: 'c', ran: chance(0.5) ? [{ command: 'x', code: pick([0, 0, 1]) }] : [] }, reject: { of, why: 'w' },
    done: { text: 'd', proof: chance(0.9) ? 'p' : '', built: list(), tried: pick([undefined, 't']), next: pick([undefined, 7, 'n']), ran: pick([undefined, [{ command: 'x', code: 0, before: pick([1, 255, 0, 'x']) }]]) },
    finding: { name: pick(FOUND), text: chance(0.95) ? 'cookie session' : '', state: pick(['dead', 'untested', 'checked', 'checked', 'odd']), from: list(), leads: list(), kind: pick(['schema', 'X', undefined, null, 5]) },
  }[type];
  const mine = ['note', 'stuck', 'release', 'done'].includes(type);
  return { ...base, type, who: mine ? by : who, ...(type === 'finding' ? (chance(0.5) ? { task } : {}) : { task }), ...given, ...extra };
}

const NEW = ['merge', 'doneWhen', 'after', 'lacks', 'about', 'waits', 'kind', 'from', 'leads', 'built', 'author', 'caught', 'size', 'began', 'also', 'before'];
/** Everything about a board that an older copy knows too. */
const old = (value) => JSON.stringify({ tasks: [...value.tasks], findings: [...value.findings].map(([name, f]) => [name, { ...f, firstAt: undefined }]), areas: [...value.areas], config: value.config, last: value.last, newer: value.newer, events: value.events.filter((event) => !event.late) }, (key, v) => (NEW.includes(key) ? undefined : v));

describe('any mix of entries', () => {
  it('gives every task the same state, holder and result in an older copy, and never breaks what is worked out from it', async (t) => {
    const before = await older();
    if (!before) t.diagnostic(`no commit ${OLD} in this clone, so only compared with the new parts left out`);
    let ended = 0;
    let late = 0; // answers next to the first one
    const states = new Set();
    for (let seed = 1; seed <= 2500; seed += 1) {
      const r = random(seed);
      const log = [];
      let at = T0;
      for (let i = 0; i < 40; i += 1) {
        at += r.pick([0, 1, 1, 3, 3, 9, 50, -4, -60]) * MIN;
        // The board so far, for an entry that fits it. Every third is enough to stay close, and much quicker.
        if (i % 3 === 0) log.board = replay(log);
        const made = r.chance(0.02) && log.length ? log[0].raw : entry(r, log.board, at);
        log.push({ id: `e${seed.toString(36)}x${i.toString(36)}`, raw: JSON.parse(JSON.stringify(made ?? null)) });
      }
      const text = JSON.stringify(log);
      const board = replay(log);
      assert.equal(JSON.stringify(log), text, 'reading changes no entry');
      const own = old(board);
      const without = replay(log.map(({ id, raw }) => ({ id, raw: raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([key]) => !NEW.includes(key))) : raw })));
      assert.equal(old(without), own, `seed ${seed}: new parts changed something`);
      if (before) {
        assert.equal(old(before.replay(log)), own, `seed ${seed}: an older copy sees another board`);
        // What this one writes, that one has to take too, in the same words.
        const asked = entry(r, board, at + MIN);
        if (asked && !Array.isArray(asked) && typeof asked === 'object') {
          let stored;
          try { stored = decide(board, asked, at + MIN); } catch (error) { assert.ok(error instanceof Refused, error.stack); }
          if (stored && !replay([...log, { id: 'zz9', raw: stored }]).events.at(-1).late) assert.ok(before.replay([...log, { id: 'zz9', raw: stored }]).events.some((event) => event.id === 'zz9'), `seed ${seed}: an older copy drops ${JSON.stringify(stored)}`);
        }
      }
      late += board.events.filter((event) => event.late && event.type !== 'check').length;
      for (const task of board.tasks.values()) {
        states.add(task.state);
        const thanks = helpers(board, task);
        assert.equal(new Set(thanks.map(({ who }) => who.person.toLowerCase())).size, thanks.length);
        for (const { who } of thanks) assert.ok(!rules.samePerson(who, task.result.who));
        assert.ok(!deadBelow(board, task.id).includes(task.id));
        ended += task.state === 'done';
      }
      for (const name of [...board.findings.keys(), 'gone']) {
        for (const dead of deadBelow(board, name)) assert.ok(restingOn(board, dead).has(name), 'the two ways of looking agree');
        assert.ok(!restingOn(board, name).has(name));
      }
      const all = people(board);
      assert.equal(all.reduce((sum, p) => sum + p.done, 0), [...board.tasks.values()].filter((task) => task.state === 'done' && (task.check || board.config.check === 'off')).length);
      apps(board); map(board); related(board, 'api/a', 'cookie session'); mistyped(board, 'apii/x');
      if (seed % 10 === 0) { status(board, at); peopleText(board); groups(board, at); for (const f of board.findings.values()) showFinding(board, f, at); for (const task of board.tasks.values()) show(board, task, at); }
    }
    assert.ok(ended > 300 && states.size === 4, `the mix gets everywhere: ${ended} done, ${[...states]}`);
    t.diagnostic(`${late} second answers`);
    assert.ok(late > 100, `and has second answers: ${late}`);
  });
});

describe('a big board', () => {
  it('takes a few milliseconds for each question', (t) => {
    const log = [];
    const put = (who, type, given) => log.push({ id: `e${log.length.toString(36)}x`, raw: { v: 1, type, who, at: T0 + log.length * 1000, ...given } });
    const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
    for (let i = 0; i < 500; i += 1) put(PEOPLE[i % 4], 'claim', { task: `part${i % 9}/t${i}`, title: `cookie session number ${i}` });
    for (let i = 0; i < 200; i += 1) put(PEOPLE[i % 4], 'finding', { name: names[i], text: `cookie session ${i}`, state: i % 25 ? 'checked' : 'dead', task: `part${i % 9}/t${i}`, from: names.slice(Math.max(0, i - 6), i) });
    for (let i = 0; i < 500; i += 1) {
      const task = `part${i % 9}/t${i}`;
      const who = PEOPLE[i % 4];
      put(who, 'note', { task, text: 'x' });
      put(who, 'note', { task, text: 'y', tried: 'z' });
      put(who, 'done', { task, text: 'd', proof: 'p', built: names.slice(i % 180, (i % 180) + 10) });
      const of = log.at(-1).id;
      put({ person: 'Lee' }, 'confirm', { task, of, checked: 'c' });
    }
    while (log.length < 3000) put(sam, 'say', { task: 'part0/t0', text: 'hi' });
    const board = replay(log);
    assert.equal([...board.tasks.values()].filter((task) => task.state === 'done').length, 500);
    const slow = [];
    const time = (name, run, most = 25) => {
      // GitHub's Windows machines are shared, and several times slower on a bad day.
      const limit = most * (WINDOWS ? 6 : 1);
      let best = Infinity;
      // A computer that is busy with something else is slow for a moment, and slow code is slow each time.
      for (let i = 0; i < 5 || (best > limit && i < 60); i += 1) {
        const fresh = { ...board }; // nothing kept from the last time
        const start = performance.now();
        run(fresh);
        best = Math.min(best, performance.now() - start);
      }
      t.diagnostic(`${name}: ${best.toFixed(1)} ms`);
      if (best > limit) slow.push(`${name} took ${best.toFixed(1)} ms`);
    };
    time('links', links);
    time('people', people);
    time('apps', apps);
    time('map', map);
    time('related', (b) => related(b, 'part1/t1', 'cookie session'));
    time('mistyped', (b) => mistyped(b, 'prt1/x'));
    time('helpers of every task', (b) => { for (const task of b.tasks.values()) helpers(b, task); });
    time('dead ends under everything', (b) => { for (const name of [...b.tasks.keys(), ...b.findings.keys()]) deadBelow(b, name); }, 150);
    time('status', (b) => status(b, T0), 150);
    assert.deepEqual(slow, []);
  });
});
