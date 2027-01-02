// The log, kept in the team's own git remote.
//
// Each entry is one commit with none of the project's files, on a ref of its own: the message is the entry, and the
// parent is the entry before it. A push that doesn't follow the newest entry is rejected by git, so when two agents
// write at once exactly one gets in, and the other reads the new log and decides again. Nothing here touches the
// working tree, the index, HEAD or a branch.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Refused, decide, label, opens, replay } from './rules.mjs';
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
const JUST_READ = 5 * MINUTES; // after this long, somebody has probably written, and asking first is quicker

/** Git leaves out a password when it names an address, but not a token that stands alone in front of the "@". */
export const withoutLogin = (text) => String(text ?? '').replace(/(https?:\/\/)[^/@\s'"]*@/gi, '$1');

/** No git hook or file watcher of the repository's own: one that lives in its files would run what an agent wrote there. */
const ALONE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];

/** `gitDir` is used as it is, whatever the folder's own .git says. `deadline` ends everything, however many git commands are left: a hook must not hold up a prompt. */
export function openLog({ cwd = process.cwd(), gitDir = null, ref, remote, timeout = 30_000, deadline = Infinity }) {
  const env = quietEnv(gitDir);
  let abroad = null; // the same, for the commands that may go over ssh
  const run = (args, { input, allow = false, late = false, ms = timeout, encoding = 'utf8' } = {}) => {
    const left = Math.min(ms, deadline - Date.now());
    if (left <= 0) throw new BoardError('git took too long.');
    if (REMOTE.has(args[0])) abroad ??= sshEnv(env, timeout, config('core.sshCommand'));
    const done = spawnSync('git', [...ALONE, ...args], { cwd, input, encoding, timeout: left, maxBuffer: 1 << 29, env: REMOTE.has(args[0]) ? abroad : env, windowsHide: true });
    if (args[0] === 'config' && !args.includes('--list')) settings = null; // it may just have changed one
    if (done.error?.code === 'ENOENT') throw new BoardError('git is not installed.');
    if (done.error?.code === 'ETIMEDOUT' && late) return { ok: false, out: '', err: `git took longer than ${Math.round(ms / 1000)} s.` };
    if (done.error?.code === 'ETIMEDOUT') throw new BoardError(`git took longer than ${Math.round(ms / 1000)} s.`);
    if (done.error) throw new BoardError(`git failed: ${done.error.message}`);
    if (done.status !== 0 && !allow && /not a git repository/i.test(done.stderr) && args[0] === 'rev-parse') throw new BoardError('This folder is not in a git repository. Go to one first, or make one with: git init');
    if (done.status !== 0 && !allow) throw new BoardError(lastLine(withoutLogin(done.stderr)) || `git ${args[0]} failed.`);
    return { ok: done.status === 0, out: done.stdout, err: withoutLogin(done.stderr) };
  };

  /** Every git setting, read once: one command asks for a dozen, and each would be a process of its own. */
  let settings = null;
  function allConfigs() {
    if (settings) return settings;
    const found = new Map();
    for (const row of run(['config', '--null', '--list'], { allow: true }).out.split('\0')) {
      const end = row.indexOf('\n');
      const name = end < 0 ? row : row.slice(0, end);
      if (name) found.set(name, [...(found.get(name) ?? []), end < 0 ? '' : row.slice(end + 1)]);
    }
    return (settings = found);
  }
  function configs(key) {
    // Git writes the first and last part of a name in small letters, and keeps the middle one as it was typed.
    const parts = /^([^.]+)(\..*)?(\.[^.]+)$/s.exec(key);
    return allConfigs().get(parts ? parts[1].toLowerCase() + (parts[2] ?? '') + parts[3].toLowerCase() : key) ?? [];
  }
  const config = (key) => configs(key).at(-1)?.trim() || null;
  /** Whether any setting rewrites addresses, as people do to shorten GitHub's. */
  const rewrites = (kind) => [...allConfigs().keys()].some((name) => name.startsWith('url.') && name.endsWith(`.${kind}`));

  const [common, top] = run(['rev-parse', '--git-common-dir', ...(gitDir ? [] : ['--show-toplevel'])]).out.split('\n');
  const dir = path.resolve(cwd, common.trim());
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
    const refs = new Map(run(['for-each-ref', '--format=%(refname) %(objectname)', temp, CACHE]).out.split('\n').map((row) => row.split(' ')));
    const tip = refs.get(temp);
    if (!tip) throw new BoardError(`What came from ${remote} couldn't be read. Try again.`);
    const before = refs.get(CACHE) ?? null;
    const settle = (...lines) => run(['update-ref', '--stdin'], { input: `${lines.join('\n')}\n`, allow: true }).ok;
    if (before && before !== tip && !contains(tip, before)) {
      // Either another process here has just read something newer, or the shared log was rewritten. Look once more.
      if (!again) {
        run(['update-ref', '-d', temp], { allow: true });
        return fetch(ms, true);
      }
      if (!contains(before, tip) || remoteTip(ms) === tip) {
        run(['update-ref', `refs/agent-board/before-${before.slice(0, 10)}`, before], { allow: true });
        rewritten = before;
      }
    }
    // Together they are one process. If another agent holds the lock on one of them, neither happens, so try each.
    if (!settle(...(before === tip ? [] : [`update ${CACHE} ${tip}`]), `delete ${temp}`)) {
      run(['update-ref', '-d', temp], { allow: true });
      run(['update-ref', CACHE, tip], { allow: true });
    }
    looked(tip);
    return tip;
  }

  /** That the remote's newest entry was this one, just now. */
  const looked = (tip) => remember('read', { tip, at: Date.now(), from: `${remote} ${ref}` });
  /** The newest entry, when this clone read or wrote it a moment ago. */
  function justRead(most = JUST_READ) {
    const last = recall('read');
    const age = Date.now() - (last?.at ?? 0);
    return last?.from === `${remote} ${ref}` && age >= 0 && age < most && last.tip === known() ? last.tip : null;
  }

  // Only the first parents are the log. A merge commit could keep the old entries as ancestors and still hide them.
  const lines = new Map(); // what comes before a commit never changes
  const line = (tip) => {
    if (!lines.has(tip)) lines.set(tip, run(['rev-list', '--first-parent', tip, '--']).out.split('\n').filter(Boolean));
    return lines.get(tip);
  };
  const contains = (tip, commit) => line(tip).includes(commit);
  /** The newest entry's commit on the remote, or null for none. Not being able to ask is an error, never "none". */
  const remoteTip = (ms) => run(['ls-remote', remote, ref], { ms }).out.split(/\s/)[0] || null;

  /** Every entry, oldest first. An oversized one is never read, so it can't slow everyone down. */
  function entries(tip) {
    if (!tip) return [];
    const ids = line(tip).toReversed();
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
    if (all.length && !opens(all[0].raw)) throw new BoardError(`${ref} on ${remote} holds something other than a board, so it was left alone.`);
    return { ...replay(all), tip };
  }

  /**
   * Adds one entry, or a list of them. `make(board)` returns it, or throws `Refused`; it runs again on the newest log each time someone
   * else got in first, so a claim that lost the race is refused by the same rule as a late one.
   *
   * The first try goes by what this clone read a moment ago, which saves a trip to the remote. That's as safe as asking
   * again: the push names the entry it goes by, and git turns it down unless that is still the newest one there. A
   * refusal is only final after a look at the remote, because what it's based on may just have changed.
   */
  function append(make, { create = false, fresh = false, some = false } = {}) {
    let same = 0;
    let ahead = null; // what a lost first try found there: new enough to go on with, and a trip saved
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const guess = attempt === 0 && !create ? justRead() : null;
      const tip = guess ?? ahead ?? fetch();
      ahead = null;
      if (!tip && !(create && (fresh || !deleted))) throw new BoardError(missing());
      const board = read(tip);
      let entry;
      let commit = tip;
      let { all } = latest;
      const chain = [];
      const refused = []; // with `some`, those the board turns down are left out, and the others go on
      try {
        // Several at once go up in one push, so either all of them are on the board or none is.
        const asked = [make(board)].flat();
        let on = board;
        for (const [i, one] of asked.entries()) {
          const last = some || i === asked.length - 1;
          try {
            entry = decide(on, typeof one === 'function' ? one(on) : one, now()); // a function when it goes by one before it
          } catch (error) {
            if (!some || guess || !(error instanceof Refused)) throw error;
            refused.push([i, error]);
            continue;
          }
          const made = write(commit, entry, all, last);
          commit = made.commit;
          chain.unshift(commit);
          all = [...all, { id: commit, raw: JSON.parse(made.json) }];
          if (i < asked.length - 1) on = { ...replay(all), tip: commit };
        }
      } catch (error) {
        if (guess && error instanceof Refused) continue;
        throw error;
      }
      if (commit === tip) return { board, before: board, refused };
      const pushed = push(commit, tip ?? '');
      if (pushed.ok && !wentHome(pushed)) {
        const there = fetch();
        if (!there || !contains(there, commit)) throw new BoardError(FORKED);
        return { entry, board: read(there), before: board, refused };
      }
      if (pushed.ok) {
        run(['update-ref', CACHE, commit], { allow: true });
        looked(commit);
        // These entries are the only new ones, so there is no need to read the others again.
        lines.set(commit, [...chain, ...(tip ? line(tip) : [])]);
        latest = { tip: commit, all };
        return { entry, board: read(commit), before: board, refused };
      }
      // Look at the log, not only at git's words: the connection can drop after the entry got in, and the words for a
      // lost race differ by server.
      const why = `${pushed.out}\n${pushed.err}`;
      let there;
      try {
        there = fetch();
      } catch (error) {
        if (NEVER_SENT.test(why)) throw error;
        throw new BoardError(`Writing to ${remote} was cut off: ${reason(why)} It may have been written. Look before trying again: status`, why);
      }
      if (there && contains(there, commit)) return { entry, board: read(there), before: board, refused };
      // The first try went by what this clone knew. Losing that one says nothing about a race.
      if (guess && there !== tip) {
        ahead = there;
        continue;
      }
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
  const push = (commit, expect) => {
    const to = remote === '.' ? null : address();
    return { to, ...run(['push', '--porcelain', '--no-verify', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', ...(expect === undefined ? [] : [`--force-with-lease=${ref}:${expect}`]), to ?? remote, `${commit}:${ref}`], { allow: true, late: true }) };
  };

  /**
   * The address this reads from, when nothing sends pushes anywhere else, or null. A push that is given the address, and
   * not the remote's name, can't be pointed somewhere else by a setting that changes at that moment.
   */
  function address() {
    const own = `remote.${remote}.`;
    const [url, ...more] = configs(`${own}url`);
    if (!url || more.length || rewrites('insteadof') || rewrites('pushinsteadof')) return null;
    // Any other setting on the remote may matter to the push, and only its name brings that along.
    if ([...allConfigs().keys()].some((key) => key.startsWith(own) && !PLAIN.has(key.slice(own.length)))) return null;
    // Something that could be read as an option or a remote's name, or that holds a password.
    return /^-/.test(url) || !/[:/\\]/.test(url) || /^https?:.*@/i.test(url) ? null : url;
  }

  /**
   * Whether a push surely went where this reads from. If not, it may still have: only a look at the board there can tell.
   * Git prints where it went, without the name in front of an "@", so the settings are read again as well: a rule added
   * since then rewrites an address too.
   */
  function wentHome({ to, out }) {
    if (remote === '.') return true;
    settings = null;
    if (!to || address() !== to) return false;
    const went = [...out.matchAll(/^To (.+)$/gm)].map(([, url]) => url);
    return went.length === 1 && [to, to.replace(/^(\w+:\/\/)?[^/@]*@/, '$1')].includes(went[0]);
  }

  /** Puts a log this clone has read on the remote: after someone deleted it there, or to move it somewhere else. */
  function restore(tip) {
    const pushed = push(tip);
    if (!pushed.ok) throw new BoardError(`The board couldn't be written to ${remote}: ${reason(`${pushed.out}\n${pushed.err}`)}`);
    if (!wentHome(pushed)) {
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

  const keep = (text) => run(['hash-object', '-w', '--stdin'], { input: text }).out.trim();
  function write(parent, entry, before, last = true) {
    // The one file every entry has. On a branch, Vercel would build a preview for each entry: it ignores [skip ci], but
    // it reads this from the commit itself. Every entry has it, so a board that moves to a branch isn't built either.
    // It's the same each time, so git almost always has it. Then only its name is needed.
    const files = [`100644 blob ${parent ? nameOf(QUIET, parent) : keep(QUIET)}\tvercel.json`];
    if (last && ref.startsWith('refs/heads/')) {
      const page = render(replay([...before, { id: 'new', raw: entry }]), entry.at, { activity: activity() });
      files.push(`100644 blob ${keep(page)}\tREADME.md`);
    }
    const input = `${files.join('\n')}\n`;
    let tree = run(['mktree'], { input, allow: true }).out.trim();
    if (!tree) {
      keep(QUIET);
      tree = run(['mktree'], { input }).out.trim();
    }
    // Plain ASCII, so no commit encoding setting can change what was written. On GitHub, "#12" or "@sam" in a commit
    // message would post on that issue or notify that person, so those two are spelled out as well.
    // The random part keeps two agents that write the same words in the same second from making the same commit: git
    // would tell both of them their push went through.
    const json = JSON.stringify({ ...entry, n: randomBytes(6).toString('hex') }).replace(/[#@\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const message = `${headline(entry)}${ref.startsWith('refs/heads/') ? ' [skip ci]' : ''}\n\n${json}\n`;
    // Everyone skips an entry over the limit, so writing one would look like it worked. git adds a few lines of its own.
    if (Buffer.byteLength(message) > MAX_ENTRY - 4096 && entry.used) {
      delete entry.used; // the words matter more than the count
      return write(parent, entry, before, last);
    }
    if (Buffer.byteLength(message) > MAX_ENTRY - 4096) throw new BoardError('That is too much for one entry, and nobody would see it. Nothing was written. Say it shorter, or with fewer or shorter commands.');
    return { commit: run([...identity(), 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { input: message }).out.trim(), json };
  }

  /** The person's own git name and email, or a stand-in when this machine has none set. */
  function identity() {
    const set = config;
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
      const temp = file(`${name}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
      try {
        writeFileSync(temp, JSON.stringify(value));
        renameSync(temp, file(name));
      } finally {
        rmSync(temp, { force: true });
      }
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
    root: gitDir ? cwd : top.trim(),
    local,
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
    order: (tip) => line(tip).toReversed(),
    append,
    known,
    justRead,
    remoteTip,
    /** The last entry this clone had read before someone rewrote the shared log, if that has just been noticed. */
    rewritten: () => rewritten,
    git: run,
    config,
    rewrites,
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

/** The push never got as far as the other side, so nothing can have been written there. */
const NEVER_SENT = /does not appear to be a git repository|could not resolve host|connection refused|no route to host|permission denied \(|repository .*not found/i;

const VERBS = { add: 'added', claim: 'claimed', note: 'left notes on', stuck: 'is stuck on', say: 'wrote on', release: 'handed back', done: 'finished', check: 'is checking', confirm: 'confirmed', reject: 'sent back' };
/** Without "#": on GitHub, "Claude#2" in a commit message links issue 2. */
const headline = (entry) => {
  const who = label(entry.who).replaceAll('#', ' ');
  return entry.type === 'finding' ? `${who} found ${entry.name}` : entry.type === 'decision' ? `${who} ${{ suggest: 'suggests to decide', approve: 'decided', decline: 'left out the suggestion', end: 'ended the decision' }[entry.act]} ${entry.name}` : entry.type === 'settings' ? `${who} changed the settings` : entry.type === 'area' ? `${who} ${entry.clear ? 'cleared' : 'set'} area ${entry.area}` : `${who} ${VERBS[entry.type]} ${entry.task}`;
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

/** The one file every entry has, and the name git gives it, worked out here. A repository's ids are SHA-1 or SHA-256. */
const QUIET = '{"git":{"deploymentEnabled":false}}\n';
const nameOf = (text, like) => createHash(like.length === 64 ? 'sha256' : 'sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');

/** Settings on a remote that say nothing about how or where to push. */
const PLAIN = new Set(['url', 'fetch', 'tagopt', 'prune', 'prunetags', 'gh-resolved']);

/** The git commands that may talk to another computer. */
const REMOTE = new Set(['fetch', 'push', 'ls-remote']);

/** Git never stops to ask for a password here: nobody would see the question. English messages, so they can be read. */
function quietEnv(gitDir) {
  // With the first one, git reads what a commit really holds, whatever anyone here put in its place.
  // Without the last one, looking at the repository can hold its index for a moment, and a commit made just then fails.
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'false', LC_ALL: 'C', LANGUAGE: '', GIT_OPTIONAL_LOCKS: '0' };
  // A hook started by git carries these, and they would point us at the wrong repository or index.
  delete env.SSH_ASKPASS;
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  if (gitDir) env.GIT_DIR = gitDir;
  return env;
}

/** The same with limits for ssh, which gives up before we do. Otherwise it stays behind after git is stopped, still waiting. */
function sshEnv(env, timeout, own) {
  const limits = `-oBatchMode=yes -oConnectTimeout=${Math.min(10, Math.max(1, Math.floor(timeout / 1000) - 1))}`;
  // Only ssh itself takes these. A script of someone's own stays as it is.
  if (/^(?:\S*[\\/])?ssh(?:\.exe)?(?=\s|$)/i.test(env.GIT_SSH_COMMAND ?? '')) return { ...env, GIT_SSH_COMMAND: `${env.GIT_SSH_COMMAND} ${limits}` };
  if (env.GIT_SSH_COMMAND || env.GIT_SSH) return env;
  return { ...env, GIT_SSH_COMMAND: `${own || 'ssh'} ${limits}` };
}
