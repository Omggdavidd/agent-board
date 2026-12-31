// A page of work, read as tasks. Someone's agent writes the page and a person says yes to it once; from there every
// agent can take a part. It's Markdown, so the person can read it and change it like any other page.
import { LIMITS, Refused, clean, isTaskId } from './rules.mjs';

export const MOST_TASKS = 60;

/** For the agent that writes the page. */
export const howTo = (tool, areas = '') => `Turn the work into tasks that several agents can do at the same time.

1. Read what the person gave you: a page, an issue, or their words. Read the code it touches. Ask them what you can't
   find out. Don't add what they didn't ask for.
2. Write a file such as plan.md, with a part like this for each task:

   ## web/orders-list
   Show all orders, newest first
   Anything else whoever builds it has to know: files, decisions, what to leave alone.
   Done when: npm test passes, and /orders lists the seeded orders
   After: web/base, api/orders

   - The heading is the task's name: small letters, digits and dashes, with its area first.
   - The first line under it is its title. More lines are for whoever builds it, and can be left out.
   - "Done when" is what another agent can run or look at. "Works well" is nothing anyone can check.
   - "After" names the tasks it can't start without. Leave it out when there are none.
3. Split it so that nobody waits and nobody collides:
   - One task is one branch and one pull request, for one agent, about an hour of its work or less.
   - Tasks that can run at the same time change different files.
   - What several need, such as the frame of the app, a schema or shared types, is a small task of its own, and comes first.
   - Use "After" only where a task needs the other one's code. Each one makes somebody wait.
4. Look at it: ${tool} plan plan.md
   Show that list to the person you work for. Change the file until they say yes. Then: ${tool} plan plan.md --yes
${areas ? `\nWho works where, which goes by a task's first word:\n${areas}\n` : ''}`;

const PART = /^\s*(?:[-*]\s+)?\**(done when|after)\**\s*:\**\s*(.*)$/i;
const FENCE = /^\s*(?:(`{3,})(?!.*`)|(~{3,}))/; // with backticks further on, it's code inside a line
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
/** One word with a slash in it: most likely meant as a task's name. */
const meant = (heading) => /^\S+\/\S+$/.test(heading);

/** The page without its comments, line by line, with whether a line is inside a code block. What is code stays as it is. */
function lines(page, wrong) {
  const out = [];
  let fence = null;
  let comment = null;
  for (const line of page.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n')) {
    if (fence) {
      out.push({ line, code: true });
      const end = /^\s*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (end && end[0] === fence.mark[0] && end.length >= fence.mark.length) fence = null;
      continue;
    }
    let rest = line;
    let kept = '';
    while (rest) {
      if (comment) {
        const end = rest.indexOf('-->');
        if (end < 0) break;
        rest = rest.slice(end + 3);
        comment = null;
        continue;
      }
      // Code inside the line comes first, so what looks like a comment in there is none.
      const next = /(`+)(?!`)[^]*?[^`]\1(?!`)|<!--/.exec(rest);
      const until = next ? next.index + (next[0] === '<!--' ? 0 : next[0].length) : rest.length;
      kept += rest.slice(0, until);
      rest = rest.slice(until);
      if (next?.[0] === '<!--') {
        comment = line;
        rest = rest.slice(4);
      }
    }
    const [, ticks, tildes] = FENCE.exec(kept) ?? [];
    if (ticks ?? tildes) fence = { mark: ticks ?? tildes, line };
    if (kept || !line) out.push({ line: kept, code: !!fence });
  }
  if (fence) wrong.push(`A code block never ends, so what follows would be lost in it. It starts with "${clean(fence.line, 60)}".`);
  if (comment) wrong.push(`A comment never ends, so what follows would be lost in it. It starts with "${clean(comment, 60)}".`);
  return out;
}

/** The tasks on a page, and the headings that are none, or every reason why it can't be used, all at once. */
export function readPlan(page) {
  const tasks = [];
  const left = [];
  const wrong = [];
  let now = null;
  let part = 'about';
  let above = null; // the last heading that is no task's name
  let first = true;
  for (const { line, code } of lines(page, wrong)) {
    const [, marks, said] = (!code && /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line)) || [];
    if (said) {
      const heading = said.replace(/^(`|\*\*)(.*)\1$/, '$2');
      const title = first && marks === '#'; // a page called "shop" is no task
      first = false;
      if (isTaskId(heading) && (!title || heading.includes('/'))) {
        now = { task: heading, level: marks.length, about: [], done: [], after: [], had: new Set() };
        part = 'about';
        above = null;
        tasks.push(now);
        continue;
      }
      if (!title && meant(heading)) wrong.push(`"${clean(heading, 60)}" is no task's name: those have small letters, digits, dashes and slashes.`);
      if (now && marks.length > now.level) above = heading; // a part of the task's own text
      else {
        if (!title) left.push(clean(heading, 60));
        now = null; // what follows is about something else
        above = heading;
        continue;
      }
    }
    const [, name, rest] = (!code && PART.exec(line)) || [];
    if (!now) {
      if (name && /^done/i.test(name)) wrong.push(`"${clean(above ?? 'The start of the page', 60)}" says when it's done, but it isn't under a task's name, such as: ## web/orders-list`);
      continue;
    }
    if (name) {
      part = name.toLowerCase() === 'after' ? 'after' : 'done';
      if (now.had.has(part)) wrong.push(`${now.task} has two lines that start with "${part === 'after' ? 'After' : 'Done when'}:".${above ? ` Is "${clean(above, 60)}" meant to be a task? Then give it a task's name.` : ''}`);
      now.had.add(part);
    }
    if (!code && RULE.test(line)) continue;
    now[part].push(name ? rest : line);
  }
  const ids = new Set();
  const out = tasks.map(({ task, about, done, after }) => {
    const bad = (what) => wrong.push(`${task} ${what}`);
    if (ids.has(task)) bad('is there twice.');
    ids.add(task);
    const text = about.join('\n').trim();
    const [title = '', ...more] = text.split('\n');
    if (!title.trim()) bad('has no title: write one line under its name.');
    else if (title.trim().length > LIMITS.title) bad(`has a title of ${title.trim().length} characters; the most is ${LIMITS.title}. Put the rest on the next line.`);
    const doneWhen = done.join('\n').trim();
    if (!doneWhen) bad('doesn\'t say when it\'s done: add a line "Done when: …" that someone else can check.');
    const names = after.join(' ').replace(/[`*]/g, ' ').split(/[\s,;]+/).map((one) => one.replace(/\.$/, '')).filter((one) => one && one !== '-');
    const real = names.length === 1 && /^(?:none|nothing)$/i.test(names[0]) ? [] : names;
    for (const one of real) if (!isTaskId(one)) bad(`has "${clean(one, 40)}" after "After:", which is no task's name.`);
    if (real.length > LIMITS.links) bad(`comes after ${real.length} tasks; the most is ${LIMITS.links}.`);
    return { task, title: title.trim(), text: more.join('\n').trim(), doneWhen, after: [...new Set(real)] };
  });
  if (!tasks.length) wrong.push('There is no task in it. Each one starts with a heading that is its name, such as: ## web/orders-list');
  if (tasks.length > MOST_TASKS) wrong.push(`It has ${tasks.length} tasks; the most at once is ${MOST_TASKS}. Plan the first part now, and the rest once that stands.`);
  return { tasks: out, left, wrong };
}

/**
 * The same tasks in the rounds they can be done in: everything in one round can run at the same time. `isThere` says
 * what is on the board already. Refuses a page that names what isn't anywhere, or that goes in a circle.
 */
export function rounds({ tasks, wrong }, isThere) {
  const ids = new Set(tasks.map(({ task }) => task));
  const said = [...wrong];
  for (const { task, after } of tasks) for (const one of after) {
    if (one === task) said.push(`${task} comes after itself.`);
    else if (isTaskId(one) && !ids.has(one) && !isThere(one)) said.push(`${task} comes after ${one}, which is not in the file or on the board.`);
  }
  const out = [];
  let rest = tasks.filter(({ task }) => !isThere(task));
  const placed = new Set();
  while (rest.length && !said.length) {
    const ready = rest.filter(({ after }) => after.every((one) => placed.has(one) || isThere(one)));
    if (!ready.length) {
      // Follow what waits for what until a name comes back: that is the circle, without those that only wait for it.
      const by = new Map(rest.map((one) => [one.task, one.after.find((name) => !placed.has(name) && !isThere(name))]));
      const path = [rest[0].task];
      while (!path.includes(by.get(path.at(-1)))) path.push(by.get(path.at(-1)));
      const circle = path.slice(path.indexOf(by.get(path.at(-1))));
      said.push(`These wait for each other, so none could ever start: ${[...circle, circle[0]].join(' after ')}.`);
      break;
    }
    out.push(ready);
    for (const { task } of ready) placed.add(task);
    rest = rest.filter((one) => !ready.includes(one));
  }
  if (said.length) throw new Refused(`This plan can't be used yet. Nothing was written.\n${said.map((one) => `- ${one}`).join('\n')}`);
  return out;
}
