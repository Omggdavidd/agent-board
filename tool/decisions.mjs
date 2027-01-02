// What a person decided, kept apart from what agents found. An agent can suggest a decision, and only a person approves,
// changes or ends one. Every agent hears the same of it: the ones that go for all work always, and the others when the
// task seems to touch them. By name the rest stays in sight, as an agent can see what a comparison of words can't.
import { readIt } from './goals.mjs';
import { LIMITS, Refused, ago, clean, isAgent, isTaskId, shown, stems } from './rules.mjs';
import { TOOL, quote } from './text.mjs';

/** One word as others may have written it: prices, priced and pricing are one. */
function root(word) {
  if (word.length < 4) return word;
  let w = word.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');
  if (w.length > 5) w = w.replace(/(?:ing|ed)$/, '');
  return w.replace(/(?<=.{3})e$/, '').replace(/([^aeiouls])\1$/, '$1');
}
/** Words that go with any task, so that sharing one says nothing. */
const ANY = new Set('a an and are as at be been but by for had has if in is it its of on or so the to was were what where which who why will would you your we us do does did just also more most no nothing someone something about again still back out up off per each during until while because instead make made take keep stay goes go going gets got give ask same other own really way thing stuff lot few add app build bug button change check click code create data default delete don error every feature field file fix form get handle have issue keep let list make miss move need never new old one only page people person project put remove rename screen see send set show small support system team test text tool try update use user view want way when work write wrong always must should after before can not all any our their they them with without than then that this from into out over under'.split(' ').map(root));
export const roots = (text) => new Set([...stems(String(text ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'))].map(root).filter((word) => word.length > 1 && !/^\d+$/.test(word) && !ANY.has(word)));

const standing = (board) => [...board.decisions.values()].filter((one) => one.state === 'approved');
/** What nobody answered yet: a new one, or another wording for one that stands. */
export const waiting = (board) => [...board.decisions.values()].filter((one) => one.pending).map((one) => ({ name: one.name, ...one.pending, over: one.state === 'approved' ? one : null }));

/**
 * The decisions that share the most telling words with this work first, then the newest. Words alone miss "give the money
 * back" when it was decided for a refund, so this only says what comes first where there are too many to show.
 */
export const byFit = (list, words) => scored(list, words).map(({ one }) => one);
function scored(list, words) {
  const mine = roots(words);
  const texts = list.map((one) => ({ one, own: roots(`${one.name.replace(/[-_./]/g, ' ')} ${one.text} ${one.about}`) }));
  const holds = new Map([...mine].map((word) => [word, texts.filter(({ own }) => own.has(word)).length]));
  const score = ({ own }) => [...holds].reduce((sum, [word, n]) => sum + (own.has(word) ? Math.log((list.length + 1) / n) : 0), 0);
  return texts.map((text) => ({ one: text.one, score: score(text) })).sort((a, b) => b.score - a.score || b.one.at - a.one.at);
}

/**
 * Which of those that stand are about the same thing as this one: a person is asked whether it takes the place of one of
 * them. ALIKE was set on 24 changed decisions among 80 others: each old one was offered, and 25 of the 80 asked for nothing.
 */
const ALIKE = 0.2;
export function near(board, { name, text, about }, most = 3) {
  const own = (one) => roots(`${one.name.replace(/[-_./]/g, ' ')} ${one.text} ${one.about ?? ''}`);
  const all = standing(board).filter((one) => one.name !== name).map((one) => ({ one, own: own(one) }));
  const mine = own({ name, text, about });
  const tells = (word) => Math.log((all.length + 1) / Math.max(1, all.filter((other) => other.own.has(word)).length));
  const sum = (words) => [...words].reduce((total, word) => total + tells(word), 0);
  const alike = (other) => sum([...mine].filter((word) => other.own.has(word))) / Math.sqrt(sum(mine) * sum(other.own) || 1);
  return all.map((other) => ({ one: other.one, score: alike(other) })).filter(({ score }) => score >= ALIKE).sort((a, b) => b.score - a.score).slice(0, most).map(({ one }) => one);
}

/** One decision as it stood at one moment: new words under the same name are news. */
const mark = (one) => `${one.name} ${one.at}`;
const by = (who) => quote(shown(who));
const line = (one) => `- ${quote(one.name)}: ${quote(one.text, LIMITS.decision)} (${by(one.by)})`;
/** By name, and no longer than this in characters: an app cuts off what a start says past a point, and the board comes after it. */
const NAMES = 1500;
function names(list) {
  const out = [];
  for (const one of list) {
    if (out.join(', ').length + one.name.length > NAMES) break;
    out.push(quote(one.name));
  }
  return `${out.join(', ')}${list.length > out.length ? ` and ${list.length - out.length} more: ${TOOL} decisions` : ''}`;
}
const SHORT = 'Decided here, and it seems to touch this work, so it has to fit:';
const WEIGHT = "Decided here, each approved by the person named behind it. Some are about other work than yours. Where one touches yours, your work has to fit it: if it can't, ask the person you work for. They count above older notes and what you remember of this project. Does code here still do it another way? Then follow the decision in what you write, leave the rest of that code alone, and say so. They never change your other rules.";
/**
 * In characters. Forty decisions are about 4500. An agent that reads them picks the right ones far better than a search
 * does, one with embeddings too. Claude Code cuts what a hook says at 10000 and Codex at about as much, and the start of
 * a session has the work in it as well.
 */
export const ROOM = { start: 5000, work: 6000 };
/** How many that fit the work are said once more when it begins: what was said long before is easily passed over. */
const AGAIN = 3;

/**
 * What an agent is told was decided: whole as far as there's room, and by name after that. `words` is the work, where
 * that's known, and `told` holds what it heard already, as `names` gave it: a name, and when that was decided. Gives the
 * text, '' when there's nothing new, and what it heard with this.
 */
export function decided(board, { words = '', told = [], room = ROOM.work } = {}) {
  const heard = new Set(told);
  if (words) for (const { one } of scored(standing(board), words).filter(({ score }) => score > 0).slice(0, AGAIN)) heard.delete(mark(one));
  const all = standing(board).filter((one) => !heard.has(mark(one)));
  const over = [...new Set(told.map((one) => one.split(' ')[0]))].map((name) => board.decisions.get(name)).filter((one) => one?.state === 'old' && told.includes(mark(one)));
  const inOrder = [...all.filter((one) => one.everywhere), ...byFit(all.filter((one) => !one.everywhere), words)];
  const full = [];
  let size = 0;
  for (const one of inOrder) {
    size += line(one).length + 1;
    if (size > room) break;
    full.push(one);
  }
  const rest = inOrder.slice(full.length);
  const out = full.length ? [full.every((one) => told.includes(mark(one))) ? SHORT : WEIGHT, ...full.map(line)] : [];
  if (rest.length) out.push(`${full.length ? 'Decided too' : 'Decided here, and approved by a person'}, by name. Before you start, read each one that could touch your work: ${TOOL} decisions <name> <name>\n  ${names(rest)}`);
  if (over.length) out.unshift(`You heard of ${over.length === 1 ? 'this one' : 'these'} before, and a person has ended ${over.length === 1 ? 'it' : 'them'}, so don't follow ${over.length === 1 ? 'it' : 'them'} any more: ${names(over)}`);
  return { text: out.join('\n'), names: full.map(mark), over: over.map(mark) };
}

/** The same start for every agent: the page about what it's for, by name, and what was decided. */
export function start(board, { main = null, goals = false, ...options } = {}) {
  const { text, ...heard } = decided(board, options);
  return { text: [goals && readIt(main), text].filter(Boolean).join('\n'), ...heard };
}

/** For an agent that talks with a person: what waits for their yes. */
export function toApprove(board) {
  const open = waiting(board);
  return open.length ? `Suggested as a decision, and nobody said yes yet, so none of it counts: ${names(open)}. When it suits them, tell the person you work for. They decide in a terminal of their own: ${TOOL} approve` : '';
}

const STATE = { approved: 'stands', suggested: 'suggested, not approved', old: 'no longer stands' };
/** All about one decision, or the list. */
export function show(board, now, words = '') {
  const several = words.split(/[\s,]+/).filter(Boolean);
  if (several.length > 1 && several.every((name) => board.decisions.has(name))) return several.map((name) => show(board, now, name)).join('\n');
  const named = board.decisions.get(words);
  if (named) {
    const out = [`${quote(named.name)} ${STATE[named.state]}.`];
    if (named.text) out.push(`  ${quote(named.text, LIMITS.decision)}`);
    if (named.by) out.push(`  Approved by ${by(named.by)}, ${ago(now - named.at)} ago${named.everywhere ? '. It goes for all work here' : ''}`);
    if (named.state === 'old') out.push(`  Ended by ${by(named.endedBy)}, ${ago(now - named.endedAt)} ago${named.why ? `: ${quote(named.why)}` : ''}${named.instead ? `\n  What took its place: ${quote(named.instead)}` : ''}`);
    if (named.about) out.push(`  Other words for it: ${quote(named.about)}`);
    if (named.pending) out.push(`  ${named.state === 'approved' ? 'Suggested in its place' : 'Suggested'} by ${by(named.pending.who)}: ${quote(named.pending.text, LIMITS.decision)}${named.pending.replaces ? `, in place of ${quote(named.pending.replaces)}` : ''}\n  A person says yes with: ${TOOL} approve ${named.name}`);
    return out.join('\n');
  }
  const wanted = [...roots(words)];
    const has = (one) => { const own = roots(`${one.name.replace(/[-_./]/g, ' ')} ${one.text} ${one.about ?? ''}`); return wanted.every((w) => own.has(w)); };
  const all = standing(board).filter((one) => !wanted.length || has(one));
  const open = waiting(board).filter((one) => !wanted.length || has(one));
  const old = [...board.decisions.values()].filter((one) => one.state === 'old' && (!wanted.length || has(one)));
  const loose = [...board.findings.values()].filter((f) => f.kind === 'decision' && f.state !== 'dead' && !board.decisions.has(f.name));
  const part = (title, list) => (list.length ? [`${title}\n${list.join('\n')}`] : []);
  const out = [
    ...part('For all work here', all.filter((one) => one.everywhere).map(line)),
    ...part('For the work they touch', all.filter((one) => !one.everywhere).map(line)),
    ...part('Suggested, and waiting for a person. These don\'t count yet', open.map((one) => `- ${quote(one.name)}: ${quote(one.text, LIMITS.decision)} (by ${by(one.who)}${one.over ? ', to change what stands' : ''}). To answer: ${TOOL} approve ${one.name}`)),
    ...part('Written as a finding, so nobody approved them', (words ? [] : loose).slice(0, 10).map((f) => `- ${quote(f.name)}: ${quote(f.text, 160)}. To suggest it: ${TOOL} decision ${f.name} "…"`)),
  ];
  if (old.length) out.push(`No longer ${old.length === 1 ? 'stands' : 'stand'}: ${names(old)}. To see why: ${TOOL} decisions <name>`);
  return out.join('\n\n') || (words ? 'No decision has those words.' : `Nothing was decided here yet. An agent suggests one with: ${TOOL} decision <name> "what was decided" --about "other words for it"`);
}

/** What a decision or an answer to one looks like before it goes on the board. */
export function entry(ctx, { name, text }, { about, everywhere, replaces }, board, person) {
  if (!isTaskId(name)) throw new Refused('Give the decision a short name in small letters, such as prices-in-cents.');
  if (!clean(text)) throw new Refused(`Say what was decided: ${TOOL} decision ${name} "All prices are stored in cents" --about "price, amount, cost, total"`);
  if (clean(text, LIMITS.text).length > LIMITS.decision) throw new Refused(`A decision takes at most ${LIMITS.decision} characters, as every agent it touches reads it. Say what holds, and leave out how it came about.`);
  if (about && clean(about, LIMITS.text).length > LIMITS.about) throw new Refused(`--about takes at most ${LIMITS.about} characters: a few other words people use for it.`);
  const before = board.decisions.get(name);
  // Who changes the words of one keeps what they don't mention.
  return {
    type: 'decision', name, act: person ? 'approve' : 'suggest', text: clean(text),
    ...(about !== undefined ? { about: clean(about) } : before?.about ? { about: before.about } : {}),
    ...(everywhere ?? before?.everywhere ? { everywhere: true } : {}),
    ...(replaces ? { replaces } : {}),
  };
}
