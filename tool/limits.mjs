// How much of each agent app's own limit is used, and when it starts anew. Codex writes it in its logs. Claude Code and
// Grok say it themselves when asked: a fixed command, without a model, so it costs no tokens. No login, key or private
// address is read or called here. What an app doesn't say isn't guessed.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { here } from './crew.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TAIL = 1 << 20;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const percent = (value) => (Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null);

/**
 * One limit, with what follows from it: what is left, and whether it lasts until it resets at the pace so far. `own` is
 * the name of the model when it's a limit of that one only: the app still works with the others.
 */
export function limit({ name, used, resets, lasts, own = null }, now, seen = now) {
  const one = { name, left: used >= 100 ? 0 : Math.max(1, Math.round(100 - used)), resets: resets ?? null, out: null, fine: null, own };
  if (resets ? resets <= now : lasts && now - seen >= lasts) return { ...one, left: 100, resets: null, anew: true }; // it was reset since this was seen
  const gone = resets && lasts ? seen - (resets - lasts) : 0;
  // Before a twentieth of it has passed, or without any use, a pace says nothing. Nor does one from long ago.
  if (one.left > 0 && used > 0 && gone >= lasts / 20 && now - seen <= Math.max(HOUR, lasts / 40)) {
    const empty = seen + (100 - used) * gone / used;
    if (empty >= resets) one.fine = true;
    else if (empty > now) Object.assign(one, { fine: false, out: Math.round(empty) });
  }
  return one;
}

const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
export const named = (minutes) => { const hours = Math.max(1, Math.round(minutes / 60)); return hours === 168 ? 'Week' : hours % 24 === 0 ? some(hours / 24, 'day') : some(hours, 'hour'); };
/** The last thing Codex wrote down about its limits, in the end of a log. */
export function codexSaid(text, now = Date.now()) {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].includes('"rate_limits"')) continue;
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; } // the first line of an end is cut off
    const said = d?.payload?.rate_limits;
    const at = Date.parse(d?.timestamp);
    if (!said || !at || (said.limit_id && said.limit_id !== 'codex')) continue; // a model with a limit of its own
    const limits = [said.primary, said.secondary].filter((one) => one && percent(one.used_percent) !== null && one.window_minutes > 0)
      .map((one) => limit({ name: named(one.window_minutes), used: percent(one.used_percent), resets: one.resets_at * 1000 || null, lasts: one.window_minutes * MINUTE }, now, at));
    if (limits.length) return { app: 'Codex', at, limits };
  }
  return null;
}
function codex(now, root = path.join(process.env.CODEX_HOME || path.join(homedir(), '.codex'), 'sessions')) {
  // A chat that goes on writes in the log of the day it began, so the day in the folder's name says little.
  const files = [];
  const look = (dir, deep) => {
    let all = [];
    try { all = readdirSync(dir, { withFileTypes: true }); } catch { /* none, or not ours to read */ }
    for (const one of all) {
      const at = path.join(dir, one.name);
      if (one.isDirectory() && deep) look(at, deep - 1);
      else if (one.isFile() && one.name.endsWith('.jsonl')) try { files.push([statSync(at).mtimeMs, at]); } catch { /* gone */ }
    }
  };
  look(root, 3);
  let best = null;
  for (const [, file] of files.sort((a, b) => b[0] - a[0]).slice(0, 12)) {
    try {
      const fd = openSync(file, 'r');
      try {
        const { size } = fstatSync(fd);
        const end = Buffer.alloc(Math.min(TAIL, size));
        readSync(fd, end, 0, end.length, size - end.length);
        const said = codexSaid(end.toString('utf8'), now);
        if (said && said.at > (best?.at ?? 0)) best = said;
      } finally { closeSync(fd); }
    } catch { /* gone, or not ours to read */ }
  }
  return best ?? { app: 'Codex', problem: 'Nothing yet. It shows up after the next chat with Codex.' };
}

/** "Jan 6 at 7am" or "3:59pm", on this computer's clock, as the next such moment. */
export function momentOf(text, now = Date.now()) {
  const got = /^(?:([A-Za-z]{3})[a-z]* (\d{1,2})(?:, (\d{4}))?(?:,? at)? )?(\d{1,2})(?::(\d\d))?\s?([ap])m$/i.exec(text.trim());
  if (!got) return null;
  const [, month, day, year, h, min = '0', half] = got;
  const today = new Date(now);
  const at = (y, m, d) => new Date(y, m, d, Number(h) % 12 + (half.toLowerCase() === 'p' ? 12 : 0), Number(min)).getTime();
  if (!month) {
    const here = [today.getFullYear(), today.getMonth(), today.getDate()];
    return at(...here) > now ? at(...here) : at(here[0], here[1], here[2] + 1);
  }
  const which = MONTHS.indexOf(month.toLowerCase());
  if (which < 0) return null;
  const then = at(Number(year ?? today.getFullYear()), which, Number(day));
  return !year && then < now - 180 * DAY ? at(today.getFullYear() + 1, which, Number(day)) : then; // it's December, and it says January
}
/** One zone can have two names, such as Asia/Kolkata and Asia/Calcutta. */
const sameZone = (...zones) => { const [a, b] = zones.map((zone) => { try { return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone; } catch { return zone; } }); return a === b; };
/** What Claude Code answers to /usage. `seen` is when it did: "7am" is the first one after that. */
export function claudeSaid(text, now = Date.now(), seen = now, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const limits = [];
  for (const line of text.split('\n')) {
    const got = /^Current (session|week)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used(?:.*?resets ([^(]+?)(?: \(([^)]+)\))?)?\s*$/.exec(line.trim());
    if (!got) continue;
    const [, span, model, used, when, where] = got;
    const own = model && model !== 'all models' ? model.slice(0, 30) : null;
    if (own && !Number(used)) continue; // a model with a limit of its own that nobody used
    const lasts = span === 'week' ? 7 * DAY : 5 * HOUR;
    const resets = when && (!where || sameZone(where, zone)) ? momentOf(when, seen) : null;
    limits.push(limit({ name: `${span === 'week' ? 'Week' : '5 hours'}${own ? `, ${own}` : ''}`, own, used: percent(Number(used)), resets: resets && resets <= seen + lasts + HOUR ? resets : null, lasts }, now, seen));
  }
  return limits.length ? { app: 'Claude', at: seen, limits } : { app: 'Claude', problem: 'Claude Code did not say. Type /usage in it.' };
}
/** What `grok usage --json` prints. */
export function grokSaid(text, now = Date.now(), seen = now) {
  let d = null;
  try { d = JSON.parse(text); } catch { /* it said no in words */ }
  const used = percent(d?.usedPercent ?? NaN);
  if (d?.status !== 'ok' || used === null) return { app: 'Grok', problem: 'Grok only says it inside the app for now. Type /usage in it.' };
  const week = d.period === 'weekly';
  const resets = Date.parse(d.resetsAt) || null;
  const from = new Date(resets ?? seen); // a month has 28 to 31 days: it began on the same day of the one before
  const began = Math.min(new Date(from).setMonth(from.getMonth() - 1), new Date(from.getFullYear(), from.getMonth(), 0, from.getHours(), from.getMinutes()).getTime());
  return { app: 'Grok', at: seen, limits: [limit({ name: week ? 'Week' : 'Month', used, resets, lasts: week ? 7 * DAY : from - began }, now, seen)] };
}

/** What runs now: none of it may outlive the page. */
const running = new Set();
/** In a group of its own where this hears that the page ends. A thread never does: there it ends with the group of the page. */
const GROUP = isMainThread && process.platform !== 'win32';
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const endAll = () => { for (const child of running) end(child); };
const onSignal = (signal) => { endAll(); unwatch(); process.kill(process.pid, signal); };
const watch = () => { process.on('exit', endAll); for (const one of SIGNALS) process.on(one, onSignal); };
const unwatch = () => { process.off('exit', endAll); for (const one of SIGNALS) process.off(one, onSignal); };
/** The app, and whatever it started itself. */
function end(child) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else if (GROUP) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch { /* it's gone */ }
}
/**
 * Runs one of the fixed commands below in an empty folder of our own, so that no project's settings or hooks come
 * along. Gives what it printed, null when it took too long, or undefined when it couldn't start.
 */
export function run(bin, args, ms) {
  return new Promise((resolve) => {
    const dir = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), '.cache'), 'agent-board', 'empty');
    let child;
    if (!running.size) watch(); // before it starts: a stop in between would leave it running
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      child = spawn(bin, args, { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: GROUP });
    } catch { if (!running.size) unwatch(); return resolve(undefined); }
    running.add(child);
    let out = '';
    const settle = (value) => { clearTimeout(timer); running.delete(child); if (!running.size) unwatch(); resolve(value); };
    // It ends here, also when something it started still holds on to what it prints to.
    const timer = setTimeout(() => { end(child); child.stdout.destroy(); settle(null); }, ms);
    child.stdout.setEncoding('utf8').on('data', (part) => { if (out.length < 100_000) out += part; });
    child.once('error', () => settle(undefined));
    child.once('close', () => settle(out));
  });
}
/** On Windows only a real program can be started like this, and there may be no sh to ask. */
const there = process.platform !== 'win32' ? here : (bin) => (process.env.PATH ?? '').split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, `${bin}.exe`)));

/**
 * The oldest Claude Code this was tried with. One from before 2.1.101 could tidy away old chats when it was started
 * without the person's own settings, and one that doesn't know /usage here would take it for a question.
 */
const TRIED = [2, 1, 346];
const since = (text) => { const got = /(\d+)\.(\d+)\.(\d+)/.exec(text ?? '')?.slice(1).map(Number); const at = got?.findIndex((n, i) => n !== TRIED[i]); return Boolean(got) && (at < 0 || got[at] > TRIED[at]); };
const LATE = 'It took too long to answer. The page asks again in a few minutes.';
const before = new Map();
/** What an app said last still holds when it doesn't answer this time. It's worked out again, as time went on. */
const keep = (known, app, text, read, now) => {
  const got = text === null ? { app, problem: LATE } : text === undefined ? { app, problem: `${app} could not be started from here. Type /usage in it.` } : read(text, now);
  if (got.limits) known.set(app, { text, at: now });
  const last = known.get(app);
  return got.limits || !last ? got : read(last.text, now, last.at);
};
async function claude(ask, known, now) {
  const version = await ask('claude', ['--version'], 15_000);
  if (typeof version !== 'string') return keep(known, 'Claude', version, claudeSaid, now()); // it didn't say, which is not the same as old
  if (!since(version)) return { app: 'Claude', problem: `Claude Code ${TRIED.join('.')} or newer says it here. Type /usage in it.` };
  // The model that doesn't exist: if /usage were ever taken for a question, that would fail at once and cost nothing.
  const text = await ask('claude', ['-p', '/usage', '--model', 'none', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project'], 60_000);
  return keep(known, 'Claude', text, claudeSaid, now());
}

/** Each can be asked by itself, so that a slow one doesn't hold up the rest. */
export const ASKED = ['claude', 'codex', 'grok', 'copilot', 'agy'];
/** What the apps that are here say, or `only` one of them. `has`, `ask` and `known` are for tests. */
export async function limits({ only = null, has = there, ask = run, now = Date.now, logs, known = before } = {}) {
  const on = (bin) => (!only || only === bin) && has(bin);
  const apps = await Promise.all([
    on('claude') && claude(ask, known, now),
    on('codex') && codex(now(), logs),
    on('grok') && ask('grok', ['usage', '--json'], 15_000).then((text) => keep(known, 'Grok', text, grokSaid, now())),
    on('copilot') && { app: 'Copilot', problem: 'Copilot only says it inside the app. Type /usage in it.' },
    on('agy') && { app: 'Antigravity', problem: "Antigravity doesn't say it in a way we can read." },
  ]);
  return { at: now(), apps: apps.filter(Boolean) };
}
