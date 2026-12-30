import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';

export const BOARD = fileURLToPath(new URL('../tool/board.mjs', import.meta.url));
const base = mkdtempSync(path.join(tmpdir(), 'agent-board-test-'));
after(() => rmSync(base, { recursive: true, force: true }));
export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** The environment without the agent running these tests, so nobody is recognised by accident. */
export const bare = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|OPENCODE|GEMINI|COPILOT|CURSOR|GROK|ANTIGRAVITY|AGENT|AI_AGENT|GIT_)/.test(key)));

export function exec(cwd, args, { input = '', env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BOARD, ...args], { cwd, env: { ...bare, ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
    child.stdin.end(input);
  });
}

let count = 0;
export function repo({ people = ['Alex', 'Sam'] } = {}) {
  const dir = path.join(base, `r${(count += 1)}`);
  const remote = path.join(dir, 'remote.git');
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  const clones = people.map((person, i) => {
    const clone = path.join(dir, person.toLowerCase());
    git(base, 'clone', '-q', remote, clone);
    git(clone, 'config', 'user.name', person);
    git(clone, 'config', 'user.email', `${person.toLowerCase()}@example.test`);
    if (i === 0) {
      writeFileSync(path.join(clone, 'readme.txt'), 'hi\n');
      git(clone, 'add', '.');
      git(clone, 'commit', '-q', '-m', 'first');
      git(clone, 'push', '-q', 'origin', 'HEAD:main');
      git(clone, 'fetch', '-q');
    } else git(clone, 'pull', '-q', 'origin', 'main');
    return clone;
  });
  return { dir, remote, clones };
}

/** Clones with the board set up, committed and pulled by everyone. */
export async function team(options) {
  const made = repo(options);
  const [first, ...rest] = made.clones;
  const started = await exec(first, ['init']);
  if (started.code !== 0) throw new Error(started.err);
  git(first, 'add', '-A');
  git(first, 'commit', '-q', '-m', 'board');
  git(first, 'push', '-q', 'origin', 'HEAD:main');
  for (const clone of rest) git(clone, 'pull', '-q', 'origin', 'main');
  return made;
}
