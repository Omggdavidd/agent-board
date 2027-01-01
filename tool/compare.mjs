// `check --compare`: a checker's own command on the code before the change and on the change, in clean copies. One that only
// passes says nothing about the change when it passed before too. The idea of both halves for a check is ChiefGyk3D's. When
// both pass, what they printed is compared as well: that shows a change nobody wrote a test for.
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { alone, localCheck, neverBegan } from './check.mjs';
import { codeBefore, mainOf } from './crew.mjs';
import { TESTS } from './group.mjs';
import { Refused, kept } from './rules.mjs';
import { bring } from './packages.mjs';
import { missingOwn, notInstalled, tried } from './proof.mjs';

const LINES = 12; // of what differs: enough to see what it is
const LIMIT = 10 * 60_000;

/** What differs from run to run by itself, and says nothing about the code. */
const OWN = [
  [/\x1b\[[0-9;?]*[A-Za-z]/g, ''],
  [/\b\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?/g, '<time>'],
  [/\b\d{1,2}:\d\d(?::\d\d(?:[.,]\d+)?)?(?:\s?[AP]M)?\b/gi, '<time>'],
  [/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? (?:\d{1,2} )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (?:\d{1,2},? )?\d{0,4}/g, '<time>'],
  [/\b\d{13}\b/g, '<time>'],
  [/\b\d+(?:[.,]\d+)?\s?(?:ns|µs|us|ms|s|secs?|seconds?|m|mins?|minutes?)\b/g, '<long>'],
  [/^(\s*Duration\s+<long>) \(.*\)$/gm, '$1'], // how Vitest divides the time
  [/\b(duration_ms:?|heapUsed:?|rss:?) ?\d+(?:\.\d+)?/gi, '$1 <n>'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>'],
  [/(\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])):\d{2,5}\b/g, '$1:<port>'],
  [/\b(pid|process)(\W{0,3})\d+/gi, '$1$2<n>'],
  [/\((node|bun|deno):\d+\)/g, '($1:<n>)'],
  [/(?:\/private)?\/(?:tmp|var\/folders\/[^/\s]+\/[^/\s]+\/T)\/[^\s'")\]:,]+/g, '<folder>'],
  [/\b\d+(?:\.\d+)?(?= (?:ops\/|requests?\/|req\/|[KMG]?B\b))/g, '<n>'],
];

/** What a command said, without what differs from run to run. */
export function plain(text, folder = null) {
  let said = text;
  for (const one of folder ? new Set([folder, folder.replace(/^\/private(?=\/)/, '')]) : []) said = said.replaceAll(one, '<here>');
  for (const [form, by] of OWN) said = said.replace(form, by);
  return said.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
}

/** The lines only one of them has. Tests that run side by side end in another order each time, so that isn't a difference. */
export function onlyIn(one, other) {
  const left = Map.groupBy(other, (line) => line);
  return one.filter((line) => !left.get(line)?.pop());
}

/**
 * What the two runs say together, each { code, lines, why } with a `why` when it says nothing about the code:
 * { says: 'fixed' | 'broken' | 'differs' | 'same' | 'neither' | 'unknown', words }.
 */
export function both(before, after) {
  const cant = before.why ? `On the code before, it ${before.why}.` : after.why ? `On this work, it ${after.why}.` : '';
  if (cant) return { says: 'unknown', words: `Can't tell. ${cant} So these two runs say nothing about the change.` };
  if (before.code && !after.code) return { says: 'fixed', words: 'It fails on the code before and passes now: this is what the change does.' };
  if (!before.code && after.code) return { says: 'broken', words: 'It passes on the code before and fails now: the change broke this.' };
  if (before.code) return { says: 'neither', words: 'It fails on both. So this isn\'t fixed, or the command is wrong. Look at what it said.' };
  const gone = onlyIn(before.lines, after.lines);
  const added = onlyIn(after.lines, before.lines);
  if (!gone.length && !added.length) return { says: 'same', words: before.lines.length ? 'It passes on both and answers the same, so it says nothing about the change.' : 'It passes on both, so it says nothing about the change.' };
  const few = (lines, mark) => [...lines.slice(0, LINES).map((line) => `${mark} ${line.length > 200 ? `${line.slice(0, 200)} …` : line}`), ...(lines.length > LINES ? [`${mark} … ${lines.length - LINES} more`] : [])];
  return { says: 'differs', words: `It passes on both, but answers differently. Was each of these asked for?\n${[...few(gone, '- before:'), ...few(added, '- now:   ')].join('\n')}` };
}

/** Runs each on the code before, with the tests of this work put over it, and on the work: [{ command, code, was, says }]. */
export async function compare(log, me, work, commands, { say, env, runs = path.join(log.local, 'runs') }) {
  let base;
  try { base = codeBefore(log, mainOf(log), work.commit).base; } catch { /* no main branch */ }
  if (!base) throw new Refused('Git can\'t tell where this work left the main branch, so there is no code before it to compare with. Use --run.');
  const at = log.git(['rev-parse', `${base}^{commit}`]).out.trim();
  const list = (...args) => log.git(args).out.split('\0').filter(Boolean);
  const tests = list('diff', '-z', '--name-only', '--no-renames', at, work.commit).filter((file) => TESTS.test(file));
  const added = list('diff', '-z', '--name-only', '--no-renames', '--diff-filter=A', at, work.commit);
  const files = list('ls-tree', '-z', '-r', '--name-only', '--full-tree', work.commit);
  const halves = [];
  const copy = async (half, from) => {
    halves.push(localCheck(log, me, { id: `${half} ${work.id}`, commit: work.commit }));
    const folder = halves.at(-1).copy(from);
    await bring(log, log.root, folder);
    return realpathSync(folder);
  };
  return alone(async (keep) => {
    try {
      // One after the other, and no more at once: two whole test runs side by side would slow each other, and time out.
      const [old, now] = [await copy('was', { at, over: tests }), await copy('is')];
      for (const folder of [old, now]) keep?.dir(path.dirname(folder));
      const found = [];
      for (const command of commands) {
        const half = async (folder, name) => {
          const run = await tried(command, folder, { runs, say, keep, env, ms: LIMIT });
          const never = neverBegan(command, { ...run, folder });
          const lacks = run.code && (missingOwn(run.text, added, folder) ?? notInstalled(run.text, folder, null, files));
          const why = run.code === null ? 'was stopped' : never ? never.why : lacks ? `needs ${JSON.stringify(lacks)}, which isn't there` : '';
          say(`On ${name}: ${run.code === null ? 'stopped' : `exit code ${run.code}`}.${run.code || run.code === null ? `\n${run.end}` : ''}`);
          return { code: run.code, lines: plain(run.text, folder), why };
        };
        say(`Running twice: ${JSON.stringify(command)}`);
        const before = await half(old, `the code before (${at.slice(0, 10)}${tests.length ? ', with the tests of this work' : ''})`);
        const after = await half(now, `this work (${work.commit.slice(0, 10)})`);
        const { says, words } = both(before, after);
        say(words);
        found.push({ command: kept(command), code: says === 'unknown' ? null : after.code, ...(says === 'unknown' ? {} : { was: before.code }), says });
      }
      return found;
    } finally {
      for (const half of halves) try { half.clear(); } finally { half.unlock(); }
    }
  }, 'You stopped it. These runs count for nothing.');
}
