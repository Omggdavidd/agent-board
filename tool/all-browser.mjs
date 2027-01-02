// What the browser runs for the first page: a cover for each project, in rows by what it waits for, and beside them the
// one you picked: what it is, what waits there, and its README. Everything from a board or a README was written by
// someone else, so it only ever becomes text here.
import { mini } from './home-minis.mjs';
import { lands, scene } from './home-scene.mjs';

const $ = (selector) => document.querySelector(selector);
const el = (tag, set = {}, ...parts) => {
  const [name, ...classes] = tag.split('.');
  const one = document.createElement(name);
  if (classes.length) one.className = classes.join(' ');
  for (const [key, value] of Object.entries(set)) if (value != null && value !== false) key === 'on' ? one.addEventListener('click', value) : key === 'css' ? Object.entries(value).forEach(([k, v]) => one.style.setProperty(k, v)) : one.setAttribute(key, value);
  one.append(...parts.flat(Infinity).filter((part) => part != null && part !== false && part !== ''));
  return one;
};
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ago = (ms) => { const m = Math.round(ms / 60_000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${count(Math.floor(m / 60), 'hour')} ago` : m < 2880 ? 'yesterday' : `${Math.floor(m / 1440)} days ago`; };
const short = (text, n = 150) => { const one = String(text ?? '').replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n).replace(/\s\S*$/, '')}…` : one; };
const QUIET = 3 * 86_400_000; // nothing happened for so long: it stands with the others that wait their turn
// Only the Mac app has this line to its own helper. In a browser, and on a phone, it isn't there.
const app = window.webkit?.messageHandlers?.board;
const ends = { here: 'Your Mac does not answer. Is it awake, and the app open?', app: 'It has stopped. Quit the app and open it again.', page: 'This page has stopped. Start it again in your terminal.' }[document.body.dataset.phone === 'here' ? 'here' : 'app' in document.body.dataset ? 'app' : 'page'];
const FEW = 4; // of what needs you, beside one project
const HELD = 3_000; // while someone moves among the covers, none of them goes to another place
const STALE = 12 * 60_000; // what GitHub said longer ago is asked again, and until then the page says so
const when = (at) => { const then = new Date(at); return then.toDateString() === new Date().toDateString() ? then.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : Date.now() - at < 6 * 86_400_000 ? then.toLocaleDateString('en-GB', { weekday: 'long' }) : then.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }); };

const at = (one) => one.last?.at ?? 0;
const narrow = matchMedia('(max-width: 979px)');
const known = (one) => one.counts && !one.problem && !one.late; // who was at work in an old copy may be long gone
const lit = (one) => !!known(one) && one.busy > 0;
const there = (one) => (known(one) ? (one.team ?? []) : []); // who only waits for an answer is there too

// --- The rows ---

const ROWS = [
  ['need', 'Waiting for you', (one) => one.needs?.length],
  ['busy', 'At work now', (one) => lit(one)],
  ['lately', 'Lately', (one, now) => one.waiting || one.problem || now - at(one) < QUIET],
  ['quiet', 'Quiet', () => true],
];
const tiles = new Map(); // key → { one: its button, shape }
const lines = new Map(); // row → { line, run, turns }
let places = new Map(); // key → its row, as they stand
let land = new Map(); // key → which land its cover shows
let data = null;
let picked = null;
let touched = 0;
let own = false; // someone chose one: until then it's the first, also when what waits comes in a moment later
try { picked = sessionStorage.getItem('agent-board-picked'); own = !!picked; } catch { /* then the first one */ }

const where = (a) => `${a.mine || !a.app ? '' : `${a.person}'s `}${a.app ?? a.person}`;
const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** How it stands, in one sentence. The same one for its cover and beside it. */
function stands(one, now, most = 3) {
  const team = one.team ?? [];
  if (one.waiting) return 'Reading…';
  if (one.problem && !one.counts) return short(one.problem.replace(/:? *\b(?:fatal|error):.*$/s, '.'), 120);
  if (one.problem) return "Can't be reached just now. This is the last copy.";
  if (one.late) return 'No answer yet. This is the last copy.';
  if (team.length) {
    // Who does the same is said once: "Claude and Codex: Building."
    const by = new Map();
    for (const a of team.slice(0, most)) by.set(a.says, [...(by.get(a.says) ?? []), where(a)]);
    return `${[...by].map(([says, who]) => `${listed([...new Set(who)])}: ${says}`).join('. ')}.${team.length > most ? ` And ${team.length - most} more.` : ''}`;
  }
  return one.last ? `Nobody at work. Last change ${ago(now - at(one))}.` : 'Nothing on the board yet.';
}
const crew = (one, size, most) => (there(one).length ? el('span.who', { 'aria-hidden': 'true' }, one.team.slice(0, most).map((a) => mini(a.app, a.mood, size, one.key + a.key))) : null);

function tile(one, now) {
  const had = tiles.get(one.key) ?? { one: el('button.tile', { type: 'button', 'data-key': one.key, 'aria-describedby': 'how', on: () => press(one.key) }) };
  const needs = one.needs?.length ?? 0;
  const shape = JSON.stringify([one.name, one.about, lit(one), land.get(one.key), needs, one.readme, there(one), stands(one, now), one.problem]);
  if (had.shape !== shape) {
    had.shape = shape;
    had.one.replaceChildren(
      el(`span.cover${one.name.length > (needs ? 12 : 16) ? '.long' : ''}${needs ? '.asks' : ''}`, {}, had.scene && had.lit === lit(one) && had.land === land.get(one.key) ? had.scene : (had.scene = scene(one.key, { lit: lit(one), land: land.get(one.key) })), el('span.name', { dir: 'auto', title: one.name }, one.name), crew(one, 34, 4), needs ? el('span.for', { title: `${count(needs, 'thing')} for you` }, String(needs), el('span.unseen', {}, ' for you')) : null),
      el('span.about', { dir: 'auto' }, one.about ?? (one.readme === false ? 'No README yet.' : '')), el('span.says', { class: one.problem ? 'flag' : null }, stands(one, now).replace(/^Nobody at work\. (?=Last)/, '')));
    Object.assign(had, { lit: lit(one), land: land.get(one.key) });
  }
  tiles.set(one.key, had);
  return had.one;
}

function row(id, title) {
  if (lines.has(id)) return lines.get(id);
  const run = el('div.run', { role: 'group', 'aria-label': title });
  const go = (by) => run.scrollBy({ left: by * run.clientWidth * 0.8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const back = el('button', { type: 'button', tabindex: '-1', 'aria-label': `${title}: back`, on: () => go(-1) }, '‹');
  const on = el('button', { type: 'button', tabindex: '-1', 'aria-label': `${title}: more`, on: () => go(1) }, '›');
  const turns = el('div.turns', {}, back, on);
  const ends = () => { const far = run.scrollWidth - run.clientWidth; turns.hidden = far < 4; back.disabled = run.scrollLeft < 4; on.disabled = run.scrollLeft > far - 4; };
  run.addEventListener('scroll', ends, { passive: true });
  new ResizeObserver(ends).observe(run);
  const made = { line: el('section.line', { 'aria-label': title }, el('header', {}, el('h2', {}, title), turns), run), run, ends };
  lines.set(id, made);
  return made;
}

/** Puts each cover in its row. What is on the page already stays the same piece of it, so nothing jumps or loses its place. */
function shelve(order, now) {
  const held = Date.now() - touched < HELD && places.size;
  const next = new Map();
  for (const one of order) {
    const was = places.get(one.key);
    next.set(one.key, held && was ? was : ROWS.find(([, , fits]) => fits(one, now))[0]);
  }
  const sorted = held ? [...[...places.keys()].filter((key) => next.has(key)), ...[...next.keys()].filter((key) => !places.has(key))] : [...next.keys()];
  places = new Map(sorted.map((key) => [key, next.get(key)]));
  const by = new Map(order.map((one) => [one.key, one]));
  for (const key of [...tiles.keys()]) if (!by.has(key)) tiles.delete(key);
  return ROWS.flatMap(([id, title]) => {
    const mine = sorted.filter((key) => places.get(key) === id).map((key) => tile(by.get(key), now));
    if (!mine.length) { lines.get(id)?.run.replaceChildren(); return []; }
    const { line, run, ends } = row(id, title);
    if (mine.length !== run.children.length || mine.some((one, i) => run.children[i] !== one)) { const left = run.scrollLeft; run.replaceChildren(...mine); run.scrollLeft = left; }
    requestAnimationFrame(ends);
    return [line];
  });
}

// --- One of them, beside the rows ---

const readmes = new Map(); // key → { at, got, text }. `got` is false when it could not be read
const parts = (said) => said.map((one) => { const inner = one.c ? el('code', {}, one.t) : one.b ? el('b', {}, one.t) : one.i ? el('i', {}, one.t) : one.t; return one.a ? el('a', { href: one.a, title: one.a, target: '_blank', rel: 'noreferrer' }, inner) : inner; });
function piece(one, key) {
  if (one.h) return el(one.level < 3 ? 'h3' : 'h4', { dir: 'auto' }, one.h);
  if (one.p) return el('p', { dir: 'auto' }, parts(one.p));
  if (one.quote) return el('blockquote', { dir: 'auto' }, parts(one.quote));
  if (one.code) return el('pre', { tabindex: '0', dir: 'ltr' }, el('code', {}, one.code));
  if (one.list) return el(one.ordered ? 'ol' : 'ul', { dir: 'auto' }, one.list.map(({ deep, said }) => el('li', { class: deep ? 'deep' : null }, parts(said))));
  if (one.table) return el('div.wide', { tabindex: '0', role: 'group', 'aria-label': 'Table' }, el('table', {}, one.table.head.some((cell) => cell.length) ? el('thead', {}, el('tr', {}, one.table.head.map((cell) => el('th', { dir: 'auto' }, parts(cell))))) : null, el('tbody', {}, one.table.rows.map((cells) => el('tr', {}, cells.map((cell) => el('td', { dir: 'auto' }, parts(cell))))))));
  const picture = el('img', { src: `p/${key}/art/${one.picture}`, alt: one.alt, loading: 'lazy' });
  picture.addEventListener('error', () => picture.remove());
  return picture;
}
const bare = (text) => String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Its README, without what stands above it already: its own name and its first words. */
function readme(one) {
  const { got } = readmes.get(one.key) ?? {};
  if (got === undefined) return el('p.mute', { role: 'status' }, 'Opening its README…');
  if (got === false) return el('p.mute', { role: 'status' }, "Its README can't be read right now. It's tried again by itself.");
  if (!got?.pieces.length) return el('p.mute', {}, 'It has no README yet. Ask one of your agents: "Write a README: what this is, who it is for, and how to start it."');
  const first = got.pieces.findIndex((p) => p.h && p.level === 1);
  const says = bare(got.what);
  const left = got.pieces.filter((p, i) => !(i === first && i < 4) && !((p.p ?? p.quote) && says && bare((p.p ?? p.quote).map((x) => x.t).join('')) === says));
  return left.length ? el('article.readme', { 'aria-label': 'README' }, left.map((p) => piece(p, one.key))) : null;
}
const shown = { key: null, head: '', got: undefined, place: '' };
/** Shows it beside the rows, or in the sheet. What someone may be reading stays the same piece of the page while only what is above it changes. */
function beside(one, now) {
  const place = narrow.matches ? $('#sheet') : $('#beside');
  $('#beside').hidden = !one;
  if (!one || (narrow.matches && !place.open && !place.dataset.soon)) return;
  const needs = one.needs ?? [];
  const same = shown.key === one.key && shown.place === place.id && place.childElementCount > 0;
  const head = JSON.stringify([one.name, one.about, one.today, land.get(one.key), lit(one), there(one), needs, stands(one, now, 6), one.problem]);
  const { got } = readmes.get(one.key) ?? {};
  if (!same) {
    place.setAttribute('aria-label', one.name);
    place.replaceChildren(...[narrow.matches ? el('div.grip', {}, el('button.shut', { type: 'button', 'aria-label': 'Close', on: () => place.close() }, '×')) : null, el('div', { 'data-head': '' }), el('div.leaf.text', { 'data-body': '' })].filter(Boolean));
    place.scrollTop = 0;
    place.classList.remove('fresh');
    void place.offsetWidth;
    if (place.id === 'beside') place.classList.add('fresh');
  }
  if (!same || shown.head !== head) {
    const at = place.querySelector('[data-head]');
    const hand = at.contains(document.activeElement) ? document.activeElement.dataset.at : null;
    const few = needs.slice(0, needs.length === FEW + 1 ? FEW + 1 : FEW);
    at.replaceChildren(
      el(`div.big${one.name.length > 60 ? '.longer' : one.name.length > 18 ? '.long' : ''}`, {}, scene(one.key, { lit: lit(one), land: land.get(one.key), width: 104, height: 52 }), el('h2', { dir: 'auto', title: one.name }, one.name), crew(one, 52, 5)),
      el('div.leaf', {},
        el('div', {}, one.about ? el('p.lead', { dir: 'auto' }, one.about) : null, el('p.now', { class: one.problem ? 'flag' : null }, stands(one, now, 6), one.today ? ` ${one.today} done today.` : '')),
        el('a.btn.main', { href: `p/${one.key}/`, 'data-at': 'open' }, 'Open project'),
        needs.length ? el('div.waits', {}, el('h3', {}, 'Waiting for you'), few.map((need) => el('a', { href: `p/${one.key}/`, 'data-at': `need ${need.id}` }, el('span', { dir: 'auto' }, short(need.name || need.title), need.name ? el('small', {}, short(need.title)) : null))), needs.length > few.length ? el('p.mute', {}, `And ${needs.length - few.length} more, when you open it.`) : null) : null));
    if (hand) ([...at.querySelectorAll('[data-at]')].find((other) => other.dataset.at === hand) ?? at.querySelector('[data-at=open]')).focus({ preventScroll: true });
  }
  if (!same || shown.got !== got) place.querySelector('[data-body]').replaceChildren(...[readme(one)].filter(Boolean));
  Object.assign(shown, { key: one.key, head, got, place: place.id });
}
async function fetchReadme(key) {
  const had = readmes.get(key);
  if (had && Date.now() - had.at < 60_000) return;
  readmes.set(key, { ...had, at: Date.now() });
  try {
    const got = await ask(`p/${key}/readme.json`);
    const text = JSON.stringify(got);
    readmes.set(key, { at: Date.now(), text, got: had?.text === text ? had.got : got }); // the same one stays where it is, with what is selected in it
  } catch { readmes.set(key, { ...had, at: Date.now() - 50_000, got: had?.got || false }); }
  if (picked === key && data) beside(data.projects.find((one) => one.key === key), data.now);
}
let soon = null;
function pick(key, { focus = false } = {}) {
  const one = data?.projects.find((other) => other.key === key);
  if (!one) return;
  picked = key;
  own = true;
  try { sessionStorage.setItem('agent-board-picked', key); } catch { /* it starts at the first one next time */ }
  mark();
  if (focus) { const button = tiles.get(key)?.one; button?.focus({ preventScroll: true }); button?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  clearTimeout(soon);
  const show = () => { beside(one, data.now); void fetchReadme(key); };
  if (focus) soon = setTimeout(show, 90); else show(); // going past a few with the keys opens only the last
}
const HOW = { wide: 'Press it again to open the project.', small: 'Shows what it is.' };
const mark = () => {
  const how = narrow.matches ? HOW.small : HOW.wide;
  if ($('#how').textContent !== how) $('#how').textContent = how;
  for (const [key, { one }] of tiles) {
    one.tabIndex = key === picked ? 0 : -1;
    if (key === picked && !narrow.matches) one.setAttribute('aria-current', 'true'); else one.removeAttribute('aria-current');
    if (narrow.matches) one.setAttribute('aria-haspopup', 'dialog'); else one.removeAttribute('aria-haspopup');
  }
};
/** The first press shows it beside the rows. The next one, or Enter, opens it. */
function press(key) {
  if (!narrow.matches) { if (key === picked) location.href = `p/${key}/`; else pick(key); return; }
  const sheet = $('#sheet');
  sheet.dataset.soon = '1'; // filled before it opens, so that it opens on its first button
  shown.key = null;
  pick(key);
  delete sheet.dataset.soon;
  if (sheet.open) return;
  sheet.showModal();
  sheet.scrollTop = 0;
  history.pushState({ sheet: true }, ''); // going back closes it, as on any phone
}
if (history.state?.sheet) history.replaceState(null, '');
addEventListener('popstate', () => { if ($('#sheet').open) $('#sheet').close(); });
$('#sheet').addEventListener('close', () => { if (history.state?.sheet) history.back(); });
$('#sheet').addEventListener('click', (event) => { if (event.target === $('#sheet')) $('#sheet').close(); });
narrow.addEventListener('change', () => { if ($('#sheet').open) $('#sheet').close(); shown.key = null; mark(); if (data) beside(data.projects.find((one) => one.key === picked), data.now); });
$('#main').addEventListener('keydown', (event) => {
  const now = event.target.closest?.('.tile');
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], Home: [-999, 0], End: [999, 0] }[event.key];
  if (!now || !way || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const runs = [...document.querySelectorAll('.run')];
  const own = runs.findIndex((run) => run.contains(now));
  const all = [...runs[own].children];
  let to = all[Math.max(0, Math.min(all.length - 1, all.indexOf(now) + way[0]))];
  if (way[1]) {
    const next = runs[own + way[1]];
    if (!next) return;
    const middle = (one) => { const { left, width } = one.getBoundingClientRect(); return left + width / 2; };
    to = [...next.children].sort((a, b) => Math.abs(middle(a) - middle(now)) - Math.abs(middle(b) - middle(now)))[0];
  }
  pick(to.dataset.key, { focus: true });
});
for (const what of ['pointermove', 'pointerdown', 'keydown', 'wheel']) $('#main').addEventListener(what, (event) => { if (event.target.closest?.('.run')) touched = Date.now(); }, { passive: true });

// What stands above and under the rows is made once. Only its words change, so the rows never leave the page.
const words = (one, text) => { if (one.textContent !== text) one.textContent = text; };
const top = el('header.first', {}, el('div', {}, el('h1'), el('p.sub')), app ? el('button.btn', { type: 'button', on: openPhone }, 'Phone') : null);
const none = el('p.mute', { hidden: '' });
const more = el('p.mute', { hidden: '' });
let back = own; // came back from a project: then its cover is where it was left

function draw(got) {
  data = got;
  const { now } = data;
  land = lands(data.projects.map((one) => one.key));
  const order = [...data.projects].sort((a, b) => !!b.needs?.length - !!a.needs?.length || lit(b) - lit(a) || at(b) - at(a) || a.name.localeCompare(b.name));
  const needs = order.reduce((n, one) => n + (one.needs?.length ?? 0), 0);
  const asks = order.filter((one) => one.needs?.length).length;
  const sure = order.filter(known);
  const busy = sure.reduce((n, one) => n + (one.busy ?? 0), 0);
  const spots = sure.filter((one) => one.busy).length;
  const hubs = order.map((one) => one.hub).filter(Boolean);
  const failed = hubs.filter((hub) => hub.failed);
  const asking = hubs.some((hub) => !hub.failed && !(now - hub.at < STALE));
  const since = Math.min(...failed.map((hub) => hub.at).filter(Boolean));
  const github = failed.length ? `GitHub has not answered${failed.length < hubs.length ? ` for ${count(failed.length, 'project')}` : ''} yet${Number.isFinite(since) ? `, so what waits there is from ${when(since)}` : ', so what waits there is missing'}. It is asked again by itself.` : '';
  const reading = order.some((one) => one.waiting);
  document.title = `${needs ? `(${needs}) ` : ''}All projects`;
  const title = needs ? `${count(needs, 'thing')} ${needs === 1 ? 'needs' : 'need'} you${asks > 1 ? `, in ${asks} projects` : ''}` : reading || asking ? 'Looking at your projects…' : 'Nothing needs you';
  const sub = `${busy ? `${count(busy, 'agent')} at work in ${count(spots, 'project')}.` : order.length ? 'No agent is at work on a board right now.' : ''}${asking ? ' Asking GitHub what waits for you…' : ''}${github ? ` ${github}` : ''}`;
  const main = $('#main');
  if (!top.isConnected) main.replaceChildren(top, none, more);
  words(top.querySelector('h1'), title);
  words(top.querySelector('.sub'), sub.trim());
  none.hidden = !!order.length;
  words(none, 'No project with a board was found on this computer. In a project: node .agent-board/board.mjs init');
  more.hidden = !data.more;
  words(more, data.more ? `${data.more} more ${data.more === 1 ? "isn't" : "aren't"} shown. Start it with --in and a folder to see those.` : '');
  const hand = document.activeElement?.closest?.('.tile');
  const lefts = [...lines.values()].map(({ run }) => [run, run.scrollLeft]);
  const rows = shelve(order, now);
  for (const line of main.querySelectorAll(':scope > .line')) if (!rows.includes(line)) line.remove();
  let after = top;
  for (const line of rows) { if (after.nextElementSibling !== line) after.after(line); after = line; }
  for (const [run, left] of lefts) if (run.scrollLeft !== left) run.scrollLeft = left;
  if (hand && document.activeElement !== hand && hand.isConnected) hand.focus({ preventScroll: true });
  if ($('#sheet').open && !order.some((one) => one.key === picked)) $('#sheet').close(); // it's gone, and another one would be a surprise
  if (!order.some((one) => one.key === picked) || (!own && performance.now() < 20_000 && !$('#beside').scrollTop && !$('#beside').contains(document.activeElement))) picked = places.size ? [...places].sort((a, b) => ROWS.findIndex(([id]) => id === a[1]) - ROWS.findIndex(([id]) => id === b[1]))[0][0] : null;
  mark();
  beside(order.find((one) => one.key === picked), now);
  if (picked && !narrow.matches) void fetchReadme(picked);
  if (hand && !hand.isConnected && document.activeElement === document.body) tiles.get(picked)?.one.focus({ preventScroll: true }); // its project is gone
  if (back && places.size) {
    back = false;
    const one = tiles.get(picked)?.one;
    one?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (document.activeElement === document.body) one?.focus({ preventScroll: true, focusVisible: false });
  }
}

// --- Your phone ---

const box = $('#box');
const WIFI = 'On the same Wi-Fi as this Mac.';
let phone = null;
let clock = null;
const say = (words) => app.postMessage(`phone${words ? ` ${words}` : ''}`);
function openPhone() {
  if (!box.open) box.showModal();
  drawPhone();
  say(phone?.on && phone.phones.length ? '' : 'on'); // a code is there at once for the first phone
}
function drawPhone() {
  clearInterval(clock);
  if (!box.open) return;
  const had = [...box.querySelectorAll('button')].indexOf(document.activeElement);
  const shut = el('button.shut', { type: 'button', 'aria-label': 'Close', on: () => box.close() }, '×');
  if (!phone) return box.replaceChildren(shut, el('h2', {}, 'Your phone'), el('p.mute', { role: 'status' }, 'One moment…'));
  const left = el('span');
  const tick = () => { const s = Math.round((phone.code.until - Date.now()) / 1000); left.textContent = s > 0 ? `It works once, for ${s > 90 ? `${Math.ceil(s / 60)} more minutes` : `${s} more seconds`}.` : 'It has run out.'; };
  if (phone.code) { tick(); clock = setInterval(tick, 1_000); }
  box.replaceChildren(...[shut, el('h2', {}, phone.code ? 'Scan this with your phone' : 'Your phone'),
    phone.problem ? el('p.flag', { role: 'status' }, phone.problem) : null,
    phone.code && !phone.address && !phone.problem ? el('p.mute', { role: 'status' }, 'This Mac is on no Wi-Fi a phone could reach. Connect to one, then try again.') : null,
    phone.code && phone.address ? el('div.scan', {}, el('img', { src: phone.picture, alt: 'The code to scan', width: 190, height: 190 }), el('div', {}, el('p', {}, WIFI), el('p.mute', {}, 'Or type this address and code:'), el('p.typed', {}, phone.address.replace('http://', '')), el('p.typed.big', {}, phone.code.text), el('p.mute', {}, left), phone.other ? el('details', {}, el('summary', {}, 'It doesn’t open?'), el('p.mute', {}, 'Try this address instead:'), el('p.typed', {}, phone.other.replace('http://', ''))) : null)) : null,
    phone.away && !phone.code ? el('p.mute', {}, 'No phone was connected on this Wi-Fi before, so it is closed here. Connect one to open it.') : null,
    phone.phones.length ? el('ul.phones', {}, phone.phones.map((one) => el('li', {}, el('span', {}, el('b', {}, one.name), el('small', {}, `Last looked ${ago(Date.now() - one.seen)}`)), el('button.btn', { type: 'button', 'aria-label': `Remove ${one.name}`, on: () => say(`remove ${one.id}`) }, 'Remove')))) : null,
    el('p.mute.fine', {}, 'It can look, and change nothing. This Mac has to be awake, with the app open. On Wi-Fi it isn’t encrypted, so use one you trust. With Tailscale on both, it is encrypted, and works away from home too.'),
    phone.tailscale ? el('p.mute.fine', {}, `Over Tailscale: ${phone.tailscale.replace('http://', '')}`) : null,
    el('div.acts', {}, phone.code ? null : el('button.btn.main', { type: 'button', on: () => say('on') }, phone.phones.length ? 'Connect another' : 'Connect a phone'), phone.on ? el('button.btn', { type: 'button', on: () => { say('off'); box.close(); } }, 'Turn off') : null)].filter(Boolean));
  if (had >= 0) box.querySelectorAll('button')[Math.min(had, box.querySelectorAll('button').length - 1)]?.focus();
}
if (app) {
  addEventListener('phone', ({ detail }) => { const joined = phone?.code && !detail.code && detail.phones.length > phone.phones.length; phone = detail; document.body.toggleAttribute('data-phone', !!detail.on); drawPhone(); if (joined) { $('#box h2').textContent = 'Connected'; } });
  box.addEventListener('close', () => { clearInterval(clock); if (phone?.code) say('hide'); });
  box.addEventListener('click', (event) => { if (event.target === box) box.close(); });
  say();
}

async function ask(url) { const got = await fetch(url); if (got.status === 401) location.reload(); if (!got.ok) throw new Error(String(got.status)); return got.json(); }
async function turn() {
  if (!document.hidden) {
    try { draw(await ask('board.json')); $('#old').hidden = true; } catch { $('#old').hidden = false; $('#old').textContent = ends; }
  }
  setTimeout(turn, 5_000);
}
document.addEventListener('visibilitychange', () => { document.body.classList.toggle('away', document.hidden); if (!document.hidden) ask('board.json').then(draw, () => {}); });
try { draw(await ask('last.json')); } catch { /* the next one may be fine */ }
turn();
const asked = () => { if (app && location.hash === '#phone') { history.replaceState(null, '', '/'); openPhone(); } };
addEventListener('hashchange', asked);
asked();
