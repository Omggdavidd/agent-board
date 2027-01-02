// Every project on this computer that has a board, on one page. There is no list to keep: a project is found by the
// folder it's in. Nothing here writes to a board, and no project is told about another.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { openLog } from './git.mjs';
import { place } from './github.mjs';
import { amount } from './text.mjs';
import { asset, listen, repoName } from './page.mjs';
import { pictureAt } from './pictures.mjs';
import { FOLDER, REFS, readBoard } from './setup.mjs';
import { HTML, homeAsset } from './home.mjs';
import { ALL_CSS } from './all-style.mjs';
import { OPENING_CSS } from './opening.mjs';

const DEEP = 4; // folders inside the one that was named, such as Projects/work/shop
const FOLDERS = 20_000; // looked in at most: a moment's work, and far more than anyone keeps projects in
const MOST = 60; // projects on one page
const AT_ONCE = 5; // readers. The first is kept free for what someone just opened
const STUCK = 1_000; // a reader that is busy for longer is most likely waiting for an answer: another one starts
const READERS = 10; // but never more than this
const HANGS = 60_000; // git gives up long before this. If it doesn't, its reader is let go
const SLOW = 2; // of them at most for projects that didn't answer the last time
const EVERY = 30_000; // how old a project may be before its remote is asked again, while someone looks
const LONGEST = 120_000; // the same, for one that keeps failing
const OWN = 8_000; // the same, for the one project someone has open: its page asks every 10 seconds
const LATE = 90_000; // older than this is no longer news
const FIRST = 1_500; // how long the first answer waits for what this computer has
const NEW = 3_000; // how long every other one waits for news; what comes later is in the next
const NEWS = 60;
const SMALL = { maxYoungGenerationSizeMb: 8 }; // what a thread throws away is cleared sooner: with many of them it adds up
const REST = 60_000; // a reader that had nothing to do for so long ends. The next look starts it again
const HOMES = 4; // projects whose own page stays ready
const IDLE = 5 * 60_000; // one that nobody looked at for so long stops
const OPEN = 15_000; // one that was asked something this recently is on someone's screen: its page asks every 4 seconds
const GITHUB = 5 * 60_000; // how old what GitHub said of a project may be, while someone looks at all of them
// Folders macOS asks the person about before a program may look inside. Nobody asked for that question.
export const PRIVATE = process.platform === 'darwin' ? ['Library', 'Applications', 'Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public'] : [];

/** A project's board, by its own file. */
export function boardIn(root) {
  const at = readBoard(path.join(root, FOLDER, 'board.json'), openLog({ cwd: root, ref: REFS[0], remote: '.' }));
  return openLog({ cwd: root, ref: at.ref, remote: at.remote });
}

const HOME = realpathSync.native(homedir()); // on Windows only this one settles on one name for a folder
const about = (at) => statSync(at, { throwIfNoEntry: false });
/** The .git folder a checkout belongs to: a worktree only has a file that names it. */
function gitOf(root) {
  const at = path.join(root, '.git');
  const is = about(at);
  if (is?.isDirectory()) return at;
  const [, dir] = (is?.isFile() && is.size < 4096 && /^gitdir: (.+)$/m.exec(readFileSync(at, 'utf8'))) || [];
  return dir ? path.resolve(root, dir.trim()).replace(/[\\/]worktrees[\\/][^\\/]+$/, '') : at;
}
/** Changes when a board is moved or its remote gets another address. */
export function stamp(root) {
  try {
    return [path.join(root, FOLDER, 'board.json'), path.join(gitOf(root), 'config')].map((at) => `${about(at)?.mtimeMs} ${about(at)?.size}`).join(' ');
  } catch {
    return ''; // it can't be read, and its reader says so
  }
}
const readAt = (git) => {
  try {
    return JSON.parse(readFileSync(path.join(git, 'agent-board', 'read'), 'utf8')).at ?? 0;
  } catch {
    return 0; // nobody has looked at it from here yet
  }
};
const real = (folder) => {
  try {
    return [realpathSync.native(folder)];
  } catch {
    return []; // it was there when the page started
  }
};

/** The checkouts with a board in and under these folders, the last one read first. Only names are read, so a folder with a hundred of them is quick. */
export function find(folders) {
  const found = new Map();
  const todo = [...new Set(folders.flatMap(real))].map((at) => ({ at, deep: DEEP }));
  for (let i = 0; i < todo.length && i < FOLDERS; i += 1) {
    const { at, deep } = todo[i];
    try {
      if (existsSync(path.join(at, FOLDER, 'board.json')) && existsSync(path.join(at, '.git'))) {
        const git = gitOf(at);
        // A project with worktrees goes by its main folder.
        if (!found.has(git) || path.dirname(git) === at) found.set(git, { root: at, read: readAt(git) });
        if (deep < DEEP) continue;
      }
      // Other repositories are looked in too: a home folder can be one, and so can a folder full of projects.
      if (!deep) continue;
      for (const one of readdirSync(at, { withFileTypes: true })) {
        if (one.isDirectory() && !one.name.startsWith('.') && one.name !== 'node_modules' && !(at === HOME && PRIVATE.includes(one.name))) todo.push({ at: path.join(at, one.name), deep: deep - 1 });
      }
    } catch { /* A folder that can't be read has nothing to show. */ }
  }
  return Object.assign([...found.values()].sort((a, b) => b.read - a.read), { cut: todo.length > FOLDERS });
}

/** One address for all the ways to write it, and never one for two different places. */
export function sameAddress(url, root) {
  if (/^file:/i.test(url)) {
    try {
      return path.resolve(fileURLToPath(url)).replace(/\.git$/, '');
    } catch {
      return url;
    }
  }
  const [, kind, login = '', host, port, rest] = /^(\w[\w+.-]*):\/\/(?:([^/@]*)@)?([^/:]+)(?::(\d+))?\/+(.*)$/.exec(url) ?? [];
  const [, name = '', short, where] = kind || /^[a-z]:[\\/]/i.test(url) ? [] : (/^(?:([^/@:]+)@)?([^/:]+):(.*)$/.exec(url) ?? []);
  const plain = (text) => text.replace(/\/+$/, '').replace(/\.git$/, '');
  if (short) return `${name && name !== 'git' ? `${name}@` : ''}${short.toLowerCase()}/${plain(name === 'git' ? where.replace(/^\/+/, '') : where)}`;
  if (!kind) return plain(path.resolve(root, url));
  const usual = { 'https:': '443', 'http:': '80', 'ssh:': '22' }[`${kind.toLowerCase()}:`];
  // Over ssh the name says whose folder it is. "git" is everybody's, and over https it's only who signs in.
  const who = /^ssh$/i.test(kind) && login && login !== 'git' ? `${login}@` : '';
  return `${who}${host.toLowerCase()}${port && port !== usual ? `:${port}` : ''}/${who ? '/' : ''}${plain(rest)}`;
}

/** What a project is called, and what makes two clones the same one. */
function meet(root) {
  try {
    const log = boardIn(root);
    const github = place(log);
    const address = log.remote === '.' ? null : log.config(`remote.${log.remote}.url`);
    return { name: repoName(log), same: github ? `github.com/${github.path.toLowerCase()}` : address ? sameAddress(address, root) : root };
  } catch {
    return { name: path.basename(root), same: root, bad: true }; // the reader says what is wrong with it
  }
}

/**
 * The projects as they are now. One that was there before stays the same one, with its address on this page and all that
 * was read of it, also when it's found in another clone: an open tab must not turn into another project.
 */
function list(folders, known, met) {
  const found = find(folders);
  const roots = new Set(found.map(({ root }) => root));
  const check = (one) => {
    const { stamp: now, name, same, bad } = meetOnce(one.root);
    if (one.stamp === now) return;
    // Another address can be another project. A settings file that can't be read for a moment says nothing.
    if (!bad && one.same !== same) Object.assign(one, { same, name, brief: null, page: null, good: 0 });
    Object.assign(one, { stamp: now, at: {}, fails: 0 });
  };
  /** Asks git only when something changed: with many clones, that would hold up the page. */
  const meetOnce = (root) => {
    const now = stamp(root);
    if (met.get(root)?.stamp !== now) met.set(root, { ...meet(root), stamp: now });
    return met.get(root);
  };
  const others = () => [...roots].filter((root) => !known.some((one) => one.root === root));
  for (const one of known) {
    if (!roots.has(one.root)) {
      const other = others().find((root) => meetOnce(root).same === one.same);
      if (other) one.root = other;
      one.here = !!other;
    } else one.here = true;
    if (one.here) check(one);
  }
  // By folder and not by what was read last: two of one name keep their own address after a restart.
  for (const root of others().sort()) {
    const { name, same: at } = meetOnce(root);
    if (known.some((one) => one.here && one.same === at)) continue; // two clones show the same board
    const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    let key = plain;
    for (let i = 2; known.some((one) => one.key === key); i += 1) key = `${plain}-${i}`;
    known.push({ key, root, name, same: at, stamp: stamp(root), here: true, at: {}, fails: 0 });
  }
  // The ones that were read last, when there are too many: that's where something goes on.
  const place = new Map(found.map(({ root }, i) => [root, i]));
  const shown = known.filter((one, i) => one.here && known.findIndex((other) => other.here && other.same === one.same) === i).sort((a, b) => place.get(a.root) - place.get(b.root));
  return { all: shown.slice(0, MOST), more: Math.max(0, shown.length - MOST), cut: found.cut };
}

/** Asks the readers: what someone opened first, and projects that don't answer never on all of them at once. */
function readers() {
  const waiting = [];
  const lanes = Array.from({ length: AT_ONCE }, () => ({ worker: null, job: null }));
  let last = 0;
  let again;
  const rest = setInterval(() => { for (const lane of lanes) if (lane.worker && !lane.job && Date.now() - lane.since > REST) { const { worker } = lane; lane.worker = null; lane.roots = null; void worker.terminate(); } }, REST).unref();
  const end = (lane, answer) => {
    clearTimeout(lane.limit);
    lane.job?.done(answer);
    lane.job = null;
    next();
  };
  const start = (lane) => {
    const worker = new Worker(new URL('./reader.mjs', import.meta.url), { resourceLimits: SMALL });
    worker.unref();
    worker.on('message', ({ id, ...answer }) => lane.job?.id === id && end(lane, answer));
    // One board that breaks its reader must not keep the others waiting for good.
    worker.on('error', (error) => {
      if (lane.worker !== worker) return;
      lane.worker = null;
      end(lane, { problem: `It couldn't be read: ${error.message}` });
    });
    lane.worker = worker;
  };
  function next() {
    for (let i = 0; i < waiting.length; i += 1) {
      const job = waiting[i];
      const free = lanes.filter((lane, at) => !lane.job && (job.now || at > 0));
      if (!free.length && lanes.length < READERS && lanes.filter((lane) => !lane.job || Date.now() - lane.since < STUCK).length < AT_ONCE - 1) free.push(lanes[lanes.push({ worker: null, job: null }) - 1]);
      if (!free.length || (job.slow && !job.now && lanes.filter((lane) => lane.job?.slow).length >= SLOW)) continue;
      // The one that read it before still has it.
      const lane = free.find((one) => one.roots?.has(job.root)) ?? (job.now ? free[0] : free.at(-1));
      (lane.roots ??= new Set()).add(job.root);
      waiting.splice(i, 1);
      i -= 1;
      lane.job = job;
      lane.since = Date.now();
      lane.limit = setTimeout(() => {
        void lane.worker?.terminate();
        lane.worker = null;
        end(lane, { problem: 'Reading it took too long.' });
      }, HANGS).unref();
      if (!lane.worker) start(lane);
      lane.worker.postMessage({ id: job.id, root: job.root, what: job.what });
    }
    clearTimeout(again);
    if (waiting.length) again = setTimeout(next, STUCK).unref();
  }
  return {
    ask: (root, what, slow) =>
      new Promise((done) => {
        const job = { id: (last += 1), root, what, slow, now: what !== 'brief', done };
        if (job.now) waiting.unshift(job);
        else waiting.push(job);
        next();
      }),
    close: () => {
      clearTimeout(again);
      clearInterval(rest);
      for (const lane of lanes) {
        clearTimeout(lane.limit);
        void lane.worker?.terminate();
      }
    },
  };
}

/** Two that are called the same are told apart by the folder they're in, or else by their own. */
function names(all) {
  const called = Map.groupBy(all, (one) => one.name.toLowerCase());
  const result = new Map();
  for (const group of called.values()) {
    const by = [(one) => path.basename(path.dirname(one.root)), (one) => path.basename(one.root), (one) => one.key].find((name) => new Set(group.map(name)).size === group.length);
    for (const one of group) result.set(one, group.length > 1 ? `${one.name} (${by(one)})` : one.name);
  }
  return result;
}

/** Every project as the browser gets it: how each stands, then what is going on in all of them. */
function together({ all, more }, first) {
  const name = names(all);
  const ready = all.filter((one) => one.brief);
  const tasks = (kind) => ready.flatMap((one) => one.brief.tasks[kind].map((task) => ({ ...task, project: name.get(one), key: one.key, stays: one.brief.stays })));
  const spent = ({ part, in: read, out }) => ({ read: `${part ? 'over ' : ''}${amount(read)}`, written: amount(out) });
  const row = (one) => {
    const { brief, problem = null } = one;
    const base = { key: one.key, name: name.get(one), problem };
    if (!brief) return { ...base, waiting: !problem };
    const late = !first && !problem && Date.now() - (one.good ?? 0) > LATE;
    return { ...base, color: brief.color, counts: brief.counts, about: brief.about ?? null, ...(brief.readme === undefined ? {} : { readme: brief.readme }), last: brief.events[0] ?? null, needs: brief.needs, team: brief.team, busy: brief.busy, hub: brief.hub, today: brief.today, ...(late ? { late } : {}), ...(brief.tokens ? { tokens: spent(brief.tokens) } : {}) };
  };
  return {
    now: Date.now(),
    projects: all.map(row).sort((a, b) => a.name.localeCompare(b.name)),
    ...(more ? { more } : {}),
    // All of them, where only so many tasks of one project are sent.
    totals: Object.fromEntries(['trouble', 'check', 'working'].map((kind) => [kind, ready.reduce((sum, one) => sum + one.brief.counts[kind], 0)])),
    // The longest wait first. What is being worked on: whoever was heard last.
    groups: { trouble: tasks('trouble').sort((a, b) => a.seen - b.seen), check: tasks('check').sort((a, b) => a.result.at - b.result.at), working: tasks('working').sort((a, b) => b.seen - a.seen), open: [], done: [] },
    events: ready.flatMap((one) => one.brief.events.map((event) => ({ ...event, project: name.get(one) }))).sort((a, b) => b.at - a.at).slice(0, NEWS),
  };
}

/** The own pages of the projects that someone has open: each in a thread of its own, and only while it's looked at. */
function homes() {
  const open = new Map();
  let last = 0;
  const shut = (root) => { const one = open.get(root); open.delete(root); void one?.worker.terminate(); for (const done of one?.jobs.values() ?? []) done(null); };
  /** Lets go of what nobody looks at, the longest ago first, until there is room. What is on a screen stays. */
  const room = (most) => { for (const [root, one] of [...open].sort(([, a], [, b]) => a.at - b.at)) if (Date.now() - one.at > IDLE || (open.size > most && Date.now() - one.at > OPEN)) shut(root); };
  let counter = null;
  const tidy = setInterval(() => { room(HOMES); if (!open.size) { void counter?.terminate(); counter = null; } }, 60_000).unref();
  const count = () => {
    if (counter) return;
    const worker = new Worker(new URL('./home-count.mjs', import.meta.url), { resourceLimits: SMALL });
    worker.unref();
    worker.on('error', () => { if (counter === worker) counter = null; });
    counter = worker;
  };
  return {
    ask(root, url) {
      if (!existsSync(root)) { shut(root); return Promise.resolve([503, 'text/plain', "This project's folder is gone. Was it moved? If so, it's under All projects again in a moment."]); }
      const now = stamp(root);
      if (open.has(root) && open.get(root).stamp !== now) shut(root); // it was moved, or its remote changed
      let one = open.get(root);
      if (!one) {
        room(HOMES - 1);
        count();
        const worker = new Worker(new URL('./home-reader.mjs', import.meta.url), { workerData: { root }, resourceLimits: SMALL });
        worker.unref();
        one = { worker, stamp: now, jobs: new Map() };
        open.set(root, one);
        worker.on('message', ({ id, got }) => { one.jobs.get(id)?.(got); one.jobs.delete(id); });
        worker.on('error', () => { if (open.get(root) === one) shut(root); });
      }
      one.at = Date.now();
      return new Promise((done) => {
        const id = (last += 1);
        const limit = setTimeout(() => { one.jobs.delete(id); done(null); }, HANGS).unref();
        one.jobs.set(id, (got) => { clearTimeout(limit); done(got); });
        one.worker.postMessage({ id, url });
      }).then((got) => got ?? [503, 'text/plain', "This project can't be read right now. It's tried again by itself."]).then(([status, type, body]) => [status, type, typeof body === 'string' ? body : Buffer.from(body)]);
    },
    close() { clearInterval(tidy); void counter?.terminate(); for (const root of [...open.keys()]) shut(root); },
  };
}

/** What waits on GitHub, asked project by project in a thread of its own. `told` hears which one has an answer. */
function news(told) {
  let worker = null;
  const asked = new Map();
  return {
    ask(root) {
      if (Date.now() - (asked.get(root) ?? 0) < GITHUB) return;
      asked.set(root, Date.now());
      if (!worker) {
        worker = new Worker(new URL('./home-news.mjs', import.meta.url), { resourceLimits: SMALL });
        worker.unref();
        worker.on('message', told);
        worker.on('error', () => { worker = null; });
      }
      worker.postMessage({ root, every: GITHUB });
    },
    close: () => void worker?.terminate(),
  };
}

const ALL = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><title>All projects</title><link rel="stylesheet" href="/home.css"><link rel="stylesheet" href="/all.css"></head>
<body class="everything"><div id="opening"></div><div class="shelf"><main id="main"><p class="mute" role="status">Looking at your projects…</p></main><aside id="beside" aria-label="The project" hidden></aside></div><p id="how" hidden></p><dialog id="sheet" aria-label="The project"></dialog><dialog id="box" aria-label="Your phone"></dialog><p id="old" role="status" hidden></p>
<script type="module" src="/all-opening.mjs"></script><script type="module" src="/all-browser.mjs"></script></body></html>`;
const ALL_FILES = new Set(['/all-browser.mjs', '/all-opening.mjs', '/opening.mjs', '/home-scene.mjs']);
const OWN_FILES = new Set(['first.json', 'home.json', 'github.json', 'limits.json', 'me']);

/** The page. `count` is how many projects it found so far; one added while it's open comes in by itself. */
export async function serveAll(folders, port, { dress = (html) => html } = {}) {
  const known = [];
  const met = new Map();
  let found = list(folders, known, met);
  let looked = Date.now();
  let asked = 0;
  const { ask, close } = readers();
  const own = homes();
  const hub = news((root) => { const one = known.find((other) => other.root === root); if (one) one.at.brief = 0; }); // what it said is read with the board
  const read = async (one, what) => {
    const turn = (asked += 1);
    const got = await ask(one.root, what, one.fails > 0);
    if (turn < (one.turn ?? 0)) return; // something newer was read meanwhile
    if (what !== 'last') one.turn = turn;
    if (got.brief) {
      if (got.brief.counts) one.brief = got.brief;
      one.name = got.brief.name;
    }
    if (got.page) one.page = got.page;
    if (what === 'last') return;
    one.problem = got.problem;
    one.fails = got.problem ? one.fails + 1 : 0;
    if (!got.problem) one.good = Date.now();
  };
  /** Looks again, unless that was just done or is being done. */
  const fresh = (one, what, every) => {
    const busy = (one.busy ??= {});
    const doing = busy[what] ?? (what === 'brief' ? busy.board : null);
    if (doing) return doing;
    if (Date.now() - (one.at[what] ?? 0) < every) return null;
    one.at[what] = Date.now();
    if (what === 'board') one.at.brief = Date.now();
    return (busy[what] = read(one, what).finally(() => delete busy[what]));
  };
  /** Whether the work was done in that time. What wasn't goes on by itself. */
  const within = (ms, work) => {
    let timer;
    return Promise.race([Promise.all(work).then(() => true), new Promise((resolve) => (timer = setTimeout(resolve, ms, false)))]).finally(() => clearTimeout(timer));
  };
  const json = (value) => [200, 'application/json', JSON.stringify(value)];
  const answer = async (address) => {
    if (address === '/last.json') {
      await within(FIRST, found.all.filter((one) => !one.brief).map((one) => fresh(one, 'last', EVERY)));
      return json(together(found, true));
    }
    if (address === '/board.json') {
      if (Date.now() - looked > EVERY) {
        found = list(folders, known, met);
        looked = Date.now();
      }
      for (const one of found.all) if (one.brief?.hub) hub.ask(one.root);
      await within(NEW, found.all.map((one) => fresh(one, 'brief', Math.min(EVERY * 2 ** Math.max(0, one.fails - 1), LONGEST))));
      return json(together(found));
    }
    if (address === '/') return [200, 'text/html', dress(ALL)];
    if (address === '/simple') return [200, ...asset('/')]; // the plain one, as the board's page on GitHub's side looks
    if (ALL_FILES.has(address)) return [200, 'text/javascript', readFileSync(new URL(`.${address}`, import.meta.url), 'utf8')];
    if (address === '/all.css') return [200, 'text/css', OPENING_CSS + ALL_CSS];
    if (homeAsset(address)) return [200, ...homeAsset(address)];
    const [, key, file] = /^\/p\/([a-z0-9-]+)\/(|simple|(?:first|home|github|limits|last|board|readme)\.json|art\/\d{1,2}|me(?:\?\d+)?|shots\/[\w./-]+)$/.exec(address) ?? [];
    const one = key && known.find((project) => project.key === key);
    if (!one) return asset(address) ? [200, ...asset(address)] : null;
    if (!file) return [200, 'text/html', dress(HTML).replace(/<body[^>]*/, (tag) => `${tag} data-name="${(names(found.all).get(one) ?? one.name).replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt()};`)}"`)];
    if (file === 'simple') return [200, ...asset('/')];
    if (OWN_FILES.has(file.split('?')[0])) return own.ask(one.root, `/${file}`);
    if (file === 'readme.json') { const { readme } = await ask(one.root, 'readme'); return readme === undefined ? [503, 'text/plain', "Its README can't be read right now."] : json(readme); }
    if (file.startsWith('art/')) { const { art } = await ask(one.root, `art ${file.slice(4)}`); return art ? [200, art[0], Buffer.from(art[1])] : null; }
    if (file.startsWith('shots/')) return pictureAt((one.log ??= boardIn(one.root)), `/${file}`);
    const inTime = await within(NEW, [file === 'board.json' ? fresh(one, 'board', OWN) : fresh(one, 'last', 0)]);
    const problem = file === 'last.json' ? null : (one.problem ?? (inTime ? null : 'No answer yet from where this board is kept.'));
    return json({ ...(one.page ?? { repo: one.name, now: Date.now(), groups: null, accounts: [], findings: [], events: [] }), problem, back: true });
  };
  const { url, port: got, close: end } = await listen(answer, port);
  return { url, port: got, answer, count: found.all.length + found.more, cut: found.cut, close: () => (close(), own.close(), hub.close(), end()) };
}
