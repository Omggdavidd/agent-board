// Who started an agent. Agents start helpers, and a helper is no one else: it can't check what its starter did. Some
// apps give a helper the same session, and then there is nothing to ask. Others give it one of its own, and keep
// somewhere on this computer who started it. This looks there. It reads ids, and nothing else of what it finds.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const STEPS = 12; // one that was started by one that was started by one...
const KEEP = 300;
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length < 1000 && !/[\u0000-\u001f]/.test(value) && !value.startsWith('-');
const isFile = (value) => isId(value) && /^[\w.-]+$/.test(value) && !value.startsWith('.'); // it becomes a part of a path
const list = (folder) => { try { return readdirSync(folder); } catch { return []; } };
const inHome = (env, own, name) => env[own] || path.join(env.HOME || homedir(), name);

/** By app, who started this session: { from }, with null for nobody. And null when it is a helper and nobody says whose. */
const KEPT = {
  // Each helper has a small file in the folder of the session that started it.
  Grok(id, env) {
    const root = path.join(inHome(env, 'GROK_HOME', '.grok'), 'sessions');
    for (const project of list(root)) {
      for (const session of list(path.join(root, project))) {
        const file = path.join(root, project, session, 'subagents', id, 'meta.json');
        if (session !== id && existsSync(file)) return { from: session };
      }
    }
    return { from: null };
  },
  Antigravity(id, env) {
    for (const name of ['antigravity-cli', 'antigravity']) {
      const root = path.join(env.HOME || homedir(), '.gemini', name, 'brain');
      for (const session of list(root)) if (session !== id && existsSync(path.join(root, session, '.system_generated', 'subagents', `${id}.json`))) return { from: session };
    }
    return { from: null };
  },
  // A helper has no folder. The log of the session that started it names it with each command it runs, this one too.
  Copilot(id, env) {
    const root = path.join(inHome(env, 'COPILOT_HOME', '.copilot'), 'session-state');
    if (!existsSync(root) || existsSync(path.join(root, id))) return { from: null };
    const logs = list(root).map((session) => ({ session, file: path.join(root, session, 'events.jsonl') }));
    const at = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };
    const lately = logs.map((one) => ({ ...one, at: at(one.file) })).filter((one) => one.at).sort((a, b) => b.at - a.at).slice(0, 20);
    const found = lately.find(({ file }) => { try { return readFileSync(file, 'utf8').includes(`"ownerNativeSessionId":"${id}"`); } catch { return false; } });
    return found ? { from: found.session } : null;
  },
};

/** T3 Code's own command: on the PATH, where its desktop app puts it, or the very program that runs this chat. */
export function command(env = process.env, parents = []) {
  const home = env.HOME || homedir();
  const folders = [...(env.PATH ?? '').split(path.delimiter), path.join(home, '.local/bin'), path.join(home, 'bin'), path.join(env.T3CODE_HOME || path.join(home, '.t3'), 'bin')];
  const runs = (one) => { try { accessSync(one, constants.X_OK); return path.isAbsolute(one); } catch { return false; } };
  const found = [env.T3CODE_CLI_PATH ?? '', ...folders.map((one) => path.join(one, 't3'))].find(runs);
  if (found) return found;
  for (const one of parents) if (path.basename(one) === 't3' && runs(one)) return one;
  return null;
}

/** What T3 Code says about one of its chats. All the chat's messages, as the first one says who sent it. */
function fromT3(bin, chat, env) {
  const done = spawnSync(bin, ['thread', 'show', '--json', '--messages', '1000000', chat], { encoding: 'utf8', timeout: 15_000, maxBuffer: 1 << 28, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  if (done.status !== 0) return null;
  try {
    const { thread: about, messages } = JSON.parse(done.stdout);
    if (about?.threadId !== chat) return null;
    const first = Array.isArray(messages) ? messages.find((one) => one?.role === 'user') : null;
    const from = [about.parentThreadId, about.delegatedFrom?.threadId, first?.senderThreadId].find(isId) ?? null;
    return { from: from === chat ? null : from };
  } catch { return null; }
}

/**
 * The one at the top: who started the one that started this. `known` is what was found before, since who started a
 * session never changes. Gives { top, known }, with `top` null when nobody could say.
 */
export function topOf(id, known, ask) {
  const all = Object.fromEntries(Object.entries(known ?? {}).filter(([key, value]) => isId(key) && (value === '' || isId(value))).slice(-KEEP));
  const seen = new Set();
  let at = id;
  while (isId(at) && !seen.has(at) && seen.size < STEPS) {
    seen.add(at);
    if (!Object.hasOwn(all, at)) {
      const said = ask(at);
      if (!said) return { top: null, known: all };
      all[at] = said.from ?? '';
    }
    if (!all[at]) return { top: at, known: all };
    at = all[at];
  }
  return { top: null, known: all };
}

/**
 * The session at the top of this one: { place, top }, or null where a helper has its starter's own session and there is
 * nothing to look for. In T3 Code one chat can start another in any app, so there the chats count, not the sessions.
 */
export function starter(log, { app, id, env = process.env, parents = [] }) {
  const chat = env.T3CODE_THREAD_ID?.trim();
  if (isId(chat)) {
    let bin;
    const was = log.recall('starters') ?? {};
    const slow = log.recall('t3-slow') ?? {}; // { chat, at }
    const ask = (one) => {
      // When it hangs, each thing written here would hang with it.
      if (slow.chat === one && Math.abs(Date.now() - slow.at) < 60_000) return null;
      const from = Date.now();
      const said = (bin ??= command(env, parents) ?? '') && fromT3(bin, one, env);
      if (!said && Date.now() - from > 5_000) log.remember('t3-slow', { chat: one, at: Date.now() });
      return said;
    };
    const { top, known } = topOf(chat, was, ask);
    if (Object.keys(known).some((key) => known[key] !== was[key])) log.remember('starters', known);
    return { place: 'T3 Code', top };
  }
  if (!Object.hasOwn(KEPT, app)) return null;
  return { place: app, top: topOf(id, {}, (one) => (isFile(one) ? KEPT[app](one, env) : null)).top };
}
