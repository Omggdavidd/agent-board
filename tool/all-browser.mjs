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
// Only the Mac app has this line to its own helper. In a browser, and on a phone, it isn't there.
const app = window.webkit?.messageHandlers?.board;
const ends = { here: 'Your Mac does not answer. Is it awake, and the app open?', app: 'It has stopped. Quit the app and open it again.', page: 'This page has stopped. Start it again in your terminal.' }[document.body.dataset.phone === 'here' ? 'here' : 'app' in document.body.dataset ? 'app' : 'page'];
const FEW = 4;
const STALE = 12 * 60_000; // what GitHub said longer ago is asked again, and until then the page says so
const when = (at) => { const then = new Date(at); return then.toDateString() === new Date().toDateString() ? then.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : Date.now() - at < 6 * 86_400_000 ? then.toLocaleDateString('en-GB', { weekday: 'long' }) : then.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }); };
let all = false;
let every = false; // all that needs you, or the first few
let drawn = '';

const at = (one) => one.last?.at ?? 0;
const stir = (one, now) => one.needs?.length || one.team?.length || now - at(one) < QUIET || one.problem;

function row(one, now) {
  const team = one.team ?? [];
  const says = one.waiting ? 'Reading…' : one.problem && !one.counts ? short(one.problem.replace(/:? *\b(?:fatal|error):.*$/s, '.'), 120)
    : one.problem ? "Can't be reached just now. This is the last copy." : one.late ? 'No answer yet. This is the last copy.'
    : team.length ? team.slice(0, 3).map((a) => `${a.mine || !a.app ? '' : `${a.person}'s `}${a.app ?? a.person}: ${a.says}`).join(' · ') : one.last ? `Nobody at work on the board. Last change ${ago(now - at(one))}.` : 'Nothing on the board yet.';
  const needs = one.needs?.length ?? 0;
  return el('a.place', { href: `p/${one.key}/`, 'data-key': one.key },
    el('span.what', {}, el('b', {}, one.name), el('small', { class: one.problem ? 'flag' : null }, says)),
    team.length ? el('span.crewed', { 'aria-hidden': 'true' }, team.slice(0, 3).map((a) => mini(a.app, a.mood, 30, one.key + a.key))) : el('span'),
    el('span.much', {}, needs ? el('span.n.hot', {}, `${needs} for you`) : one.today ? `${one.today} done today` : ''));
}

function draw(data) {
  const { now } = data;
  const order = [...data.projects].sort((a, b) => !!b.needs?.length - !!a.needs?.length || !!b.team?.length - !!a.team?.length || at(b) - at(a) || a.name.localeCompare(b.name));
  const needs = order.flatMap((one) => (one.needs ?? []).map((need) => ({ ...need, one })));
  const known = order.filter((one) => one.counts && !one.problem && !one.late); // who was at work in an old copy may be long gone
  const busy = known.reduce((n, one) => n + (one.busy ?? 0), 0);
  const places = known.filter((one) => one.busy).length;
  const hubs = order.map((one) => one.hub).filter(Boolean);
  const failed = hubs.filter((hub) => hub.failed);
  const asking = hubs.some((hub) => !hub.failed && !(now - hub.at < STALE));
  const since = Math.min(...failed.map((hub) => hub.at).filter(Boolean));
  const github = failed.length ? `GitHub could not be asked${failed.length < hubs.length ? ` about ${count(failed.length, 'project')}` : ''}${Number.isFinite(since) ? `, so what waits there is from ${when(since)}` : ', so what waits there is missing'}.` : '';
  const live = order.filter((one) => stir(one, now));
  const rest = order.filter((one) => !stir(one, now));
  const shape = JSON.stringify([all, every, needs.map((n) => [n.title, n.one.key]), order.map((one) => [one.key, one.name, one.problem, one.waiting, one.today, one.team, one.needs?.length, ago(now - at(one))]), data.more, asking, github]);
  document.title = `${needs.length ? `(${needs.length}) ` : ''}All projects`;
  if (shape === drawn) return;
  drawn = shape;
  const had = document.activeElement?.closest?.('[data-key]')?.dataset.key;
  const reading = order.some((one) => one.waiting);
  $('#main').replaceChildren(
    el('header.first', {}, el('div', {}, el('h1', {}, needs.length ? `${count(needs.length, 'thing')} ${needs.length === 1 ? 'needs' : 'need'} you` : reading || asking ? 'Looking at your projects…' : 'Nothing needs you'),
      el('p.sub', {}, busy ? `${count(busy, 'agent')} at work in ${count(places, 'project')}.` : order.length ? 'No agent is at work on a board right now.' : '', asking ? ' Asking GitHub what waits for you…' : '', github ? ` ${github}` : '')), app ? el('button.btn', { type: 'button', 'data-key': 'phone', on: openPhone }, 'Phone') : null),
    needs.length ? el('section.sec', { 'aria-label': 'What needs you' }, el('div.needs', {}, needs.slice(0, every || needs.length === FEW + 1 ? 99 : FEW).map((need) => el('a.need.go', { href: `p/${need.one.key}/`, 'data-key': `need-${need.one.key}-${need.id}` }, el('span', {}, el('b', {}, short(need.title)), el('p', {}, need.one.name)), el('span.btn', {}, 'Open')))), needs.length > FEW + 1 ? el('button.link', { type: 'button', 'data-key': 'every', 'aria-expanded': String(every), on: () => { every = !every; draw(data); } }, every ? 'Show fewer' : `Show ${needs.length - FEW} more`) : null) : '',
    order.length ? el('section.sec', {}, el('h2', {}, 'Your projects'), el('div.rows', {}, [...live, ...(all || !live.length ? rest : [])].map((one) => row(one, now))),
      rest.length && live.length ? el('button.link', { type: 'button', 'data-key': 'all', 'aria-expanded': String(all), on: () => { all = !all; draw(data); } }, all ? 'Show fewer' : `Show ${count(rest.length, 'quiet one')}`) : null,
      data.more ? el('p.mute', {}, `${data.more} more ${data.more === 1 ? "isn't" : "aren't"} shown. Start it with --in and a folder to see those.`) : null)
      : el('p.mute', {}, 'No project with a board was found on this computer. In a project: node .agent-board/board.mjs init'));
  if (had) [...document.querySelectorAll('[data-key]')].find((one) => one.dataset.key === had)?.focus({ preventScroll: true });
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
