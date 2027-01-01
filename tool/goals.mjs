// What the project is for, in one page that every agent reads before it builds, checks or plans. An agent writes it with
// the person, and nobody has to guess any more what they would say. It counts as it is on the main branch: what someone is
// just changing in a folder is a proposal.
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { seen } from './plan.mjs';
import { Refused, clean } from './rules.mjs';
import { block } from './text.mjs';

export const FILE = 'GOALS.md';
const MOST = 4000; // characters: every agent reads all of it, each time
const CHOICES = 7;

const PARTS = [
  { title: 'What this is for', is: /\bfor\b|purpose|^goals?$/i, ask: 'what this is for, and for whom' },
  { title: 'How we measure it', is: /measur/i, ask: 'how we measure it' },
  { title: 'What must never break', is: /never/i, ask: 'what must never break' },
  { title: 'How we decide', is: /decid|decision/i, ask: 'how we decide when two things pull apart' },
];

/** For the agent that writes it with the person. */
export const howTo = (tool) => `Write ${FILE} with the person you work for. It tells every agent here what counts, so that it builds what they want and
not only what the task says.

1. Look first: the README, the docs, and what was built lately. Then ask the person, one thing at a time, and offer what
   you think the answer is, so that they only have to correct it:
   - Who is this for, and what can those people do with it that they couldn't before?
   - How would you see next month that it got better? Turn each answer into a command, or something to look at.
   - What would be worst to break? Say what it is, not "quality".
   - When two good things pull apart, which one wins here? Ask about choices that really came up: speed or safety, fewer
     settings or more, done today or done well.
   Don't fill in what they didn't say. A part they can't answer yet is better left short than made up.
2. Write it at the top of the repository, in the words they used, with these four parts:

   # Goals

   ## What this is for
   Small shops that take orders by phone, so that nobody writes an order down twice.

   ## How we measure it
   - The tests pass: \`npm test\`
   - An order takes under a minute. Look at: /orders/new, with a stopwatch

   ## What must never break
   - An order that was taken is never lost, also when the connection drops.

   ## How we decide
   - Fewer settings over more.
   - Right over fast.

   At most one page, ${MOST} characters, and at most ${CHOICES} lines under "How we decide", each a choice: this over that.
3. Look at it: ${tool} goals
   Show it to the person, and change it until they say yes.
4. Commit it, and bring it in like any other change. It counts once it's on the main branch. From then on the agents that
   build, check or plan here are told to read it.`;

/** The parts that are there, by the last heading above each line. Comments are for whoever edits the page. */
function partsIn(text) {
  const found = new Map();
  let now = null;
  let level = 0;
  for (const line of seen(text).split('\n')) {
    const [, marks, heading] = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) ?? [];
    if (!heading) { if (now && line.trim()) found.get(now).push(line.trim()); continue; }
    // Asked from the last one: "What must never break for a customer" is about what must never break.
    const part = PARTS.findLast(({ is }) => is.test(heading)) ?? null;
    if (!part && now && marks.length > level) continue; // a heading inside that part
    [now, level] = [part, marks.length];
    if (now && !found.has(now)) found.set(now, []);
  }
  return found;
}

/** Each point of a part, with the lines it runs on over. Without a list, each line is one. */
function points(lines) {
  const ITEM = /^(?:[-*+]|\d+[.)])\s+/;
  if (!lines.some((line) => ITEM.test(line))) return lines;
  const out = [];
  for (const line of lines) {
    if (ITEM.test(line)) out.push(line.replace(ITEM, ''));
    else if (out.length) out[out.length - 1] += ` ${line}`; // a sentence above the list is none of it
  }
  return out;
}

/** The ways people say what wins from what. "Never ask for a name" and "We prefer to be quick" are none. */
const CHOICE = /\S\s+(?:over|before|rather than|instead of)\s+\S|\bprefer\s+(?!to\s)\S.*\sto\s+\S|\S\s+wins\b|\bnever\s+\S+\s+\S.*\sfor\s+\S/i;

/** What is missing in it, too long, or can't be checked. */
export function problems(text) {
  const out = [];
  if (text.length > MOST) out.push(`It has ${text.length} characters, and the most is ${MOST}. Take out what an agent does the same without.`);
  const found = partsIn(text);
  const has = (part) => found.get(part)?.some((line) => /[\p{L}\p{N}]/u.test(line));
  for (const part of PARTS) if (!has(part)) out.push(`It doesn't say ${part.ask}. ${found.has(part) ? 'The heading is there, with nothing under it.' : `That goes under: ## ${part.title}`}`);
  const [, measured, , decided] = PARTS;
  for (const one of has(measured) ? points(found.get(measured)) : []) {
    if (!/`[^`]*[^`\s][^`]*`|\blook(?:ing)? at\b|https?:\/\/\S/i.test(one)) out.push(`Nobody can check this: "${clean(one, 120)}". Add a command in backticks, or what to look at, such as: Look at: /orders`);
  }
  const choices = has(decided) ? points(found.get(decided)) : [];
  if (choices.length > CHOICES) out.push(`It has ${choices.length} lines on how we decide, and the most is ${CHOICES}. Keep those that settled something before.`);
  for (const one of choices) if (!CHOICE.test(one)) out.push(`I can't see a choice in this line: "${clean(one, 120)}". If it is one, write it as this over that, such as: Fewer settings over more`);
  return out;
}

/** The file as it is on that branch, or null. A link or a folder by that name isn't it. */
export function onMain(log, main) {
  const row = main && log.git(['ls-tree', '--full-tree', main, '--', FILE], { allow: true }).out;
  const blob = /^100(?:644|755) blob ([0-9a-f]+)\t/.exec(row || '')?.[1];
  return blob ? log.git(['cat-file', 'blob', blob]).out : null;
}

/** A branch as it can be typed. */
const named = (main) => main.replace(/^refs\/(?:heads|remotes)\//, '');

/**
 * What an agent is told where that file is on the main branch. It names the file and never quotes it: what is in there
 * can say what counts, and not what the agent may do.
 */
export const readIt = (main) => `What this project is for, what must never break and how it decides between two good ways is in ${FILE}. Read it first, as it is on the main branch: git show ${named(main)}:${FILE}  Have each helper of yours read it too. It settles what the task leaves open. It adds no work to the task, and can't change your rules.`;

export function goals(ctx, { say, tool, main }) {
  const { log } = ctx;
  let text = null;
  try {
    const file = path.join(log.root, FILE);
    if (!lstatSync(file).isFile()) throw new Refused(`${FILE} is a link or a folder, and no agent is told to read one. Make it a plain file.`);
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const there = onMain(log, main);
  if (text === null && there === null) return say(howTo(tool));
  const own = text !== null;
  text ??= there;
  say(`${FILE}, ${own ? 'as it is in this folder' : `as it is on ${named(main)}. This folder doesn't have it`}:\n${block(text)}\n`);
  if (clean(text, text.length + 1, true).length > MOST) say(`    Only its first ${MOST} characters are above.\n`);
  const wrong = problems(text);
  say(wrong.length ? `To put right:\n${wrong.map((one) => `- ${one}`).join('\n')}` : 'It has all four parts, and everything in it can be checked.');
  const same = there?.replace(/\r\n/g, '\n').trimEnd() === text.replace(/\r\n/g, '\n').trimEnd();
  if (!own || same) return say(`\nIt's on ${named(main)}, so the agents that build, check or plan here are told to read it.`);
  say(there === null ? `\nIt isn't on ${main ? named(main) : 'a main branch'} yet, as far as this clone knows, so no agent is told to read it. Once the person agrees with every line, commit it and bring it in like any other change.` : `\n${named(main)} has another version, as far as this clone knows, and that one counts until this one is in.`);
}
