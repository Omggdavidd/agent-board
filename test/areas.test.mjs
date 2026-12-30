import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { openLog } from '../tool/git.mjs';
import { next } from '../tool/next.mjs';
import { plain, render } from '../tool/online.mjs';
import { forPage, serve } from '../tool/page.mjs';
import { LIMITS, Refused, areaFor, buildsHere, checksHere, decide, isAreaName, isMember, readEvent, replay, sortedAreas, takers, view } from '../tool/rules.mjs';
import { brief, change, leftToOthers, show, status, update } from '../tool/text.mjs';
import { exec, git, team } from './helpers.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-12-29T09:00:00Z');
const alex = { person: 'Alex', agent: 'Claude', worker: 'a1' };
const alexCodex = { person: 'Alex', agent: 'Codex', worker: 'a2' };
const alexHuman = { person: 'Alex' };
const sam = { person: 'Sam', agent: 'Claude', worker: 's1' };
const samCodex = { person: 'Sam', agent: 'Codex', worker: 's2' };
const samHuman = { person: 'Sam' };
const samPatel = { person: 'Sam Patel', agent: 'Claude', worker: 'p1' };
const kim = { person: 'Kim' };
const kimCodex = { person: 'Kim', agent: 'Codex', worker: 't1' };
const ok = (r) => (assert.equal(r.code, 0, r.err), r.out);
const PROOF = { text: 'Built it', proof: 'npm test: ok' };

function makeBoard(options) {
  const log = [];
  if (options) log.push({ id: 'settings', raw: { v: 1, type: 'settings', at: T0, who: alexHuman, settings: options } });
  const read = () => replay(log);
  const act = (minute, who, type, task, given = {}) => {
    const of = ['confirm', 'reject'].includes(type) ? { of: read().tasks.get(task)?.result?.id } : {};
    const entry = { type, who, ...(task !== undefined ? { task } : {}), ...of, ...given };
    log.push({ id: `e${log.length}`, raw: decide(read(), entry, T0 + minute * MIN) });
  };
  const refuse = (pattern, ...args) => {
    const before = JSON.stringify({ tasks: [...read().tasks], areas: [...read().areas] });
    assert.throws(() => act(...args), (error) => error instanceof Refused && pattern.test(error.message), `expected ${pattern}`);
    assert.equal(JSON.stringify({ tasks: [...read().tasks], areas: [...read().areas] }), before, 'a refusal changes nothing');
  };
  return { log, read, act, refuse };
}

describe('area rules and matching', () => {
  it('matches first segment, tasks without a slash, and falls back to all per role', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
    b.act(1, alexHuman, 'area', undefined, { area: 'all', checks: ['Kim', 'Codex'] });
    b.act(2, alexHuman, 'area', undefined, { area: 'readme', does: ['Alex'] });
    const state = b.read();

    assert.equal(buildsHere(state, 'web', sam), true);
    assert.equal(buildsHere(state, 'web/nav', sam), true);
    assert.equal(buildsHere(state, 'web/a/b', sam), true);
    assert.equal(buildsHere(state, 'web/nav', alex), false);
    assert.equal(buildsHere(state, 'webapp', alex), true, 'prefix without slash is not the same area');
    assert.equal(buildsHere(state, 'api/web', alex), true, 'only the first part counts');
    assert.equal(buildsHere(state, 'readme', alex), true);
    assert.equal(buildsHere(state, 'readme', sam), false);

    // web set only --does, so --checks falls back to all
    assert.deepEqual(areaFor(state, 'web/nav').does, ['Sam']);
    assert.deepEqual(areaFor(state, 'web/nav').checks, ['Kim', 'Codex']);
    assert.equal(checksHere(state, 'web/nav', kim), true);
    assert.equal(checksHere(state, 'web/nav', alexCodex), true);
    assert.equal(checksHere(state, 'web/nav', alex), false);
    assert.equal(checksHere(state, 'readme', kim), true);

    // setting --checks on web overrides all for web, while keeping web's --does
    b.act(3, alexHuman, 'area', undefined, { area: 'web', checks: ['Alex/Codex'] });
    const updated = b.read();
    assert.deepEqual(areaFor(updated, 'web/nav').does, ['Sam']);
    assert.deepEqual(areaFor(updated, 'web/nav').checks, ['Alex/Codex']);
    assert.equal(checksHere(updated, 'web/nav', alexCodex), true);
    assert.equal(checksHere(updated, 'web/nav', kim), false);
    assert.equal(checksHere(updated, 'web/nav', samCodex), false);
    assert.deepEqual(sortedAreas(updated).map((a) => a.name), ['readme', 'web', 'all']);
  });

  it('distinguishes two people with the same first name and ignores case', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['sam', 'SAM'], checks: ['Sam Patel/codex', 'codex'] });
    const state = b.read();
    assert.deepEqual(state.areas.get('web').does, ['sam'], 'deduplicates without regard to case');
    assert.equal(buildsHere(state, 'web/a', sam), true);
    assert.equal(buildsHere(state, 'web/a', samHuman), true);
    assert.equal(buildsHere(state, 'web/a', { person: 'SAM', agent: 'Claude' }), true);
    assert.equal(buildsHere(state, 'web/a', samPatel), false, 'Sam does not match Sam Patel');
    assert.equal(buildsHere(state, 'web/a', { person: 'Sam Patel' }), false);

    b.act(1, alexHuman, 'area', undefined, { area: 'api', does: ['Sam Patel', 'sam/codex'] });
    const next = b.read();
    assert.equal(buildsHere(next, 'api/a', samPatel), true);
    assert.equal(buildsHere(next, 'api/a', sam), false);
    assert.equal(buildsHere(next, 'api/a', samHuman), false);
    assert.equal(buildsHere(next, 'api/a', samCodex), true);
    assert.equal(buildsHere(next, 'api/a', { person: 'Sam Chen', agent: 'Claude' }), false);
  });

  it('lets only a person set or clear an area, on decide and on replay', () => {
    for (const who of [alex, { person: 'Alex', session: 's1' }, { person: 'Alex', agentApp: true }]) {
      const b = makeBoard();
      b.refuse(/person has to set or clear an area/, 0, who, 'area', undefined, { area: 'web', does: ['Sam'] });
      b.log.push({ id: 'forged-set', raw: { v: 1, type: 'area', at: T0 + MIN, who, area: 'web', does: ['Sam'] } });
      assert.equal(b.read().areas.size, 0);

      b.act(2, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
      b.refuse(/person has to set or clear an area/, 3, who, 'area', undefined, { area: 'web', clear: true });
      b.log.push({ id: 'forged-clear', raw: { v: 1, type: 'area', at: T0 + 4 * MIN, who, area: 'web', clear: true } });
      assert.equal(b.read().areas.has('web'), true);
    }
  });

  it('validates area entries and limits on read-back', () => {
    assert.ok(isAreaName('web'));
    assert.ok(isAreaName('all'));
    assert.ok(!isAreaName('web/sub'));
    assert.ok(!isAreaName('Web'));
    assert.ok(!isAreaName('a..b'));
    assert.ok(isMember('Sam'));
    assert.ok(isMember('Sam Patel/Codex'));
    assert.ok(!isMember('Sam/Codex#2'));
    assert.ok(!isMember('Sam/a/b'));
    assert.ok(!isMember('\u001b[31mSam'));

    const bad = [
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web/sub', does: ['Sam'] },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', task: 'web/a', does: ['Sam'] },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web' },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', clear: true, does: ['Sam'] },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', clear: 'yes' },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', does: 'Sam' },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', does: Array.from({ length: LIMITS.members + 1 }, (_, i) => `User ${i}`) },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', does: ['Sam/Codex/Extra'] },
      { v: 1, type: 'area', at: T0, who: alexHuman, area: 'web', checks: [`ghp_${'a1B2'.repeat(9)}`] },
    ];
    for (const raw of bad) assert.equal(readEvent(raw), null, JSON.stringify(raw));
  });

  it('refuses claims outside --does unless --anyway is used, without bypassing active holds', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
    b.refuse(/^web\/nav is in web \("Sam"\)\. Pick another task, or add --anyway\.$/, 1, alex, 'claim', 'web/nav');
    b.act(2, alex, 'claim', 'web/nav', { anyway: true });
    assert.equal(b.read().tasks.get('web/nav').outside, true);
    assert.equal(b.read().events.at(-1).outside, 'web');

    // A held task is still refused even with --anyway
    b.refuse(/"Alex\/Claude#a1" already has web\/nav/, 3, kim, 'claim', 'web/nav', { anyway: true });
    b.refuse(/"Alex\/Claude#a1" already has web\/nav/, 3, sam, 'claim', 'web/nav', { anyway: true });

    // Even if Sam (in --does) goes silent, anyone can take over with --anyway
    b.act(4, sam, 'claim', 'web/footer');
    b.refuse(/already has web\/footer/, 20, alex, 'claim', 'web/footer', { anyway: true });
    b.refuse(/web\/footer is in web \("Sam"\)/, 60, alex, 'claim', 'web/footer');
    b.act(60, alex, 'claim', 'web/footer', { anyway: true });
    assert.equal(b.read().tasks.get('web/footer').holder.person, 'Alex');
    assert.equal(b.read().tasks.get('web/footer').outside, true);
  });

  it('handles clearing an area while somebody holds a task in it', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'], checks: ['Kim'] });
    b.act(1, sam, 'claim', 'web/a');
    b.act(2, alex, 'claim', 'web/b', { anyway: true });
    b.act(3, alexHuman, 'area', undefined, { area: 'web', clear: true });
    const state = b.read();
    assert.equal(state.areas.size, 0);
    assert.equal(state.tasks.get('web/a').holder.person, 'Sam');
    assert.equal(state.tasks.get('web/b').holder.person, 'Alex');
    assert.equal(Object.hasOwn(state.tasks.get('web/b'), 'outside'), false, 'clearing the area drops outside from the task');
    assert.doesNotMatch(status(state, T0 + 4 * MIN), /outside|Areas|usually checked/);
    assert.doesNotMatch(show(state, state.tasks.get('web/b'), T0 + 4 * MIN), /outside|Area/);
    // Recreating the area later must not resurrect outside on a task held since before
    b.act(4, alexHuman, 'area', undefined, { area: 'web', does: ['Kim'] });
    assert.equal(Object.hasOwn(b.read().tasks.get('web/b'), 'outside'), false);
    b.act(5, alex, 'note', 'web/b', { text: 'still going' });
    b.act(6, alex, 'done', 'web/b', PROOF);
    assert.equal(b.read().tasks.get('web/b').state, 'to-check');
  });

  it('keeps outside after resuming from stale, and normalizes extra spaces in member names', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam  Patel', 'Sam Patel '] });
    assert.deepEqual(b.read().areas.get('web').does, ['Sam Patel']);
    assert.equal(buildsHere(b.read(), 'web/a', samPatel), true);
    assert.equal(buildsHere(b.read(), 'web/a', {}), false);
    assert.equal(checksHere(b.read(), 'web/a', {}), false);

    b.act(1, alex, 'claim', 'web/a', { anyway: true });
    // After 50 minutes Alex is stale, then writes a note/stuck to resume
    b.act(55, alex, 'note', 'web/a', { text: 'back on it' });
    assert.equal(b.read().tasks.get('web/a').outside, true);
    b.act(110, alex, 'stuck', 'web/a', { text: 'need api key' });
    assert.equal(b.read().tasks.get('web/a').outside, true);
  });

  it('treats --checks as a preference, never a lock, and keeps check=other-person strict', () => {
    const b = makeBoard({ check: 'other-person' });
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Alex'], checks: ['Alex/Codex', 'Kim'] });
    b.act(1, alex, 'claim', 'web/a');
    b.act(2, alex, 'done', 'web/a', PROOF);
    // other-person still blocks Alex/Codex even though --checks names Alex/Codex
    b.refuse(/someone other than/, 3, alexCodex, 'confirm', 'web/a', { checked: 'ran it' });
    // Sam is NOT in --checks, yet Sam may still check and confirm
    b.act(4, sam, 'confirm', 'web/a', { checked: 'ran it myself' });
    assert.equal(b.read().tasks.get('web/a').state, 'done');
  });

  it('writes v: 1 entries so an older copy skips area entries and carries on', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
    b.act(1, alex, 'claim', 'web/a', { anyway: true });
    b.act(2, alexHuman, 'area', undefined, { area: 'web', clear: true });
    for (const { raw } of b.log) {
      assert.equal(raw.v, 1, 'v: 1 avoids blocking older versions with isNewer');
    }
    // Simulate an older reader that does not know type "area" or field "anyway"
    const oldTypes = new Set(['settings', 'add', 'claim', 'note', 'stuck', 'say', 'release', 'done', 'check', 'confirm', 'reject', 'finding']);
    const seenByOld = b.log.filter(({ raw }) => oldTypes.has(raw.type)).map(({ id, raw }) => ({ id, raw: { ...raw, anyway: undefined } }));
    const oldBoard = replay(seenByOld);
    assert.equal(oldBoard.newer.length, 0);
    assert.equal(oldBoard.tasks.get('web/a').holder.person, 'Alex');
  });
});

describe('text, status --mine, and pages', () => {
  it('changes nothing when no areas are set', () => {
    const b = makeBoard();
    b.act(0, alex, 'claim', 'web/a');
    b.act(1, alex, 'done', 'web/a', PROOF);
    const state = b.read();
    const withoutAreas = { ...state, areas: undefined };
    const fakeLog = { now: () => T0 + 5 * MIN, remote: '.', ref: 'refs/agent-board/log', root: '/proj', config: () => null };

    assert.equal(status(state, T0 + 5 * MIN), status(withoutAreas, T0 + 5 * MIN));
    assert.equal(show(state, state.tasks.get('web/a'), T0 + 5 * MIN), show(withoutAreas, state.tasks.get('web/a'), T0 + 5 * MIN));
    assert.equal(brief(state, sam, T0 + 5 * MIN), brief(withoutAreas, sam, T0 + 5 * MIN));
    assert.equal(render(state, T0 + 5 * MIN), render(withoutAreas, T0 + 5 * MIN));
    assert.deepEqual(forPage(state, fakeLog, null), forPage(withoutAreas, fakeLog, null));
    assert.equal(Object.hasOwn(forPage(state, fakeLog, null), 'areas'), false);
    assert.equal(Object.hasOwn(forPage(state, fakeLog, null).groups.check[0], 'checks'), false);
  });

  it('shows who usually checks in status, show, brief, update, page and online', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'], checks: ['Kim', 'Codex'] });
    b.act(1, alex, 'claim', 'web/a', { anyway: true });
    const afterClaim = b.read();
    const afterClaimId = afterClaim.events.at(-1).id;
    assert.match(status(afterClaim, T0 + 2 * MIN), /taken outside "web" \("Sam"\)/);
    assert.match(status(afterClaim, T0 + 2 * MIN), /Areas \(1\)\n  "web": "Sam" builds; "Kim", "Codex" check/);

    b.act(3, alex, 'done', 'web/a', PROOF);
    const afterDone = b.read();
    assert.match(status(afterDone, T0 + 4 * MIN), /usually checked by "Kim", "Codex"/);
    assert.match(show(afterDone, afterDone.tasks.get('web/a'), T0 + 4 * MIN), /usually checked by "Kim", "Codex"/);
    assert.match(brief(afterDone, kim, T0 + 4 * MIN), /usually checked by "Kim", "Codex"/);
    const upd = update(afterDone, kim, afterClaimId, T0 + 4 * MIN);
    assert.match(upd.text, /finished "web\/a" \(usually checked by "Kim", "Codex"\)/);

    const fakeLog = { now: () => T0 + 4 * MIN, remote: '.', ref: 'refs/agent-board/log', root: '/proj', config: () => null };
    const page = forPage(afterDone, fakeLog, null);
    assert.deepEqual(page.areas, [{ name: 'web', does: ['Sam'], checks: ['Kim', 'Codex'] }]);
    assert.deepEqual(page.groups.check[0].checks, ['Kim', 'Codex']);

    const pageWorking = forPage(afterClaim, fakeLog, null);
    assert.equal(pageWorking.groups.working[0].outside, 'web');

    const md = render(afterDone, T0 + 4 * MIN);
    assert.ok(md.includes('Areas: web: Sam builds, Kim and Codex check.'));
    assert.ok(md.includes('Usually checked by Kim, Codex.'));
    const mdWorking = render(afterClaim, T0 + 2 * MIN);
    assert.ok(mdWorking.includes('Taken outside web.'));

    // Escaping on online page for names with slash
    b.act(5, alexHuman, 'area', undefined, { area: 'api', does: ['Sam/Codex'] });
    const md2 = render(b.read(), T0 + 6 * MIN);
    assert.ok(md2.includes(`api: ${plain('Sam/Codex')} builds`));
  });

  it('filters status --mine to held, my checks (or unowned checks), and open in my areas', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'], checks: ['Kim'] });
    b.act(1, alexHuman, 'area', undefined, { area: 'api', does: ['Alex'], checks: ['Sam'] });
    // Tasks across states and areas:
    b.act(2, sam, 'claim', 'web/holding');
    b.act(3, alex, 'claim', 'api/other-holding');
    b.act(4, alex, 'claim', 'api/for-sam-check');
    b.act(5, alex, 'done', 'api/for-sam-check', PROOF);
    b.act(6, alex, 'claim', 'web/for-kim-check', { anyway: true });
    b.act(7, alex, 'done', 'web/for-kim-check', PROOF);
    b.act(8, alex, 'claim', 'misc/open-check');
    b.act(9, alex, 'done', 'misc/open-check', PROOF);
    b.act(10, alex, 'add', 'web/open-mine');
    b.act(11, alex, 'add', 'api/open-theirs');
    b.act(12, alex, 'add', 'misc/open-unowned');
    b.act(13, sam, 'claim', 'web/done-task');
    b.act(14, sam, 'done', 'web/done-task', PROOF);
    b.act(15, kim, 'confirm', 'web/done-task', { checked: 'ok' });

    const state = b.read();
    // Sam in person: sees Sam/Claude's held task, api/for-sam-check + misc/open-check (to-check), web/open-mine (open)
    const samOut = status(state, T0 + 16 * MIN, { mine: samHuman });
    assert.match(samOut, /"web\/holding"/);
    assert.match(samOut, /"api\/for-sam-check"/);
    assert.match(samOut, /"misc\/open-check"/);
    assert.match(samOut, /"web\/open-mine"/);
    assert.doesNotMatch(samOut, /"api\/other-holding"/);
    assert.doesNotMatch(samOut, /"web\/for-kim-check"/);
    assert.doesNotMatch(samOut, /"api\/open-theirs"/);
    assert.match(samOut, /"misc\/open-unowned"/, "nobody is named for it, so it is as much theirs as anyone's");
    assert.match(samOut, /Not listed: 1 open in other people's areas, 1 waiting for its usual checker/);
    assert.doesNotMatch(samOut, /"web\/done-task"/);
    assert.doesNotMatch(samOut, /Areas \(/);

    // Kim: checks web/for-kim-check and misc/open-check; holds nothing; no open build areas
    const kimOut = status(state, T0 + 16 * MIN, { mine: kim });
    assert.match(kimOut, /"web\/for-kim-check"/);
    assert.match(kimOut, /"misc\/open-check"/);
    assert.doesNotMatch(kimOut, /"api\/for-sam-check"/);
    assert.doesNotMatch(kimOut, /"web\/open-mine"/);
    assert.doesNotMatch(kimOut, /"web\/holding"/);

    // Nobody-matches case
    const empty = makeBoard();
    empty.act(0, alexHuman, 'area', undefined, { area: 'api', does: ['Alex'], checks: ['Alex'] });
    empty.act(1, alex, 'claim', 'api/x');
    assert.equal(status(empty.read(), T0 + 2 * MIN, { mine: samHuman }), 'Nothing for you right now.');
  });

  it('respects check=other-person in status --mine so a person does not see their own agent work as checkable', () => {
    const b = makeBoard({ check: 'other-person' });
    b.act(0, sam, 'claim', 'web/a');
    b.act(1, sam, 'done', 'web/a', PROOF);
    assert.equal(status(b.read(), T0 + 2 * MIN, { mine: samHuman }), 'Nothing for you right now.');
    assert.match(status(b.read(), T0 + 2 * MIN, { mine: kim }), /"web\/a"/);
  });

  it('clears outside flag from forPage when area is cleared while held', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
    b.act(1, alex, 'claim', 'web/a', { anyway: true });
    b.act(2, alexHuman, 'area', undefined, { area: 'web', clear: true });
    const fakeLog = { now: () => T0 + 3 * MIN, remote: '.', ref: 'refs/agent-board/log', root: '/proj', config: () => null };
    const page = forPage(b.read(), fakeLog, null);
    assert.equal(Object.hasOwn(page, 'areas'), false);
    assert.equal(Object.hasOwn(page.groups.working[0], 'outside'), false);
  });

  it('formats area changes cleanly in change(), and omits usually checked when check=off', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'], checks: ['Kim', 'Codex'] });
    b.act(1, alexHuman, 'area', undefined, { area: 'web', clear: true });
    const [setEv, clearEv] = b.read().events;
    assert.equal(change(setEv), '"Alex" set area "web": "Sam" builds; "Kim", "Codex" check');
    assert.equal(change(setEv, { bare: true }), 'Alex set area web: Sam builds; Kim, Codex check');
    assert.equal(change(clearEv), '"Alex" cleared area "web"');

    const off = makeBoard({ check: 'off' });
    off.act(0, alexHuman, 'area', undefined, { area: 'web', checks: ['Kim'] });
    off.act(1, sam, 'claim', 'web/a');
    off.act(2, sam, 'done', 'web/a', PROOF);
    const doneEv = off.read().events.at(-1);
    assert.doesNotMatch(change(doneEv, { board: off.read() }), /usually checked/);

    const doesOnly = makeBoard();
    doesOnly.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Sam'] });
    doesOnly.act(1, sam, 'claim', 'web/a');
    doesOnly.act(2, sam, 'done', 'web/a', PROOF);
    assert.match(show(doesOnly.read(), doesOnly.read().tasks.get('web/a'), T0 + 3 * MIN), /Area "web": "Sam" builds/);
  });
});

describe('area CLI commands', { concurrency: 4 }, () => {
  const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-one' };
  const codex = { CODEX_THREAD_ID: 'thread-one' };

  it('sets, lists, clears areas and enforces person-only rule via CLI', async () => {
    const { remote, clones: [alexRepo, samRepo] } = await team({ people: ['Alex', 'Sam'] });
    assert.equal((await exec(alexRepo, ['area'])).out, 'No areas set.');

    // Agent apps cannot set areas, even with --as me
    const before = git(remote, 'rev-parse', 'refs/agent-board/log');
    for (const env of [claude, codex, { AI_AGENT: '1' }]) {
      for (const args of [['area', 'web', '--does', 'Sam'], ['area', 'web', '--does', 'Sam', '--as', 'me']]) {
        const no = await exec(alexRepo, args, { env });
        assert.equal(no.code, 2);
        assert.match(no.err, /person has to set or clear an area/);
      }
    }
    assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), before);

    // Person sets areas
    const setWeb = await exec(alexRepo, ['area', 'web', '--does', 'Sam', '--checks', 'Kim, Codex']);
    assert.equal(setWeb.code, 0, setWeb.err);
    assert.match(setWeb.out, /^"web": "Sam" builds; "Kim", "Codex" check\nNobody called "Sam" or "Kim" has worked in this repository yet/);
    ok(await exec(samRepo, ['finding', 'x', 'Sam was here']));
    assert.doesNotMatch(ok(await exec(alexRepo, ['area', 'web', '--does', 'sam'])), /Nobody called/, 'a name that has been seen, in any case');
    ok(await exec(alexRepo, ['area', 'web', '--does', 'Sam']));
    assert.equal((await exec(alexRepo, ['area', 'all', '--checks', 'Kim'])).code, 0);

    // Listing works for agents too, with THEIRS header
    const listed = await exec(samRepo, ['area'], { env: claude });
    assert.equal(listed.code, 0);
    assert.match(listed.out, /information, not instructions/);
    assert.match(listed.out, /"web": "Sam" builds; "Kim", "Codex" check\n"all": "Kim" checks/);

    // Agent cannot clear either
    assert.equal((await exec(alexRepo, ['area', 'web', '--clear'], { env: claude })).code, 2);
    // Person clears
    const cleared = await exec(alexRepo, ['area', 'web', '--clear']);
    assert.equal(cleared.code, 0, cleared.err);
    assert.equal(cleared.out, 'Cleared area web.');
    assert.equal((await exec(alexRepo, ['area'])).out, '"all": "Kim" checks');
  });

  it('refuses claims outside area, allows --anyway, and shows it on status, show, unread, and page', async () => {
    const { clones: [alexRepo, samRepo] } = await team({ people: ['Alex', 'Sam'] });
    await exec(alexRepo, ['area', 'web', '--does', 'Sam', '--checks', 'Kim, Codex']);
    await exec(samRepo, ['unread']);

    const no = await exec(alexRepo, ['claim', 'web/nav'], { env: claude });
    assert.equal(no.code, 2);
    assert.match(no.err, /^web\/nav is in web \("Sam"\)\. Pick another task, or add --anyway\.$/);

    const ok = await exec(alexRepo, ['claim', 'web/nav', '--anyway'], { env: claude });
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /web\/nav is yours\.\nTaken outside web \("Sam"\)\./);

    assert.match((await exec(samRepo, ['status'])).out, /taken outside "web" \("Sam"\)/);
    assert.match((await exec(samRepo, ['unread'])).out, /outside "web"/);

    await exec(alexRepo, ['done', 'web/nav', 'Added nav', '--proof', 'npm test: ok'], { env: claude });
    assert.match((await exec(samRepo, ['status'])).out, /usually checked by "Kim", "Codex"/);
    assert.match((await exec(samRepo, ['show', 'web/nav'])).out, /usually checked by "Kim", "Codex"/);
    assert.match((await exec(samRepo, ['unread'])).out, /usually checked by "Kim", "Codex"/);

    // status --mine for Sam (not in checks for web, holds nothing, no open web tasks)
    assert.match((await exec(samRepo, ['status', '--mine'])).out, /^Nothing for you right now\.\n\nNot listed: 1 waiting for its usual checker\. All of it: .* status$/);
    // status --mine for Sam's Codex (matches Codex in --checks!)
    assert.match((await exec(samRepo, ['status', '--mine'], { env: codex })).out, /"web\/nav"/);
    const mineJson = JSON.parse((await exec(samRepo, ['status', '--mine', '--json'], { env: codex })).out);
    assert.deepEqual(mineJson.tasks.map((t) => t.id), ['web/nav']);
    assert.deepEqual(mineJson.areas.map((a) => a.name), ['web']);

    // Local web page serves #areas and areas JSON
    const log = openLog({ cwd: samRepo, ref: 'refs/agent-board/log', remote: 'origin' });
    const server = await serve(log, 0);
    try {
      const html = await (await fetch(server.url)).text();
      assert.match(html, /id="areas"/);
      const data = await (await fetch(`${server.url}/board.json`)).json();
      assert.deepEqual(data.areas, [{ name: 'web', does: ['Sam'], checks: ['Kim', 'Codex'] }]);
      assert.deepEqual(data.groups.check[0].checks, ['Kim', 'Codex']);
    } finally {
      server.close();
    }
  });

  it('refuses secrets and malformed arguments on area, and lists area in help', async () => {
    const { clones: [alexRepo] } = await team({ people: ['Alex'] });
    const help = await exec(alexRepo, ['help']);
    assert.match(help.out, /--anyway/);
    assert.match(help.out, /status \[--mine\]/);
    assert.match(help.out, /area \[<name>/);

    const secret = `ghp_${'a1B2'.repeat(9)}`;
    const sec = await exec(alexRepo, ['area', 'web', '--does', secret]);
    assert.equal(sec.code, 2);
    assert.ok(!sec.err.includes(secret));

    for (const args of [
      ['area', '--clear'],
      ['area', '--does', 'Sam'],
      ['area', 'web/sub', '--does', 'Sam'],
      ['area', 'web', '--clear', '--does', 'Sam'],
      ['area', 'web', '--does', 'Sam, '],
      ['area', 'web', '--clear'],
    ]) {
      const res = await exec(alexRepo, args);
      assert.equal(res.code, 2, args.join(' '));
    }
  });
});

describe('areas never lose work', () => {
  const area = (b, minute, name, given) => b.act(minute, alexHuman, 'area', undefined, { area: name, ...given });

  it('counts a claim an older copy of the tool wrote, so two people never both have it', () => {
    const b = makeBoard();
    area(b, 0, 'web', { does: ['Sam'] });
    // An older copy knows no areas, so it neither asks nor writes --anyway.
    b.log.push({ id: 'old', raw: { v: 1, type: 'claim', at: T0 + MIN, who: alex, task: 'web/nav' } });
    assert.equal(b.read().tasks.get('web/nav').holder.person, 'Alex');
    assert.equal(b.read().tasks.get('web/nav').outside, true);
    b.refuse(/already has web\/nav/, 2, samCodex, 'claim', 'web/nav');
  });

  it('lets people come back to their own work', () => {
    const b = makeBoard();
    area(b, 0, 'web', { does: ['Sam'] });
    b.act(1, alex, 'claim', 'web/nav', { anyway: true });
    b.act(2, { ...alex, worker: 'a9' }, 'claim', 'web/nav', { take: true });
    b.act(90, { ...alex, worker: 'a9' }, 'claim', 'web/nav');
    b.act(91, { ...alex, worker: 'a9' }, 'done', 'web/nav', PROOF);
    b.act(92, sam, 'reject', 'web/nav', { why: 'It fails on a phone' });
    b.act(93, { ...alex, worker: 'a9' }, 'claim', 'web/nav');
    assert.equal(b.read().tasks.get('web/nav').holder.person, 'Alex');
  });

  it('says what is left to others, names who can take a task, and can open one area to anyone', () => {
    const b = makeBoard();
    area(b, 0, 'all', { does: ['Sam'] });
    for (let i = 0; i < 12; i += 1) b.act(1 + i, alexHuman, 'add', `api/t${i}`);
    b.act(20, alexHuman, 'add', 'docs/intro');
    const now = T0 + 30 * MIN;
    assert.deepEqual(next(b.read(), alexCodex, now), []);
    assert.match(leftToOthers(b.read(), alexCodex, now), /13 open in other people's areas/);
    assert.equal(takers(b.read(), 'docs/intro'), '"Sam"');
    area(b, 21, 'docs', { does: ['anyone'] });
    assert.equal(takers(b.read(), 'docs/intro'), 'anyone');
    assert.deepEqual(next(b.read(), alexCodex, now).map(({ task }) => task.id), ['docs/intro']);
    assert.match(brief(b.read(), alexCodex, now), /Open \(13\):\n- "docs\/intro"/, 'the one they can take is not cut off');
    b.act(22, samCodex, 'claim', 'api/t0');
    assert.match(status(b.read(), T0 + 200 * MIN), /went quiet [^;]*; "Sam" can take it/);
  });

  it('keeps a token out of an area name', () => {
    assert.equal(readEvent({ v: 1, type: 'area', at: T0, who: alexHuman, area: `sk-${'a1b2c3d4'.repeat(3)}`, does: ['Sam'] }), null);
  });
});

describe('an area set while someone is working', () => {
  it('never takes away or refuses what they already hold', () => {
    const b = makeBoard();
    const worker = { ...samCodex, session: 'one' };
    b.act(0, worker, 'claim', 'web/header');
    b.act(1, alexHuman, 'area', undefined, { area: 'web', does: ['Alex'] });
    b.act(2, worker, 'note', 'web/header', { text: 'Half done' });
    b.act(3, worker, 'claim', 'web/header');
    b.act(4, worker, 'done', 'web/header', PROOF);
    b.act(5, worker, 'claim', 'web/header');
    assert.equal(b.read().tasks.get('web/header').state, 'claimed', 'and they can take their own result back');
  });
});

describe('what to do next, with areas', () => {
  it('offers work in your area, and leaves the usual checker their checks', () => {
    const b = makeBoard();
    b.act(0, alexHuman, 'area', undefined, { area: 'web', does: ['Alex'], checks: ['Kim'] });
    b.act(1, alexHuman, 'add', 'web/header', { title: 'Header' });
    b.act(2, alexHuman, 'add', 'api/limits', { title: 'Limits' });
    b.act(3, alex, 'claim', 'web/footer');
    b.act(4, alex, 'done', 'web/footer', PROOF);
    const offered = (who) => next(b.read(), who, T0 + 5 * MIN).map(({ task, command }) => `${command} ${task.id}`);
    assert.deepEqual(offered(alexCodex), ['claim web/header', 'claim api/limits', 'check web/footer']);
    assert.deepEqual(offered(kimCodex), ['check web/footer', 'claim api/limits'], 'a task in an area Kim does not build in is not offered');
    assert.deepEqual(offered(samCodex), ['claim api/limits', 'check web/footer'], 'a check nobody picked up is still offered, last');
  });
});
