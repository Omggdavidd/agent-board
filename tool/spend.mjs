// How many tokens a piece of work took, by what the agent apps keep on this computer themselves. Only counts are taken
// from those files, and only counts go to the board. Nothing here may ever stop an entry: no count is fine, no entry isn't.
import { closeSync, existsSync, fstatSync, linkSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { LIMITS, answers, same, samePerson } from './rules.mjs';
import { asker, short } from './who.mjs';

const CHUNK = 4 << 20;
const DAY = 86_400_000;
const FRESH = 10 * 60_000;
const OFF = 'agentboard.tokens';

const home = (...parts) => path.join(homedir(), ...parts);
const under = (name, ...parts) => (process.env[name] ? path.resolve(process.env[name]) : home(...parts));
const list = (folder) => {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
};
const folders = (folder) => list(folder).filter((one) => one.isDirectory()).map((one) => path.join(folder, one.name));
const files = (folder, end) => list(folder).filter((one) => one.isFile() && one.name.endsWith(end)).map((one) => path.join(folder, one.name));
const deep = (folder, end, most = 6) => [...files(folder, end), ...(most ? folders(folder).flatMap((one) => deep(one, end, most - 1)) : [])];
const first = (all) => all.find((file) => existsSync(file)) ?? null;
/** An id comes from the environment and becomes part of a path. */
const plain = (id) => typeof id === 'string' && /^[\w.-]{1,200}$/.test(id) && !id.includes('..');

const n = (value) => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);
/** What was read for the first time, what was read again from the cache, and what was written, with the thinking in it. */
const count = (all, cached, out) => [Math.max(0, n(all) - n(cached)), n(cached), n(out)];
const plus = (one, other) => one.map((value, i) => value + other[i]);
const less = (one, other) => one.map((value, i) => Math.max(0, value - other[i]));
const NONE = [0, 0, 0];
const some = (used) => used.some(Boolean);

/** Reads the whole lines after `from` that hold the word, and says how far it got. These files can be a gigabyte. */
function lines(file, from, word, each) {
  const fd = openSync(file, 'r');
  try {
    const { size } = fstatSync(fd);
    if (size <= from) return size; // rewritten shorter: what is new in it can't be told
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size - from));
    let parts = [];
    let done = from;
    for (let at = from; at < size; ) {
      const got = readSync(fd, chunk, 0, Math.min(chunk.length, size - at), at);
      if (!got) break;
      const now = chunk.subarray(0, got);
      let start = 0;
      for (let end = now.indexOf(10); end !== -1; end = now.indexOf(10, start)) {
        const line = parts.length ? Buffer.concat([...parts, now.subarray(start, end)]) : now.subarray(start, end);
        parts = [];
        start = end + 1;
        done = at + start;
        if (line.includes(word)) take(line, each);
      }
      if (start < got) parts.push(Buffer.from(now.subarray(start)));
      at += got;
    }
    return done;
  } finally {
    closeSync(fd);
  }
}
function take(line, each) {
  let entry;
  try {
    entry = JSON.parse(line.toString('utf8'));
  } catch {
    return; // the first one may have lost its start
  }
  try {
    if (entry && typeof entry === 'object') each(entry);
  } catch { /* One odd line is not worth the rest. */ }
}

/** The last running total in a file, found from its end. */
function lastTotal(file, app) {
  const { size } = statSync(file);
  for (let back = 1 << 18; ; back *= 8) {
    let total = null;
    lines(file, Math.max(0, size - back), app.word, (entry) => {
      total = app.used(entry)?.used ?? total;
    });
    if (total || back >= size) return total ?? NONE;
  }
}

const day = (at) => {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0'));
};
/** These ids start with the time they were made at. */
const madeAt = (id) => Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16) || 0;
const codexHome = () => path.join(under('CODEX_HOME', '.codex'), 'sessions');
const codexDays = (from, to) => {
  const all = new Set();
  for (let at = from - DAY; at <= to + DAY && all.size < 60; at += DAY) all.add(path.join(codexHome(), ...day(at)));
  return [...all];
};
const nameId = (file) => path.basename(file, '.jsonl').slice(-36);

/** An app's own subagents each have a file of their own. One that writes on the board itself is counted there. */
function codexKids(id, mark, own) {
  const family = new Set([id]);
  const found = [];
  for (const file of codexDays(madeAt(id), Date.now()).flatMap((folder) => files(folder, '.jsonl')).sort((a, b) => madeAt(nameId(a)) - madeAt(nameId(b)))) {
    const kid = nameId(file);
    if (kid === id || madeAt(kid) < madeAt(id) || statSync(file).mtimeMs < mark.looked - 2000) continue;
    const fd = openSync(file, 'r');
    let start;
    try {
      const top = Buffer.alloc(1 << 16);
      start = top.subarray(0, readSync(fd, top, 0, top.length, 0)).toString('utf8');
    } finally {
      closeSync(fd);
    }
    if (!family.has(/"parent_thread_id":\s*"([\w-]+)"/.exec(start)?.[1])) continue;
    family.add(kid);
    if (!own(kid)) found.push(file);
  }
  return found;
}

/**
 * Apps that add a line for each step. `used` takes the count out of a line; `key` tells a step written twice from two
 * steps, and `sum` says that each line holds the total so far. `late` is for what isn't there yet when a command runs:
 * Codex writes a step's count after the step, Grok writes only when its whole turn is over.
 */
const LINES = {
  claude: {
    find: (id) => first(folders(path.join(under('CLAUDE_CONFIG_DIR', '.claude'), 'projects')).map((folder) => path.join(folder, `${id}.jsonl`))),
    kids: (id, main) => deep(path.join(path.dirname(main), id, 'subagents'), '.jsonl', 3),
    word: '"usage"',
    used: ({ type, message: { id, usage } = {} }) => (type === 'assistant' && usage ? { key: id, used: [n(usage.input_tokens) + n(usage.cache_creation_input_tokens), n(usage.cache_read_input_tokens), n(usage.output_tokens)] } : null),
  },
  codex: {
    find: (id) => first(codexDays(madeAt(id), madeAt(id)).flatMap((folder) => files(folder, `${id}.jsonl`))) ?? first(deep(codexHome(), `${id}.jsonl`, 3)),
    kids: (id, _main, mark, own) => codexKids(id, mark, own),
    word: '"total_token_usage"',
    sum: true,
    late: 'step',
    used: ({ payload }) => {
      const total = payload?.info?.total_token_usage;
      const step = payload?.info?.last_token_usage;
      return total ? { used: count(total.input_tokens, total.cached_input_tokens, total.output_tokens), step: step && count(step.input_tokens, step.cached_input_tokens, step.output_tokens) } : null;
    },
  },
  copilot: {
    find: (id) => first([path.join(under('COPILOT_HOME', '.copilot'), 'session-state', id, 'events.jsonl')]),
    word: '"session.usage_record"',
    used: ({ type, id, data }) => (type === 'session.usage_record' && data?.usage ? { key: id, used: count(data.usage.inputTokens, data.usage.cacheReadTokens, data.usage.outputTokens) } : null),
  },
  grok: {
    find: (id) => first(folders(path.join(under('GROK_HOME', '.grok'), 'sessions')).map((folder) => path.join(folder, id, 'updates.jsonl'))),
    word: '"turn_completed"',
    late: 'turn',
    used: ({ params }) => {
      const { sessionUpdate, prompt_id: key, usage } = params?.update ?? {};
      return sessionUpdate === 'turn_completed' && usage ? { key, used: count(usage.inputTokens, usage.cachedReadTokens, usage.outputTokens) } : null;
    },
  },
  // From here on these go by what is known about each app's files. Nobody has run the board in them yet.
  pi: {
    find: (id) => first([process.env.PI_SESSION_FILE, ...folders(under('PI_AGENT_DIR', '.pi', 'agent', 'sessions')).flatMap((folder) => files(folder, `${id}.jsonl`))].filter(Boolean)),
    word: '"usage"',
    used: ({ id, usage, message }) => {
      const it = usage ?? message?.usage;
      return it ? { key: id, used: [n(it.input) + n(it.cacheWrite), n(it.cacheRead), n(it.output)] } : null;
    },
  },
  qwen: {
    find: (id) => first(folders(path.join(under('QWEN_DATA_DIR', '.qwen'), 'projects')).map((folder) => path.join(folder, 'chats', `${id}.jsonl`))),
    word: '"usageMetadata"',
    used: ({ type, uuid, usageMetadata: it }) => {
      if (type !== 'assistant' || !it) return null;
      // Some providers count the thinking in what was written, and some beside it. The total tells which.
      const out = n(it.candidatesTokenCount) + n(it.thoughtsTokenCount);
      return { key: uuid, used: count(it.promptTokenCount, it.cachedContentTokenCount, it.totalTokenCount ? Math.min(out, Math.max(n(it.candidatesTokenCount), n(it.totalTokenCount) - n(it.promptTokenCount))) : out) };
    },
  },
  kimi: {
    all: () => ['.kimi', '.kimi-code'].flatMap((name) => deep(home(name, 'sessions'), 'wire.jsonl', 4)),
    word: 'sage"',
    used: ({ type, usageScope, usage, message }) => {
      if (type === 'usage.record' && usageScope === 'turn' && usage) return { used: [n(usage.inputOther) + n(usage.inputCacheCreation), n(usage.inputCacheRead), n(usage.output)] };
      const it = message?.payload?.token_usage;
      return it ? { key: message.payload.message_id, used: [n(it.input_other) + n(it.input_cache_creation), n(it.input_cache_read), n(it.output)] } : null;
    },
  },
};

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const add = (all) => all.reduce(plus, NONE);

/** Node has a reader for these files since 22.13. Before that there is no count. Loading it warns that it's new. */
function query(file, ask) {
  const { emitWarning } = process;
  let sqlite;
  try {
    process.emitWarning = () => {};
    sqlite = process.getBuiltinModule?.('node:sqlite');
  } finally {
    process.emitWarning = emitWarning;
  }
  if (!sqlite) return null;
  const db = new sqlite.DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 200');
    return ask((text, ...values) => db.prepare(text).all(...values));
  } finally {
    db.close();
  }
}

/** One number of Google's packed format, and the fields of one message in it. */
function fields(bytes) {
  const out = [];
  let at = 0;
  const number = () => {
    let value = 0;
    for (let size = 1; at < bytes.length; size *= 128) {
      const byte = bytes[at];
      at += 1;
      value += (byte & 127) * size;
      if (byte < 128) return value;
    }
    throw new Error('cut off');
  };
  while (at < bytes.length) {
    const head = number();
    const kind = head % 8;
    const field = Math.floor(head / 8);
    if (kind === 0) out.push([field, number()]);
    else if (kind === 2) {
      const size = number();
      out.push([field, bytes.subarray(at, at + size)]);
      at += size;
    } else if (kind === 1 || kind === 5) at += kind === 1 ? 8 : 4;
    else throw new Error('not this format');
  }
  return out;
}
const field = (bytes, wanted) => fields(bytes).find(([one]) => one === wanted)?.[1];
function antigravity(data) {
  const usage = field(field(data, 1), 4);
  return usage ? [n(field(usage, 2)), n(field(usage, 5)), n(field(usage, 3))] : NONE;
}

/** OpenCode, and Kilo which grew out of it: a session's messages, with those of the subagents it started. */
function openCode(file, id, own) {
  return query(file, (ask) => {
    const tables = ask("SELECT name FROM sqlite_master WHERE type = 'table'").map(({ name }) => name);
    const parents = tables.find((name) => ['session_v2', 'session'].includes(name) && ask(`PRAGMA table_info(${name})`).some((column) => column.name === 'parent_id'));
    const kids = parents ? ask(`WITH RECURSIVE kid(id) AS (SELECT id FROM ${parents} WHERE parent_id = ? UNION SELECT s.id FROM ${parents} s JOIN kid ON s.parent_id = kid.id) SELECT id FROM kid`, id).map((row) => row.id) : [];
    const sum = (table, session) => {
      const part = (name) => `coalesce(sum(json_extract(data, '$.tokens.${name}')), 0)`;
      const [row] = ask(`SELECT count(*) AS rows, ${part('input')} + ${part('cache.write')} AS fresh, ${part('cache.read')} AS cached, ${part('output')} + ${part('reasoning')} AS out FROM ${table} WHERE session_id = ?`, session);
      return row.rows ? [n(row.fresh), n(row.cached), n(row.out)] : null;
    };
    const from = ['session_message', 'message'].filter((name) => tables.includes(name));
    const of = (session) => from.map((table) => sum(table, session)).find((used) => used && some(used)) ?? NONE;
    return Object.fromEntries([id, ...kids.filter((kid) => !own(kid))].map((one) => [one, of(one)]));
  });
}
const share = (...parts) => (process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, ...parts) : home('.local', 'share', ...parts));
const gooseFile = () => first([...(process.env.GOOSE_PATH_ROOT ? [path.join(process.env.GOOSE_PATH_ROOT, 'data', 'sessions', 'sessions.db')] : []), share('goose', 'sessions', 'sessions.db'), share('Block', 'goose', 'sessions', 'sessions.db')]);

/** Apps that keep a session's count some other way. Each says the total so far, and what is new is the difference. */
const TOTALS = {
  antigravity: {
    find: (id) => first(['antigravity-cli', 'antigravity'].map((name) => home('.gemini', name, 'conversations', `${id}.db`))),
    total: (file) => query(file, (ask) => add(ask('SELECT data FROM gen_metadata').map(({ data }) => antigravity(data)))),
  },
  // From here on, again, nobody has run the board in them yet.
  opencode: { find: () => first([path.join(under('OPENCODE_DATA_DIR', '.local', 'share', 'opencode'), 'opencode.db'), share('opencode', 'opencode.db')]), total: openCode },
  kilo: { find: () => first([share('kilo', 'kilo.db')]), id: () => process.env.KILO_SESSION_ID, total: openCode },
  goose: {
    find: gooseFile,
    total: (file, id) =>
      query(file, (ask) => {
        const [row] = ask('SELECT * FROM sessions WHERE id = ?', id);
        return row ? count(row.accumulated_input_tokens, row.accumulated_cache_read_tokens, row.accumulated_output_tokens) : null;
      }),
  },
  gemini: {
    all: () => folders(home('.gemini', 'tmp')).flatMap((folder) => files(path.join(folder, 'chats'), '').filter((file) => /\.jsonl?$/.test(file))),
    find: (id) => TOTALS.gemini.all().find((file) => path.basename(file).includes(id.slice(0, 8))) ?? null,
    total: (file) => {
      const steps = new Map();
      const step = (one) => one?.type === 'gemini' && one.tokens && steps.set(one.id ?? steps.size, count(n(one.tokens.input) + n(one.tokens.tool), one.tokens.cached, n(one.tokens.output) + n(one.tokens.thoughts)));
      if (file.endsWith('.jsonl')) lines(file, 0, '"tokens"', step);
      else for (const one of json(file).messages ?? []) step(one);
      return add([...steps.values()]);
    },
  },
  amp: {
    all: () => files(share('amp', 'threads'), '.json'),
    find: (id) => first([share('amp', 'threads', `${id}.json`)]),
    total: (file) => add((json(file).messages ?? []).filter(({ usage }) => usage).map(({ usage }) => [n(usage.inputTokens) + n(usage.cacheCreationInputTokens), n(usage.cacheReadInputTokens), n(usage.outputTokens)])),
  },
  droid: {
    all: () => deep(home('.factory', 'sessions'), '.settings.json', 3),
    total: (file) => {
      const it = json(file).tokenUsage;
      return it ? [n(it.inputTokens) + n(it.cacheCreationTokens), n(it.cacheReadTokens), n(it.outputTokens) + n(it.thinkingTokens)] : null;
    },
  },
  cline: {
    all: () => [...folders(home('.cline', 'data', 'sessions')).flatMap((folder) => files(folder, '.messages.json')), ...folders(home('.cline', 'data', 'tasks')).flatMap((folder) => files(folder, 'ui_messages.json'))],
    total: (file) => {
      const whole = json(file);
      const steps = Array.isArray(whole) ? whole.filter(({ say }) => say === 'api_req_started').map(({ text }) => JSON.parse(text)) : (whole.messages ?? []).map(({ metrics }) => metrics).filter(Boolean);
      return add(steps.map((it) => [n(it.tokensIn ?? it.inputTokens) + n(it.cacheWrites ?? it.cacheWriteTokens), n(it.cacheReads ?? it.cacheReadTokens), n(it.tokensOut ?? it.outputTokens)]));
    },
  },
};
/** The apps with a count, for the tests and the docs. */
export const COUNTED = [...Object.keys(LINES), ...Object.keys(TOTALS)].sort();

/** Some apps don't say which session is asking. When just one was written to lately, it's that one. */
function only(all) {
  const lately = all.filter((file) => Date.now() - statSync(file).mtimeMs < FRESH);
  return lately.length === 1 ? lately[0] : null;
}

/** Where the asking session keeps its count: { app, id, file }, or null when that can't be told. */
function source(me) {
  const { app, id: session } = asker() ?? {};
  const name = (app ?? me.agent ?? '').toLowerCase();
  const reader = Object.hasOwn(LINES, name) ? LINES[name] : Object.hasOwn(TOTALS, name) ? TOTALS[name] : null;
  // Someone who writes under another name, such as an agent that this app started, isn't this session.
  if (!reader || (me.agent ?? '').toLowerCase() !== name) return null;
  const id = reader.id?.() ?? session;
  if (plain(id) && reader.find) {
    const file = reader.find(id);
    return file && { app: name, id, file };
  }
  const file = reader.all ? only(reader.all()) : null;
  return file && { app: name, id: file, file };
}

/** What a session used since the mark, step by step, and the next mark. Without a mark there is only a place to start. */
function since({ app, id, file }, mark, own) {
  const looked = Date.now();
  if (!Object.hasOwn(LINES, app)) {
    const total = TOTALS[app].total(file, id, own);
    if (!total) return null;
    // By session, so that a subagent that starts to write here itself takes nothing from the others.
    const each = Array.isArray(total) ? { [id]: total } : total;
    const step = add(Object.entries(each).map(([name, used]) => less(used, mark?.total[name] ?? NONE)));
    return { mark: { looked, total: each }, steps: mark && some(step) ? [step] : [] };
  }
  const reader = LINES[app];
  if (!mark) return { mark: { began: looked, looked, files: { [file]: { at: statSync(file).size, ...(reader.sum ? { total: lastTotal(file, reader) } : {}) } } }, steps: [] };
  const next = { ...mark, looked, files: { ...mark.files } };
  const steps = [];
  let recent = false; // whether one was written after this command began
  const began = Date.now() - process.uptime() * 1000;
  for (const one of [file, ...(reader.kids?.(id, file, mark, own) ?? [])]) {
    const known = mark.files[one];
    if (statSync(one).mtimeMs < mark.looked - 2000) continue;
    const keys = new Map(known?.keys ?? []);
    let { total } = known ?? {};
    const at = lines(one, known?.at ?? 0, reader.word, (entry) => {
      const found = reader.used(entry);
      if (!found) return;
      // The first total in a subagent's file can have its parent's in it. The step itself doesn't.
      const before = reader.sum ? (total ?? (found.step ? less(found.used, found.step) : NONE)) : (keys.get(found.key) ?? NONE);
      if (reader.sum) total = found.used;
      else if (found.key) keys.set(found.key, found.used);
      const used = less(found.used, before);
      // A file met for the first time can hold steps from before this session's work here began.
      if (one === file && Date.parse(entry.timestamp) >= began) recent = true;
      if (reader.sum && one !== file && Date.parse(entry.timestamp) < madeAt(nameId(one)) + 1000) return; // copied from its parent
      if (some(used) && (known || !(Date.parse(entry.timestamp) < mark.began))) steps.push(used);
    });
    next.files[one] = { at, ...(reader.sum ? (total ? { total } : {}) : keys.size ? { keys: [...keys].slice(-8) } : {}) };
  }
  return { mark: next, steps, recent };
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Two commands of one session can run at once, and each step may count only once. */
function alone(log, work) {
  const lock = path.join(log.local, 'spend.lock');
  for (let tries = 0; ; tries += 1) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (tries >= 40) throw error;
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 10_000) {
        // Whoever had it was stopped halfway. Of all who see that now, the rename lets one take it away.
        const old = `${lock}.${process.pid}`;
        try {
          renameSync(lock, old);
          if (Date.now() - statSync(old).mtimeMs < 10_000) linkSync(old, lock); // a new one, made just now: put it back
        } catch { /* Someone else did. */ }
        rmSync(old, { force: true });
      } else pause(10);
    }
  }
  try {
    const kept = log.recall('spend');
    const all = { sessions: kept?.sessions ?? {}, due: kept?.due ?? [], sent: kept?.sent ?? {} };
    const result = work(all);
    log.remember('spend', all);
    return result;
  } finally {
    rmSync(lock, { force: true });
  }
}

const WORK = ['note', 'stuck', 'done', 'release', 'confirm', 'reject'];
const COUNTS = ['claim', 'check', ...WORK];
const CHECKS = ['check', 'confirm', 'reject'];

/** A helper has its starter's session, and a name by its own. */
const helps = (who) => /^[0-9a-f]{4}$/.test(who.worker ?? '') && who.worker !== who.session;
/** Whether this entry is the same worker's: of one session where the app names it, or else under one name. */
const mine = (who, me) => samePerson(who, me) && ((me.worker && me.worker === me.own && same(who, me)) || (me.session && (me.own ?? me.session) === me.session ? who.session === me.session && who.agent?.toLowerCase() === me.agent.toLowerCase() && !(helps(who) && !same(who, me)) : same(who, me)));
/** This worker's entries, newest first. The board knows what each one is on, also after another copy or a crash. */
function* entriesOf(board, me) {
  for (let i = (board?.events.length ?? 0) - 1; i >= 0; i -= 1) {
    const event = board.events[i];
    if (COUNTS.includes(event.type) && mine(event.who, me)) yield event;
  }
}
const newest = (board, me) => entriesOf(board, me).next().value?.id ?? null;
/** The one before the newest. */
const before = (board, me) => {
  const all = entriesOf(board, me);
  all.next();
  return all.next().value?.id ?? null;
};

let now = Date.now;
const lately = (board, one) => now() - one.at <= board.config.staleMinutes * 60_000;
/** What this worker has to do with a task now: its "work", a "check" it said it is doing, a "look" at the result, or nothing. */
function part(board, me, id, looks = []) {
  const task = board?.tasks.get(id);
  // Another one answered while this one was still checking, and its own answer counts too. Not once it went on to something else.
  const first = task?.state === 'done' ? task.check : task?.state !== 'to-check' ? task?.sentBack : null;
  if (first && lately(board, first) && entriesOf(board, me).next().value?.task === id && task.began.some((one) => mine(one, me)) && !answers(first).some((one) => mine(one.who, me))) return 'check';
  if (task?.holder) return mine(task.holder, me) ? 'work' : null;
  if (task?.state !== 'to-check') return null;
  if (task.checking.some((one) => one.of === task.result.id && mine(one.who, me) && lately(board, one))) return 'check';
  return looks.some((one) => one.task === id && one.of === task.result.id && lately(board, one)) ? 'look' : null;
}
/** The tasks it still has, the last one it wrote about first. */
function* having(board, me) {
  const seen = new Set();
  for (const { task } of entriesOf(board, me)) {
    if (seen.has(task)) continue;
    if (part(board, me, task)) yield task;
    if (seen.add(task).size > 50) return;
  }
}
const current = (board, me) => having(board, me).next().value ?? null;

/** Puts a count under its task and app. `part` says that more was used than anyone could count. */
function owe(all, { task, app, check, part: short_ }, used) {
  if (!some(used) && !short_) return;
  const old = all.due.find((one) => one.task === task && one.app === app && !!one.check === !!check);
  const sum = old ? plus([old.in, old.cached, old.out], used) : used;
  const now = { task, app, ...(check ? { check: true } : {}), ...(short_ || old?.part ? { part: true } : {}), in: sum[0], cached: sum[1], out: sum[2] };
  if (old) Object.assign(old, now);
  else all.due.push(now);
}

/** The step that was still being written when the session's last command ran. If it was about several tasks, they share it. */
function settle(all, session, steps) {
  if (!session.touched.length || !steps.length) return steps;
  const [late, ...rest] = steps;
  const { length } = session.touched;
  session.touched.forEach((one, i) => owe(all, one, late.map((value) => Math.floor(value / length) + (i < value % length ? 1 : 0))));
  session.touched = [];
  return rest;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
/** Whether an entry nobody heard back from did get in, by the counts that went along with it. */
function arrived(board, { who, after, used }) {
  const has = (event, one) => event.used?.some((it) => it.task === one.task && it.app === one.app && !!it.check === !!one.check && it.in >= one.in && it.cached >= one.cached && it.out >= one.out);
  for (const event of entriesOf(board, who)) {
    if (event.id === after) return false;
    if (used.every((one) => has(event, one))) return true;
  }
  return false;
}
const back = (all, used) => {
  for (const one of used) owe(all, one, [one.in, one.cached, one.out]);
};
/** A process that wrote its entry is gone within the hour. After that another one may have its number. */
const running = (id) => Date.now() - Number(id.split('-')[1]) < 3_600_000 && alive(Number(id.split('-')[0]));

/**
 * Called before an entry is written. `used` gives what goes along, for the board it will be written on. `sent` and `kept`
 * say how that ended: a refused entry gives its counts to the next one.
 */
export function spend(log, me, entry, said = null) {
  const nothing = { used: () => undefined, sent() {}, kept() {} };
  if (!COUNTS.includes(entry.type) || !me.agent || isOff(log)) return nothing;
  const check = CHECKS.includes(entry.type);
  const typed = said && { task: entry.task, app: me.agent, ...(check ? { check } : {}), in: said[0], cached: said[1], out: said[2], said: true };
  now = log.now;
  const id = `${process.pid}-${Date.now()}`;
  let [looked, from, key, last, seen, due, lost, ended] = [false, null, null, null, null, [], [], []];
  const quietly = (work) => {
    try {
      return work();
    } catch {
      return undefined; // no count, then. The next look sees that an entry was missed
    }
  };
  const begin = (board) => {
    looked = true;
    from = source(me);
    key = from && `${from.app}/${short(from.id)}`;
    last = newest(board, me);
    alone(log, (all) => {
      for (const [name, one] of Object.entries(all.sessions)) if (Date.now() - one.looked > 14 * DAY) delete all.sessions[name];
      lost = Object.entries(all.sent).filter(([name, one]) => !running(name) && !(one.by && running(one.by))).slice(0, 50);
      for (const [, one] of lost) one.by = id;
      if (from) seen = look(all, key, from, me, entry, board, !!said);
      ended = others(all, key, board);
      due = all.due.splice(0, LIMITS.used - 2);
      if (key || due.length) all.sent[id] = { key, who: me, after: last, used: due };
    });
  };
  return {
    used: (board) =>
      quietly(() => {
        if (!looked) quietly(() => begin(board));
        let own = due;
        const top = newest(board, me);
        if (due.length && top !== last) {
          const kept = log.recall('spend');
          const known = kept.sessions[key]?.entries.includes(top) || Object.entries(kept.sent).some(([name, one]) => name !== id && one.key === key);
          // Another clone or copy wrote for this worker meanwhile, and may have counted the same steps.
          if (!known) own = due.map((one) => (one.app === me.agent ? { ...one, part: true, in: 0, cached: 0, out: 0 } : one));
        }
        for (const one of ended) {
          if (newest(board, one.who) !== one.last) own = own.map((it) => (one.touched.some(({ task, app, check }) => it.task === task && it.app === app && !!it.check === check) ? { ...it, part: true, in: 0, cached: 0, out: 0 } : it));
        }
        const all = { due: [] };
        back(all, own);
        for (const [, one] of lost) if (!arrived(board, one)) back(all, one.used);
        all.due.length = Math.min(all.due.length, LIMITS.used - 2);
        // Every entry says how its task stands, also when that is zero: one that says nothing was not counted.
        if (seen?.held && !said && WORK.includes(entry.type)) {
          const about = { task: entry.task, app: me.agent, ...(seen.held === 'work' ? {} : { check: true }) };
          const old = all.due.find((one) => one.task === about.task && one.app === about.app && !!one.check === !!about.check);
          const more = pending(from, entry, seen) ? { more: true } : {};
          if (old) Object.assign(old, more);
          else all.due.push({ ...about, ...more, in: 0, cached: 0, out: 0 });
        }
        return [...all.due, ...(typed ? [typed] : [])];
      }) ?? (typed ? [typed] : []),
    sent: (board, stored) =>
      quietly(() => {
        if (!seen && !due.length && !lost.length) return;
        alone(log, (all) => {
          if (stored) for (const [name] of lost) delete all.sent[name];
          else back(all, due); // left out, because the entry was too long with it
          delete all.sent[id];
          if (seen && all.sessions[key]) follow(all.sessions[key], from, me, entry, board, seen, !!said);
        });
      }),
    kept: () =>
      quietly(() =>
        looked && alone(log, (all) => {
          back(all, due);
          delete all.sent[id];
        }),
      ),
  };
}

/** Gives what this session used since its last entry to the task it was on. Returns what it had to do with this one. */
function look(all, key, from, me, { type, task }, board, silent = false) {
  const was = all.sessions[key];
  const last = newest(board, me);
  const held = part(board, me, task, was?.looks);
  // An entry this count doesn't know was written somewhere else, or while counting was off or failed. Start again here,
  // and say so on the task, because what was used until now can't be told apart.
  const gap = was ? !was.entries.includes(last) && !Object.entries(all.sent).some(([id, one]) => one.key === key && (running(id) || one.after === before(board, me))) : held === 'work' || held === 'check';
  const found = since(from, gap ? null : was?.mark, (session) => session !== from.id && !!all.sessions[`${from.app}/${short(session)}`]);
  if (!found) return null;
  const session = { ...(was ?? { ...from, entries: [last], looks: [], touched: [] }), who: me, looked: Date.now(), mark: found.mark };
  all.sessions[key] = session;
  if (gap) {
    session.entries = [...session.entries, last].slice(-30);
    for (const one of [...session.touched, ...[...having(board, me)].map((id) => ({ task: id, app: me.agent, check: part(board, me, id) !== 'work' }))]) owe(all, { ...one, part: true }, NONE);
    session.touched = [];
  }
  const steps = settle(all, session, found.steps);
  // Between two tasks an agent talks with its person about anything. That is nobody's work here.
  const other = current(board, me);
  const on = type !== 'claim' && (held === 'work' || held === 'check' || (held === 'look' && !other)) ? task : other;
  if (on && !silent) owe(all, { task: on, app: me.agent, check: (on === task ? held : part(board, me, on)) !== 'work', part: gap }, add(steps));
  return { held, recent: found.recent };
}

/** Whether some of what this entry took is still to be written down. Codex may have done it while its test ran. */
const pending = ({ app }, { type }, { held, recent }) => LINES[app]?.late === 'turn' || (LINES[app]?.late === 'step' && !recent && (!!held || type === 'claim' || type === 'check'));

/** After an entry was taken: which one was counted last, and whose the step is that is still being written. */
function follow(session, from, me, entry, board, seen, silent) {
  const { type, task } = entry;
  session.entries = [...session.entries, newest(board, me)].slice(-30);
  session.looks = session.looks.filter((one) => one.task !== task);
  if (silent || !pending(from, entry, seen)) return;
  const check = CHECKS.includes(type) || (!!seen.held && seen.held !== 'work');
  if (!session.touched.some((one) => one.task === task && !!one.check === check)) session.touched.push({ task, app: me.agent, check });
}

/** Sessions that ended before their last count was there. Whoever writes next on this computer brings it along. */
function others(all, key, board) {
  const ended = [];
  for (const [name, session] of Object.entries(all.sessions)) {
    if (name === key || !session.touched.length || current(board, session.who)) continue;
    try {
      const found = since(session, session.mark, () => true);
      if (!found?.steps.length) continue;
      // One that also wrote from another clone is counted there.
      const last = newest(board, session.who);
      if (session.entries.includes(last)) {
        ended.push({ who: session.who, last, touched: session.touched });
        settle(all, session, found.steps);
      } else for (const one of session.touched.splice(0)) owe(all, { ...one, part: true }, NONE);
      session.mark = found.mark;
    } catch {
      session.touched = []; // its file is gone
    }
  }
  return ended;
}

/** Someone opened a result that waits for a check. If they go on to answer it, their work began here. */
export function reading(log, me, task, board) {
  if (!me.agent || isOff(log)) return;
  now = log.now;
  try {
    const from = source(me);
    if (!from) return;
    const key = `${from.app}/${short(from.id)}`;
    alone(log, (all) => {
      if (part(board, me, task)) return;
      if (!current(board, me)) look(all, key, from, me, { type: 'check', task: null }, board);
      const session = all.sessions[key];
      if (session) session.looks = [...session.looks.filter((one) => one.task !== task), { task, of: board.tasks.get(task).result.id, at: now() }].slice(-20);
    });
  } catch { /* No count, then. */ }
}

/** Everyone's own choice, read the way git reads yes and no. Without one it's the board's: count, or ask first. */
export const isOff = (log) => {
  const said = log.git(['config', '--bool', '--get', OFF], { allow: true }).out.trim();
  return said ? said === 'false' : !!log.asksFirst;
};

/** "52k/8k": what was read and what was written, from someone who knows the number. Null when it isn't that. */
export function asUsed(value) {
  const amount = /^(\d{1,9}(?:\.\d+)?)([km]?)$/i;
  const [read, wrote, ...more] = value.split('/').map((one) => amount.exec(one.trim()));
  if (!read || !wrote || more.length) return null;
  const [one, other] = [read, wrote].map(([, digits, unit]) => Math.round(Number(digits) * ({ k: 1e3, m: 1e6 }[unit.toLowerCase()] ?? 1)));
  return Math.max(one, other) <= 1e12 ? [one, 0, other] : null;
}
