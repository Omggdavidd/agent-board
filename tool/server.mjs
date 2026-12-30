// The board at an address of its own, for a team that wants one. It reads the board's branch over GitHub's API and
// keeps it in memory: no database, no clone, and nothing on the way of anyone who writes. It can't change anything.
//
//   node .agent-board/server.mjs      on any computer that runs Node
//   export default                    for Vercel, which finds a file called server.mjs by itself
//
// How to set it up: docs/hosting.md in the tool's own repository.
import { createHash, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { HEAD, asset, forPage } from './page.mjs';
import { readEvent, replay } from './rules.mjs';

const EVERY = 10_000; // one look at GitHub serves everyone for this long
const EVERY_BARE = 90_000; // without a token GitHub allows 60 requests an hour, and "nothing new" counts as one
const FIRST = 25_000; // how long the first look may take
const LATER = 8_000; // after that there is a copy to show, so nobody has to wait long
const TOGETHER = 5; // pages asked for at once: GitHub wants few
const PAGE = 100; // the most it gives in one
const LONGEST = 2 * 3_600_000; // GitHub's limit starts over every hour
const MAX_ENTRY = 64 * 1024; // as in git.mjs; `entry` says where the two can still differ
const WRONG = 1_000; // how long a wrong password waits for its answer
const WAITING = 100; // wrong ones that may wait at once
const SHORTEST = 20; // the wait slows nobody who opens many connections, so this is the protection
const zip = promisify(gzip);
const SIGN_IN = { 'www-authenticate': 'Basic realm="Agent board", charset="UTF-8"' };
const SAFE = { ...HEAD, 'strict-transport-security': 'max-age=31536000' };

/** Something to tell whoever looks at the page. Only our own words: another error's could hold the token. */
class Problem extends Error {}

/** What the environment says, as { ...settings, locked, wrong }: `locked` is why nobody may see anything. */
export function settings(env) {
  const get = (name) => (env[name] ?? '').trim();
  const [repo, branch, token, password, api] = [get('BOARD_REPO'), get('BOARD_BRANCH') || 'agent-board', get('GITHUB_TOKEN'), get('BOARD_PASSWORD'), get('BOARD_API')];
  const locked = !password
    ? get('BOARD_OPEN') !== 'yes' && `This board has no password yet, so it shows nothing. Set BOARD_PASSWORD to one of ${SHORTEST} characters or more where this runs, and start it again. To let anyone with the address read the board: BOARD_OPEN=yes`
    : password.length < SHORTEST && `BOARD_PASSWORD is too short, so this shows nothing. It needs ${SHORTEST} characters or more.`;
  const wrong = !/^[\w-]+\/[\w.-]+$/.test(repo) || /\/\.{1,2}$/.test(repo)
    ? 'Set BOARD_REPO to the repository on GitHub that has the board, as owner/name.'
    : !/^[\w-][\w./-]*$/.test(branch) || branch.includes('..')
      ? "BOARD_BRANCH isn't a branch's name."
      : /[^\x21-\x7e]/.test(token)
        ? "GITHUB_TOKEN has something in it that a token can't have. Copy it again."
        : // For tests. Anywhere else would be sent the token.
          api && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(api)
          ? 'BOARD_API can only be an address on this computer.'
          : null;
  return { repo, branch, token, password, api: api || 'https://api.github.com', locked: locked || null, wrong };
}

/** The log as GitHub gives it, always the newest that could be read. `look` gives { board, problem }. */
export function reader({ repo, branch, token, api }, { every = token ? EVERY : EVERY_BARE, first = FIRST, later = LATER } = {}) {
  let have = { etag: null, all: [], board: null, problem: null };
  let problem = null;
  let at = -Infinity;
  let until = 0; // GitHub said not to ask before then
  let looking = null;

  /** One page of commits, newest first, or null when nothing changed since `etag`. */
  async function ask(from, page, signal, etag) {
    let reply;
    let rows;
    let limit = false;
    try {
      reply = await fetch(`${api}/repos/${repo}/commits?sha=${encodeURIComponent(from)}&per_page=${PAGE}&page=${page}`, {
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'agent-board', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(etag ? { 'if-none-match': etag } : {}) },
        redirect: 'manual', // the token goes to the address above and nowhere else
        signal,
      });
      if (reply.ok) rows = await reply.json();
      else limit = /rate limit/i.test(await reply.text()); // some of its limits are only told apart by their words
    } catch (error) {
      if (signal.aborted) throw new Problem('GitHub took too long to answer.');
      throw new Problem(error instanceof SyntaxError ? ODD : "GitHub couldn't be reached.");
    }
    if (reply.status === 304 && etag) return null;
    if (!reply.ok) throw new Problem(refused(reply, limit));
    if (!Array.isArray(rows) || !rows.every((row) => ID.test(row?.sha) && Array.isArray(row.parents))) throw new Problem(ODD);
    const link = reply.headers.get('link') ?? '';
    const last = Number(/[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link)?.[1] ?? (/rel="next"/.test(link) ? page + 1 : page));
    return { rows, last, etag: reply.headers.get('etag') };
  }

  function refused({ status, headers }, limit) {
    const wait = Number(headers.get('retry-after') ?? NaN);
    const spent = headers.get('x-ratelimit-remaining') === '0';
    if (status === 429 || (status === 403 && (spent || wait >= 0 || limit))) {
      const reset = Number(headers.get('x-ratelimit-reset')) * 1000 - Date.now();
      // GitHub's own rule: what it says, or else a minute.
      const ms = Math.min(LONGEST, wait >= 0 ? wait * 1000 : spent && reset > 0 ? reset : 60_000);
      until = Math.max(until, Date.now() + ms);
      return `GitHub's limit on requests is used up until ${new Date(until).toISOString().slice(11, 16)} UTC.${token ? '' : ' With a GITHUB_TOKEN it is much higher.'}`;
    }
    if (status === 401) return "GitHub didn't accept GITHUB_TOKEN. It may have expired: make a new one.";
    if (status === 403) return `GITHUB_TOKEN may not read ${repo}. It needs Contents: read-only on that repository.`;
    if (status >= 300 && status < 400) return `GitHub says ${repo} has moved. Set BOARD_REPO to its new name.`;
    if ([404, 409, 422].includes(status)) return `GitHub shows no branch called ${branch} in ${repo}. ${token ? "Is the name right, and does GITHUB_TOKEN's access cover that repository?" : 'A private repository needs a GITHUB_TOKEN.'}`;
    return `GitHub answered with an error (${status}).`;
  }

  /**
   * Everything on the first look; after that what is new, back to an entry we have. A commit's name says what came before
   * it, so from there on the copy is right, and a log that was rewritten just meets it further down, or never.
   */
  async function load() {
    const signal = AbortSignal.timeout(have.board ? later : first);
    const top = await ask(branch, 1, signal, have.etag);
    if (!top) return;
    const known = new Map(have.all.map(({ id }, i) => [id, i]));
    const got = new Map();
    const take = ({ rows }) => rows.forEach((row) => got.set(row.sha, row));
    take(top);
    const tip = top.rows[0]?.sha;
    const fresh = [];
    let { last } = top;
    let next = 2;
    let id = tip;
    // Only the first parents are the log, as in git.mjs: a merge could bring in entries that were never on it.
    while (id && !known.has(id)) {
      const row = got.get(id);
      if (row) {
        fresh.push({ id, raw: entry(row) });
        id = row.parents[0]?.sha;
        continue;
      }
      if (next > last) throw new Problem(ODD);
      // By the newest entry's name and not the branch's, so one that is written meanwhile can't move the pages.
      const pages = Array.from({ length: Math.min(known.size && next === 2 ? 1 : TOGETHER, last - next + 1) }, (_, i) => next + i);
      const more = await Promise.all(pages.map((page) => ask(tip, page, signal)));
      more.forEach(take);
      next += pages.length;
      last = Math.max(last, more.at(-1).last);
    }
    const all = [...have.all.slice(0, id ? known.get(id) + 1 : 0), ...fresh.reverse()];
    // Kept even when it isn't a board, or every look would read all of it again.
    const isBoard = all.length && readEvent(all[0].raw);
    have = { etag: top.etag, all, board: isBoard ? replay(all) : have.board, problem: isBoard ? null : `The branch ${branch} in ${repo} holds something other than a board.` };
  }

  /** Everyone who asks at the same moment gets the same look. */
  function look() {
    if (looking) return looking;
    if (Date.now() - at < every || Date.now() < until) return Promise.resolve(last());
    at = Date.now();
    const before = problem;
    looking = load()
      .then(() => (problem = have.problem))
      .catch((error) => (problem = error instanceof Problem ? error.message : 'The board could not be worked out from what GitHub sent.'))
      .then(() => {
        looking = null;
        if (problem && problem !== before) console.error(problem);
        return last();
      });
    return looking;
  }
  const last = () => ({ board: have.board, problem });
  return { look, last };
}
const ODD = 'GitHub answered with something other than its list of commits.';
const ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * The entry in a commit, or null. git.mjs goes by the size of the whole commit, so that is put together again here.
 * GitHub doesn't list every header a commit can have. An entry that's only too big because of another one, which the
 * board never writes, counts here and in no clone.
 */
function entry({ parents, commit }) {
  try {
    const { message, tree, author, committer, verification } = commit;
    const by = (who) => `${who.name} <${who.email}> ${Date.parse(who.date) / 1000} +0000\n`;
    const signed = verification?.signature ? `gpgsig ${verification.signature.trimEnd().replaceAll('\n', '\n ')}\n` : '';
    const whole = `tree ${tree.sha}\n${parents.map(({ sha }) => `parent ${sha}\n`).join('')}author ${by(author)}committer ${by(committer)}${signed}\n${message.trimEnd()}\n`;
    return Buffer.byteLength(whole) > MAX_ENTRY ? null : JSON.parse(message.trimEnd().split('\n').at(-1));
  } catch {
    return null; // Not an entry of ours. `replay` skips it.
  }
}

const hash = (text) => createHash('sha256').update(text).digest();

/** Answers one request, for node:http and for Vercel alike. */
export function site(env, options = {}) {
  const set = settings(env);
  const log = reader(set, options);
  const { wrongWait = WRONG } = options;
  const password = hash(set.password);
  const at = () => ({ repo: set.repo.split('/')[1], now: Date.now(), online: `https://github.com/${set.repo}/tree/${set.branch}` });
  let waiting = 0;

  /** Any name will do; what counts is what comes after the first ":". null when the browser hasn't asked for it yet. */
  const typed = (header) => {
    const [, code] = /^basic +([\w+/=-]+) *$/i.exec(header ?? '') ?? [];
    return code ? Buffer.from(code, 'base64').toString().replace(/^[^:]*:?/, '').trim() : null;
  };

  return async function answer(request, response) {
    const send = async (status, type, text, more = {}) => {
      // An open page asks for the whole board every ten seconds, and it packs down to a fraction.
      const small = text.length > 1_000 && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '');
      const body = small ? await zip(text) : Buffer.from(text);
      response.writeHead(status, { ...SAFE, ...more, ...(small ? { 'content-encoding': 'gzip' } : {}), 'content-type': `${type}; charset=utf-8`, 'content-length': body.length }).end(request.method === 'HEAD' ? undefined : body);
    };
    const say = (status, text, more) => send(status, 'text/plain', `${text}\n`, more);
    try {
      const [url] = request.url.split('?');
      if (request.method !== 'GET' && request.method !== 'HEAD') return say(405, 'This page only reads.', { allow: 'GET, HEAD' });
      if (url === '/health') return say(200, 'ok');
      if (set.locked) return say(503, set.locked);
      if (set.password) {
        const given = typed(request.headers.authorization);
        if (given === null) return say(401, 'This board needs its password.', SIGN_IN);
        if (!timingSafeEqual(hash(given), password)) {
          // Only wrong ones ever wait or are cut off. A limit that counted tries could be used to keep the team out.
          if (waiting >= WAITING) return response.destroy();
          waiting += 1;
          await new Promise((resolve) => setTimeout(resolve, wrongWait));
          waiting -= 1;
          return say(401, "That isn't this board's password.", SIGN_IN);
        }
      }
      if (set.wrong) return say(503, set.wrong);
      const file = asset(url);
      if (file) return await send(200, ...file);
      if (url !== '/board.json' && url !== '/last.json') return say(404, 'Not here.');
      const { board, problem } = url === '/last.json' ? log.last() : await log.look();
      return await send(200, 'application/json', JSON.stringify(forPage(board, null, problem, at())));
    } catch (error) {
      console.error(`An answer failed: ${error.name}`); // its words could hold something from the board
      if (!response.headersSent) await say(500, 'Something went wrong here.');
      else response.destroy();
    }
  };
}

// Vercel only brings along files it can see are used. page.mjs reads these two by a name it works out.
export const FILES = [new URL('./browser.mjs', import.meta.url), new URL('./logos.mjs', import.meta.url)];

let own;
/** Importing this file does nothing. The first request reads the settings. */
export default function board(request, response) {
  own ??= site(process.env);
  return own(request, response);
}

const started = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (started()) {
  const { locked, wrong, password, repo } = settings(process.env);
  const port = Number(process.env.PORT || 8080);
  if (locked || wrong) {
    console.error(locked ?? wrong);
    process.exit(1);
  }
  const server = createServer(board);
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is taken. Set PORT to another one.` : `This couldn't listen on port ${port}: ${error.code}`);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => console.log(`The board of ${repo} is on port ${port}, ${password ? 'behind its password' : 'open to anyone who can reach it'}.`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));
}
