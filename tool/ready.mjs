// Which agent apps are on this computer, what each is good at, and what it is doing on the board.
// Nothing here opens a chat, a log or a key: a version line, and whether one variable is set.
import { spawn, spawnSync } from 'node:child_process';
import { here, kin } from './crew.mjs';
import { trouble } from './rules.mjs';
import { groups } from './text.mjs';

const VERSION_MS = 3000;
const QUIET_AFTER = 30 * 60_000;
const VERSION = /[0-9]+\.[0-9]+\.[0-9]+/;

/** In this order. best and watch are measured for the first four only; the rest stay null. */
const APPS = [
  { app: 'Claude', bin: 'claude', best: 'Big tasks that touch many files. Its work came back least often.', watch: 'Two of them on one project use up your plan quickly.', get: 'Install Claude Code and sign in. It shows up here once the command claude works.' },
  { app: 'Codex', bin: 'codex', best: 'Quick builds, and it finds the most when it checks others.', watch: 'Its own work came back most often.', get: 'Install Codex and sign in. It shows up here once the command codex works.' },
  { app: 'Grok', bin: 'grok', best: 'Small, separate bugs.', watch: 'It sometimes stops halfway, so give it a time limit.', get: 'Install Grok and sign in. It shows up here once the command grok works.' },
  { app: 'Antigravity', bin: 'agy', best: 'A second opinion on finished work.', watch: 'It is slow: about five minutes for a check.', get: 'Install Antigravity and sign in. It shows up here once the command agy works.' },
  { app: 'Copilot', bin: 'copilot', best: null, watch: null, get: 'Install GitHub Copilot CLI and sign in. It shows up here once the command copilot works.' },
  { app: 'DeepSeek', bin: null, key: 'DEEPSEEK_API_KEY', best: null, watch: null, get: 'Needs a paid key from DeepSeek: put it in DEEPSEEK_API_KEY in the terminal you start the crew from. Your code then goes to DeepSeek.' },
  { app: 'Cursor', bin: 'cursor-agent', best: null, watch: null, get: "Install Cursor's agent for the terminal and sign in. It shows up here once the command cursor-agent works." },
  { app: 'OpenCode', bin: 'opencode', best: null, watch: null, get: 'Install OpenCode and sign in. It shows up here once the command opencode works.' },
  { app: 'Gemini CLI', bin: 'gemini', best: null, watch: null, get: 'Install Gemini CLI and sign in. It shows up here once the command gemini works.' },
];

export const KNOWN = APPS.map(({ app, bin, best, watch, get }) => ({ app, bin, best, watch, get }));

/** Set and not empty. The value stays in the environment: it is never copied out. */
const keySet = (env, name) => {
  const value = env?.[name];
  return typeof value === 'string' && value.trim() !== '';
};

const stateOf = (one, has, env) => {
  if (one.key) return keySet(env, one.key) ? 'here' : 'needs-key';
  return has(one.bin) ? 'here' : 'missing';
};

/** Claude and Claude2 are one app, and Gemini is the Gemini CLI. */
const sameApp = (agent, app) => {
  if (!agent || !app) return false;
  const left = kin(agent);
  const right = kin(app);
  return left === right || right.startsWith(`${left} `) || left.startsWith(`${right} `);
};

const textOf = (result) => {
  if (result == null) return '';
  if (typeof result === 'string' || Buffer.isBuffer(result)) return String(result);
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
};

/** The first 1.2.3 in the text, after a key's own value has been taken out of it. */
const versionIn = (text, env) => {
  let safe = String(text ?? '');
  const key = env?.DEEPSEEK_API_KEY;
  if (typeof key === 'string' && key) safe = safe.replaceAll(key, '');
  return VERSION.exec(safe)?.[0] ?? null;
};

/**
 * One program's version. Every app is asked together: a `run` that never answers is dropped after 3 seconds,
 * and the default spawn is killed then too, so one hang cannot hold the rest.
 */
function versionOf(bin, run, env) {
  return new Promise((resolve) => {
    let settled = false;
    let child = null;
    let out = '';
    const finish = (text) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child) child.kill('SIGKILL');
      resolve(versionIn(text, env));
    };
    const timer = setTimeout(() => finish(out), VERSION_MS);
    if (run === spawnSync) {
      child = spawn(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const take = (chunk) => { if (out.length < 8000) out += chunk; };
      child.stdout?.on('data', take);
      child.stderr?.on('data', take);
      child.on('error', () => finish(''));
      child.on('close', () => finish(out));
      return;
    }
    try {
      const result = run(bin, ['--version'], { encoding: 'utf8', timeout: VERSION_MS, windowsHide: true });
      if (result && typeof result.then === 'function') result.then((value) => finish(textOf(value)), () => finish(''));
      else finish(textOf(result));
    } catch {
      finish('');
    }
  });
}

/** One entry for each known app. `has` and `run` stand in for this computer in tests. */
export async function ready({ has = here, env = process.env, run = spawnSync } = {}) {
  const rows = APPS.map((one) => ({ one, state: stateOf(one, has, env) }));
  // Start them all before any of them is awaited, so a hang waits beside the others, not before them.
  const versions = rows.map(({ one, state }) => (state === 'here' && one.bin ? versionOf(one.bin, run, env) : null));
  const found = await Promise.all(versions);
  return rows.map(({ one, state }, i) => ({ app: one.app, state, best: one.best, watch: one.watch, get: one.get, version: found[i] }));
}

/**
 * What each app is doing, from the board alone. asks wins, because a person is waiting. A task they still hold
 * and were heard on in the last 30 minutes is building, ahead of a check. Quiet is whatever is left: silence is
 * not called a problem. An app with nothing is free. The 30 minutes is this page's own; a claim goes stale later.
 */
export function busy(board, now, entries) {
  const grouped = groups(board, now);
  const acts = [];
  const add = (agent, id, kind) => { if (agent) acts.push({ agent, id, kind }); };
  for (const task of grouped.trouble) add(task.holder?.agent, task.id, trouble(task) === 'stuck' ? 'asks' : 'quiet');
  for (const task of grouped.working) add(task.holder?.agent, task.id, now - (task.seen ?? 0) >= QUIET_AFTER ? 'quiet' : 'building');
  for (const task of grouped.check) {
    for (const one of task.checking ?? []) add(one.who?.agent, task.id, now - (one.at ?? 0) >= QUIET_AFTER ? 'quiet' : 'checking');
  }
  return entries.map((entry) => {
    const mine = acts.filter((one) => sameApp(one.agent, entry.app));
    const count = new Set(mine.map((one) => one.id)).size;
    const asks = mine.some((one) => one.kind === 'asks');
    const doing = asks ? 'asks' : mine.some((one) => one.kind === 'building') ? 'building' : mine.some((one) => one.kind === 'checking') ? 'checking' : count ? 'quiet' : 'free';
    return { ...entry, doing, count, asks };
  });
}
