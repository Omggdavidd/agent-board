// What the browser runs for the page. Everything on the board and from GitHub was written by someone else, so it only
// ever becomes text here: no markup is built from it.
import { CREWS, CROWD, countOf, crewFor, headline, isBack, isToday, movesOf, needsOf, limitsNow, placed, roomSays, runWith, same, sortWaiting, tasksOf, teamOf, wallOf } from './home-view.mjs';
import { LOGOS } from './logos.mjs';

// A page that was started before an update doesn't know these files, and would say that it's reading the board forever.
const [{ color, mini, stage }, { around, guide: guideOf, stepsOf }] = await Promise.all([import('./home-minis.mjs'), import('./home-guide.mjs')]).catch((error) => {
  document.querySelector('#main p').textContent = 'The agent board was updated while this page was open. Stop it in your terminal with Ctrl-C, and start it again: node .agent-board/board.mjs page';
  throw error;
});

const $ = (selector, from = document) => from.querySelector(selector);
const NS = 'http://www.w3.org/2000/svg';
const node = (make, tag, set = {}, parts = []) => {
  const [name, ...classes] = tag.split('.');
  const one = make(name || 'div');
  if (classes.length) one.setAttribute('class', classes.join(' '));
  for (const [key, value] of Object.entries(set ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'on') one.addEventListener('click', value);
    else if (key === 'css') for (const [name2, v] of Object.entries(value)) one.style.setProperty(name2, v);
    else if (key === 'data') Object.assign(one.dataset, value);
    else one.setAttribute(key, value === true ? '' : value);
  }
  one.append(...parts.flat(Infinity).filter((part) => part != null && part !== false && part !== ''));
  return one;
};
const el = (tag, set, ...parts) => node((name) => document.createElement(name), tag, set, parts);
const svg = (tag, set, ...parts) => node((name) => document.createElementNS(NS, name), tag, set, parts);
const calm = matchMedia('(prefers-reduced-motion:reduce)');

// --- Pictures ---

const ICONS = { today: 'M3 9.5 10 4l7 5.5V16a1 1 0 0 1-1 1h-3.500v-4.500h-5V17H4a1 1 0 0 1-1-1z', work: 'M3 5.500h3v3H3zM3 12h3v3H3zM9.500 7H17M9.500 13.500H17', agents: 'M4 8h12v6H4zM7 14v2.500M13 14v2.500M7.500 10.500v1M12.500 10.500v1M10 8V4.500', wall: 'M2.500 4.500h15v11h-15zM2.500 10h15M8 4.500V10M12.500 10v5.500', stats: 'M4 16v-5M8 16V6M12 16V9M16 16V4', doc: 'M5 2.500h6.500L16 7v10.500H5zM11.500 2.500V7H16M8 11h5M8 14h5', git: 'M5 6.500v7M15 13.500V8q0-3-3-3H9.500M5 2.500a2 2 0 1 0 .01 0M5 13.500a2 2 0 1 0 .01 0M15 13.500a2 2 0 1 0 .01 0', health: 'M2.500 10.500H6l2-5 3.500 9 2-4h4', plus: 'M10 4v12M4 10h12', bad: 'm5 5 10 10M15 5 5 15' };
const icon = (name, size = 20) => svg('svg', { viewBox: '0 0 20 20', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
const logo = (app, size = 22) => {
  const [box, ...paths] = Object.hasOwn(LOGOS, app) ? LOGOS[app] : [];
  return box ? svg('svg', { viewBox: box, width: size, height: size, fill: 'currentColor', 'aria-hidden': 'true' }, paths.map(([d, light, dark]) => svg('path', { d, fill: dark ?? light }))) : el('span.letter', { 'aria-hidden': 'true' }, app[0]);
};

// --- Words ---

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const whole = (n) => Math.round(n).toLocaleString('en-US');
const usd = (n) => `$${whole(n)}`;
const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion` : n >= 1e6 ? `${whole(n / 1e6)} million` : whole(n));
const date = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const dayAt = (d) => new Date(`${d}T12:00`);
const time = (at) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const when = (at) => (isToday(at, Date.now()) ? time(at) : Date.now() - at < 6 * 86_400_000 ? new Date(at).toLocaleDateString('en-GB', { weekday: 'short' }) : date(at));
const long = (ms) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 && m < 600 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} days`; };
const short = (text, n = 60) => { const one = String(text ?? '').replace(/^\s*• /, '').replace(/([.!?:;,]?)\s*\n\s*(• )?/g, (_, end, dot) => `${end || (dot ? ';' : '')} `).replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n).replace(/\s\S*$/, '')}…` : one; };
const whoIs = (who) => (!who ? 'Nobody' : `${who.app ?? who.person}${who.app && !same(who.person, S.data.person) ? ` (${who.person})` : ''}`);

// --- What is known, and where the reader is ---

const PAGES = [['today', 'Today'], ['work', 'Work'], ['agents', 'Agents'], ['wall', 'Wall'], ['stats', 'Stats']];
const store = { get: (key) => { try { return localStorage.getItem(key); } catch { return null; } }, set: (key, value) => { try { localStorage.setItem(key, value); } catch { /* a private window: it's forgotten */ } } };
const S = { page: 'today', data: null, hub: null, tasks: [], team: [], needs: [], need: 0, view: store.get('view') === 'steps' ? 'steps' : 'tree', group: 'ready', picked: new Set(), how: 'usd', pay: store.get('pay') ?? '', more: false, crew: null };
const ready = () => S.hub?.issues?.groups?.ready ?? [];
const nextUp = () => S.tasks.filter((t) => t.is === 'next' && !t.waits);
const upNext = () => { const here = new Set(shownTeam().flatMap((one) => one.back)); return nextUp().filter((t) => !here.has(t)); };

function know(data) {
  const before = S.tasks;
  S.data = data;
  S.tasks = tasksOf(data);
  S.team = teamOf(S.tasks, { person: data.person, apps: Array.isArray(data.agents) ? data.agents : [], chats: data.chats ?? {}, now: data.now }).filter((one) => Array.isArray(data.agents) || one.mine || one.live); // until it's known which agents are here, nobody takes their places
  S.needs = needsOf(S.tasks, data.person, S.hub?.news?.waiting ?? [], data.now, data.decide);
  return before.length ? movesOf(before, S.tasks, data.now) : [];
}

// --- The frame ---

const tab = ([key, label]) => {
  const n = key === 'today' ? S.needs.length : key === 'work' ? ready().length : 0;
  return el('button.tab', { type: 'button', on: () => go(key), 'aria-current': S.page === key && 'page' }, icon(key), el('span', {}, label), n ? el(`span.n${key === 'today' ? '.hot' : ''}`, { 'aria-label': key === 'today' ? `${n} need you` : `${n} ready` }, n) : el('span'));
};
const mate = (one) => el('button.mate', { type: 'button', on: () => zoom(one.key) }, mini(one.app, one.mood, 24, one.key), el('span', {}, el('b', {}, one.app ?? one.person), el(`span${one.mood === 'ask' ? '.ask' : ''}`, {}, one.mine ? one.says : `${one.person}: ${one.says}`)));
const redraw = (at, key, parts) => { if (at.dataset.key === key) return; const had = [...at.querySelectorAll('button')].indexOf(document.activeElement); at.dataset.key = key; at.replaceChildren(...parts); if (had >= 0) at.querySelectorAll('button')[had]?.focus(); };
function frame() {
  const key = JSON.stringify([S.page, S.needs.length, ready().length, called(), S.team.map((one) => [one.key, one.mood, one.says])]);
  redraw($('#side'), key, [project(), el('button.start', { type: 'button', on: () => go('start') }, icon('plus', 17), 'Start work'), el('nav', { 'aria-label': 'Pages' }, PAGES.map(tab)), el('div.crew', {}, el('h3', {}, 'Your agents'), placed(S.team.filter((one) => one.mine), 20).map(mate)), helps(), el('p.local', {}, el('i'), el('span', {}, document.body.dataset.phone ? 'Runs on your computer. Only the phones you connected can look too.' : 'Runs on your computer. Nobody can open it from elsewhere.'))]);
  redraw($('#tabs'), key, PAGES.map(tab));
  document.title = `${S.needs.length ? `(${S.needs.length}) ` : ''}${PAGES.find(([name]) => name === S.page)?.[1] ?? (S.page === 'guide' ? 'How it works' : 'Start work')}, ${called()}`;
}
const GONE = document.body.dataset.phone === 'here' ? 'Your Mac does not answer. Is it awake, and the app open?' : 'app' in document.body.dataset ? 'It has stopped. Quit the app and open it again.' : 'This page has stopped. Start it again in your terminal.';
/** As it's called on the page with all of them, where two of one name are told apart. */
const called = () => document.body.dataset.name ?? S.data.settings?.name ?? S.data.repo;
/** The project's name, and under the app the way back to all of them. */
const MANY = location.pathname.startsWith('/p/');
const project = () => (MANY ? el('a.project.back', { href: '/' }, svg('svg', { viewBox: '0 0 20 20', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: 'M12.5 4.5 7 10l5.5 5.5' })), el('span', {}, el('small', {}, 'All projects'), called())) : el('div.project', {}, called()));
const helps = () => el('button.help', { type: 'button', on: () => go('guide'), 'aria-current': S.page === 'guide' && 'page' }, 'How it works');
const topbar = () => el('div.topbar', {}, project(), helps(), el('button.start', { type: 'button', on: () => go('start') }, 'Start work'));
function go(page) { location.hash = page; }
function draw({ top = false } = {}) {
  frame();
  const walking = $('.walks');
  $('#main').replaceChildren(topbar(), ...[VIEWS[S.page]()].flat(Infinity).filter(Boolean));
  if (walking?.childElementCount && $('.walks')) $('.walks').replaceWith(walking); // whoever is on the way goes on
  if (S.page === 'today' && $('.tree')) { fill(); requestAnimationFrame(wires); }
  if (top) scrollTo(0, 0);
}

// --- Something to hand to an agent: this page only reads, so it gives the words ---

/** The older way, for a phone: there the newer one only works over https. */
const byHand = (text, near) => { const box = el('textarea', { readonly: '', css: { position: 'fixed', opacity: 0 } }); box.value = text; near.after(box); box.select(); try { return document.execCommand('copy'); } catch { return false; } finally { box.remove(); near.focus(); } };
const copy = (words, label = 'Copy') => el('button.btn.main', { type: 'button', on: async (event) => { const button = event.currentTarget; const text = typeof words === 'function' ? words() : words; try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; } catch { button.textContent = byHand(text, button) ? 'Copied' : 'Select it and copy'; } setTimeout(() => { button.textContent = label; }, 2_000); } }, label);
const dialog = (...parts) => { const box = $('#box'); box.replaceChildren(el('button.shut', { type: 'button', 'aria-label': 'Close', on: () => box.close() }, '×'), ...parts.flat().filter(Boolean)); if (!box.open) box.showModal(); };
/** Words to paste. The part that only the agent needs stands back a little, and is copied along. */
const shownWords = (words) => words.split(/(node \.agent-board\/board\.mjs(?: [^\n.]*[^\n.\s])?)/).map((part, i) => (i % 2 ? el('span.cmd', {}, part) : part));
const hand = (title, words, after, app) => dialog(el('h2', {}, title), el('p.mute.gap', {}, app ? `Paste this in ${app}, in this project:` : 'Paste this in Claude Code, Codex or any of your agents, in this project:'), el('pre.words', { tabindex: 0 }, shownWords(words)), el('div.acts', {}, copy(words, 'Copy')), el('p.mute.gap', {}, after));
/** Normal or fast: what's chosen stays chosen until the page is opened again. */
function crewSwitch(tasks, changed) {
  const now = crewFor(S.crew, tasks);
  const about = el('span.mute', { 'aria-live': 'polite' }, CREWS[now].about);
  const buttons = Object.entries(CREWS).map(([key, { label }]) => el('button', { type: 'button', 'aria-pressed': String(key === now), on: () => {
    S.crew = key;
    for (const [i, name] of Object.keys(CREWS).entries()) buttons[i].setAttribute('aria-pressed', String(name === key));
    about.textContent = CREWS[key].about;
    changed?.();
  } }, label));
  return el('div.how', {}, el('div.seg', { role: 'group', 'aria-label': 'Which crew' }, buttons), about);
}
/** Words that end with a crew, with the choice of which one right above them. */
function handCrew(title, words, after, tasks) {
  const text = () => `${words}\n${runWith(crewFor(S.crew, tasks))}`;
  const box = el('pre.words', { tabindex: 0 }, shownWords(text()));
  dialog(el('h2', {}, title), el('div.gap', {}, crewSwitch(tasks, () => { box.replaceChildren(...shownWords(text())); })), el('p.mute.gap', {}, 'Paste this in Claude Code, Codex or any of your agents, in this project:'), box, el('div.acts', {}, copy(text, 'Copy')), el('p.mute.gap', {}, after));
}
const startIssues = (numbers) => handCrew(numbers.length === 1 ? `Start ${numbers[0]}` : `Start ${numbers.length} issues`, `Put GitHub ${numbers.length === 1 ? 'issue' : 'issues'} ${numbers.join(', ')} on the board. Show me the list first.\nStart with: node .agent-board/board.mjs plan --issues ${numbers.join(',')}`, 'It shows you the list first. Nothing starts before your yes, and then you can watch it here.', numbers.length);
const yourPicture = () => dialog(el('h2', {}, 'Your picture'), el('p.mute.gap', {}, 'Copy this to your terminal, in this project. Then type a space, drag a picture in, and press Enter:'), el('pre.words', { tabindex: 0 }, 'node .agent-board/board.mjs page --me'), el('div.acts', {}, copy('node .agent-board/board.mjs page --me ', 'Copy')), el('p.mute.gap', {}, 'It shows in all your projects, on this computer only. Your teammates don\'t get it. With "none" instead of a picture, your letter comes back.'));
/** Other tasks by what people call them: a number, or their title. */
const calls = (ids, most = 2) => `${ids.slice(0, most).map((id) => { const t = S.tasks.find((one) => one.id === id); return t ? (t.n ?? `"${short(t.title, 30)}"`) : id.split('/').at(-1).replace(/[-_]+/g, ' '); }).join(', ')}${ids.length > most ? ` and ${ids.length - most} more` : ''}`;
const startTask = (t, app) => hand(`Give ${t.n ?? `"${short(t.title, 40)}"`} to ${app ?? 'an agent'}`, `Do ${t.n ? `task ${t.n}` : 'this task'} from the board. Read what it says first. When it's done, hand it in with a test, so another agent can check it.\nStart with: node .agent-board/board.mjs claim ${t.id}`, 'The grey part is for your agent. The task shows up here as soon as it has started.', app);

// --- Today ---

const TRACK = [['build', 'Build'], ['check', 'Check'], ['done', 'Wall']];
const stepOf = { build: 0, fix: 0, ask: 0, wait: 1, check: 1, done: 2 };
function card(t) {
  const back = isBack(t, S.data.now);
  const at = back ? 0 : stepOf[t.is];
  const said = { build: t.says ? short(t.says, 90) : 'Started', fix: 'Fixing what came back', check: t.by ? `${whoIs(t.by)} built it` : '', wait: 'Finished. Waits for a check.', ask: 'Waits for your answer', done: `${whoIs(t.by)} built it${t.all.check ? `, ${whoIs(t.checker)} checked it` : ''}`, next: t.waits ? `Comes after ${calls(t.waits)}` : back ? 'Came back. Nobody fixes it yet.' : '' }[t.is];
  return [el('span.jt', {}, el('b.num', {}, t.n ?? ''), t.is === 'next' && !back ? null : el('span.track', { 'aria-hidden': 'true' }, TRACK.map(([, word], i) => el(`i${i === at ? '.now' : i < at ? '.was' : ''}`, {}, word))), S.view === 'steps' && t.who ? el('span.mk', {}, mini(t.who.app, t.quiet ? 'quiet' : ['ask', 'check', 'build', 'fix'].includes(t.is) ? t.is : 'still', 24, t.id)) : null), el('span.nm', {}, short(t.title)), t.is === 'next' && !t.waits && !back ? null : el(`span.st.${t.is}${back ? '.fix' : ''}`, {}, el('span.step', {}, t.quiet ? `No word for ${long(t.quiet)}` : said), t.is === 'fix' || back ? el('small', {}, short(back ? t.all.sentBack.why : t.says, 90)) : null)];
}
const jobs = new Map();
const words = { next: 'ready', build: 'being built', fix: 'being fixed', check: 'being checked', wait: 'waits for a check', ask: 'waits for your answer', done: 'done' };
function job(t) {
  let one = jobs.get(t.id);
  if (!one) { one = el('button', { type: 'button', on: () => proof(t.id) }); jobs.set(t.id, one); }
  const set = S.view === 'tree' && t.is === 'done';
  const key = JSON.stringify([set, S.view, t.is, t.says, t.title, t.by, t.checker, t.quiet && Math.round(t.quiet / 600_000), isBack(t, S.data.now)]);
  if (one.dataset.key !== key) { one.dataset.key = key; one.replaceChildren(...(set ? [el('i', { css: { '--c': color(t.by?.app) } }), t.n ?? short(t.title, 16), t.all.check ? el('i', { css: { '--c': color(t.checker?.app) } }) : null].filter(Boolean) : card(t).filter(Boolean))); }
  one.className = `job ${isBack(t, S.data.now) ? 'back' : t.is}${set ? ' set' : ''}${t.quiet ? ' quiet' : ''}`;
  one.style.setProperty('--ac', color(t.who?.app));
  one.setAttribute('aria-label', `${t.n ?? ''} ${t.title}: ${isBack(t, S.data.now) ? 'came back, and nobody fixes it yet' : words[t.is]}${t.who ? `, ${whoIs(t.who)}` : ''}`);
  return one;
}
const MOST = 3;
const LANES = [['next', 'Ready'], ['build', 'Building'], ['check', 'Checking'], ['ask', 'Needs you'], ['done', 'On the wall']];
const laneOf = { next: 'next', build: 'build', fix: 'build', wait: 'check', check: 'check', ask: 'ask', done: 'done' };
/** Puts every task where it is now. A node that moved keeps itself, so that it can glide there. */
function fill() {
  const used = new Set();
  const place = (at, list) => { if (!at) return; const nodes = list.map((t) => { used.add(t.id); return job(t); }); const now = [...at.children]; if (nodes.length !== now.length || nodes.some((one, i) => one !== now[i])) at.replaceChildren(...nodes); };
  if (S.view === 'tree') {
    const offers = [...upNext().map((t) => ({ n: t.n ?? 'this', title: t.title, go: (app) => startTask(t, app) })), ...ready().filter((one) => !S.tasks.some((t) => t.n === String(one.number))).map((one) => ({ n: one.number, title: one.title, go: () => startIssues([one.number]) }))];
    for (const one of shownTeam()) {
      const branch = $(`[data-agent="${CSS.escape(one.key)}"]`);
      if (!branch) continue;
      place($('[data-under]', branch), one.cards.slice(0, MOST));
      const over = one.cards.length - MOST;
      const unchecked = one.pile.filter((t) => t.is === 'wait').length;
      const still = one.pile.length - unchecked;
      const pile = [over > 0 && `${over} more`, unchecked && `${unchecked} finished, not checked`, still && `${still} went quiet`].filter(Boolean).join('\n');
      const more = $('.more', branch);
      if (more.textContent !== pile) { more.textContent = pile; more.hidden = !pile; }
      const box = $('.agentc', branch);
      const [first, ...rest] = one.sessions;
      const crowd = one.sessions.length >= CROWD;
      const gone = minis.of(one.key);
      const [away] = gone;
      const says = gone.length > 1 ? `${gone.length} are on their way` : away ? carries(away) : one.says;
      const key = JSON.stringify([one.mood, one.says, one.helpers, one.sessions]);
      if (box.dataset.key !== key) {
        box.dataset.key = key;
        box.className = `agentc ${one.mood}`;
        $('.face', box).replaceChildren(mini(one.app, one.mood, 46, first?.label ?? one.key));
        $('.times', box).textContent = crowd ? ` x${one.sessions.length}` : '';
        $('.hs', box).replaceChildren(...(rest.length && !crowd ? rest.map((each) => el('span', { data: { mini: each.label } }, mini(one.app, each.mood, 26, each.label))) : one.helpers && !rest.length ? [...Array.from({ length: Math.min(one.helpers, 6) }, (_, n) => mini(one.app, 'chat', 20, n)), el('small', {}, `${count(one.helpers, 'helper')}, last 3 min`)] : []));
      }
      if ($('.say', box).textContent !== says) $('.say', box).textContent = says;
      // Whoever walks isn't in its place. Where many share one place, the others are still there.
      $('.face', box).classList.toggle('out', !!away && !crowd && (!first || first.label === away.from.label));
      for (const each of box.querySelectorAll('[data-mini]')) each.classList.toggle('out', !!minis.out(each.dataset.mini));
      const slot = $('.slot', branch);
      const offer = one.mine && one.mood === 'free' && offers.shift();
      slot.hidden = !offer;
      if (offer) { slot.replaceChildren(el('b', {}, `Give it ${offer.n}`), short(offer.title)); slot.onclick = () => offer.go(one.app); }
    }
    const done = S.tasks.filter((t) => t.is === 'done').sort((a, b) => a.at - b.at);
    const fresh = done.filter((t) => isToday(t.at, S.data.now));
    const title = fresh.length || !done.length ? "Today's wall" : 'Last on the wall';
    if ($('.wallc h2').textContent !== title) $('.wallc h2').textContent = title;
    $('.wallc .none').hidden = done.length > 0;
    place($('[data-wall]'), fresh.length ? fresh.slice(-40) : done.slice(-12));
    place($('[data-next]'), upNext().slice(0, MOST));
  } else for (const [lane] of LANES) {
    const list = S.tasks.filter((t) => laneOf[t.is] === lane).sort((a, b) => b.at - a.at);
    place($(`[data-lane="${lane}"]`), list.slice(0, 8));
    $(`[data-n="${lane}"]`).textContent = list.length;
    $(`[data-more="${lane}"]`).textContent = list.length > 8 ? `and ${list.length - 8} more` : '';
  }
  for (const [id, one] of jobs) if (!used.has(id)) { one.remove(); jobs.delete(id); }
  you();
  const mine = S.team.filter((one) => one.mine);
  const { busy, free } = countOf(mine);
  const said = S.data.problem ?? (busy && mine.length === 1 ? `${mine[0].app ?? mine[0].person} is working. You don't have to watch.` : busy ? `${busy} of your ${count(mine.length, 'agent')} ${busy === 1 ? 'is' : 'are'} working. You don't have to watch.` : free ? `${count(free, 'agent is', 'agents are')} free. Give one something to do.` : mine.length ? 'Your agents went quiet. Nobody has written on the board for a while.' : 'No agent is on the board yet.');
  if ($('[data-working]').textContent !== said) $('[data-working]').textContent = said; // a screen reader reads it again each time it's set
}
const shownTeam = () => placed(S.team);
const carries = (walk) => { const n = S.tasks.find((one) => one.id === walk.id)?.n ?? 'it'; return walk.kind === 'wall' ? `Puts ${n} on the wall` : `Takes ${n} ${walk.kind === 'back' ? 'back' : 'over'}`; };
function you() {
  const at = $('#you');
  if (!at) return;
  const list = S.needs;
  S.need = list.length ? ((S.need % list.length) + list.length) % list.length : 0;
  const one = list[S.need];
  const older = sortWaiting(S.hub?.news?.waiting, S.data.now).older.length;
  const key = JSON.stringify([S.need, list.length, one?.id, one?.title, one?.why, older, !!S.hub?.news, S.data.picture]);
  if (at.dataset.key === key) return;
  at.dataset.key = key;
  const turn = (by) => () => { S.need += by; you(); $(`[data-turn="${by}"]`)?.focus(); };
  const act = !one ? el('button.btn.main', { type: 'button', on: () => go('start') }, 'Start work') : one.kind === 'ask' ? [el('button.btn.main', { type: 'button', on: () => answer(one) }, 'Answer'), el('button.btn', { type: 'button', on: () => proof(one.t.id) }, 'Read it all')] : one.kind === 'decide' ? el('button.btn.main', { type: 'button', on: () => dialog(el('h2', {}, 'Does it stand from now on?'), el('ul.gap', {}, S.data.decide.map((d) => el('li', {}, d.text))), el('p.mute.gap', {}, 'Type this in a terminal of your own, in this project. It asks you about each one:'), el('pre.words', { tabindex: 0 }, 'node .agent-board/board.mjs approve'), el('div.acts', {}, copy('node .agent-board/board.mjs approve')), el('p.mute.gap', {}, 'Your agents can’t say yes for you. Once you do, every one of them hears it.')) }, 'Decide') : one.kind === 'reviews' ? el('button.btn.main', { type: 'button', on: () => { S.allWaiting = true; draw(); $('[data-waiting]')?.scrollIntoView({ block: 'start' }); $('[data-waiting]')?.focus({ preventScroll: true }); } }, 'Show them') : one.kind === 'check' ? [el('button.btn.main', { type: 'button', on: () => hand('Get them checked', `Check the finished tasks on the board that you didn't build, one at a time: node .agent-board/board.mjs next\nRun each proof yourself. Say what you ran, and send back what doesn't hold.`, 'Use an agent that built none of them, or only a few: nobody can check their own work.') }, 'Get them checked'), el('button.btn', { type: 'button', on: () => look('steps') }, 'Show them')] : one.url ? el('a.btn.main', { href: one.url, target: '_blank', rel: 'noreferrer' }, one.button ?? 'Open on GitHub') : null;
  at.replaceChildren(el(`section.youc${list.length && ['ask', 'fix'].includes(one.kind) ? '.hot' : ''}`, { 'aria-label': 'What needs you' },
    el('div.me', {}, el('button.av', { type: 'button', 'aria-label': 'Change your picture', title: 'Change your picture', on: yourPicture }, S.data.picture ? el('img', { src: `me?${S.data.picture}`, alt: '' }) : S.data.person[0].toUpperCase()), el('h1', {}, list.length ? `${count(list.length, 'thing')} ${list.length === 1 ? 'needs' : 'need'} you` : older ? 'Nothing new needs you' : 'Nothing needs you'), list.length > 1 ? el('span.pg', {}, el('button', { type: 'button', data: { turn: -1 }, 'aria-label': 'Previous', on: turn(-1) }, '‹'), el('span.num', {}, `${S.need + 1} of ${list.length}`), el('button', { type: 'button', data: { turn: 1 }, 'aria-label': 'Next', on: turn(1) }, '›')) : null),
    el('div.qq', {}, el('b', {}, one ? short(one.title, 180) : !S.hub?.news ? 'Your agents have what they need. Still asking GitHub.' : S.hub.news.problem ? 'Your agents have what they need.' : older ? `${count(older, 'older thing still waits', 'older things still wait')} for you on GitHub, further down.` : 'Nobody waits for you, here or on GitHub.'), el('p', {}, one?.why ?? '')), el('div.acts', {}, act)));
  requestAnimationFrame(wires);
}
const answer = (one) => hand('Answer it', `About ${one.t.id} on the board: [write your answer here]`, 'Use the chat that asked. Once it goes on, this leaves your list.', one.t.who.app);

function numbers() {
  const days = S.data.stats?.usage?.days;
  const news = S.hub?.news?.numbers;
  const line = (value, text) => el('div', {}, el('b', {}, value), el('span', {}, text));
  const today = days?.at(-1);
  return el('div.nums', {}, news?.mine ? line(whole(news.mine / 30 * 7), 'changes of yours went in, a week') : null, !today ? line('…', 'counting your chats') : today.usd >= 1 ? line(usd(today.usd), 'worth of AI used today') : null, today && today.work >= 0.5 ? line(`${whole(today.work)} h`, 'of agent work today') : null);
}
const news = () => { const { happened = [], problem } = S.hub?.news ?? {}; return el('section.sec', {}, el('header', {}, el('h2', {}, 'While you were away')), happened.length ? el('ul.news', {}, happened.map((one) => el('li', {}, el('time', {}, when(one.at)), one.url ? el('a', { href: one.url, target: '_blank', rel: 'noreferrer' }, one.text) : el('span', {}, one.text)))) : el('p.mute', {}, problem ?? (S.hub?.news ? 'Nothing new on GitHub since yesterday.' : 'Asking GitHub…'))); };
const waiting = () => { const sorted = sortWaiting(S.hub?.news?.waiting, S.data.now); const all = [...sorted.now, ...sorted.older]; const list = all.slice(0, S.allWaiting ? all.length : Math.min(5, sorted.now.length || 5)); return el('section.sec', {}, el('header', {}, el('h2', { 'data-waiting': '', tabindex: '-1' }, 'Waiting for you on GitHub'), el('span.mute', {}, all.length ? `${sorted.now.length} from this week${sorted.older.length ? `, ${sorted.older.length} older` : ''}` : '')), list.length ? el('div.needs', {}, list.map((one) => el('div.need', {}, icon('git'), el('div', {}, el('b', {}, one.text), el('p', {}, one.why)), one.url ? el('a.btn', { href: one.url, target: '_blank', rel: 'noreferrer' }, one.button ?? 'Open') : null)), all.length > list.length ? el('button.link.fit', { type: 'button', on: () => { S.allWaiting = true; draw(); } }, `Show all ${all.length}`) : null) : el('p.mute', {}, S.hub?.news?.problem ?? (S.hub?.news ? 'Nothing there waits for you.' : 'Asking GitHub…'))); };
function today() {
  const pick = (view, label) => el('button', { type: 'button', data: { view }, 'aria-pressed': String(S.view === view), on: () => look(view) }, label);
  const tree = S.view === 'tree';
  const branch = (one) => el('div.branch', { data: { agent: one.key } }, el('button.agentc.free', { type: 'button', on: () => zoom(one.key) }, el('span.face'), el('b', {}, one.app ?? one.person, el('span.times'), one.mine ? '' : el('small', {}, ` ${one.person}`)), el('span.say'), el('span.hs')), el('div.under', {}, el('div.stack2', { data: { under: '' } }), el('button.slot', { type: 'button', hidden: true }), el('button.more', { type: 'button', hidden: true, on: () => look('steps') })));
  const hidden = S.team.length - shownTeam().length;
  return [S.seen || store.get('guide') ? null : newHere(), el('div.bar2', {}, el('p', { 'data-working': '', role: 'status' }), el('div.seg', { role: 'group', 'aria-label': 'How to show it' }, pick('tree', 'By agent'), pick('steps', 'By step'))),
    el('div.tree', {}, tree ? [svg('svg.wires', { 'aria-hidden': 'true' }), el('div.dots', { 'aria-hidden': 'true' }), el('div.walks', { 'aria-hidden': 'true' })] : null,
      el('section.head', { hidden: !tree }, numbers(), el('div', { id: 'you' }), el('div.upnext', {}, el('header', {}, el('h2', {}, 'Up next'), el('button.link', { type: 'button', on: () => go('work') }, ready().length ? `${ready().length} ready on GitHub` : 'All work')), el('div', { 'data-next': '' }), nextUp().length ? null : el('p.mute', {}, 'Nothing is waiting on the board.'))),
      tree ? [el('div.branches', { css: { '--n': Math.max(1, shownTeam().length) } }, shownTeam().map(branch)), hidden > 0 ? el('button.link.rest', { type: 'button', on: () => go('agents') }, `${count(hidden, 'more agent')}${S.team.slice(4).some((one) => one.tasks.length) ? '' : ', free'}`) : null, el('section.wallc', {}, el('header', {}, el('h2', {}, "Today's wall"), el('span.mute', {}, 'Left dot built it, right dot checked it.')), el('div', { 'data-wall': '' }), el('p.mute.none', { hidden: true }, 'Nothing here yet. A task lands on the wall once another agent has checked it.'))]
        : el('div.lanes', {}, LANES.map(([key, label]) => el(`section.lane${key === 'ask' ? '.hot' : ''}`, {}, el('header', {}, label, el('span', { data: { n: key } })), el('div', { data: { lane: key } }), el('span.more', { data: { more: key } }))))),
    S.hub?.news?.problem && !S.hub.news.waiting?.length && !S.hub.news.happened?.length ? el('p.mute', {}, S.hub.news.problem) : el('div.cols', {}, waiting(), el('aside', {}, news()))];
}
function look(view) { if (view === S.view) return; minis.stop(); glide(() => { S.view = view; store.set('view', view); draw(); }); $(`[data-view="${view}"]`)?.focus(); }

// --- What moves. Nothing does unless it happened on the board. ---

const paths = {};
function wires() {
  const at = $('.wires');
  const me = $('.youc');
  if (!at || !me) return;
  const box = $('.tree').getBoundingClientRect();
  const of = (one) => { const r = one.getBoundingClientRect(); return { l: r.left - box.left, x: r.left - box.left + r.width / 2, t: r.top - box.top, b: r.bottom - box.top }; };
  const Y = of(me);
  const W = of($('.wallc'));
  const thin = innerWidth <= 760;
  const lines = [];
  for (const branch of document.querySelectorAll('[data-agent]')) {
    const A = of($('.agentc', branch));
    const key = branch.dataset.agent;
    const m = A.t - 20;
    const s = Math.sign(A.x - Y.x);
    paths[key] = thin ? `M10 ${Y.b}V${A.t + 34}H${A.l}` : Math.abs(A.x - Y.x) < 10 ? `M${Y.x} ${Y.b}V${A.t}` : `M${Y.x} ${Y.b}V${m - 10}Q${Y.x} ${m} ${Y.x + 10 * s} ${m}H${A.x - 10 * s}Q${A.x} ${m} ${A.x} ${m + 10}V${A.t}`;
    paths[`${key} wall`] = thin ? '' : `M${A.x} ${A.b}V${W.t}`;
    lines.push([key, paths[key]], [`${key} wall`, paths[`${key} wall`]]);
  }
  at.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  const key = JSON.stringify(lines);
  if (at.dataset.key !== key) { at.dataset.key = key; at.replaceChildren(...lines.filter(([, d]) => d).map(([name, d]) => svg('path', { d, data: { w: name } }))); }
  minis.moved();
}
function dot(name, { back = false, hue } = {}) {
  const box = $('.dots');
  if (calm.matches || document.hidden || !box || !paths[name]) return;
  const one = el('i', { css: { 'offset-path': `path("${paths[name]}")`, background: hue } });
  box.append(one);
  const ends = back ? ['100%', '0%'] : ['0%', '100%'];
  one.animate([{ offsetDistance: ends[0], opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .88 }, { offsetDistance: ends[1], opacity: 0 }], { duration: 1_000, easing: 'cubic-bezier(.45,0,.55,1)' }).finished.finally(() => one.remove());
  const wire = $(`[data-w="${CSS.escape(name)}"]`);
  wire?.classList.add('lit');
  setTimeout(() => wire?.classList.remove('lit'), 1_000);
}
/** What the characters need to know to walk: where everything is on the page right now. */
const placeIn = (one) => { const all = $('.tree').getBoundingClientRect(); const r = one.getBoundingClientRect(); return { l: r.left - all.left, r: r.right - all.left, t: r.top - all.top, x: r.left - all.left + r.width / 2 }; };
const branchOf = (key) => $(`[data-agent="${CSS.escape(key ?? '')}"]`);
const miniOf = (key, label) => { const at = branchOf(key); return at && ($(`[data-mini="${CSS.escape(label ?? '')}"] .mini`, at) ?? $('.face .mini', at)); };
const minis = stage({
  calm: () => calm.matches, thin: () => innerWidth <= 760, width: () => $('.tree').getBoundingClientRect().width, layer: () => $('.walks'), known: (key) => S.view === 'tree' && !!branchOf(key),
  mini: miniOf, job: (id) => jobs.get(id),
  box: (key, label) => { const at = branchOf(key); return at && { ...placeIn($('.agentc', at)), x: placeIn(miniOf(key, label)).x }; },
  wall: (id) => { const brick = jobs.get(id); const at = $('.wallc'); return brick?.isConnected && at && { t: placeIn(at).t, x: placeIn(brick).x }; },
}, () => { if (S.page === 'today' && $('.tree')) fill(); });
calm.addEventListener('change', () => { if (calm.matches) minis.stop(); });
/** Changes the page, and lets what moved glide from where it was. */
function glide(change) {
  const was = new Map([...jobs].filter(([, one]) => one.isConnected).map(([id, one]) => [id, one.getBoundingClientRect()]));
  change();
  if (calm.matches || document.hidden) return;
  for (const [id, one] of jobs) {
    const a = was.get(id);
    if (!a || !one.isConnected || minis.carried(id)) continue;
    const b = one.getBoundingClientRect();
    const [x, y] = [a.left - b.left, a.top - b.top];
    if (Math.abs(x) + Math.abs(y) < 2) continue;
    const far = Math.hypot(x, y) > 120;
    one.style.zIndex = 6; // over whoever walks by, so that its words stay readable
    one.animate([{ transform: `translate(${x}px,${y}px)` }, ...(far ? [{ transform: `translate(${x / 2}px,${y / 2 - 16}px) rotate(${x > 0 ? -2.5 : 2.5}deg)`, offset: .5 }] : []), { transform: 'none' }], { duration: far ? 760 : 320, easing: far ? 'cubic-bezier(.6,0,.2,1)' : 'cubic-bezier(.23,1,.32,1)' }).finished.then(() => { one.style.zIndex = ''; }, () => {});
  }
}
function show(moves) {
  if (S.page !== 'today') return;
  minis.start();
  for (const move of moves.slice(0, 6)) {
    if (move.wall) dot(`${move.who} wall`, { hue: 'var(--ok)' });
    else if (move.back) dot(move.who, { hue: 'var(--back)' });
    else if (move.up) dot(move.who, { back: true, hue: 'var(--build)' });
    else if (move.who) dot(move.who, { back: move.note, hue: color(move.who.split('/').at(-1)) });
  }
}

// --- One agent, one task ---

function zoom(key) {
  const one = S.team.find((a) => a.key === key);
  if (!one) return;
  const about = (Array.isArray(S.data.agents) ? S.data.agents : []).find((a) => a.app === one.app);
  dialog(el('div.hd', {}, mini(one.app, one.mood, 72, one.key), el('div', {}, el('h2', {}, one.app ?? one.person), el('p.mute', {}, one.mine ? one.says : `${one.person}'s. ${one.says}`))),
    one.chats || one.helpers ? el('p.gap', {}, `${[one.chats && count(one.chats, 'chat'), one.helpers && count(one.helpers, 'helper')].filter(Boolean).join(' and ')} at work in this project right now.`) : null,
    one.tasks.length ? el('ul.facts', {}, one.tasks.slice(0, 8).map((t) => el('li', {}, el('button.link', { type: 'button', on: () => proof(t.id) }, `${t.n ?? ''} ${short(t.title, 70)}`), el('b', {}, t.quiet ? `quiet ${long(t.quiet)}` : words[t.is])))) : null, one.tasks.length > 8 ? el('p.mute', {}, `And ${one.tasks.length - 8} more, on the board's simple page.`) : null,
    about?.best ? el('p.gap', {}, el('b', {}, 'Best at '), el('span.mute', {}, about.best)) : null, about?.watch ? el('p.gap', {}, el('b', {}, 'Watch for '), el('span.mute', {}, about.watch)) : null);
}
/** How the runs went, in words. What was typed for it is one click further. */
const wentOf = (list) => { const bad = list.filter((run) => run.code !== 0).length; return list.length === 1 ? (bad ? 'Ran it: failed' : 'Ran it: passed') : `Ran it ${list.length} ways: ${bad ? `${bad} failed` : 'all passed'}`; };
function proof(id) {
  const t = S.tasks.find((one) => one.id === id);
  if (!t) return;
  const { result, check, sentBack } = t.all;
  // the story of how it got here: what was finished and sent back before the newest of each
  const earlier = S.data.events.filter((one) => one.what === t.id && ['finished', 'sent back'].includes(one.did) && one.at !== result?.at && one.at !== sentBack?.at).sort((a, b) => a.at - b.at);
  const ran = (list) => (list?.length ? el('details.ran', {}, el('summary', {}, wentOf(list)), list.map((run) => el('code', {}, run.command))) : null);
  const step = (who, mood, head, kind, text, runs) => el('li', {}, mini(who?.app, mood, 26), el('div', {}, el(`b${kind}`, {}, head), text ? el('p', {}, text) : null, ran(runs)));
  dialog(el('h2', {}, `${t.n ? `${t.n}. ` : ''}${t.title}`), el('ol.proof', {},
    t.is === 'ask' ? step(t.who, 'ask', `${whoIs(t.who)} asks`, '', t.says) : null,
    ['build', 'fix'].includes(t.is) ? step(t.who, t.quiet ? 'quiet' : t.is, `${whoIs(t.who)} ${t.is === 'fix' ? 'is fixing it' : 'is building it'}${t.quiet ? `, but no word for ${long(t.quiet)}` : ''}`, '', t.is === 'build' ? t.says : '') : null,
    earlier.map((one) => step(one.who, 'still', `${whoIs(one.who)} ${one.did === 'finished' ? 'built it' : 'sent it back'}`, one.did === 'finished' ? '' : '.bad', one.text, one.ran)),
    result ? step(result.who, 'still', `${whoIs(result.who)} ${earlier.length ? 'fixed it' : 'built it'}`, '', result.text || (result.ran?.length ? '' : result.proof), result.ran) : null,
    sentBack ? step(sentBack.who, 'still', `${whoIs(sentBack.who)} sent it back`, '.bad', sentBack.why, sentBack.ran) : null,
    t.is === 'check' ? step(t.checker, 'check', `${whoIs(t.checker)} is checking it`, '') : null,
    check ? step(check.who, 'still', `${whoIs(check.who)} checked it`, '.good', check.checked, check.ran) : null), t.all.tries && t.is === 'done' && !earlier.length ? el('p.mute', {}, t.all.tries === 1 ? 'It took a second try.' : `It took ${t.all.tries + 1} tries.`) : null, t.is === 'next' && !t.waits ? el('button.btn.main', { type: 'button', on: () => startTask(t) }, 'Give it to an agent') : null, el('p.mute.gap.small', {}, `Your agents know it as ${t.id}`));
}

// --- Work ---

const GROUPS = [['ready', 'Ready', 'says what done looks like'], ['almost', 'Almost there', 'something is missing'], ['built', 'Maybe done already', 'look before you start'], ['teammate', 'With someone', 'leave these'], ['answer', 'Waits for an answer', 'a person decides'], ['big', 'Too big', 'split these first']];
const ABOUT = { ready: 'Tick some, then start them. You see the list again before anything happens.', almost: 'Nobody could tell when these are finished. Add that, and they move to Ready.', built: 'Finished work says it fixes these. Look at them, then close them.', teammate: 'Someone has these. Starting them again would be double work.', answer: 'These stop at a question only a person can answer.', big: 'Too much for one agent. Let one split them into parts you can say yes to.' };
function work() {
  const { groups, problem } = S.hub?.issues ?? {};
  const board = S.tasks.filter((t) => t.is === 'next');
  const onBoard = board.length ? el('section.sec', {}, el('header', {}, el('h2', {}, 'On the board'), el('span.mute', {}, board.length)), el('div.rows', {}, board.map((t) => el('div.rowi.no', {}, el('span.block', {}, t.n ?? 'task'), el('span.t', {}, t.title, t.waits ? el('small', {}, `Comes after ${calls(t.waits, 9)}`) : null), t.waits ? null : el('button.btn', { type: 'button', on: () => startTask(t) }, 'Give it away'))))) : null;
  if (!groups) return [el('header', {}, el('h1', {}, 'Work'), el('p.sub', {}, problem ?? 'Reading your GitHub issues…')), onBoard];
  const total = Object.values(groups).reduce((n, list) => n + list.length, 0);
  const list = groups[S.group] ?? [];
  const ours = list.filter((one) => !one.outside && !one.hidden); // a stranger's words are for a person to read first
  const tray = el('div.tray', { hidden: !S.picked.size }, el('span', {}, el('b.num', {}, S.picked.size), ' chosen'), el('button.btn.main', { type: 'button', on: () => startIssues([...S.picked]) }, 'Start'));
  const pick = (n) => (event) => { if (event.currentTarget.checked) S.picked.add(n); else S.picked.delete(n); tray.hidden = !S.picked.size; $('b', tray).textContent = S.picked.size; };
  const row = (one) => { const inner = [el('span.block', {}, one.number), el('span.t', {}, one.title, el('small', {}, [one.hidden && 'Has words that GitHub hides. Read it first. ', S.group === 'ready' ? `Opened ${one.age < 1 ? 'today' : one.age < 21 ? `${count(one.age, 'day')} ago` : one.age < 90 ? `${Math.round(one.age / 7)} weeks ago` : `${Math.round(one.age / 30)} months ago`} by ${one.by ?? 'someone'}` : one.why])), el('a.s', { href: one.url, target: '_blank', rel: 'noreferrer' }, 'Open')]; if (S.group !== 'ready') return el('div.rowi.no', {}, inner); const box = el('input', { type: 'checkbox', checked: S.picked.has(one.number) }); box.checked = S.picked.has(one.number); box.addEventListener('change', pick(one.number)); return el('label.rowi', {}, box, inner); };
  return [el('header', {}, el('h1', {}, `${whole(total)} open ${total === 1 ? 'issue' : 'issues'}, sorted for you`), el('p.sub', {}, ABOUT[S.group])), onBoard,
    el('div.split', {}, el('div.groups', {}, GROUPS.map(([key, label, about]) => el('button.group', { type: 'button', data: { group: key }, 'aria-pressed': String(S.group === key), on: () => { S.group = key; S.more = false; draw(); $(`[data-group="${key}"]`)?.focus(); } }, el('b', {}, groups[key]?.length ?? 0), el('span', {}, label, el('small', {}, about))))),
      el('div.sec', {}, list.length ? el('div.rows', {}, (S.more ? list : list.slice(0, 15)).map(row)) : el('p.mute', {}, 'None.'), list.length > 15 && !S.more ? el('button.link', { type: 'button', on: () => { S.more = true; draw(); } }, `Show all ${list.length}`) : null,
        S.group === 'big' && ours.length ? el('button.btn.main.fit', { type: 'button', on: () => hand('Split the first ones', `Read GitHub issues ${ours.slice(0, 5).map((one) => one.number).join(', ')}. Split each into parts that one agent can finish, as a plan for the board: node .agent-board/board.mjs plan\nShow me the list first. Add nothing before my yes.`, 'You see the parts before anything is added.') }, 'Split the first ones') : null)), tray];
}

// --- Agents ---

function agents() {
  const list = Array.isArray(S.data.agents) ? S.data.agents : null;
  const mine = placed(S.team.filter((one) => one.mine), 20);
  const others = S.team.filter((one) => !one.mine);
  const about = (app) => list?.find((one) => one.app === app);
  const more = (list ?? []).filter((one) => one.state !== 'here');
  const record = (app) => S.data.apps?.find?.((one) => same(one.app, app));
  const row = (one) => { const a = one.mine ? about(one.app) : null; const r = one.mine ? record(one.app) : null; const unchecked = one.tasks.filter((t) => t.is === 'wait').length; return el('article.agent', {}, mini(one.app, one.mood, 42, one.key), el('div', {}, el('b.big', {}, one.app ?? one.person), el('p', {}, one.mine ? one.says : `${one.person}'s. ${one.says}`), a?.version ? el('p.small', {}, `Version ${a.version}`) : null, one.helpers ? el('div.helpers', {}, Array.from({ length: Math.min(6, one.helpers) }, () => mini(one.app, 'build', 20)), count(one.helpers, 'helper')) : null), el('div', {}, a?.best ? el('p', {}, el('b', {}, 'Best at '), a.best) : one.mine ? el('p', {}, 'Not measured yet.') : el('p', {}, one.tasks[0] ? short(one.tasks[0].title, 80) : ''), a?.watch ? el('p', {}, el('b', {}, 'Watch for '), a.watch) : null), el('div', {}, r?.checked ? el('p', {}, el('b', {}, `${r.first} of ${r.checked}`), ' right first time in this project') : one.mine ? el('p', {}, 'No checked work in this project yet.') : null, unchecked ? el('p', {}, `${unchecked} finished, not checked yet`) : null)); };
  return [el('header', {}, el('h1', {}, headline(mine)), el('p.sub', {}, 'What each is good at comes from our own tests, in small numbers. Your own work here counts more, and shows on the right.')), el('div.agents', {}, mine.map(row)),
    others.length ? el('section.sec', {}, el('h2', {}, "Your teammates' agents"), el('div.agents', {}, others.map(row))) : null,
    more.length ? el('section.sec', {}, el('h2', {}, 'Connect another'), el('div', {}, more.map((one) => el('div.connect', {}, logo(one.app, 22), el('div', {}, el('b', {}, one.app), el('p.mute', {}, one.get)))))) : !list ? el('p.mute', {}, 'Looking for other agents on this computer…') : null];
}

// --- Wall ---

function wall() {
  const days = wallOf(S.tasks);
  const all = days.reduce((n, day) => n + day.list.length, 0);
  if (!all) return [el('header', {}, el('h1', {}, 'Nothing here yet'), el('p.sub', {}, 'Each finished task becomes a brick, once a different agent has checked it. Nothing lands here on an agent\'s word alone.'))];
  const checked = days.reduce((n, day) => n + day.list.filter((t) => t.all.check).length, 0);
  return [el('header', {}, el('h1', {}, `${count(all, 'brick')}, ${checked === all ? 'all checked' : `${checked} checked`}`), el('p.sub', {}, 'Every brick is finished work. Press one to see who built it, who checked it, and what they ran.')),
    days.map((day) => el('section.sec', {}, el('header', {}, el('h2', {}, new Date(day.at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })), el('span.mute', {}, count(day.list.length, 'task'))), el('div.bricks.big', { css: { '--w': 4 } }, day.list.map((t) => el('button.brick', { type: 'button', on: () => proof(t.id) }, el('span.t', {}, t.title), el('span.m', {}, el('span', {}, t.n ?? ''), el('span.marks', {}, mini(t.by?.app, 'free', 22), t.all.check ? mini(t.checker?.app, 'free', 22) : null)))))))];
}

// --- Limits ---

const room = () => {
  const now = Date.now();
  const got = S.room && { ...S.room, apps: limitsNow(S.room.apps, now) };
  const row = (one) => el('div.rl', {}, el('span', {}, one.name), el(`span.ticks2${one.left <= 0 ? '.none' : one.left <= 20 ? '.low' : ''}`, { css: { '--n': `${one.left}%` }, 'aria-hidden': 'true' }), el('b', {}, one.left <= 0 ? 'None left' : `${one.left}% left`),
    el('p', {}, one.resets ? `Resets in ${long(one.resets - now)}, ${new Date(one.resets).toLocaleDateString('en-GB', { weekday: 'long', ...(one.resets - now > 6 * 86_400_000 ? { day: 'numeric', month: 'long' } : {}) })} at ${time(one.resets)}.` : one.anew ? 'It was reset since.' : '', one.out ? ` At this pace it runs out in ${long(one.out - now)}.` : one.fine ? ' At this pace it lasts until then.' : ''));
  return el('section.sec', { 'aria-label': "What's left of your limits" }, el('header', {}, el('h2', {}, "What's left"), el('span.mute', {}, got?.at ? `Asked at ${time(got.at)}` : '')),
    !got?.apps.length ? el('p.mute', {}, !got || got.asking ? 'Asking your agents, which takes a few seconds…' : 'None of your agent apps could be asked here.') : [el('p.roomsays', {}, roomSays(got.apps, now, got.asking, long)), el('div.room', {}, got.apps.map((one) => el('div.rapp', {}, el('b', {}, mini(one.app, 'free', 30), one.app), one.limits ? el('div', {}, one.limits.map(row), now - one.at > 3_600_000 ? el('p.seen', {}, `Seen ${long(now - one.at)} ago, ${one.app === 'Codex' ? 'in its last chat here' : 'when it last answered'}.`) : null) : el('p.mute', {}, one.problem)))), got.asking ? el('p.mute', {}, 'Still asking the others…') : null]);
};
async function askRoom() {
  let soon = 60_000;
  if (!document.hidden && S.page === 'stats') {
    try { const got = await ask('limits.json'); if (got.asking) soon = 1_500; S.room = got; const at = $('[aria-label="What\'s left of your limits"]'); const next = room(); if (at && at.textContent !== next.textContent) at.replaceWith(next); } catch { /* asked again in a minute */ }
  } else soon = 1_000;
  setTimeout(askRoom, soon);
}

// --- Stats ---

function stats() {
  const { usage, counting, problem, pushes = {} } = S.data.stats ?? {};
  if (!usage) return [room(), el('header', {}, el('h1', {}, counting?.of ? `Counting your chats, ${Math.round(counting.done / counting.of * 100)}%` : 'Counting your chats'), el('p.sub', {}, problem ?? 'The first time it reads a whole month, which can take a minute. After that only what is new. Nothing of it leaves this computer.'))];
  const days = usage.days;
  const sum = (get) => days.reduce((n, day) => n + get(day), 0);
  const all = (day) => day.tokens.reduce((a, b) => a + b, 0);
  const cost = sum((d) => d.usd);
  const hours = sum((d) => d.work);
  const on = sum((d) => d.on);
  if (!hours && !cost) return [room(), el('header', {}, el('h1', {}, 'Nothing counted yet'), el('p.sub', {}, 'Numbers show up here once Claude Code or Codex has worked on this computer.'))];
  const merged = S.hub?.news?.numbers;
  const merges = Object.fromEntries((merged?.merged ?? []).map(({ day, count: n }) => [day, n]));
  const HOW = { usd: ['Worth', (d) => d.usd, usd], tokens: ['Tokens', all, big], work: ['Agent hours', (d) => d.work, (n) => `${n.toFixed(n < 10 ? 1 : 0)} h`], push: ['Sent to GitHub', (d) => pushes[d.d] ?? 0, (n) => `${n}`], merge: ['Went in', (d) => merges[d.d] ?? 0, (n) => `${n}`] };
  const [, get, say] = HOW[S.how];
  const top = Math.max(...days.map(get));
  const best = days.reduce((a, b) => (b.work > a.work ? b : a));
  const peak = days.reduce((a, b) => (b.peak > a.peak ? b : a));
  const apps = [...new Set(days.flatMap((d) => Object.keys(d.apps)))].sort();
  const fig = (value, label, about) => el('div.fig', {}, el('b', {}, value), el('span', {}, label), el('small', {}, about));
  const tell = el('p.read', { 'aria-live': 'polite' }, 'Busiest day: ', el('b', {}, date(dayAt(best.d))), `, ${whole(best.work)} agent hours and up to ${best.peak} at the same time.`);
  const bar = (d) => { const value = get(d); const parts = S.how === 'usd' ? apps.map((app) => [color(app), d.apps[app] ?? 0]) : [['#a39c92', value]]; const words2 = `${date(dayAt(d.d))}: ${say(value)}`; const more = () => tell.replaceChildren(el('b', {}, date(dayAt(d.d))), `: ${usd(d.usd)}, ${big(all(d))} tokens, ${d.work.toFixed(1)} agent hours, ${count(d.you, 'message')} from you.`); const one = el('button.bar', { type: 'button', 'aria-label': words2, on: more }, parts.filter(([, n]) => n > 0).map(([hue, n]) => el('i', { css: { '--c': hue, height: `${top ? n / top * 100 : 0}%` } }))); one.addEventListener('pointerenter', more); one.addEventListener('focus', more); return one; };
  const tokens = sum(all);
  const again = sum((d) => d.tokens[1]);
  const wrote = sum((d) => d.tokens[4]);
  const top5 = usage.projects.slice(0, 5);
  const rest = usage.projects.slice(5).reduce((n, p) => n + p.usd, 0);
  const worth = el('output', {});
  const paid = () => { const n = Number(String(S.pay).replace(/[^\d.]/g, '')); worth.textContent = n ? `${usd(cost)} worth of AI for ${usd(n)} paid, ${(cost / n).toFixed(cost / n < 10 ? 1 : 0)} times as much.` : ''; };
  const input = el('input', { id: 'pay', inputmode: 'decimal', placeholder: '$ a month', value: S.pay });
  input.addEventListener('input', () => { S.pay = input.value; store.set('pay', S.pay); paid(); });
  paid();
  const first = days.find((d) => d.work || d.usd) ?? days[0];
  return [el('header.hero', {}, el('p', {}, `Your agents worked ${whole(hours)} hours in 30 days. For ${whole(sum((d) => d.away))} hours they worked without you.`), el('p.sub', {}, `${date(dayAt(first.d))} to ${date(dayAt(days.at(-1).d))}, ${apps.join(' and ')}, in all your projects on this computer.`)),
    room(),
    el('section.lines', {}, fig(usd(cost), 'worth of AI used', "What the same use would cost without your plans. It isn't your bill."), fig(`${whole(hours - on)} h`, 'more work than the clock had', `${whole(hours)} agent hours fit into ${whole(on)}, because they work side by side.`), merged?.mine !== undefined ? fig(whole(merged.mine / 30 * 7), 'changes of yours went in, a week', "A typical engineer at a small tech company gets 3.8 in. More isn't always better.") : fig(whole(sum((d) => d.helpers)), 'hours by helpers', 'The small agents that yours start themselves.'), fig(whole(Object.values(pushes).reduce((a, b) => a + b, 0)), 'times sent to GitHub', 'From this computer, in this project, in 30 days.')),
    el('section.sec', {}, el('header', {}, el('h2', {}, 'Day by day'), el('div.seg', { role: 'group', 'aria-label': 'What to show' }, Object.entries(HOW).map(([key, [label]]) => el('button', { type: 'button', data: { how: key }, 'aria-pressed': String(S.how === key), on: () => { S.how = key; draw(); $(`[data-how="${key}"]`)?.focus(); } }, label)))), tell,
      el('div.chart', {}, el('span.peak', {}, say(top)), el('div.plot', {}, days.map(bar)), el('div.ticks', {}, [0, 14, 29].map((i) => el('span', {}, date(dayAt(days[i].d)))))),
      S.how === 'usd' ? el('div.key', {}, apps.map((app) => el('span', {}, el('i', { css: { '--c': color(app) } }), `${app} ${usd(sum((d) => d.apps[app] ?? 0))}`))) : null,
      el('details', {}, el('summary', {}, 'Show it as a table'), el('table', {}, el('thead', {}, el('tr', {}, ['Day', 'Worth', 'Tokens', 'Agent hours', 'Sent to GitHub'].map((label) => el('th', { scope: 'col' }, label)))), el('tbody', {}, [...days].reverse().map((d) => el('tr', {}, el('td', {}, date(dayAt(d.d))), el('td', {}, usd(d.usd)), el('td', {}, big(all(d))), el('td', {}, d.work.toFixed(1)), el('td', {}, pushes[d.d] ?? 0))))))),
    el('section.sec', {}, el('h2', {}, 'Are your plans worth it?'), el('div.pay', {}, el('label', { for: 'pay' }, `All ${apps.join(' and ')} plans together`), input, worth), el('p.mute', {}, 'Stays on this computer.')),
    el('div.two', {}, el('section.sec', {}, el('h2', {}, 'Where it went'), el('div', {}, [...top5, ...(rest ? [{ name: 'Everything else', usd: rest }] : [])].map((p) => el('div.hb', {}, el('span', {}, p.name), el('i', { css: { width: `${p.usd / Math.max(...top5.map((one) => one.usd), rest) * 100}%` } }), el('b', {}, usd(p.usd)))))),
      el('section.sec', {}, el('h2', {}, `${big(tokens)} tokens`), el('div.stackbar', { 'aria-hidden': 'true' }, [['#6b655d', again], ['var(--check)', tokens - again - wrote], ['var(--ok)', wrote]].map(([hue, n]) => el('i', { css: { '--c': hue, flex: n } }))), el('ul.facts', {}, el('li', {}, el('span', {}, 'Read again from memory, the cheap kind'), el('b', {}, `${(again / tokens * 100).toFixed(0)}%`)), el('li', {}, el('span', {}, 'Read for the first time'), el('b', {}, `${((tokens - again - wrote) / tokens * 100).toFixed(1)}%`)), el('li', {}, el('span', {}, 'Written by your agents'), el('b', {}, big(wrote)))))),
    el('section.sec', {}, el('h2', {}, 'Your records'), el('ul.facts', {}, el('li', {}, el('span', {}, 'Most agents at the same time, helpers included'), el('b', {}, `${peak.peak}, on ${date(dayAt(peak.d))}`)), usage.longest ? el('li', {}, el('span', {}, 'Longest they kept going without you'), el('b', {}, `${long(usage.longest.to - usage.longest.from)}, on ${date(usage.longest.from)}`)) : null, el('li', {}, el('span', {}, 'Biggest day of agent work'), el('b', {}, `${whole(best.work)} hours, on ${date(dayAt(best.d))}`)))),
    el('details', {}, el('summary', {}, 'How each number is counted'), el('div.in', {}, el('p', {}, "Agent hours: the time between an agent's steps, in every chat and helper. A gap longer than five minutes doesn't count."), el('p', {}, 'Without you: an agent was working, and you wrote nothing in the ten minutes before or after.'), el('p', {}, `Worth: each answer counted once, at the public price of its model on ${date(dayAt(usage.priced))} ${usage.priced.slice(0, 4)}. New reading, memory and writing each have their own price.`), usage.unpriced ? el('p', {}, `${big(usage.unpriced)} tokens are left out of the price, as their model has none that is known here.`) : null, el('p', {}, 'The 3.8 changes a week to compare with: the middle engineer at small tech companies, in numbers that DX publishes (getdx.com/research/benchmarks).'), el('p', {}, 'Only Claude Code and Codex are counted: the others keep no such numbers here.'), el('p', {}, "What's left: Codex writes it down in its own logs. Claude Code is asked with its own command, /usage, which starts no model and uses no tokens. The pace is what was used so far, going on at the same speed. Your sign-ins are never read."), el('p', {}, 'There is no "time saved compared to you". In a 2025 study, developers felt 20% faster with AI while the clock said 19% slower, so a guess would flatter you.')))];
}

// --- Start ---

function start() {
  const door = (name, title, about, title2, text, after, give = hand) => el('button.door', { type: 'button', on: () => give(title2, text, after) }, icon(name, 30), el('b', {}, title), el('span', {}, about));
  const say = el('input', { type: 'text', 'aria-label': 'What should they build?', placeholder: 'Say what you want, in your own words' });
  const send = () => { if (say.value.trim()) handCrew('Start it', `${say.value.trim()}\n\nTurn this into tasks for the board: node .agent-board/board.mjs plan\nSay back what I want first, then show me the list.`, 'It says back what it understood, shows the list, and waits for your yes.'); else say.focus(); };
  say.addEventListener('keydown', (event) => { if (event.key === 'Enter') send(); });
  return [el('header', {}, el('h1', {}, 'What should they do?'), el('p.sub', {}, 'You get the words to paste in one of your agents. It shows you a list and waits for your yes. Then watch it here.')),
    el('div.say', {}, say, el('button.btn.main', { type: 'button', on: send }, 'Get the words')),
    el('section.sec', {}, el('h2', {}, 'Who builds it'), crewSwitch()),
    el('div.doors', {}, door('doc', 'From a document', 'A brief, notes or a design. It becomes a list of tasks.', 'From a document', 'Read docs/brief.md and turn it into tasks for the board: node .agent-board/board.mjs plan\nSay back what I want first, then show me the list.', 'Change docs/brief.md to where your document is.', handCrew),
      el('button.door', { type: 'button', on: () => go('work') }, icon('git', 30), el('b', {}, 'From GitHub issues'), el('span', {}, ready().length ? `${ready().length} look ready. Tick the ones you want.` : 'Sorted by what can be done with them now.')),
      door('health', 'Check its health', 'What fails, what is out of date, what nobody tests.', "Check this project's health", "Check this project's health: run its tests, and look for what fails, what has no test, what the docs say that is no longer true, and packages with known problems.\nShow me at most ten findings, each with how you saw it. Add nothing to the board before I pick.", 'You pick what is worth doing.'))];
}

// --- For whoever is new here ---

const seen = () => { S.seen = true; store.set('guide', 'seen'); };
/** One line on Today, until someone has opened the guide or said no. */
const newHere = () => el('div.new', {}, el('span', {}, 'New here? See what does what, and do your first task.'), el('button.btn.main', { type: 'button', on: () => go('guide') }, 'How it works'), el('button.btn', { type: 'button', on: () => { seen(); draw(); [...$('#main').querySelectorAll('button')].find((one) => one.offsetParent)?.focus(); } }, 'No thanks'));
let leave = null;
function tour() {
  if (leave) return;
  const was = S.view;
  S.view = 'tree'; // for the tour only: what someone chose comes back after it
  leave = () => {};
  seen();
  go('today');
  addEventListener('hashchange', () => requestAnimationFrame(() => { leave = around({ el, over: () => { leave = null; if (S.view !== was) { S.view = was; if (S.page === 'today') draw(); } if (S.page === 'today') (innerWidth > 760 ? $('#side .start') : $('.topbar .start'))?.focus(); } }); }), { once: true });
}
const guide = () => { seen(); return guideOf({ el, icon, mini, copy, go, tour, tasks: S.tasks, agents: S.data.agents, person: S.data.person }); };

const VIEWS = { today, work, agents, wall, stats, start, guide };

// --- Keeping up ---

async function ask(url) {
  const got = await fetch(url);
  if (got.status === 401) location.reload(); // this phone was taken off the list: then it's asked for a code
  if (!got.ok) throw Object.assign(new Error(String(got.status)), { said: got.status === 503 ? await got.text() : null });
  return got.json();
}
let drawn = '';
/** Only what changed is drawn again, and never under someone who is reading a dialog or typing. */
function update(moves) {
  const team = shownTeam().map((one) => one.key).join();
  const shape = { today: `${S.view}${team}${S.data.stats?.usage?.at ? 1 : 0}${S.hub?.at ?? ''}${nextUp().length > 0}${ready().length}`, work: JSON.stringify([S.hub?.issues, S.tasks.filter((t) => t.is === 'next').map((t) => t.id)]), agents: JSON.stringify([S.data.agents, S.team.map((one) => [one.key, one.mood, one.says, one.helpers])]), wall: JSON.stringify(S.tasks.filter((t) => t.is === 'done').map((t) => t.id)), stats: S.data.stats?.usage ? JSON.stringify([{ ...S.data.stats.usage, at: 0 }, S.data.stats.pushes, S.hub?.news?.numbers]) : JSON.stringify(S.data.stats), start: String(ready().length), guide: JSON.stringify(stepsOf(S.tasks, S.data.agents, S.data.person)) }[S.page];
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && document.activeElement.type !== 'checkbox' || (S.page === 'guide' && !getSelection().isCollapsed); // nor under someone who selects words
  const left = S.page === 'today' ? minis.take(moves) : moves;
  frame();
  if (`${S.page}${shape}` !== drawn && !typing) { const at = document.activeElement?.textContent; glide(() => draw()); drawn = `${S.page}${shape}`; if (at) [...$('#main').querySelectorAll('button')].find((one) => one.textContent === at)?.focus({ preventScroll: true }); } else if (S.page === 'today') { glide(fill); wires(); }
  if (moves.length) requestAnimationFrame(() => show(left));
}
async function turn() {
  if (!document.hidden) {
    try { const data = await ask('home.json'); gone = null; update(know(data)); } catch (error) { gone = error.said ?? GONE; const at = $('[data-working]'); if (at) at.textContent = gone; }
    note();
  }
  setTimeout(turn, 4_000);
}
async function hub() {
  let soon = 30_000;
  if (!document.hidden || !S.hub) {
    try { const got = await ask('github.json'); if (got.reading) soon = 1_500; S.hub = { ...got, at: `${got.news?.at ?? ''}${got.issues?.at ?? ''}` }; } catch { soon = 15_000; }
    if (S.data) update(know(S.data));
    note();
  }
  setTimeout(hub, soon);
}
addEventListener('hashchange', () => { const page = location.hash.slice(1); S.page = VIEWS[page] ? page : 'today'; drawn = ''; minis.stop(); leave?.(); if (S.data) { draw({ top: true }); } note(); });
addEventListener('resize', wires);
document.addEventListener('visibilitychange', () => { document.body.classList.toggle('away', document.hidden); if (document.hidden) minis.stop(); if (!document.hidden && S.data) ask('home.json').then((data) => update(know(data)), () => {}); });
$('#box').addEventListener('click', (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });
S.page = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'today';
/** Nothing old may pass for new: this says what is from before, on every page, for as long as it is. */
let gone = null;
const began = performance.now();
function note() {
  const at = $('#old');
  const parts = [S.hub?.issues, S.hub?.news].filter((one) => one?.saved);
  const failed = parts.find((one) => one.failed);
  const since = Math.min(...[S.data?.saved, ...parts.map((one) => one.saved)].filter(Boolean));
  const words = gone ?? (S.data?.saved || parts.some((one) => !one.failed) ? `Saved ${isToday(since, Date.now()) ? 'at' : 'on'} ${when(since)}. Getting the latest…` : failed ? `${failed.failed} What you see from there is from ${when(failed.saved)}.` : S.data?.problem && S.page !== 'today' ? `${S.data.problem} This is the last copy.` : '');
  const text = !gone && performance.now() - began < 800 ? '' : words; // not for what is over at once
  if (at.textContent !== text) at.textContent = text;
  at.hidden = !text;
}
setTimeout(note, 800);
try { const first = await ask('first.json'); S.hub = first.hub?.issues || first.hub?.news ? { ...first.hub, at: 'saved' } : null; know(first); update([]); } catch (error) { $('#main').replaceChildren(el('p', { role: 'status' }, error.said ?? `The board could not be read. ${GONE}`)); }
turn();
hub();
askRoom();
