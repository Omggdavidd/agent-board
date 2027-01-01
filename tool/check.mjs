// Run notes stay in this clone. Only confirm or reject puts them on the shared board.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
  const key = createHash('sha256').update(JSON.stringify([log.remote, log.ref, worker, me.session, result.id])).digest('hex');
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

/** Runs one command, and gives how it ended: { code, signal }. What stops the board stops it too. */
export const ends = (command, { folder, stdio = 'inherit', env = runEnv(), say }) => new Promise((resolve) => {
  const child = spawn(command, { cwd: folder, shell: true, stdio, env });
  const stop = (signal) => child.kill(signal);
  const interrupt = () => stop('SIGINT');
  const terminate = () => stop('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  child.once('error', (error) => say(`Could not start: ${error.message}`));
  child.once('close', (code, signal) => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
    resolve({ code, signal });
  });
});

/**
 * Runs what this worker typed, in order, and adds each to `ran`; true when all passed. `still` says whether the folder
 * holds what is being tested: in someone's own folder another agent can change it halfway, and then the run says nothing
 * about the commit. `quiet` is a folder for the output, when it's an agent that reads it.
 */
export async function runAll({ env = runEnv(), ran, folder, commands, say, save = () => {}, still, here = false, untracked = false, quiet, all = true }) {
  let passed = true;
  if (ran.length + commands.length > LIMITS.runs) throw new Refused(`One result can keep at most ${LIMITS.runs} runs.`);
  for (const command of commands) {
    const run = { command: kept(command), code: null, ...(here ? { here: true } : {}), ...(untracked ? { untracked: true } : {}) };
    ran.push(run);
    // A killed checker must leave an unknown exit, never an earlier pass that looks like the last run.
    save();
    say(`Running your command: ${JSON.stringify(command)}`);
    const words = quiet && output(quiet);
    const ended = await ends(command, { folder, stdio: words?.stdio, env, say });
    // A failure to start has an OS error number, not a command's exit code.
    const moved = still && !still();
    run.code = !moved && Number.isInteger(ended.code) && ended.code >= 0 ? ended.code : null;
    save();
    if (words) say(words.end(run.code === 0));
    if (moved) say('Tracked files or the commit in this folder changed while that ran, so it says nothing about the result. It counts as unknown.');
    else say(run.code === null ? `Run stopped${ended.signal ? ` by ${ended.signal}` : ''}; no exit code.` : `Run ended with exit code ${run.code}.`);
    process.exitCode = run.code ?? 1;
    if (run.code !== 0) passed = false;
    if (!passed && !all) break;
  }
  return passed;
}
