// What a test shows. One that only passes says little: it may have passed before the change too. So `done --proves` runs it
// twice, in clean copies, and keeps it when it failed on the code before and passes now. And an agent that sends work back
// needs a run that failed, or has to say why none can show what is wrong.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { alone, ends, localCheck, neverBegan, output, typable, words } from './check.mjs';
import { codeBefore, mainOf } from './crew.mjs';
import { TESTS } from './group.mjs';
import { LIMITS, Refused, isAgent, kept, same, showsFault } from './rules.mjs';
import { bring } from './packages.mjs';

const SHOWN = 12; // lines of the run that should fail: enough to see that it fails for the right reason
const COPY = "A clean copy has only what is in git, and the packages installed in this folder when they fit that commit's lock file. If it needs more, put that into the command, such as \"npm ci && npm test\".";
const OTHERWISE = 'Nothing was written. To hand it in without this: --run "<your test command>"';

/** Node and its tools name the package. So do Python and Ruby, whose packages are outside the copy. */
const MISSING = /(?:cannot find (?:module|package)|failed to resolve import|can't resolve) ['"]([^'"\n]+)['"]/gi;
const MISSING_ELSEWHERE = /no module named ['"]?([\w.]+)|cannot load such file -- ([\w./-]+)/gi;

/** What a command found missing before the change only because nobody installed it there: then it says nothing about the code. */
export function notInstalled(text, before, now, files) {
  for (const [, from] of text.matchAll(MISSING)) {
    const name = /^(?:@[^/\\]+[/\\])?[^/\\]+/.exec(from.split(/node_modules[/\\]/).at(-1))?.[0];
    if (!name || (/^[./\\]|^\w:[/\\]/.test(from) && !/node_modules[/\\]/.test(from))) continue; // a file of its own
    const has = (folder) => ['.', ...files.filter((file) => path.posix.basename(file) === 'package.json').map(path.posix.dirname)].some((dir) => existsSync(path.join(folder, dir, 'node_modules', name)));
    if ((now === null || has(now)) && !has(before)) return name;
  }
  for (const [, python, ruby] of text.matchAll(MISSING_ELSEWHERE)) {
    const name = (python ?? ruby).split(python ? '.' : '/').find(Boolean);
    if (name && !(ruby ?? '').startsWith('/') && !files.some((file) => file.split('/').some((part) => part === name || part.replace(/\.\w+$/, '') === name))) return name;
  }
  return null;
}

/** A file of the project's own that the run wanted and that only came with the change: without it the code before never ran. */
export function missingOwn(text, added, folder) {
  const names = [...text.matchAll(MISSING)].map(([, name]) => name).concat([...text.matchAll(MISSING_ELSEWHERE)].map(([, python, ruby]) => python ? python.replaceAll('.', '/') : ruby));
  for (const name of names) {
    const bare = name.replaceAll('\\', '/').replace(/^(?:\.{1,2}\/)+/, '').replace(/^file:\/\//, '').replace(/\.\w+$/, '');
    const own = added.find((file) => { const one = file.replace(/\.\w+$/, ''); return (one === bare || one.endsWith(`/${bare}`) || bare.endsWith(`/${one}`) || one === `${bare}/index` || one.endsWith(`/${bare}/index`)) && !existsSync(path.join(folder, file)); });
    if (own) return own;
  }
  return null;
}

/** The words of a command, without the files that the shell's own test only asks about: one that isn't there is then what it shows. */
const needed = (command) => words(command.replace(/(^|[;&|!(]|\b(?:if|while|until)\s)\s*(?:test|\[\[?)\s+(?:!\s+)?-[edfsrwxL]\s+\S+/g, '$1 '));

/** Runs one of them in a copy: { code, text, end }, where `end` is the last of what it said. */
export async function tried(command, folder, { runs, say, most, keep, env, ms }) {
  const said = output(runs);
  if (!said) throw new Refused("The output of a run can't be kept in this clone's .git folder, so nothing here can tell what happened. Run this outside your app's sandbox.");
  const { code, pid } = await ends(command, { folder, stdio: said.stdio, say, keep, env, ms });
  if (keep && pid) try { process.kill(-pid, 'SIGKILL'); } catch { /* nothing is left: a server of the code before must not answer for the commit */ }
  const end = said.end(code === 0, code === 0 ? undefined : most);
  return { code, end, text: readFileSync(said.file, 'utf8') };
}

/**
 * Runs each command on the code before this commit, with the tests of this commit put over it, and then on the commit.
 * Gives the runs for the board, or says which half didn't hold.
 */
export async function prove(log, me, task, commit, commands, { say, runs = path.join(log.local, 'runs') }) {
  let base;
  try { base = codeBefore(log, mainOf(log), commit).base; } catch { /* no main branch */ }
  if (!base) throw new Refused(`Git can't tell where this work left the main branch, so there is no code before it to compare with. That is so when it was made on the main branch itself and pushed. ${OTHERWISE}`);
  const at = log.git(['rev-parse', `${base}^{commit}`]).out.trim();
  const list = (name, ...args) => log.git([name, '-z', ...args]).out.split('\0').filter(Boolean);
  const tests = list('diff', '--name-only', '--no-renames', at, commit).filter((file) => TESTS.test(file));
  const added = list('diff', '--name-only', '--no-renames', '--diff-filter=A', at, commit).filter((file) => !TESTS.test(file));
  const files = list('ls-tree', '-r', '--name-only', '--full-tree', commit);
  // Two of them, so that what the first run leaves behind isn't there for the second. Kept as a check's are, so one that is left over goes too.
  const halves = [];
  const copy = (keep, half, from) => {
    halves.push(localCheck(log, me, { id: `${half} ${task} ${commit}`, commit }));
    const folder = halves.at(-1).copy(from);
    keep?.dir(path.dirname(folder));
    return folder;
  };
  const both = async (keep) => {
    try {
      const old = copy(keep, 'before', { at, over: tests });
      await bring(log, log.root, old);
      const wrong = [];
      for (const command of commands) {
        const named = needed(command).find((word) => added.includes(word) || (added.some((file) => file.startsWith(`${word}/`)) && !existsSync(path.join(old, word))));
        if (named) throw new Refused(`${JSON.stringify(command)} needs ${JSON.stringify(named)}, which isn't in the code before, so it would fail there whatever the code does. If that is the test, give it a name or a folder that says so, such as test/ or x.test.mjs, and commit that. If it's the bug that this was missing, show it with: test -e ${typable(named)}\n${OTHERWISE}`);
        const too = tests.length ? 'too, with the tests of your commit' : 'too';
        say(`Running on the code before, ${at.slice(0, 10)}${tests.length ? ', with the tests of your commit' : ''}: ${JSON.stringify(command)}`);
        const run = await tried(command, old, { runs, say, most: SHOWN, keep });
        if (run.code === 0) throw new Refused(`${JSON.stringify(command)} passes on the code before ${too}, so it doesn't show what your change did. Write a test that fails without it. Something that worked before, and that your own branch broke on the way, can't be shown like this.\n${run.end}\n${OTHERWISE}`);
        if (run.code === null) throw new Refused(`${JSON.stringify(command)} was stopped on the code before, so it has no exit code, and that is no proof.\n${run.end}\n${OTHERWISE}`);
        const never = neverBegan(command, { ...run, folder: old });
        if (never) throw new Refused(`${JSON.stringify(command)} ${never.why} on the code before, and that is no proof: it says nothing about the code. ${never.tip}\n${COPY}\n${run.end}\n${OTHERWISE}`);
        const own = missingOwn(run.text, added, old);
        if (own) throw new Refused(`${JSON.stringify(command)} failed on the code before because ${JSON.stringify(own)} isn't there, and that is no proof: nothing of the code ran. A new file shows what it does with --run.\n${run.end}\n${OTHERWISE}`);
        say(`${run.end}\nIt fails there, as it should: exit code ${run.code}.`);
        wrong.push({ command, ...run });
      }
      const folder = copy(keep, 'now');
      await bring(log, log.root, folder);
      const proven = [];
      for (const { command, code, text, end } of wrong) {
        say(`Running on your commit, ${commit.slice(0, 10)}: ${JSON.stringify(command)}`);
        const run = await tried(command, folder, { runs, say, keep });
        if (run.code !== 0) throw new Refused(`${JSON.stringify(command)} doesn't pass on your commit (${commit.slice(0, 10)}) in a clean copy: ${run.code === null ? 'it was stopped' : `exit code ${run.code}`}. ${COPY}\n${run.end}\n${OTHERWISE}`);
        const missing = notInstalled(text, old, folder, files);
        if (missing) throw new Refused(`${JSON.stringify(command)} failed on the code before because the package ${JSON.stringify(missing)} isn't installed there, and that is no proof: it says nothing about the code. ${COPY}\n${end}\n${OTHERWISE}`);
        say(`${run.end}\nIt passes there: exit code 0.`);
        proven.push({ command: kept(command), code: 0, before: code });
      }
      return proven;
    } finally {
      for (const half of halves) {
        try { half.clear(); } finally { half.unlock(); }
      }
    }
  };
  return alone(both, 'You stopped it. Nothing was written.');
}

/** The reason of someone who ran nothing that shows it: why not comes first. */
export function notRun(why, reason) {
  const said = why.trim().replace(/\s*[\r\n]\s*/g, ' '); // one line, as short views take that off again: `wrong` in mistakes.mjs
  if (!said) throw new Refused('Say why no command can show it: --cant-run "<why not>".');
  const text = `Not run: ${said}${/[.!?]$/.test(said) ? '' : '.'}\n${reason}`;
  if (text.length > LIMITS.text) throw new Refused(`With why you ran nothing, that is ${text.length} characters; the most is ${LIMITS.text}. Put the rest in a file or a commit and name it.`);
  return text;
}

/** Stops an agent that sends this work back without showing what is wrong. A person's word is enough. */
export function mustShow(task, me, ran, tool) {
  if (!isAgent(me) || ran?.some(showsFault)) return;
  const { id, result } = task;
  const no = `Nothing was written. An agent that sends work back has to show what is wrong, and you have no run on this result that failed.${ran?.some((run) => run.code !== 0) ? ' One that could not start, or was stopped, shows nothing.' : ''}`;
  const unless = 'add --cant-run "<why no command can show it>" to your reject.';
  if (!result.commit) throw new Refused(`${no} This one names no commit to run anything on, so ${unless}`);
  if (task.state === 'to-check' && same(result.who, me)) throw new Refused(`${no} This one is your own, and nobody has checked it yet, so take it back: ${tool} claim ${id}`);
  throw new Refused(`${no} Write a command that fails because of it, and run that:
  ${tool} check ${id} --run "<your own command>"
Then send it back as you just did. Only if no command can show it, ${unless}`);
}
