// What can be worked out from the log, with nothing asked of anyone: who helped whom, what a finding rests on, and what
// the team already knows about a task. Nothing here decides who holds what, so copies that don't know it still agree.
import { answers, areaOf, same, samePerson, stems } from './rules.mjs';

/**
 * What takes a walk through the whole board to know, worked out once for each: `status` and the page ask about every
 * task. A board never changes after it's read; the next entry makes a new one.
 */
const kept = new WeakMap();
function index(board) {
  if (!kept.has(board)) {
    const place = new Map(); // where each entry is in the log: a clock can be wrong, the order can't
    const first = new Map(); // finding => when it was first written
    const died = new Map(); // finding => since when it is a dead end
    const said = { from: new Map(), leads: new Map() }; // finding => when its list was last written
    const put = new Map(); // finding => when it was put on the task it's on
    const early = new Map(); // task => results that say what was tried on the way
    const added = new Set(); // tasks someone put there for others
    for (const [i, event] of board.events.entries()) {
      place.set(event.id, i);
      if (event.type === 'add') added.add(event.task);
      if (event.type === 'done' && (says(event.tried) || says(event.next))) push(early, event.task, event);
      if (event.type !== 'finding') continue;
      if (!first.has(event.name)) first.set(event.name, i);
      for (const side of ['from', 'leads']) if (event[side]) said[side].set(event.name, i);
      if (event.state !== 'dead') died.delete(event.name);
      else if (!died.has(event.name)) died.set(event.name, i);
      if (event.task && put.get(event.name)?.task !== event.task) put.set(event.name, { task: event.task, i });
    }
    const onTask = new Map();
    for (const f of board.findings.values()) if (f.task) push(onTask, f.task, { f, i: put.get(f.name)?.i ?? 0 });
    // A name in a link is what it was when that was written: a finding by the same name that came later changes nothing.
    const meant = (name, i) => (first.get(name) < i || !board.tasks.has(name) ? name : asTask(board, name));
    const all = linksOf(board, { meant, said, place });
    kept.set(board, { all, meant, place, first, died, early, added, onTask, under: deadUnder(board, all) });
  }
  return kept.get(board);
}
const push = (map, key, value) => map.get(key)?.push(value) ?? map.set(key, [value]);

/** Whether a text says anything. "nothing yet" is what the board itself tells people to write when there's nothing. */
const says = (text) => !!text && !/^(?:none|nothing(?: yet)?|n\/a|-+)[.!]?$/i.test(text.trim());
const wrote = (note) => [note.text, note.tried, note.next, note.need].some(says);

/**
 * Every link, both ways: name => { from: Set, leads: Set }. A link may be written at either end. A finding and a task may
 * have one name: it then means the finding, if there was one yet, and the task goes by `asTask`.
 */
export const links = (board) => index(board).all;
const TASK = 'task:'; // no name can hold a colon
export const asTask = (board, id) => (board.findings.has(id) ? TASK + id : id);
export const nameOf = (key) => (key.startsWith(TASK) ? key.slice(TASK.length) : key);
/** The task that goes by this in the links, if it is one. */
export const taskAt = (board, key) => (board.findings.has(key) ? undefined : board.tasks.get(nameOf(key)));

/** What a result says it was built on, by the names the links go by. */
export const builtOn = (board, result) => (result?.built ?? []).map((name) => index(board).meant(name, index(board).place.get(result.id)));

function linksOf(board, { meant, said, place }) {
  const all = new Map();
  const at = (name) => all.get(name) ?? all.set(name, { from: new Set(), leads: new Set() }).get(name);
  const link = (below, above) => {
    if (below === above) return;
    at(above).from.add(below);
    at(below).leads.add(above);
  };
  for (const f of board.findings.values()) {
    for (const name of f.from ?? []) link(meant(name, said.from.get(f.name)), f.name);
    for (const name of f.leads ?? []) link(f.name, meant(name, said.leads.get(f.name)));
  }
  for (const task of board.tasks.values()) for (const name of task.result?.built ?? []) link(meant(name, place.get(task.result.id)), asTask(board, task.id));
  return all;
}

/** How many dead ends are looked for under one thing. A list this long may have left some out. */
export const MOST = 20;
/**
 * The dead ends that something rests on, however far down, nearest first. A finding that turned out wrong takes what
 * was built on it along, and nobody would go and look for that by hand.
 */
export const deadBelow = (board, key) => [...(index(board).under.get(key) ?? [])].filter((one) => one !== key).slice(0, MOST);

/** One walk up from all dead ends together. A walk down from each thing takes too long on a board made to be slow. */
function deadUnder(board, all) {
  const under = new Map();
  let fresh = new Map(); // what each thing learned in the last round
  for (const f of board.findings.values()) if (f.state === 'dead') fresh.set(f.name, [f.name]);
  for (const name of fresh.keys()) under.set(name, new Set([name]));
  const ranks = new Map();
  const rank = (above) => ranks.get(above) ?? ranks.set(above, new Map([...all.get(above).from].map((name, i) => [name, i]))).get(above);
  while (fresh.size) {
    const asked = new Map(); // what rests right on those => on which of them
    for (const name of fresh.keys()) for (const above of all.get(name)?.leads ?? []) push(asked, above, name);
    const learned = new Map();
    for (const [above, names] of asked) {
      const has = under.get(above) ?? under.set(above, new Set()).get(above);
      if (has.size > MOST) continue; // one more than is shown, because it may be its own
      if (names.length > 1) names.sort((a, b) => rank(above).get(a) - rank(above).get(b)); // in the order they were linked
      for (const name of names) for (const dead of fresh.get(name)) if (has.size <= MOST && !has.has(dead)) has.add(dead) && push(learned, above, dead);
    }
    fresh = learned;
  }
  return under;
}

/** Everything that rests on this, however far up, nearest first. */
export function restingOn(board, name) {
  const all = links(board);
  const seen = new Set([name]);
  for (const one of seen) for (const above of all.get(one)?.leads ?? []) seen.add(above);
  seen.delete(name);
  return seen;
}

/** Work that counts: someone else checked it, or this board doesn't check. */
const counts = (board, task) => task.state === 'done' && (!!task.check || board.config.check === 'off');

/** A task's notes, with what was tried for results that are gone. The one that's there now says that itself. */
export function notesOf(board, task) {
  const early = (index(board).early.get(task.id) ?? []).filter((event) => event.id !== task.result?.id);
  if (!early.length) return task.notes;
  return [...task.notes, ...early.map(({ who, at, tried = '', next = '', where = '' }) => ({ who, at, text: '', tried, next, where }))].sort((a, b) => a.at - b.at);
}

/** A task nobody put there for others and nobody began: most often a mistyped name, and nothing can take it away. */
export function empty(board, task) {
  const { added, onTask } = index(board);
  return task.state === 'open' && !task.title && !task.result && !task.takenBack.length && !task.talk.length && !added.has(task.id) && !onTask.has(task.id) && !notesOf(board, task).some(wrote);
}

/**
 * Who else a finished task owes something to, as [{ who, how }], one line for each person. It comes from the entries
 * themselves, so nobody has to remember to give credit: notes left on an earlier try, a check that sent it back, and
 * what the result says it was built on.
 */
export function helpers(board, task) {
  const { result } = task;
  if (!result || !['to-check', 'done'].includes(task.state)) return []; // one that was sent back is nobody's yet
  const { place, first, died, onTask } = index(board);
  const found = new Map();
  const add = (who, how) => {
    if (!who || samePerson(who, result.who)) return;
    const key = who.person.toLowerCase();
    if (!found.has(key)) found.set(key, { who, how });
  };
  // Only what was there before the result can have helped it. A dead end by then was a warning; a later one misled it.
  const end = place.get(result.id);
  const stands = (f) => !(died.get(f.name) > end);
  for (const who of task.caught ?? []) add(who, 'caught a mistake');
  for (const note of notesOf(board, task)) if (!note.need && wrote(note)) add(note.who, 'left notes');
  for (const name of result.built ?? []) {
    const f = first.get(name) < end && board.findings.get(name);
    const other = board.tasks.get(name);
    if (f) stands(f) && add(f.firstBy, 'found something it uses');
    else if (other && counts(board, other) && place.get(other.result.id) < end) add(other.result.who, 'did work it uses');
  }
  for (const { f, i } of onTask.get(task.id) ?? []) if (i < end && stands(f)) add(f.firstBy, 'found something on it');
  return [...found.values()];
}

/**
 * What each person did. Only work that got through its check counts, and so do the help and the check it had: a result
 * that's sent back later takes all three along. Nothing between two agents of one person counts, and nothing twice for
 * one task.
 */
export function people(board) {
  const all = new Map();
  const at = ({ person }) => {
    const key = person.toLowerCase();
    return all.get(key) ?? all.set(key, { person, done: 0, helped: 0, checked: 0, caught: 0, findings: 0, holds: 0, at: 0 }).get(key);
  };
  const caught = new Set();
  for (const event of board.events) {
    const one = at(event.who);
    one.at = Math.max(one.at, event.at);
    if (event.type !== 'reject' || samePerson(event.author, event.who)) continue;
    const key = `${one.person.toLowerCase()}/${event.task}`;
    if (!caught.has(key)) one.caught += 1;
    caught.add(key);
  }
  // One that was a dead end from the start is worth as much: it saves others the way there.
  const { first, died } = index(board);
  for (const f of board.findings.values()) if (f.state !== 'dead' || died.get(f.name) === first.get(f.name)) at(f.firstBy).findings += 1;
  for (const task of board.tasks.values()) {
    if (task.holder) at(task.holder).holds += 1;
    if (!counts(board, task)) continue;
    at(task.result.who).done += 1;
    for (const one of new Set(answers(task.check).filter(({ who }) => !samePerson(who, task.result.who)).map(({ who }) => at(who)))) one.checked += 1;
    for (const { who } of helpers(board, task)) at(who).helped += 1;
  }
  return [...all.values()].sort((a, b) => b.done - a.done || b.helped - a.helped || b.checked - a.checked || a.person.localeCompare(b.person));
}

/**
 * What the work took, by what each computer reported: for each task, and for each person's app. `counted` says for how
 * many of the results by an agent there is a count, because a sum over half of them would mislead.
 */
const took = new WeakMap();
const WROTE = { note: false, stuck: false, done: false, release: false, confirm: true, reject: true };
export function tokens(board) {
  if (took.has(board)) return took.get(board);
  const tasks = new Map();
  const all = new Map();
  const at = (map, key, start) => map.get(key) ?? map.set(key, start()).get(key);
  const here = (task, who, app, check) => at(at(tasks, task, () => new Map()), `${who.person}/${app}/${check}`.toLowerCase(), () => ({ who: { person: who.person, agent: app }, ...(check ? { check: true } : {}), in: 0, cached: 0, out: 0, none: true }));
  for (const { type, who, task: on, used } of board.events) {
    // Whoever wrote about a task worked on it. An entry without a word on that is a hole in the count.
    if (who.agent && Object.hasOwn(WROTE, type) && board.tasks.has(on)) {
      const one = here(on, who, who.agent, WROTE[type]);
      if (!used?.some(({ task, app, check }) => task === on && !!check === WROTE[type] && app.toLowerCase() === who.agent.toLowerCase())) one.part = true;
    }
    for (const { task, app, check, part, more, said, ...one } of used ?? []) {
      if (!board.tasks.has(task)) continue;
      const total = at(all, `${who.person}/${app}`.toLowerCase(), () => ({ who: { person: who.person, agent: app }, in: 0, cached: 0, out: 0, checking: 0, tasks: new Set() }));
      const mine = here(task, who, app, !!check);
      for (const sum of [mine, total]) for (const key of ['in', 'cached', 'out']) sum[key] += one[key];
      if (one.in + one.cached + one.out) mine.none = false;
      // A number that someone gave is for all of it. The others add up, and the last says whether there's more to come.
      mine.part = part || (mine.part && !said);
      mine.more = more;
      if (check) total.checking += one.in + one.out;
      total.tasks.add(task);
    }
  }
  for (const by of tasks.values()) for (const one of by.values()) if (one.none || one.part || one.more) at(all, `${one.who.person}/${one.who.agent}`.toLowerCase(), () => ({ tasks: null })).part = true;
  for (const [key, one] of all) if (!one.tasks) all.delete(key);
  const results = [...board.tasks.values()].filter(({ result }) => result?.who.agent);
  const whole = ({ id, result: { who } }) => {
    const one = tasks.get(id)?.get(`${who.person}/${who.agent}/false`.toLowerCase());
    return !!one && !one.none && !one.part && !one.more;
  };
  const found = {
    tasks: new Map([...tasks].map(([id, by]) => [id, [...by.values()].sort((a, b) => !!a.check - !!b.check)])),
    people: [...all.values()].map((one) => ({ ...one, tasks: one.tasks.size })).sort((a, b) => a.who.person.localeCompare(b.who.person) || a.who.agent.localeCompare(b.who.agent)),
    results: results.length,
    counted: results.filter(whole).length,
  };
  took.set(board, found);
  return found;
}

/** How each app's work fares: results that were checked, and how many of those passed the first time. */
export function apps(board) {
  const all = new Map();
  for (const event of board.events) {
    if (event.type !== 'confirm' && event.type !== 'reject') continue;
    const name = event.author?.agent;
    // The first answer a task got from someone else. One sent back after it was done counts as sent back.
    if (!name || same(event.author, event.who)) continue;
    const key = name.toLowerCase();
    const one = all.get(key) ?? all.set(key, { app: name, tasks: new Set(), back: new Set() }).get(key);
    one.tasks.add(event.task);
    if (event.type === 'reject') one.back.add(event.task);
  }
  return [...all.values()].map(({ app, tasks, back }) => ({ app, checked: tasks.size, first: tasks.size - back.size })).sort((a, b) => b.checked - a.checked || a.app.localeCompare(b.app));
}

/** How much a finding seems to be about this task, as a function of the finding: 0 is not at all. */
export function about(id, title = '') {
  const area = areaOf(id);
  const place = stems(area); // the area's own name says nothing about what the work is
  const mine = [...stems(`${id} ${title}`)].filter((word) => !place.has(word));
  return (f) => {
    const theirs = stems(`${f.name} ${f.text}`);
    const shared = mine.filter((word) => theirs.has(word)).length;
    const near = !!area && !!f.task && areaOf(f.task) === area;
    return shared >= 2 || (near && shared >= 1) ? shared + (near ? 1 : 0) : 0;
  };
}

/**
 * Findings that seem to be about this task and aren't on it already, best first: dead ends too, which save the most.
 * A word that few findings hold says more than one that many do, and so does one in a short text (BM25).
 */
export function related(board, id, title = '', max = 3) {
  const fits = about(id, title);
  const mine = stems(`${id} ${title}`);
  const texts = new Map(); // finding => its words
  const holds = new Map(); // word of this task => how many findings hold it
  let long = 0;
  for (const f of board.findings.values()) {
    const words = stems(`${f.name} ${f.text}`);
    texts.set(f, words);
    long += words.size;
    for (const word of mine) if (words.has(word)) holds.set(word, (holds.get(word) ?? 0) + 1);
  }
  const usual = long / texts.size;
  const found = [];
  let age = 0;
  for (const [f, words] of texts) {
    age += 1; // newest last
    if (f.task === id || !fits(f)) continue;
    let score = 0;
    for (const [word, n] of holds) if (words.has(word)) score += Math.log(1 + (texts.size - n + 0.5) / (n + 0.5)) * (2.2 / (1 + 1.2 * (0.25 + (0.75 * words.size) / usual)));
    if (areaOf(id) && f.task && areaOf(f.task) === areaOf(id)) score *= 1.25;
    if (f.state === 'checked') score *= 1.1;
    found.push({ f, score, age });
  }
  return found.sort((a, b) => b.score - a.score || b.age - a.age).slice(0, max).map(({ f }) => f);
}

/** Another first part that this one is most likely a mistyped version of, or null: "apii/x" where everyone writes "api/…". */
export function mistyped(board, id) {
  const [own, ...rest] = id.split('/');
  if (!rest.length || own.length < 3) return null;
  const used = new Set([...board.areas.keys(), ...[...board.tasks.keys()].filter((one) => one !== id && one.includes('/')).map((one) => one.split('/')[0])]);
  if (used.has(own)) return null;
  // "all" is no part of a name, and app1 next to app2 is most likely meant.
  const bare = (text) => text.replace(/\d/g, '');
  return [...used].find((one) => one.length >= 3 && one !== 'all' && bare(one) !== bare(own) && nearly(own, one)) ?? null;
}

/** One letter too many, too few, wrong, or two swapped. */
function nearly(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const rest = (text, skip) => text.slice(i + skip);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2));
}

/** The findings that have a link, as a drawing GitHub shows by itself (Mermaid), or '' for none. Names can't hold anything but small letters, digits and - _ . / */
export function map(board, max = 60, all = links(board)) {
  const names = [...all.keys()].slice(0, max);
  if (!names.length) return '';
  const id = new Map(names.map((name, i) => [name, `n${i}`]));
  const out = ['flowchart LR', ...(all.size > max ? [`  %% ${all.size - max} more are left out`] : []), ...names.map((name) => `  ${id.get(name)}${board.findings.has(name) ? `["${name}"]` : `(["${nameOf(name)}"])`}${board.findings.get(name)?.state === 'dead' ? ':::dead' : ''}`)];
  for (const name of names) for (const above of all.get(name).leads) if (id.has(above)) out.push(`  ${id.get(name)} --> ${id.get(above)}`);
  if (names.some((name) => board.findings.get(name)?.state === 'dead')) out.push('  classDef dead stroke-dasharray: 4 4');
  return out.join('\n');
}
