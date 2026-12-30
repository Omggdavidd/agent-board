import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, request as ask } from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openLog } from '../tool/git.mjs';
import { forPage } from '../tool/page.mjs';
import { reader, settings, site } from '../tool/server.mjs';
import { bare, exec, git, repo, WINDOWS } from './helpers.mjs';

const TOKEN = 'github_pat_test';
const PASSWORD = 'correct horse battery';
const START = Date.now() - 86_400_000;
const sha = (text) => createHash('sha1').update(text).digest('hex');
const said = console.error;
const logged = [];
console.error = (...parts) => logged.push(parts.join(' ')); // problems are written down for whoever runs it
after(() => (console.error = said));

/** A commit as GitHub's API gives it. */
const commit = (id, parents, message, more = {}) => {
  const by = { name: 'Sam', email: 'sam@example.test', date: new Date(START).toISOString() };
  return { sha: id, parents: parents.map((one) => ({ sha: one })), commit: { message, tree: { sha: sha('tree') }, author: by, committer: by, verification: { signature: null }, ...more } };
};
const entry = (i, more = {}) => `Sam found f${i}\n\n${JSON.stringify({ v: 1, type: 'finding', who: { person: 'Sam' }, at: START + i * 1000, name: `f${i}`, state: 'untested', text: `Number ${i}`, ...more })}`;
/** `n` entries on top of `below`, oldest first. */
function chain(n, below = [], salt = '') {
  const all = [...below];
  for (let i = below.length; i < below.length + n; i += 1) all.push(commit(sha(`${salt}${i}`), i ? [all[i - 1].sha] : [], entry(i)));
  return all;
}

const open = [];
after(() => open.forEach((server) => (server.close(), server.closeAllConnections())));
const listen = async (handler) => {
  const server = createServer(handler);
  open.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
};

/** A stand-in for GitHub. `log` is oldest first; `answer(request, response)` may take over by returning true. */
async function github(log, { ms = 0 } = {}) {
  const hub = { log, asked: [], most: 0, answer: null, ms };
  let now = 0;
  hub.api = await listen(async (request, response) => {
    const url = new URL(request.url, 'http://x');
    const [from, size, page] = ['sha', 'per_page', 'page'].map((name) => url.searchParams.get(name));
    hub.asked.push({ path: url.pathname, from, page: Number(page), headers: request.headers });
    hub.most = Math.max(hub.most, (now += 1));
    if (hub.ms) await new Promise((resolve) => setTimeout(resolve, hub.ms));
    now -= 1;
    if (hub.answer?.(request, response)) return;
    const newest = hub.log.toReversed();
    const start = from === 'agent-board' ? 0 : newest.findIndex((one) => one.sha === from);
    if (url.pathname !== '/repos/acme/app/commits' || start < 0 || !newest.length) return response.writeHead(404).end('{"message":"Not Found"}');
    const all = newest.slice(start);
    const etag = `W/"${all[0].sha}-${page}"`;
    if (request.headers['if-none-match'] === etag) return response.writeHead(304, { etag }).end();
    const pages = Math.ceil(all.length / size);
    const link = page < pages ? { link: `<${hub.api}/repositories/1/commits?sha=x&per_page=${size}&page=${+page + 1}>; rel="next", <${hub.api}/repositories/1/commits?sha=x&per_page=${size}&page=${pages}>; rel="last"` } : {};
    response.writeHead(200, { etag, ...link, 'content-type': 'application/json' }).end(JSON.stringify(all.slice((page - 1) * size, page * size)));
  });
  return hub;
}
const read = (hub, options = {}, more = {}) => reader({ repo: 'acme/app', branch: 'agent-board', token: TOKEN, api: hub.api, ...more }, { every: 0, ...options });
const names = ({ board }) => board.events.map((event) => event.name);
const upTo = (n) => Array.from({ length: n }, (_, i) => `f${i}`);
const env = (hub, more = {}) => ({ BOARD_REPO: 'acme/app', GITHUB_TOKEN: TOKEN, BOARD_PASSWORD: PASSWORD, BOARD_API: hub.api, ...more });
const basic = (password, name = 'me') => ({ authorization: `Basic ${Buffer.from(`${name}:${password}`).toString('base64')}` });

test('reads a log of any length, whole and in order, with few requests at once', async () => {
  for (const [n, asked] of [[1, 1], [100, 1], [101, 2], [950, 10]]) {
    const hub = await github(chain(n), { ms: 5 });
    const { board, problem } = await read(hub).look();
    assert.equal(problem, null);
    assert.deepEqual(names({ board }), upTo(n));
    assert.equal(hub.asked.length, asked);
    assert.ok(hub.most <= 5, `${hub.most} at once`);
    assert.deepEqual(hub.asked.map((one) => one.page).sort((a, b) => a - b), Array.from({ length: asked }, (_, i) => i + 1));
  }
});

test('asks GitHub the way it wants to be asked', async () => {
  const hub = await github(chain(101));
  await read(hub).look();
  for (const { headers } of hub.asked) {
    assert.equal(headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(headers['user-agent'], 'agent-board');
    assert.equal(headers.accept, 'application/vnd.github+json');
  }
  const nobody = await github(chain(1));
  await read(nobody, {}, { token: '' }).look();
  assert.equal(nobody.asked[0].headers.authorization, undefined);
});

test('after the first look it reads only what is new', async () => {
  const hub = await github(chain(950));
  const log = read(hub);
  await log.look();
  hub.asked = [];
  assert.equal((await log.look()).board.events.length, 950);
  assert.equal(hub.asked.length, 1);
  assert.ok(hub.asked[0].headers['if-none-match'], 'nothing new costs nothing');
  hub.log = chain(3, hub.log);
  hub.asked = [];
  assert.deepEqual(names(await log.look()), upTo(953));
  assert.equal(hub.asked.length, 1);
  hub.log = chain(140, hub.log);
  hub.asked = [];
  assert.deepEqual(names(await log.look()), upTo(1093));
  assert.equal(hub.asked.length, 2, 'as many pages as the new entries take, not all of them');
});

test('an entry written while the pages are read does not move them', async () => {
  const hub = await github(chain(300));
  hub.answer = () => {
    if (hub.asked.length === 1) setImmediate(() => (hub.log = chain(1, hub.log)));
    return false;
  };
  const log = read(hub);
  hub.ms = 20;
  assert.deepEqual(names(await log.look()), upTo(300));
  assert.deepEqual(names(await log.look()), upTo(301));
});

test('a log that was rewritten or cut short is followed', async () => {
  const hub = await github(chain(150));
  const log = read(hub);
  await log.look();
  hub.log = chain(120, [], 'other');
  assert.deepEqual(names(await log.look()), upTo(120));
  hub.log = [...hub.log.slice(0, 100), commit(sha('new'), [hub.log[99].sha], entry(500))];
  assert.deepEqual(names(await log.look()), [...upTo(100), 'f500']);
  hub.log = hub.log.slice(0, 40);
  assert.deepEqual(names(await log.look()), upTo(40));
});

test('ten people at the same moment are one look, and so is everyone within ten seconds', async () => {
  const hub = await github(chain(250), { ms: 20 });
  const log = reader({ repo: 'acme/app', branch: 'agent-board', token: TOKEN, api: hub.api });
  const all = await Promise.all(Array.from({ length: 10 }, () => log.look()));
  assert.equal(hub.asked.length, 3);
  assert.ok(all.every(({ board }) => board.events.length === 250));
  await log.look();
  assert.equal(hub.asked.length, 3);
});

test('the same board as the git reader gives, with merges, broken entries and ones that are too big', async () => {
  const { clones: [alex, sam] } = repo();
  const run = async (cwd, args, as = 'me') => {
    const done = await exec(cwd, args, { env: { AGENT_BOARD_AS: as } });
    assert.equal(done.code, 0, `${args.join(' ')}: ${done.err}`);
  };
  await run(alex, ['init', '--branch']);
  git(alex, 'add', '-A');
  git(alex, 'commit', '-q', '-m', 'board');
  git(alex, 'push', '-q', 'origin', 'HEAD:main');
  git(sam, 'pull', '-q', 'origin', 'main');
  await run(alex, ['area', 'web', '--does', 'Sam']);
  await run(alex, ['claim', 'api/limits', '--title', 'Limits per user, "quoted" & <b>\u00e9\u{1f600}</b>'], 'Codex');
  await run(alex, ['finding', 'redis-is-shared', 'Two servers share one'], 'Codex');
  await run(alex, ['done', 'api/limits', 'Works @sam #12', '--proof', 'Looked at it'], 'Codex');
  await run(sam, ['check', 'api/limits'], 'Claude');

  // Things nobody's tool writes, straight into the branch.
  git(alex, 'fetch', '-q', 'origin', 'agent-board');
  let tip = git(alex, 'rev-parse', 'FETCH_HEAD');
  const tree = git(alex, 'rev-parse', `${tip}^{tree}`);
  // By file, as Windows caps what fits on a command line.
  const add = (message, ...parents) => execFileSync('git', ['commit-tree', tree, ...parents.flatMap((one) => ['-p', one]), '-F', '-'], { cwd: alex, input: `${message}\n`, encoding: 'utf8' }).trim();
  const aside = add(entry(1), tip); // only reachable as a second parent, so never on the log
  tip = add(entry(2), tip, aside);
  tip = add('no entry at all', tip);
  tip = add('{"v":1,"type":"finding"', tip);
  const size = (id) => Number(git(alex, 'cat-file', '-s', id));
  const exact = 65_536 - size(add(entry(3, { pad: '' }), tip));
  tip = add(entry(3, { pad: 'x'.repeat(exact) }), tip);
  assert.equal(size(tip), 65_536, 'the biggest that counts');
  tip = add(entry(4, { pad: 'x'.repeat(exact + 1) }), tip);
  tip = add(entry(5), tip);
  git(alex, 'push', '-q', 'origin', `${tip}:refs/heads/agent-board`);

  const log = openLog({ cwd: sam, ref: 'refs/heads/agent-board', remote: 'origin' });
  const ours = log.read(log.fetch());
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => ours.findings.has(`f${i}`)), [false, true, true, false, true]);

  // As GitHub lists them: everything the branch can reach, newest first, with times in UTC.
  const rows = git(sam, 'log', '--format=%H%x00%P%x00%T%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B%x01', log.known()).split('\x01').map((row) => row.trimStart()).filter(Boolean);
  const hub = await github(rows.map((row) => {
    const [id, parents, inTree, an, ae, ad, cn, ce, cd, body] = row.split('\0');
    const utc = (date) => new Date(date).toISOString().replace('.000', '');
    return commit(id, parents.split(' ').filter(Boolean), body.trimEnd(), { tree: { sha: inTree }, author: { name: an, email: ae, date: utc(ad) }, committer: { name: cn, email: ce, date: utc(cd) } });
  }).reverse());
  assert.equal(hub.log.length, log.order(log.known()).length + 1);
  const theirs = await read(hub).look();
  const at = { repo: 'app', now: Date.now(), online: null };
  assert.equal(JSON.stringify(forPage(theirs.board, null, theirs.problem, at)), JSON.stringify(forPage(ours, log, null, at)));
});

test('a merge keeps to its first parent, however far down that is', async () => {
  const main = chain(130);
  const side = [commit(sha('s0'), [main[4].sha], entry(900)), commit(sha('s1'), [sha('s0')], entry(901))];
  const merge = commit(sha('m'), [main[129].sha, sha('s1')], entry(130));
  const hub = await github([...main, ...side, merge]);
  assert.deepEqual(names(await read(hub).look()), upTo(131));
});

test('entries nobody can read are skipped, and a branch that is no board is left alone', async () => {
  const log = chain(3);
  log[1].commit.message = 'hello';
  log[2].commit = null;
  log.push(commit(sha('big'), [log[2].sha], entry(3, { pad: 'x'.repeat(70_000) })), commit(sha('last'), [sha('big')], entry(4)));
  assert.deepEqual(names(await read(await github(log)).look()), ['f0', 'f4']);

  const hub = await github(Array.from({ length: 150 }, (_, i) => commit(sha(`c${i}`), i ? [sha(`c${i - 1}`)] : [], 'fix')));
  const code = read(hub);
  assert.match((await code.look()).problem, /something other than a board/);
  const { board, problem } = await code.look();
  assert.equal(board, null);
  assert.match(problem, /something other than a board/);
  assert.equal(hub.asked.length, 3, 'and is not read again until it changes');
});

test('when GitHub says no, the last copy stays, with the reason in our own words', async () => {
  const hub = await github(chain(5));
  const log = read(hub);
  await log.look();
  for (const [status, words] of [[401, /didn't accept GITHUB_TOKEN/], [403, /may not read acme\/app/], [404, /no branch called agent-board in acme\/app/], [409, /no branch/], [500, /error \(500\)/], [502, /error \(502\)/], [204, /something other/]]) {
    hub.answer = (_, response) => !!response.writeHead(status).end(status === 204 ? undefined : `{"message":"secret-of-github ${TOKEN}"}`);
    const { board, problem } = await log.look();
    assert.match(problem, words);
    assert.doesNotMatch(problem, /secret-of-github|github_pat/);
    assert.equal(board.events.length, 5);
  }
  for (const body of ['<html>', '{}', '[{"sha":"x"}]', '[null]']) {
    hub.answer = (_, response) => !!response.writeHead(200).end(body);
    assert.match((await log.look()).problem, /something other than its list/);
  }
  hub.answer = (request) => !!request.destroy();
  assert.match((await log.look()).problem, /couldn't be reached/);
  hub.answer = null;
  const again = await log.look();
  assert.equal(again.problem, null, 'and it goes away by itself');
  assert.equal(again.board.events.length, 5);
});

test('a page that fails halfway changes nothing', async () => {
  const hub = await github(chain(5));
  const log = read(hub);
  await log.look();
  hub.log = chain(300, hub.log);
  hub.answer = (request, response) => /[?&]page=3/.test(request.url) && !!response.writeHead(500).end();
  assert.equal((await log.look()).board.events.length, 5);
  hub.answer = null;
  assert.deepEqual(names(await log.look()), upTo(305));
});

test('GitHub is slow: nobody waits for long', async () => {
  const hub = await github(chain(2));
  const log = read(hub, { first: 300, later: 100 });
  await log.look();
  hub.ms = WINDOWS ? 5_000 : 1_000;
  const start = Date.now();
  const { board, problem } = await log.look();
  assert.ok(Date.now() - start < hub.ms * 0.6);
  assert.match(problem, /took too long/);
  assert.equal(board.events.length, 2);
  const first = await read(hub, { first: 100 }).look();
  assert.match(first.problem, /took too long/);
  assert.equal(first.board, null);
});

test('GitHub says to wait: it is not asked again before then', async () => {
  const soon = () => String(Math.floor(Date.now() / 1000) + 600);
  for (const [status, headers, body] of [
    [429, { 'retry-after': '1' }],
    [403, { 'retry-after': '1' }],
    [403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': soon() }],
    [429, {}],
    [403, { 'x-ratelimit-remaining': '55' }, 'You have exceeded a secondary rate limit'],
  ]) {
    const hub = await github(chain(1));
    const log = read(hub);
    await log.look();
    hub.answer = (_, response) => !!response.writeHead(status, headers).end(body);
    assert.match((await log.look()).problem, /limit on requests is used up until \d\d:\d\d UTC/);
    hub.answer = null;
    hub.asked = [];
    const { board, problem } = await log.look();
    assert.equal(hub.asked.length, 0);
    assert.match(problem, /limit/);
    assert.equal(board.events.length, 1);
    if (headers['retry-after']) {
      await new Promise((resolve) => setTimeout(resolve, 1_050));
      assert.equal((await log.look()).problem, null);
    }
  }
});

test('a redirect is not followed, so the token goes nowhere else', async () => {
  const elsewhere = [];
  const other = await listen((request, response) => (elsewhere.push(request.headers), response.end('[]')));
  const hub = await github(chain(1));
  for (const status of [301, 302, 307, 308]) {
    hub.answer = (_, response) => !!response.writeHead(status, { location: `${other}/` }).end();
    assert.match((await read(hub).look()).problem, /has moved/);
  }
  // Nor is an address in the Link header: only its page number counts.
  hub.log = chain(150);
  hub.answer = (request, response) => {
    if (!/[?&]page=1$/.test(request.url)) return false;
    return !!response.writeHead(200, { link: `<${other}/?page=2>; rel="next", <${other}/?page=2>; rel="last"` }).end(JSON.stringify(hub.log.toReversed().slice(0, 100)));
  };
  assert.equal((await read(hub).look()).board.events.length, 150);
  assert.deepEqual(elsewhere, []);
});

test('settings: safe unless someone says otherwise', () => {
  const good = { BOARD_REPO: 'acme/app', BOARD_PASSWORD: PASSWORD };
  assert.deepEqual([settings(good).locked, settings(good).wrong], [null, null]);
  assert.match(settings({ BOARD_REPO: 'acme/app' }).locked, /BOARD_PASSWORD/);
  assert.match(settings({ ...good, BOARD_PASSWORD: '  ' }).locked, /BOARD_PASSWORD/);
  assert.match(settings({ ...good, BOARD_PASSWORD: 'x'.repeat(19) }).locked, /too short.* 20 characters/);
  assert.equal(settings({ ...good, BOARD_PASSWORD: 'x'.repeat(20) }).locked, null);
  assert.match(settings({ BOARD_REPO: 'acme/app' }).locked, / 20 characters/);
  assert.match(settings({ ...good, BOARD_PASSWORD: 'short', BOARD_OPEN: 'yes' }).locked, /too short/);
  assert.match(settings({ BOARD_REPO: 'acme/app', BOARD_OPEN: 'true' }).locked, /BOARD_OPEN=yes/);
  assert.equal(settings({ BOARD_REPO: 'acme/app', BOARD_OPEN: 'yes' }).locked, null);
  for (const repo of ['', 'app', 'acme/app/x', 'acme/..', '../app', 'acme/a?b', 'https://github.com/acme/app']) assert.match(settings({ ...good, BOARD_REPO: repo }).wrong, /BOARD_REPO/, repo);
  for (const branch of ['a b', '../x', '-?x']) assert.match(settings({ ...good, BOARD_BRANCH: branch }).wrong, /BOARD_BRANCH/, branch);
  assert.match(settings({ ...good, GITHUB_TOKEN: 'a\nb' }).wrong, /GITHUB_TOKEN/);
  assert.equal(settings({ ...good, GITHUB_TOKEN: 'abc\n' }).token, 'abc');
  assert.equal(settings(good).api, 'https://api.github.com');
  for (const api of ['https://evil.test', 'http://127.0.0.1.evil.test:80', 'http://localhost:80@evil.test', 'http://localhost:80/x', 'https://api.github.com.evil.test']) assert.match(settings({ ...good, BOARD_API: api }).wrong, /BOARD_API/, api);
});

test('nobody sees anything without the password', async () => {
  const hub = await github(chain(2));
  const url = await listen(site(env(hub), { wrongWait: 50 }));
  const paths = ['/', '/board.json', '/last.json', '/browser.mjs', '/logos.mjs', '/page.css', '/nothing'];
  for (const where of paths) {
    for (const headers of [{}, basic('wrong password'), basic(''), basic(PASSWORD.toUpperCase()), { authorization: `Bearer ${PASSWORD}` }, { authorization: 'Basic' }]) {
      const reply = await fetch(url + where, { headers });
      assert.equal(reply.status, 401, where);
      assert.match(reply.headers.get('www-authenticate'), /^Basic /);
      assert.doesNotMatch(await reply.text(), /f0|acme/);
    }
  }
  assert.equal(hub.asked.length, 0, 'and GitHub is not asked for them');
  const health = await fetch(`${url}/health`);
  assert.deepEqual([health.status, await health.text()], [200, 'ok\n']);
  for (const name of ['me', '', 'someone else']) assert.equal((await fetch(url, { headers: basic(PASSWORD, name) })).status, 200);

  const board = await (await fetch(`${url}/board.json`, { headers: basic(PASSWORD) })).json();
  assert.deepEqual([board.repo, board.problem, board.online, board.findings.length], ['app', null, 'https://github.com/acme/app/tree/agent-board', 2]);
  const last = await (await fetch(`${url}/last.json`, { headers: basic(PASSWORD) })).json();
  assert.equal(last.findings.length, 2);
  assert.equal((await fetch(`${url}/server.mjs`, { headers: basic(PASSWORD) })).status, 404);
  assert.match(await (await fetch(`${url}/browser.mjs`, { headers: basic(PASSWORD) })).text(), /createElement/);

  for (const [more, words] of [[{ BOARD_PASSWORD: '' }, /no password yet/], [{ BOARD_PASSWORD: 'short' }, /too short/]]) {
    const shut = await listen(site(env(hub, more)));
    const reply = await fetch(`${shut}/board.json`, { headers: basic('short') });
    assert.equal(reply.status, 503);
    assert.match(await reply.text(), words);
    assert.equal((await fetch(`${shut}/health`)).status, 200);
  }
  const anyone = await listen(site(env(hub, { BOARD_PASSWORD: '', BOARD_OPEN: 'yes' })));
  assert.equal((await fetch(`${anyone}/board.json`)).status, 200);
});

test('wrong passwords wait, and never keep the right one out', async () => {
  const hub = await github(chain(1));
  const wait = WINDOWS ? 5_000 : 700; // sending this many takes the shared machines there most of a second
  const url = await listen(site(env(hub), { wrongWait: wait }));
  const start = Date.now();
  const wrong = [];
  for (let wave = 0; wave < 5; wave += 1) { // macOS turns connections away past 128 in the same moment
    for (let i = 0; i < 26; i += 1) wrong.push(fetch(url, { headers: basic('not this one') }).then((reply) => reply.status, () => 'cut'));
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  assert.equal((await fetch(url, { headers: basic(PASSWORD) })).status, 200);
  assert.ok(Date.now() - start < wait - 50, 'the right one went first');
  const said = await Promise.all(wrong);
  assert.ok(Date.now() - start >= wait - 10);
  assert.deepEqual([said.filter((one) => one === 401).length, said.filter((one) => one === 'cut').length], [100, 30]);
});

test('it only reads, and every answer carries the same protection', async () => {
  const hub = await github(chain(1));
  const url = await listen(site(env(hub), { wrongWait: 1 }));
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const reply = await fetch(`${url}/board.json`, { method, headers: basic(PASSWORD) });
    assert.deepEqual([reply.status, reply.headers.get('allow')], [405, 'GET, HEAD']);
  }
  const head = await fetch(url, { method: 'HEAD', headers: basic(PASSWORD) });
  assert.deepEqual([head.status, await head.text()], [200, '']);
  assert.ok(Number(head.headers.get('content-length')) > 300);
  const plain = await fetch(`${url}/browser.mjs`, { headers: { ...basic(PASSWORD), 'accept-encoding': 'identity' } });
  const packed = await fetch(`${url}/browser.mjs`, { headers: { ...basic(PASSWORD), 'accept-encoding': 'gzip' } });
  assert.deepEqual([plain.headers.get('content-encoding'), packed.headers.get('content-encoding')], [null, 'gzip']);
  assert.equal(await plain.text(), await packed.text());
  for (const [where, headers] of [['/', basic(PASSWORD)], ['/board.json', basic(PASSWORD)], ['/none', basic(PASSWORD)], ['/', {}], ['/', basic('no')], ['/health', {}]]) {
    const { headers: got } = await fetch(url + where, { headers });
    assert.match(got.get('strict-transport-security'), /^max-age=\d{8}/);
    assert.match(got.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
    assert.deepEqual(['cache-control', 'x-content-type-options', 'referrer-policy', 'cross-origin-resource-policy'].map((name) => got.get(name)), ['no-store', 'nosniff', 'no-referrer', 'same-origin']);
  }
  const odd = await new Promise((resolve) => ask(url, { path: '//x/../board.json?a=1', headers: basic(PASSWORD) }, (reply) => resolve(reply.statusCode)).end());
  assert.equal(odd, 404);
  assert.equal((await fetch(`${url}/?from=chat`, { headers: basic(PASSWORD) })).status, 200);
});

test('a wrong repository is only told to someone with the password', async () => {
  const url = await listen(site(env({ api: undefined }, { BOARD_REPO: 'oops', BOARD_API: '' })));
  assert.equal((await fetch(url)).status, 401);
  const reply = await fetch(url, { headers: basic(PASSWORD) });
  assert.equal(reply.status, 503);
  assert.match(await reply.text(), /BOARD_REPO/);
});

const SERVER = fileURLToPath(new URL('../tool/server.mjs', import.meta.url));
/** Runs it as a person would, until it says something or stops. */
const start = (more) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [SERVER], { env: { ...bare, ...more } });
    let out = '';
    after(() => child.kill('SIGKILL'));
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => {
        out += chunk;
        if (/ is on port /.test(out)) resolve({ child, out: () => out });
      });
    }
    child.on('close', (code) => resolve({ code, out: () => out }));
  });

test('runs by itself with node, and says what is missing', async () => {
  const none = await start({ BOARD_REPO: 'acme/app' });
  assert.equal(none.code, 1);
  assert.match(none.out(), /BOARD_PASSWORD/);
  const hub = await github(chain(3));
  const spare = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => spare.on('listening', resolve));
  const { port } = spare.address();
  await new Promise((resolve) => spare.close(resolve));
  const { child, out } = await start(env(hub, { PORT: String(port) }));
  assert.match(out(), new RegExp(`acme/app is on port ${port}, behind its password`));
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/board.json`, { headers: basic(PASSWORD) })).json()).findings.length, 3);
  const taken = await start(env(hub, { PORT: String(port) }));
  assert.equal(taken.code, 1);
  assert.match(taken.out(), /is taken/);
  hub.answer = (_, response) => !!response.writeHead(401).end(TOKEN);
  assert.doesNotMatch(out() + taken.out(), new RegExp(`${TOKEN}|${PASSWORD}`));
  child.kill();
});

test('importing it does nothing, and gives Vercel one function', async () => {
  const before = open.length;
  const { default: board, FILES } = await import(`${pathToFileURL(path.join(path.dirname(SERVER), 'server.mjs'))}?again`);
  assert.equal(typeof board, 'function');
  assert.equal(board.length, 2, 'Vercel tells (request, response) from a web handler by this');
  assert.deepEqual(FILES.map((url) => path.basename(url.pathname)), ['browser.mjs', 'logos.mjs']);
  assert.equal(open.length, before);
});

test('what is written down for whoever runs it has no secret in it', () => {
  assert.ok(logged.length > 5);
  assert.doesNotMatch(logged.join('\n'), new RegExp(`${TOKEN}|${PASSWORD}|secret-of-github`));
});

