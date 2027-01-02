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
  // These are by what each app says it sets. Nobody has run the board in them yet.
  { app: 'Amp', process: /(^|\/)amp$/i, on: (e) => e.AGENT === 'amp', session: () => null },
  { app: 'Cline', process: /(^|\/)cline/i, on: (e) => e.CLINE_WRAPPER_PATH, session: () => null },
  { app: 'Goose', process: /(^|\/)goose/i, on: (e) => e.AGENT === 'goose' || e.GOOSE_TERMINAL, session: (e) => e.AGENT_SESSION_ID },
  { app: 'Kilo', process: /(^|\/)kilo/i, on: (e) => e.KILO_RUN_ID || e.KILO, session: (e) => e.KILO_RUN_ID },
  { app: 'Kiro', process: /(^|\/)kiro/i, on: (e) => e.KIRO_SESSION_ID, session: (e) => e.KIRO_SESSION_ID },
  { app: 'Pi', process: /(^|\/)pi$/i, on: (e) => e.PI_CODING_AGENT || e.PI_SESSION_ID, session: (e) => e.PI_SESSION_ID },
  { app: 'Qwen', process: /(^|\/)qwen/i, on: (e) => e.QWEN_CODE_SESSION_ID, session: (e) => e.QWEN_CODE_SESSION_ID },
];
/** The names these write under. */
export const KNOWN = APPS.map(({ app }) => app);

/** Many apps say who they are here, as "deepseek" or "qwen-code_1-2". Some only say that they are one. */
function named(value) {
  const name = /^[a-z][a-z .-]*[a-z]/i.exec(value ?? '')?.[0].trim();
  return !name || /^(true|yes|on|agent)$/i.test(name) || !isName(name) ? 'Agent' : name[0].toUpperCase() + name.slice(1);
}

/** Two sessions of one app are two workers, so one can't write on the other's claim by accident. */
export const short = (session) => (session ? createHash('sha256').update(String(session)).digest('hex').slice(0, 4) : null);

let asked = null;
/** The app that is asking, with its session's own id. That id stays on this computer; the board gets the short form. */
export const asker = () => asked;

export function whoami(log, { as, app, session, env = process.env, terminal = [process.stdin, process.stdout, process.stderr].some((stream) => stream.isTTY) } = {}) {
  const person = personName(log, env);
  if (app) {
    // A hook doesn't see what the agent types, but one that was given a name for all it writes hears the news under it.
    const named = env.AGENT_BOARD_AS?.startsWith(`${app}#`) ? parse(env.AGENT_BOARD_AS, person, short(session)) : null;
    return named ?? { person, agent: app, worker: short(session), session: short(session) };
  }
  let found = APPS.filter((entry) => entry.on(env));
  const program = !!(env.AI_AGENT || env.AGENT_BOARD_CREW); // what a crew starts is an agent, whatever name it gives
  if (found.length > 1) found = nearest(found);
  asked = found.length === 1 ? { app: found[0].app, id: found[0].session(env) ?? null } : null;
  // Someone who has this set in their shell starts their agents from it too, and those aren't them.
  const chosen = as ?? (env.AGENT_BOARD_AS === 'me' && (found.length || program) ? undefined : env.AGENT_BOARD_AS);
  // An app stays an app under --as me, even when it has no session id.
  if (chosen) return { ...parse(chosen, person, found.length === 1 ? short(found[0].session(env)) : null), ...(found.length || program ? { agentApp: true } : {}) };
  if (found.length > 1) throw new BoardError(`More than one agent app is running this (${found.map((f) => f.app).join(', ')}). Say which with --as Claude.`);
  // Some apps say only that they are an agent. Taking one for the person would let it check work as if it were them.
  if (found.length === 0) {
    if (program) return { person, agent: named(env.AI_AGENT), worker: null, session: null };
    // With no terminal this is a program, and most likely an agent this list doesn't know. It has to say so before it writes.
    return { person, agent: null, worker: null, session: null, ...(terminal ? {} : { unknown: true }) };
  }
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
  for (const command of above()) {
    const app = found.find((entry) => entry.process.test(command));
    if (app) return [app];
  }
  return found;
}

/** The programs that started this one, the closest first. */
function* above() {
  let pid = process.ppid;
  for (let step = 0; step < 15 && pid > 1; step += 1) {
    const line = spawnSync('ps', ['-o', 'ppid=,comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }).stdout?.trim();
    const match = /^(\d+)\s+(.*)$/.exec(line ?? '');
    if (!match) return;
    yield match[2];
    pid = Number(match[1]);
  }
}

/** An agent's own program, by its exact name: a desktop app, such as Claude, has terminals in it that a person types in. */
const AGENT = /^(claude|codex|opencode|gemini|agy|grok|cursor-agent|copilot|amp|cline|goose|kilo|kiro|qwen|crush|aider)(-[\w.-]+)?$/;
/**
 * Whether an agent started this, also where nothing in the environment says so. Only what a person alone may do asks for
 * it. It stops an agent that gets here by accident, not one that hides where it comes from.
 */
export const fromAgent = () => [...above()].some((command) => AGENT.test(command.split('/').at(-1)));

/** What a session of an app sets. The agents started here must not think they are the one that started them. */
export const MARKS = ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_CHILD_SESSION', 'CODEX_THREAD_ID', 'CODEX_CI', 'GEMINI_CLI', 'GEMINI_SESSION_ID', 'ANTIGRAVITY_AGENT', 'ANTIGRAVITY_CONVERSATION_ID', 'GROK_AGENT', 'GROK_SESSION_ID', 'COPILOT_CLI', 'COPILOT_AGENT_SESSION_ID', 'CURSOR_AGENT', 'OPENCODE', 'OPENCODE_SESSION_ID', 'AI_AGENT', 'AGENT_BOARD_AS'];
