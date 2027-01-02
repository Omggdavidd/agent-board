// Reads the boards for the page that shows all projects. It runs beside the page: git makes everything wait until it's
// done, and a remote that doesn't answer must hold up neither the page nor the other projects.
import { existsSync } from 'node:fs';
import { parentPort } from 'node:worker_threads';
import { tokens } from './known.mjs';
import { forPage, reading } from './page.mjs';
import { place } from './github.mjs';
import { needsOf, tasksOf, teamOf } from './home-view.mjs';
import { newsOf } from './home.mjs';
import { bare } from './news.mjs';
import { boardIn, stamp } from './projects.mjs';
import { pictureOf, readmeOf } from './readme.mjs';

const NEWS = 20; // more than the page shows of one project
const MOST = 100; // tasks of one kind, as on a project's own page
const boards = new Map();
const readmes = new Map();
/** Whether it has one, and its first words. A README that can't be read costs only itself, never the board. */
const about = (root) => { try { const one = readme(root); return { about: one?.what ?? null, readme: !!one }; } catch { return { about: null }; } };
const readme = (root) => { const now = readmeOf(root, readmes.get(root)); readmes.set(root, now); return now; };

/** A project's times by this computer's clock: its board goes by the clock of the place it's kept. */
function here(value, ahead) {
  if (!ahead) return value;
  return JSON.parse(JSON.stringify(value, (key, v) => (['at', 'seen', 'now'].includes(key) && typeof v === 'number' ? v - ahead : v)));
}

/** What needs this person there, and who is at work: by the same rules as the project's own page, so both say the same. */
function going(page, log) {
  const person = log.config('user.name') ?? 'You';
  const tasks = tasksOf(page);
  const team = teamOf(tasks, { person, now: page.now }).filter((one) => one.live);
  const today = new Date(page.now).toDateString();
  const news = newsOf(log);
  return {
    needs: needsOf(tasks, person, news.waiting, page.now, page.decide).map(({ id, kind, title, name }) => ({ id, kind, title: String(title).slice(0, 300), ...(name && kind !== 'review' ? { name: bare(name).slice(0, 200).replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) } : {}) })),
    team: team.slice(0, 6).map(({ key, app, person: whose, mine, mood, says }) => ({ key, app, person: whose, mine, mood, says })),
    busy: team.reduce((n, one) => n + one.sessions.filter((s) => s.mood !== 'ask').length, 0), // who only waits for an answer isn't at work
    hub: place(log) ? { at: news.at, failed: news.failed } : null,
    today: tasks.filter((t) => t.is === 'done' && new Date(t.at).toDateString() === today).length,
  };
}

/** What the page with all projects shows of one. */
function brief(page, board, log) {
  if (!page.groups) return { name: page.repo };
  const { trouble, check, working, open, done } = page.groups;
  const used = tokens(board).people.filter((one) => one.in + one.out);
  return {
    name: page.settings.name ?? page.repo,
    color: page.settings.color ?? null,
    stays: page.settings.staleMinutes * 60_000,
    counts: { trouble: trouble.length, check: check.length, working: working.length, open: open.length, done: done.length },
    tasks: { trouble: trouble.slice(0, MOST), check: check.slice(0, MOST), working: working.slice(0, MOST) },
    events: page.events.slice(0, NEWS),
    ...going(page, log),
    ...(used.length ? { tokens: { part: used.some((one) => one.part), in: used.reduce((sum, one) => sum + one.in, 0), out: used.reduce((sum, one) => sum + one.out, 0) } } : {}),
  };
}

/** The board of a folder, opened again when it was moved or its remote changed. */
function boardOf(root) {
  if (!existsSync(root)) throw new Error('Its folder is gone.');
  const now = stamp(root);
  if (boards.get(root)?.stamp !== now) boards.set(root, { stamp: now, read: reading(boardIn(root)) });
  return boards.get(root).read;
}

parentPort.on('message', ({ id, root, what }) => {
  let answer;
  if (what === 'readme' || what.startsWith('art ')) {
    // Apart from the board: what a project is can be read when its board can't.
    try { const one = readme(root); answer = what === 'readme' ? { readme: one && { what: one.what, pieces: one.pieces } } : { art: pictureOf(root, one, Number(what.slice(4))) }; } catch { answer = {}; }
    return parentPort.postMessage({ id, ...answer });
  }
  try {
    const read = boardOf(root);
    const board = what === 'last' ? read.last() : read.load({ logins: what === 'board' });
    const page = forPage(board, read.log, null);
    const ahead = Math.round((read.log.now() - Date.now()) / 1000) * 1000;
    answer = { problem: what === 'last' ? null : read.problem, brief: { ...here(brief(page, board, read.log), ahead), ...about(root) }, ...(what === 'brief' ? {} : { page }) };
  } catch (error) {
    answer = { problem: error.message };
  }
  parentPort.postMessage({ id, ...answer });
});
