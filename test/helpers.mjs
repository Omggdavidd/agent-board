import { execFile, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const BOARD = fileURLToPath(new URL('../tool/board.mjs', import.meta.url));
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
export const bare = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|OPENCODE|GEMINI|COPILOT|CURSOR|GROK|ANTIGRAVITY|AGENT|AI_AGENT|GIT_)/.test(key))), GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, AGENT_BOARD_AS: 'me', AGENT_BOARD_CLASH: 'off' };

export function exec(cwd, args, { input = '', env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BOARD, ...args], { cwd, env: { ...bare, ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const rewrite = (text, oldRemote, newRemote, person) =>
  text
    .replaceAll(oldRemote, () => newRemote)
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
