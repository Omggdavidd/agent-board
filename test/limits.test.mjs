// What each app says about its own limits. Every log and answer here is made up.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { claudeSaid, codexSaid, grokSaid, limit, limits, momentOf, named, run } from '../tool/limits.mjs';
import { limitsNow, roomSays } from '../tool/home-view.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = new Date(2027, 0, 2, 12, 0).getTime();
const codexLine = (at, used, { id = 'codex', resets = NOW + 2 * DAY, minutes = 10_080, second = null } = {}) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: { limit_id: id, primary: { used_percent: used, window_minutes: minutes, resets_at: resets / 1000 }, secondary: second } } });

it('a pace says when it runs out, or that it lasts', () => {
  // five of seven days have passed
  const at = (used) => limit({ name: 'Week', used, resets: NOW + 2 * DAY, lasts: 7 * DAY }, NOW);
  assert.deepEqual([at(50).left, at(50).fine, at(50).out], [50, true, null]);
  const fast = at(90);
  assert.equal(fast.fine, false);
  assert.equal(Math.round((fast.out - NOW) / HOUR), 13, '90% in five days leaves 10% for about 13 hours');
  assert.equal(at(100).left, 0);
  assert.equal(at(100).out, null, 'it has run out already');
  const early = limit({ name: 'Week', used: 5, resets: NOW + 7 * DAY - HOUR, lasts: 7 * DAY }, NOW);
  assert.deepEqual([early.out, early.fine], [null, null], 'the first hour of a week says nothing');
  const over = limit({ name: 'Week', used: 80, resets: NOW - HOUR, lasts: 7 * DAY }, NOW);
  assert.deepEqual([over.left, over.resets, over.anew], [100, null, true], 'what was seen before it was reset no longer holds');
  assert.equal(limit({ name: 'Week', used: 0, resets: null, lasts: 7 * DAY }, NOW).anew, undefined, 'nothing was reset here');
  assert.equal(at(99.6).left, 1, 'a little is not nothing');
  assert.equal(limit({ name: '5 hours', used: 100, resets: null, lasts: 5 * HOUR }, NOW, NOW - 6 * HOUR).anew, true, 'its whole length has passed since');
  const old = limit({ name: 'Week', used: 80, resets: NOW + 3 * DAY, lasts: 7 * DAY }, NOW, NOW - 2 * DAY);
  assert.deepEqual([old.left, old.out, old.fine], [20, null, null], 'a pace from two days ago says nothing about now');
});

it('Codex: the last line counts, and a model with a limit of its own does not', () => {
  const text = [`{"cut off`, codexLine(NOW - 3 * HOUR, 20), codexLine(NOW - HOUR, 40, { second: { used_percent: 10, window_minutes: 300, resets_at: (NOW + HOUR) / 1000 } }), codexLine(NOW - 60_000, 99, { id: 'other_model' }), '{"timestamp":"x","rate_limits" broken', ''].join('\n');
  const said = codexSaid(text, NOW);
  assert.equal(said.at, NOW - HOUR);
  assert.deepEqual(said.limits.map((one) => [one.name, one.left]), [['Week', 60], ['5 hours', 90]]);
  assert.equal(codexSaid('{"type":"event_msg"}\n', NOW), null);
  assert.deepEqual([60, 300, 1440, 10_079, 10_080, 20_160].map(named), ['1 hour', '5 hours', '1 day', 'Week', 'Week', '14 days']);
});

it('Claude Code: what it prints for /usage', () => {
  const text = 'You are using your subscription\n\nCurrent session: 12% used · resets 3:59pm (America/Toronto)\nCurrent week (all models): 51% used · day 3 of 7 · resets Jan 6 at 7am (America/Toronto)\nCurrent week (Big one): 0% used · resets Jan 6 at 7am (America/Toronto)\nCurrent week (Small one): 30% used · resets Jan 6 at 7am (America/Toronto)\n\n  69%  Run fewer sessions at once';
  const said = claudeSaid(text, NOW, NOW, 'America/Toronto');
  assert.deepEqual(said.limits.map((one) => [one.name, one.left]), [['5 hours', 88], ['Week', 49], ['Week, Small one', 70]]);
  assert.equal(said.limits[0].resets, new Date(2027, 0, 2, 15, 59).getTime());
  assert.equal(said.limits[1].resets, new Date(2027, 0, 6, 7, 0).getTime());
  assert.equal(claudeSaid(text, NOW, NOW, 'Europe/Paris').limits[1].resets, null, 'a time in another zone is left out, not guessed');
  assert.match(claudeSaid('Something else', NOW).problem, /did not say/);
});

it('a moment without a year is the next one', () => {
  const late = new Date(2026, 11, 30, 22, 0).getTime();
  assert.equal(momentOf('Jan 2 at 7am', late), new Date(2027, 0, 2, 7, 0).getTime());
  assert.equal(momentOf('1:30am', late), new Date(2026, 11, 31, 1, 30).getTime());
  assert.equal(momentOf('12am', late), new Date(2026, 11, 31, 0, 0).getTime());
  assert.equal(momentOf('soon', late), null);
  assert.equal(momentOf('Jan 2, 2027 at 7am', late), new Date(2027, 0, 2, 7, 0).getTime());
  assert.equal(momentOf('Feb 29 at 7am', new Date(2028, 1, 25).getTime()), new Date(2028, 1, 29, 7, 0).getTime());
});

it('Grok: its own JSON, or that it says it only inside the app', () => {
  const said = grokSaid(JSON.stringify({ status: 'ok', plan: 'Pro', period: 'weekly', usedPercent: 42.5, resetsAt: new Date(NOW + DAY).toISOString() }), NOW);
  assert.deepEqual(said.limits.map((one) => [one.name, one.left, one.resets]), [['Week', 58, NOW + DAY]]);
  assert.match(grokSaid('', NOW).problem, /inside the app/);
  assert.match(grokSaid('{"status":"managedByTeam"}', NOW).problem, /inside the app/);
});

it('only the apps that are here are asked, with fixed commands, and a late answer keeps the last one', async () => {
  const logs = mkdtempSync(path.join(tmpdir(), 'limits-'));
  try {
    const day = path.join(logs, '2027', '01', '02');
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, 'a.jsonl'), `${codexLine(NOW - 2 * HOUR, 30)}\n`);
    writeFileSync(path.join(day, 'b.jsonl'), `${codexLine(NOW - 3 * HOUR, 25)}\n`);
    // a chat that began long ago, and was taken up again an hour ago
    for (let n = 10; n < 22; n += 1) mkdirSync(path.join(logs, '2026', '12', String(n)), { recursive: true });
    mkdirSync(path.join(logs, '2026', '08', '27'), { recursive: true });
    writeFileSync(path.join(logs, '2026', '08', '27', 'c.jsonl'), `${codexLine(NOW - HOUR, 35)}\n`);
    const asked = [];
    const known = new Map();
    let answer = 'Current week (all models): 51% used';
    let version = '2.1.346 (Claude Code)';
    const options = { has: (bin) => ['claude', 'codex', 'agy'].includes(bin), ask: async (bin, args) => { asked.push([bin, ...args].join(' ')); return args[0] === '--version' ? version : answer; }, now: () => NOW, logs, known };
    const first = await limits(options);
    assert.deepEqual(first.apps.map((one) => [one.app, one.limits?.[0].left ?? null]), [['Claude', 49], ['Codex', 65], ['Antigravity', null]]);
    assert.deepEqual(asked, ['claude --version', 'claude -p /usage --model none --no-session-persistence --strict-mcp-config --setting-sources project']);
    answer = null;
    assert.equal((await limits(options)).apps[0].limits[0].left, 49);
    assert.match((await limits({ ...options, known: new Map() })).apps[0].problem, /too long/);
    answer = undefined;
    assert.match((await limits({ ...options, known: new Map() })).apps[0].problem, /could not be started/);
    const before_ = new Map();
    answer = 'Current week (all models): 51% used';
    assert.equal((await limits({ ...options, known: before_ })).apps[0].limits[0].left, 49);
    version = null;
    assert.equal((await limits({ ...options, known: before_ })).apps[0].limits[0].left, 49, 'a version that came too late is no old version');
    assert.match((await limits({ ...options, known: new Map() })).apps[0].problem, /too long/);
    for (const [old, fine] of [['2.1.100', false], ['2.1.345', false], ['2.1.346', true], ['2.2.0', true], ['3.0.0', true], ['1.9.999', false], ['', false]]) {
      version = old;
      asked.length = 0;
      await limits({ ...options, only: 'claude' });
      assert.equal(asked.length, fine ? 2 : 1, `${old}: an old one is asked nothing but its version`);
    }
  } finally { rmSync(logs, { recursive: true, force: true }); }
});

it('what was kept is worked out again, so a limit that has reset since is not called empty', async () => {
  const known = new Map();
  let text = `Current session: 100% used · resets 1pm (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
  let now = NOW;
  const ask = async (_bin, args) => (args[0] === '--version' ? '2.1.400' : text);
  const look = async () => (await limits({ only: 'claude', has: () => true, ask, now: () => now, known })).apps[0];
  assert.equal((await look()).limits[0].left, 0);
  text = null;
  now = NOW + 30 * 60_000;
  assert.deepEqual([(await look()).limits[0].left, (await look()).at], [0, NOW]);
  now = NOW + 3 * HOUR;
  assert.deepEqual([(await look()).limits[0].left, (await look()).limits[0].resets], [100, null]);
});

describe('an app that hangs', { skip: process.platform === 'win32' }, () => {
  let dir;
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'limits-'));
    writeFileSync(path.join(dir, 'slow'), `#!/bin/sh\necho $$ > '${dir}/pids'\nsleep 97 &\necho $! >> '${dir}/pids'\nwait\n`, { mode: 0o755 });
  });
  after(() => rmSync(dir, { recursive: true, force: true }));
  const pids = () => (existsSync(path.join(dir, 'pids')) ? readFileSync(path.join(dir, 'pids'), 'utf8').trim().split('\n').filter(Boolean) : []);
  const alive = () => pids().filter((pid) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } });
  const until = async (true_) => { for (let n = 0; n < 400; n += 1) { if (true_()) return true; await new Promise((resolve) => setTimeout(resolve, 50)); } return false; };
  it('is ended with all it started, in time', async () => {
    assert.equal(await run(path.join(dir, 'slow'), [], 1_500), null);
    assert.ok(await until(() => !alive().length), 'nothing goes on');
    assert.equal(process.listenerCount('SIGTERM'), 0);
    assert.equal(await run(path.join(dir, 'not-there'), [], 1_000), undefined);
  });
  it('does not outlive the page', async () => {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      rmSync(path.join(dir, 'pids'), { force: true });
      const code = `import(${JSON.stringify(new URL('../tool/limits.mjs', import.meta.url).href)}).then((m) => m.run(${JSON.stringify(path.join(dir, 'slow'))}, [], 60000))`;
      const page = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' });
      const gone = new Promise((resolve) => page.once('close', (_code, why) => resolve(why)));
      assert.ok(await until(() => pids().length === 2));
      page.kill(signal);
      assert.equal(await gone, signal);
      assert.ok(await until(() => !alive().length), signal);
    }
  });
});

it('the first line is about the whole app, and its last limit to reset', () => {
  const long = (ms) => `${Math.round(ms / HOUR)} h`;
  const one = (name, left, hours, own = null) => ({ name, left, resets: hours === null ? null : NOW + hours * HOUR, own });
  const says = (apps, asking = false) => roomSays(limitsNow(apps.map(([app, ...list]) => ({ app, limits: list })), NOW), NOW, asking, long);
  assert.equal(says([['Claude', one('5 hours', 0, 3), one('Week', 0, 91)], ['Codex', one('Week', 72, 80)]]), 'Claude is out, and back in 91 h. Codex has the most room: 72% left.');
  assert.equal(says([['Claude', one('Week', 60, 91), one('Week, Big', 0, 91, 'Big')], ['Codex', one('Week', 50, 80)]]), 'Claude has no Big left. Claude has the most room: 60% left.');
  assert.equal(says([['Claude', one('5 hours', 0, null)]]), 'Claude is out.');
  assert.equal(says([['Claude', one('5 hours', 0, -1), one('Week', 40, 20)]]), 'Claude has 40% left.', 'it was reset while the page was open');
  const [{ limits: [late] }] = limitsNow([{ app: 'Claude', at: NOW, limits: [{ name: 'Week', left: 10, resets: NOW + 9 * HOUR, out: NOW - HOUR, fine: false }] }], NOW);
  assert.deepEqual([late.left, late.out], [10, null], 'it did not run out when we thought it would');
  assert.equal(roomSays([{ app: 'Copilot', problem: 'x' }], NOW, true, long), 'Asking your agents…');
  assert.equal(roomSays([{ app: 'Copilot', problem: 'x' }], NOW, false, long), 'None of your agents says how much is left.');
});

it('zones with two names, and clocks that go forward', () => {
  const ask = (tz, code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `import * as m from ${JSON.stringify(new URL('../tool/limits.mjs', import.meta.url).href)}; console.log(JSON.stringify(${code}))`], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }));
  for (const name of ['Asia/Kolkata', 'Asia/Calcutta']) assert.ok(ask('Asia/Kolkata', `m.claudeSaid('Current week (all models): 51% used · resets Jan 6 at 7am (${name})', ${NOW})`).limits[0].resets, name);
  assert.equal(new Date(ask('America/Toronto', "m.momentOf('Mar 17 at 2:30am', new Date(2027, 2, 14, 12).getTime())")).toISOString(), '2027-03-17T06:30:00.000Z');
});

it('a month of Grok is as long as that month', () => {
  // 7 of February's 28 days have passed, and a bit more than a quarter is gone. With 30 days it would seem to last.
  const now = new Date(2027, 1, 8).getTime();
  const [one] = grokSaid(JSON.stringify({ status: 'ok', period: 'monthly', usedPercent: 26, resetsAt: new Date(2027, 2, 1).toISOString() }), now).limits;
  assert.deepEqual([one.name, one.fine], ['Month', false]);
});
