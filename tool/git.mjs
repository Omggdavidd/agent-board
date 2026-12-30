// The log, kept in the team's own git remote.
//
// Each entry is one commit with no files, on a ref of its own: the message is the entry, and the parent is the entry
// before it. A push that doesn't follow the newest entry is rejected by git, so when two agents write at once exactly
// one gets in, and the other reads the new log and decides again. Nothing here touches the working tree, the index,
// HEAD or a branch.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Refused, decide, label, replay } from './rules.mjs';

/** Something outside the rules went wrong: no network, no permission, not a repository. */
export class BoardError extends Error {}

const CACHE = 'refs/agent-board/seen'; // the newest entry this clone has read; keeps the commits from being collected
const TRIES = 40;

export function openLog({ cwd = process.cwd(), ref, remote, timeout = 30_000 }) {
  const env = quietEnv(cwd);
  const run = (args, { input, allow = false, ms = timeout } = {}) => {
    const done = spawnSync('git', args, { cwd, input, encoding: 'utf8', timeout: ms, maxBuffer: 1 << 29, env, windowsHide: true });
    if (done.error?.code === 'ENOENT') throw new BoardError('git is not installed.');
    if (done.error?.code === 'ETIMEDOUT') throw new BoardError(`git took longer than ${Math.round(ms / 1000)} s.`);
    if (done.error) throw new BoardError(`git failed: ${done.error.message}`);
    if (done.status !== 0 && !allow) throw new BoardError(lastLine(done.stderr) || `git ${args[0]} failed.`);
    return { ok: done.status === 0, out: done.stdout, err: done.stderr };
  };

  const dir = path.resolve(cwd, run(['rev-parse', '--git-common-dir']).out.trim());
  const local = path.join(dir, 'agent-board'); // this clone's own notes: never pushed
  const known = () => run(['rev-parse', '--verify', '--quiet', `${CACHE}^{commit}`], { allow: true }).out.trim() || null;

  let rewritten = null;

  /** The newest entry on the remote, or null when there is no board yet. */
  function fetch(ms = timeout, again = false) {
    const temp = `refs/agent-board/fetch-${process.pid}-${randomBytes(4).toString('hex')}`;
    const got = run(
      ['fetch', '--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', remote, `+${ref}:${temp}`],
      { allow: true, ms },
    );
    if (!got.ok) {
      if (/couldn't find remote ref/i.test(got.err)) return null;
      throw new BoardError(`The board couldn't be read from ${remote}: ${lastLine(got.err)}`);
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

  const contains = (tip, commit) => run(['merge-base', '--is-ancestor', commit, tip], { allow: true }).ok;
  const remoteTip = (ms) => run(['ls-remote', remote, ref], { allow: true, ms }).out.split(/\s/)[0] || null;

  function entries(tip) {
    if (!tip) return [];
    const { out } = run(['-c', 'log.showSignature=false', 'log', '-z', '--first-parent', '--reverse', '--no-color', '--no-notes', '--encoding=UTF-8', '--format=%H%n%B', tip, '--']);
    return out.split('\0').filter(Boolean).map((record) => {
      const [id, ...lines] = record.trimEnd().split('\n');
      let raw = null;
      try {
        raw = JSON.parse(lines.at(-1) ?? '');
      } catch {
        // Not an entry of ours. `replay` skips it.
      }
      return { id, raw };
    });
  }

  const read = (tip) => ({ ...replay(entries(tip)), tip });

  /**
   * Adds one entry. `make(board)` returns it, or throws `Refused`; it runs again on the newest log each time someone
   * else got in first, so a claim that lost the race is refused by the same rule as a late one.
   */
  function append(make, { create = false } = {}) {
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const tip = fetch();
      if (!tip && !create) throw new BoardError('There is no board in this repository yet. Run: init');
      const board = read(tip);
      const entry = decide(board, make(board), Date.now());
      const commit = write(tip, entry);
      const pushed = run(
        ['-c', 'core.hooksPath=/dev/null', 'push', '--porcelain', '--no-verify', '--no-follow-tags', '--no-signed', '--recurse-submodules=no', remote, `${commit}:${ref}`],
        { allow: true },
      );
      if (pushed.ok) {
        run(['update-ref', CACHE, commit], { allow: true });
        return { entry, board: read(commit), before: board };
      }
      // Look at the log, not only at git's words: the connection can drop after the entry got in, and the words for a
      // lost race differ by server.
      const why = `${pushed.out}\n${pushed.err}`;
      let now;
      try {
        now = fetch();
      } catch {
        throw new BoardError(`The board couldn't be written to ${remote}: ${reason(why)}`);
      }
      if (now && contains(now, commit)) return { entry, board: read(now), before: board };
      if (now === tip && !LOST_RACE.test(why)) throw new BoardError(`The board couldn't be written to ${remote}: ${reason(why)}`);
      pause(Math.random() * Math.min(1500, 60 * 2 ** Math.min(attempt, 5)));
    }
    throw new BoardError('Too many agents are writing at once. Nothing was written; try again.');
  }

  function write(parent, entry) {
    const tree = run(['hash-object', '-w', '-t', 'tree', '--stdin'], { input: '' }).out.trim();
    // Plain ASCII, so no commit encoding setting can change what was written.
    // The random part keeps two agents that write the same words in the same second from making the same commit: git
    // would tell both of them their push went through.
    const json = JSON.stringify({ ...entry, n: randomBytes(6).toString('hex') }).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const input = `${headline(entry)}${ref.startsWith('refs/heads/') ? ' [skip ci]' : ''}\n\n${json}\n`;
    return run([...identity(), 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], { input }).out.trim();
  }

  /** The person's own git name and email, or a stand-in when this machine has none set. */
  function identity() {
    const set = (key) => run(['config', '--get', key], { allow: true }).out.trim();
    return [...(set('user.name') ? [] : ['-c', 'user.name=agent-board']), ...(set('user.email') ? [] : ['-c', 'user.email=agent-board@localhost'])];
  }

  const file = (name) => path.join(local, name);
  return {
    root: run(['rev-parse', '--show-toplevel']).out.trim(),
    remote,
    ref,
    fetch,
    read,
    append,
    known,
    remoteTip,
    /** The last entry this clone had read before someone rewrote the shared log, if that has just been noticed. */
    rewritten: () => rewritten,
    git: run,
    config: (key) => run(['config', '--get', key], { allow: true }).out.trim() || null,
    recall(name) {
      try {
        return JSON.parse(readFileSync(file(name), 'utf8'));
      } catch {
        return null;
      }
    },
    remember(name, value) {
      // These notes only save time and avoid repeats. In an agent's sandbox .git can be read-only; go on without them.
      try {
        mkdirSync(local, { recursive: true });
        const temp = file(`${name}.${process.pid}.tmp`);
        writeFileSync(temp, JSON.stringify(value));
        renameSync(temp, file(name));
      } catch (error) {
        if (!['EPERM', 'EACCES', 'EROFS'].includes(error.code)) throw error;
      }
    },
  };
}

// "fetch first" and "non-fast-forward" come from this side; the rest is the other side when two pushes land together.
const LOST_RACE = /fetch first|non-fast-forward|cannot lock ref|failed to update ref|reference already exists|incorrect old value|failed to lock/i;

const VERBS = { add: 'added', claim: 'claimed', note: 'left notes on', stuck: 'is stuck on', say: 'wrote on', release: 'handed back', done: 'finished', confirm: 'confirmed', reject: 'sent back' };
const headline = (entry) =>
  entry.type === 'finding' ? `${label(entry.who)} found ${entry.name}` : entry.type === 'settings' ? `${label(entry.who)} changed the settings` : `${label(entry.who)} ${VERBS[entry.type]} ${entry.task}`;

const lastLine = (text) => text.trim().split('\n').filter((line) => line.trim()).at(-1)?.trim() ?? '';
const reason = (text) => {
  const lines = text.split('\n').map((line) => line.trim());
  const line = lines.find((l) => /^!/.test(l)) ?? lines.find((l) => /^(fatal|error|remote):/i.test(l)) ?? lastLine(text);
  return line.replace(/\s+/g, ' ');
};

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Git never stops to ask for a password here: nobody would see the question. English messages, so they can be read. */
function quietEnv(cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'false', LC_ALL: 'C', LANGUAGE: '' };
  // A hook started by git carries these, and they would point us at the wrong repository or index.
  delete env.SSH_ASKPASS;
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) {
    const own = spawnSync('git', ['config', '--get', 'core.sshCommand'], { cwd, encoding: 'utf8', windowsHide: true }).stdout?.trim();
    env.GIT_SSH_COMMAND = `${own || 'ssh'} -oBatchMode=yes`;
  }
  return env;
}
