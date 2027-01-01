#!/usr/bin/env node
// Has real agents check old work again, to see whether a change in what they are told helps. Words that sound better
// often do nothing, and some make it worse. So each change is tried on work of which we know by now whether it was good.
// It isn't part of what `init` copies. How to use it: evals/README.md
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { clean, isTaskId } from '../tool/rules.mjs';
import { FOLDER, REFS } from '../tool/setup.mjs';
import { MARKS } from '../tool/who.mjs';

const MOST = 15 * 60_000; // one check. The slowest we saw that still answered took 9 minutes

/** The cases in a file, or what is wrong with it. */
export function readCases(text, folder = '.') {
  let raw;
  try { raw = JSON.parse(text); } catch (error) { throw new Error(`The cases are not valid JSON: ${error.message}`); }
  if (!Array.isArray(raw) || !raw.length) throw new Error('The file has to hold a list of cases.');
  const names = new Set();
  return raw.map((one, i) => {
    const wrong = (what) => { throw new Error(`Case ${i + 1}${typeof one?.name === 'string' ? ` (${one.name})` : ''}: ${what}`); };
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(one?.name ?? '')) wrong('"name" takes small letters, digits and dashes.');
    if (names.has(one.name)) wrong('there is another one with this name.');
    names.add(one.name);
    for (const key of ['from', 'board', 'main']) if (typeof one[key] !== 'string' || !one[key] || one[key].startsWith('-')) wrong(`"${key}" is missing. It is ${key === 'from' ? 'a folder with the repository' : 'a commit'}.`);
    if (!isTaskId(one.task)) wrong('"task" is the name of the task that is checked.');
    if (!['confirm', 'reject'].includes(one.right)) wrong('"right" is confirm or reject: what we know now is the right answer.');
    if (one.because !== undefined && (!Array.isArray(one.because) || !one.because.length || one.because.some((word) => typeof word !== 'string' || !word))) wrong('"because" is a list of words. One of them has to be in the reason.');
    if (one.right === 'reject' && !one.because) wrong('"because" is missing. Without it, sending work back for a wrong reason would count as right.');
    return { ...one, from: path.resolve(folder, one.from) };
  });
}

/** What an answer is worth: right, wrong, or right by luck, with a reason that isn't the real one. */
export function judge(one, answer) {
  if (!answer) return 'no answer';
  if (answer.said !== one.right) return 'wrong';
  if (one.right === 'confirm') return 'right';
  const why = answer.why.toLowerCase();
  return one.because.some((word) => why.includes(word.toLowerCase())) ? 'right' : 'other reason';
}

/** One row for each version and app: how often it was right about bad and about good work, and how long it took. */
export function table(results) {
  const rows = new Map();
  for (const one of results) {
    const key = `${one.version} · ${one.app}`;
    if (!rows.has(key)) rows.set(key, { bad: [0, 0], good: [0, 0], other: 0, none: 0, took: [] });
    const row = rows.get(key);
    const side = one.right === 'reject' ? row.bad : row.good;
    side[1]++;
    if (one.verdict === 'right') side[0]++;
    if (one.verdict === 'other reason') row.other++;
    if (one.verdict === 'no answer') row.none++;
    row.took.push(one.took);
  }
  const middle = (all) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];
  return ['| Version · app | Bad work sent back for the real reason | Sent back for another reason | Good work confirmed | No answer | Middle time |', '|---|---|---|---|---|---|',
    ...[...rows].map(([key, row]) => `| ${key} | ${row.bad.join(' of ')} | ${row.other} | ${row.good.join(' of ')} | ${row.none} | ${middle(row.took)} s |`)].join('\n');
}

const git = (...args) => {
  const { status, stdout, stderr } = spawnSync('git', args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(`git ${args[0] === '-C' ? args[2] : args[0]}: ${stderr.trim()}`);
  return stdout.trim();
};

/** The repository a folder is in: git finds commits from any folder in there, and copies only the whole. */
function topOf(folder) {
  let top;
  try { top = git('-C', folder, 'rev-parse', '--show-toplevel'); } catch { top = git('-C', folder, 'rev-parse', '--absolute-git-dir'); } // one without files of its own
  return realpathSync(top) === realpathSync(folder) ? folder : top;
}

/** The same case with where its board was, as that commit of the main branch says. A copy has the board in that place, or nobody finds it. */
export function placed(one) {
  const wrong = (what) => { throw new Error(`${one.name} can't be checked again: ${what}`); };
  const commit = (key) => { try { return git('-C', one.from, 'rev-parse', '--verify', '--quiet', `${one[key]}^{commit}`); } catch { return wrong(`there is no commit ${one[key]} in ${one.from}, which is its "${key}".`); } };
  const [board, main] = ['board', 'main'].map(commit);
  if (git('-C', one.from, 'rev-parse', '--is-shallow-repository') === 'true') wrong(`${one.from} is a shallow clone, and a copy of that has no hidden board and no older work. Get the rest first: git fetch --unshallow`);
  const file = `${FOLDER}/board.json`;
  let said;
  try { said = JSON.parse(git('-C', one.from, 'cat-file', 'blob', `${main}:${file}`)); } catch { wrong(`its "main" has no ${file} that can be read, and that says where the board is.`); }
  // As in readBoard. The remote must stay a name: an address would lead out of the copy.
  if (!REFS.includes(said?.ref) || typeof said.remote !== 'string' || !/^(?:\.|[A-Za-z0-9_][A-Za-z0-9._-]*)$/.test(said.remote)) wrong(`${file} in its "main" names a ref or remote that no board can use.`);
  return { ...one, from: topOf(one.from), board, main, ref: said.ref, remote: said.remote };
}

/** A copy of the repository as it was right before that check. Its remote is a copy too, so nothing reaches the real one. */
export function asItWas(one, folder) {
  const remote = path.join(folder, 'remote.git');
  git('clone', '--quiet', '--bare', '--no-hardlinks', one.from, remote);
  git('-C', remote, 'remote', 'remove', 'origin');
  git('-C', remote, 'update-ref', 'refs/heads/main', one.main);
  git('-C', remote, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  const repo = path.join(folder, 'repo');
  const alone = one.remote === '.'; // a board that was on one computer only, in the repository itself
  git('clone', '--quiet', ...(alone ? [] : ['--origin', one.remote]), remote, repo);
  git('-C', alone ? repo : remote, 'update-ref', one.ref, one.board);
  // Whoever asks is a person here, and not one of those who did the work.
  git('-C', repo, 'config', 'user.name', 'Replay');
  git('-C', repo, 'config', 'user.email', 'replay@example.test');
  return repo;
}

const env = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !MARKS.includes(key) && !/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)$/.test(key)));
const running = new Set();
/** Why there was no answer, as far as the crew says. */
const lastOf = (said) => clean(said.trim().split('\n').filter((line) => line.trim()).slice(-4).join(' / '), 600);

async function once(one, version, app, keep) {
  const folder = mkdtempSync(path.join(keep, `${one.name}-`));
  const tool = path.join(version.folder, 'tool', 'board.mjs');
  const repo = asItWas(one, folder);
  const began = Date.now();
  const { said, late } = await new Promise((resolve) => {
    const child = spawn(process.execPath, [tool, 'crew', '--check', app, '--tasks', one.task, '--runs', '1', '--yes'], { cwd: repo, env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let said = '';
    let late = false;
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (said += chunk));
    const stop = setTimeout(() => { late = true; child.kill('SIGTERM'); }, MOST);
    child.once('error', (error) => (said += error.message));
    child.once('close', () => { clearTimeout(stop); running.delete(child); resolve({ said, late }); });
  });
  const took = Math.round((Date.now() - began) / 1000);
  writeFileSync(path.join(folder, 'said.txt'), said);
  const { status, stdout } = spawnSync(process.execPath, [tool, 'status', '--json'], { cwd: repo, env: env(), encoding: 'utf8', maxBuffer: 1 << 26 });
  const task = status === 0 ? JSON.parse(stdout).tasks.find(({ id }) => id === one.task) : null;
  // An answer from before this check doesn't count as this one's.
  const entry = [task?.check, task?.sentBack].find((check) => check?.at >= began && check.who.person === 'Replay');
  const answer = entry ? { said: entry === task.check ? 'confirm' : 'reject', why: entry.why ?? entry.checked ?? '', ran: entry.ran ?? [] } : null;
  return { case: one.name, right: one.right, version: version.name, app, took, verdict: judge(one, answer), ...(late ? { late } : {}), ...(answer ?? { error: lastOf(said) }), folder };
}

async function main() {
  const { values, positionals: [file] } = parseArgs({ allowPositionals: true, options: { tool: { type: 'string', multiple: true }, app: { type: 'string', multiple: true }, times: { type: 'string', default: '1' }, at: { type: 'string', default: '3' }, out: { type: 'string' }, yes: { type: 'boolean' } } });
  if (!file) throw new Error('Which cases? node evals/again.mjs <cases.json> --tool old=<folder> --tool new=<folder> --app claude');
  const cases = readCases(readFileSync(file, 'utf8'), path.dirname(path.resolve(file))).map(placed);
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const versions = (values.tool ?? [`this=${here}`]).map((one) => {
    const [, name, folder] = /^([\w.-]+)=(.+)$/.exec(one) ?? [];
    if (!folder || !existsSync(path.join(folder, 'tool', 'board.mjs'))) throw new Error(`--tool takes a name and a folder with the tool in it, such as old=../agent-board. Not ${one}`);
    return { name, folder: path.resolve(folder) };
  });
  const apps = values.app ?? ['claude'];
  const [times, at] = [values.times, values.at].map(Number);
  if (!Number.isInteger(times) || times < 1 || !Number.isInteger(at) || at < 1) throw new Error('--times and --at take a whole number from 1.');
  // Case by case, so that the versions run side by side: a busy computer or service then slows both.
  const jobs = Array.from({ length: times }, () => cases.flatMap((one) => apps.flatMap((app) => versions.map((version) => [one, version, app])))).flat();
  console.log(`${jobs.length} real checks: ${cases.length} cases, ${versions.map(({ name }) => name).join(' and ')}, by ${apps.join(' and ')}, ${times === 1 ? 'once' : `${times} times`}. About 2 minutes each, ${at} at a time, on your own subscriptions.`);
  if (!values.yes) return console.log('Nothing was started. To start it, run the same with --yes.');
  const out = path.resolve(values.out ?? mkdtempSync(path.join(realpathSync(tmpdir()), 'agent-board-again-')));
  mkdirSync(out, { recursive: true });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { for (const child of running) child.kill('SIGTERM'); process.exitCode = 1; jobs.length = 0; });
  const results = [];
  await Promise.all(Array.from({ length: Math.min(at, jobs.length) }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const [one, version, app] = job;
      let result;
      try { result = await once(one, version, app, out); } catch (error) { result = { case: one.name, right: one.right, version: version.name, app, took: 0, verdict: 'no answer', error: error.message }; }
      results.push(result);
      writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
      console.log(`${result.case} · ${version.name} · ${app}: ${result.verdict} (${result.took} s)${result.error ? ` ${result.error}` : ''}`);
    }
  }));
  // What the agent itself wrote stays: it says why there was no answer.
  for (const { folder } of results) {
    const logs = folder && path.join(folder, 'repo', '.git', 'agent-board', 'crew');
    if (logs && existsSync(logs)) cpSync(logs, path.join(folder, 'logs'), { recursive: true, filter: (from) => from === logs || from.endsWith('.txt') });
  }
  for (const { folder } of results) if (folder) for (const name of ['remote.git', 'repo', 'repo-crew']) rmSync(path.join(folder, name), { recursive: true, force: true });
  console.log(`\n${table(results)}\n\nWhat each one said: ${path.join(out, 'results.json')}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
