// Who is asking: the person from git, the app and session from the environment. These are labels, not proof: anyone who
// can push to the repository can write any name.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { BoardError } from './git.mjs';
import { clean, isName } from './rules.mjs';

const APPS = [
  { app: 'Claude', process: /(^|\/)claude/i, on: (e) => e.CLAUDECODE || e.CLAUDE_CODE_SESSION_ID, session: (e) => e.CLAUDE_CODE_SESSION_ID },
  { app: 'Codex', process: /(^|\/)codex/i, on: (e) => e.CODEX_THREAD_ID || e.CODEX_CI, session: (e) => e.CODEX_THREAD_ID },
  { app: 'OpenCode', process: /(^|\/)opencode/i, on: (e) => e.OPENCODE, session: (e) => e.OPENCODE_SESSION_ID },
  { app: 'Gemini', process: /(^|\/)gemini/i, on: (e) => e.GEMINI_CLI, session: (e) => e.GEMINI_SESSION_ID },
  { app: 'Antigravity', process: /(^|\/)agy/i, on: (e) => e.ANTIGRAVITY_AGENT, session: (e) => e.ANTIGRAVITY_CONVERSATION_ID },
  { app: 'Grok', process: /(^|\/)grok/i, on: (e) => e.GROK_AGENT || e.GROK_SESSION_ID, session: (e) => e.GROK_SESSION_ID },
  { app: 'Cursor', process: /(^|\/)cursor/i, on: (e) => e.CURSOR_AGENT, session: () => null },
  { app: 'Copilot', process: /(^|\/)copilot/i, on: (e) => e.COPILOT_CLI, session: (e) => e.COPILOT_AGENT_SESSION_ID },
];

/** Two sessions of one app are two workers, so one can't write on the other's claim by accident. */
const short = (session) => (session ? createHash('sha256').update(String(session)).digest('hex').slice(0, 4) : null);

export function whoami(log, { as, app, session, env = process.env } = {}) {
  const person = personName(log, env);
  if (app) return { person, agent: app, worker: short(session), session: short(session) };
  let found = APPS.filter((entry) => entry.on(env));
  if (found.length > 1) found = nearest(found);
  const chosen = as ?? env.AGENT_BOARD_AS;
  if (chosen) return parse(chosen, person, found.length === 1 ? short(found[0].session(env)) : null);
  if (found.length > 1) throw new BoardError(`More than one agent app is running this (${found.map((f) => f.app).join(', ')}). Say which with --as Claude.`);
  // Some apps say only that they are an agent. Taking one for the person would let it check work as if it were them.
  if (found.length === 0) return { person, agent: env.AI_AGENT ? 'Agent' : null, worker: null, session: null };
  const id = short(found[0].session(env));
  return { person, agent: found[0].app, worker: id, session: id };
}

/** "Claude", "Claude#2", or "me" for the person themselves. The session stays, so one can't check its own work this way. */
function parse(value, person, session) {
  if (value === 'me') return { person, agent: null, worker: null, session };
  const [agent, worker = session] = value.split('#');
  if (!isName(agent) || (worker !== null && !/^[A-Za-z0-9_-]{1,20}$/.test(worker))) throw new BoardError('--as takes a name such as Claude, Claude#2, or me.');
  return { person, agent, worker, session };
}

function personName(log, env) {
  const name = clean(env.AGENT_BOARD_NAME || log.config('agentboard.name') || log.config('user.name') || '', 40)
    .replace(/[^\p{L}\p{N} ._'-]/gu, '')
    .trim();
  if (!isName(name)) throw new BoardError('The board needs your name. Run: git config agentboard.name "Your Name"');
  return name;
}

/** One agent can start another, and the inner one inherits the outer one's variables. The closest parent is the asker. */
function nearest(found) {
  let pid = process.ppid;
  for (let step = 0; step < 15 && pid > 1; step += 1) {
    const line = spawnSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }).stdout?.trim();
    const match = /^(\d+)\s+(.*)$/.exec(line ?? '');
    if (!match) break;
    const app = found.find((entry) => entry.process.test(match[2]));
    if (app) return [app];
    pid = Number(match[1]);
  }
  return found;
}
