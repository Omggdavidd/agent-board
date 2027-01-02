// What the browser runs for the page. Everything on the board was written by someone else, so it only ever becomes
// text here: no markup is built from it.
import { LOGOS } from './logos.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...parts) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...parts.filter((part) => part != null && part !== ''));
  return node;
};
const svg = (cls, box, ...paths) => {
  const make = (tag, set) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(set)) node.setAttribute(key, value);
    return node;
  };
  const node = make('svg', { class: cls, viewBox: box, 'aria-hidden': 'true' });
  for (const [d, light, dark] of paths) {
    const path = make('path', { d });
    if (light) path.style.fill = `light-dark(${light},${dark})`;
    node.append(path);
  }
  return node;
};
const icon = (name) => svg(`icon ${name}`, '0 0 16 16', [{ arrow: 'M2.5 8h11M9.5 4l4 4-4 4', check: 'M3.5 8.5l3 3 6-7', open: 'M6 4l4 4-4 4', warn: 'M8 2.5l6 11H2zM8 6.5v3.2M8 11.6v.1' }[name]]);

// Times are updated where they stand. Rebuilding a row would drop a selection and lose a screen reader's place.
let now = 0;
const long = (m) => (m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} days`);
const span = (at) => {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  return m < 1 ? 'just now' : `${long(m)} ago`;
};
const ago = (at) => {
  const node = el('time', '', span(at));
  node.dataset.at = at;
  return node;
};
const set = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};
/** How much of something there is. The words beside it say the same, so nobody has to see it. */
const bar = (part) => {
  const fill = el('i', '');
  fill.style.width = `${Math.round(part * 100)}%`;
  const node = el('span', 'bar', fill);
  node.setAttribute('aria-hidden', 'true');
  return node;
};
/** How long a task stays with the one who has it, when nothing more is heard from them. */
const left = (t) => {
  const node = el('span', 'free', el('span', 'said'), bar(0));
  Object.assign(node.dataset, { until: t.until, stays: t.until - t.seen });
  count(node);
  return node;
};
function count(node) {
  const { until, stays } = node.dataset;
  const m = Math.ceil((until - now) / 60_000);
  set(node.firstChild, m > 0 ? `Reserved, ${long(m)} left` : 'Free to take now');
  node.lastChild.firstChild.style.width = `${Math.max(0, Math.min(100, ((until - now) / stays) * 100))}%`;
}
function tick() {
  for (const node of document.querySelectorAll('[data-at]')) set(node, span(+node.dataset.at));
  for (const node of document.querySelectorAll('[data-until]')) count(node);
}

/** The app's own mark; for one we have no mark for, its first letter; for a person, a plain head and shoulders. */
function mark(who) {
  if (who.app && Object.hasOwn(LOGOS, who.app)) return svg('mark', ...LOGOS[who.app]);
  if (who.app) return el('span', 'mark letter', [...who.app][0].toUpperCase());
  return svg('mark', '0 0 24 24', ['M12 12.5a4.25 4.25 0 1 0 0-8.5 4.25 4.25 0 0 0 0 8.5ZM4 20.5c0-3.6 3.6-5.6 8-5.6s8 2 8 5.6z']);
}

/** The person's name. When both ends of a row are one person, what tells them apart comes with it. */
function short(who, other) {
  if (!other || other.person.toLowerCase() !== who.person.toLowerCase()) return who.person;
  return `${who.person} (${who.app ?? 'in person'}${who.app === other.app && who.worker ? ` ${who.worker}` : ''})`;
}
function person(who, other, tone, ...said) {
  const node = el('span', `person ${tone}`, mark(who), el('span', 'name', short(who, other)), el('span', 'hidden', who.app ? ` with ${who.app} ` : ' '), el('span', 'said', ...said));
  node.title = who.full;
  return node;
}
const gap = (tone, text) => el('span', `person nobody ${tone}`, el('span', 'mark ring'), el('span', 'name', text));

/** Who did the work, and who checked it: the one thing a glance at a row should answer. */
function chain(t) {
  const work = t.result?.who;
  if (t.state === 'done' || t.state === 'to-check') {
    const ran = !!t.check?.ran?.length;
    const same = t.check && t.check.who.person.toLowerCase() === work.person.toLowerCase();
    const check = t.check
      ? person(t.check.who, work, t.account ? 'warn' : ran ? 'ok' : '', t.account ? icon('warn') : ran ? icon('check') : null, ran ? 'ran it' : 'said yes, ran nothing', same ? ', same person' : '', t.account ? ', same account' : '')
      : t.checking?.length ? person(t.checking[0].who, work, '', 'checking it') : gap(t.state === 'done' ? '' : 'wait', t.state === 'done' ? 'Not checked' : 'Needs a check');
    return [person(work, t.check?.who, '', 'did it'), icon('arrow'), check];
  }
  if (t.stale) return [person(t.holder, null, 'warn', 'went quiet ', ago(t.seen))];
  if (t.stuck) return [person(t.holder, null, 'warn', 'is stuck')];
  if (t.ahead) return [person(t.holder, null, 'warn', 'has a wrong clock')];
  if (t.state === 'claimed') return [person(t.holder, null, '', 'active ', ago(t.seen)), el('span', ''), left(t)];
  if (t.sentBack) return [person(t.sentBack.who, null, 'warn', 'sent it back')];
  const tried = t.notes.filter((n) => n.tried).at(-1);
  return tried ? [person(tried.who, null, '', 'tried it ', ago(tried.at))] : [];
}

const showsFault = (code) => !!code && code !== 126 && code !== 127; // as in rules.mjs
const runs = (entry) => (entry?.ran ?? []).filter(({ code, before }) => !before && !(showsFault(code) && entry.why)).map(({ command, code, here, untracked }) => `${command} (${code === 0 ? 'passed' : code === null || code === undefined ? 'no answer' : showsFault(code) ? 'failed' : 'could not start'}${here ? ', in their own folder' : ''}${untracked ? ', with files there that are not in the commit' : ''})`).join(', ');

/** What its runs show: what it fixed, or what is wrong with it. The same words as in the terminal. */
const shows = (entry) => (entry?.ran ?? []).filter(({ code, before }) => showsFault(code) || before).map(({ command, before }) => [before ? 'Failed before, passes now:' : 'Shown by:', command]);

const reason = (why) => why.replace(/^Not run: [^\n]*\n\s*(?=\S)/, ''); // as `wrong` in mistakes.mjs
/** The one line under a title, when there is something to know before opening the row. */
function hint(t) {
  if (t.stuck && !t.stale) return t.stuck.text;
  if (t.stale) return `${t.takers[0].toUpperCase()}${t.takers.slice(1)} can take it.`;
  if (t.ahead) return 'Written with a wrong clock, so --take takes it.';
  if (t.outside) return `Taken outside ${t.outside}.`;
  if (t.check) return t.check.checked;
  if (t.checking?.length) return `Being checked by ${t.checking.map((one) => one.who.full).join(', ')}`;
  if (t.state === 'to-check' && t.checks?.length) return `Usually checked by ${t.checks.join(', ')}.`;
  if (t.waits?.length) return `Comes after ${t.waits.slice(0, 3).join(', ')}${t.waits.length > 3 ? ` and ${t.waits.length - 3} more` : ''}.`;
  if (t.state !== 'open') return '';
  const tried = t.notes.filter((n) => n.tried).at(-1);
  return tried && tried.at >= (t.sentBack?.at ?? 0) ? tried.tried : reason(t.sentBack?.why ?? '');
}

function entry(who, what, at, where, parts) {
  const by = el('p', 'by', mark(who), el('b', '', what), el('span', '', who.full), ago(at), where ? el('code', '', where) : null);
  return el('div', 'entry', by, ...parts.filter(([, text]) => text).map(([label, text]) => fact(label, text)));
}
/** A label that ends in a colon is too long for the column of labels, and goes in front of the text. */
const fact = (label, text, tone = '') => (label ? el('p', label.endsWith(':') ? 'text' : `text fact ${tone}`, el('span', 'label', `${label} `), el('span', '', text)) : el('p', 'text', text));

/** What `shots` took of this result, on this computer: what changed, before and after. A click opens one in full. */
function pictures({ at, rows }) {
  const same = rows.filter((one) => one.changed === 0 && !one.why && (!(one.sideways || one.small) || one.asBefore));
  const box = el('div', 'pictures', el('p', 'by', el('b', '', 'Pictures'), el('span', '', 'on this computer only'), ago(at)));
  for (const one of rows.filter((row) => !same.includes(row))) {
    const much = one.changed === null ? '' : one.changed < 0.001 ? ', hardly changed' : `, ${(one.changed * 100).toFixed(1)}% changed`;
    box.append(el('p', 'text', `${one.name} at ${one.width} wide${much}`));
    if (one.why) box.append(el('p', 'text warn', one.why));
    if (one.small && one.lined) box.append(el('p', 'text warn', `Its viewport line makes a phone lay it out ${one.small} wide${one.asBefore ? ', as before' : ''}`));
    else if (one.small) box.append(el('p', 'text warn', `It has no <meta name="viewport" content="width=device-width"> in its head, so a phone shows it ${one.small} wide, very small${one.asBefore ? ', as before' : ''}`));
    else if (one.sideways) box.append(el('p', 'text warn', `${one.sideways} wide, so it scrolls sideways${one.asBefore ? ', as before' : ''}`));
    for (const [label, file] of [['Before', one.before], ['After', one.after]]) {
      if (!file) { box.append(el('p', 'soft', `${label}: no picture`)); continue; }
      const image = el('img', '');
      Object.assign(image, { src: file, alt: `${one.name} at ${one.width} wide, ${label.toLowerCase()}`, loading: 'lazy' });
      const open = el('a', one.width < 700 ? 'narrow' : '', label, image);
      Object.assign(open, { href: file, target: '_blank', rel: 'noreferrer' });
      box.append(open);
    }
  }
  if (same.length) box.append(el('p', 'text soft', `Looks the same: ${same.map((one) => `${one.name} at ${one.width}`).join(', ')}`));
  return [box];
}

function build(t) {
  const says = hint(t);
  const task = el('span', 'task', el('span', 'title', t.title || t.id), t.title || t.project ? el('span', 'id', t.project ? el('span', 'from', t.project) : null, t.title ? t.id : '') : null, says ? el('span', 'hint', says) : null);
  if (t.hard) task.append(el('span', 'hint warn', `${t.tries} ${t.tries === 1 ? 'try' : 'tries'} and ${t.worked} min of work so far`));
  if (t.dead) task.append(el('span', 'hint warn', `Built on a dead end: ${someDead(t, 1)}`));
  const more = el('div', 'more');
  if (t.until) more.append(el('p', 'text soft', `After ${long(Math.round((t.until - t.seen) / 60_000))} without a word from ${t.holder.person}, others can take it.`));
  if (t.result) {
    // Proof made up from the runs says nothing that the runs don't.
    const proof = t.result.ran?.length && t.result.proof === `Ran ${t.result.ran.map((run) => run.command).join(' && ')}` ? '' : t.result.proof;
    const did = entry(t.result.who, 'Did it', t.result.at, t.result.where, [['', t.result.text], ['Proof', proof], ['Ran', runs(t.result)], ...shows(t.result), ['Tried', t.result.tried], ['Next', t.result.next], ['Built on', t.result.built?.join(', ')]]);
    if (t.dead) did.append(fact('Look again', `${someDead(t)} turned out wrong`, 'warn'));
    if (t.helped) did.append(fact('Helped by', t.helped.map(({ who, how }) => `${who.person} (${how})`).join(', ')));
    more.append(did);
  }
  if (t.pictures) more.append(...pictures(t.pictures));
  if (t.check) more.append(entry(t.check.who, t.check.ran?.length ? 'Checked it' : t.check.ran ? 'Said yes, ran nothing' : 'Said yes', t.check.at, t.check.where, [['', t.check.checked], ['Ran', runs(t.check)]]));
  for (const one of t.check?.also ?? []) more.append(entry(one.who, 'Checked it too', one.at, one.where, [['', one.checked], ['Ran', runs(one)]]));
  if (t.account) more.append(el('p', 'text warn', `GitHub says one account, @${t.account}, sent in both the work and this check.`));
  if (t.sentBack) more.append(entry(t.sentBack.who, 'Sent it back', t.sentBack.at, '', [['', t.sentBack.why], ...shows(t.sentBack), ['Ran', runs(t.sentBack)]]));
  for (const one of t.sentBack?.also ?? []) more.append(entry(one.who, 'Sent it back too', one.at, '', [['', one.why], ...shows(one), ['Ran', runs(one)]]));
  for (const n of [...t.notes].reverse()) more.append(entry(n.who, 'Note', n.at, n.where, [['', n.text], ['Tried', n.tried], ['Next', n.next], ['Asked for', n.need]]));
  for (const m of [...t.talk].reverse()) more.append(entry(m.who, 'Said', m.at, '', [['', m.text]]));
  if (!more.childNodes.length) more.append(el('p', 'text soft', 'Nobody has worked on it yet.'));
  if (t.doneWhen) more.prepend(fact('Done when', t.doneWhen));
  if (t.about) more.prepend(fact('', t.about));
  if (t.tokens) more.append(fact('Tokens', t.tokens));
  if (t.project) more.append(el('p', '', link(t.key, `See all of ${t.project}`)));
  return el('details', '', keyed(el('summary', '', task, el('span', 'chain', ...chain(t)), icon('open')), `task ${idOf(t)}`), more);
}
const rows = new Map();
const rowKey = (t) => JSON.stringify({ ...t, worked: t.hard ? t.worked : 0 });
/** Two projects can have a task by one name. */
const idOf = (t) => (t.key ? `${t.key} ${t.id}` : t.id);
function row(t) {
  const key = rowKey(t);
  const old = rows.get(idOf(t));
  if (old?.key === key) return old.node;
  const node = build(t);
  rows.set(idOf(t), { key, node });
  return node;
}

const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** One line for everything the accounts bring up, with the detail behind it. */
function doubts(b) {
  const same = b.groups.done.filter((t) => t.account);
  const box = $('doubts');
  box.hidden = !same.length && !b.accounts.length;
  if (box.hidden) return;
  const said = [same.length && `${many(same.length, 'check')} came from the same GitHub account as the work`, b.accounts.length && `${many(b.accounts.length, 'name')} came from more than one account`].filter(Boolean).join(', and ');
  part('doubts', [said, same, b.accounts], () => {
    const list = el('ul', '');
    for (const t of same) list.append(el('li', '', el('code', '', t.id), ` ${t.result.who.label} and ${t.check.who.label}, both sent in by @${t.account}`));
    for (const { person: name, logins } of b.accounts) list.append(el('li', '', `${name}: ${logins.map((l) => `@${l}`).join(', ')}`));
    return [el('summary', '', icon('warn'), el('span', '', said), icon('open')), el('div', '', el('p', '', 'Names are what each writer typed. The account is GitHub’s own record of who sent it in.'), list)];
  });
}

const GROUPS = { trouble: 'Needs someone', check: 'Waiting for a check', working: 'Being worked on', open: 'Open', done: 'Done' };
/** What each heading means, for someone who sees it for the first time. */
const MEANS = { trouble: 'Stuck, or not heard from in a while', check: 'Finished, but nobody else has tried it yet', working: 'Someone is on it', open: 'Nobody is on it yet' };
const SAID = { trouble: 'need someone', check: 'to check', working: 'being worked on', open: 'open', done: 'done' };
const STATE = { untested: 'not checked yet', checked: 'checked', dead: 'dead end' };
const SHOWN = 100;
const FEW = { projects: 12, areas: 8, done: 10, findings: 6, people: 12, events: 8 }; // shown before the rest are asked for

function summary(b) {
  if (b.problem) return b.problem + (b.groups ? ' Showing the last copy.' : '');
  if (!b.groups) return '';
  const counts = Object.keys(SAID).filter((key) => b.groups[key].length).map((key) => `${b.groups[key].length} ${key === 'trouble' && b.groups[key].length === 1 ? 'needs someone' : SAID[key]}`);
  return (counts.join(', ') || 'Nothing on the board yet') + (b.settings.check === 'off' ? '. Checking is off: nobody has to check finished work.' : '');
}

const both = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
/** A list that may be long, in a line that may not. */
const some = (names, max = 3, more = 0, least = false) => (names.length + more > max ? `${names.slice(0, max).join(', ')} and ${least ? 'at least ' : ''}${names.length + more - max} more` : both(names));
/** The dead ends under something: the server names a few and counts on, up to a point. */
const someDead = ({ dead, more, least }, max) => some(dead, max, more, least);
const roles = ({ does = [], checks = [] }, max) => [does.length && `${some(does, max)} ${does.length === 1 ? 'builds' : 'build'}`, checks.length && `${some(checks, max)} ${checks.length === 1 ? 'checks' : 'check'}`].filter(Boolean).join(', ');

let board = null;
const whole = new Set(); // the lists someone asked to see all of
const parts = new Map();
const keyed = (node, key) => {
  node.dataset.key = key;
  return node;
};
/** Rebuilds one part of the page, and only when what it shows is different: a refresh must not move or drop anything. */
function part(id, shows, make) {
  const key = JSON.stringify(shows);
  if (parts.get(id) === key) return;
  parts.set(id, key);
  const box = $(id);
  const at = box.contains(document.activeElement) && document.activeElement.dataset.key;
  const open = new Set([...box.querySelectorAll('details[open] summary')].map((node) => node.dataset.key));
  box.replaceChildren(...make());
  for (const node of box.querySelectorAll('[data-key]')) {
    if (open.has(node.dataset.key)) node.parentNode.open = true;
    if (at === node.dataset.key) node.focus({ preventScroll: true });
  }
}
/** The first few of a list, and a button for the rest. `items` finds the lines, so the keyboard goes on from the first new one. */
function few(name, all, items, text) {
  const open = whole.has(name);
  if (all.length <= FEW[name]) return [all, null];
  const button = keyed(el('button', 'all', open ? 'Show fewer' : text), `all ${name}`);
  button.type = 'button';
  button.addEventListener('click', () => {
    if (open) whole.delete(name);
    else whole.add(name);
    draw(board);
    const line = open ? null : document.querySelectorAll(items)[FEW[name]];
    if (!line) return;
    const to = line.querySelector('summary, button') ?? line;
    if (to === line) line.tabIndex = -1;
    to.focus();
  });
  return [open ? all : all.slice(0, FEW[name]), button];
}
/** A number in a table. None stays empty, so a glance finds what's there; a screen reader still hears it. */
const number = (n, tone = '') => el('span', n ? tone : 'hidden', String(n));
const done = (n, of) => el('span', 'much', el('span', of ? '' : 'soft', of ? `${n} of ${of}` : 'No tasks'), of ? bar(n / of) : null);
/** A table with its roles said out loud: on a phone its rows become grids, and a browser may then forget what they are. */
function table(cls, head, body) {
  const line = (tag, cells) => {
    const tr = el('tr', '', ...cells.map((cell, i) => {
      const node = el(tag === 'th' || !i ? 'th' : 'td', '', cell);
      node.setAttribute('role', tag === 'th' ? 'columnheader' : i ? 'cell' : 'rowheader');
      return node;
    }));
    return is(tr, 'row');
  };
  const is = (node, role) => (node.setAttribute('role', role), node);
  return is(el('table', cls, is(el('thead', '', line('th', head)), 'rowgroup'), is(el('tbody', '', ...body.map((cells) => line('td', cells))), 'rowgroup')), 'table');
}

/** The area in the address, so a narrowed page can be sent to someone; null for the whole board. '' is work in no area. */
const picked = () => new URLSearchParams(location.hash.slice(1)).get('area');
function pick(name) {
  if (name === null) history.pushState(null, '', location.pathname);
  else location.hash = `area=${name}`;
  if (board) draw(board);
}
/** Every area with work or rules, and how its work stands. "all" says who works where nothing else is said, so it's no area. */
function areasOf(b) {
  const rule = new Map((b.areas ?? []).map((a) => [a.name, a]));
  const from = (name, key) => (rule.get(name)?.[key].length ? rule.get(name) : rule.get('all'))?.[key] ?? [];
  const all = new Map();
  const at = (name) => all.get(name) ?? all.set(name, { name, does: from(name, 'does'), checks: from(name, 'checks'), trouble: 0, check: 0, working: 0, open: 0, done: 0 }).get(name);
  for (const name of rule.keys()) if (name !== 'all') at(name);
  for (const key of Object.keys(GROUPS)) for (const t of b.groups[key]) at(areaIn(b, t))[key] += 1;
  return [...all.values()].sort((x, y) => !x.name - !y.name || x.name.localeCompare(y.name));
}
const areaIn = (b, t) => t.area ?? (b.areas?.some((a) => a.name === t.id && a.name !== 'all') ? t.id : '');

function drawAreas(b, areas, only) {
  // One area is nothing to pick from. Who works there still fits on a line.
  const ruled = b.areas?.length ? b.areas.map((a) => `${a.name === 'all' ? 'Everywhere' : a.name}: ${roles(a, 20)}`).join('. ') : '';
  $('areas').hidden = areas.length < 2;
  $('who').hidden = areas.length > 1 || !ruled;
  set($('who'), ruled);
  $('whole').hidden = only === null;
  set($('only'), only === null ? '' : `Showing only ${only || 'work in no area'}`);
  if (areas.length < 2) return;
  // Too many to list: the ones where something is going on, still in their usual order.
  const busy = [...areas].sort((x, y) => (y.name === only) - (x.name === only) || y.trouble - x.trouble || y.check - x.check || y.working - x.working || y.open - x.open);
  const first = new Set(busy.slice(0, FEW.areas));
  part('places', [areas, only, whole.has('areas')], () => {
    const [shown, all] = few('areas', whole.has('areas') ? areas : [...areas].sort((x, y) => first.has(y) - first.has(x)), '#places tbody tr', `Show all ${areas.filter((a) => a.name).length} areas`);
    const body = table('places', ['Area', 'Who works there', 'Needs someone', 'To check', 'Being worked on', 'Done'], shown.map((a) => {
      const total = a.trouble + a.check + a.working + a.open + a.done;
      const button = keyed(el('button', '', a.name || 'No area'), `area ${a.name}`);
      button.type = 'button';
      button.setAttribute('aria-pressed', a.name === only);
      button.addEventListener('click', () => pick(a.name === only ? null : a.name));
      const does = el('span', 'does', roles(a));
      does.title = roles(a, Infinity);
      return [button, does, number(a.trouble, 'warn'), number(a.check), number(a.working), done(a.done, total)];
    }));
    return [el('div', 'rows', body, all)];
  });
}

function drawWork(b, only) {
  const mine = Object.fromEntries(Object.keys(GROUPS).map((key) => [key, b.groups[key].filter((t) => only === null || areaIn(b, t) === only).map((t) => (key === 'working' && !t.ahead ? { ...t, until: t.seen + (t.stays ?? b.settings.staleMinutes * 60_000) } : t))]));
  const shown = Object.keys(GROUPS).filter((key) => mine[key].length);
  part('work', [shown.map((key) => [key, mine[key].map(rowKey)]), b.totals, whole.has('done'), only], () => {
    return [
      ...shown.map((key) => {
        const [tasks, all] = key === 'done' ? few('done', mine.done.slice(0, SHOWN), '#done details', `Show all ${mine.done.length > SHOWN ? `the last ${SHOWN}` : mine.done.length}`) : [mine[key].slice(0, SHOWN), null];
        const total = b.totals?.[key] ?? mine[key].length;
        const more = total - SHOWN;
        const group = el('section', 'group', el('div', 'head', el('h2', '', GROUPS[key], el('span', '', String(total))), MEANS[key] ? el('p', 'means', MEANS[key]) : null), el('div', 'rows', ...tasks.map(row), all), more > 0 && (key !== 'done' || whole.has('done')) ? el('p', 'text soft', `and ${more} more: ${b.projects ? 'open a project to see its own' : 'run status in the terminal'}`) : null);
        group.id = key;
        return group;
      }),
      ...(shown.length ? [] : b.projects ? [el('p', 'empty', !b.projects.length || b.projects.some((p) => !p.counts) ? '' : 'Nothing is waiting for anyone, and nobody is working on anything.')] : only === null ? [el('p', 'empty', 'Ask an agent to start something, or run ', el('code', '', 'node .agent-board/board.mjs claim <task>'), '.')] : [el('p', 'empty', 'No tasks here yet.')]),
    ];
  });
}

function found(f) {
  const line = el('p', 'line', el('b', '', f.name), ` ${[f.kind, STATE[f.state]].filter(Boolean).join(', ')}`);
  const near = f.near ?? [];
  const sound = f.from.filter((name) => !near.includes(name));
  const by = el('p', 'when', f.who.full);
  return el('li', f.state === 'dead' ? 'dead' : '', line, f.text.length > 90 ? el('details', '', keyed(el('summary', 'words', f.text), `find ${f.name}`)) : el('p', 'words', f.text), // too long for two lines: open it to read on
    sound.length ? el('p', 'when', `Rests on ${some(sound)}`) : null,
    near.length ? el('p', 'when warn', `Rests on ${some(near)}, ${near.length === 1 ? 'a dead end' : 'which are dead ends'}`) : null,
    f.dead && !near.length ? el('p', 'when warn', `${f.dead.length === 1 ? 'A dead end' : 'Dead ends'} further down: ${someDead(f, 1)}`) : null,
    f.state === 'dead' && f.leads.length ? el('p', 'when warn', `Look again at ${some(f.leads)}, built on it`) : null, by);
}
function drawFindings(b) {
  $('found').hidden = !b.findings.length;
  $('look').hidden = b.findings.length <= FEW.findings;
  const words = $('look').hidden ? [] : $('look').value.toLowerCase().split(/\s+/).filter(Boolean);
  const match = b.findings.filter((f) => words.every((word) => [f.name, f.kind, STATE[f.state], f.text, f.who.full].join(' ').toLowerCase().includes(word)));
  set($('f').lastChild, String(match.length));
  part('findings', [match, words.length > 0, whole.has('findings')], () => {
    const [shown, all] = words.length ? [match.slice(0, SHOWN), null] : few('findings', match, '#findings li', `Show all ${match.length}`);
    return [el('ul', 'list', ...shown.map(found)), all, match.length ? null : el('p', 'soft', 'No finding has those words.')].filter(Boolean);
  });
}

function drawPeople(b) {
  // By name: this says who did what, and isn't a contest.
  const people = (b.people ?? []).filter((p) => p.done || p.helped || p.checked || p.caught).sort((x, y) => x.person.localeCompare(y.person));
  $('team').hidden = !people.length && !b.tokens;
  part('people', [people, b.apps, b.tokens, b.settings.check, whole.has('people')], () => {
    const [shown, all] = few('people', people, '#people .who tbody tr', `Show all ${people.length}`);
    const apps = [...(b.apps ?? [])].sort((x, y) => x.app.localeCompare(y.app));
    return [
      ...(people.length ? [table('who', ['Person', 'Done', 'Helped', 'Checked', 'Caught'], shown.map((p) => [el('span', '', p.person), number(p.done), number(p.helped), number(p.checked), number(p.caught)])),
      all,
      el('p', 'why', b.settings.check === 'off' ? 'Checking is off, so nobody else looked at what counts as done.' : 'Only checked work counts. Helped means a note, a finding or a caught mistake of theirs went into it.')] : []),
      ...(apps.length ? [table('apps', ['App', 'Right the first time'], apps.map((a) => [el('span', 'app', mark({ app: a.app }), a.app), `${a.first} of ${a.checked}`]))] : []),
      ...(b.tokens ? [table('apps', ['Tokens', 'Read', 'Written'], b.tokens.people.map((one) => [el('span', 'app', mark(one.who), one.who.label), one.read, one.written])), el('p', 'why', `${b.tokens.more ? `And ${b.tokens.more} more. ` : ''}Counted in full for ${b.tokens.counted} of ${b.tokens.results} results by agents.`)] : []),
    ].filter(Boolean);
  });
}

function drawEvents(b) {
  const kind = $('kind').value;
  const events = b.events.filter((e) => !kind || e.kind === kind);
  $('happened').hidden = !b.events.length;
  $('kind').parentNode.hidden = b.events.length <= FEW.events; // nothing to narrow
  part('events', [events, kind, whole.has('events')], () => {
    const [shown, all] = few('events', events, '#events li', 'Show earlier');
    return [
      el('ol', 'list', ...shown.map((e) => {
        const line = el('p', 'line', e.who ? el('b', '', e.who.person) : null, `${e.who ? ' ' : ''}${e.did} `, e.what ? el('b', '', e.what) : null);
        if (e.who) line.title = e.who.full;
        return keyed(el('li', 'did', e.who ? mark(e.who) : el('span', 'mark ring'), el('div', '', line, e.runSummary ? el('p', 'words', e.runSummary) : null, e.text ? el('p', 'words', e.text) : null, el('p', 'when', e.project ? `${e.project}, ` : null, ago(e.at)))), `${e.at} ${e.project ?? ''} ${e.did} ${e.what}`);
      })),
      all,
      events.length ? null : el('p', 'soft', `None of the last ${b.events.length} changes.`),
    ].filter(Boolean);
  });
}

const link = (key, text) => {
  const node = keyed(el('a', '', text), `open ${key}`);
  node.href = `/p/${key}/`;
  return node;
};

/** All projects on this computer: how each stands, and under it everything that is going on, whichever it's in. */
function drawProjects(b) {
  $('areas').hidden = !b.projects.length;
  set($('a'), 'Projects');
  part('places', [b.projects, whole.has('projects')], () => {
    // Too many to list: first the ones where something waits for someone.
    const busy = b.projects.length > FEW.projects && !whole.has('projects') ? [...b.projects].sort((x, y) => !y.counts - !x.counts || (y.counts?.trouble ?? 0) - (x.counts?.trouble ?? 0) || (y.counts?.check ?? 0) - (x.counts?.check ?? 0) || (y.last?.at ?? 0) - (x.last?.at ?? 0)) : b.projects;
    const [shown, all] = few('projects', busy, '#places tbody tr', `Show all ${b.projects.length} projects`);
    const body = table('places', ['Project', 'Last change', 'Needs someone', 'To check', 'Being worked on', 'Done'], shown.map((p) => {
      const name = link(p.key, p.name);
      if (p.color) {
        name.className = 'own';
        name.style.setProperty('--own', p.color);
      }
      const { last, counts = {} } = p;
      const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
      const said = p.problem ? el('span', 'does warn', p.counts ? "Can't be reached just now, so this is the last copy" : "Can't be read. Open it to see why") : p.waiting ? el('span', 'does', 'Reading…') : p.late ? el('span', 'does', 'No answer yet, so this is the last copy') : last ? el('span', 'does', last.who ? `${last.who.person} ` : '', `${last.did} `, last.what, last.what ? ', ' : '', ago(last.at)) : el('span', 'does', 'Nothing on the board yet');
      if (p.problem) said.title = p.problem;
      return [name, said, ...(p.counts ? [number(counts.trouble, 'warn'), number(counts.check), number(counts.working), done(counts.done, total)] : ['', '', '', ''])];
    }));
    return [el('div', 'rows', body, all)];
  });
  const spent = b.projects.filter((p) => p.tokens);
  $('team').hidden = !spent.length;
  set($('t'), 'Tokens');
  part('people', [spent], () => [table('apps', ['Project', 'Read', 'Written'], spent.map((p) => [p.name, p.tokens.read, p.tokens.written]))]);
}
function drawAll(b) {
  set($('repo'), 'All projects');
  document.title = 'All projects';
  document.body.classList.remove('loading');
  const waits = (key) => b.totals[key] ?? 0;
  const said = Object.keys(SAID).filter(waits).map((key, i) => `${i ? waits(key) : many(waits(key), 'task')} ${key === 'trouble' && waits(key) === 1 ? 'needs someone' : SAID[key]}`).join(', ');
  const unread = b.projects.filter((p) => p.waiting).length;
  const bad = b.projects.filter((p) => p.problem && !p.counts).length;
  // "Nothing is waiting" is only true once all of them were read.
  const parts = [`${many(b.projects.length, 'project')} on this computer${b.more ? `, and ${b.more} more not shown` : ''}`, said || (unread || bad ? '' : 'Nothing is waiting'), unread && `Still reading ${unread}`, bad && `${bad} can't be read`];
  set($('sum'), b.projects.length ? parts.filter(Boolean).join('. ') : 'No project on this computer has a board yet. If yours are in another folder, start the page again with: page --in <folder>');
  $('sum').classList.remove('warn');
  drawProjects(b);
  drawWork(b, null);
  drawEvents(b);
  tick();
}

function draw(b) {
  board = b;
  now = b.now;
  if (b.projects) return drawAll(b);
  $('back').hidden = !b.back;
  const { name = b.repo, about = '', color } = b.settings ?? {};
  set($('repo'), name);
  document.title = `${name} board`;
  $('about').hidden = !about;
  set($('about'), about);
  document.body.classList.toggle('own', !!color);
  if (color) document.body.style.setProperty('--own', color);
  set($('sum'), summary(b));
  $('sum').classList.toggle('warn', !!b.problem);
  document.body.classList.remove('loading');
  if (!b.groups) {
    for (const id of ['who', 'doubts', 'areas', 'found', 'team', 'happened']) $(id).hidden = true;
    return part('work', null, () => []);
  }
  $('online').hidden = !b.online;
  if (b.online) $('online').href = b.online;
  const areas = areasOf(b);
  const only = areas.length > 1 && areas.some((a) => a.name === picked()) ? picked() : null; // an address can say anything
  drawAreas(b, areas, only);
  doubts(b);
  drawWork(b, only);
  drawFindings(b);
  drawPeople(b);
  drawEvents(b);
  tick();
}

async function load(from = 'board.json') {
  try {
    draw(await (await fetch(from)).json());
  } catch {
    document.body.classList.remove('loading');
    set($('sum'), ['127.0.0.1', 'localhost'].includes(location.hostname) ? 'This page lost its connection. Start it again in the terminal.' : 'This page can’t get the board just now. Load it again in a moment.');
    $('sum').classList.add('warn');
  }
}
$('whole').addEventListener('click', () => {
  const at = keyFor(picked());
  pick(null);
  document.querySelector(`#places [data-key="${at}"]`)?.focus(); // the button is gone, so the keyboard goes back to the area
});
const keyFor = (name) => CSS.escape(`area ${name}`);
$('look').addEventListener('input', () => drawFindings(board));
$('kind').addEventListener('change', () => {
  drawEvents(board);
  tick();
});
addEventListener('hashchange', () => board && draw(board));
addEventListener('popstate', () => board && draw(board));
// This computer's own copy first, so there is something to read while git asks the remote.
const first = await (await fetch('last.json')).json().catch(() => null);
if (first?.groups) draw(first);
await load();
setInterval(() => document.hidden || load(), 10_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
