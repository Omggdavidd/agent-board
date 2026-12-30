// The board's rules, and nothing else: no git, no clock, no files.
// `replay` turns the log into the board as it stands. The command line, the hooks and the page all read this one
// function, so they can't disagree about who holds what.
import { findSecret } from './secrets.mjs';

export const DEFAULTS = {
  /** Who may confirm finished work: "other-agent" (anyone but the one who did it), "other-person", or "off". */
  check: 'other-agent',
  checkInMinutes: 30,
  staleMinutes: 45,
  hardAfterTries: 2,
  hardAfterMinutes: 60,
};

export const LIMITS = { id: 80, title: 140, text: 2000, list: 5000, runs: 10, members: 20 };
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
export const isAreaName = (name) => isTaskId(name) && !name.includes('/');
export const isName = (name) => typeof name === 'string' && NAME.test(name);
/** A person ("Sam"), an app ("Codex"), or a person's app ("Sam/Codex"). */
export function isMember(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('/');
  if (parts.length === 1) return isName(parts[0]);
  if (parts.length === 2) return isName(parts[0]) && isName(parts[1]);
  return false;
}

/** One worker's name on the board: "Alex", "Alex/Claude" or "Alex/Claude#2". */
export const label = (who) => who.person + (who.agent ? `/${who.agent}` : '') + (who.worker ? `#${who.worker}` : '');
const same = (a, b) => !!a && !!b && label(a).toLowerCase() === label(b).toLowerCase();
export const samePerson = (a, b) => !!a && !!b && a.person.toLowerCase() === b.person.toLowerCase();
/** One session that writes under two names is still one session. */
const sameSession = (a, b) => samePerson(a, b) && !!a.session && a.session === b.session;
const isAgent = (who) => Boolean(who.agent || who.session || who.agentApp);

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
  if (value.agentApp !== undefined && typeof value.agentApp !== 'boolean') return null;
  return { person: value.person, agent: value.agent ?? null, worker: value.worker ?? null, session: value.session ?? null, ...(value.agentApp ? { agentApp: true } : {}) };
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

const TYPES = new Set(['settings', 'area', 'add', 'claim', 'note', 'stuck', 'say', 'release', 'done', 'check', 'confirm', 'reject', 'finding']);
const FIELDS = ['title', 'text', 'tried', 'next', 'proof', 'checked', 'why', 'where'];

/** Area member lists (--does / --checks), checked on read-back and deduplicated without regard to case. */
export function readMembers(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.members) return null;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') return null;
    const parts = item.split('/');
    if (parts.length > 2) return null;
    const normalized = parts.map((p) => p.trim().replace(/ {2,}/g, ' ')).join('/');
    if (!isMember(normalized) || findSecret(item) || findSecret(normalized)) return null;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

/** Run reports are data, never commands for another reader to use. */
export function readRuns(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.runs) return null;
  const runs = [];
  for (const run of raw) {
    if (!run || typeof run.command !== 'string' || !run.command.trim() || run.command.length > LIMITS.text) return null;
    if (run.code !== null && (!Number.isInteger(run.code) || run.code < 0 || run.code > 255)) return null;
    const command = clean(run.command, LIMITS.text, true);
    if (!command || findSecret(run.command) || findSecret(command)) return null;
    runs.push({ command, code: run.code, ...(run.here === true ? { here: true } : {}), ...(run.untracked === true ? { untracked: true } : {}) });
  }
  return runs;
}

/** One entry of the log as this version understands it, or null. A bad or newer entry is skipped, never trusted. */
export function readEvent(raw) {
  if (!raw || typeof raw !== 'object' || (raw.v !== 1 && raw.v !== 2) || !TYPES.has(raw.type)) return null;
  const who = readWho(raw.who);
  if (!who || !Number.isSafeInteger(raw.at) || raw.at <= 0) return null;
  if (raw.type === 'settings') {
    const settings = readSettings(raw.settings);
    return settings && { type: 'settings', who, at: raw.at, task: null, settings };
  }
  if (raw.type === 'area') {
    if (raw.task != null || !isAreaName(raw.area) || findSecret(raw.area)) return null;
    if (raw.clear === true) {
      if (raw.does !== undefined || raw.checks !== undefined) return null;
      return { type: 'area', who, at: raw.at, task: null, area: raw.area, clear: true };
    }
    if (raw.clear !== undefined) return null;
    if (raw.does === undefined && raw.checks === undefined) return null;
    const does = raw.does === undefined ? undefined : readMembers(raw.does);
    const checks = raw.checks === undefined ? undefined : readMembers(raw.checks);
    if ((raw.does !== undefined && !does) || (raw.checks !== undefined && !checks)) return null;
    return { type: 'area', who, at: raw.at, task: null, area: raw.area, ...(does !== undefined ? { does } : {}), ...(checks !== undefined ? { checks } : {}) };
  }
  const finding = raw.type === 'finding';
  if (!finding && !isTaskId(raw.task)) return null;
  if (raw.task != null && !isTaskId(raw.task)) return null;
  if (finding && (!isTaskId(raw.name) || !FINDING_STATES.includes(raw.state))) return null;
  const event = { type: raw.type, who, at: raw.at, task: raw.task ?? null };
  // An invalid commit must not turn code into a result with no commit to check.
  if (raw.commit !== undefined) {
    if (raw.type !== 'done' || typeof raw.commit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(raw.commit)) return null;
    event.commit = raw.commit;
  }
  if (raw.pushed !== undefined) {
    if (!event.commit || typeof raw.pushed !== 'boolean') return null;
    event.pushed = raw.pushed;
  }
  if (raw.type === 'claim' && raw.take === true) event.take = true;
  if (raw.type === 'claim' && raw.anyway === true) event.anyway = true;
  if (['check', 'confirm', 'reject'].includes(raw.type) && typeof raw.of === 'string' && ENTRY.test(raw.of)) event.of = raw.of;
  if (raw.ran !== undefined) {
    if (!['done', 'confirm', 'reject'].includes(raw.type)) return null;
    event.ran = readRuns(raw.ran);
    if (!event.ran) return null;
  }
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
    result: null, // { id, who, at, text, proof, where, commit?, pushed? }: what's to be checked, or was
    takenBack: [], // results the author took back, kept so old checks can be refused
    check: null, // { who, at, checked }: who confirmed it
    checking: [], // notices for this result, newest first for each worker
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
  delete task.outside;
}

/** A holder who comes back after going quiet starts a new stretch, so the silence isn't counted as work. */
function resume(task, { who, at }, config) {
  if (!isStale(task, at, config)) return;
  const outside = task.outside;
  letGo(task, at, config);
  Object.assign(task, { holder: who, since: at, ...(outside ? { outside: true } : {}) });
}

function mustHold(task, who, act) {
  if (!same(task.holder, who)) {
    const by = task.holder ? `"${label(task.holder)}" has it` : 'nobody has it';
    throw new Refused(`You can't ${act} ${task.id}: ${by}. ${task.holder ? `Pick another task, or write to them: say ${task.id} "<message>"` : 'Claim it first.'}`);
  }
}

function need(event, key, message) {
  if (!event[key]) throw new Refused(message);
}

const unnamedAgent = (who) => !!who.agentApp && !who.agent && !who.session;

function mayCheck(task, { who, of }, config, act, deciding) {
  // The result can be replaced between reading it and answering. An answer counts only for the one that was read.
  if (!of) throw new Refused(`Look at the result first: show ${task.id}. It gives the exact line to ${act} it with.`);
  if (!task.result.id?.startsWith(of)) throw new Refused(`${task.id} has a newer result than the one you looked at. Run: show ${task.id}`);
  if (act !== 'confirm' && act !== 'check') return;
  const by = task.result.who;
  if (config.check !== 'other-person' && !same(by, who) && sameSession(by, who)) {
    throw new Refused(`You can't ${act} ${task.id}: this same session did it, as "${label(by)}". Another session, agent or person has to check it.`);
  }
  // An agent app that says it's the person, with no session to compare, may well be the agent that did the work.
  // Only before it's written, so that every copy of the tool, older ones too, gives a task the same holder.
  if (deciding && samePerson(by, who) && unnamedAgent(who)) {
    throw new Refused(`You can't ${act} ${task.id} as "${label(who)}" from inside an agent app: "${label(by)}" did it, and this could be the same one. Run it from your own terminal.`);
  }
  if (deciding && samePerson(by, who) && unnamedAgent(by) && isAgent(who)) {
    throw new Refused(`You can't ${act} ${task.id}: it was finished as "${label(by)}" from inside an agent app, and this could be the same agent. Another person can check it. Or take it back there, and finish it under the agent's own name.`);
  }
  if (config.check === 'other-person' ? samePerson(by, who) : same(by, who)) {
    const other = config.check === 'other-person' ? 'someone other than' : 'an agent or person other than';
    throw new Refused(`You can't ${act} ${task.id}: "${label(by)}" did it, so ${other} them has to check it.`);
  }
}

/** Whether this worker's answer would count, for picking what to check. The rule itself is the one above. */
export function canCheck({ config }, task, who) {
  try {
    mayCheck(task, { who, of: task.result.id }, config, 'check', true);
    return true;
  } catch {
    return false;
  }
}

function notTakenBack(task, { of }) {
  if (of && task.takenBack.some((result) => result.id?.startsWith(of))) {
    throw new Refused(`${task.id}: that result was taken back by its author and is gone. Run: show ${task.id}`);
  }
}

/** Each rule changes the task or throws `Refused`. `at` is the entry's own time, so every reader decides the same. */
const RULES = {
  add(task, event, _config, fresh) {
    if (!fresh) throw new Refused(`${task.id} is already on the board.`);
    task.title = event.title ?? '';
  },
  claim(task, { who, at, title, take, anyway }, config, _fresh, board) {
    if (task.state === 'done') throw new Refused(`${task.id} is done ("${label(task.result.who)}"). Pick another task.`);
    const takingBack = task.state === 'to-check' && same(task.result.who, who);
    if (task.state === 'to-check') {
      if (!takingBack) throw new Refused(`${task.id} is finished by "${label(task.result.who)}" and waits for a check. Check it, or pick another task.`);
      task.takenBack.push({ ...task.result, backAt: at });
      Object.assign(task, { result: null, check: null, sentBack: null, checking: [] });
    }
    // Someone who comes back to their own work, from another session or after a check sent it back, isn't new here.
    const returning = samePerson(task.holder, who) || (!!task.sentBack && samePerson(task.result?.who, who));
    const keeping = !!task.holder && same(task.holder, who) && !isStale(task, at, config);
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
    const area = areaFor(board, task.id);
    const outside = !!area?.does.length && !buildsHere(board, task.id, who);
    // Only refused before it's written. Once on the board it counts: an older copy of the tool knows no areas, and two
    // people would each hold the task if this copy left that claim out.
    if (board.deciding && outside && !returning && !takingBack && !anyway) {
      const owners = area.does.map((n) => `"${n}"`).join(', ');
      throw new Refused(`${task.id} is in ${area.doesFrom} (${owners}). Pick another task, or add --anyway.`);
    }
    if (title && !task.title) task.title = title;
    if (!task.holder) Object.assign(task, { holder: who, since: at, stuck: null });
    if (outside && (!keeping || task.outside)) task.outside = true;
    else if (!outside) delete task.outside;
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
    if (event.ran?.some((run) => run.code !== 0)) throw new Refused('A run did not pass, so this is not done yet. Nothing was written.');
    if (!event.ran?.length) need(event, 'proof', 'Show how you know it works: --run "<your test command>" runs it and keeps the result. With no test: --proof "<what you did and saw, or a link>".');
    task.result = { ...pick(event), id: event.id, ran: event.ran ?? [], ...(event.commit ? { commit: event.commit } : {}), ...(event.pushed !== undefined ? { pushed: event.pushed } : {}) };
    letGo(task, event.at, config);
    task.sentBack = null;
    task.checking = [];
    task.state = config.check === 'off' ? 'done' : 'to-check';
  },
  check(task, event, config, _fresh, board) {
    notTakenBack(task, event);
    if (task.state !== 'to-check') throw new Refused(`${task.id} isn't waiting for a check.`);
    mayCheck(task, event, config, 'check', board.deciding);
    task.checking = [{ who: event.who, at: event.at, of: task.result.id }, ...task.checking.filter((one) => !same(one.who, event.who))];
  },
  confirm(task, event, config, _fresh, board) {
    notTakenBack(task, event);
    if (task.state !== 'to-check') throw new Refused(`${task.id} isn't waiting for a check.`);
    mayCheck(task, event, config, 'confirm', board.deciding);
    need(event, 'checked', 'Say what you checked yourself: confirm <task> "<what you ran and saw>".');
    if (event.ran?.length && event.ran.at(-1).code !== 0) throw new Refused('The last run did not pass. Reject the result, or check it again with a command that passes.');
    task.check = { who: event.who, at: event.at, checked: event.checked, where: event.where ?? '', ran: event.ran };
    task.checking = [];
    task.state = 'done';
  },
  reject(task, event, config) {
    notTakenBack(task, event);
    if (task.state !== 'to-check' && task.state !== 'done') throw new Refused(`${task.id} has no result to send back.`);
    mayCheck(task, event, config, 'reject');
    need(event, 'why', 'Say what is wrong: reject <task> "<what you saw>".');
    task.sentBack = { who: event.who, at: event.at, why: event.why, ran: event.ran };
    Object.assign(task, { state: 'open', check: null, checking: [] });
    task.tries += 1;
  },
};

const pick = ({ who, at, text = '', tried = '', next = '', proof = '', where = '' }) => ({ who, at, text, tried, next, proof, where });

/**
 * The board after every entry, oldest first. Entries were checked against the log before they were written; they are
 * checked again here, so a hand-made entry that breaks a rule changes nothing.
 */
export function replay(entries) {
  const board = { tasks: new Map(), findings: new Map(), areas: new Map(), config: { ...DEFAULTS } };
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

const isNewer = (raw) => Number.isInteger(raw?.v) && raw.v > 2 && typeof raw.type === 'string' && Number.isSafeInteger(raw.at) && !!readWho(raw.who);

/**
 * Small differences between clocks are smoothed, so time doesn't run backwards. After a big one, the newest writer's
 * time counts: one computer that is a year ahead must not stop everyone else's clock.
 */
const timeOf = (at, last) => (last > at && last - at <= SKEW ? last : at);

function apply(board, event) {
  if (event.type === 'settings') {
    const strength = { off: 0, 'other-agent': 1, 'other-person': 2 };
    if (isAgent(event.who) && strength[event.settings.check] < strength[board.config.check]) {
      throw new Refused('A person has to run settings to weaken the check. An agent app cannot do that.');
    }
    const { skip: _, ...changed } = event.settings;
    board.config = { ...board.config, ...changed }; // from this entry on; what came before keeps its rules
    return;
  }
  if (event.type === 'area') {
    if (isAgent(event.who)) throw new Refused('A person has to set or clear an area. An agent app cannot do that.');
    if (event.clear) {
      if (!board.areas.has(event.area)) throw new Refused(`No area called ${event.area} is set.`);
      board.areas.delete(event.area);
      clearOutside(board);
      return;
    }
    const before = board.areas.get(event.area);
    const does = event.does !== undefined ? event.does : (before?.does ?? []);
    const checks = event.checks !== undefined ? event.checks : (before?.checks ?? []);
    if (!does.length && !checks.length) {
      if (!before) throw new Refused('Say who builds or checks: area <name> --does "…" --checks "…".');
      board.areas.delete(event.area);
      clearOutside(board);
      return;
    }
    board.areas.set(event.area, { name: event.area, does, checks, who: event.who, at: event.at });
    clearOutside(board);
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
  const task = known ? { ...known, notes: [...known.notes], talk: [...known.talk], takenBack: [...known.takenBack] } : newTask(event.task, event.at);
  RULES[event.type](task, event, board.config, !known, board);
  if (event.type === 'claim' && known?.state === 'to-check') event.tookBack = known.result.id;
  if (event.type === 'claim' && known?.holder && !same(known.holder, event.who)) event.lost = { who: known.holder, quiet: Math.max(0, event.at - known.seen) };
  if (event.type === 'claim' && task.outside && (!known?.holder || !same(known.holder, event.who) || isStale(known, event.at, board.config))) {
    event.outside = areaFor(board, event.task)?.doesFrom;
  }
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
  apply({ tasks: new Map(board.tasks), findings: new Map(board.findings), areas: new Map(board.areas), config: board.config, deciding: true }, event);
  const { type, who, task, name, state, settings } = event;
  const stored = {
    // Copies from before results could be taken back would still let someone check one. They turn down a 2, and say to pull.
    v: event.tookBack ? 2 : 1,
    type,
    at,
    who: trim(who),
    ...(task ? { task } : {}),
    ...(name ? { name, state } : {}),
    ...(settings ? { settings } : {}),
    ...(type === 'area' ? { area: event.area, ...(event.clear ? { clear: true } : {}), ...(event.does !== undefined ? { does: event.does } : {}), ...(event.checks !== undefined ? { checks: event.checks } : {}) } : {}),
    ...(event.take ? { take: true } : {}),
    ...(event.anyway ? { anyway: true } : {}),
    ...(event.of ? { of: event.of } : {}),
  };
  for (const key of FIELDS) if (event[key]) stored[key] = event[key];
  if (event.commit) stored.commit = event.commit;
  if (event.pushed !== undefined) stored.pushed = event.pushed;
  if (event.ran !== undefined) stored.ran = event.ran;
  return stored;
}

export const ran = (entry) => entry.ran.map(({ command, code, here, untracked }) => `${JSON.stringify(clean(command, 120))} (exit ${code ?? 'unknown'}${here ? ', in their own folder' : ''}${untracked ? ', with files there that are not in the commit' : ''})`).join(', ');
/** Copies from before runs were kept drop a result with no proof in words, so the commands are written there too. */
export const proofOf = (runs) => (runs?.length ? clean(`Ran ${runs.map(({ command }) => command).join(' && ')}`, 300) : '');
/** Entries from before runs were kept say nothing about them, which isn't the same as running nothing. */
export const runReport = (entry) => (entry.ran?.length ? `ran ${ran(entry)}` : entry.ran ? 'ran nothing' : 'noted no run');

/** Who checked it and how, on one line. That it's another person goes without saying; that it isn't doesn't. */
export function checkReport(task) {
  const check = task.check ?? task.sentBack;
  if (!check) return '';
  const who = JSON.stringify(label(check.who)) + (check.who.login ? ` (@${check.who.login})` : '');
  const relation = !samePerson(task.result?.who, check.who) ? '' : same(task.result.who, check.who) && check.who.agent ? ' (its own author)' : check.who.agent ? ' (another agent of the same person)' : ' (the same person)';
  const said = task.check ? (check.ran?.length ? `checked by ${who}, who` : `${who} said yes, and`) : `${who} sent it back, and`;
  return `${said} ${runReport(check)}${relation}`;
}
/** What a run on the board is worth. Said once, beside the full story, and not on every line. */
export const REPORTED = "Runs are what each computer reported. The board can't prove them.";
const trim = (who) => Object.fromEntries(Object.entries(who).filter(([, value]) => value));

/** A task with everything that depends on the time of reading. */
export function view(task, now, config) {
  const stale = isStale(task, now, config);
  const until = task.holder ? Math.min(now, staleAt(task, config)) : 0;
  const worked = task.worked + (task.holder ? Math.max(0, until - task.since) : 0);
  const open = task.state !== 'done';
  return {
    ...task,
    checking: (task.checking ?? []).filter((one) => task.state === 'to-check' && one.of === task.result?.id && now <= one.at + config.staleMinutes * MINUTE),
    checkSummary: checkReport(task),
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

/** Why results in this part of the work were sent back before, newest first: what a checker taught someone else here. */
export function lessons(board, id, max = 3) {
  const area = areaOf(id);
  if (!area) return [];
  const seen = new Set([id]); // its own story is shown whole already
  const found = [];
  for (const event of board.events.toReversed()) {
    if (event.type !== 'reject' || areaOf(event.task) !== area || seen.has(event.task)) continue;
    seen.add(event.task);
    found.push(event);
    if (found.length === max) break;
  }
  return found;
}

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

/** Drops the outside-area mark from held tasks that now fit their area (e.g. after clearing or adding the holder). */
function clearOutside(board) {
  for (const [id, task] of board.tasks) {
    if (!task.outside || !task.holder || !buildsHere(board, task, task.holder)) continue;
    const copy = { ...task };
    delete copy.outside;
    board.tasks.set(id, copy);
  }
}

/** Opens one area to everybody when "all" names people. */
export const ANYONE = 'anyone';
/** Whether one name in --does or --checks ("Sam", "Codex", or "Sam/Codex") matches this worker. */
export function matchesMember(entry, who) {
  if (typeof who?.person !== 'string' || typeof entry !== 'string') return false;
  if (entry.toLowerCase() === ANYONE) return true;
  const slash = entry.indexOf('/');
  if (slash < 0) {
    const target = entry.toLowerCase();
    return who.person.toLowerCase() === target || (!!who.agent && who.agent.toLowerCase() === target);
  }
  const person = entry.slice(0, slash).toLowerCase();
  const app = entry.slice(slash + 1).toLowerCase();
  return who.person.toLowerCase() === person && !!who.agent && who.agent.toLowerCase() === app;
}

/** The area rules covering a task id (first part before "/", falling back per role to "all"), or null when none apply. */
export function areaFor(board, task) {
  const id = typeof task === 'string' ? task : task?.id;
  const areas = board?.areas;
  if (!areas?.size || typeof id !== 'string' || !id) return null;
  const slash = id.indexOf('/');
  const first = slash < 0 ? id : id.slice(0, slash);
  const own = first !== 'all' ? areas.get(first) : null;
  const rest = areas.get('all') ?? null;
  if (!own && !rest) return null;
  const does = own?.does?.length ? own.does : (rest?.does ?? []);
  const checks = own?.checks?.length ? own.checks : (rest?.checks ?? []);
  if (!does.length && !checks.length) return null;
  return {
    name: own ? own.name : rest.name,
    does,
    doesFrom: own?.does?.length ? own.name : (rest?.does?.length ? rest.name : null),
    checks,
    checksFrom: own?.checks?.length ? own.name : (rest?.checks?.length ? rest.name : null),
  };
}

/** Whether this worker builds in the task's area: true when no builders are named, or when they match --does. */
export function buildsHere(board, task, who) {
  if (typeof who?.person !== 'string') return false;
  const area = areaFor(board, task);
  return !area?.does.length || area.does.some((entry) => matchesMember(entry, who));
}

/** Who can take a task from here, in words: anyone, or the ones its area names. */
export function takers(board, task, name = (text) => `"${text}"`) {
  const area = areaFor(board, task);
  return area?.does.length && !area.does.some((one) => one.toLowerCase() === ANYONE) ? area.does.map(name).join(' or ') : 'anyone';
}

/** Whether this worker usually checks in the task's area: true when no checkers are named, or when they match --checks. */
export function checksHere(board, task, who) {
  if (typeof who?.person !== 'string') return false;
  const area = areaFor(board, task);
  return !area?.checks.length || area.checks.some((entry) => matchesMember(entry, who));
}

/** All areas on the board, alphabetically with "all" last. */
export function sortedAreas(board) {
  return [...(board?.areas?.values() ?? [])].sort((a, b) => (a.name === 'all') - (b.name === 'all') || a.name.localeCompare(b.name));
}
