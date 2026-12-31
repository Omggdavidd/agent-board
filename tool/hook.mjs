// What an agent app runs when a session starts, before each prompt, or after a command. It prints a few lines for the
// agent and always exits 0: a slow network or a broken board must never hold up someone's prompt.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { label } from './rules.mjs';
import { brief, pointer, runFrom, update } from './text.mjs';
import { whoami } from './who.mjs';

const FRESH = 20_000; // agents on one machine share a clone, so one look at the remote serves them all for this long
const QUIET = [FRESH, 120_000, 600_000]; // longer after each look that failed: some apps run this at every step
const NETWORK = 4_000;
const TOTAL = 7_000; // the apps give up at 10 s, and would tell the person so
const APPS = { claude: 'Claude', codex: 'Codex', grok: 'Grok', antigravity: 'Antigravity', copilot: 'Copilot' };

/**
 * What the app just told us, in one shape, or null when there's nothing to say here. Each app was tried: Grok drops
 * what a hook says at a start or a prompt and passes on what it says after a tool; Copilot listens only at a start.
 */
function moment(app, input) {
  const event = input.hook_event_name ?? input.hookEventName;
  const text = (value) => (typeof value === 'string' && value ? value : null);
  if (app === 'grok') return event === 'PostToolUse' ? { event, session: text(input.sessionId), sub: text(input.agentId) } : null;
  if (app === 'antigravity') {
    const session = text(input.conversationId);
    return Number.isInteger(input.invocationNum) ? { cwd: text(input.workspacePaths?.[0]), session, sub: input.rootConversationId && input.rootConversationId !== session ? 'child' : null } : null;
  }
  if (app === 'copilot') return { start: true, session: text(input.sessionId) };
  if (event !== 'SessionStart' && event !== 'UserPromptSubmit') return null;
  // Grok and Copilot read Claude's file too, and ignore what it says. They have their own file, so say nothing here:
  // counting this as told would lose the news.
  if (app === 'claude' && ('hookEventName' in input || (process.env.COPILOT_CLI && 'timestamp' in input && !input.transcript_path))) return null;
  return { event, start: event === 'SessionStart', session: text(input.session_id), sub: text(input.agent_id) };
}

/** The same words, the way each app wants them. Antigravity has no place for a hook's words but the system's own. */
function answer(app, event, text) {
  if (app === 'antigravity') return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
  if (app === 'copilot') return { additionalContext: text };
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

/** Where the agent finds the board: in the first of these checkouts that has it, or else in this copy. */
function file(checkouts) {
  const having = (name) => checkouts.find((root) => root && existsSync(path.join(root, name)));
  // One whose file is gone still counts when no other has it: the person will want to know it's missing.
  const root = having('.agent-board/board.mjs') ?? having('.agent-board');
  return root ? path.join(root, '.agent-board/board.mjs') : fileURLToPath(new URL('./board.mjs', import.meta.url));
}

export function hook(open, { app, checkouts = [], input = readInput() }) {
  const at = moment(app, input);
  if (!at) return '';
  const { session, start } = at;
  const cwd = [at.cwd, input.cwd].find((dir) => typeof dir === 'string' && existsSync(dir)) ?? process.cwd();
  runFrom(cwd, file(checkouts));
  const log = open({ cwd, timeout: NETWORK, deadline: Date.now() + TOTAL });
  const now = log.now();
  const name = app === 'claude' && process.env.CURSOR_VERSION ? 'Cursor' : (APPS[app] ?? 'Agent');
  const me = whoami(log, { app: name, session });

  let note = '';
  let tip = log.known();
  const looked = log.recall('looked') ?? {};
  let fails = looked.fails ?? 0;
  const since = now - (looked.at ?? 0);
  // The crew that started this one asks every few seconds, for all of them.
  if (!process.env.AGENT_BOARD_CREW && (start || since < 0 || since > (QUIET[fails] ?? QUIET.at(-1)))) {
    log.remember('looked', { at: now, fails }); // so another agent doesn't wait for the same thing meanwhile
    try {
      tip = log.fetch(NETWORK); // one trip, whether or not there is news
      fails = 0;
    } catch {
      fails += 1;
    }
    log.remember('looked', { at: now, fails });
    if (log.rewritten()) note = "The board's shared history was rewritten since this computer last read it. Tell the person you work for.";
  }
  if (log.deleted()) note = `${log.missing()}. Ask the person you work for first.`;
  if (!tip) return '';

  const board = log.read(tip);
  const last = board.events.at(-1)?.id ?? null;
  const seen = log.recall('seen') ?? {};
  // A subagent starts from what its parent knows, then keeps its own place: it must neither use up the news meant for the
  // parent, nor hear the same thing at every step.
  const parent = session ?? 'none';
  const key = at.sub ? `${parent}/${at.sub}` : parent;
  let from = (seen[key] ?? seen[parent])?.id;
  const mine = `me:${label(me)}`;
  const unread = log.recall('unread') ?? {};
  const place = (id) => board.events.findIndex((entry) => entry.id === id);
  // Antigravity reads the news with a command, which can bring more than it was told of. What it has read isn't news.
  const points = app === 'antigravity';
  if (points && !at.sub && from && place(unread[mine]) > place(from)) from = unread[mine];
  // Each session hears it once, until it's back. That includes one that starts while nobody is looking.
  if (fails && !note && (start || !seen[key]?.offline)) note = "The shared board couldn't be reached just now, so this may be out of date.";
  const known = from && board.events.some((entry) => entry.id === from);
  const fresh = start || !known;
  const said = fresh ? { text: brief(board, me, now, note), all: true } : update(board, me, from, now, { note, reminded: seen[key]?.reminded });
  if (points) said.text = pointer({ first: fresh, note, ...said });
  log.remember('seen', recent({ ...seen, [key]: { id: last, at: now, reminded: said.reminded, ...(fails ? { offline: true } : {}) } }));
  // One that was only told where to look hasn't read anything yet. The command it was given keeps that place.
  if (!at.sub && !points) {
    // What didn't fit has to stay unread, or nobody would ever see it.
    if (said.all && (fresh || !unread[mine] || unread[mine] === from)) log.remember('unread', { ...unread, [mine]: last });
    else if (!said.all && !unread[mine]) log.remember('unread', { ...unread, [mine]: from });
  }
  const { text } = said;
  if (!text) return '';
  return JSON.stringify(answer(app, at.event, text));
}

const recent = (seen) => Object.fromEntries(Object.entries(seen).sort(([, a], [, b]) => b.at - a.at).slice(0, 50));

function readInput() {
  const value = JSON.parse(readFileSync(0, 'utf8'));
  return value && typeof value === 'object' ? value : {};
}
