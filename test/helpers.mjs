import { execFile, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const BOARD = fileURLToPath(new URL('../tool/board.mjs', import.meta.url));
export const WINDOWS = process.platform === 'win32';
/** Git brings a shell on Windows, and that's where apps run hooks there. */
export const SH = WINDOWS ? path.join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/sh.exe') : '/bin/sh';
export const REAL_GIT = execFileSync(...(WINDOWS ? ['where', ['git']] : [SH, ['-c', 'command -v git']]), { encoding: 'utf8' }).split(/\r?\n/)[0];
const [, major, minor] = /(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' }));
/** What compares branches needs a newer git. With an older one the board says it can't tell, which has its own test. */
export const needsNewGit = (test) => (major > 2 || minor >= 45 ? test : (name, ...rest) => test(name, { skip: 'needs git 2.45' }, rest.at(-1)));
/** Windows starts only an .exe by its bare name, so a script can't stand in for git or gh there. */
export const STAND_IN = WINDOWS && "a script can't stand in for a program on Windows";
export const NAMES = WINDOWS && 'Windows has no files with such names';
/** A path as a shell and git's settings take it on Windows too. */
export const slashed = (file) => file.replaceAll(path.sep, '/');
export const SIGNALS = WINDOWS && 'Windows has no signals to send';
const base = mkdtempSync(path.join(tmpdir(), 'agent-board-test-'));
after(() => rmSync(base, { recursive: true, force: true }));
// The settings of whoever runs these tests say nothing about the tool: theirs may turn off what is tested.
process.env.GIT_CONFIG_GLOBAL = path.join(base, 'gitconfig');
writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Alex\n\temail = alex@example.test\n[init]\n\tdefaultBranch = main\n');
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const gitAsync = (cwd, ...args) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd, encoding: 'utf8' }, (error, out) => (error ? reject(error) : resolve(out.trim())));
  });
/** The environment without the agent running these tests, so nobody is recognised by accident. */
// No agent, and a person who says so: with no terminal the board would ask. Clash warnings have their own tests.
export const bare = { ...Object.fromEntries(Object.entries(process.env).map(([key, value]) => [key.toUpperCase() === 'PATH' ? 'PATH' : key, value]).filter(([key]) => !/^(CLAUDE|CODEX|T3CODE_|OPENCODE|GEMINI|COPILOT|CURSOR|GROK|ANTIGRAVITY|AGENT|AI_AGENT|GIT_)/.test(key))), GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, AGENT_BOARD_AS: 'me', AGENT_BOARD_CLASH: 'off' };

export function exec(cwd, args, { input = '', env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BOARD, ...args], { cwd, env: { ...bare, ...(env.HOME && { USERPROFILE: env.HOME }), ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** As git writes a path in its settings. */
const escaped = (file) => file.replaceAll('\\', '\\\\');
export const moved = (text, from, to) => text.replaceAll(escaped(from), () => escaped(to));
const rewrite = (text, oldRemote, newRemote, person) =>
  moved(text, oldRemote, newRemote)
    .replace(/^(\tname = ).*$/m, (_, head) => `${head}${person}`)
    .replace(/^(\temail = ).*$/m, (_, head) => `${head}${person.toLowerCase()}@example.test`);

let repoTpl;
/** Built once per test file and copied: saves ~10 git processes per test. */
function repoTemplate() {
  if (repoTpl) return repoTpl;
  const dir = path.join(base, 'tpl-repo');
  const remote = path.join(dir, 'remote.git');
  const clone = path.join(dir, 'alex');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(base, 'clone', '-q', remote, clone);
  git(clone, 'config', 'user.name', 'Alex');
  git(clone, 'config', 'user.email', 'alex@example.test');
  writeFileSync(path.join(clone, 'readme.txt'), 'hi\n');
  git(clone, 'add', '.');
  git(clone, 'commit', '-q', '-m', 'first');
  git(clone, 'push', '-q', 'origin', 'HEAD:main');
  git(clone, 'fetch', '-q');
  repoTpl = { remote, clone };
  return repoTpl;
}

let count = 0;
export function repo({ people = ['Alex', 'Sam'] } = {}) {
  const tpl = repoTemplate();
  const dir = path.join(base, `r${(count += 1)}`);
  const remote = path.join(dir, 'remote.git');
  cpSync(tpl.remote, remote, { recursive: true });
  const clones = people.map((person) => {
    const clone = path.join(dir, person.toLowerCase());
    cpSync(tpl.clone, clone, { recursive: true });
    const config = path.join(clone, '.git/config');
    writeFileSync(config, rewrite(readFileSync(config, 'utf8'), tpl.remote, remote, person));
    return clone;
  });
  return { dir, remote, clones };
}

let teamTpl;
/** Built once per test file so concurrent tests share the same `init` setup. */
function teamTemplate() {
  teamTpl ??= (async () => {
    const made = repo({ people: ['Alex', 'Sam'] });
    const [first, second] = made.clones;
    const started = await exec(first, ['init']);
    if (started.code !== 0) throw new Error(started.err);
    await gitAsync(first, 'add', '-A');
    await gitAsync(first, 'commit', '-q', '-m', 'board');
    await gitAsync(first, 'push', '-q', 'origin', 'HEAD:main');
    await gitAsync(second, 'pull', '-q', 'origin', 'main');
    // Pre-populate the committed hook cache so hook tests skip 16 `git cat-file` calls each.
    // Tests that exercise extraction itself delete `.git/agent-board/run` first.
    const tree = await gitAsync(first, 'rev-parse', 'HEAD:.agent-board');
    await Promise.all([first, second].map((clone) => cp(path.join(clone, '.agent-board'), path.join(clone, '.git/agent-board/run', tree, '.agent-board'), { recursive: true })));
    return { remote: made.remote, first, second };
  })();
  return teamTpl;
}

/** Clones with the board set up, committed and pulled by everyone. */
export async function team({ people = ['Alex', 'Sam'] } = {}) {
  const tpl = await teamTemplate();
  const dir = path.join(base, `r${(count += 1)}`);
  const remote = path.join(dir, 'remote.git');
  await cp(tpl.remote, remote, { recursive: true });
  const clones = await Promise.all(
    people.map(async (person, i) => {
      const clone = path.join(dir, person.toLowerCase());
      await cp(i === 0 ? tpl.first : tpl.second, clone, { recursive: true });
      const config = path.join(clone, '.git/config');
      await writeFile(config, rewrite(await readFile(config, 'utf8'), tpl.remote, remote, person));
      return clone;
    }),
  );
  return { dir, remote, clones };
}

const until = async (true_, why) => {
  for (let n = 0; n < 600; n += 1) { if (true_()) return; await new Promise((resolve) => setTimeout(resolve, 50)); }
  throw new Error(why);
};
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/**
 * Starts the board with a command that writes the process ids of all it started into `file`, stops the board itself once
 * they are there, and waits until they are gone too. Gives how the board ended.
 */
export async function stopped(cwd, args, { file, signal, env = {} }) {
  const child = spawn(process.execPath, [BOARD, ...args], { cwd, env: { ...bare, ...env } });
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (said += chunk));
  const ended = new Promise((resolve) => child.on('close', (code) => resolve(code)));
  const pids = () => { try { return readFileSync(file, 'utf8').split('\n').slice(0, -1).map(Number); } catch { return []; } };
  await until(() => pids().length === 2 || child.exitCode !== null, 'it never began');
  if (child.exitCode !== null) throw new Error(said);
  child.kill(signal);
  const code = await ended;
  try {
    await until(() => !pids().some(runs), 'what it started goes on');
  } finally {
    for (const pid of pids()) try { process.kill(pid, 'SIGKILL'); } catch { /* it's gone, as it should be */ }
  }
  return { code, said };
}
/** What `stopped` starts: a shell, and a program that it started. */
export const LASTING = (file) => `echo $$ > '${file}'; sleep 873 & echo $! >> '${file}'; wait`;
