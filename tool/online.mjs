// The board as a page on GitHub: a README on the board's own branch. Everyone who can open the repository can open it,
// on a phone too, and nobody has to host anything or hand out a token. Each entry carries a fresh one, so times are
// written as times: nothing here can count up after it was written.
import { MOST, apps, asTask, deadBelow, links, map, nameOf, notesOf, people, tokens } from './known.mjs';
import { wrong as reason } from './mistakes.mjs';
import { plain as readable, plainTitle } from './plain.mjs';
import { SKEW, answers, areaFor, buildsHere, checkReport, clean, proofOf, ran, seen, shown, shows, sortedAreas, takers } from './rules.mjs';
import { change, groups, tokensText, took } from './text.mjs';

const MINUTE = 60_000;
/** GitHub shows a page up to 500 KB. Past this, tasks keep their line and lose what's under it. */
const ROOM = 150_000;
const SHOWN = { trouble: 30, check: 30, working: 30, open: 40, done: 10, findings: 15, events: 15, notes: 5, areas: 30, people: 30, names: 4, links: 5 };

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
/** The same for what someone wrote in sentences, without the marks that would only stand in the way here. */
const said = (text, max) => plain(readable(text, { sites: true }), max);

const at = (time) => {
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? 'at an unknown time' : `${date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
};

export function render(board, now, { activity = null } = {}) {
  const g = groups(board, now);
  const { staleMinutes } = board.config;
  const { name, about } = board.config;
  const out = [`# ${name ? plain(name) : 'Agent board'}`, '', ...(about ? [said(about), ''] : [])];
  let size = 0;
  const last = board.events.at(-1);
  out.push(`Who is on what, what they found, and whether someone else checked it. Updated ${at(now)}${last ? ` by ${plain(shown(last.who))}` : ''}; reload for the latest.`, '');
  if (activity) out.push(`Names are what each writer typed. [GitHub's own record](${activity}) shows which account pushed each entry.`, '');
  if (board.config.check === 'off') out.push('Checking is off: nobody has to check finished work on this board.', '');
  const all = links(board);
  const few = (names, max = SHOWN.links) => `${names.slice(0, max).map((n) => plain(seen(n))).join(', ')}${names.length > max ? ` and ${names.length - max} more` : ''}`;
  // The nearest one says enough: whoever opens it up finds the rest.
  const careful = ([first, ...more], key) => `${plain(first)}${all.get(key).from.has(first) ? '' : ', further down,'} is a dead end${more.length ? `, and so ${more.length === 1 ? 'is' : 'are'} ${more.length + 1 >= MOST ? 'at least ' : ''}${more.length} more` : ''}.`;
  areas(board, g, out, few);
  const section = (title, tasks, max, row) => {
    if (!tasks.length) return;
    out.push(`## ${title} (${tasks.length})`, '');
    for (const task of tasks.slice(0, max)) {
      const [head, ...more] = item(board, task, row(task), notesOf(board, task));
      const under = more.join('\n');
      size += Buffer.byteLength(under);
      out.push(head, ...(size > ROOM ? [] : more));
    }
    if (tasks.length > max) out.push(`- and ${tasks.length - max} more`);
    out.push('');
  };
  const who = (value) => plain(shown(value));
  const free = (t) => { const by = takers(board, t, (name) => plain(name)); return `${by[0].toUpperCase()}${by.slice(1)} can take it.`; };
  section('Needs someone', g.trouble, SHOWN.trouble, (t) => (t.stale ? `${who(t.holder)} was last heard ${at(t.seen)}. ${free(t)}` : `${who(t.holder)} is stuck: ${said(t.stuck.text)}`));
  section('Waiting for a check', g.check, SHOWN.check, (t) => {
    const checks = areaFor(board, t)?.checks ?? [];
    const next = t.checking.length ? `Being checked by ${t.checking.map((one) => who(one.who)).join(', ')}.` : checks.length ? `Usually checked by ${checks.map((n) => plain(seen(n))).join(', ')}.` : 'Someone else has to check it.';
    return `By ${who(t.result.who)}, since ${at(t.result.at)}. ${next}`;
  });
  section('Being worked on', g.working, SHOWN.working, (t) => {
    const outside = t.outside && t.holder && !buildsHere(board, t, t.holder) ? areaFor(board, t)?.doesFrom : null;
    const free = t.seen > now + SKEW ? `Written with a wrong clock, so ${plain('--take')} takes it.` : `Free to take after ${at(t.seen + staleMinutes * MINUTE)} if there's no word by then.`;
    return `${who(t.holder)} since ${at(t.since)}. ${free}${outside ? ` Taken outside ${plain(outside)}.` : ''}`;
  });
  section('Open', g.open, SHOWN.open, (t) => (t.sentBack ? `${plain(checkReport(t), 2500)}: ${answers(t.sentBack).map((one, at) => `${at ? `Also ${who(one.who)}: ` : ''}${said(reason(one.why))}`).join('<br>')}` : t.waits.length ? `Comes after ${few(t.waits)}.` : free(t)));
  section('Done', g.done, SHOWN.done, (t) => {
    const key = asTask(board, t.id);
    const wrong = deadBelow(board, key);
    return `${who(t.result.who)}, ${t.check ? plain(checkReport(t), 2500) : 'not checked by anyone else'}.${wrong.length ? ` **Look again:** ${careful(wrong, key)}` : ''}`;
  });
  if (!board.tasks.size) out.push('Nothing on the board yet.', '');
  const found = [...board.findings.values()].reverse();
  if (found.length) {
    out.push(`## Findings (${found.length})`, '');
    for (const f of found.slice(0, SHOWN.findings)) {
      const from = [...(all.get(f.name)?.from ?? [])].map(nameOf);
      const wrong = f.state === 'dead' ? [] : deadBelow(board, f.name);
      out.push(`- **${plain(f.name)}** (${f.kind ? `${plain(f.kind)}, ` : ''}${{ untested: 'not checked yet', checked: 'checked', dead: 'dead end' }[f.state]}, ${who(f.who)}): ${said(f.text)}${from.length ? `<br>Rests on ${few(from)}.` : ''}${wrong.length ? ` **Careful:** ${careful(wrong, f.name)}` : ''}`);
    }
    if (found.length > SHOWN.findings) out.push(`- and ${found.length - SHOWN.findings} more`);
    out.push('');
    const drawing = map(board, 60, all);
    // GitHub draws nothing at all past 500 lines between boxes.
    if (drawing && drawing.split(' --> ').length <= 500) out.push('<details><summary>What rests on what, as a drawing</summary>', '', '```mermaid', drawing, '```', '', '</details>', '');
  }
  team(board, out);
  if (board.events.length) out.push('## What happened', '', ...board.events.slice(-SHOWN.events).reverse().map((event) => `- ${at(event.at)}: ${said(change(event, { bare: true, board }))}`), '');
  return `${out.join('\n').trimEnd()}\n`;
}

/** Who works where, and how far each part is. With one part and no rules there's nothing to compare. */
function areas(board, g, out, few) {
  const rules = sortedAreas(board).filter((a) => a.name !== 'all');
  const rest = board.areas?.get('all');
  const names = (list) => (list?.length ? few(list, SHOWN.names) : '');
  const all = new Map(rules.map((a) => [a.name, { done: 0, working: 0, check: 0, trouble: 0 }]));
  for (const key of ['trouble', 'check', 'working', 'open', 'done']) {
    for (const { id } of g[key]) {
      const slash = id.indexOf('/');
      if (slash < 0 && !all.has(id)) continue;
      const name = slash < 0 ? id : id.slice(0, slash);
      const one = all.get(name) ?? all.set(name, { done: 0, working: 0, check: 0, trouble: 0 }).get(name);
      if (key !== 'open') one[key] += 1;
    }
  }
  if (!rules.length && !rest && all.size < 2) return;
  const stuck = g.trouble.length > 0;
  const rows = [...all].sort(([a], [b]) => a.localeCompare(b)).slice(0, SHOWN.areas);
  const cell = (n) => n || '';
  const line = (name, a, one) => `| ${name} | ${names(a?.does)} | ${names(a?.checks)} | ${cell(one.done)} | ${cell(one.working)} | ${cell(one.check)} |${stuck ? ` ${cell(one.trouble)} |` : ''}`;
  out.push(`| Area | Builds | Checks | Done | Under way | Waiting |${stuck ? ' Needs someone |' : ''}`, `| :-- | :-- | :-- | --: | --: | --: |${stuck ? ' --: |' : ''}`);
  for (const [name, one] of rows) out.push(line(plain(name), areaFor(board, name), one));
  if (rest) out.push(line('Everywhere else', rest, {}));
  if (all.size > rows.length) out.push('', `and ${all.size - rows.length} more areas`);
  out.push('');
}

/** Who did what, by name: it isn't a contest. */
function team(board, out) {
  const rows = people(board).filter((p) => p.done || p.helped || p.checked || p.caught).sort((a, b) => a.person.localeCompare(b.person));
  const spent = tokens(board);
  if (!rows.length && !spent.people.length) return;
  const cell = (n) => n || '';
  out.push('## People', '');
  if (rows.length) {
    out.push(board.config.check === 'off' ? "Checking is off, so nobody else looked at what counts as done." : 'Only checked work counts. Helped means a note, a finding or a caught mistake of theirs went into it.', '', '| Person | Done | Helped | Checked | Caught |', '| :-- | --: | --: | --: | --: |');
    for (const p of rows.slice(0, SHOWN.people)) out.push(`| ${plain(seen(p.person))} | ${cell(p.done)} | ${cell(p.helped)} | ${cell(p.checked)} | ${cell(p.caught)} |`);
    out.push('');
    if (rows.length > SHOWN.people) out.push(`and ${rows.length - SHOWN.people} more`, '');
  }
  const byApp = apps(board).sort((a, b) => a.app.localeCompare(b.app)).slice(0, SHOWN.people);
  if (byApp.length) out.push(`Right the first time: ${byApp.map((a) => `${plain(a.app)} ${a.first} of ${a.checked}`).join(', ')}.`, '');
  if (spent.people.length) out.push(`Tokens: ${spent.people.slice(0, SHOWN.people).map((one) => `${plain(shown(one.who))} ${took(one)}`).join('; ')}. Counted in full for ${spent.counted} of ${spent.results} results by agents.`, '');
}

/** One task: a line anyone can skim, and under it what was tried and proved. */
function item(board, task, line, notes) {
  const more = [];
  const by = (entry) => `${plain(shown(entry.who))}, ${at(entry.at)}`;
  const asked = [task.about && `**About it:** ${said(task.about, 600)}`, task.doneWhen && `**Done when:** ${said(task.doneWhen, 600)}`].filter(Boolean);
  if (asked.length) more.push(asked.join('<br>'));
  for (const n of notes.slice(-SHOWN.notes)) {
    const parts = [n.text && said(n.text, 600), n.tried && `**Tried:** ${said(n.tried, 600)}`, n.next && `**Next:** ${said(n.next, 600)}`, n.need && `**Asked for:** ${said(n.need, 600)}`].filter(Boolean);
    if (parts.length) more.push(`${by(n)}<br>${parts.join('<br>')}`);
  }
  if (task.result) more.push(`Result by ${by(task.result)}<br>${said(task.result.text, 600)}${task.result.proof && task.result.proof !== proofOf(task.result.ran) ? `<br>**Proof:** ${said(task.result.proof, 600)}` : ''}${task.result.ran?.length && ran(task.result) ? `<br>**Ran:** ${plain(ran(task.result), 2500)}` : ''}${shows(task.result).map(([what, command]) => `<br>**${what}:** ${plain(command, 300)}`).join('')}${task.result.tried ? `<br>**Tried:** ${plain(task.result.tried, 600)}` : ''}${task.result.next ? `<br>**Next:** ${plain(task.result.next, 600)}` : ''}`);
  const spent = tokensText(board, task, (who) => plain(shown(who)));
  if (spent) more.push(`**Tokens:** ${spent}`);
  if (task.check) more.push(`${plain(checkReport(task), 2500)}<br>${said(task.check.checked, 600)}`);
  for (const one of answers(task.check).slice(1)) more.push(`Also checked by ${by(one)}<br>${said(one.checked, 600)}${one.ran?.length ? `<br>**Ran:** ${plain(ran(one), 2500)}` : ''}`);
  // The line above has the reason alone. Why nothing was run stands here.
  for (const one of task.state === 'open' ? answers(task.sentBack) : []) if (reason(one.why) !== one.why) more.push(`Sent back by ${by(one)}<br>${said(one.why, 2000)}`);
  const head = `- **${task.title ? plain(plainTitle(task.title), 140) : plain(task.id)}**${task.title ? ` (${plain(task.id)})` : ''}<br>${line}`;
  if (!more.length) return [head];
  return [head, `  <details><summary>${asked.length ? 'What it asks for, notes and proof' : 'Notes and proof'}</summary>`, '', ...more.map((text) => `  ${text}\n`), '  </details>', ''];
}
