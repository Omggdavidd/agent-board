// What the browser runs for the first page: what needs you in any project, and who is at work where. Everything from a
// board was written by someone else, so it only ever becomes text here.
import { mini } from './home-minis.mjs';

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
let all = false;
let drawn = '';

const at = (one) => one.last?.at ?? 0;
const stir = (one, now) => one.needs?.length || one.team?.length || now - at(one) < QUIET || one.problem;

function row(one, now) {
  const team = one.team ?? [];
  const says = one.waiting ? 'Reading…' : one.problem ? short(one.problem, 120) : team.length ? team.slice(0, 3).map((a) => `${a.app ?? a.person}: ${a.says}`).join(' · ') : one.last ? `Nobody at work. Last change ${ago(now - at(one))}.` : 'Nothing on the board yet.';
  const needs = one.needs?.length ?? 0;
  return el('a.proj', { href: `p/${one.key}/`, 'data-key': one.key },
    el('span.what', {}, el('b', {}, one.name), el('small', { class: one.problem ? 'flag' : null }, says)),
    team.length ? el('span.crewed', { 'aria-hidden': 'true' }, team.slice(0, 3).map((a) => mini(a.app, a.mood, 30, one.key + a.key))) : el('span'),
    el('span.much', {}, needs ? el('span.n.hot', {}, `${needs} for you`) : one.today ? `${one.today} done today` : ''));
}

function draw(data) {
  const { now } = data;
  const order = [...data.projects].sort((a, b) => !!b.needs?.length - !!a.needs?.length || !!b.team?.length - !!a.team?.length || at(b) - at(a) || a.name.localeCompare(b.name));
  const needs = order.flatMap((one) => (one.needs ?? []).map((need) => ({ ...need, one })));
  const busy = order.reduce((n, one) => n + (one.team ?? []).reduce((m, a) => m + a.live, 0), 0);
  const places = order.filter((one) => one.team?.length).length;
  const live = order.filter((one) => stir(one, now));
  const rest = order.filter((one) => !stir(one, now));
  const shape = JSON.stringify([all, needs.map((n) => [n.title, n.one.key]), order.map((one) => [one.key, one.name, one.problem, one.waiting, one.today, one.team, one.needs?.length, ago(now - at(one))]), data.more]);
  document.title = `${needs.length ? `(${needs.length}) ` : ''}All projects`;
  if (shape === drawn) return;
  drawn = shape;
  const had = document.activeElement?.closest?.('[data-key]')?.dataset.key;
  const reading = order.some((one) => one.waiting);
  $('#main').replaceChildren(
    el('header', {}, el('h1', {}, needs.length ? `${count(needs.length, 'thing')} ${needs.length === 1 ? 'needs' : 'need'} you` : reading ? 'Looking at your projects…' : 'Nothing needs you'),
      el('p.sub', {}, busy ? `${count(busy, 'agent')} at work in ${count(places, 'project')}.` : order.length ? 'No agent is at work right now.' : '')),
    needs.length ? el('section.sec', { 'aria-label': 'What needs you' }, el('div.needs', {}, needs.slice(0, 8).map((need) => el('a.need.go', { href: `p/${need.one.key}/`, 'data-key': `need-${need.one.key}-${need.id}` }, el('span', {}, el('b', {}, short(need.title)), el('p', {}, need.one.name)), el('span.btn', {}, 'Open')))), needs.length > 8 ? el('p.mute', {}, `And ${needs.length - 8} more, in the projects below.`) : null) : '',
    order.length ? el('section.sec', {}, el('h2', {}, 'Your projects'), el('div.projs', {}, [...live, ...(all || !live.length ? rest : [])].map((one) => row(one, now))),
      rest.length && live.length ? el('button.link', { type: 'button', 'aria-expanded': String(all), on: () => { all = !all; draw(data); $('#main button.link')?.focus(); } }, all ? 'Show fewer' : `Show ${count(rest.length, 'quiet one')}`) : null,
      data.more ? el('p.mute', {}, `${data.more} more aren't shown. Start it with --in and a folder to see those.`) : null)
      : el('p.mute', {}, 'No project with a board was found on this computer. In a project: node .agent-board/board.mjs init'));
  if (had) [...document.querySelectorAll('[data-key]')].find((one) => one.dataset.key === had)?.focus({ preventScroll: true });
}

async function ask(url) { const got = await fetch(url); if (!got.ok) throw new Error(String(got.status)); return got.json(); }
async function turn() {
  if (!document.hidden) {
    try { draw(await ask('board.json')); $('#old').hidden = true; } catch { $('#old').hidden = false; $('#old').textContent = 'The app has stopped. Open it again.'; }
  }
  setTimeout(turn, 5_000);
}
document.addEventListener('visibilitychange', () => { document.body.classList.toggle('away', document.hidden); if (!document.hidden) ask('board.json').then(draw, () => {}); });
try { draw(await ask('last.json')); } catch { /* the next one may be fine */ }
turn();
