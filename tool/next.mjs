// What to do next, worked out from the board alone: no model, no extra trip. A result that waits comes before new work,
// because someone can't merge until it's checked.
import { buildsHere, canCheck, checksHere, label, samePerson } from './rules.mjs';
import { views } from './text.mjs';

const isMe = (who, me) => !!who && label(who).toLowerCase() === label(me).toLowerCase();

/** Up to `max` things this worker could do now, best first: { task, why, command }. */
export function next(board, me, now, { max = 3, skip } = {}) {
  const all = views(board, now).filter((task) => task.id !== skip);
  const oldest = (pick, at) => all.filter(pick).sort((a, b) => at(a) - at(b));
  const lacks = (t) => t.waits.some((one) => t.lacks?.includes(one)); // it was handed back until that is there
  const builds = (t) => !t.waits.length && buildsHere(board, t, me);
  // Work someone else usually checks goes last, so two people don't start on the same result.
  const waits = (mine) => oldest((t) => t.state === 'to-check' && !t.checking.length && canCheck(board, t, me) && checksHere(board, t, me) === mine, (t) => t.result.at).map((task) => ({ task, why: 'waits for a check', at: task.result.at, command: 'check' }));
  const found = [
    ...oldest((t) => t.state === 'claimed' && isMe(t.holder, me), (t) => t.since).map((task) => ({ task, why: 'you hold it', command: 'show' })),
    ...oldest((t) => t.state === 'open' && t.sentBack && !lacks(t) && isMe(t.result?.who, me), (t) => t.sentBack.at).map((task) => ({ task, why: 'your result was sent back', command: 'claim' })),
    ...waits(true),
    ...oldest((t) => t.state === 'open' && t.sentBack && !lacks(t) && samePerson(t.result?.who, me), (t) => t.sentBack.at).map((task) => ({ task, why: 'sent back to another session of yours', command: 'claim' })),
    ...oldest((t) => t.stale && builds(t) && !isMe(t.holder, me), (t) => t.seen).map((task) => ({ task, why: 'its holder went quiet', at: task.seen, command: 'claim' })),
    // One that beat several people goes last: it needs a person's thought more than another try.
    ...oldest((t) => t.state === 'open' && !t.hard && builds(t), (t) => t.addedAt).map((task) => ({ task, why: task.notes.length ? 'someone started it and left notes' : 'nobody has it', command: 'claim' })),
    ...oldest((t) => t.state === 'open' && t.hard && builds(t), (t) => t.addedAt).map((task) => ({ task, why: `${task.tries} tries so far, so read its notes first`, command: 'claim' })),
    ...waits(false),
  ];
  const seen = new Set();
  return found.filter(({ task }) => !seen.has(task.id) && seen.add(task.id)).slice(0, max);
}
