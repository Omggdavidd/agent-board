// The log, kept in the team's own git remote.
//
// Each entry is one commit with none of the project's files, on a ref of its own: the message is the entry, and the
// parent is the entry before it. A push that doesn't follow the newest entry is rejected by git, so when two agents
// write at once exactly one gets in, and the other reads the new log and decides again. Nothing here touches the
// working tree, the index, HEAD or a branch.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Refused, decide, label, readEvent, replay } from './rules.mjs';
import { place } from './github.mjs';
import { render } from './online.mjs';

/** Something outside the rules went wrong: no network, no permission, not a repository. */
export class BoardError extends Error {
  /** `detail` is everything git said, for when the short message isn't enough to tell what happened. */
  constructor(message, detail = '') {
    super(message);
    this.detail = detail;
  }
}

const CACHE = 'refs/agent-board/seen'; // the newest entry this clone has read; keeps the commits from being collected
const TRIES = 40;
const STUCK = 6; // tries in a row with nobody else getting in: then it isn't a race
const MINUTES = 60_000;
const MAX_ENTRY = 64 * 1024; // far above what the board writes

/** No git hook or file watcher of the repository's own: one that lives in its files would run what an agent wrote there. */
const ALONE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

/** `gitDir` is used as it is, whatever the folder's own .git says. `deadline` ends everything, however many git commands are left: a hook must not hold up a prompt. */
export function openLog({ cwd = process.cwd(), gitDir = null, ref, remote, timeout = 30_000, deadline = Infinity }) {
  const env = quietEnv(cwd, timeout, gitDir);
  const run = (args, { input, allow = false, late = false, ms = timeout, encoding = 'utf8' } = {}) => {
    const left = Math.min(ms, deadline - Date.now());
    if (left <= 0) throw new BoardError('git took too long.');
    const done = spawnSync('git', [...ALONE, ...args], { cwd, input, encoding, timeout: left, maxBuffer: 1 << 29, env, windowsHide: true });
    if (done.error?.code === 'ENOENT') throw new BoardError('git is not installed.');
    if (done.error?.code === 'ETIMEDOUT' && late) return { ok: false, out: '', err: `git took longer than ${Math.round(ms / 1000)} s.` };
    if (done.error?.code === 'ETIMEDOUT') throw new BoardError(`git took longer than ${Math.round(ms / 1000)} s.`);
    if (done.error) throw new BoardError(`git failed: ${done.error.message}`);
    if (done.status !== 0 && !allow) throw new BoardError(lastLine(done.stderr) || `git ${args[0]} failed.`);
    return { ok: done.status === 0, out: done.stdout, err: done.stderr };
  };

  const dir = path.resolve(cwd, run(['rev-parse', '--git-common-dir']).out.trim());
  const local = path.join(dir, 'agent-board'); // this clone's own notes: never pushed
  const known = () => run(['rev-parse', '--verify', '--quiet', `${CACHE}^{commit}`], { allow: true }).out.trim() || null;

  let rewritten = null;
  let deleted = null;

  /** The newest entry on the remote, or null when there is no board yet. */
  function fetch(ms = timeout, again = false) {
    const temp = `refs/agent-board/fetch-${process.pid}-${randomBytes(4).toString('hex')}`;
    const got = run(
      ['fetch', '--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', remote, `+${ref}:${temp}`],
      { allow: true, ms },
    );
    if (!got.ok) {
      if (/couldn't find remote ref/i.test(got.err)) {
        deleted = known();
        return null;
      }
      if (/does not appear to be a git repository|No such remote/i.test(got.err) && !run(['remote'], { allow: true }).out.split('\n').includes(remote)) {
        throw new BoardError(`This board is on a remote called "${remote}", which this clone doesn't have. If yours has another name: git config agentboard.remote <name>`);
      }
      // Git hosts say this about a private repository too, when git is signed in as somebody who can't see it.
      const hidden = /repository .*not found|project .*could not be found/i.test(got.err) ? ' If it does exist, git on this computer may be signed in as someone who can\'t see it.' : '';
      throw new BoardError(`The board couldn't be read from ${remote}: ${reason(got.err)}${hidden} Check that this works, then try again: git fetch ${remote}`, got.err);
    }
    const tip = run(['rev-parse', '--verify', temp]).out.trim();
    run(['update-ref', '-d', temp], { allow: true });
    const before = known();
    if (before && before !== tip && !contains(tip, before)) {
      // Either another process here has just read something newer, or the shared log was rewritten. Look once more.
      if (!again) return fetch(ms, true);
      if (!contains(before, tip) || remoteTip(ms) === tip) {
        run(['update-ref', `refs/agent-board/before-${before.slice(0, 10)}`, before], { allow: true });
        rewritten = before;
      }
    }
    run(['update-ref', CACHE, tip], { allow: true });
    return tip;
  }

  // Only the first parents are the log. A merge commit could keep the old entries as ancestors and still hide them.
  const line = (tip) => run(['rev-list', '--first-parent', tip, '--']).out.split('\n').filter(Boolean);
  const contains = (tip, commit) => line(tip).includes(commit);
  /** The newest entry's commit on the remote, or null for none. Not being able to ask is an error, never "none". */
  const remoteTip = (ms) => run(['ls-remote', remote, ref], { ms }).out.split(/\s/)[0] || null;

  /** Every entry, oldest first. An oversized one is never read, so it can't slow everyone down. */
  function entries(tip) {
    if (!tip) return [];
    const ids = line(tip).reverse();
    const sizes = run(['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: `${ids.join('\n')}\n` }).out.trim().split('\n');
    const small = sizes.map((row) => row.split(' ')).filter(([, size]) => Number(size) <= MAX_ENTRY).map(([id]) => id);
    const out = small.length ? run(['cat-file', '--batch'], { input: Buffer.from(`${small.join('\n')}\n`), encoding: 'buffer' }).out : Buffer.alloc(0);
    const found = new Map();
    for (let at = 0; at < out.length; ) {
      const end = out.indexOf(10, at);
      const [id, , size] = out.toString('utf8', at, end).split(' ');
      found.set(id, out.toString('utf8', end + 1, end + 1 + Number(size)));
      at = end + 2 + Number(size);
    }
    return ids.map((id) => {
      let raw = null;
      try {
        raw = JSON.parse(found.get(id).trimEnd().split('\n').at(-1));
      } catch {
        // Not an entry of ours. `replay` skips it.
      }
      return { id, raw };
    });
  }

  let latest = { tip: undefined, all: [] };
  function read(tip) {
    const all = tip && latest.tip === tip ? latest.all : entries(tip);
    latest = { tip, all };
    // Someone's real branch could have this name, and an entry on top of it would hide its files.
    if (all.length && !readEvent(all[0].raw)) throw new BoardError(`${ref} on ${remote} holds something other than a board, so it was left alone.`);
    return { ...replay(all), tip };
  }

  /**
   * Adds one entry. `make(board)` returns it, or throws `Refused`; it runs again on the newest log each time someone
   * else got in first, so a claim that lost the race is refused by the same rule as a late one.
   */
  function append(make, { create = false, fresh = false } = {}) {
    let same = 0;
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const tip = fetch();
      if (!tip && !(create && (fresh || !deleted))) throw new BoardError(missing());
      const board = read(tip);
      const entry = decide(board, make(board), now());
      const commit = write(tip, entry, latest.all);
      const pushed = push(commit, tip ?? '');
      if (pushed.ok && elsewhere()) {
        const there = fetch();
        if (!there || !contains(there, commit)) throw new BoardError(FORKED);
        return { entry, board: read(there), before: board };
      }
      if (pushed.ok) {
        run(['update-ref', CACHE, commit], { allow: true });
        return { entry, board: read(commit), before: board };
      }
      // Look at the log, not only at git's words: the connection can drop after the entry got in, and the words for a
      // lost race differ by server.
      const why = `${pushed.out}\n${pushed.err}`;
      let there;
      try {
        there = fetch();
      } catch {
        throw new BoardError(`Writing to ${remote} was cut off: ${reason(why)} It may have been written. Look before trying again: status`, why);
      }
      if (there && contains(there, commit)) return { entry, board: read(there), before: board };
      same = there === tip ? same + 1 : 0;
      if (there === tip && (same >= STUCK || !LOST_RACE.test(why))) throw new BoardError(`The board couldn't be written to ${remote}: ${reason(why)}`, why);
      pause(Math.random() * Math.min(1500, 60 * 2 ** Math.min(attempt, 5)));
    }
    throw new BoardError('Too many agents are writing at once. Nothing was written; try again.');
  }

  /**
   * `expect` is the entry that has to be the newest there, or '' for no board at all. Without it, a push that arrives just
   * after the board moved away would start it again in the old place.
   */
  const push = (commit, expect) =>
    run(['push', '--porcelain', '--no-verify', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', ...(expect === undefined ? [] : [`--force-with-lease=${ref}:${expect}`]), remote, `${commit}:${ref}`], { allow: true, late: true });

  /** Whether git pushes somewhere other than where it reads, as with a fork. */
  function elsewhere() {
    if (remote === '.') return false;
    const urls = (...args) => run(['remote', 'get-url', ...args, remote], { allow: true }).out.trim();
    return urls('--push', '--all') !== urls();
  }

  /** Puts a log this clone has read on the remote: after someone deleted it there, or to move it somewhere else. */
  function restore(tip) {
    const pushed = push(tip);
    if (!pushed.ok) throw new BoardError(`The board couldn't be written to ${remote}: ${reason(`${pushed.out}\n${pushed.err}`)}`);
    if (elsewhere()) {
      const there = fetch();
      if (!there || !contains(there, tip)) throw new BoardError(FORKED);
    }
    run(['update-ref', CACHE, tip], { allow: true });
    deleted = null;
  }
  const FORKED = `${remote} is read from one place and pushed to another, so nobody else would see this. Point both at the same repository: git remote -v`;

  /**
   * Takes the log away here, but only while it still ends at `tip`. This is how a board moves without splitting: once
   * it's gone from the old place, nobody can be told there that a task is theirs. False when it had moved on.
   */
  function close(tip) {
    const gone = run(['push', '--porcelain', '--no-verify', `--force-with-lease=${ref}:${tip}`, remote, `:${ref}`], { allow: true, late: true });
    const there = remoteTip();
    if (!there) return true;
    if (there !== tip) return false;
    throw new BoardError(`The board couldn't be taken away from ${remote}: ${reason(`${gone.out}\n${gone.err}`)}`);
  }

  const missing = () =>
    deleted
      ? `The shared board was deleted from ${remote === '.' ? 'this computer' : remote}, or someone moved it. Pull first: if it moved, that brings the new place. This computer still has a copy. If it was deleted, to put it back: init --restore. To start an empty one: init --fresh`
      : `There is no board on ${remote === '.' ? 'this computer' : remote} yet. Run: init${remote === '.' ? '' : `. If ${remote} is your own fork, name the shared repository's remote first: git config agentboard.remote <name>`}`;

  function write(parent, entry, before) {
    // The one file every entry has. On a branch, Vercel would build a preview for each entry: it ignores [skip ci], but
    // it reads this from the commit itself. Every entry has it, so a board that moves to a branch isn't built either.
    const quiet = run(['hash-object', '-w', '--stdin'], { input: '{"git":{"deploymentEnabled":false}}\n' }).out.trim();
    const files = [`100644 blob ${quiet}\tvercel.json`];
    if (ref.startsWith('refs/heads/')) {
      const page = render(replay([...before, { id: 'new', raw: entry }]), entry.at, { activity: activity() });
      files.push(`100644 blob ${run(['hash-object', '-w', '--stdin'], { input: page }).out.trim()}\tREADME.md`);
    }
    const tree = run(['mktree'], { input: `${files.join('\n')}\n` }).out.trim();
    // Plain ASCII, so no commit encoding setting can change what was written. On GitHub, "#12" or "@sam" in a commit
    // message would post on that issue or notify that person, so those two are spelled out as well.
    // The random part keeps two agents that write the same words in the same second from making the same commit: git
    // would tell both of them their push went through.
    const json = JSON.stringify({ ...entry, n: randomBytes(6).toString('hex') }).replace(/[#@\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const input = `${headline(entry)}${ref.startsWith('refs/heads/') ? ' [skip ci]' : ''}\n\n${json}\n`;
    return run([...identity(), 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { input }).out.trim();
  }

  /** The person's own git name and email, or a stand-in when this machine has none set. */
  function identity() {
    const set = (key) => run(['config', '--get', key], { allow: true }).out.trim();
    return [...(set('user.name') ? [] : ['-c', 'user.name=agent-board']), ...(set('user.email') ? [] : ['-c', 'user.email=agent-board@localhost'])];
  }

  const file = (name) => path.join(local, name);
  const recall = (name) => {
    try {
      return JSON.parse(readFileSync(file(name), 'utf8'));
    } catch {
      return null;
    }
  };
  const remember = (name, value) => {
    // These notes only save time and avoid repeats. In an agent's sandbox .git can be read-only; go on without them.
    try {
      mkdirSync(local, { recursive: true });
      const temp = file(`${name}.${process.pid}.tmp`);
      writeFileSync(temp, JSON.stringify(value));
      renameSync(temp, file(name));
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EROFS'].includes(error.code)) throw error;
    }
  };

  let offset = recall('clock')?.offset ?? 0;
  /** The time by the git host's clock where we have asked it, so one computer with a wrong clock can't take live claims. */
  const now = () => Date.now() + offset;
  async function syncClock() {
    const saved = recall('clock');
    const age = Date.now() - (saved?.at ?? 0);
    if (age >= 0 && age < CLOCK) return offset;
    const origin = webOrigin(run(['ls-remote', '--get-url', remote], { allow: true }).out.trim());
    const theirs = origin && (await hostTime(origin));
    // A header has whole seconds and a trip to make. Less than a minute isn't worth correcting.
    offset = theirs && Math.abs(theirs - Date.now()) > 60_000 ? theirs - Date.now() : 0;
    remember('clock', { at: Date.now(), offset });
    return offset;
  }

  const log = {
    now,
    syncClock,
    restore,
    close,
    contains,
    missing,
    deleted: () => deleted,
    root: gitDir ? cwd : run(['rev-parse', '--show-toplevel']).out.trim(),
    remote,
    ref,
    fetch,
    /** Whether this computer may write to the board, asked without writing: { ok, why }. */
    canPush(tip) {
      const tried = run(['push', '--dry-run', '--porcelain', '--no-verify', '--no-signed', '--recurse-submodules=no', remote, `${tip}:${ref}`], { allow: true, late: true });
      return tried.ok || LOST_RACE.test(`${tried.out}\n${tried.err}`) ? { ok: true } : { ok: false, why: reason(`${tried.out}\n${tried.err}`) };
    },
    read,
    /** Every entry's commit, oldest first. */
    order: (tip) => line(tip).reverse(),
    append,
    known,
    remoteTip,
    /** The last entry this clone had read before someone rewrote the shared log, if that has just been noticed. */
    rewritten: () => rewritten,
    git: run,
    config: (key) => run(['config', '--get', key], { allow: true }).out.trim() || null,
    recall,
    remember,
    /** Clears what a fetch that was killed halfway left behind. */
    sweep() {
      for (const name of run(['for-each-ref', '--format=%(refname)', 'refs/agent-board/'], { allow: true }).out.split('\n')) {
        const [, pid] = /\/fetch-(\d+)-/.exec(name) ?? [];
        if (pid && !alive(Number(pid))) run(['update-ref', '-d', name], { allow: true });
      }
    },
    /** Everything this clone keeps for the board, taken out. A board with no remote has its only copy here, so it stays. */
    forget() {
      const refs = run(['for-each-ref', '--format=%(refname)', 'refs/agent-board/'], { allow: true }).out.split('\n').filter(Boolean);
      for (const name of refs) if (name !== ref) run(['update-ref', '-d', name], { allow: true });
      rmSync(local, { recursive: true, force: true });
    },
  };
  /** GitHub's own list of who pushed to the board's branch. */
  function activity() {
    const at = place(log);
    return at && `${at.web}/activity?ref=${ref.slice('refs/heads/'.length)}`;
  }
  return log;
}

// "fetch first" and "non-fast-forward" come from this side; the rest is the other side when two pushes land together.
const LOST_RACE = /fetch first|stale info|non-fast-forward|cannot lock ref|failed to update ref|reference already exists|incorrect old value|failed to lock/i;

const VERBS = { add: 'added', claim: 'claimed', note: 'left notes on', stuck: 'is stuck on', say: 'wrote on', release: 'handed back', done: 'finished', confirm: 'confirmed', reject: 'sent back' };
/** Without "#": on GitHub, "Claude#2" in a commit message links issue 2. */
const headline = (entry) => {
  const who = label(entry.who).replaceAll('#', ' ');
  return entry.type === 'finding' ? `${who} found ${entry.name}` : entry.type === 'settings' ? `${who} changed the settings` : `${who} ${VERBS[entry.type]} ${entry.task}`;
};

const lastLine = (text) => text.trim().split('\n').filter((line) => line.trim()).at(-1)?.trim() ?? '';
const reason = (text) => {
  const lines = text.split('\n').map((line) => line.trim());
  const line =
    lines.find((l) => /^!/.test(l)) ??
    lines.find((l) => /^ssh:|permission denied|^ERROR:|host key|not permitted/i.test(l)) ??
    lines.find((l) => /^(fatal|error|remote):/i.test(l) && !/could not read from remote repository/i.test(l)) ??
    lastLine(text);
  return line.replace(/\s+/g, ' ').replace(/[.:]?$/, '.');
};

const CLOCK = 60 * MINUTES;

/** The web address of the computer that holds the remote, or null for a folder or a name that isn't a host. */
export function webOrigin(url) {
  const web = /^(https?:\/\/)(?:[^/@]*@)?([^/@]+)/i.exec(url);
  if (web) return web[1].toLowerCase() + web[2];
  const [, host] = /^ssh:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url) ?? /^(?:[^/@:]+@)?([^/:]+):(?!\/\/|\\)/.exec(url) ?? [];
  return host?.includes('.') ? `https://${host}` : null;
}

/** What time that computer says it is, from an ordinary web reply. Null when it doesn't say. */
async function hostTime(origin) {
  try {
    const reply = await fetch(origin, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(3_000) });
    const at = Date.parse(reply.headers.get('date') ?? '');
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Git never stops to ask for a password here: nobody would see the question. English messages, so they can be read. */
function quietEnv(cwd, timeout, gitDir) {
  // Without the last one, looking at the repository can hold its index for a moment, and a commit made just then fails.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'false', LC_ALL: 'C', LANGUAGE: '', GIT_OPTIONAL_LOCKS: '0' };
  // A hook started by git carries these, and they would point us at the wrong repository or index.
  delete env.SSH_ASKPASS;
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  if (gitDir) env.GIT_DIR = gitDir;
  const limits = `-oBatchMode=yes -oConnectTimeout=${Math.min(10, Math.max(1, Math.floor(timeout / 1000) - 1))}`;
  // Only ssh itself takes these. A script of someone's own stays as it is.
  if (/^(?:\S*\/)?ssh(?=\s|$)/.test(env.GIT_SSH_COMMAND ?? '')) env.GIT_SSH_COMMAND += ` ${limits}`;
  else if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) {
    const own = spawnSync('git', ['config', '--get', 'core.sshCommand'], { cwd, env, encoding: 'utf8', windowsHide: true }).stdout?.trim();
    // ssh gives up before we do. Otherwise it stays behind after git is stopped, still waiting for an answer.
    env.GIT_SSH_COMMAND = `${own || 'ssh'} ${limits}`;
  }
  return env;
}
