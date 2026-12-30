// What an agent app runs when a session starts and before each prompt. It prints a few lines for the agent and always
// exits 0: a slow network or a broken board must never hold up someone's prompt.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { label } from './rules.mjs';
import { brief, runFrom, update } from './text.mjs';
import { whoami } from './who.mjs';

const FRESH = 20_000; // agents on one machine share a clone, so one look at the remote serves them all for this long
const NETWORK = 4_000;
const TOTAL = 7_000; // the apps give up at 10 s, and would tell the person so
const APPS = { claude: 'Claude', codex: 'Codex' };

export function hook(open, { app, input = readInput() }) {
  const event = input.hook_event_name;
  if (event !== 'SessionStart' && event !== 'UserPromptSubmit') return '';
  const cwd = typeof input.cwd === 'string' ? input.cwd : process.cwd();
  runFrom(cwd, fileURLToPath(new URL('./board.mjs', import.meta.url)));
  const log = open({ cwd, timeout: NETWORK, deadline: Date.now() + TOTAL });
  const now = log.now();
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
  if (log.deleted()) note = `${log.missing()}. Ask the person you work for first.`;
  if (!tip) return '';

  const board = log.read(tip);
  const last = board.events.at(-1)?.id ?? null;
  const seen = log.recall('seen') ?? {};
  const key = session ?? 'none';
  const from = seen[key]?.id;
  const known = from && board.events.some((entry) => entry.id === from);
  const fresh = event === 'SessionStart' || !known;
  const said = fresh ? { text: brief(board, me, now, note), all: true } : update(board, me, from, now, { note, reminded: seen[key]?.reminded });
  // A subagent shares its parent's session, so it must not use up the news meant for the parent.
  if (!input.agent_id) {
    log.remember('seen', recent({ ...seen, [key]: { id: last, at: now, reminded: said.reminded } }));
    // What didn't fit has to stay unread, or nobody would ever see it.
    const unread = log.recall('unread') ?? {};
    const mine = `me:${label(me)}`;
    if (said.all && (fresh || !unread[mine] || unread[mine] === from)) log.remember('unread', { ...unread, [mine]: last });
    else if (!said.all && !unread[mine]) log.remember('unread', { ...unread, [mine]: from });
  }
  const { text } = said;
  if (!text) return '';
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
}

const recent = (seen) => Object.fromEntries(Object.entries(seen).sort(([, a], [, b]) => b.at - a.at).slice(0, 50));

function readInput() {
  const value = JSON.parse(readFileSync(0, 'utf8'));
  return value && typeof value === 'object' ? value : {};
}
