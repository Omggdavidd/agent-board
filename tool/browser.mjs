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
const span = (at) => {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} days ago`;
};
const ago = (at) => {
  const node = el('time', '', span(at));
  node.dataset.at = at;
  return node;
};
const set = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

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
  if (t.state === 'claimed') return [person(t.holder, null, '', 'on it, heard ', ago(t.seen))];
  if (t.sentBack) return [person(t.sentBack.who, null, 'warn', 'sent it back')];
  const tried = t.notes.filter((n) => n.tried).at(-1);
  return tried ? [person(tried.who, null, '', 'tried it ', ago(tried.at))] : [];
}

const runs = (entry) => (entry?.ran ?? []).map(({ command, code, here, untracked }) => `${command} (exit ${code ?? 'unknown'}${here ? ', in their own folder' : ''}${untracked ? ', with files there that are not in the commit' : ''})`).join(', ');

/** The one line under a title, when there is something to know before opening the row. */
function hint(t) {
  if (t.stuck && !t.stale) return t.stuck.text;
  if (t.stale) return `${t.takers[0].toUpperCase()}${t.takers.slice(1)} can take it.`;
  if (t.outside) return `Taken outside ${t.outside}.`;
  if (t.check) return t.check.ran?.length ? `Ran ${runs(t.check)}` : t.check.checked;
  if (t.checking?.length) return `Being checked by ${t.checking.map((one) => one.who.full).join(', ')}`;
  if (t.state === 'to-check' && t.checks?.length) return `Usually checked by ${t.checks.join(', ')}.`;
  if (t.state !== 'open') return '';
  const tried = t.notes.filter((n) => n.tried).at(-1);
  return tried && tried.at >= (t.sentBack?.at ?? 0) ? tried.tried : (t.sentBack?.why ?? '');
}

function entry(who, what, at, where, parts) {
  const by = el('p', 'by', mark(who), el('b', '', what), el('span', '', who.full), ago(at), where ? el('code', '', where) : null);
  return el('div', 'entry', by, ...parts.filter(([, text]) => text).map(([label, text]) => el('p', 'text', label ? el('span', 'label', `${label} `) : null, text)));
}

function build(t, open) {
  const says = hint(t);
  const task = el('span', 'task', el('span', 'title', t.title || t.id), t.title ? el('span', 'id', t.id) : null, says ? el('span', 'hint', says) : null);
  if (t.hard) task.append(el('span', 'hint warn', `${t.tries} ${t.tries === 1 ? 'try' : 'tries'} and ${t.worked} min of work so far`));
  const more = el('div', 'more');
  if (t.result) more.append(entry(t.result.who, 'Did it', t.result.at, t.result.where, [['', t.result.text], ['Proof', t.result.proof], ['Ran', runs(t.result)]]));
  if (t.check) more.append(entry(t.check.who, t.check.ran?.length ? 'Checked it' : t.check.ran ? 'Said yes, ran nothing' : 'Said yes', t.check.at, t.check.where, [['', t.check.checked], ['Ran', runs(t.check)]]));
  if (t.account) more.append(el('p', 'text warn', `GitHub says one account, @${t.account}, pushed both the work and this check.`));
  if (t.sentBack) more.append(entry(t.sentBack.who, 'Sent it back', t.sentBack.at, '', [['', t.sentBack.why], ['Ran', runs(t.sentBack)]]));
  for (const n of [...t.notes].reverse()) more.append(entry(n.who, 'Note', n.at, n.where, [['', n.text], ['Tried', n.tried], ['Next', n.next], ['Asked for', n.need]]));
  for (const m of [...t.talk].reverse()) more.append(entry(m.who, 'Said', m.at, '', [['', m.text]]));
  if (!more.childNodes.length) more.append(el('p', 'text soft', 'Nobody has worked on it yet.'));
  const node = el('details', '', el('summary', '', task, el('span', 'chain', ...chain(t)), icon('open')), more);
  node.dataset.id = t.id;
  node.open = open.has(t.id);
  return node;
}
const rows = new Map();
function row(t, open) {
  const key = JSON.stringify({ ...t, worked: t.hard ? t.worked : 0 });
  const old = rows.get(t.id);
  if (old?.key === key) return old.node;
  const node = build(t, open);
  rows.set(t.id, { key, node });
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
  const list = el('ul', '');
  for (const t of same) list.append(el('li', '', el('code', '', t.id), ` ${t.result.who.label} and ${t.check.who.label}, both pushed by @${t.account}`));
  for (const { person: name, logins } of b.accounts) list.append(el('li', '', `${name}: ${logins.map((l) => `@${l}`).join(', ')}`));
  box.replaceChildren(el('summary', '', icon('warn'), el('span', '', said), icon('open')), el('div', '', el('p', '', 'Names are what each writer typed. The account is GitHub’s own record of who pushed.'), list));
}

const GROUPS = { trouble: 'Needs someone', check: 'Waiting for a check', working: 'Being worked on', open: 'Open', done: 'Done' };
const SAID = { trouble: 'need someone', check: 'to check', working: 'being worked on', open: 'open', done: 'done' };
const STATE = { untested: 'Not checked yet', checked: 'Checked', dead: 'Dead end' };
const SHOWN = 100;
const RECENT = 8; // changes shown before the rest are asked for

function summary(b) {
  if (b.problem) return b.problem + (b.groups ? ' Showing the last copy.' : '');
  if (!b.groups) return '';
  const counts = Object.keys(SAID).filter((key) => b.groups[key].length).map((key) => `${b.groups[key].length} ${key === 'trouble' && b.groups[key].length === 1 ? 'needs someone' : SAID[key]}`);
  return (counts.join(', ') || 'Nothing on the board yet') + (b.settings.check === 'off' ? '. Checking is off: nobody has to check finished work.' : '');
}

const both = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
function areaLine(a) {
  const parts = [];
  if (a.does?.length) parts.push(`${both(a.does)} ${a.does.length === 1 ? 'builds' : 'build'}`);
  if (a.checks?.length) parts.push(`${both(a.checks)} ${a.checks.length === 1 ? 'checks' : 'check'}`);
  return `${a.name}: ${parts.join(', ')}`;
}

let drawn = '';
let everything = false;
let board = null;
function draw(b) {
  board = b;
  now = b.now;
  set($('repo'), b.repo);
  document.title = `${b.repo} board`;
  for (const node of document.querySelectorAll('[data-at]')) set(node, span(+node.dataset.at));
  const { now: _, ...rest } = b;
  const same = JSON.stringify(rest);
  if (same === drawn) return;
  drawn = same;
  set($('sum'), summary(b));
  $('sum').classList.toggle('warn', !!b.problem);
  document.body.classList.remove('loading');
  const areas = b.areas ?? [];
  $('areas').hidden = !areas.length;
  set($('areas'), areas.length ? `Areas: ${areas.map(areaLine).join(' · ')}` : '');
  if (!b.groups) return $('work').replaceChildren();
  $('online').hidden = !b.online;
  if (b.online) $('online').href = b.online;
  doubts(b);
  const open = new Set([...document.querySelectorAll('#work details[open]')].map((node) => node.dataset.id));
  const focus = document.activeElement?.closest?.('#work details')?.dataset.id;
  const shown = Object.keys(GROUPS).filter((key) => b.groups[key].length);
  $('work').replaceChildren(
    ...shown.map((key) => {
      const tasks = b.groups[key];
      const left = tasks.length - SHOWN;
      return el('section', 'group', el('h2', '', GROUPS[key], el('span', '', String(tasks.length))), el('div', 'rows', ...tasks.slice(0, SHOWN).map((t) => row(t, open))), left > 0 ? el('p', 'text soft', `and ${left} more: run status in the terminal`) : null);
    }),
    ...(shown.length ? [] : [el('p', 'empty', 'Ask an agent to start something, or run ', el('code', '', 'node .agent-board/board.mjs claim <task>'), '.')]),
  );
  if (focus) [...document.querySelectorAll('#work details')].find((node) => node.dataset.id === focus)?.firstChild.focus();
  $('found').hidden = !b.findings.length;
  $('findings').replaceChildren(...b.findings.slice(0, 30).map((f) => el('li', '', el('p', 'line', el('b', '', f.name), ` ${STATE[f.state]}`), el('p', 'words', f.text), el('p', 'when', f.who.full))));
  $('happened').hidden = !b.events.length;
  $('all').hidden = everything || b.events.length <= RECENT;
  $('events').replaceChildren(
    ...b.events.slice(0, everything ? undefined : RECENT).map((e) => {
      const line = el('p', 'line', e.who ? el('b', '', e.who.person) : null, `${e.who ? ' ' : ''}${e.did} `, e.what ? el('b', '', e.what) : null);
      if (e.who) line.title = e.who.full;
      const item = el('li', 'did', e.who ? mark(e.who) : el('span', 'mark ring'), el('div', '', line, e.runSummary ? el('p', 'words', e.runSummary) : null, e.text ? el('p', 'words', e.text) : null, el('p', 'when', ago(e.at))));
      item.tabIndex = -1;
      return item;
    }),
  );
}

async function load(from = '/board.json') {
  try {
    draw(await (await fetch(from)).json());
  } catch {
    document.body.classList.remove('loading');
    set($('sum'), 'This page lost its connection. Start it again in the terminal.');
    $('sum').classList.add('warn');
    drawn = '';
  }
}
$('all').addEventListener('click', () => {
  everything = true;
  drawn = '';
  draw(board);
  $('events').children[RECENT]?.focus(); // the button is gone, so the keyboard goes on from the first new line
});
// This computer's own copy first, so there is something to read while git asks the remote.
const first = await (await fetch('/last.json')).json().catch(() => null);
if (first?.groups) draw(first);
await load();
setInterval(load, 10_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
