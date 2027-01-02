import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { request } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { stepsOf } from '../tool/home-guide.mjs';
import { wayOf, worth } from '../tool/home-minis.mjs';
import { crewFor, headline, numberOf, movesOf, needsOf, placed, runWith, sortWaiting, tasksOf, teamOf, titleOf, wallOf } from '../tool/home-view.mjs';
import { home, serveHome, slow } from '../tool/home.mjs';
import { forPage } from '../tool/page.mjs';
import { replay } from '../tool/rules.mjs';
import { openLog } from '../tool/git.mjs';
import { exec, repo, team } from './helpers.mjs';

const MIN = 60_000;
const T0 = Date.parse('2027-01-01T09:00:00Z');
const RUN = [{ command: 'npm test', code: 0 }];
function boardOf(lines, minute) {
  const results = {};
  const log = lines.map(([at, name, type, task, rest = {}], i) => {
    const [person, agent, worker = '1'] = name.split(/[/#]/);
    const id = `e${String(i).padStart(4, '0')}`;
    const of = ['check', 'confirm', 'reject'].includes(type) ? { of: results[task] } : {};
    if (type === 'done') results[task] = id;
    return { id, raw: { v: 1, at: T0 + at * MIN, type, who: { person, agent, worker }, task, ...of, ...rest } };
  });
  return forPage(replay(log), null, null, { repo: 'shop', now: T0 + minute * MIN });
}
const RUNS = [
  [0, 'Sam/Claude', 'claim', 'api/12-cart', { title: 'Do GitHub issue 12: cart total (#12)' }],
  [1, 'Sam/Codex', 'claim', 'web/search', { title: 'Search' }],
  [2, 'Sam/Claude', 'done', 'api/12-cart', { text: 'It adds up', ran: RUN }],
  [3, 'Sam/Grok', 'check', 'api/12-cart'],
  [4, 'Sam/Grok', 'reject', 'api/12-cart', { why: 'Wrong with tax', ran: [{ command: 'npm test', code: 1 }] }],
  [5, 'Sam/Claude', 'claim', 'api/12-cart'],
  [6, 'Sam/Codex', 'stuck', 'web/search', { text: 'Which words count?' }],
  [7, 'Sam/Claude', 'done', 'api/12-cart', { text: 'With tax now', ran: RUN }],
  [8, 'Sam/Grok', 'check', 'api/12-cart'],
  [9, 'Sam/Grok', 'confirm', 'api/12-cart', { checked: 'Same total', ran: RUN }],
];
const at = (n, minute = n + 1) => tasksOf(boardOf(RUNS.slice(0, n), minute));
const cart = (list) => list.find((t) => t.id === 'api/12-cart');

describe('what the page says about the board', () => {
  it('has each task in one place, and follows it there and back', () => {
    assert.deepEqual([1, 3, 4, 5, 6, 8, 9, 10].map((n) => cart(at(n)).is), ['build', 'wait', 'check', 'next', 'fix', 'wait', 'check', 'done']);
    assert.equal(cart(at(4)).who.app, 'Grok', 'a task that is checked is with its checker');
    assert.equal(cart(at(10)).by.app, 'Claude');
    assert.equal(cart(at(10)).checker.app, 'Grok');
  });
  it('knows a task by its number, and says its title once', () => {
    assert.equal(numberOf({ id: 'api/12-cart', title: '' }), '12');
    assert.equal(numberOf({ id: 'web/review-2041', title: '' }), '2041');
    assert.equal(numberOf({ id: 'web/search', title: 'Search' }), null);
    assert.equal(titleOf({ id: 'api/12-cart', title: 'Do GitHub issue 12: cart total (#12)' }), 'Cart total');
    assert.equal(titleOf({ id: 'web/2040-menu-notes', title: 'web/2040-menu-notes' }), 'Menu notes');
  });
  it('moves something only when it changed hands', () => {
    assert.deepEqual(movesOf(at(4), at(4)), []);
    assert.deepEqual(movesOf(at(3), at(4)).map((m) => [m.id, m.to, m.who]), [['api/12-cart', 'check', 'sam/grok']]);
    assert.equal(movesOf(at(5), at(6))[0].back, true);
    assert.equal(movesOf(at(9), at(10))[0].wall, true);
    assert.equal(movesOf(at(6), at(7))[0].up, true);
  });
  it('has someone walk only when one agent brought something to another, and says who and why', () => {
    const walk = (n) => movesOf(at(n - 1), at(n)).map((m) => m.walk).find(Boolean);
    const [to, back, wall] = [walk(4), walk(5), walk(10)];
    assert.deepEqual([to.kind, to.from.app, to.to.app], ['check', 'Claude', 'Grok']);
    assert.deepEqual([back.kind, back.from.app, back.to.app], ['back', 'Grok', 'Claude']);
    assert.match(back.why, /^Sent back: \S/);
    assert.deepEqual([wall.kind, wall.from.app, wall.made.app], ['wall', 'Grok', 'Claude']);
    for (const n of [2, 3, 6, 7, 8]) assert.equal(walk(n), undefined, 'a claim, a question or a finished task is carried to nobody yet');
    assert.equal(movesOf(at(3), at(4), T0 + 60 * MIN)[0].walk, undefined, 'what happened while nobody looked is not played as if it were now');
  });
  it('leaves what came back with who built it, until someone takes it up', () => {
    const stands = (n, now) => teamOf(at(n), { person: 'Sam', apps: [{ app: 'Claude', state: 'here' }], now }).find((one) => one.app === 'Claude');
    const came = stands(5, T0 + 6 * MIN);
    assert.deepEqual([came.cards.map((t) => t.id), came.mood, came.says], [['api/12-cart'], 'free', 'Free'], 'it has the card, and is free all the same');
    assert.equal(stands(6, T0 + 7 * MIN).mood, 'fix');
  });
  it("keeps a teammate's agent for a minute after it handed its work over, so that it can be seen doing so", () => {
    const lines = [[0, 'Ana/Claude', 'claim', 'web/menu', { title: 'Menu' }], [1, 'Ana/Claude', 'done', 'web/menu', { text: 'Done', ran: RUN }], [2, 'Sam/Codex', 'check', 'web/menu']];
    const there = (now) => teamOf(tasksOf(boardOf(lines, now)), { person: 'Sam', now: T0 + now * MIN }).some((one) => one.person === 'Ana');
    assert.equal(there(2.5), true);
    assert.equal(there(4), false);
  });
  it('shows one character for each session on the board, and none for anything else', () => {
    const claim = (n, who) => [n, who, 'claim', `web/${n}`, { title: `Task ${n}` }];
    const crew = (now, ...list) => teamOf(tasksOf(boardOf(list, now)), { person: 'Sam', apps: [{ app: 'Codex', state: 'here' }], chats: { Codex: { main: 9, helpers: 4 } }, now: T0 + now * MIN }).find((one) => one.app === 'Codex');
    const three = crew(5, claim(0, 'Sam/Codex#fast1'), claim(1, 'Sam/Codex#fast2'), claim(2, 'Sam/Codex#fast2'), claim(3, 'Sam/Codex#fast4'));
    assert.deepEqual(three.sessions.map((one) => one.label).sort(), ['sam/codex#fast1', 'sam/codex#fast2', 'sam/codex#fast4'], 'two tasks of one session are one character, and chats add none');
    assert.equal(three.says, '3 sessions building');
    const quiet = crew(90, claim(0, 'Sam/Codex#fast1'));
    assert.deepEqual(quiet.sessions, [], 'one that was not heard from is not drawn at work');
  });
  it('walks along the lines and through the gaps, and never over a box', () => {
    const wall = { t: 600, x: 60 };
    const boxes = [0, 1, 2, 3].map((n) => ({ l: n * 260, r: n * 260 + 242, t: 240, b: 560, x: n * 260 + 40 }));
    const inside = ([x, y]) => boxes.some((b) => x > b.l + 5 && x < b.r - 5 && y > b.t && y < b.b);
    const steps = (way) => way.slice(1).flatMap(([x2, y2], i) => { const [x1, y1] = way[i]; return Array.from({ length: 200 }, (_, n) => [x1 + (x2 - x1) * n / 199, y1 + (y2 - y1) * n / 199]); });
    for (const a of boxes) {
      for (const b of boxes) assert.ok(!steps(wayOf('check', a, b, { width: 1022 })).some(inside));
      assert.ok(!steps(wayOf('wall', a, wall, { width: 1022 })).some(inside));
      assert.ok(steps(wayOf('check', a, { ...a, t: 700 }, { thin: true })).every(([x]) => x === 10), 'on a phone they keep to the left');
    }
    assert.ok(wayOf('wall', boxes[3], wall, { width: 1022 }).every(([x]) => x < 1022));
  });
  it('walks what matters first when much happens at once, and leaves the rest calm', () => {
    const moves = ['check', 'check', 'wall', 'back', null].map((kind, id) => ({ id, walk: kind && { kind } }));
    assert.deepEqual(worth(moves, 3).map((m) => m.id), [3, 2, 0]);
    assert.deepEqual(worth(moves, 0), []);
    assert.deepEqual(worth(moves, -2), []);
  });
  it('asks for a person only for what is written down, never for silence', () => {
    assert.deepEqual(needsOf(at(7), 'Sam', [], T0 + 8 * MIN).map((one) => one.kind), ['ask']);
    assert.deepEqual(needsOf(at(7), 'Sam', [], T0 + 8 * MIN, [{ name: 'cents', text: 'Prices are in cents' }]).map((one) => one.kind), ['ask', 'decide'], 'a decision waits for a yes');
    assert.deepEqual(needsOf(at(7), 'Ana', [], T0 + 8 * MIN), [], 'a question is for the one whose agent asks');
    const late = at(1, 300);
    assert.ok(late[0].quiet > 4 * 60 * MIN);
    assert.deepEqual(needsOf(late, 'Sam', [], T0 + 300 * MIN), []);
    assert.deepEqual(needsOf(at(3, 90), 'Sam', [], T0 + 90 * MIN).map((one) => one.kind), ['check']);
  });
  it('shows an agent that has nothing as free, and a question before everything else', () => {
    const team = teamOf(at(7), { person: 'Sam', apps: [{ app: 'Antigravity', state: 'here' }, { app: 'DeepSeek', state: 'needs-key' }], chats: { Claude: { main: 1, helpers: 3 } }, now: T0 + 8 * MIN });
    assert.deepEqual(team.map((one) => [one.app, one.mood]), [['Codex', 'ask'], ['Claude', 'fix'], ['Antigravity', 'free']]);
    assert.equal(team[1].helpers, 3);
    assert.deepEqual(placed(team).map((one) => one.app), ['Claude', 'Codex', 'Antigravity'], 'each keeps its place, whatever it does');
  });
  it('puts what came up this week before what has been lying there', () => {
    const now = T0 + 20 * 24 * 60 * MIN;
    const { now: fresh, older } = sortWaiting([{ number: 1, at: T0 }, { number: 2, at: now - MIN }, { number: 3, at: now }], now);
    assert.deepEqual([fresh.map((w) => w.number), older.map((w) => w.number)], [[3, 2], [1]]);
  });
  it('knows a person whatever the capitals, and never calls a quiet agent free', () => {
    assert.deepEqual(needsOf(at(7), 'sAM', [], T0 + 8 * MIN).map((one) => one.kind), ['ask']);
    const [one] = teamOf(at(1, 300), { person: 'SAM', now: T0 + 300 * MIN }).filter((agent) => agent.mine);
    assert.deepEqual([one.mine, one.mood, one.says], [true, 'quiet', 'Went quiet']);
  });
  it('knows an app whatever the capitals, and counts a silent agent apart', () => {
    const board = boardOf([[0, 'Sam/codex', 'claim', 'web/search', { title: 'Search' }]], 40);
    const team = teamOf(tasksOf(board), { person: 'Sam', apps: [{ app: 'Codex', state: 'here' }, { app: 'Grok', state: 'here' }], now: board.now });
    assert.deepEqual(team.map((one) => [one.app, one.mood]), [['Codex', 'quiet'], ['Grok', 'free']]);
    assert.equal(headline(team), '1 free, 1 went quiet');
    assert.equal(headline(team.slice(0, 1)), '1 went quiet');
    assert.equal(headline([]), 'No agents found');
  });
  it('suggests the fast crew for many tasks, and keeps to what was chosen', () => {
    assert.deepEqual([crewFor(null, 1), crewFor(null, 4), crewFor(null, 5), crewFor('normal', 20), crewFor('fast', 1), crewFor('odd')], ['normal', 'normal', 'fast', 'normal', 'fast', 'normal']);
    assert.match(runWith('fast'), /^After my yes, .*board\.mjs crew --fast --tasks /);
    assert.doesNotMatch(runWith('normal'), /--fast/);
  });
  it('makes one thing of a pile of reviews, and keeps what is broken apart', () => {
    const one = (number, kind) => ({ number, kind, at: T0, text: `${kind} ${number}` });
    assert.deepEqual(needsOf([], 'Sam', [one(1, 'review'), one(2, 'review')], T0).map((n) => n.id), ['review-2', 'review-1']);
    const many = needsOf([], 'Sam', [one(1, 'review'), one(2, 'review'), one(3, 'conflict'), one(4, 'review')], T0);
    assert.deepEqual(many.map((n) => n.id), ['conflict-3', 'reviews']);
    assert.match(many[1].title, /^3 finished changes/);
  });
  it('keeps the wall by day', () => assert.deepEqual(wallOf(at(10)).map((day) => day.list.map((t) => t.id)), [['api/12-cart']]));
});

describe('the page for one person', () => {
  let page;
  const asked = [];
  const call = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const { port } = new URL(page.url);
    request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let text = ''; res.on('data', (part) => { text += part; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text })); }).on('error', reject).end();
  });
  before(async () => {
    const { clones } = repo();
    const log = openLog({ cwd: clones[0], ref: 'refs/agent-board/log', remote: 'origin' });
    page = await serveHome(log, 0, { count: { look: () => ({ usage: null, counting: { done: 1, of: 2 } }), logs: () => [] }, apps: () => [{ app: 'Claude', state: 'here' }], hub: async (part) => { asked.push(part); return { part }; }, left: async ({ only }) => { asked.push(`left ${only}`); if (only === 'claude') await new Promise((resolve) => setTimeout(resolve, 200)); return { at: 1, apps: [{ app: only }] }; } });
  });
  after(() => page?.close());

  it('serves itself and lets nothing else in', async () => {
    const first = await call('/');
    assert.equal(first.status, 200);
    assert.match(first.headers['content-security-policy'], /script-src 'self'/);
    for (const url of ['/home.css', '/home-browser.mjs', '/home-view.mjs', '/home-minis.mjs', '/home-guide.mjs', '/logos.mjs', '/simple', '/browser.mjs']) assert.equal((await call(url)).status, 200, url);
    for (const url of ['/usage.mjs', '/home.mjs', '/../package.json', '/board.mjs']) assert.notEqual((await call(url)).status, 200, url);
    assert.notEqual((await call('/', { method: 'POST' })).status, 200);
    assert.notEqual((await call('/home.json', { headers: { host: 'evil.example' } })).status, 200, 'another name for this computer gets nothing');
    const from = (site, mode) => ({ headers: { 'sec-fetch-site': site, 'sec-fetch-mode': mode } });
    for (const [url, how] of [['/limits.json', from('cross-site', 'no-cors')], ['/limits.json', from('cross-site', 'navigate')], ['/home.json', from('same-site', 'cors')]]) assert.equal((await call(url, how)).status, 403, 'another website sets nothing off');
    assert.equal((await call('/', from('cross-site', 'navigate'))).status, 200, 'a link to the page works');
    assert.ok(!asked.some((one) => one.startsWith('left')));
  });
  it('gives the board at once, and GitHub when it has answered', async () => {
    const data = JSON.parse((await call('/home.json')).text);
    assert.equal(data.stats.counting.of, 2);
    assert.ok(data.person);
    assert.equal(JSON.parse((await call('/github.json')).text).reading, true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(JSON.parse((await call('/github.json')).text), { issues: { part: 'issues' }, news: { part: 'news' }, reading: false });
    assert.deepEqual(asked, ['issues', 'news'], 'asked once, not for every look');
  });
  it('shows the last screen at once after a restart, says from when it is, and lets nothing old pass for new', async () => {
    const { clones: [dir] } = await team();
    assert.equal((await exec(dir, ['claim', 'api/limits', '--title', 'Limit logins'], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
    const at = () => openLog({ cwd: dir, ref: 'refs/agent-board/log', remote: '.' });
    const made = Date.now() - 60_000;
    const options = { count: { look: () => ({ usage: { at: 1 } }), logs: () => [] }, apps: () => [{ app: 'Codex', state: 'here' }], left: () => null, fetching: () => null };
    const see = async (page, url) => JSON.parse((await page(url))[2]);
    const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
    const first = home(at(), { ...options, hub: async (part) => ({ part, at: part === 'issues' ? new Date(made).toISOString() : made + 5 }) });
    assert.equal((await see(first, '/first.json')).saved, undefined, 'nothing was kept yet');
    await see(first, '/home.json');
    await see(first, '/github.json');
    await wait(); // whoever looked may have left by now: it's kept all the same
    const kept = JSON.parse(readFileSync(path.join(dir, '.git/agent-board/page'), 'utf8'));
    assert.deepEqual([kept.page.saved, Object.keys(kept.hub).sort()], [undefined, ['issues', 'news']]);

    let asked = 0;
    let answers;
    const again = home(at(), { ...options, fetching: () => new Promise((done) => { answers = done; }), count: { look: () => ({ usage: null, counting: {} }), logs: () => [] }, apps: () => new Promise(() => {}), hub: async () => { asked += 1; return { problem: 'GitHub could not be asked.' }; } });
    const old = await see(again, '/first.json');
    assert.deepEqual([old.saved, old.hub.issues.saved, old.hub.news.saved, old.hub.news.failed], [kept.at, made, made + 5, undefined]);
    assert.deepEqual([old.groups.working[0].id, old.hub.news.part, old.agents[0].app, old.stats.usage.at, Object.keys(old.chats).length, asked], ['api/limits', 'news', 'Codex', 1, 0, 0]);
    const now = await see(again, '/home.json');
    assert.deepEqual([now.saved, now.agents[0].app, now.stats.usage.at], [kept.at, 'Codex', 1], 'read here, but not confirmed by the place where the board is kept');
    assert.equal((await see(again, '/first.json')).saved, kept.at, 'also when the page is loaded again');
    answers({ problem: "The board couldn't be read from origin: fatal: '/x/shop.git' does not appear to be a git repository. Check that this works, then try again: git fetch origin" });
    assert.equal((await see(again, '/github.json')).reading, true);
    await wait();
    const late = await see(again, '/home.json');
    assert.equal(late.saved, undefined);
    assert.match(late.problem, /^The board can't be reached just now\./, "not git's own words");
    assert.equal(JSON.parse(readFileSync(path.join(dir, '.git/agent-board/page'), 'utf8')).at, kept.at, 'an old copy is not kept as if it were new');
    const hub = await see(again, '/github.json');
    assert.deepEqual([hub.reading, hub.news.part, hub.news.saved, hub.news.failed, asked], [false, 'news', made + 5, 'GitHub could not be asked.', 2], 'what was known is better than nothing, and it says that it is old');
    for (const broken of ['{}', '[]', '{"hub":{}}', '{"at":1,"page":{"groups":null}}', '{"at"']) {
      writeFileSync(path.join(dir, '.git/agent-board/page'), broken);
      const page = home(at(), { ...options, hub: async () => null });
      assert.equal((await see(page, '/first.json')).groups.working.length, 1, broken);
    }
  });
  it('asks the apps what is left only when someone looks at that, and once', async () => {
    const names = async () => { const { apps, asking } = JSON.parse((await call('/limits.json')).text); return [apps.map((one) => one.app).join(), asking]; };
    assert.ok(!asked.some((one) => one.startsWith('left')), 'the other pages start nothing');
    assert.deepEqual(await names(), ['', true], 'the first look never waits');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(await names(), ['codex,grok,copilot,agy', true], 'a slow one holds up nobody');
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.deepEqual(await names(), ['claude,codex,grok,copilot,agy', false]);
    assert.equal(asked.filter((one) => one === 'left claude').length, 1);
  });
  it('never builds markup from words', () => {
    for (const file of ['home-browser.mjs', 'home-minis.mjs', 'home-guide.mjs']) assert.doesNotMatch(readFileSync(new URL(`../tool/${file}`, import.meta.url), 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  });
  it('hides nothing at the end of a long list', () => {
    const source = readFileSync(new URL('../tool/home-browser.mjs', import.meta.url), 'utf8');
    assert.match(source, /S\.more \? list : list\.slice\(0, 15\)/);
    assert.match(source, /^ {4}days\.map\(/m, 'the wall goes back to the first day');
  });
  it('keeps the last answer when a later one fails', async () => {
    let n = 0;
    const get = slow(() => { n += 1; if (n > 1) throw new Error('no'); return { n }; }, 0);
    assert.equal(get(), null);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(get(), { n: 1 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(get(), { n: 1 });
  });
  it('answers from what is here while the network is slow', async () => {
    const { clones } = repo();
    await exec(clones[0], ['init']);
    await exec(clones[0], ['claim', 'api/1-slow', '--title', 'A task']);
    const log = openLog({ cwd: clones[0], ref: 'refs/agent-board/log', remote: 'origin' });
    const stuck = await serveHome(log, 0, { count: { look: () => ({}), logs: () => [] }, apps: () => [], hub: async () => ({}), fetching: () => new Promise(() => {}) });
    try {
      for (const file of ['home.json', 'board.json']) {
        const got = await fetch(`${stuck.url}/${file}`, { signal: AbortSignal.timeout(5_000) });
        assert.match(await got.text(), /1-slow/, `${file}, which the simple page reads too`);
      }
    } finally { stuck.close(); }
  });
});

describe('your own picture', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-board-me-'));
  const env = { XDG_CONFIG_HOME: path.join(dir, 'config') };
  const at = (name, bytes) => { const file = path.join(dir, name); writeFileSync(file, bytes); return file; };
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(20)]);
  let cwd;
  before(async () => { cwd = repo().clones[0]; await exec(cwd, ['init']); });
  it('keeps a copy outside the project, and serves it', async () => {
    const said = await exec(cwd, ['page', '--me', at('me and you.png', png)], { env });
    assert.deepEqual([said.code, existsSync(path.join(env.XDG_CONFIG_HOME, 'agent-board/me'))], [0, true], said.err);
    const was = process.env.XDG_CONFIG_HOME;
    Object.assign(process.env, env);
    const log = openLog({ cwd, ref: 'refs/agent-board/log', remote: 'origin' });
    const own = await serveHome(log, 0, { count: { look: () => ({}), logs: () => [] }, apps: () => [], hub: async () => ({}), fetching: async () => ({}) });
    try {
      const got = await fetch(`${own.url}/me?1`);
      assert.deepEqual([got.status, got.headers.get('content-type').split(';')[0], Buffer.from(await got.arrayBuffer()).equals(png)], [200, 'image/png', true]);
      assert.equal(typeof (await (await fetch(`${own.url}/home.json`)).json()).picture, 'number');
      assert.equal((await exec(dir, ['page', '--all', '--me', 'none'], { env })).code, 0, 'from anywhere, as it is for all projects');
      assert.equal((await fetch(`${own.url}/me`)).status, 404);
      assert.equal((await (await fetch(`${own.url}/home.json`)).json()).picture, null);
    } finally { own.close(); if (was === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = was; }
  });
  it('takes nothing that only calls itself a picture', async () => {
    for (const file of [at('page.png', '<html><script>1</script>'), at('draw.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'), dir, path.join(dir, 'gone.png')]) {
      const said = await exec(cwd, ['page', '--me', file], { env });
      assert.notEqual(said.code, 0, file);
      assert.match(said.err, /picture/);
    }
    assert.equal(existsSync(path.join(env.XDG_CONFIG_HOME, 'agent-board/me')), false);
  });
});

/** What someone pastes in from anywhere, everywhere the board takes words. */
const MESS = '**Bold** and `code` in [a link](https://example.com/x), see <!-- x --> ~~old~~';
describe('words with marks in them', () => {
  it('reach no page with a mark left, and keep what was run as it was', () => {
    const ran = [{ command: 'node t.mjs --grep "**/*.ts"', code: 0 }];
    const board = boardOf([
      [0, 'Sam/Claude', 'claim', 'web/a', { title: `feat(web)!: ${MESS}` }],
      [1, 'Sam/Claude', 'done', 'web/a', { text: MESS, next: MESS, ran }],
      [2, 'Sam/Grok', 'check', 'web/a'],
      [3, 'Sam/Grok', 'reject', 'web/a', { why: MESS, ran: [{ command: 'x', code: 1 }] }],
      [4, 'Sam/Codex', 'claim', 'web/b', { title: MESS }],
      [5, 'Sam/Codex', 'stuck', 'web/b', { text: MESS }],
    ], 6);
    const all = JSON.stringify(board, (key, value) => (key === 'ran' || key === 'command' ? undefined : value));
    assert.match(all, /Bold and code in a link/);
    assert.doesNotMatch(all, /\*\*Bold|`code|\]\(http|~~old|feat\(web\)/);
    const code = boardOf([[0, 'Sam/Claude', 'claim', 'web/a'], [1, 'Sam/Claude', 'note', 'web/a', { text: 'Set `__DEV__`, the glob `*a*`, `<b>x</b>` and `cart:lock:42`' }]], 2);
    assert.equal(code.events[0].text, 'Set __DEV__, the glob *a*, <b>x</b> and cart:lock:42', 'once is enough: a second time would take signs that were meant');
    assert.ok(JSON.stringify(board).includes('**/*.ts'), 'a command is never changed');
  });
});

describe('the first task in the guide', () => {
  const HERE = [{ app: 'Claude', state: 'here' }, { app: 'Grok', state: 'none' }];
  const ticks = (n, agents = HERE) => stepsOf(tasksOf(boardOf(RUNS.slice(0, n), 10)), agents).map((one) => one.done);
  it('ticks a step off only once the board says it happened', () => {
    assert.deepEqual(ticks(0), [true, false, false, false]);
    assert.deepEqual(ticks(1), [true, true, false, false]);
    assert.deepEqual(ticks(3), [true, true, true, false]);
    assert.deepEqual(ticks(10), [true, true, true, true]);
  });
  it('names only the agents that are here, and says so while it still looks', () => {
    assert.match(stepsOf([], HERE)[0].say, /: Claude\. The first time/);
    assert.equal(stepsOf([], undefined)[0].done, false);
    assert.match(stepsOf([], undefined)[0].say, /Looking/);
    assert.match(stepsOf([], [])[0].say, /One is enough/);
  });
});
