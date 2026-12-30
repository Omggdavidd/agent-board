// The board as a page on GitHub: a README on the board's own branch. Everyone who can open the repository can open it,
// on a phone too, and nobody has to host anything or hand out a token. Each entry carries a fresh one, so times are
// written as times: nothing here can count up after it was written.
import { areaFor, buildsHere, checkReport, clean, label, proofOf, ran, sortedAreas, takers } from './rules.mjs';
import { change, groups } from './text.mjs';

const MINUTE = 60_000;
/** GitHub shows a page up to 500 KB. Past this, tasks keep their line and lose what's under it. */
const ROOM = 150_000;
const SHOWN = { trouble: 30, check: 30, working: 30, open: 40, done: 10, findings: 15, events: 15, notes: 5 };

/**
 * Someone's words as plain text: nothing in them can become a link, a picture, a heading or a tag. GitHub links email
 * and web addresses even when they're escaped, so an empty comment splits them. Tried on GitHub itself.
 */
export const plain = (text, max = 300) =>
  clean(text, max)
    .replace(/[\\`*_{}[\]()#+\-.!|~:@/=^$]/g, '\\$&')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\\@', '<!-- -->@')
    .replaceAll('\\:\\/', '\\:<!-- -->\\/')
    .replace(/(www)(\\\.)/gi, '$1<!-- -->$2');

const at = (time) => {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? 'at an unknown time' : `${date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
};

export function render(board, now, { activity = null } = {}) {
  const g = groups(board, now);
  const { staleMinutes } = board.config;
  const out = ['# Agent board', ''];
  let size = 0;
  const last = board.events.at(-1);
  out.push(`Who is on what, what they found, and whether someone else checked it. Updated ${at(now)}${last ? ` by ${plain(label(last.who))}` : ''}; reload for the latest.`, '');
  if (activity) out.push(`Names are what each writer typed. [GitHub's own record](${activity}) shows which account pushed each entry.`, '');
  if (board.config.check === 'off') out.push('Checking is off: nobody has to check finished work on this board.', '');
  const areas = sortedAreas(board);
  if (areas.length) {
    const both = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
    const areaLine = (a) => {
      const parts = [];
      if (a.does.length) parts.push(`${both(a.does.map((n) => plain(n)))} ${a.does.length === 1 ? 'builds' : 'build'}`);
      if (a.checks.length) parts.push(`${both(a.checks.map((n) => plain(n)))} ${a.checks.length === 1 ? 'checks' : 'check'}`);
      return `${plain(a.name)}: ${parts.join(', ')}`;
    };
    out.push(`Areas: ${areas.map(areaLine).join(' · ')}.`, '');
  }
  const section = (title, tasks, max, row) => {
    if (!tasks.length) return;
    out.push(`## ${title} (${tasks.length})`, '');
    for (const task of tasks.slice(0, max)) {
      const [head, ...more] = item(task, row(task));
      const under = more.join('\n');
      size += Buffer.byteLength(under);
      out.push(head, ...(size > ROOM ? [] : more));
    }
    if (tasks.length > max) out.push(`- and ${tasks.length - max} more`);
    out.push('');
  };
  const who = (value) => plain(label(value));
  const free = (t) => { const by = takers(board, t, plain); return `${by[0].toUpperCase()}${by.slice(1)} can take it.`; };
  section('Needs someone', g.trouble, SHOWN.trouble, (t) => (t.stale ? `${who(t.holder)} was last heard ${at(t.seen)}. ${free(t)}` : `${who(t.holder)} is stuck: ${plain(t.stuck.text)}`));
  section('Waiting for a check', g.check, SHOWN.check, (t) => {
    const checks = areaFor(board, t)?.checks ?? [];
    const next = t.checking.length ? `Being checked by ${t.checking.map((one) => who(one.who)).join(', ')}.` : checks.length ? `Usually checked by ${checks.map((n) => plain(n)).join(', ')}.` : 'Someone else has to check it.';
    return `By ${who(t.result.who)}, since ${at(t.result.at)}. ${next}`;
  });
  section('Being worked on', g.working, SHOWN.working, (t) => {
    const outside = t.outside && t.holder && !buildsHere(board, t, t.holder) ? areaFor(board, t)?.doesFrom : null;
    return `${who(t.holder)} since ${at(t.since)}. Free to take after ${at(t.seen + staleMinutes * MINUTE)} if there's no word by then.${outside ? ` Taken outside ${plain(outside)}.` : ''}`;
  });
  section('Open', g.open, SHOWN.open, (t) => (t.sentBack ? `${plain(checkReport(t), 2500)}: ${plain(t.sentBack.why)}` : free(t)));
  section('Done', g.done, SHOWN.done, (t) => `${who(t.result.who)}, ${t.check ? plain(checkReport(t), 2500) : 'not checked by anyone else'}.`);
  if (!board.tasks.size) out.push('Nothing on the board yet.', '');
  const found = [...board.findings.values()].reverse();
  if (found.length) out.push(`## Findings (${found.length})`, '', ...found.slice(0, SHOWN.findings).map((f) => `- **${plain(f.name)}** (${{ untested: 'not checked yet', checked: 'checked', dead: 'dead end' }[f.state]}, ${who(f.who)}): ${plain(f.text)}`), '');
  if (board.events.length) out.push('## What happened', '', ...board.events.slice(-SHOWN.events).reverse().map((event) => `- ${at(event.at)}: ${plain(change(event, { bare: true, board }))}`), '');
  return `${out.join('\n').trimEnd()}\n`;
}

/** One task: a line anyone can skim, and under it what was tried and proved. */
function item(task, line) {
  const more = [];
  const by = (entry) => `${plain(label(entry.who))}, ${at(entry.at)}`;
  for (const n of task.notes.slice(-SHOWN.notes)) {
    const parts = [n.text && plain(n.text, 600), n.tried && `**Tried:** ${plain(n.tried, 600)}`, n.next && `**Next:** ${plain(n.next, 600)}`, n.need && `**Asked for:** ${plain(n.need, 600)}`].filter(Boolean);
    if (parts.length) more.push(`${by(n)}<br>${parts.join('<br>')}`);
  }
  if (task.result) more.push(`Result by ${by(task.result)}<br>${plain(task.result.text, 600)}${task.result.proof && task.result.proof !== proofOf(task.result.ran) ? `<br>**Proof:** ${plain(task.result.proof, 600)}` : ''}${task.result.ran?.length ? `<br>**Ran:** ${plain(ran(task.result), 2500)}` : ''}`);
  if (task.check) more.push(`${plain(checkReport(task), 2500)}<br>${plain(task.check.checked, 600)}`);
  const head = `- **${plain(task.id)}**${task.title ? ` ${plain(task.title, 140)}` : ''}<br>${line}`;
  if (!more.length) return [head];
  return [head, '  <details><summary>Notes and proof</summary>', '', ...more.map((text) => `  ${text}\n`), '  </details>', ''];
}
