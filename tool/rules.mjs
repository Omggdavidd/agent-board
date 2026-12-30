// The board's rules, and nothing else: no git, no clock, no files.
// `replay` turns the log into the board as it stands. The command line, the hooks and the page all read this one
// function, so they can't disagree about who holds what.

export const DEFAULTS = {
  /** Who may confirm finished work: "other-agent" (anyone but the one who did it), "other-person", or "off". */
  check: 'other-agent',
  checkInMinutes: 30,
  staleMinutes: 45,
  hardAfterTries: 2,
  hardAfterMinutes: 60,
};

export const LIMITS = { id: 80, title: 140, text: 2000, list: 5000 };
export const FINDING_STATES = ['untested', 'checked', 'dead'];
const TASK_ID = /^[a-z0-9](?:[a-z0-9._/-]{0,78}[a-z0-9])?$/;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]{0,39}$/u;
const SESSION = /^[A-Za-z0-9_-]{1,20}$/;
const ENTRY = /^[0-9a-z]{2,64}$/;
const MINUTE = 60_000;
/** Two computers whose clocks are further apart than this can't both be right. */
const SKEW = 10 * MINUTE;

/** A rule said no. The message is for the agent that asked: what happened, and what to do instead. */
export class Refused extends Error {}

export const isTaskId = (id) => typeof id === 'string' && TASK_ID.test(id) && !id.includes('//') && !id.includes('..');
export const isName = (name) => typeof name === 'string' && NAME.test(name);

/** One worker's name on the board: "Alex", "Alex/Claude" or "Alex/Claude#2". */
export const label = (who) => who.person + (who.agent ? `/${who.agent}` : '') + (who.worker ? `#${who.worker}` : '');
const same = (a, b) => !!a && !!b && label(a).toLowerCase() === label(b).toLowerCase();
const samePerson = (a, b) => !!a && !!b && a.person.toLowerCase() === b.person.toLowerCase();
/** One session that writes under two names is still one session. */
const sameSession = (a, b) => samePerson(a, b) && !!a.session && a.session === b.session;

/**
 * Text from the log, safe to print. Other agents wrote it, so control characters (terminal escapes included) and the
 * invisible ones that reorder or hide text are dropped. Line breaks stay only where `lines` allows them.
 */
export function clean(value, max = LIMITS.text, lines = false) {
  let text = String(value ?? '').replace(/\r\n?/g, '\n');
  // Whole colour codes, as in pasted test output. Dropping only the escape would leave "[32m" in the text.
  text = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
  text = text.replace(/[\p{Default_Ignorable_Code_Point}\u2028-\u202e\ufff9-\ufffb]/gu, '');
  text = lines ? text.replace(/[^\P{Cc}\n\t]/gu, '') : text.replace(/\p{Cc}+/gu, ' ').replace(/ {2,}/g, ' ');
  text = text.trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function readWho(value) {
  if (!value || !isName(value.person)) return null;
  if (value.agent != null && !isName(value.agent)) return null;
  for (const key of ['worker', 'session']) if (value[key] != null && !(typeof value[key] === 'string' && SESSION.test(value[key]))) return null;
  return { person: value.person, agent: value.agent ?? null, worker: value.worker ?? null, session: value.session ?? null };
}

/** Settings live in the log, not in a file: two branches with two files would disagree about who holds what. */
export function readSettings(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const settings = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'check' && ['other-agent', 'other-person', 'off'].includes(value)) settings.check = value;
    else if (key === 'skip' && typeof value === 'string' && ENTRY.test(value)) settings.skip = value;
    else if (key !== 'check' && Object.hasOwn(DEFAULTS, key) && Number.isInteger(value) && value >= 1 && value <= 10_000) settings[key] = value;
    else return null;
  }
  return settings;
}

const TYPES = new Set(['settings', 'add', 'claim', 'note', 'stuck', 'say', 'release', 'done', 'confirm', 'reject', 'finding']);
const FIELDS = ['title', 'text', 'tried', 'next', 'proof', 'checked', 'why', 'where'];

/** One entry of the log as this version understands it, or null. A bad or newer entry is skipped, never trusted. */
export function readEvent(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || !TYPES.has(raw.type)) return null;
  const who = readWho(raw.who);
  if (!who || !Number.isSafeInteger(raw.at) || raw.at <= 0) return null;
  if (raw.type === 'settings') {
    const settings = readSettings(raw.settings);
    return settings && { type: 'settings', who, at: raw.at, task: null, settings };
  }
  const finding = raw.type === 'finding';
  if (!finding && !isTaskId(raw.task)) return null;
  if (raw.task != null && !isTaskId(raw.task)) return null;
  if (finding && (!isTaskId(raw.name) || !FINDING_STATES.includes(raw.state))) return null;
  const event = { type: raw.type, who, at: raw.at, task: raw.task ?? null };
  if (raw.type === 'claim' && raw.take === true) event.take = true;
  if ((raw.type === 'confirm' || raw.type === 'reject') && typeof raw.of === 'string' && ENTRY.test(raw.of)) event.of = raw.of;
  if (finding) Object.assign(event, { name: raw.name, state: raw.state });
  for (const key of FIELDS) {
    if (typeof raw[key] === 'string') event[key] = clean(raw[key], key === 'title' ? LIMITS.title : LIMITS.text, key !== 'title');
  }
  return event;
}

const minutes = (ms) => Math.max(0, Math.floor(ms / MINUTE));
export const ago = (ms) => {
  const m = minutes(ms);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return m < 48 * 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`;
};

function newTask(id, at) {
  return {
    id,
    title: '',
    state: 'open', // open, claimed, to-check, done
    holder: null,
    since: null, // when the holder took it
    seen: null, // the holder's last claim or note
    stuck: null, // { at, text }
    notes: [], // { who, at, tried, next, where, text, need }, newest last
    result: null, // { id, who, at, text, proof, where }: what's to be checked, or was
    check: null, // { who, at, checked }: who confirmed it
    sentBack: null, // { who, at, why }: the last refusal of a result
    talk: [], // { who, at, text }
    tries: 0, // attempts that ended without a confirmed result
    worked: 0, // milliseconds of finished attempts, idle time after going stale left out
    addedAt: at,
    changedAt: at,
  };
}

const staleAt = (task, config) => task.seen + config.staleMinutes * MINUTE;
export const isStale = (task, now, config) => task.state === 'claimed' && now > staleAt(task, config);

/** Ends the holder's attempt. Time after a claim went stale was nobody's work, so it isn't counted. */
function letGo(task, at, config) {
  if (task.holder) task.worked += Math.max(0, Math.min(at, staleAt(task, config)) - task.since);
  Object.assign(task, { holder: null, since: null, seen: null, stuck: null });
}

/** A holder who comes back after going quiet starts a new stretch, so the silence isn't counted as work. */
function resume(task, { who, at }, config) {
  if (!isStale(task, at, config)) return;
  letGo(task, at, config);
  Object.assign(task, { holder: who, since: at });
}

function mustHold(task, who, act) {
  if (!same(task.holder, who)) {
    const by = task.holder ? `"${label(task.holder)}" has it` : 'nobody has it';
    throw new Refused(`You can't ${act} ${task.id}: ${by}. Claim it first.`);
  }
}

function need(event, key, message) {
  if (!event[key]) throw new Refused(message);
}

function mayCheck(task, { who, of }, config, act) {
  // The result can be replaced between reading it and answering. An answer counts only for the one that was read.
  if (!of) throw new Refused(`Look at the result first: show ${task.id}. It gives the exact line to ${act} it with.`);
  if (!task.result.id?.startsWith(of)) throw new Refused(`${task.id} has a newer result than the one you looked at. Run: show ${task.id}`);
  if (act !== 'confirm') return;
  const by = task.result.who;
  if (config.check !== 'other-person' && !same(by, who) && sameSession(by, who)) {
    throw new Refused(`You can't confirm ${task.id}: this same session did it, as "${label(by)}". Another session, agent or person has to check it.`);
  }
  if (config.check === 'other-person' ? samePerson(by, who) : same(by, who)) {
    const other = config.check === 'other-person' ? 'someone other than' : 'an agent or person other than';
    throw new Refused(`You can't ${act} ${task.id}: "${label(by)}" did it, so ${other} them has to check it.`);
  }
}

/** Each rule changes the task or throws `Refused`. `at` is the entry's own time, so every reader decides the same. */
const RULES = {
  add(task, event, _config, fresh) {
    if (!fresh) throw new Refused(`${task.id} is already on the board.`);
    task.title = event.title ?? '';
  },
  claim(task, { who, at, title, take }, config) {
    if (task.state === 'done') throw new Refused(`${task.id} is done ("${label(task.result.who)}"). Pick another task.`);
    if (task.state === 'to-check') {
      throw new Refused(`${task.id} is finished by "${label(task.result.who)}" and waits for a check. Check it, or pick another task.`);
    }
    if (task.holder && !same(task.holder, who)) {
      const mine = samePerson(task.holder, who);
      if (!isStale(task, at, config) && !(mine && take)) {
        if (task.seen > at + SKEW) {
          if (!take) throw new Refused(`"${label(task.holder)}" has ${task.id}, but wrote it ${ago(task.seen - at)} in the future, so one of the two computers has the wrong time. If nobody is on it, add --take.`);
        } else if (mine) {
          throw new Refused(`"${label(task.holder)}" already has ${task.id}: the same person, in another session (last heard ${ago(at - task.seen)} ago). Pick another task. If that session is over, add --take.`);
        } else throw new Refused(`"${label(task.holder)}" already has ${task.id} (${ago(at - task.since)}, last heard ${ago(at - task.seen)} ago). Pick another task.`);
      }
      if (isStale(task, at, config)) task.tries += 1;
      letGo(task, at, config);
    } else if (task.holder && isStale(task, at, config)) {
      letGo(task, at, config);
    } else if (task.holder && !who.worker && !take) {
      // Nothing tells two sessions with this name apart, so a second claim could be a second session.
      throw new Refused(`"${label(who)}" already has ${task.id} (${ago(at - task.since)}). If that was you, carry on. If it was another session, pick another task, and give each session its own name: --as "${who.agent ?? 'Name'}#2".`);
    }
    if (title && !task.title) task.title = title;
    if (!task.holder) Object.assign(task, { holder: who, since: at, stuck: null });
    Object.assign(task, { state: 'claimed', seen: at });
  },
  note(task, event, config) {
    mustHold(task, event.who, 'add notes to');
    need(event, 'text', 'Say what happened: note <task> "<what you did and found>".');
    resume(task, event, config);
    task.notes.push(pick(event));
    Object.assign(task, { seen: event.at, stuck: null });
  },
  stuck(task, event, config) {
    mustHold(task, event.who, 'ask for help on');
    need(event, 'text', 'Say what you need: stuck <task> "<what would unblock you>".');
    resume(task, event, config);
    task.notes.push({ who: event.who, at: event.at, need: event.text });
    Object.assign(task, { stuck: { at: event.at, text: event.text }, seen: event.at });
  },
  say(task, event, _config, fresh) {
    if (fresh) throw new Refused(`${task.id} isn't on the board.`);
    need(event, 'text', 'Say something: say <task> "<message>".');
    task.talk.push({ who: event.who, at: event.at, text: event.text });
  },
  release(task, event, config) {
    mustHold(task, event.who, 'hand back');
    need(event, 'tried', 'Say what you tried and what happened, failures too: --tried "…". Write "nothing yet" if you never started.');
    need(event, 'next', 'Say what you would try next: --next "…".');
    task.notes.push(pick(event));
    letGo(task, event.at, config);
    task.tries += 1;
    task.state = 'open';
  },
  done(task, event, config) {
    mustHold(task, event.who, 'finish');
    need(event, 'text', 'Say what you did: done <task> "<what changed>" --proof "<how you know>".');
    need(event, 'proof', 'Show how you know it works: --proof "<command you ran and what it printed, or a link>".');
    task.result = { ...pick(event), id: event.id };
    letGo(task, event.at, config);
    task.sentBack = null;
    task.state = config.check === 'off' ? 'done' : 'to-check';
  },
  confirm(task, event, config) {
    if (task.state !== 'to-check') throw new Refused(`${task.id} isn't waiting for a check.`);
    mayCheck(task, event, config, 'confirm');
    need(event, 'checked', 'Say what you checked yourself: confirm <task> "<what you ran and saw>".');
    task.check = { who: event.who, at: event.at, checked: event.checked, where: event.where ?? '' };
    task.state = 'done';
  },
  reject(task, event, config) {
    if (task.state !== 'to-check' && task.state !== 'done') throw new Refused(`${task.id} has no result to send back.`);
    mayCheck(task, event, config, 'reject');
    need(event, 'why', 'Say what is wrong: reject <task> "<what you saw>".');
    task.sentBack = { who: event.who, at: event.at, why: event.why };
    Object.assign(task, { state: 'open', check: null });
    task.tries += 1;
  },
};

const pick = ({ who, at, text = '', tried = '', next = '', proof = '', where = '' }) => ({ who, at, text, tried, next, proof, where });

/**
 * The board after every entry, oldest first. Entries were checked against the log before they were written; they are
 * checked again here, so a hand-made entry that breaks a rule changes nothing.
 */
export function replay(entries) {
  const board = { tasks: new Map(), findings: new Map(), config: { ...DEFAULTS } };
  const events = [];
  let last = 0;
  const newer = new Map(); // entries by a later version, whose rules this one can't know
  for (const { id, raw } of entries) {
    try {
      if (isNewer(raw)) newer.set(id, { id, by: label(readWho(raw.who)), at: raw.at });
      const event = readEvent(raw);
      if (!event) continue;
      event.at = timeOf(event.at, last);
      event.id = id;
      apply(board, event);
      if (event.settings?.skip) for (const one of newer.keys()) if (one.startsWith(event.settings.skip)) newer.delete(one);
      last = event.at;
      events.push(event);
    } catch {
      // One entry must never stop the board for everyone: whatever is wrong with it, the rest still counts.
    }
  }
  return { ...board, events, last, newer: [...newer.values()] };
}

const isNewer = (raw) => Number.isInteger(raw?.v) && raw.v > 1 && typeof raw.type === 'string' && Number.isSafeInteger(raw.at) && !!readWho(raw.who);

/**
 * Small differences between clocks are smoothed, so time doesn't run backwards. After a big one, the newest writer's
 * time counts: one computer that is a year ahead must not stop everyone else's clock.
 */
const timeOf = (at, last) => (last > at && last - at <= SKEW ? last : at);

function apply(board, event) {
  if (event.type === 'settings') {
    const { skip: _, ...changed } = event.settings;
    board.config = { ...board.config, ...changed }; // from this entry on; what came before keeps its rules
    return;
  }
  if (event.type === 'finding') {
    if (event.task && !board.tasks.has(event.task)) throw new Refused(`${event.task} isn't on the board.`);
    need(event, 'text', 'Say what you found: finding <name> "<what it is>".');
    const before = board.findings.get(event.name);
    board.findings.set(event.name, {
      name: event.name,
      state: event.state,
      text: event.text,
      task: event.task ?? before?.task ?? null,
      firstBy: before?.firstBy ?? event.who,
      who: event.who,
      at: event.at,
    });
    if (before) {
      // Newest last, whatever the clocks said.
      const moved = board.findings.get(event.name);
      board.findings.delete(event.name);
      board.findings.set(event.name, moved);
    }
    return;
  }
  const known = board.tasks.get(event.task);
  if (!known && event.type !== 'add' && event.type !== 'claim') throw new Refused(`${event.task} isn't on the board. Claim it to add it.`);
  // A copy, kept only if the rule passes: a refused entry must leave no half-made change behind.
  const task = known ? { ...known, notes: [...known.notes], talk: [...known.talk] } : newTask(event.task, event.at);
  RULES[event.type](task, event, board.config, !known);
  if (event.type === 'claim' && known?.holder && !same(known.holder, event.who)) event.lost = { who: known.holder, quiet: Math.max(0, event.at - known.seen) };
  task.changedAt = event.at;
  board.tasks.set(event.task, task);
}

/** What the board would refuse, thrown before anything is written; returns the entry as it will be stored. */
export function decide(board, raw, now) {
  const [newer] = board.newer;
  if (newer && !raw.settings?.skip) {
    throw new Refused(`"${newer.by}" uses a newer version of this board. Pull the latest code, then try again. If there is no newer version, a person can set that entry aside: settings skip=${newer.id.slice(0, 12)}`);
  }
  const at = timeOf(now, board.last);
  const entry = { v: 1, ...raw, at };
  const event = readEvent(entry);
  if (!event) throw new Refused('That entry is not valid.');
  apply({ tasks: new Map(board.tasks), findings: new Map(board.findings), config: board.config }, event);
  const { type, who, task, name, state, settings } = event;
  const stored = { v: 1, type, at, who: trim(who), ...(task ? { task } : {}), ...(name ? { name, state } : {}), ...(settings ? { settings } : {}), ...(event.take ? { take: true } : {}), ...(event.of ? { of: event.of } : {}) };
  for (const key of FIELDS) if (event[key]) stored[key] = event[key];
  return stored;
}
const trim = (who) => Object.fromEntries(Object.entries(who).filter(([, value]) => value));

/** A task with everything that depends on the time of reading. */
export function view(task, now, config) {
  const stale = isStale(task, now, config);
  const until = task.holder ? Math.min(now, staleAt(task, config)) : 0;
  const worked = task.worked + (task.holder ? Math.max(0, until - task.since) : 0);
  const open = task.state !== 'done';
  return {
    ...task,
    stale,
    due: task.state === 'claimed' && !stale && now - task.seen > config.checkInMinutes * MINUTE,
    worked,
    hard: open && task.state !== 'to-check' && (task.tries >= config.hardAfterTries || worked >= config.hardAfterMinutes * MINUTE),
    free: task.state === 'open' || stale,
  };
}

/** Why a task needs someone, most pressing first, or null when it's fine. */
export function trouble(task) {
  if (task.stuck && !task.stale) return 'stuck';
  if (task.stale) return 'quiet';
  if (task.state === 'open' && task.sentBack) return 'sent back';
  if (task.hard) return 'hard';
  return null;
}

const STOP = new Set('a an and are as at be by for from in is it of on or our that the this to we with add fix make update new use'.split(' '));
const stems = (text) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|s)$/, '') : w)));

const areaOf = (id) => id.slice(0, Math.max(0, id.lastIndexOf('/')));

/** Unfinished tasks that look like the same work under another name, most alike first. A hint, never a refusal. */
export function alike(board, id, title = '') {
  const mine = stems(`${id} ${title}`);
  if (mine.size === 0) return [];
  const found = [];
  for (const task of board.tasks.values()) {
    if (task.id === id || task.state === 'done') continue;
    const theirs = stems(`${task.id} ${task.title}`);
    // Two tasks in one area share the area's name without being the same work, so those words don't count here.
    const area = stems(`${areaOf(id)} ${areaOf(task.id)}`);
    let shared = 0;
    let telling = 0;
    for (const word of mine) {
      if (!theirs.has(word)) continue;
      shared += 1;
      if (!area.has(word)) telling += 1;
    }
    const score = shared / Math.min(mine.size, theirs.size || 1);
    if (telling >= 2 && score >= 0.6) found.push({ task, score });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 3).map(({ task }) => task);
}
