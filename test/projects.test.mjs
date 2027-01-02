import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, renameSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { needsOf, tasksOf } from '../tool/home-view.mjs';
import { reading } from '../tool/page.mjs';
import { boardIn, find, sameAddress, serveAll } from '../tool/projects.mjs';
import { BOARD, WINDOWS, bare, exec, git, team } from './helpers.mjs';

const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'agent-board-test-projects-')));
after(() => rmSync(base, { recursive: true, force: true }));
let count = 0;
const folder = () => {
  const at = path.join(base, String((count += 1)));
  mkdirSync(at);
  return at;
};
/** A project with a board, at this place: a copy of a clone, with a remote of its own. */
async function project(at, { remote = `${at}.git`, title } = {}) {
  const { clones: [alex], remote: from } = await team();
  mkdirSync(path.dirname(at), { recursive: true });
  cpSync(from, remote, { recursive: true });
  cpSync(alex, at, { recursive: true });
  git(at, 'remote', 'set-url', 'origin', remote);
  if (title) assert.equal((await exec(at, ['claim', 'api/limits', '--title', title], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
  return at;
}
const get = async (url) => (await fetch(url)).json();
/** The page, with the news of every project in it. */
async function open(...folders) {
  const page = await serveAll(folders, 0);
  await get(`${page.url}/last.json`);
  return { ...page, all: await get(`${page.url}/board.json`) };
}
const tasks = (all) => Object.values(all.groups).flat();

// Each of these starts several processes, and Windows takes long over that: all at once, they would run out of time.
describe('all projects on one page', { concurrency: !WINDOWS }, () => {
  it('finds every board under a folder, and leaves out what has none', async () => {
    const home = folder();
    await Promise.all([project(path.join(home, 'work', 'shop'), { title: 'Limit logins' }), project(path.join(home, 'blog'))]);
    for (const at of ['node_modules/dep', '.hidden/dep']) cpSync(path.join(home, 'blog'), path.join(home, at), { recursive: true });
    mkdirSync(path.join(home, 'plain', '.git'), { recursive: true });
    assert.deepEqual(find([home]).map(({ root }) => path.relative(home, root)).sort(), ['blog', path.join('work', 'shop')]);
    const page = await open(home);
    try {
      assert.equal(page.count, 2);
      assert.deepEqual(page.all.projects.map(({ key, name, counts, problem }) => [key, name, counts.working, problem]), [['blog', 'blog', 0, null], ['shop', 'shop', 1, null]]);
      assert.deepEqual(tasks(page.all).map(({ id, title, project, key }) => [id, title, project, key]), [['api/limits', 'Limit logins', 'shop', 'shop']]);
      assert.equal(page.all.events[0].project, 'shop');
    } finally {
      page.close();
    }
  });

  it('shows a project once, however many clones and worktrees of it there are', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'));
    git(shop, 'worktree', 'add', '-q', path.join(home, 'shop-tree'), '-b', 'tree');
    cpSync(shop, path.join(home, 'shop-two'), { recursive: true });
    git(path.join(home, 'shop-two'), 'remote', 'set-url', 'origin', `${pathToFileURL(`${shop}.git`)}/`);
    assert.equal(find([home]).length, 2, 'a worktree is the project it belongs to');
    const page = await open(home, home);
    page.close();
    assert.equal(page.all.projects.length, 1);
  });

  it('takes two names Windows has for one folder as one', { skip: !WINDOWS && 'only Windows has those' }, async () => {
    const home = folder();
    const shop = await project(path.join(home, 'Shop'));
    git(shop, 'worktree', 'add', '-q', path.join(home, 'tree'), '-b', 'tree');
    assert.equal(find([home, home.toLowerCase(), home.toUpperCase()]).length, 1);
  });

  it('gives each project its own page, and a way back', async () => {
    const home = folder();
    await project(path.join(home, 'shop'), { title: 'Limit logins' });
    const page = await open(home);
    try {
      assert.match(await (await fetch(`${page.url}/p/shop/`)).text(), /<title>Agent board/);
      for (const file of ['last', 'board']) {
        const one = await get(`${page.url}/p/shop/${file}.json`);
        assert.equal(one.back, true);
        assert.deepEqual(one.groups.working.map((t) => t.id), ['api/limits']);
      }
      const shot = `shots/${Date.now()}-abcdef/home-390-after.png`;
      for (const name of ['shop', 'other']) {
        mkdirSync(path.dirname(path.join(home, name, '.git/agent-board', shot)), { recursive: true });
        writeFileSync(path.join(home, name, '.git/agent-board', shot), name);
      }
      assert.equal(await (await fetch(`${page.url}/p/shop/${shot}`)).text(), 'shop', 'a picture of that project');
      for (const at of [`/${shot}`, `/p/other/${shot}`, `/p/shop/${shot.replace('after', 'before')}`, `/p/shop/shots/../../config`, `/p/shop/shots/..%2f..%2fconfig`, '/p/shop', '/p/other/', '/p/shop/../../board.mjs', '/p/shop/secret', '/reader.mjs']) assert.equal((await fetch(page.url + at)).status, 404, at);
    } finally {
      page.close();
    }
  });

  it('says who is at work and what needs you in every project, as the page of each does', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'), { title: 'Limit logins' });
    await project(path.join(home, 'blog'));
    const say = (args) => exec(shop, args, { env: { AGENT_BOARD_AS: 'Codex' } });
    assert.equal((await say(['stuck', 'api/limits', 'Which limit?'])).code, 0);
    const page = await open(home);
    try {
      const [blog, one] = page.all.projects;
      assert.deepEqual([blog.needs, blog.team], [[], []]);
      assert.deepEqual(one.team.map(({ app, mood, mine }) => [app, mood, mine]), [['Codex', 'ask', true]]);
      assert.deepEqual([one.busy, one.hub], [0, null], 'who waits for an answer is not at work, and this one is not on GitHub');
      assert.deepEqual(one.needs.map(({ kind, title }) => [kind, title]), [['ask', 'Codex asks: Which limit?']]);
      const own = await get(`${page.url}/p/shop/home.json`);
      assert.deepEqual(needsOf(tasksOf(own), own.person).map(({ title }) => title), one.needs.map(({ title }) => title));
      assert.match(await (await fetch(page.url)).text(), /all-browser\.mjs/);
      for (const at of ['/all-browser.mjs', '/all-opening.mjs', '/opening.mjs', '/home-scene.mjs', '/all.css', '/home.css', '/home-view.mjs', '/simple', '/p/shop/simple', '/p/shop/first.json']) assert.equal((await fetch(page.url + at)).status, 200, at);
      for (const at of ['/home.json', '/p/nothing/home.json', '/p/shop/usage.mjs', '/app.mjs', '/phone.mjs']) assert.equal((await fetch(page.url + at)).status, 404, at);
    } finally {
      page.close();
    }
  });

  it('says what each project is, and hands out its README and the pictures in it', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'));
    const empty = await project(path.join(home, 'blog'));
    for (const name of readdirSync(empty)) if (/^readme/i.test(name)) rmSync(path.join(empty, name));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    writeFileSync(path.join(shop, 'front.png'), png);
    writeFileSync(path.join(shop, 'README.md'), '# Shop\n\nOrder from your phone and pick it up later.\n\n![The front page](front.png)\n');
    const page = await open(home);
    try {
      const [blog, one] = page.all.projects;
      assert.equal(one.about, 'Order from your phone and pick it up later.');
      assert.equal(blog.about, null);
      const { pieces } = await get(`${page.url}/p/shop/readme.json`);
      assert.deepEqual(pieces.map((piece) => Object.keys(piece)[0]), ['h', 'p', 'picture']);
      assert.equal(JSON.stringify(pieces).includes(home), false, 'where it is on this computer is nobody else\'s business');
      assert.deepEqual(await get(`${page.url}/p/blog/readme.json`), null, 'it has none');
      const art = await fetch(`${page.url}/p/shop/art/0`);
      assert.equal(art.headers.get('content-type').split(';')[0], 'image/png');
      assert.deepEqual(Buffer.from(await art.arrayBuffer()), png);
      for (const at of ['/p/shop/art/1', '/p/blog/art/0', '/p/shop/art/front.png', '/p/shop/art/', '/p/shop/README.md', '/readme.json']) assert.equal((await fetch(page.url + at)).status, 404, at);
    } finally {
      page.close();
    }
  });

  it('asks GitHub what waits in each, keeps what it said before, and says when it could not be asked', { skip: WINDOWS && 'its pretend GitHub is a shell script' }, async () => {
    const home = folder();
    const bin = folder();
    writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "error connecting to api.github.com" >&2\nexit 1\n', { mode: 0o755 });
    const shop = await project(path.join(home, 'shop'));
    git(shop, 'config', `url.${shop}.git.insteadOf`, 'https://github.com/sam/shop.git');
    git(shop, 'remote', 'set-url', 'origin', 'https://github.com/sam/shop.git');
    const before = Date.now() - 86_400_000;
    const kept = path.join(shop, '.git/agent-board/waiting');
    mkdirSync(path.dirname(kept), { recursive: true });
    writeFileSync(kept, JSON.stringify({ asked: before, failed: null, news: { at: before, waiting: [{ kind: 'review', number: 41, text: 'Kim waits for your review of change 41.', why: '', at: before }] } }));
    const was = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${was}`;
    const page = await open(home);
    try {
      let one = page.all.projects[0];
      assert.deepEqual([one.needs.length, one.hub.at], [1, before], 'from before, and it says from when');
      for (let i = 0; i < 60 && !one.hub.failed; i += 1) { await new Promise((done) => setTimeout(done, 200)); [one] = (await get(`${page.url}/board.json`)).projects; }
      assert.match(one.hub.failed, /^GitHub can't be reached/);
      assert.deepEqual([one.hub.at, one.needs[0].title], [before, 'Kim waits for your review of change 41.']);
    } finally {
      process.env.PATH = was;
      page.close();
    }
  });

  it('keeps every open project going, also more than it would keep ready, and says it when a folder is gone', async () => {
    const home = folder();
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    await Promise.all(names.map((name) => project(path.join(home, name))));
    const page = await open(home);
    try {
      for (let round = 0; round < 3; round += 1) assert.deepEqual(await Promise.all(names.map(async (name) => (await fetch(`${page.url}/p/${name}/home.json`)).status)), names.map(() => 200));
      renameSync(path.join(home, 'a'), path.join(folder(), 'a'));
      const gone = await fetch(`${page.url}/p/a/home.json`);
      assert.deepEqual([gone.status, (await gone.text()).slice(0, 29)], [503, "This project's folder is gone"]);
    } finally {
      page.close();
    }
  });

  it('tells two that are called the same apart by their folder', async () => {
    const home = folder();
    await Promise.all(['ana', 'kim'].map((who) => project(path.join(home, who, 'shop'))));
    const page = await open(home);
    page.close();
    assert.deepEqual(page.all.projects.map(({ name }) => name), ['shop (ana)', 'shop (kim)']);
    assert.deepEqual(page.all.projects.map(({ key }) => key).sort(), ['shop', 'shop-2']);
  });

  it('says what is wrong with one, keeps its last copy, and shows the others', async () => {
    const home = folder();
    const [shop, bad] = await Promise.all([project(path.join(home, 'shop'), { title: 'Limit logins' }), project(path.join(home, 'bad')), project(path.join(home, 'fine'))]);
    rmSync(`${shop}.git`, { recursive: true });
    writeFileSync(path.join(bad, '.agent-board', 'board.json'), '{');
    const page = await open(home);
    try {
      const [one, fine, gone] = page.all.projects;
      assert.match(one.problem, /can't be read as JSON/);
      assert.equal(one.counts, undefined);
      assert.equal(fine.problem, null);
      assert.match(gone.problem, /couldn't be read from origin/);
      assert.equal(gone.counts.working, 1, 'the last copy');
      const own = await get(`${page.url}/p/bad/board.json`);
      assert.match(own.problem, /can't be read as JSON/);
      assert.equal(own.groups, null);
    } finally {
      page.close();
    }
  });

  it('looks inside a folder that is a repository itself, and goes on when one it looked in is gone', async () => {
    const [home, other] = [folder(), folder()];
    await Promise.all([project(path.join(home, 'code', 'shop')), project(path.join(other, 'blog'))]);
    for (const at of [home, path.join(home, 'code')]) git(at, 'init', '-q');
    assert.deepEqual(find([home, path.join(home, 'nothing')]).map(({ root }) => path.basename(root)), ['shop']);
    const page = await open(home, other);
    try {
      assert.equal(page.all.projects.length, 2);
      rmSync(other, { recursive: true });
      const own = await get(`${page.url}/p/blog/board.json`);
      assert.match(own.problem, /Its folder is gone/);
      assert.ok(own.groups, 'the last copy');
      assert.equal((await fetch(`${page.url}/board.json`)).status, 200);
    } finally {
      page.close();
    }
  });

  it('knows one place by all its addresses, and never takes two for one', () => {
    const one = (...urls) => assert.equal(new Set(urls.map((url) => sameAddress(url, '/w/shop'))).size, 1, urls.join(' '));
    const two = (a, b, root = '/w/shop') => assert.notEqual(sameAddress(a, '/w/shop'), sameAddress(b, root), `${a} ${b}`);
    one('https://gitlab.com/a/shop.git', 'https://kim@GitLab.com/a/shop/', 'https://gitlab.com:443/a/shop', 'git@gitlab.com:a/shop.git', 'ssh://git@gitlab.com:22/a/shop.git');
    one('/srv/shop.git', `${pathToFileURL('/srv/shop.git')}/`, '../../srv/shop');
    two('../origin.git', '../origin.git', '/x/shop');
    two('/srv/Shop.git', '/srv/shop.git');
    two('ana@host:shop.git', 'kim@host:shop.git');
    two('ssh://git@host:2222/a/shop', 'ssh://git@host/a/shop');
    two('https://host/a/shop', 'https://host/b/shop');
  });

  it('keeps an open project the same one when another clone of it is used, or its own goes away', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'), { title: 'Limit logins' });
    const two = path.join(home, 'shop-two');
    cpSync(shop, two, { recursive: true });
    const page = await open(home);
    try {
      assert.deepEqual(page.all.projects.map(({ key }) => key), ['shop']);
      assert.equal((await exec(two, ['say', 'api/limits', 'hello'], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
      const { projects } = await get(`${page.url}/board.json`);
      assert.deepEqual(projects.map(({ key }) => key), ['shop']);
      assert.equal((await fetch(`${page.url}/p/shop/board.json`)).status, 200);
    } finally {
      page.close();
    }
  });

  it('shows the others at once when some never answer, and says which copy is old', async () => {
    const home = folder();
    const calls = [];
    const silent = createServer((call) => calls.push(call.on('error', () => {}))); // takes every call, and never says a word
    await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const dead = ['a', 'b', 'c', 'd'].map((name) => path.join(home, name));
    const [shop] = await Promise.all([project(path.join(home, 'shop')), ...dead.map((at) => project(at, { title: 'Old' }))]);
    for (const at of dead) git(at, 'remote', 'set-url', 'origin', `http://127.0.0.1:${silent.address().port}/${path.basename(at)}.git`);
    const page = await serveAll([home], 0);
    try {
      const known = async () => (await get(`${page.url}/last.json`)).projects.every((p) => p.counts);
      // Windows takes seconds to start what reads them. The page asks again too.
      for (let i = 0; WINDOWS && i < 10 && !(await known()); i += 1) await new Promise((resolve) => setTimeout(resolve, 1_000));
      assert.ok(await known(), 'what this computer has needs no answer');
      const other = path.join(folder(), 'shop');
      cpSync(shop, other, { recursive: true });
      assert.equal((await exec(other, ['claim', 'api/news'], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
      const { projects, groups } = await get(`${page.url}/board.json`);
      assert.ok(groups.working.some((t) => t.id === 'api/news'), 'the news of the one that answers');
      assert.deepEqual(projects.map(({ name, late }) => [name, !!late]), [['a', true], ['b', true], ['c', true], ['d', true], ['shop', false]]);
      const began = Date.now();
      assert.equal((await get(`${page.url}/p/shop/board.json`)).problem, null);
      assert.ok(Date.now() - began < 6_000);
      assert.match((await get(`${page.url}/p/a/board.json`)).problem, /No answer yet|couldn't be read|took longer/);
    } finally {
      page.close();
      silent.close();
      for (const call of calls) call.destroy();
    }
  });

  it('goes by this computer\'s clock on one page, and starts a project\'s own with what is newest here', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'), { title: 'Limit logins' });
    const ahead = 50 * 60_000;
    writeFileSync(path.join(shop, '.git', 'agent-board', 'clock'), JSON.stringify({ at: Date.now(), offset: -ahead }));
    const page = await open(home);
    try {
      const [task] = page.all.groups.working;
      const own = await get(`${page.url}/p/shop/board.json`);
      assert.ok(Math.abs(page.all.now - task.seen - (own.now - own.groups.working[0].seen)) < 5_000, 'as long ago on both');
      assert.equal((await exec(shop, ['release', 'api/limits', '--tried', 'a', '--next', 'b'], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
      assert.equal((await get(`${page.url}/p/shop/last.json`)).groups.working.length, 0);
    } finally {
      page.close();
    }
  });

  it('falls back on the newest copy here, not on the one it read itself', async () => {
    const shop = await project(path.join(folder(), 'shop'));
    const read = reading(boardIn(shop));
    assert.equal(read.load().tasks.size, 0);
    assert.equal((await exec(shop, ['claim', 'api/news'], { env: { AGENT_BOARD_AS: 'Codex' } })).code, 0);
    rmSync(`${shop}.git`, { recursive: true });
    assert.equal(read.load().tasks.size, 1);
    assert.match(read.problem, /couldn't be read/);
  });

  it('keeps what one process writes twice at once', async () => {
    const shop = await project(path.join(folder(), 'shop'));
    const code = `const { boardIn } = await import(${JSON.stringify(new URL('../tool/projects.mjs', import.meta.url).href)}); const log = boardIn(${JSON.stringify(shop)}); for (let i = 0; i < 1500; i += 1) log.remember('both', { i });`;
    const ends = await Promise.all([1, 2].map(() => new Promise((resolve) => new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`)).on('error', resolve).on('exit', resolve))));
    assert.deepEqual(ends, [0, 0]);
  });

  it('follows a board that moves while the page is open', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'), { title: 'Limit logins' });
    const page = await open(home);
    try {
      const moved = await exec(shop, ['init', '--branch']);
      assert.equal(moved.code, 0, moved.err);
      const own = await get(`${page.url}/p/shop/board.json`);
      assert.equal(own.problem, null);
      assert.equal(own.groups.working.length, 1);
    } finally {
      page.close();
    }
  });

  it('is not held up by a board file without an end', { skip: process.platform === 'win32' }, async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'));
    rmSync(path.join(shop, '.agent-board', 'board.json'));
    symlinkSync('/dev/zero', path.join(shop, '.agent-board', 'board.json'));
    const page = await open(home);
    page.close();
    assert.match(page.all.projects[0].problem, /can't be read/);
  });

  it('writes nothing in a project, and reads only what its board file may name', async () => {
    const home = folder();
    const shop = await project(path.join(home, 'shop'));
    writeFileSync(path.join(shop, '.agent-board', 'board.json'), JSON.stringify({ ref: 'refs/heads/main', remote: '--upload-pack=touch pwned' }));
    const before = git(shop, 'status', '--porcelain');
    const page = await open(home);
    page.close();
    assert.match(page.all.projects[0].problem, /can't use/);
    assert.equal(git(shop, 'status', '--porcelain'), before);
    assert.equal(existsSync(path.join(shop, 'pwned')), false);
  });

  it('opens from anywhere with page --all or --in, on this computer only', async () => {
    const home = folder();
    await project(path.join(home, 'shop'));
    const elsewhere = folder();
    const run = (args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [BOARD, 'page', ...args, '--port', '0'], { cwd: elsewhere, env: { ...bare, HOME: home, USERPROFILE: home } });
        let out = '';
        child.stdout.on('data', (chunk) => {
          out += chunk;
          if (out.includes('Ctrl-C.')) child.kill();
        });
        child.on('close', () => resolve(out));
      });
    const [all, inside, none] = await Promise.all([run(['--all']), run(['--in', home]), run(['--in', elsewhere])]);
    for (const out of [all, inside]) assert.match(out, /^One project with a board, at http:\/\/127\.0\.0\.1:\d+ on this computer only/);
    assert.match(none, /^No projects with a board/);
    const missing = await exec(elsewhere, ['page', '--in', path.join(home, 'nothing')]);
    assert.equal(missing.code, 2);
    assert.match(missing.err, /There is no folder/);
  });
});
