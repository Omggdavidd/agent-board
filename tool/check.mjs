// Run notes stay in this clone. Only confirm or reject puts them on the shared board.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import path from 'node:path';
import { safely } from './eyes.mjs';
import { BoardError } from './git.mjs';
import { LIMITS, Refused, clean, kept, label, readRuns } from './rules.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
};
const locked = (file) => {
  // An empty file may belong to a writer that has only just created it.
  try { return alive(read(`${file}.lock`).pid); } catch (error) { return error.code !== 'ENOENT'; }
};

function lock(file) {
  if (existsSync(`${file}.lock`)) {
    if (locked(file)) return null;
    rmSync(`${file}.lock`, { force: true });
  }
  try { writeFileSync(`${file}.lock`, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') return null;
    throw error;
  }
  return () => rmSync(`${file}.lock`, { force: true });
}

/** A name alone isn't enough: a folder can have been replaced since we made it. */
function removeCopy(copy) {
  if (!copy || typeof copy.dir !== 'string' || path.dirname(copy.dir) !== realpathSync(tmpdir()) || !/^agent-board-check-[\w-]+$/.test(path.basename(copy.dir))) return;
  try {
    const stat = lstatSync(copy.dir);
    if (!stat.isDirectory() || stat.ino !== copy.ino || stat.dev !== copy.dev || readFileSync(path.join(copy.dir, 'owner'), 'utf8') !== copy.token) return;
    rmSync(copy.dir, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function sweepChecks(log, minutes) {
  const dir = path.join(log.local, 'checks');
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).filter((name) => /^[0-9a-f]{64}\.json$/.test(name))) {
    const file = path.join(dir, name);
    const unlock = lock(file);
    if (!unlock) continue;
    try {
      let saved;
      try { saved = read(file); } catch { continue; }
      if (Number.isFinite(saved.at) && Date.now() - saved.at > minutes * 60_000) removeCopy(saved.copy);
    } finally { unlock(); }
  }
}

/** Separate files and a lock keep two workers' runs apart, even in one shared checkout. */
export function localCheck(log, me, result) {
  const worker = label(me).toLowerCase();
  const key = createHash('sha256').update(JSON.stringify([log.remote, log.ref, worker, me.own ?? me.session, result.id])).digest('hex');
  const dir = path.join(log.local, 'checks');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${key}.json`);
  const unlock = lock(file);
  if (!unlock) throw new Refused('This worker already has a check running for this result. Wait for it to end.');
  let saved = { result: result.id, worker, commit: result.commit ?? null, ran: [] };
  try {
    if (existsSync(file)) {
      try { saved = read(file); } catch { throw new Refused('The local run notes cannot be read. No answer was written.'); }
      if (saved.result !== result.id || saved.worker !== worker || saved.commit !== (result.commit ?? null) || !readRuns(saved.ran)) throw new Refused('The local run notes cannot be read. No answer was written.');
    }
  } catch (error) { unlock(); throw error; }
  const save = () => {
    saved.at = Date.now();
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(saved), { mode: 0o600 });
    renameSync(temp, file);
  };
  return {
    saved, save, unlock,
    clear() {
      removeCopy(saved.copy);
      delete saved.copy;
      // A later reject of this same result still belongs with what this worker ran.
      if (saved.ran.length) save();
      else rmSync(file, { force: true });
    },
    /** Of this result's commit, or of the one it names in `at`, with these files as the result has them. */
    copy({ at = result.commit, over = [] } = {}) {
      removeCopy(saved.copy);
      const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'agent-board-check-'));
      const token = randomBytes(24).toString('hex');
      writeFileSync(path.join(dir, 'owner'), token, { mode: 0o600 });
      const { ino, dev } = lstatSync(dir);
      saved.copy = { dir, token, ino, dev };
      // Record ownership before git runs, so an interrupted checkout can be cleared later too.
      try { save(); } catch (error) { removeCopy(saved.copy); throw error; }
      const folder = path.join(dir, 'work');
      const source = log.git(['rev-parse', '--path-format=absolute', '--git-common-dir']).out.trim();
      const git = (args, input) => {
        const out = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', input, env: gitEnv() });
        if (out.error || out.status !== 0) throw new BoardError(`The clean copy could not be made: ${out.error?.message ?? out.stderr.trim()}`);
      };
      git(['clone', '--shared', '--no-checkout', '--quiet', '--template=', '--', source, folder]);
      git(['-C', folder, 'checkout', '--quiet', '--detach', at]);
      // One that the result took away goes here too.
      if (over.length) git(['--literal-pathspecs', '-C', folder, 'restore', `--source=${result.commit}`, '--staged', '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], over.join('\0'));
      git(['-C', folder, 'remote', 'remove', 'origin']); // it was this clone: a push from a test must not reach it
      return folder;
    },
  };
}

const runEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
/** What names or holds a key, going by how people name them. No wall: the code can still read this person's files. */
const PRIVATE = /KEY|TOKEN|SECRET|PASSW|PASSPHRASE|CREDENTIAL|AUTH|_PAT$|_PWD$/i;
const LOGIN = /:\/\/[^/\s:@]*:[^/\s@]+@/;
/** The environment for someone else's code: without keys, but for the ones this person names. */
export function guarded(wanted = [], from = runEnv()) {
  const names = Object.keys(from).filter((name) => PRIVATE.test(name) || LOGIN.test(from[name]));
  const held = names.filter((name) => !wanted.includes(name)).sort();
  return { env: Object.fromEntries(Object.entries(from).filter(([name]) => !held.includes(name))), held };
}
// Global filters and templates can run programs too. Making the copy runs no project code.
const gitEnv = () => ({ ...runEnv(), GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });

/** Removes output older than a day. */
export function sweepRuns(dir) {
  try {
    for (const name of readdirSync(dir)) if (Date.now() - lstatSync(path.join(dir, name)).mtimeMs > DAY) rmSync(path.join(dir, name), { force: true });
  } catch { /* none kept, or another process is clearing them */ }
}

/** An agent pays for each line it reads, and a test can print thousands. The whole of it stays in `file`; `end` gives the last of it. */
export function output(dir) {
  try {
    mkdirSync(dir, { recursive: true });
    sweepRuns(dir);
    const file = path.join(dir, `${Date.now()}-${process.pid}-${randomBytes(3).toString('hex')}.txt`);
    const to = openSync(file, 'wx', 0o600);
    return {
      file,
      stdio: ['ignore', to, to],
      end(passed, most = passed ? PASSED : FAILED) {
        closeSync(to);
        const all = readFileSync(file, 'utf8').trimEnd().split('\n');
        const end = all.slice(-most);
        // The end of a long line says more than its start: an error usually comes last.
        const last = end.map((line) => (line.length > WIDE ? `${line.slice(0, WIDE / 2)} … ${line.slice(-WIDE / 2)}` : line));
        const cut = last.length < all.length ? `the last ${last.length} of ${all.length} lines` : end.some((line) => line.length > WIDE) ? 'long lines are cut' : '';
        return `${cut ? `(${cut}; all of it: ${file})\n` : ''}${clean(last.join('\n'), 20_000, true)}`;
      },
    };
  } catch (error) {
    if (['EPERM', 'EACCES', 'EROFS'].includes(error.code)) return null; // a sandbox with a read-only .git
    throw error;
  }
}
const DAY = 86_400_000;
const PASSED = 6;
const FAILED = 60;
const WIDE = 300;

// --- A command that never began ---

/** The words of a command that could name a file, as git writes one. */
export const words = (command) => command.split(/[\s"'`=;|&()<>,]+/).filter((word) => word && !word.startsWith('-')).map(tidy);
const tidy = (word) => path.posix.normalize(word).replace(/\/$/, '');
/** A name that is fit to stand in a command someone is told to type: nothing in it that a shell would read. */
export const typable = (name) => (name && /^[\w@.:/-]+$/.test(name) ? name : '<name>');

const SHELL = String.raw`^(?:\S*\/)?(?:ba|da|z|k)?sh: (?:line )?(?:\d+: )?`;
const PYTHON = String.raw`^.*python[\d.]*(?:\.exe)?: `;
const FROM_IT = String.raw`\[(?:eval|stdin)\d*\]`; // code that stands in the command itself
/**
 * What package managers and test runners say, in their own form, when a name leads nowhere. Only a name that stands in
 * the command and really isn't there counts: another one the project's own code gave, and that is a fault in there.
 */
const NOWHERE = [
  ['script', /^npm (?:error|ERR!) missing script: "?([^"\n]+)"?$/gim],
  ['script', /^Missing script: "([^"\n]+)" for .*package\.json$/gm], // node --run
  ['script', /\bERR_PNPM_NO_SCRIPT\b\s+(?:× )?Missing script: (.+)$/gm],
  ['script', /\bERR_PNPM_RECURSIVE_\w+\b\s+(?:× )?(?:Command|None of the (?:selected )?packages has a) "([^"\n]+)"/gm],
  ['script', /^error Command "([^"\n]+)" not found\.$/gm], // yarn
  ['script', /^Usage Error: Couldn't find a script named "([^"\n]+)"/gm],
  ['script', /^error: Script not found "([^"\n]+)"/gm], // bun
  ['file', /^Could not find '([^'\n]+)'$/gm, /--test(?![\w-])/], // node --test, and only that
  ['file', /^Error: No test files found: "([^"\n]+)"/gm], // mocha
  ['file', /^ERROR: file or directory not found: (.+)$/gm], // pytest
  ['file', /^Error: Cannot find module '([^'\n]+)'\n\s+at .*internal\/modules\//gm],
  ['file', new RegExp(String.raw`^Error: Cannot find module '(\.[^'\n]+|/[^'\n]+)'\nRequire stack:\n- (?:.*${FROM_IT}|internal/preload)$`, 'gm')],
  ['file', new RegExp(String.raw`^Error \[ERR_MODULE_NOT_FOUND\]: Cannot find module '([^'\n]+)'(?: imported from .*(?:/|${FROM_IT}))?$`, 'gm')],
  ['file', new RegExp(String.raw`${PYTHON}can't open file '([^'\n]+)'`, 'gim')],
  ['module', new RegExp(String.raw`${PYTHON}No module named '?([\w.]+)`, 'gim')],
  ['file', /^ruby: No such file or directory -- (.+?) \(LoadError\)$/gm],
  ['file', /^Can't open perl script "([^"\n]+)"/gm],
  ['file', /^Could not open input file: (.+)$/gm, /\bphp/],
  ['workspace', /^npm (?:error|ERR!) No workspaces found:\nnpm (?:error|ERR!)\s+--workspace=(.+)$/gm],
  ['target', /^g?make(?:\[\d+\])?: \*\*\* No rule to make target [`']([^'\n]+)'/gm],
  ['tests', /^error: no (?:test|bin|example|bench) target named [`']([^`'\n]+)[`']/gm], // cargo
];
/** The same from a shell. The project's own code can start one too, with a part of what it was given. */
const NOWHERE_SHELL = [
  ['file', new RegExp(`${SHELL}(?:cd: )?([^:\\n]+): No such file or directory$`, 'gm')],
  ['file', new RegExp(`${SHELL}(?:cd: can't cd to|cannot open) ([^:\\n]+)(?:: No such file)?$`, 'gm')],
  ['program', new RegExp(`${SHELL}([^:\\n]+): (?:command )?not found$`, 'gm')],
  ['program', /^zsh:(?:\d+:)? command not found: (.+)$/gm],
];
/** Each word as a shell reads it, so a quoted one stays whole, with what stands before it. */
const shellWords = (command) => [...command.matchAll(/(?:\\[^]|"(?:\\[^]|[^"\\])*"|'[^']*'|[^\s"'\\;&|<>()])+/g)].map((found) => [command.slice(0, found.index), tidy(found[0].replace(/\\([^])|["']/g, '$1'))]);
const STARTS = /(?:^|[;&|(\n]|(?:^|\s)(?:[!{]|if|then|else|elif|do|while|until|time|exec|env|command|nice)\s)\s*(?:\w+=\S*\s+)*$/;
const OPENS = /(?:[<>]|(?:^|[\s;&|(])(?:cd|source|\.|(?:\S*\/)?(?:ba|da|z|k)?sh)(?:\s+-\w+)*\s)\s*$/;
const MANAGER = /\b(?:npm|pnpm|yarn|bun)\b|--run\b/;
const ANOTHER = /\s(?:-r|-w|-F|--recursive|--filter|--workspaces?)\b|\bworkspace\b/; // package than the one in this folder

/** The folder a command works in: where its last `cd` leads, or what its program is told. One in brackets ends with them. */
function placeOf(command, folder) {
  let place = folder;
  for (const [, ...dirs] of command.replace(/\([^()]*\)\s*(?=[;&|])/g, '').matchAll(/(?:^|[\s;&|(])(?:cd|-C|--prefix|--dir|--cwd)[\s=]+(?:"([^"]+)"|'([^']+)'|([^\s;&|)"']+))/g)) {
    const next = path.resolve(place, dirs.find(Boolean));
    if (statSync(next, { throwIfNoEntry: false })?.isDirectory()) place = next;
  }
  return place;
}
/** The package.json that holds for a folder: its own, or the nearest one above it. */
function packageOf(place, folder) {
  for (let dir = place; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    if (existsSync(file)) return file;
    if (dir === folder || dir === path.dirname(dir)) return null;
  }
}
const textOf = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const scriptsIn = (file) => { try { return Object.keys(JSON.parse(textOf(file)).scripts ?? {}); } catch { return []; } };
const targetsIn = (place) => ['GNUmakefile', 'makefile', 'Makefile'].flatMap((name) => textOf(path.join(place, name)).split('\n')).filter((line) => /^[^\s:#=]+[^:=]*:/.test(line)).flatMap((line) => line.split(':')[0].trim().split(/\s+/));
/** Whether npm's own line says that this script began: whatever is missing then is missing further in. */
const ranScript = (said, name) => said.split('\n').some((line) => { const [mark, one, two] = line.split(' '); return mark === '>' && (one === name || (one?.includes('@') && two === name)); });

/** The same without a name of their own. A package manager can pass on a 1 for a program that isn't there. */
const NOTHING = new RegExp(String.raw`^No tests? (?:files )?found, exiting with code \d+$|^(?:Error: )?No tests found\.?\n(?:=+|.*Make sure that arguments)|^(?:=+ )?no tests ran in \d|^'[^'\n]+' is not recognized as an internal|${SHELL}[^:\n]+: (?:command )?not found\n(?:.*node_modules missing.*\n)?\W*ELIFECYCLE\b`, 'im');
/** npm where there is no package.json: the first thing it says, as a script of the project can start npm elsewhere. */
const NO_PACKAGE = /^(?:npm (?:error|ERR!) .*\n)*?npm (?:error|ERR!) enoent Could not read package\.json/;
/** Node and a shell on the command itself. In a file of the project it is the project's fault, and the first line names that. */
const BROKEN = new RegExp(String.raw`^(?:\[eval\]|file:\S*/\[eval\d*\]):\d+\n[^]{0,4000}?^SyntaxError: .*\n\s+at (?:makeContextifyScript|compileSourceTextModule|new Script) `, 'm');
const BROKEN_SHELL = /^(?:\S*\/)?(?:ba|da|z|k)?sh: (?:-c: )?(?:line )?(?:\d+: )?syntax error/i;
/** A shell that the project's own code starts says the same, so ask one about the command, without running it. */
const isBroken = (command) => spawnSync('/bin/sh', ['-n', '-c', command], { stdio: 'ignore', timeout: 5_000 }).status !== 0;
/** npx where a package isn't installed, and it may not install it. */
const NO_PROGRAM = /^npm (?:error|ERR!) npx canceled due to missing packages/m;
/** A test that ran and failed: then that is why the command did, whatever else it says. */
const FAILED_TEST = /^[ \t]*(?:✖|✗|✕|not ok \d|--- FAIL|FAILED \()|\b[1-9]\d* (?:failed|failing|failures?)\b/m;
const ENDED = 64 * 1024; // what a command says that never began is short, and comes last

/**
 * Why a command that failed says nothing about the code, as { why, tip }, or null: it never began. The one judgement for
 * `done --proves`, `add --shown` and the run behind a `reject`. `text` is what it said, where the board kept that, and
 * `folder` where it ran: without one, nothing it names is there.
 */
export function neverBegan(command, { code, text = '', folder = null }) {
  const said = clean(text.slice(-ENDED), ENDED, true);
  const byCode = code === 126 || code === 127;
  if (!code || (!byCode && FAILED_TEST.test(said))) return null;
  const root = folder && existsSync(folder) ? realpathSync(folder) : null;
  const told = /^npm (?:error|ERR!) location (\/.+)$/m.exec(said)?.[1]; // of a workspace
  const place = root && (told && existsSync(told) ? told : placeOf(command, root));
  const exists = (...parts) => !!root && existsSync(path.resolve(place, ...parts));
  const isThere = (kind, word) => {
    if (kind === 'script') return !MANAGER.test(command) || ranScript(said, word) || (!!root && (!!told || !ANOTHER.test(command)) && scriptsIn(packageOf(place, root)).includes(word));
    if (kind === 'target') return !/\bg?make\b/.test(command) || (!!root && targetsIn(place).includes(word));
    if (kind === 'program') return word.includes('/') && exists(word);
    return kind === 'workspace' ? exists(word, 'package.json') : exists(word);
  };
  const typed = words(command);
  const shell = shellWords(command);
  const fits = (name) => (word) => { const bare = word.replace(/^(?:\.\.\/|\$\{?\w+\}?\/)+/, ''); return name === bare || name.endsWith(`/${bare}`); };
  const nowhere = () => {
    for (const [list, inShell] of [[NOWHERE, false], [NOWHERE_SHELL, true]]) for (const [kind, form, needs] of list) {
      if (needs && !needs.test(`${command}\n${said}`)) continue;
      const those = inShell ? shell.filter(([before]) => STARTS.test(before) || (kind === 'file' && OPENS.test(before))).map(([, word]) => word) : typed;
      for (const [, name] of said.matchAll(form)) {
        const word = those.find(fits(path.posix.normalize(name.replaceAll('\\', '/')))) ?? (kind === 'script' && name === 'test' && /\bnpm (?:t|tst)\b/.test(command) ? name : undefined);
        if (word && !isThere(kind, word)) return [kind, word];
      }
    }
    return null;
  };
  const [kind, name] = nowhere() ?? (byCode ? [code] : NO_PROGRAM.test(said) ? ['program'] : NOTHING.test(said) ? ['tests'] : NO_PACKAGE.test(said) ? ['package'] : BROKEN.test(said) || (BROKEN_SHELL.test(said) && isBroken(command)) ? ['code'] : []);
  if (!kind) return null;
  /** As it is called from the top of that folder, which is where the next command starts. */
  const fromTop = (file) => { const one = root && file ? path.relative(root, path.resolve(place, file)) : file; return one && !one.startsWith('..') ? one : file; };
  const bug = (look) => `If it should be there, as when the docs name it, that is the bug. Show it with a command that looks for it, such as: ${look}`;
  const tip = {
    script: () => `There is no script ${JSON.stringify(name)}. ${bug(`grep '"${typable(name)}":' ${typable(root && fromTop(packageOf(place, root)) || 'package.json')}`)}`,
    file: () => `There is no ${JSON.stringify(name)}. ${bug(`test -e ${typable(fromTop(name))}`)}`,
    workspace: () => `There is no workspace ${JSON.stringify(name)}. ${bug(`test -e ${typable(name)}/package.json`)}`,
    target: () => `There is no target ${JSON.stringify(name)}. ${bug(`grep '^${typable(name)}:' ${typable(fromTop('Makefile'))}`)}`,
    package: () => 'There is no package.json.',
    tests: () => 'It found nothing to run.',
    code: () => 'The code in the command itself has a mistake.',
    126: () => 'What it names is no program that can be run.',
  }[kind]?.() ?? `There is no such ${kind === 'module' ? 'module' : 'command'} there. If it comes with the project's packages, install those first, in the same command, such as "npm ci && npm test".`;
  return { why: `could not start${byCode ? '' : ', by what it says'} (exit code ${code})`, tip };
}

// --- Running one ---

/**
 * Runs `work`, and stops all that it started when the board ends, also when that is killed outright: see `safely`. `keep`
 * is null on Windows, which has no groups of processes to stop.
 */
export function alone(work, stopped) {
  if (process.platform === 'win32') return work(null);
  return safely(async (keep) => {
    const tell = () => console.error(stopped);
    for (const signal of SIGNALS) process.once(signal, tell);
    try { return await work(keep); } finally { for (const signal of SIGNALS) process.off(signal, tell); }
  });
}
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const LOOK = 2_000;
/** Goes on looking at what this one starts, for `keep` to stop. Gives what ends that. */
export function watch(keep, child) {
  keep.process(child);
  const timer = setInterval(() => keep.look(), LOOK);
  return () => clearInterval(timer);
}

/** The exit code as a shell gives it, also for a crash. Null for a command that never got one. */
export const codeOf = (code, signal) => (signal ? 128 + (constants.signals[signal] ?? 0) : Number.isInteger(code) && code >= 0 ? Math.min(code, 255) : null); // Windows has far higher ones than the board takes

/** Runs one command, and gives how it ended: { code, signal, stopped }. What stops the board stops it too, and then it has no code. */
export const ends = (command, { folder, stdio = 'inherit', env = runEnv(), say, keep = null, ms = null }) => new Promise((resolve) => {
  const child = spawn(command, { cwd: folder, shell: true, stdio, env, detached: !!keep });
  const over = keep && watch(keep, child);
  let stopped = false;
  const stop = (signal) => {
    stopped = true;
    if (!keep) child.kill(signal);
  };
  const late = ms && setTimeout(() => {
    say(`That took more than ${Math.round(ms / 60_000)} minutes, so it was stopped.`);
    stopped = true;
    try { process.kill(keep ? -child.pid : child.pid, 'SIGKILL'); } catch { /* it just ended */ }
  }, ms);
  for (const signal of SIGNALS) process.on(signal, stop);
  child.once('error', (error) => say(`Could not start: ${error.message}`));
  child.once('close', (code, signal) => {
    clearTimeout(late);
    for (const one of SIGNALS) process.off(one, stop);
    over?.();
    resolve({ code: stopped ? null : codeOf(code, signal), signal, stopped, pid: child.pid });
  });
});

/**
 * Runs what this worker typed, in order, and adds each to `ran`; true when all passed. `still` says whether the folder
 * holds what is being tested: in someone's own folder another agent can change it halfway, and then the run says nothing
 * about the commit. `quiet` is a folder for the output, when it's an agent that reads it. With `leaves` false nothing it
 * started goes on afterwards. A person's own runs keep their terminal, so what those start is left to them.
 */
export function runAll({ leaves = true, ...all }) {
  return leaves || !all.quiet ? runEach(all) : alone((keep) => runEach({ ...all, keep }), 'Stopped. That run counts as unknown.');
}

async function runEach({ env = runEnv(), ran, folder, commands, say, save = () => {}, still, here = false, untracked = false, quiet, all = true, keep }) {
  let passed = true;
  if (ran.length + commands.length > LIMITS.runs) throw new Refused(`One result can keep at most ${LIMITS.runs} runs.`);
  for (const command of commands) {
    const run = { command: kept(command), code: null, ...(here ? { here: true } : {}), ...(untracked ? { untracked: true } : {}) };
    ran.push(run);
    // A killed checker must leave an unknown exit, never an earlier pass that looks like the last run.
    save();
    say(`Running your command: ${JSON.stringify(command)}`);
    const words = quiet && output(quiet);
    const { code, signal, stopped } = await ends(command, { folder, stdio: words ? words.stdio : undefined, env, say, keep: words ? keep : null });
    const moved = still && !still();
    if (words) say(words.end(code === 0));
    const never = neverBegan(command, { code, text: words ? readFileSync(words.file, 'utf8') : '', folder });
    run.code = moved || never ? null : code;
    save();
    if (moved) say('Tracked files or the commit in this folder changed while that ran, so it says nothing about the result. It counts as unknown.');
    else if (never) say(`That ${never.why}, so it says nothing about the result, and counts as unknown. ${never.tip}`);
    else say(code === null ? `Run stopped${signal ? ` by ${signal}` : ''}; no exit code.` : signal ? `Run ended by ${signal}, which counts as exit code ${code}.` : `Run ended with exit code ${code}.`);
    process.exitCode = (moved ? null : code) ?? 1;
    if (run.code !== 0) passed = false;
    if (stopped || (!passed && !all)) break;
  }
  return passed;
}
