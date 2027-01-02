// What the page says about the board, worked out in one place: the top of the page, the agents, the steps and the wall
// all go by this, so that none of them can say something else. It runs in the browser, and in the tests.

const MINUTE = 60_000;
const NOW = 24 * 60 * MINUTE;
/** The number people know a task by: its GitHub issue, where its name or title has one. */
export const numberOf = (t) => /(?:issue |#)(\d{1,7})\b/i.exec(t.title)?.[1] ?? /\/(\d{2,7})-/.exec(t.id)?.[1] ?? /-(\d{3,7})$/.exec(t.id)?.[1] ?? null;
/** A title without what the number says already. A task without one is called what its name says, in words. */
export const titleOf = (t) => {
  const said = (t.title ?? '').replace(/^Do GitHub issue \d+:\s*/i, '').replace(/\s*\((?:#\d+|gh issue view \d+)\)\s*$/i, '');
  const text = said && said !== t.id ? said : t.id.split('/').at(-1).replace(/^\d{2,7}-/, '').replace(/[-_]+/g, ' ');
  return /^\S*\./.test(text) ? text : text[0].toUpperCase() + text.slice(1);
};
/** Names are one whatever their capitals, as on the board itself. */
export const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
const keyOf = (who) => `${who.person}/${who.app ?? ''}`.toLowerCase();
/** One session: the crew writes each of theirs under a name of its own. */
export const labelOf = (who) => `${keyOf(who)}#${who.worker ?? ''}`.toLowerCase();
const ORDER = ['Claude', 'Codex', 'Grok', 'Antigravity', 'Copilot'];
/** An app by the name we write it with, however an agent spelled it: its picture and its record go by that. */
const spelled = (who) => (who?.app ? { ...who, app: [...ORDER, 'Cursor', 'OpenCode', 'DeepSeek', 'Gemini CLI'].find((app) => same(app, who.app)) ?? who.app } : (who ?? null));

/**
 * Each task with where it is now and who has it:
 * next, build, fix (it came back), check, wait (finished, and nobody checks it yet), ask (stuck on a question), done.
 */
export function tasksOf(board) {
  const { groups, now } = board;
  if (!groups) return [];
  return Object.values(groups).flat().map((t) => {
    const checking = t.checking?.[0]?.who;
    const is = t.state === 'done' ? 'done' : t.state === 'to-check' ? (checking ? 'check' : 'wait') : t.holder ? (t.stuck ? 'ask' : t.sentBack ? 'fix' : 'build') : 'next';
    const who = is === 'check' ? checking : is === 'wait' || is === 'done' ? t.result?.who : t.holder;
    const heard = is === 'check' ? t.checking[0].at : t.seen;
    return {
      id: t.id, n: numberOf(t), title: titleOf(t), is, who: spelled(who), at: t.changedAt,
      quiet: !!heard && ['build', 'fix', 'check'].includes(is) && now - heard > 30 * MINUTE ? now - heard : 0,
      by: spelled(t.result?.who), checker: spelled(t.check?.who ?? checking), waits: t.waits?.length ? t.waits : null,
      says: is === 'ask' ? (t.stuck.text ?? t.stuck) : is === 'fix' ? t.sentBack.why : t.notes?.[0]?.text ?? '', back: !!t.sentBack, all: t,
    };
  });
}

/** The agents of the tree: yours first, and of the others those that have something. */
export function teamOf(tasks, { person, apps = [], chats = {}, now = Date.now() }) {
  const all = new Map();
  const add = (who) => { const key = keyOf(who); if (!all.has(key)) all.set(key, { key, person: who.person, app: who.app, mine: same(who.person, person), tasks: [], back: [], sessions: [], helpers: 0, chats: 0 }); return all.get(key); };
  for (const { app, state } of apps) if (state === 'here') add({ person, app });
  for (const t of tasks) if (t.who && t.is !== 'done' && t.is !== 'next' && (same(t.who.person, person) || !t.quiet)) add(t.who).tasks.push(t);
  for (const [app, { main, helpers }] of Object.entries(chats)) { const one = add({ person, app }); one.chats = main; one.helpers = helpers; }
  // What came back and nobody took up again still stands with who built it: that's where it was carried to.
  for (const t of tasks) if (isBack(t, now)) add(t.by).back.push(t);
  // A teammate's agent is only here while it has something. It stays a minute after it handed that over, to be seen doing so.
  for (const t of tasks) if (now - t.at < MINUTE) for (const who of [t.by, t.checker, t.all.sentBack && spelled(t.all.sentBack.who)]) if (who) add(who);
  const order = { ask: 0, check: 1, build: 1, fix: 1, wait: 3 };
  for (const one of all.values()) {
    one.tasks.sort((a, b) => order[a.is] - order[b.is] || !!a.quiet - !!b.quiet || b.at - a.at);
    one.cards = one.tasks.filter((t) => (t.is === 'wait' ? now - t.at < 30 * MINUTE : !t.quiet));
    one.pile = one.tasks.filter((t) => !one.cards.includes(t));
    one.cards.push(...one.back);
    const live = one.tasks.filter((t) => t.is !== 'wait' && !t.quiet);
    const first = live[0];
    one.live = live.length;
    for (const t of live) if (!one.sessions.some((s) => s.label === labelOf(t.who))) one.sessions.push({ label: labelOf(t.who), mood: t.is });
    one.mood = !first ? (one.chats || one.helpers ? 'chat' : one.tasks.some((t) => t.quiet) ? 'quiet' : 'free') : first.is;
    one.says = !first ? (one.chats || one.helpers ? 'In a chat, not on the board' : one.tasks.some((t) => t.quiet) ? 'Went quiet' : one.mine ? 'Free' : 'Nothing in the works') : first.is === 'ask' ? (one.mine ? 'Asks you something' : 'Waits for an answer') : one.sessions.length > 1 ? sessionsSay(one.sessions, one.mine) : live.length > 1 ? `${live.length} tasks at once` : first.is === 'check' ? (first.by && keyOf(first.by) !== one.key ? `Checking ${first.by.app ?? first.by.person}'s work` : 'Checking') : first.is === 'fix' ? 'Fixing what came back' : 'Building';
  }
  const rank = (one) => (one.mood === 'ask' ? 0 : !['free', 'quiet'].includes(one.mood) ? 1 : one.tasks.length ? 2 : 3);
  return [...all.values()].sort((a, b) => b.mine - a.mine || rank(a) - rank(b) || placeOf(a) - placeOf(b));
}
const DOES = [['ask', 'asking you'], ['build', 'building'], ['fix', 'fixing'], ['check', 'checking']];
/** What the sessions of one app do, in words: "4 sessions building", or "3 building, 1 checking". */
const sessionsSay = (list, mine) => (list.every((s) => s.mood === list[0].mood) ? `${list.length} sessions ${Object.fromEntries(DOES)[list[0].mood]}` : `${DOES.map(([mood, word]) => [mood, mood === 'ask' && !mine ? 'waiting for an answer' : word]).map(([mood, word]) => [list.filter((s) => s.mood === mood).length, word]).filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ')}`);
/** Sent back a short while ago, and nobody works on it yet. */
export const isBack = (t, now) => t.is === 'next' && t.back && !!t.by && now - t.at < 30 * MINUTE;
/** From this many on, the sessions of one app are one character with a number beside it. */
export const CROWD = 4;
const placeOf = (one) => (ORDER.indexOf(one.app) + 1 || 99);
/** The ones with a place in the tree: whoever has something comes in, but nobody changes places while you look. */
export const placed = (team, room = 4) => team.slice(0, room).sort((a, b) => b.mine - a.mine || placeOf(a) - placeOf(b) || a.key.localeCompare(b.key));

/** How many of them work, how many are free, and how many went quiet: three things, so nobody is offered a silent one. */
export function countOf(team) {
  const free = team.filter((one) => one.mood === 'free').length;
  const quiet = team.filter((one) => one.mood === 'quiet').length;
  return { busy: team.length - free - quiet, free, quiet };
}
export function headline(team) {
  const { busy, free, quiet } = countOf(team);
  const said = [busy && `${busy} working`, free && `${free} free`, quiet && `${quiet} went quiet`].filter(Boolean);
  return said.length ? said.join(', ') : 'No agents found';
}

const WEEK = 7 * NOW;
/** Newest first, and split in what came up this week and what has been lying there. */
export function sortWaiting(waiting = [], now = Date.now()) {
  const list = [...waiting].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (b.number ?? 0) - (a.number ?? 0));
  return { now: list.filter((w) => !w.at || now - w.at < WEEK), older: list.filter((w) => w.at && now - w.at >= WEEK) };
}

/** What needs this person now. Only what is written down somewhere: silence is never on this list. */
export function needsOf(tasks, person, waiting = [], now = Date.now(), decide = []) {
  const yes = decide.length ? [{ kind: 'decide', id: `decide-${decide.map((one) => one.name).join()}`, title: decide.length === 1 ? `Does this stand from now on? ${decide[0].text}` : `${decide.length} decisions wait for your yes.`, why: 'Your agents suggested it. Nothing counts until a person says yes.' }] : [];
  const asks = tasks.filter((t) => t.is === 'ask' && same(t.who.person, person)).map((t) => ({ kind: 'ask', id: t.id, title: `${t.who.app ?? 'Someone'} asks: ${t.says}`, why: `It stopped on ${t.n ?? t.id}, ${t.title}.`, t }));
  const left = tasks.filter((t) => t.is === 'wait' && now - t.at > 30 * MINUTE);
  const checks = left.length ? [{ kind: 'check', id: 'check', title: left.length === 1 ? 'One task is finished, but nobody checked it.' : `${left.length} tasks are finished, but nobody checked them.`, why: 'An agent other than the one that built it has to run the proof.', list: left }] : [];
  const hub = sortWaiting(waiting, now).now.map((w) => ({ ...w, name: w.title, title: w.text, id: `${w.kind}-${w.number ?? ''}` }));
  // A few reviews are a few things to do. A pile of them is one: what's in it can wait for when this person sits down to read.
  const reviews = hub.filter((w) => w.kind === 'review');
  const pile = reviews.length > 2 ? [{ kind: 'reviews', id: 'reviews', title: `${reviews.length} finished changes wait for you to read them.`, why: `The newest: ${reviews[0].text}` }] : reviews;
  return [...asks, ...yes, ...hub.filter((w) => w.kind !== 'review'), ...pile, ...checks];
}

/** The finished work, newest day first. */
export function wallOf(tasks) {
  const days = new Map();
  for (const t of tasks.filter((one) => one.is === 'done').sort((a, b) => b.at - a.at)) { const day = new Date(t.at).toDateString(); if (!days.has(day)) days.set(day, []); days.get(day).push(t); }
  return [...days].map(([, list]) => ({ at: list[0].at, list }));
}
export const isToday = (at, now) => new Date(at).toDateString() === new Date(now).toDateString();
export const recent = (t, now) => now - t.at < NOW;

/**
 * What changed hands between two looks: each is one dot on a wire, or someone who walks, so nothing moves that didn't
 * happen. `walk` is there when one agent brought it to another, or to the wall: who, from where, and with what.
 */
export function movesOf(before, after, now = 0) {
  const fresh = (at) => !now || now - at < 30_000; // what happened while nobody looked is not shown as if it were now
  const was = new Map(before.map((t) => [t.id, t]));
  return after.flatMap((t) => {
    const old = was.get(t.id);
    if (!old || (old.is === t.is && old.at === t.at)) return [];
    const end = (who) => ({ key: keyOf(who), label: labelOf(who), app: who.app });
    const sent = t.all.sentBack;
    const again = sent && sent.at !== old.all.sentBack?.at;
    const made = t.by ?? old.by;
    const walk = !fresh(t.at) ? null
      : again && made && sent.who ? { kind: 'back', from: end(spelled(sent.who)), to: end(made), made: end(made), why: `Sent back: ${sent.why}` }
      : t.is === 'done' && old.is !== 'done' && t.checker && made ? { kind: 'wall', from: end(t.checker), made: end(made) }
      : t.is === 'check' && old.is !== 'check' && made && labelOf(made) !== labelOf(t.who) ? { kind: 'check', from: end(made), to: end(t.who), made: end(made) } : null;
    return [{ ...(walk ? { walk } : {}), id: t.id, from: old.is, to: t.is, who: t.who ? keyOf(t.who) : null, back: t.is === 'fix' && old.is !== 'fix', up: t.is === 'ask', wall: t.is === 'done' && old.is !== 'done', note: old.is === t.is }];
  });
}

// --- Which crew ---

/** From this many tasks on, all at once is quicker: below it, starting everyone up costs more than it saves. */
export const MANY = 5;
export const CREWS = {
  normal: { label: 'Normal crew', about: 'Each task comes in by itself. Best for a few tasks, or ones that build on each other.', command: 'node .agent-board/board.mjs crew' },
  fast: { label: 'Fast crew', about: 'Everyone starts at once, and it all comes in together. Best for five or more separate tasks. Uses up your plans sooner.', command: 'node .agent-board/board.mjs crew --fast' },
};
/** The crew someone chose, or else the one that suits this many tasks. */
export const crewFor = (chosen, tasks = 0) => (CREWS[chosen] ? chosen : tasks >= MANY ? 'fast' : 'normal');
export const runWith = (crew) => `After my yes, add it, and run only those tasks with the ${CREWS[crew].label.toLowerCase()}: ${CREWS[crew].command} --tasks <their names, with commas>`;

/** What an app said a while ago, as it stands now: a limit that has reset since is whole again. */
export const limitsNow = (apps, now) => apps.map((one) => (one.limits ? { ...one, limits: one.limits.map((l) => (l.resets && l.resets <= now ? { ...l, left: 100, resets: null, out: null, fine: null, anew: true } : now - one.at > 3_600_000 || (l.out && l.out <= now) ? { ...l, out: null, fine: null } : l)) } : one));
/** What is said first about what's left: who is out and when they're back, and who has the most room. */
export function roomSays(apps, now, asking, long) {
  const known = apps.filter((one) => one.limits).map(({ app, limits }) => {
    const whole = limits.filter((one) => !one.own); // a limit of one model leaves the app its others
    const empty = whole.filter((one) => one.left <= 0);
    const back = empty.length && empty.every((one) => one.resets) ? Math.max(...empty.map((one) => one.resets)) : null; // the last one to reset
    return { app, left: Math.min(100, ...whole.map((one) => one.left)), some: whole.length > 0, back, own: limits.filter((one) => one.own && one.left <= 0).map((one) => one.own) };
  }).sort((a, b) => b.left - a.left);
  if (!known.length) return asking ? 'Asking your agents…' : 'None of your agents says how much is left.';
  const best = known.find((one) => one.some);
  return [
    ...known.filter((one) => one.some && one.left <= 0).map((one) => `${one.app} is out${one.back ? `, and back in ${long(one.back - now)}` : ''}.`),
    ...known.filter((one) => one.left > 0 && one.own.length).map((one) => `${one.app} has no ${one.own.join(' or ')} left.`),
    best?.left > 0 ? known.filter((one) => one.some).length > 1 ? `${best.app} has the most room: ${best.left}% left.` : `${best.app} has ${best.left}% left.` : '',
  ].filter(Boolean).join(' ');
}
