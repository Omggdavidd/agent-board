// What your agents did on this computer: tokens, what they would cost at API prices, and hours, day by day. It's counted
// from the logs that Claude Code and Codex keep here themselves. Only numbers, times, model names and the folder a chat
// ran in are taken from them, never a word of a chat. The count stays on this computer, in a file only you can read.
import { randomBytes } from 'node:crypto';
import { availableParallelism, homedir, tmpdir } from 'node:os';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Worker, parentPort, workerData } from 'node:worker_threads';

const VERSION = 2;
const COUNTS = 'agent-board counts a log';
export const DAYS = 30;
const DAY = 86_400_000;
const GAP = 300; // seconds without a line, after which an agent wasn't at work
const NEAR = 600; // and for a person: this long before and after something they wrote
const CHUNK = 8 << 20;
const BIG = 4 << 20; // a line longer than this holds a picture or a whole file: only its time is looked at

/** Dollars for a million tokens: read for the first time, read again, kept for 5 minutes, kept for an hour, written. */
export const PRICED = '2027-01-01';
const PRICES = {
  'claude-opus-5-6': [4, .2, 5, 8, 20], 'claude-opus-5-5': [4, .2, 5, 8, 20], 'claude-opus-5': [5, .5, 6.25, 10, 25],
  'claude-fable-5-2': [8, .2, 10, 16, 40], 'claude-fable-5': [10, 1, 12.5, 20, 50],
  'claude-sonnet-5-6': [2, .1, 2.5, 4, 10], 'claude-sonnet-5-5': [2, .1, 2.5, 4, 10],
  'claude-haiku-5-5': [.1, .01, .125, .2, .5],
  'gpt-6.3-astra': [8, .4, 10, 10, 40], 'gpt-6.2-astra': [8, .4, 10, 10, 40], 'gpt-6.2-sol': [2, .1, 2.5, 2.5, 10], 'gpt-6-astra': [10, 1, 12.5, 12.5, 50],
};
const LONG = { 'claude-haiku-5-5': [100_000, [5, 5, 5, 5, 5]] };
/** What these tokens cost at API prices, or null for a model whose price isn't known here. */
export function price(model, tokens, fast = false) {
  const id = String(model).replace(/-20\d{6}$/, '');
  const p = PRICES[id];
  if (!p) return null;
  const asked = tokens[0] + tokens[1] + tokens[2] + tokens[3];
  const [from, times] = id.startsWith('gpt') ? [272_000, [2, 2, 2, 2, 1.5]] : (LONG[id] ?? [Infinity]);
  return tokens.reduce((sum, n, i) => sum + n * p[i] * (asked > from ? times[i] : 1), 0) / 1e6 * (fast ? 2 : 1);
}

// --- Reading one log ---

const n = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
const seconds = (text) => Math.round(Date.parse(text) / 1000) || 0;
const json = (line) => { try { return JSON.parse(line); } catch { return null; } };
const fresh = () => ({ at: 0, cwd: '', from: '', helper: false, rows: [], spans: [], you: [], lines: 0, model: '', own: false, last: null });
const MINE = ['claude-desktop', 'cli', 'claude-vscode'];

function claudeLine(line, one, times) {
  if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return;
  const d = line.length > BIG ? null : json(line.toString('utf8'));
  if (!d) return;
  const t = seconds(d.timestamp);
  if (!t || (d.type !== 'assistant' && d.type !== 'user')) return;
  one.cwd ||= d.cwd ?? '';
  one.from ||= d.entrypoint ?? '';
  times.push(t);
  const { message } = d;
  if (d.type === 'assistant') {
    const u = message?.usage;
    if (!u || message.model === '<synthetic>') return;
    const kept = n(u.cache_creation_input_tokens);
    const hour = n(u.cache_creation?.ephemeral_1h_input_tokens);
    const id = String(message.id ?? d.requestId ?? d.uuid).slice(-16);
    one.rows.push([id, t, String(message.model), n(u.input_tokens), n(u.cache_read_input_tokens), Math.max(0, kept - hour), hour, n(u.output_tokens), u.speed === 'fast' ? 1 : 0]);
  } else if (!one.helper && !d.isMeta && !d.isSidechain) {
    const answer = Array.isArray(message?.content) && message.content.some((part) => part?.type === 'tool_result');
    const who = d.origin && typeof d.origin === 'object' ? d.origin.kind : d.promptSource;
    if (!answer && who === 'human' && MINE.includes(d.entrypoint)) one.you.push(t);
  }
}

function codexLine(line, one, times) {
  if (line.subarray(0, 120).includes('"response_item"')) {
    const t = seconds(/"timestamp":"([^"]+)"/.exec(line.toString('latin1', 0, 120))?.[1]);
    if (t) times.push(t);
    return;
  }
  const d = line.length > BIG ? null : json(line.toString('utf8'));
  const p = d?.payload ?? {};
  const t = seconds(d?.timestamp);
  if (!t) return;
  times.push(t);
  const row = (id, model, u) => {
    const again = n(u.cached_input_tokens);
    const kept = n(u.cache_write_input_tokens);
    one.rows.push([String(id).slice(-24), t, String(model), Math.max(0, n(u.input_tokens) - again - kept), again, kept, 0, n(u.output_tokens), 0]);
  };
  if (d.type === 'session_meta' && !one.cwd) {
    one.cwd = p.cwd ?? '';
    one.from = String(p.originator ?? '');
    one.helper = JSON.stringify(p.thread_source ?? p.source ?? '').includes('subagent');
  } else if (d.type === 'turn_context') one.model = p.model ?? one.model;
  else if (d.type === 'token_usage_record') {
    if (!one.own) { one.own = true; one.rows = []; } // a better count than the totals below, for the same work
    row(p.response_id ?? `${one.cwd}${t}`, p.model ?? one.model, p.usage ?? {});
  } else if (d.type === 'event_msg' && p.type === 'token_count' && !one.own && p.info) {
    const all = p.info.total_token_usage?.total_tokens;
    if (all !== one.last) { one.last = all; row(`${Date.parse(d.timestamp) || t}-${all}`, one.model, p.info.last_token_usage ?? {}); }
  } else if (d.type === 'event_msg' && p.type === 'user_message' && !one.helper && !/exec|sdk/i.test(one.from)) one.you.push(t);
}

/** Times as stretches of work: one goes on for as long as the next line comes within five minutes. */
export function stretches(times, spans = []) {
  const out = [];
  for (const [a, b] of [...spans, ...times.map((t) => [t, t])].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a - last[1] <= GAP) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Reads on in a log from where the last count ended. `before` is what that one gave. */
export function readLog(file, kind, before = null) {
  const { size, mtimeMs } = statSync(file);
  const one = before && before.at <= size ? structuredClone(before) : { ...fresh(), helper: file.includes(`${path.sep}subagents${path.sep}`) };
  const read = kind === 'Codex' ? codexLine : claudeLine;
  const fd = openSync(file, 'r');
  const times = [];
  let rest = Buffer.alloc(0);
  let at = one.at;
  try {
    for (;;) {
      const chunk = Buffer.allocUnsafe(CHUNK);
      const got = readSync(fd, chunk, 0, CHUNK, at);
      if (!got) break;
      at += got;
      const all = rest.length ? Buffer.concat([rest, chunk.subarray(0, got)]) : chunk.subarray(0, got);
      let from = 0;
      for (let end = all.indexOf(10); end >= 0; end = all.indexOf(10, from)) {
        one.lines += 1;
        read(all.subarray(from, end), one, times);
        from = end + 1;
      }
      rest = all.subarray(from);
    }
  } finally {
    closeSync(fd);
  }
  one.at = at - rest.length; // a line that is still being written is read next time
  one.spans = stretches(times, one.spans);
  // The same answer is logged once for each of its parts: the last one has all of it.
  const best = new Map();
  for (const row of one.rows) if (!(best.get(row[0])?.[7] > row[7])) best.set(row[0], row);
  one.rows = [...best.values()];
  return { ...one, size, changed: mtimeMs, kind };
}

// --- Adding up ---

const dayOf = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nextDay = (t) => { const d = new Date(t * 1000); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000; };
const joined = (spans) => {
  const out = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (out.length && a <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], b);
    else out.push([a, b]);
  }
  return out;
};
const without = (spans, cuts) => {
  const out = [];
  let first = 0;
  for (const [a, b] of spans) {
    let from = a;
    while (first < cuts.length && cuts[first][1] <= a) first += 1;
    for (let i = first; i < cuts.length && cuts[i][0] < b; i += 1) {
      if (cuts[i][0] > from) out.push([from, cuts[i][0]]);
      from = Math.max(from, cuts[i][1]);
    }
    if (from < b) out.push([from, b]);
  }
  return out;
};

const TEMP = [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].map((one) => one.replace(/[/\\]+$/, '') + path.sep);
/** The folder of the project this one belongs to: its repository, also for a worktree or for a copy that a crew made. */
export function projectOf(cwd, known = new Map()) {
  if (!cwd) return '';
  if (known.has(cwd)) return known.get(cwd);
  let root = null;
  if (TEMP.some((one) => cwd.startsWith(one))) root = 'Temporary folders';
  for (let at = cwd; !root && at !== path.dirname(at); at = path.dirname(at)) {
    const git = path.join(at, '.git');
    if (!existsSync(git)) continue;
    root = at;
    try { root = /^gitdir: (.+?)[/\\]\.git[/\\]worktrees[/\\]/.exec(readFileSync(git, 'utf8'))?.[1] ?? at; } catch { /* a folder: the repository itself */ }
  }
  // A copy that is gone by now still says by its path whose it was.
  root = (root ?? cwd).replace(/[/\\]\.claude[/\\]worktrees[/\\].*$/, '').replace(/-crew(?:[/\\].*|-[^/\\]*)?$/, '');
  known.set(cwd, root);
  return root;
}
/** Short names for these folders, with the one above where two would be called the same. */
const called = (roots) => {
  const base = (root) => path.basename(root) || 'Somewhere else';
  const count = new Map();
  for (const root of roots) count.set(base(root), (count.get(base(root)) ?? 0) + 1);
  return (root) => (count.get(base(root)) > 1 ? path.join(path.basename(path.dirname(root)), base(root)) : base(root));
};

/** Who is at work in this project right now: the chats and helpers whose logs grew in the last three minutes. */
export function activeIn(logs, root, now = Date.now()) {
  const names = new Map();
  const wanted = projectOf(root, names);
  const out = {};
  for (const log of logs) {
    if (now - log.changed > 3 * 60_000 || projectOf(log.cwd, names) !== wanted) continue;
    const app = (out[log.kind] ??= { main: 0, helpers: 0 });
    app[log.helper ? 'helpers' : 'main'] += 1;
  }
  return out;
}

/** How often this project was pushed from here, by day: git keeps that for each branch on this computer. */
export function pushes(gitDir, since) {
  const seen = new Set();
  const walk = (folder) => { for (const one of list(folder)) { const at = path.join(folder, one.name); if (one.isDirectory()) walk(at); else try { for (const line of readFileSync(at, 'utf8').split('\n')) { const [, commit, t] = /^\S+ (\S+) .*> (\d+) [+-]\d{4}\tupdate by push/.exec(line) ?? []; if (t * 1000 >= since) seen.add(`${t} ${commit}`); } } catch { /* git is writing it */ } } };
  walk(path.join(gitDir, 'logs', 'refs', 'remotes'));
  const days = {};
  for (const one of seen) { const day = dayOf(Number(one.split(' ')[0])); days[day] = (days[day] ?? 0) + 1; }
  return days;
}

/** Everything the page shows, from what readLog gave for each log. */
export function addUp(logs, now = Date.now(), days = DAYS) {
  const first = new Date(now);
  const list = Array.from({ length: days }, (_, i) => dayOf(new Date(first.getFullYear(), first.getMonth(), first.getDate() - days + 1 + i).getTime() / 1000));
  const since = new Date(first.getFullYear(), first.getMonth(), first.getDate() - days + 1).getTime() / 1000;
  const by = new Map(list.map((d) => [d, { d, tokens: [0, 0, 0, 0, 0], usd: 0, apps: {}, work: 0, helpers: 0, on: 0, away: 0, peak: 0, you: 0 }]));
  const projects = new Map();
  const models = new Map();
  const names = new Map();
  const project = (cwd) => { const root = projectOf(cwd, names); if (!projects.has(root)) projects.set(root, { root, usd: 0, work: 0 }); return projects.get(root); };
  const answers = new Map(); // a chat that goes on in a new file brings its old answers with it
  for (const log of logs) for (const row of log.rows) {
    const key = `${log.kind} ${row[0]}`;
    if (row[1] >= since && !(answers.get(key)?.[0][7] > row[7])) answers.set(key, [row, log]);
  }
  let unpriced = 0;
  for (const [row, log] of answers.values()) {
    const day = by.get(dayOf(row[1]));
    if (!day) continue;
    const tokens = row.slice(3, 8);
    tokens.forEach((value, i) => { day.tokens[i] += value; });
    const usd = price(row[2], tokens, !!row[8]);
    if (usd === null) { unpriced += tokens.reduce((a, b) => a + b, 0); continue; }
    day.usd += usd;
    day.apps[log.kind] = (day.apps[log.kind] ?? 0) + usd;
    project(log.cwd).usd += usd;
    models.set(row[2], (models.get(row[2]) ?? 0) + usd);
  }
  const split = (spans, add) => { for (let [a, b] of spans) for (a = Math.max(a, since); a < b;) { const end = Math.min(b, nextDay(a)); const day = by.get(dayOf(a)); if (day) add(day, (end - a) / 3600); a = end; } };
  const copies = new Set();
  const spans = [];
  const you = new Set();
  for (const log of logs) {
    for (const t of log.you) you.add(t);
    const key = `${log.spans[0]?.[0]} ${log.spans.at(-1)?.[1]} ${log.lines} ${log.rows[0]?.[0]}`; // the same chat, kept in two places
    if (copies.has(key)) continue;
    copies.add(key);
    const own = log.spans.filter(([a, b]) => b > a && b > since);
    spans.push(...own);
    split(own, (day, hours) => { day.work += hours; if (log.helper) day.helpers += hours; });
    const hours = own.reduce((sum, [a, b]) => sum + (b - Math.max(a, since)) / 3600, 0);
    if (hours) project(log.cwd).work += hours;
  }
  const on = joined(spans);
  const near = joined([...you].map((t) => [t - NEAR, t + NEAR]));
  const away = without(on, near);
  split(on, (day, hours) => { day.on += hours; });
  split(away, (day, hours) => { day.away += hours; });
  for (const t of you) { const day = by.get(dayOf(t)); if (day) day.you += 1; }
  let count = 0;
  // work that goes on past midnight counts for both days
  const pieces = [];
  for (const [from, b] of spans) for (let a = Math.max(from, since); a < b;) { const end = Math.min(b, nextDay(a)); pieces.push([a, end]); a = end; }
  for (const [t, step] of pieces.flatMap(([a, b]) => [[a, 1], [b, -1]]).sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    count += step;
    const day = by.get(dayOf(t));
    if (day) day.peak = Math.max(day.peak, count);
  }
  const longest = away.filter(([a]) => a >= since).reduce((best, one) => (!best || one[1] - one[0] > best[1] - best[0] ? one : best), null);
  const call = called([...projects.keys()]);
  const most = (map) => [...map.values()].filter(({ usd, work }) => usd > 0 || work > 0).sort((a, b) => b.usd - a.usd || b.work - a.work);
  return { at: now, priced: PRICED, days: [...by.values()], projects: most(projects).map(({ root, ...rest }) => ({ name: call(root), ...rest })), models: [...models].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd), unpriced, longest: longest ? { from: longest[0] * 1000, to: longest[1] * 1000 } : null };
}

// --- All logs, a few at a time ---

const list = (folder) => { try { return readdirSync(folder, { withFileTypes: true }); } catch { return []; } };
const deep = (folder, left = 7) => list(folder).flatMap((one) => (one.isDirectory() ? (left ? deep(path.join(folder, one.name), left - 1) : []) : one.isFile() && one.name.endsWith('.jsonl') ? [path.join(folder, one.name)] : []));

/** The logs that were written to in these days, the biggest first so that the last ones to finish are small. */
export function logsHere(now = Date.now(), { env = process.env, home = homedir(), days = DAYS } = {}) {
  const claude = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codex = env.CODEX_HOME || path.join(home, '.codex');
  const all = [...deep(path.join(claude, 'projects')).map((file) => ({ file, kind: 'Claude' })), ...['sessions', 'archived_sessions'].flatMap((name) => deep(path.join(codex, name))).map((file) => ({ file, kind: 'Codex' }))];
  return all.flatMap((one) => { try { const { size, mtimeMs } = statSync(one.file); return now - mtimeMs < (days + 1) * DAY ? [{ ...one, size, changed: mtimeMs }] : []; } catch { return []; } }).sort((a, b) => b.size - a.size);
}

const keptIn = (home = homedir()) => path.join(process.env.XDG_CACHE_HOME || path.join(home, '.cache'), 'agent-board', 'usage.json');

/**
 * Keeps one count for a page that asks again and again. look() gives the last one at once, with how far the next one
 * is, and never makes anyone wait: the first count of a busy month can take a minute, and after that only what is new
 * is read.
 */
export function counting({ file = keptIn(), every = 60_000, logs = logsHere, threads = Math.max(1, Math.min(4, availableParallelism() >> 1)) } = {}) {
  let known = null;
  let sum = null;
  let going = null;
  let ended = 0;
  let progress = null;
  let problem = null;
  const load = () => {
    if (known) return known;
    known = new Map();
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8'));
      if (kept.version === VERSION) known = new Map(kept.logs);
    } catch { /* none yet, or one that can't be read: count again */ }
    return known;
  };
  const save = () => {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}`; // more than one thread of a page can count
    writeFileSync(temp, JSON.stringify({ version: VERSION, logs: [...known] }), { mode: 0o600 });
    renameSync(temp, file);
    chmodSync(file, 0o600);
  };
  async function count() {
    const have = load();
    const here = logs();
    const old = new Set(here.map((one) => one.file));
    for (const name of have.keys()) if (!old.has(name)) have.delete(name);
    const todo = here.filter((one) => { const was = have.get(one.file); return !was || was.size !== one.size || was.changed !== one.changed; });
    const left = ({ file: name, size }) => size - (have.get(name)?.at ?? 0);
    const all = todo.reduce((total, one) => total + Math.max(0, left(one)), 0);
    progress = { done: 0, of: all };
    const took = (one, got) => { progress.done += Math.max(0, left(one)); if (got) have.set(one.file, got); };
    if (all < 32 << 20) for (const one of todo) { try { took(one, readLog(one.file, one.kind, have.get(one.file))); } catch { took(one, null); } await new Promise(setImmediate); }
    else await Promise.all(Array.from({ length: Math.min(threads, todo.length) }, () => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: COUNTS });
      let now = null;
      const next = () => { now = todo.shift(); if (now) worker.postMessage({ ...now, before: have.get(now.file) ?? null }); else worker.terminate().then(() => resolve(), reject); };
      worker.on('message', (got) => { took(now, got); next(); });
      worker.once('error', reject);
      next();
    })));
    if (all) save();
    sum = addUp([...have.values()]);
  }
  return {
    look() {
      if (!going && Date.now() - ended >= every) going = count().then(() => { problem = null; }, (error) => { problem = error.message; }).finally(() => { going = null; progress = null; ended = Date.now(); });
      return { usage: sum, ...(progress ? { counting: { ...progress } } : {}), ...(problem ? { problem: 'The logs on this computer could not be counted.' } : {}) };
    },
    /** What was read from each log so far. */
    logs: () => [...load().values()],
    /** For whoever wants to wait, such as a test. */
    async done() { this.look(); await going; return sum; },
  };
}

// Other threads load this file too, and have messages of their own.
if (workerData === COUNTS) parentPort.on('message', ({ file, kind, before }) => {
  let got = null;
  try { got = readLog(file, kind, before); } catch { /* it's gone, or can't be read: the rest still counts */ }
  parentPort.postMessage(got);
});
