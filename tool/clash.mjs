// Git knows the files. The board only supplies the task and the worker's name.
import { execFile, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardError } from './git.mjs';
import { ago, clean, label } from './rules.mjs';

const DAY = 86_400_000;
const quote = (text, max = 100) => `"${clean(text, max).replaceAll('"', "'")}"`;
const boardRef = (ref) => /^refs\/agent-board\//.test(ref) || /^refs\/(?:heads|remotes\/[^/]+)\/agent-board$/.test(ref);
const noise = (file) => /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$|\.(?:min\.(?:js|css)|map)$|(?:^|\/)(?:dist|build|generated|vendor)\//.test(file);
function runner(cwd, deadline) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  return (args, { at = cwd, input, extra = {}, allow = false } = {}) => {
    const left = Math.min(30_000, deadline - Date.now());
    if (left <= 0) throw new BoardError('Clash check ran out of time.');
    const result = spawnSync('git', ['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'rerere.enabled=false', ...args], {
      cwd: at, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      timeout: Math.max(1, Math.floor(left)), killSignal: 'SIGKILL',
      env: { ...env, GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...extra },
    });
    if (result.error || (!allow && result.status !== 0)) throw new BoardError(`Clash check: ${clean(result.error?.message ?? result.stderr, 240) || 'git failed.'}`);
    return { code: result.status, out: result.stdout, err: result.stderr };
  };
}

/** Folders left by a look that was killed. A look takes seconds, so an hour is long over. */
function sweep(common) {
  for (const name of readdirSync(common).filter((name) => name.startsWith('agent-board-clash-'))) {
    try { if (Date.now() - statSync(path.join(common, name)).mtimeMs > 3_600_000) rmSync(path.join(common, name), { recursive: true, force: true }); } catch { /* another look took it away */ }
  }
}
const UNMERGED = /(?:^|\0)(?:DD|AU|UD|UA|DU|AA|UU) /;
/** What a folder holds now, as a commit no branch points at: nothing in the folder or its index changes. */
function snapshot(run, folder, head, common) {
  const changed = run(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { at: folder }).out;
  if (!changed) return { oid: head, dirty: false };
  // Half a merge is nobody's work yet, and its files can hold both sides.
  if (UNMERGED.test(changed)) return { oid: head, dirty: false, halfway: true };
  sweep(common);
  const temp = mkdtempSync(path.join(common, 'agent-board-clash-'));
  try {
    const index = path.join(temp, 'index');
    const own = run(['rev-parse', '--path-format=absolute', '--git-path', 'index'], { at: folder }).out.trim();
    // Start with the real index so staged, ignored files and sparse checkouts count too.
    if (existsSync(own)) copyFileSync(own, index);
    const extra = { GIT_INDEX_FILE: index };
    if (!existsSync(own)) run(['read-tree', head], { at: folder, extra });
    // A new repository inside this one, with no commit yet, can't be added. Then only the files git knows count.
    if (run(['add', '-A', '--', '.'], { at: folder, extra, allow: true }).code !== 0) run(['add', '-u', '--', '.'], { at: folder, extra });
    const tree = run(['write-tree'], { at: folder, extra }).out.trim();
    const merging = path.join(path.dirname(own), 'MERGE_HEAD'); // a merge that's resolved, but not committed
    const parents = [head, ...(existsSync(merging) ? readFileSync(merging, 'utf8').split('\n').filter((id) => /^[a-f0-9]{40,64}$/.test(id)) : [])];
    // The same files always make the same commit, so what was found for them can be used again.
    const by = { NAME: 'agent-board', EMAIL: 'board@local', DATE: '1970-01-01T00:00:00Z' };
    const stamp = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((role) => Object.entries(by).map(([key, value]) => [`GIT_${role}_${key}`, value])));
    const oid = run(['-c', 'commit.gpgSign=false', 'commit-tree', tree, ...parents.flatMap((id) => ['-p', id]), '-m', 'Work in this checkout'], { at: folder, extra: { ...extra, ...stamp } }).out.trim();
    return { oid, dirty: true };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

function tasksFor(board, names) {
  const latest = new Map();
  for (const event of board?.events ?? []) if (event.task && event.where) latest.set(event.task, event);
  const tasks = [];
  for (const [task, event] of latest) {
    // The form puts the files on a line of their own under the branch.
    const branch = event.where.split('\n')[0].replace(/@[0-9a-f]{4,64}$/i, '');
    if (names.has(branch)) tasks.push({ task, worker: label(event.who) });
  }
  return tasks;
}

const FLAGS = ['--literal-pathspecs', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'rerere.enabled=false'];
function batchRows(out, count) {
  const rows = out.split('\0');
  const results = [];
  for (let i = 0; i < count; i++) {
    const status = rows.shift();
    const tree = rows.shift();
    if (!['0', '1'].includes(status) || !/^[a-f0-9]{40,64}$/.test(tree)) throw new BoardError('Cannot read the merge results.');
    const files = [];
    while (rows[0]) files.push(rows.shift());
    rows.shift();
    results.push({ tree, clean: status === '1', conflicts: files });
  }
  return results;
}
const mergeArgs = ['merge-tree', '--stdin', '--name-only', '--no-messages', '-z'];
function mergeBatch(run, lines) {
  if (!lines.length) return [];
  return batchRows(run(mergeArgs, { input: lines.join('\n') + '\n' }).out, lines.length);
}
function asyncBatch(cwd, lines, deadline) {
  return new Promise((resolve, reject) => {
    const left = deadline === Infinity ? 120_000 : Math.min(30_000, deadline - Date.now()); // someone asked for this and can stop it
    if (left <= 0) return reject(new BoardError('Clash check ran out of time.'));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const child = execFile('git', [...FLAGS, ...mergeArgs], { cwd, env: { ...env, GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, timeout: left, killSignal: 'SIGKILL', maxBuffer: 64 << 20 }, (error, stdout) => {
      if (error) return reject(new BoardError('Clash pair check failed or ran out of time.'));
      try { resolve(batchRows(stdout, lines.length)); } catch (error) { reject(error); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(lines.join('\n') + '\n');
  });
}
function notesAt(common) {
  const file = path.join(common, 'agent-board', 'clash.json');
  return {
    recall() { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } },
    remember(_key, value) {
      mkdirSync(path.dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      try { writeFileSync(temp, JSON.stringify(value)); renameSync(temp, file); }
      finally { rmSync(temp, { force: true }); }
    },
  };
}
/** Whether this git, by what `git --version` says, can compare branches the way this needs. */
export function canCompare(said) {
  const [, major, minor] = (/git version (\d+)\.(\d+)/.exec(said) ?? []).map(Number);
  return major > 2 || (major === 2 && minor >= 45);
}
/** Each tip is first merged with main. Pair checks then compare only work added to main. */
export async function findClashes({ cwd = process.cwd(), remote = 'origin', board, known = false, all = false, days = 14, main, commit, where, deadline = Infinity, notes } = {}) {
  const empty = { exact: true, known, all, ageMs: null, clashes: [], mainConflicts: [], branches: [] };
  if (remote === '.') return { ...empty, message: 'Clash needs a shared remote; this board is local.' };
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(remote)) throw new BoardError('Clash needs a named remote.');
  if (!String(days).trim() || !Number.isFinite(Number(days)) || Number(days) < 0) throw new BoardError('--days needs a number of days.');
  const run = runner(cwd, deadline);
  const [root, common, head, symbolic] = run(['rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir', 'HEAD', '--symbolic-full-name', 'HEAD']).out.trimEnd().split('\n');
  notes ??= notesAt(common);
  let saved;
  try { saved = notes.recall('clash.json'); } catch { /* A broken note is a cache miss. */ }
  let fetchedAt = Number.isFinite(saved?.fetchedAt) ? saved.fetchedAt : null;
  if (!known) {
    // Branches that are gone from the remote go here too, as with git fetch --prune. Someone who set up their own way of
    // fetching may keep other things in the same place, so then nothing is removed.
    const usual = run(['config', '--get-all', `remote.${remote}.fetch`], { allow: true }).out.trim() === `+refs/heads/*:refs/remotes/${remote}/*`;
    run(['fetch', '--quiet', usual ? '--prune' : '--no-prune', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', '--', remote, `+refs/heads/*:refs/remotes/${remote}/*`]);
    fetchedAt = Date.now();
  }
  let mainOid;
  for (const ref of main ? [`refs/remotes/${remote}/${main}`, main] : [`refs/remotes/${remote}/main`, 'refs/heads/main', `refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/master`, 'refs/heads/master']) {
    const got = run(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { allow: true });
    if (got.code === 0) { mainOid = got.out.trim(); main = ref; break; }
  }
  if (!mainOid) return { ...empty, message: 'No main branch found; use clash --main <branch>.' };
  if (!canCompare(run(['--version']).out)) return { ...empty, exact: false, message: 'Clash needs Git 2.45 or newer to compare work on top of main; conflicts unknown.' };
  const mainTree = run(['rev-parse', `${mainOid}^{tree}`]).out.trim();
  const fields = run(['for-each-ref', '--no-merged', mainOid, '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(authorname)%00%(symref)%00', 'refs/heads/', 'refs/remotes/']).out.split('\0');
  const candidates = [];
  const cutoff = Date.now() - Number(days) * DAY;
  /** A branch here and its copy on the board's remote are one branch to people, so they go by one name. */
  const nameOf = (ref) => ref.replace(/^refs\/heads\//, '').replace(`refs/remotes/${remote}/`, '').replace(/^refs\/remotes\//, '');
  const elsewhere = !!commit && commit !== head;
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [raw, oid, at, author, symref] = fields.slice(i, i + 5);
    const ref = raw.replace(/^\n/, '');
    if (symref || boardRef(ref) || /^refs\/remotes\/[^/]+\/HEAD$/.test(ref) || Number(at) * 1000 < cutoff || (ref === symbolic && !elsewhere)) continue;
    candidates.push({ ref, oid, author, at: Number(at), branch: ref.replace(/^refs\/(?:heads|remotes)\//, ''), name: nameOf(ref) });
  }
  const own = commit ? { oid: commit, dirty: false } : snapshot(run, root, head, common);
  const author = run(['show', '-s', '--format=%an', commit ?? head, '--']).out.trim();
  const attached = symbolic && symbolic !== 'HEAD' && !elsewhere;
  const ours = { ...own, current: true, ref: attached ? symbolic : '', branch: attached ? symbolic.replace(/^refs\/heads\//, '') : elsewhere && where ? where : `detached@${(commit ?? head).slice(0, 10)}`, author };
  ours.name = ours.branch;
  // Worktree I/O is per checkout, never per remote branch. A look at one commit leaves the other folders alone.
  for (const block of commit ? [] : run(['worktree', 'list', '--porcelain', '-z']).out.split('\0\0')) {
    const values = new Map(block.split('\0').map((row) => { const at = row.indexOf(' '); return [row.slice(0, at), row.slice(at + 1)]; }));
    const folder = values.get('worktree'), ref = values.get('branch'), tip = values.get('HEAD');
    if (!folder || !tip || !existsSync(folder) || realpathSync(folder) === realpathSync(root) || boardRef(ref ?? '')) continue;
    const work = snapshot(run, folder, tip, common);
    const existing = candidates.find((branch) => branch.ref === ref);
    if (existing) Object.assign(existing, work);
    else if (work.dirty || !ref) candidates.push({ ...work, tip, ref: ref ?? '', branch: ref?.replace(/^refs\/heads\//, '') ?? `detached@${tip.slice(0, 10)}`, name: ref ? nameOf(ref) : `detached@${tip.slice(0, 10)}`, author: '' });
  }
  const unnamed = candidates.filter((b) => !b.author);
  if (unnamed.length) {
    const rows = run(['show', '-s', '--format=%H%x00%an%x00', ...new Set(unnamed.map((b) => b.tip ?? b.oid)), '--']).out.split('\0');
    const authors = new Map();
    for (let i = 0; i + 1 < rows.length; i += 2) authors.set(rows[i].trim(), rows[i + 1]);
    for (const b of unnamed) b.author = authors.get(b.tip ?? b.oid) ?? '';
  }
  // One name is one branch: yours is the one in this folder, and for the others the copy with the newest work counts.
  const byName = new Map([[ours.name, ours]]);
  for (const one of candidates) {
    const had = byName.get(one.name);
    if (!had || (had !== ours && !had.dirty && (one.dirty || one.at > had.at))) byName.set(one.name, one);
  }
  // Two names on one commit are the same work, so it's compared once and keeps the tasks of both.
  const byWork = new Map();
  for (const one of byName.values()) {
    const had = byWork.get(one.oid);
    if (!had) byWork.set(one.oid, one);
    else {
      (had.also ??= []).push(one.name);
      if (had === ours && !ours.ref && one.ref) Object.assign(ours, { name: one.name, branch: one.branch });
    }
  }
  const branches = [...byWork.values()];
  for (const branch of branches) {
    branch.tasks = tasksFor(board, new Set([branch.branch, branch.ref, branch.name, ...(branch.also ?? [])]));
  }
  const valid = (value) => value && /^[a-f0-9]{40,64}$/.test(value.tree) && typeof value.clean === 'boolean' && Array.isArray(value.conflicts) && Array.isArray(value.files) && [...value.conflicts, ...value.files].every((f) => typeof f === 'string');
  const cache = saved?.version === 4 && saved.main === mainOid ? saved.entries ?? {} : {};
  // Unreachable merge trees can be collected by Git between looks.
  const cached = branches.filter((branch) => valid(cache[branch.oid]));
  if (cached.length) {
    const checks = run(['cat-file', '--batch-check=%(objecttype)'], { input: cached.map((b) => cache[b.oid].tree).join('\n') + '\n' }).out.trim().split('\n');
    cached.forEach((branch, i) => { if (checks[i] !== 'tree') return; const { tree, clean, conflicts, files } = cache[branch.oid]; Object.assign(branch, { tree, clean, conflicts, files }); });
  }
  const missing = branches.filter((branch) => !branch.tree);
  let related = missing;
  let merges;
  try { merges = mergeBatch(run, related.map((b) => `${mainOid} ${b.oid}`)); }
  catch (error) {
    if (!/unrelated histories/.test(error.message)) throw error;
    // One orphan history must not stop all the source branches. Read the graph once, only on this path.
    const graph = run(['rev-list', '--boundary', '--parents', ...missing.map((b) => b.oid), '--not', mainOid, '--']).out.trim().split('\n');
    const children = new Map(), nodes = new Set(), reached = new Set(), queue = [];
    for (const row of graph) {
      const [raw, ...parents] = row.split(' ');
      const oid = raw.replace(/^-/, '');
      nodes.add(oid);
      if (raw.startsWith('-')) { reached.add(oid); queue.push(oid); }
      for (const parent of parents) { const list = children.get(parent) ?? []; list.push(oid); children.set(parent, list); }
    }
    for (let i = 0; i < queue.length; i++) for (const child of children.get(queue[i]) ?? []) if (!reached.has(child)) { reached.add(child); queue.push(child); }
    related = missing.filter((b) => !nodes.has(b.oid) || reached.has(b.oid));
    // Where the history was cut off, two branches can look unrelated only because the part they share isn't here.
    if (related.length < missing.length && run(['rev-parse', '--is-shallow-repository']).out.trim() === 'true') return { ...empty, main, exact: false, fetchedAt, message: `This clone holds only part of the history, so clashes can't be worked out. Get the rest with: git fetch --unshallow ${remote}` };
    for (const b of missing) if (!related.includes(b)) Object.assign(b, { tree: mainTree, clean: true, conflicts: [], files: [] });
    merges = mergeBatch(run, related.map((b) => `${mainOid} ${b.oid}`));
  }
  related.forEach((branch, i) => Object.assign(branch, merges[i]));
  if (missing.length) {
    const output = run(['diff-tree', '--stdin', '-r', '--no-renames', '-z'], { input: missing.filter((b) => b.tree !== mainTree).map((b) => `${mainTree} ${b.tree}\n`).join('') }).out;
    const diffs = new Map();
    let files;
    // A line about the file, then its name, by turns. A name can hold anything, even what looks like a heading.
    const rows = output.split('\0');
    for (let i = 0; i + 1 < rows.length; i += 2) {
      const header = /^[a-f0-9]{40,64} ([a-f0-9]{40,64})\n/.exec(rows[i]);
      if (header) diffs.set(header[1], (files = []));
      files.push(rows[i + 1]);
    }
    for (const branch of missing) branch.files = (diffs.get(branch.tree) ?? []).filter((f) => !branch.conflicts.includes(f));
  }
  // This look's branches first, then what earlier looks at more of them found, for as long as main stays where it is.
  const entries = {};
  let size = 0;
  for (const [oid, { tree, clean, conflicts, files }] of [...branches.map((b) => [b.oid, b]), ...Object.entries(cache).filter(([, value]) => valid(value))]) {
    if (entries[oid]) continue;
    const entry = { tree, clean, conflicts, files };
    if ((size += JSON.stringify(entry).length) > 4 << 20) break;
    entries[oid] = entry;
  }
  const remember = (all) => {
    const alive = new Set(Object.entries(entries).flatMap(([oid, { tree }]) => [oid.slice(0, 20), tree.slice(0, 20)]));
    const kept = Object.entries(all).filter(([key]) => alive.has(key.slice(0, 20)) && alive.has(key.slice(20))).slice(-20_000);
    try { notes.remember('clash.json', { version: 4, main: mainOid, fetchedAt, entries, pairs: Object.fromEntries(kept) }); } catch { /* Notes are only a speed aid. */ }
  };
  const live = branches.filter((branch) => branch.tree !== mainTree || !branch.clean);
  const mainConflicts = live.filter((branch) => !branch.clean).map((branch) => ({ ...branch, files: branch.conflicts }));
  const pairs = sharing(all ? live : [ours, ...live.filter((b) => b !== ours)], all);
  // The same two trees on the same main always give the same answer, so each pair is compared once.
  const met = saved?.version === 4 && saved.main === mainOid && saved.pairs && typeof saved.pairs === 'object' ? saved.pairs : {};
  const fresh = {};
  const key = (a, b) => (a < b ? `${a.slice(0, 20)}${b.slice(0, 20)}` : `${b.slice(0, 20)}${a.slice(0, 20)}`);
  const byTree = ({ left, right }) => key(left.tree, right.tree);
  const byCommit = ({ left, right }) => key(left.oid, right.oid);
  const answer = (name) => { const got = fresh[name] ?? met[name]; return Array.isArray(got) && got.every((f) => typeof f === 'string') ? got : null; };
  /** Compares pairs in up to four processes at once, and keeps every answer under its name. */
  const compare = async (list, name, line) => {
    const groups = Array.from({ length: Math.min(4, Math.ceil(list.length / 6)) }, () => []);
    list.forEach((pair, i) => groups[i % groups.length].push(pair));
    await Promise.all(groups.map(async (group) => {
      // The time limit is for a git that hangs, not for many branches on a slow computer. So it's for each few hundred.
      for (let at = 0; at < group.length; at += 300) {
        const some = group.slice(at, at + 300);
        const results = await asyncBatch(cwd, some.map(line), deadline);
        some.forEach((pair, i) => { fresh[name(pair)] = results[i].conflicts; });
      }
    }));
  };
  await compare(pairs.filter((pair) => !answer(byTree(pair))), byTree, ({ left, right }) => `${mainTree} -- ${left.tree} ${right.tree}`);
  // A branch that was started from another one holds its work already, so those two are compared from where they split.
  const suspects = pairs.filter((pair) => answer(byTree(pair)).length && !answer(byCommit(pair)));
  if (suspects.length) {
    const built = stacked(run, suspects, mainOid);
    for (const pair of suspects) if (!built.has(pair)) fresh[byCommit(pair)] = answer(byTree(pair));
    await compare([...built], byCommit, ({ left, right }) => `${left.oid} ${right.oid}`);
  }
  const clashes = pairs.map((pair) => {
    // A rename conflict may be reported at its new path, rather than the shared old path. What conflicts with main already is said there.
    const files = (answer(byTree(pair)).length ? answer(byCommit(pair)) : []).filter((f) => !pair.left.conflicts.includes(f) && !pair.right.conflicts.includes(f));
    return { kind: files.length ? 'conflict' : 'overlap', left: pair.left, right: pair.right, files: files.length ? files : pair.shared };
  });
  if (Object.keys(fresh).length || missing.length || !known) remember({ ...met, ...fresh });
  clashes.sort((a, b) => a.right.branch.localeCompare(b.right.branch));
  return { ...empty, main, fetchedAt, ageMs: fetchedAt === null ? null : Math.max(0, Date.now() - fetchedAt), branches: live, mainConflicts, clashes, ...(own.halfway ? { halfway: true } : {}) };
}

/** The pairs that changed the same file, or where one has a file and the other a folder of that name. */
function sharing(pool, all) {
  const holders = new Map(), pairs = new Map();
  pool.forEach((branch, i) => { for (const file of branch.files) holders.set(file, [...(holders.get(file) ?? []), i]); });
  const add = (i, j, file) => {
    if (i === j || (!all && i && j)) return;
    const [a, b] = i < j ? [i, j] : [j, i];
    const pair = pairs.get(a * pool.length + b) ?? { left: pool[a], right: pool[b], shared: [] };
    pair.shared.push(file);
    pairs.set(a * pool.length + b, pair);
  };
  for (const [file, by] of holders) {
    by.forEach((i, at) => { for (const j of by.slice(at + 1)) add(i, j, file); });
    for (let end = file.indexOf('/'); end > 0; end = file.indexOf('/', end + 1)) for (const j of holders.get(file.slice(0, end)) ?? []) for (const i of by) add(i, j, file);
  }
  return [...pairs.entries()].sort((a, b) => a[0] - b[0]).map(([, pair]) => pair);
}

/** Which of these pairs hold a commit in common that main doesn't have. */
function stacked(run, pairs, mainOid) {
  const tips = [...new Set(pairs.flatMap(({ left, right }) => [left.oid, right.oid]))];
  const parents = new Map(run(['rev-list', '--parents', '--stdin'], { input: `${tips.join('\n')}\n^${mainOid}\n` }).out.trim().split('\n').map((row) => { const [oid, ...up] = row.split(' '); return [oid, up]; }));
  const holds = new Map(tips.map((tip) => {
    const found = new Set(), queue = [tip];
    for (let oid; (oid = queue.pop());) if (parents.has(oid) && !found.has(oid)) { found.add(oid); queue.push(...parents.get(oid)); }
    return [tip, found];
  }));
  return new Set(pairs.filter(({ left, right }) => {
    const [few, many] = [holds.get(left.oid), holds.get(right.oid)].sort((a, b) => a.size - b.size);
    return [...few].some((oid) => many.has(oid));
  }));
}
const short = (branch) => branch.name;
/** Every name, for the lists where people look for their own. */
const every = (branches) => branches.flatMap((branch) => [branch.name, ...(branch.also ?? [])]);
const few = (list, max) => `${list.slice(0, max).map((name) => quote(name)).join(', ')}${list.length > max ? `, and ${list.length - max} more` : ''}`;
const names = (branch) => `${quote(short(branch), 65)} by ${quote(branch.author, 40)}${(branch.tasks ?? []).slice(0, 1).map(({ task, worker }) => `; task ${quote(task, 40)} / ${quote(worker, 40)}`).join('')}`;
export function clashLines(report, { brief = false } = {}) {
  if (report.message) return brief ? [] : [report.message];
  const real = report.clashes.filter((c) => c.kind === 'conflict');
  const substantive = real.filter((c) => c.files.some((f) => !noise(f)));
  const shown = substantive.map((c) => ({ ...c, files: c.files.filter((f) => !noise(f)) }));
  const lines = [];
  const own = report.mainConflicts.find((b) => b.current);
  if (report.halfway && !brief) lines.push('A merge here has conflicts left, so this goes by your last commit.');
  if (own && !report.all) lines.push(`Your branch conflicts with main: ${own.files.filter((f) => !noise(f)).slice(0, 3).map((f) => quote(f)).join(', ') || 'lock files only'}.`);
  if (report.all && !brief) {
    const files = new Map(), peers = new Map();
    const put = (map, key, value) => map.set(key, (map.get(key) ?? new Set()).add(value));
    for (const { left, right, files: hit } of shown) {
      for (const file of hit) { put(files, file, short(left)); put(files, file, short(right)); }
      put(peers, short(left), short(right));
      put(peers, short(right), short(left));
    }
    const most = (map) => [...map].sort((a, b) => b[1].size - a[1].size);
    if (files.size) lines.push('Files that cause the most clashes:', ...most(files).slice(0, 5).map(([file, by]) => `  ${quote(file)}: ${by.size} branches change it in ways that clash`));
    if (peers.size) lines.push('Branches that clash with each other:', ...most(peers).slice(0, 10).map(([branch, others]) => `  ${quote(branch)} with ${few([...others], 3)}`));
    if (peers.size > 10) lines.push(`  and ${peers.size - 10} more (--json has them all)`);
    const blocked = new Set(real.flatMap((c) => [short(c.left), short(c.right)]));
    const ready = report.branches.filter((b) => b.clean && !blocked.has(short(b)));
    const busy = new Set(peers.keys());
    const locks = report.branches.filter((b) => blocked.has(short(b)) && !busy.has(short(b)));
    if (locks.length) lines.push(`Clash only in lock or generated files, which a new install settles (${every(locks).length}): ${few(every(locks), 10)}`);
    if (ready.length) lines.push(`Clash with nothing, so they can go in first (${every(ready).length}): ${few(every(ready), 10)}`);
    if (report.mainConflicts.length) lines.push(`Conflict with main on their own, so they need main merged in (${every(report.mainConflicts).length}): ${few(every(report.mainConflicts), 10)}`);
  } else {
    for (const c of shown) lines.push(`Clash with ${names(c.right)}: ${c.files.slice(0, 3).map((f) => quote(f, 65)).join(', ')}.`);
    const overlaps = report.clashes.filter((c) => c.kind === 'overlap').length;
    if (overlaps && !brief) lines.push(`${overlaps} branches touch the same files and merge cleanly.`);
  }
  if (!report.all && !substantive.length && real.length) lines.push(`Lock/generated files only: ${[...new Set(real.flatMap((c) => c.files))].slice(0, 5).map((f) => quote(f)).join(', ')}.`);
  if (brief) return lines.slice(0, 3);
  const age = report.ageMs === null ? 'branch fetch age unknown' : `branches fetched ${ago(report.ageMs)} ago`;
  if (!lines.length) return [`No clashes (${age}).`];
  return [...lines, age + '.'];
}
/** Characters that move a terminal's cursor or turn text around. A branch can be named with them. */
const UNSEEN = /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufff9-\ufffb]/g;
export async function clashCommand(ctx, _args, { brief, ...options }) {
  const board = ctx.log.read(ctx.log.known());
  const report = await findClashes({ cwd: ctx.log.root, remote: ctx.log.remote, board, notes: ctx.log, ...options, ...(brief ? { known: true, deadline: Date.now() + 10_000 } : {}) });
  const lines = clashLines(report, { brief });
  if (options.json || lines.length) process.stdout.write(`${options.json ? JSON.stringify(report).replace(UNSEEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : lines.join('\n')}\n`);
}

/**
 * For `done`: looks in a second process while this one is busy with the push, so the warning costs next to nothing.
 * If it isn't ready soon after the push, nothing is said, and what it finds is kept for the next look.
 */
export function lookForClashes(log, { patience = 250, commit, where } = {}) {
  const nothing = { tell: async () => {}, stop() {} };
  if (log.remote === '.' || !commit || process.env.AGENT_BOARD_CLASH === 'off') return nothing;
  let child;
  try { child = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'board.mjs'), 'clash', '--brief', '--commit', commit, ...(where ? ['--where', where] : [])], { cwd: log.root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); } catch { return nothing; }
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
  const over = new Promise((resolve) => { child.once('error', () => resolve(1)); child.once('close', resolve); });
  const letGo = () => { child.stdout.destroy(); child.unref(); };
  return {
    /** The work was refused, so there is nothing to warn about. */
    stop() { child.kill(); letGo(); },
    async tell(say) {
      let timer;
      const code = await Promise.race([over, new Promise((resolve) => { timer = setTimeout(resolve, patience, null); })]);
      clearTimeout(timer);
      if (code === 0 && out.trim()) return say(out.trimEnd());
      letGo();
    },
  };
}
