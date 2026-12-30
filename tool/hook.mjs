// What an agent app runs when a session starts and before each prompt. It prints a few lines for the agent and always
// exits 0: a slow network or a broken board must never hold up someone's prompt.
import { readFileSync } from 'node:fs';
import { brief, update } from './text.mjs';
import { whoami } from './who.mjs';

const FRESH = 20_000; // agents on one machine share a clone, so one look at the remote serves them all for this long
const NETWORK = 4_000;
const APPS = { claude: 'Claude', codex: 'Codex' };

export function hook(open, { app, input = readInput(), now = Date.now() }) {
  const event = input.hook_event_name;
  if (event !== 'SessionStart' && event !== 'UserPromptSubmit') return '';
  const log = open({ cwd: typeof input.cwd === 'string' ? input.cwd : process.cwd(), timeout: NETWORK });
  const session = typeof input.session_id === 'string' ? input.session_id : null;
  // Other apps read Claude's hook file too. Their own marks win over the name written in it.
  const env = process.env;
  const name = env.CURSOR_VERSION ? 'Cursor' : env.GROK_SESSION_ID ? 'Grok' : env.COPILOT_CLI ? 'Copilot' : (APPS[app] ?? 'Agent');
  const me = whoami(log, { app: name, session });

  let note = '';
  let tip = log.known();
  const looked = log.recall('looked')?.at ?? 0;
  if (!tip || now - looked > FRESH || event === 'SessionStart') {
    log.remember('looked', { at: now });
    try {
      if (!tip || log.remoteTip(NETWORK) !== tip) tip = log.fetch(NETWORK);
    } catch {
      note = "The shared board couldn't be reached just now, so this may be out of date.";
    }
    if (log.rewritten()) note = "The board's shared history was rewritten since this computer last read it. Tell the person you work for.";
  }
  if (!tip) return '';

  const board = log.read(tip);
  const last = board.events.at(-1)?.id ?? null;
  const seen = log.recall('seen') ?? {};
  const key = session ?? 'none';
  const from = seen[key]?.id;
  const known = from && board.events.some((entry) => entry.id === from);
  // A subagent shares its parent's session, so it must not use up the news meant for the parent.
  if (!input.agent_id) log.remember('seen', recent({ ...seen, [key]: { id: last, at: now } }));
  const text = event === 'SessionStart' || !known ? brief(board, me, now, note) : update(board, me, from, now, note);
  if (!text) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
}

const recent = (seen) => Object.fromEntries(Object.entries(seen).sort(([, a], [, b]) => b.at - a.at).slice(0, 50));

function readInput() {
  const value = JSON.parse(readFileSync(0, 'utf8'));
  return value && typeof value === 'object' ? value : {};
}
