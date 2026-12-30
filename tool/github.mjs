// What GitHub can add: a page everyone in the repository can open, and who really pushed each entry. A name on the
// board is only what the writer typed. GitHub records the account behind every push to a branch, and that can't be
// typed. It keeps no such record for other refs, so this needs a board that lives on a branch.
import { spawnSync } from 'node:child_process';
import { clean, label } from './rules.mjs';

const AGAIN = 15_000; // after a try that failed or came back incomplete
const PAGES = 60; // of 100 pushes each; the time runs out first

/** Where this remote is on github.com, or null when it's somewhere else. */
export function place(log) {
  if (log.remote === '.') return null;
  // The address as written, then as git would use it: people shorten GitHub's to things like "gh:".
  const urls = [log.config(`remote.${log.remote}.url`) ?? '', log.git(['ls-remote', '--get-url', log.remote], { allow: true }).out.trim()];
  for (const url of urls) {
    const [, web, ssh, short, owner, name] = ADDRESS.exec(url) ?? [];
    const host = (web ?? ssh ?? short ?? '').toLowerCase();
    if (HOSTS.includes(host) || (!web && host && HOSTS.includes(realHost(host)))) return { path: `${owner}/${name}`, web: `https://github.com/${owner}/${name}` };
  }
  return null;
}
const HOSTS = ['github.com', 'www.github.com', 'ssh.github.com'];
const ADDRESS = /^(?:https?:\/\/(?:[^/@]*@)?([\w.-]+)(?::\d+)?\/|ssh:\/\/(?:[^/@]*@)?([\w.-]+)(?::\d+)?\/|(?:[^/@:]+@)?(\w[\w.-]*):\/?)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/i;

/** People with two accounts give GitHub another name in their ssh settings. This asks ssh, which only looks it up. */
const known = new Map();
function realHost(host) {
  if (!known.has(host)) known.set(host, /^hostname (\S+)$/m.exec(spawnSync('ssh', ['-G', '--', host], { encoding: 'utf8', timeout: 2_000, windowsHide: true }).stdout ?? '')?.[1]?.toLowerCase() ?? host);
  return known.get(host);
}

const branchOf = (log) => (log.ref.startsWith('refs/heads/') ? log.ref.slice('refs/heads/'.length) : null);

/** The page anyone who can open the repository can open, or null. */
export function online(log) {
  const at = branchOf(log) && place(log);
  return at ? `${at.web}/tree/${branchOf(log)}` : null;
}

/**
 * The GitHub account behind each entry, as { logins: Map(entry id => login), why }. Only a push that added exactly one
 * entry says who wrote it: someone who moves a board pushes everybody's. Uses the GitHub CLI's own sign-in, and never
 * sees its token. `why` says what stood in the way when nothing new could be learned.
 */
export function pushers(log, tip, { ms = 5_000, again = false } = {}) {
  const at = place(log);
  const branch = branchOf(log);
  if (!at || !branch) return { logins: new Map(), why: at ? 'this board is not on a branch' : 'the board is not on GitHub' };
  const ids = log.order(tip);
  const before = new Map(ids.map((id, i) => [id, ids[i - 1] ?? null]));
  // An address and a branch: the same entries may sit in two repositories, pushed there by different people.
  const source = `${at.path} ${branch}`;
  const last = log.recall('pushers');
  const saved = last?.source === source ? last : {};
  const logins = new Map(Object.entries(saved.logins ?? {}).filter(([id]) => before.has(id)));
  const age = Date.now() - (saved.at ?? 0);
  if (saved.tip === tip || (!again && saved.tried === tip && age >= 0 && age < AGAIN)) return { logins, why: saved.why ?? null };
  let why = null;
  let { whole = false, next = null } = saved;
  // The newest pushes come first. A clone that has read them all, or got part of the way down, has only the new ones to
  // read at the top, and then goes on from where it stopped.
  let top = whole || !!next;
  let cursor = null;
  const until = Date.now() + ms;
  const read = new Map(logins);
  for (let page = 0; page < PAGES; page += 1) {
    const address = `repos/${at.path}/activity?ref=${encodeURIComponent(log.ref)}&per_page=100${cursor ? `&after=${cursor}` : ''}`;
    let got = ask(address, until - Date.now());
    if (got.passing) got = ask(address, until - Date.now()); // one bad answer in a while is normal
    if (!got.rows) {
      why = got.why;
      break;
    }
    let news = 0;
    for (const row of got.rows) {
      const login = row?.actor?.login;
      if (!before.has(row?.after) || typeof login !== 'string' || !/^[\w.-]+(?:\[bot\])?$/.test(login)) continue;
      const parent = before.get(row.after);
      // The push that made the branch says nothing either: it may have moved a board here.
      if (!parent || row.before !== parent) continue;
      if (!read.has(row.after)) news += 1;
      read.set(row.after, login);
    }
    cursor = got.next;
    if (top && (news === 0 || !cursor)) {
      top = false;
      cursor = whole ? null : next;
    }
    if (!top) next = cursor;
    if (!cursor) {
      whole = true;
      break;
    }
  }
  // Stopped among the new ones: keep none of them, or the next look would take the gap below for something it had read.
  const kept = top ? logins : read;
  log.remember('pushers', { source, at: Date.now(), tried: tip, tip: whole && !top && !why && read.has(tip) ? tip : null, whole, next, why, logins: Object.fromEntries(kept) });
  return { logins: read, why };
}

function ask(address, ms) {
  if (ms <= 0) return { why: 'GitHub took too long' };
  const done = spawnSync('gh', ['api', '--include', '--hostname', 'github.com', address], { encoding: 'utf8', timeout: ms, maxBuffer: 1 << 26, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_DEBUG: '' } });
  if (done.error?.code === 'ENOENT') return { why: "the GitHub CLI (gh) isn't installed" };
  if (done.error) return { why: 'GitHub took too long' };
  if (/auth login|HTTP 401/i.test(done.stderr)) return { why: "gh isn't signed in: gh auth login" };
  if (/HTTP 404/.test(done.stderr)) return { why: "gh is signed in as an account that can't see this repository" };
  if (done.status !== 0) return { passing: true, why: `gh said: ${clean(done.stderr.trim().split('\n').at(-1), 160) || `nothing, and stopped with ${done.status ?? done.signal}`}` };
  const [, head = '', body = ''] = /^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(done.stdout) ?? [];
  try {
    const rows = JSON.parse(body);
    // GitHub gives the address of the next page. Only its cursor is used, so an answer can't send us anywhere else.
    if (Array.isArray(rows)) return { rows, next: /^link:.*[?&]after=([\w%=.-]+)[^>]*>;\s*rel="next"/im.exec(head)?.[1] ?? null };
  } catch {
    // Said below.
  }
  return { passing: true, why: 'GitHub answered with something other than its record' };
}

/** Puts each account on the board. The tasks share these `who` objects with the entries, so they show it too. */
export function withLogins(board, logins) {
  for (const event of board.events) if (logins.has(event.id)) event.who.login = logins.get(event.id);
  return board;
}

/** What the accounts show that the names hide. */
export function doubts(board) {
  const accounts = new Map();
  for (const { who } of board.events) {
    if (!who.login) continue;
    const key = who.person.toLowerCase();
    if (!accounts.has(key)) accounts.set(key, { person: who.person, logins: new Set() });
    accounts.get(key).logins.add(who.login);
  }
  const out = [];
  for (const { person, logins } of accounts.values()) if (logins.size > 1) out.push(`Entries by "${person}" came from ${logins.size} GitHub accounts: ${[...logins].map((l) => `@${l}`).join(', ')}.`);
  for (const task of board.tasks.values()) if (sameAccount(task)) out.push(`${task.id}: ${label(task.result.who)} and ${label(task.check.who)} are different names, but one GitHub account, @${task.check.who.login}, pushed both the work and the check.`);
  return out;
}

/** Two people's names on work and check, and one account behind both. */
const sameAccount = ({ result, check, state }) => state === 'done' && !!check?.who.login && check.who.login === result?.who.login && check.who.person.toLowerCase() !== result.who.person.toLowerCase();
