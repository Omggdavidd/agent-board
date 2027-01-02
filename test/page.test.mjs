import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plain, render } from '../tool/online.mjs';
import { asset, forPage, serve } from '../tool/page.mjs';
import { replay } from '../tool/rules.mjs';

const MIN = 60_000;
const T0 = Date.parse('2026-12-29T09:00:00Z');
const { fetch: ask } = globalThis; // the page in a browser below puts its own in place
const RUN = [{ command: 'npm test', code: 0 }];

/** A board from short lines: [minute, 'Sam/Claude', type, task or null, the rest]. */
function boardOf(lines) {
  const log = [];
  const results = {};
  for (const [minute, name, type, task, rest = {}] of lines) {
    const [person, agent] = name.split('/');
    const id = `e${String(log.length).padStart(4, '0')}`;
    log.push({ id, raw: { v: 1, at: T0 + minute * MIN, type, who: { person, ...(agent ? { agent, worker: '1' } : {}) }, ...(task ? { task } : {}), ...(['check', 'confirm', 'reject'].includes(type) ? { of: results[task] } : {}), ...rest } });
    if (type === 'done') results[task] = id;
  }
  const board = replay(log);
  assert.equal(board.events.length, lines.length, 'every line of the test counts');
  return board;
}
const send = (board, minute, problem = null) => forPage(board, null, problem, { repo: 'shop', now: T0 + minute * MIN });

const TEAM = [
  [0, 'Sam', 'area', null, { area: 'api', does: ['Sam', 'Ana'], checks: ['Kim'] }],
  [0, 'Sam', 'area', null, { area: 'all', checks: ['Noor'] }],
  [1, 'Ana/Codex', 'finding', null, { name: 'cache-by-user', state: 'untested', kind: 'decision', text: 'Prices can be cached' }],
  [2, 'Ana/Codex', 'finding', null, { name: 'cart-cached', state: 'checked', text: 'The total comes from there', from: ['cache-by-user'] }],
  [3, 'Ana/Codex', 'finding', null, { name: 'cart-fast', state: 'untested', text: 'So it is fast', from: ['cart-cached'] }],
  [4, 'Sam/Claude', 'claim', 'api/cart', { title: 'Cart total' }],
  [5, 'Sam/Claude', 'done', 'api/cart', { text: 'Reads the cache', ran: RUN, built: ['cart-cached'], tried: 'Counting each time', next: 'Do the same for tax' }],
  [6, 'Kim/Codex', 'confirm', 'api/cart', { checked: 'Same total here', ran: RUN }],
  [7, 'Kim/Claude', 'finding', null, { name: 'cache-by-user', state: 'dead', text: 'Two people see each other' }],
  [8, 'Kim/Grok', 'claim', 'web/search'],
  [9, 'Ana/Claude', 'claim', 'docs/setup'],
  [10, 'Ana/Claude', 'stuck', 'docs/setup', { text: 'Which Node?' }],
  [10, 'Sam', 'add', 'readme', { title: 'In no area' }],
];

/* Just enough of a browser to run the page's own script. Text goes in as text, and there's no way to give it markup. */
class Node {
  constructor(tag, attributes = {}) {
    Object.assign(this, { tag, attributes, childNodes: [], parentNode: null, dataset: {}, style: { setProperty() {} }, className: '', heard: {}, title: '', value: '', open: false, hidden: false });
  }
  get textContent() { return this.childNodes.map((node) => (typeof node === 'string' ? node : node.textContent)).join(''); }
  set textContent(text) { this.childNodes = text === '' ? [] : [text]; }
  get children() { return this.childNodes.filter((node) => node instanceof Node); }
  get firstChild() { return this.childNodes[0]; }
  get lastChild() { return this.childNodes.at(-1); }
  get classList() { return { toggle: (name, on) => { const all = this.className.split(' ').filter((one) => one && one !== name); this.className = [...all, ...(on ? [name] : [])].join(' '); }, add: (name) => this.classList.toggle(name, true), remove: (name) => this.classList.toggle(name, false) }; }
  append(...parts) { for (const part of parts) { if (part instanceof Node) { part.parentNode?.drop(part); part.parentNode = this; } this.childNodes.push(part instanceof Node ? part : String(part)); } }
  drop(node) { this.childNodes = this.childNodes.filter((one) => one !== node); }
  replaceChildren(...parts) { for (const node of this.children) node.parentNode = null; this.childNodes = []; this.append(...parts); }
  setAttribute(name, value) { if (name === 'class') this.className = value; else this.attributes[name] = String(value); }
  addEventListener(name, act) { this.heard[name] = act; }
  contains(node) { return !!node && (node === this || this.contains(node.parentNode)); }
  focus() { page.document.activeElement = this; }
  all() { return this.children.flatMap((node) => [node, ...node.all()]); }
  is(part) {
    return [...part.matchAll(/([#.]?)([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, sign, name, key, value]) => {
      if (key === 'open') return this.open;
      if (key) return key.startsWith('data-') && (value === undefined ? key.slice(5) in this.dataset : this.dataset[key.slice(5)] === value);
      return sign === '#' ? (this.id ?? this.attributes.id) === name : sign === '.' ? this.className.split(' ').includes(name) : this.tag === name;
    });
  }
  querySelectorAll(selector) {
    return this.all().filter((node) => selector.split(', ').some((one) => {
      const parts = one.match(/(?:\[[^\]]*\]|[^\s[])+/g);
      if (!node.is(parts.pop())) return false;
      for (let up = node.parentNode; up && parts.length; up = up.parentNode) if (up.is(parts.at(-1))) parts.pop();
      return !parts.length;
    }));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}
let page;
let count = 0;
/** Opens the page on what `forPage` sent, at an address. `again` is the next refresh. */
async function open(data, hash = '') {
  const [, html] = asset('/');
  const root = new Node('html');
  let at = root;
  for (const [, close, tag, rest, text] of html.matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>|([^<]+)/g)) {
    if (text) at.append(text);
    else if (close) at = at.parentNode;
    else {
      const node = new Node(tag, Object.fromEntries([...rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(([, key, value]) => [key, value ?? ''])));
      Object.assign(node, { hidden: 'hidden' in node.attributes, className: node.attributes.class ?? '' });
      at.append(node);
      if (!['meta', 'link', 'input'].includes(tag)) at = node;
    }
  }
  const heard = {};
  let refresh;
  const location = { at: hash, pathname: '/', get hash() { return this.at; }, set hash(to) { this.at = to && `#${to.replace(/^#/, '')}`; } };
  page = { root, now: data, location, heard, find: (selector) => root.querySelector(selector), text: (selector) => root.querySelector(selector).textContent, async again(next) { this.now = next; await refresh(); } };
  page.document = { body: root.querySelector('body'), activeElement: null, hidden: false, getElementById: (id) => root.querySelector(`#${id}`), createElement: (tag) => new Node(tag), createElementNS: (_, tag) => new Node(tag), querySelectorAll: (s) => root.querySelectorAll(s), querySelector: (s) => root.querySelector(s), addEventListener() {} };
  Object.assign(globalThis, { document: page.document, location, history: { pushState: () => (location.hash = '') }, CSS: { escape: (text) => text }, addEventListener: (name, act) => (heard[name] = act), setInterval: (act) => (refresh = act), fetch: async () => ({ json: async () => JSON.parse(JSON.stringify(page.now)) }) });
  await import(`../tool/browser.mjs?${(count += 1)}`);
  return page;
}
const press = (node) => node.heard.click();
const area = (p, name) => p.root.querySelectorAll('#places tbody button').find((node) => node.textContent === name);
const cells = (row) => row.children.map((cell) => cell.textContent);
const titles = (p) => p.root.querySelectorAll('#work .title').map((node) => node.textContent);

// One page at a time: the script finds its document in the globals.
describe('the page in a browser', { concurrency: 1 }, () => {
  it('has every part its script looks for, and no style or script of its own that the policy would stop', () => {
    const [, html] = asset('/');
    for (const [, id] of asset('/browser.mjs')[1].matchAll(/\$\('(\w+)'\)/g)) assert.match(html, new RegExp(`id="${id}"`), id);
    assert.doesNotMatch(html, / style=|<style| on\w+=/);
  });

  it('shows how each area stands, and narrows the tasks to one and back', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    assert.deepEqual(p.root.querySelectorAll('#places tbody tr').map(cells), [
      ['api', 'Sam and Ana build, Kim checks', '0', '0', '0', '1 of 1'],
      ['docs', 'Noor checks', '1', '0', '0', '0 of 1'],
      ['web', 'Noor checks', '0', '0', '1', '0 of 1'],
      ['No area', 'Noor checks', '0', '0', '0', '0 of 1'],
    ]);
    assert.deepEqual(titles(p), ['docs/setup', 'web/search', 'In no area', 'Cart total']);
    press(area(p, 'web'));
    assert.equal(p.location.hash, '#area=web');
    assert.deepEqual(titles(p), ['web/search']);
    assert.equal(p.text('#only'), 'Showing only web');
    assert.equal(area(p, 'web').attributes['aria-pressed'], 'true');
    press(p.find('#whole'));
    assert.equal(p.location.hash, '');
    assert.equal(titles(p).length, 4);
    assert.equal(p.document.activeElement, area(p, 'web'), 'the keyboard goes back to where it was');
    press(area(p, 'No area'));
    assert.deepEqual(titles(p), ['In no area']);
  });

  it('says why a phone shrinks a page that was taken a picture of', async () => {
    const data = send(boardOf(TEAM), 12);
    const one = { width: 390, changed: 0, before: null, after: null, why: null, sideways: null };
    data.groups.done[0].pictures = { at: 1, rows: [{ ...one, name: 'fresh', small: 980 }, { ...one, name: 'old', small: 980, asBefore: true }, { ...one, name: 'asks', small: 780, lined: true }] };
    const said = (await open(data)).text('.pictures');
    assert.match(said, /fresh at 390 wide[^]*no <meta name="viewport"[^>]*> in its head, so a phone shows it 980 wide, very small/);
    assert.match(said, /asks at 390 wide[^]*Its viewport line makes a phone lay it out 780 wide/);
    assert.match(said, /Looks the same: old at 390$/);
  });

  it('keeps the area over a refresh, takes it from the address, and ignores one that is not there', async () => {
    const lines = [...TEAM, [11, 'Sam', 'add', 'web/new']];
    const p = await open(send(boardOf(TEAM), 12), '#area=web');
    assert.deepEqual(titles(p), ['web/search']);
    await p.again(send(boardOf(lines), 13));
    assert.deepEqual(titles(p), ['web/search', 'web/new']);
    p.location.hash = '#area=visit-evil';
    p.heard.hashchange();
    assert.equal(titles(p).length, 5);
    assert.doesNotMatch(p.root.textContent, /evil/, 'an address someone sent cannot put words on the page');
  });

  it('does not make a table of one area', async () => {
    const p = await open(send(boardOf([TEAM[0], [1, 'Sam/Claude', 'claim', 'api/a']]), 2));
    assert.equal(p.find('#areas').hidden, true);
    assert.equal(p.text('#who'), 'api: Sam and Ana build, Kim checks');
    assert.equal(p.find('#team').hidden, true, 'nor of people with nothing finished');
  });

  it('shows the busiest areas first when there are many, and all of them when asked', async () => {
    const many = Array.from({ length: 30 }, (_, i) => [i, 'Sam', 'add', `area${String(i).padStart(2, '0')}/x`]);
    const p = await open(send(boardOf([...many, [31, 'Sam/Claude', 'claim', 'area27/y'], [31, 'Ana/Codex', 'claim', 'area28/y'], [32, 'Ana/Codex', 'stuck', 'area28/y', { text: 'Help' }]]), 33));
    const names = () => p.root.querySelectorAll('#places tbody button').map((node) => node.textContent);
    assert.equal(names().length, 8);
    assert.deepEqual(names().slice(-2), ['area27', 'area28'], 'in their usual order');
    press(p.find('#places .all'));
    assert.equal(names().length, 30);
    assert.equal(p.text('#places .all'), 'Show fewer');
  });

  it('says how long until others may take a task, without building its row again', async () => {
    const board = boardOf(TEAM);
    const p = await open(send(board, 13));
    const node = p.find('#working .free');
    assert.equal(node.textContent, 'Reserved, 40 min left');
    assert.equal(node.querySelector('i').style.width, `${(40 / 45) * 100}%`);
    await p.again(send(board, 23));
    assert.equal(p.find('#working .free'), node);
    assert.equal(node.textContent, 'Reserved, 30 min left');
  });

  it('leaves every part alone when nothing on it changed, and keeps an open row open', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    const row = p.find('#working details');
    row.open = true;
    row.querySelector('summary').focus();
    const before = ['#places table', '#findings ul', '#people table', '#events ol'].map((s) => p.find(s));
    await p.again(send(boardOf(TEAM), 13));
    assert.deepEqual(['#places table', '#findings ul', '#people table', '#events ol'].map((s) => p.find(s) === before.shift()), [true, true, true, true]);
    await p.again(send(boardOf([...TEAM, [14, 'Kim/Grok', 'note', 'web/search', { text: 'Halfway' }]]), 15));
    assert.notEqual(p.find('#working details'), row);
    assert.equal(p.find('#working details').open, true);
    assert.equal(p.document.activeElement, p.find('#working details summary'));
  });

  it('shows what finished work was built on, who helped, and the dead end under it', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    const done = p.text('#done');
    for (const said of ['Built on cart-cached', 'Tried Counting each time', 'Next Do the same for tax', 'Helped by Ana (found something it uses)', 'Look again cache-by-user turned out wrong', 'Built on a dead end: cache-by-user']) assert.ok(done.includes(said), said);
  });

  it('flags a task whose dead end was linked from the other side, and does not call talk a call for help', () => {
    const board = boardOf([
      [0, 'Ana', 'claim', 'api/x', { title: 'X' }],
      [1, 'Ana', 'done', 'api/x', { text: 'Did it', proof: 'Saw it' }],
      [2, 'Kim', 'finding', null, { name: 'old-idea', state: 'dead', text: 'Wrong', leads: ['api/x'] }],
      [3, 'Kim', 'say', 'api/x', { text: 'Nice' }],
    ]);
    const sent = send(board, 4);
    assert.deepEqual(sent.groups.check[0].dead, ['old-idea']);
    assert.equal(sent.events[0].kind, 'other');
  });

  it('does not promise a wait for a claim from a wrong clock', async () => {
    const board = boardOf([[0, 'Ana', 'claim', 'a'], [9000, 'Sam', 'claim', 'b']]);
    const p = await open(send(board, 1));
    const [, ahead] = p.root.querySelectorAll('#working details');
    assert.match(ahead.textContent, /Written with a wrong clock, so --take takes it/);
    assert.doesNotMatch(ahead.textContent, /Reserved|just now/);
    assert.match(p.find('#working details').textContent, /Reserved, 44 min left/);
    assert.match(render(board, T0 + MIN), /Sam since [^\n]*\. Written with a wrong clock, so \\-\\-take takes it\./);
  });

  it('says what a test and a rejection showed, and once', async () => {
    const claimed = (task, minute) => [minute, 'Ana/Codex', 'claim', task];
    const did = (task, minute) => [minute, 'Ana/Codex', 'done', task, { text: 'x', proof: 'Ran npm test && node --test a.test.mjs', ran: [...RUN, { command: 'node --test a.test.mjs', code: 0, before: 1 }] }];
    const back = [5, 'Kim/Claude', 'reject', 'b', { why: 'It loses a row', ran: [...RUN, { command: 'node rows.mjs', code: 3 }] }];
    const p = await open(send(boardOf([claimed('a', 1), did('a', 2), claimed('b', 3), did('b', 4), back]), 9));
    assert.match(p.find('#check details').textContent, /Ran npm test \(passed\)Failed before, passes now: node --test a\.test\.mjs$/);
    assert.match(p.find('#open details').textContent, /It loses a rowShown by: node rows\.mjsRan npm test \(passed\)/);
  });

  it('gives the real reason in the line of a task, and why nothing was run further in', async () => {
    const why = `Not run: ${'it is how it looks, '.repeat(20)}\nIt loses a row`;
    const p = await open(send(boardOf([[1, 'Ana/Codex', 'claim', 'a'], [2, 'Ana/Codex', 'done', 'a', { text: 'x', proof: 'y' }], [3, 'Kim/Claude', 'reject', 'a', { why, ran: [] }]]), 9));
    assert.equal(p.find('#open .hint').textContent, 'It loses a row');
    assert.match(p.find('#open .more').textContent, /Not run: it is how it looks/);
  });

  it('counts the dead ends it has no room for', async () => {
    const chain = Array.from({ length: 30 }, (_, i) => [i, 'Sam', 'finding', null, { name: `d${i}`, state: 'dead', text: 'x', ...(i ? { from: [`d${i - 1}`] } : {}) }]);
    const work = (task, built) => [[40, 'Sam', 'claim', task], [41, 'Sam', 'done', task, { text: 'x', proof: 'y', built }]];
    const p = await open(send(boardOf([...chain, ...work('long', ['d29']), ...work('short', ['d4']), [50, 'Sam', 'finding', null, { name: 'far', state: 'checked', text: 'x', from: ['long'] }]]), 60));
    const [long, short] = p.root.querySelectorAll('#check details').map((node) => node.textContent);
    assert.match(long, /Built on a dead end: d29 and at least 19 more/);
    assert.match(long, /d29, d28, d27 and at least 17 more turned out wrong/);
    assert.match(short, /Built on a dead end: d4 and 4 more[^]*d4, d3, d2 and 2 more turned out wrong/);
    assert.match(p.find('#findings').textContent, /Dead ends further down: d29 and at least 19 more/);
  });

  it('says what a finding rests on, and what a dead one takes along', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    const [dead, far, near] = p.root.querySelectorAll('#findings li');
    assert.equal(dead.className, 'dead');
    assert.match(dead.textContent, /^cache-by-user decision, dead end.*Look again at cart-cached, built on it/);
    assert.match(far.textContent, /Rests on cart-cachedA dead end further down: cache-by-user/);
    assert.match(near.textContent, /^cart-cached checked.*Rests on cache-by-user, a dead end/);
  });

  it('stays usable with many findings', async () => {
    const p = await open(send(boardOf(Array.from({ length: 40 }, (_, i) => [i, 'Sam/Claude', 'finding', null, { name: `find-${i}`, state: 'checked', kind: i % 2 ? 'schema' : 'decision', text: `Number ${i}` }])), 50));
    const names = () => p.root.querySelectorAll('#findings li').map((li) => li.querySelector('b').textContent);
    assert.equal(names().length, 6);
    p.find('#look').value = 'schema 7';
    p.find('#look').heard.input();
    assert.deepEqual(names(), ['find-37', 'find-27', 'find-17', 'find-7']);
    p.find('#look').value = 'nothing like it';
    p.find('#look').heard.input();
    assert.equal(p.text('#findings'), 'No finding has those words.');
    p.find('#look').value = '';
    p.find('#look').heard.input();
    press(p.find('#findings .all'));
    assert.equal(names().length, 40);
    assert.equal(p.document.activeElement.querySelector('b').textContent, 'find-33', 'the keyboard goes on from the first new one');
  });

  it('shows the tokens before anything was checked', async () => {
    const p = await open(send(boardOf([[1, 'Ana/Codex', 'claim', 'a'], [2, 'Ana/Codex', 'note', 'a', { text: 'x', used: [{ task: 'a', app: 'Codex', in: 4000, cached: 5, out: 1200 }] }], [3, 'Ana/Grok', 'claim', 'b'], [4, 'Ana/Grok', 'note', 'b', { text: 'x', used: [{ task: 'b', app: 'Grok', more: true, in: 0, cached: 0, out: 0 }] }]]), 5));
    assert.equal(p.find('#team').hidden, false);
    assert.equal(p.find('#people .who'), null);
    assert.deepEqual(p.root.querySelectorAll('#people .apps tbody tr').map(cells), [['Ana/Codex', '4k', '1.2k'], ['Ana/Grok', 'not yet', '']]);
  });

  it('lists people by name, not by how much they did', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    assert.deepEqual(p.root.querySelectorAll('#people .who tbody tr').map(cells), [['Ana', '0', '1', '0', '0'], ['Kim', '0', '0', '1', '0'], ['Sam', '1', '0', '0', '0']]);
    assert.deepEqual(p.root.querySelectorAll('#people .apps tbody tr').map(cells), [['Claude', '1 of 1']]);
  });

  it('narrows what happened', async () => {
    const p = await open(send(boardOf(TEAM), 12));
    const did = () => p.root.querySelectorAll('#events li .line').map((node) => node.textContent.trim());
    assert.equal(did().length, 8);
    p.find('#kind').value = 'help';
    p.find('#kind').heard.change();
    assert.deepEqual(did(), ['Ana is stuck on docs/setup']);
  });

  it('says it when nothing is there, and when the board is gone', async () => {
    const p = await open(send(boardOf([]), 1));
    assert.match(p.text('#work'), /Ask an agent to start something/);
    assert.deepEqual(['areas', 'found', 'team', 'happened'].filter((id) => !p.find(`#${id}`).hidden), []);
    await p.again(send(null, 2, 'There is no board.'));
    assert.equal(p.text('#sum'), 'There is no board.');
  });
});

describe("the team's page on GitHub", () => {
  const text = render(boardOf(TEAM), T0 + 12 * MIN);
  it('has areas and people as tables', () => {
    for (const line of ['| Area | Builds | Checks | Done | Under way | Waiting | Needs someone |', '| api | Sam, Ana | Kim | 1 |  |  |  |', '| docs |  | Noor |  |  |  | 1 |', '| web |  | Noor |  | 1 |  |  |', '| Everywhere else |  | Noor |  |  |  |  |', '| Ana |  | 1 |  |  |', '| Sam | 1 |  |  |  |', 'Right the first time: Claude 1 of 1.']) assert.ok(text.includes(line), line);
  });

  it('says what findings rest on, and draws it', () => {
    assert.ok(text.includes(`**${plain('cart-cached')}** (checked, ${plain('Ana/Codex#1')}): The total comes from there<br>Rests on ${plain('cache-by-user')}. **Careful:** ${plain('cache-by-user')} is a dead end.`));
    assert.ok(text.includes(`Rests on ${plain('cart-cached')}. **Careful:** ${plain('cache-by-user')}, further down, is a dead end.`));
    assert.ok(text.includes(`**Look again:** ${plain('cache-by-user')}, further down, is a dead end.`));
    assert.match(text, /<details><summary>What rests on what, as a drawing<\/summary>\n\n```mermaid\nflowchart LR\n[\s\S]*:::dead[\s\S]*\n```\n\n<\/details>/);
  });

  it('has what was tried on the way, and warns about a dead end linked from either side', () => {
    const board = boardOf([
      [0, 'Ana', 'claim', 'api/x'],
      [1, 'Ana', 'done', 'api/x', { text: 'Did it', proof: 'Saw it', tried: 'Slow path failed', next: 'Add metrics' }],
      [2, 'Kim', 'confirm', 'api/x', { checked: 'Ran it' }],
      [3, 'Kim', 'finding', null, { name: 'cache', state: 'dead', text: 'Wrong', leads: ['api/x'] }],
    ]);
    const said = render(board, T0 + 4 * MIN);
    assert.match(said, /\*\*Proof:\*\* Saw it<br>\*\*Tried:\*\* Slow path failed<br>\*\*Next:\*\* Add metrics/);
    assert.match(said, /\*\*Look again:\*\* cache is a dead end\./);
  });

  it('leaves out what a small board has no use for', () => {
    const small = render(boardOf([[0, 'Sam/Claude', 'claim', 'fix']]), T0 + MIN);
    assert.doesNotMatch(small, /\| Area|## People|mermaid/);
  });

  it('keeps every name inside its cell, and stays a size GitHub will show', () => {
    const names = Array.from({ length: 20 }, (_, i) => `${'Long name '.repeat(3)}${i}`);
    const lines = [];
    for (let i = 0; i < 60; i += 1) lines.push([i, 'Sam', 'area', null, { area: `area-${i}`, does: names, checks: names }]);
    for (let i = 0; i < 80; i += 1) lines.push([i + 60, 'Sam/Claude', 'finding', null, { name: `find-${i}`, state: 'dead', text: '*'.repeat(2000), from: Array.from({ length: Math.min(i, 20) }, (_, j) => `find-${i - j - 1}`) }]);
    const big = render(boardOf(lines), T0 + 200 * MIN);
    assert.ok(Buffer.byteLength(big) < 300_000, String(Buffer.byteLength(big)));
    assert.match(big, /and 30 more areas/);
    assert.doesNotMatch(big, /mermaid/, 'more lines than GitHub draws');
    for (const row of big.split('\n').filter((line) => line.startsWith('| area'))) assert.equal(row.split(' | ').length, 6);
  });
});

describe('all projects in a browser', { concurrency: 1 }, () => {
  const who = { person: 'Ana', app: 'Codex', worker: '1', label: 'Ana/Codex', full: 'Ana/Codex#1' };
  /** Two projects with a task of the same name, one that can't be read and one still on its way. */
  function many() {
    const task = (key, project, title) => ({ ...send(boardOf([[1, 'Ana/Codex', 'claim', 'api/cart', { title }]]), 5).groups.working[0], key, project, stays: 45 * MIN });
    const counts = { trouble: 0, check: 0, working: 1, open: 0, done: 1 };
    const last = { at: T0 + MIN, who, did: 'is on', what: 'api/cart', text: '', kind: 'work' };
    return {
      now: T0 + 5 * MIN,
      projects: [{ key: 'blog', name: '<b>Blog</b>', color: '#2f6fed', problem: null, counts, last, tokens: { read: '2M', written: '8k' } }, { key: 'broken', name: 'broken', problem: "It can't be read." }, { key: 'shop', name: 'shop', color: null, problem: null, counts, last }, { key: 'slow', name: 'slow', problem: null, waiting: true }],
      totals: { trouble: 0, check: 0, working: 2 },
      groups: { trouble: [], check: [], working: [task('blog', '<b>Blog</b>', 'Count words'), task('shop', 'shop', 'Cart total')], open: [], done: [] },
      events: [{ ...last, project: 'shop' }],
    };
  }

  it('shows how each stands, with a link to its own page', async () => {
    const p = await open(many());
    assert.equal(p.text('#repo'), 'All projects');
    assert.equal(p.text('#sum'), '4 projects on this computer. 2 tasks being worked on. Still reading 1. 1 can\'t be read');
    assert.deepEqual(p.root.querySelectorAll('#places tbody tr').map((tr) => cells(tr).slice(0, 2)), [['<b>Blog</b>', 'Ana is on api/cart, 4 min ago'], ['broken', "Can't be read. Open it to see why"], ['shop', 'Ana is on api/cart, 4 min ago'], ['slow', 'Reading…']]);
    assert.equal(p.find('#places tbody tr a').href, '/p/blog/');
    assert.deepEqual(p.root.querySelectorAll('#people tbody tr').map(cells), [['<b>Blog</b>', '2M', '8k']]);
    assert.match(p.text('#events'), /shop, 4 min ago/);
  });

  it('keeps two tasks of one name apart, and an open one open', async () => {
    const p = await open(many());
    assert.deepEqual(p.root.querySelectorAll('#work .id').map((node) => node.textContent), ['<b>Blog</b>api/cart', 'shopapi/cart']);
    assert.deepEqual(titles(p), ['Count words', 'Cart total']);
    const [, second] = p.root.querySelectorAll('#work details');
    second.open = true;
    const next = many();
    next.groups.working[0].title = 'Count all words';
    await p.again(next);
    assert.deepEqual(p.root.querySelectorAll('#work details').map((node) => !!node.open), [false, true]);
    assert.match(second.textContent, /See all of shop/);
  });

  it('counts all tasks, also those that were not sent, and never says nothing waits before it knows', async () => {
    const all = many();
    all.totals.working = 130;
    const p = await open(all);
    assert.match(p.text('#sum'), /130 tasks being worked on/);
    assert.match(p.text('#working'), /^Being worked on130.*and 30 more: open a project to see its own$/);
    all.totals.working = 135;
    await p.again(all);
    assert.match(p.text('#working'), /^Being worked on135/);
    const none = { totals: { trouble: 0, check: 0, working: 0 }, groups: { trouble: [], check: [], working: [], open: [], done: [] }, events: [] };
    await p.again({ ...all, ...none });
    assert.doesNotMatch(p.root.textContent, /Nothing is waiting/);
    await p.again({ ...all, ...none, projects: all.projects.filter((one) => one.counts).map((one) => ({ ...one, late: one.key === 'shop' })) });
    assert.match(p.text('#sum'), /Nothing is waiting$/);
    assert.match(p.text('#places'), /No answer yet, so this is the last copy/);
  });

  it('says what to do when there are none', async () => {
    const p = await open({ now: T0, projects: [], totals: {}, groups: { trouble: [], check: [], working: [], open: [], done: [] }, events: [] });
    assert.match(p.text('#sum'), /No project on this computer has a board yet.*page --in <folder>/);
    assert.equal(p.find('#areas').hidden, true);
  });
});

describe('the page on this computer', () => {
  it('answers that something went wrong, and goes on, when one board breaks it', async () => {
    let broken = true;
    const log = { root: '/x/shop', remote: '.', ref: 'refs/agent-board/log', config: () => null, missing: () => 'none', fetch: () => null, known: () => null, now: () => { if (broken) throw new RangeError('Invalid string length'); return T0; } };
    const page = await serve(log, 0);
    try {
      for (const file of ['last', 'board']) assert.equal((await ask(`${page.url}/${file}.json`)).status, 500);
      broken = false;
      assert.equal((await ask(`${page.url}/board.json`)).status, 200);
    } finally {
      page.close();
    }
  });
});
