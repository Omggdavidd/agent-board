// The git side of `start`: what a commit and a push would do here, and doing both. The rest of the board never commits
// or pushes someone's own files, so all of that is in this one place.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BoardError, withoutLogin } from './git.mjs';
import { FOLDER, asGit } from './setup.mjs';

const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));

/** Every file under these paths that git would commit or could, with git's two marks: staged, and not. Never what it ignores. */
function rows(log, paths) {
  const out = log.git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths.map((file) => `:(top,literal)${file}`)], { allow: true }).out;
  return out.split('\0').filter(Boolean).map((row) => ({ file: row.slice(3), staged: row[0], loose: row[1] }));
}
export const dirty = (log, paths) => rows(log, paths).map(({ file }) => file);

/** Each file's content in the last commit, as git's own name for it. */
export const committed = (log, paths) => new Map([...log.git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--', ...paths], { allow: true }).out.matchAll(/\S+ \S+ (\S+)\t([^\0]+)\0/g)].map(([, id, file]) => [file, id]));

/** What is staged for each file, the same way. */
const staging = (log, paths) => new Map([...log.git(['ls-files', '--stage', '--full-name', '-z', '--', ...paths.map((file) => `:(top,literal)${file}`)], { allow: true }).out.matchAll(/\S+ (\S+) 0\t([^\0]+)\0/g)].map(([, id, file]) => [file, id]));

/**
 * What the board wrote here and nobody has committed yet: each file, how it left it, and what the last commit and the
 * staging area had. A file is ours to commit only while all of that still holds. Looking at the text can't tell: a person may have added
 * to it, and an older version or another option may have written it.
 */
const notes = (log) => path.join(log.git(['rev-parse', '--absolute-git-dir']).out.trim(), 'agent-board', 'wrote.json'); // each worktree has its own
function wrote(log) {
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(notes(log), 'utf8'))));
  } catch {
    return new Map(); // nothing yet, or unreadable: then nothing counts as ours
  }
}
const print = (data) => createHash('sha256').update(data).digest('hex');
function now(root, file) {
  const full = path.join(root, file);
  if (!lstatSync(full, { throwIfNoEntry: false })) return null;
  try {
    return print(readFileSync(full));
  } catch {
    return 'unreadable';
  }
}

/** Splits what isn't committed under these paths: what the board left there, and what anyone else did. */
export function uncommitted(log, paths) {
  const found = rows(log, paths);
  const last = wrote(log);
  const base = committed(log, found.map(({ file }) => file));
  const ours = [];
  const theirs = [];
  for (const { file, staged, loose } of found) {
    if (staged === ' ' && !base.has(file) && now(log.root, file) === null) continue; // never committed, and gone again
    const note = last.get(file);
    // Staged one way and left another way is two versions, and a commit would lose one. Fine when both are the board's.
    const twice = (staged !== ' ' && loose !== ' ' && staged !== '?') || found.filter((row) => row.file === file).length > 1;
    const ok = note && (!twice || note.staged === (staging(log, [file]).get(file) ?? null)) && note.now === now(log.root, file) && note.base === (base.get(file) ?? null);
    (ok ? ours : theirs).push({ file, known: base.has(file) });
  }
  return { ours: ours.map(({ file }) => file), theirs };
}

/** Before writing: notes what each file will be. One that has someone's own changes in it doesn't become ours. */
export function note(log, changes) {
  if (!changes.length) return;
  const files = changes.map(({ full, text }) => ({ file: asGit(log.root, full), text }));
  const { theirs } = uncommitted(log, files.map(({ file }) => file));
  const base = committed(log, files.map(({ file }) => file));
  const staged = staging(log, files.map(({ file }) => file));
  const next = wrote(log);
  for (const { file, text } of files) {
    if (theirs.some((one) => one.file === file)) next.delete(file);
    else next.set(file, { now: text === null ? null : print(text), base: base.get(file) ?? null, staged: staged.get(file) ?? null });
  }
  mkdirSync(path.dirname(notes(log)), { recursive: true });
  writeFileSync(notes(log), JSON.stringify(Object.fromEntries(next)));
}
/** All that the question was about, to see afterwards if any of it changed while someone was reading. */
export const picture = (log, files) => JSON.stringify([log.git(['symbolic-ref', '--quiet', 'HEAD'], { allow: true }).out, log.git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allow: true }).out, rows(log, files), files.map((file) => now(log.root, file))]);
/** What the board noted, whether or not this version still has such a file. */
export const noted = (log) => [...wrote(log).keys()];

/** An address without how to get there: a clone may read over https and push over ssh. */
const repository = (url) => url.trim().replace(/^file:\/\//i, '').replace(/^ssh:\/\/(?:[^/@]*@)?([^/:]*)(?::\d+)?\//i, '$1/').replace(/^[a-z+]+:\/\/(?:[^/@]*@)?([^/]*)\//i, '$1/').replace(/^(?:[^/@:]*@)?([^/:]{2,}):/, '$1/').replace(/^\/+|\/+$/g, '').replace(/\.git$/, '').toLowerCase();

/** Where this branch goes, and what would go along with it. Refuses whatever would end halfway. */
export function look(log, remote) {
  const ask = (...args) => log.git(args, { allow: true }).out.trim();
  const branch = ask('symbolic-ref', '--quiet', '--short', 'HEAD');
  if (!branch) throw new BoardError('You are not on a branch, so there is nothing to push to. Go to your main branch first, such as: git switch main');
  for (const [name, what] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']]) if (ask('rev-parse', '--verify', '--quiet', name)) throw new BoardError(`This repository is halfway through a ${what}. Finish that first, then run this again.`);
  for (const name of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) if (!log.git(['var', name], { allow: true }).ok) throw new BoardError('Git doesn\'t know who you are yet, so it would refuse the commit. Tell it with: git config user.name "Your Name", and git config user.email you@example.com');

  const addresses = (...more) => ask('remote', 'get-url', '--all', ...more, remote).split('\n').filter(Boolean);
  const [reads] = addresses();
  const other = addresses('--push').find((url) => repository(url) !== repository(reads)) ?? null;
  // Some hosts have quite different addresses for one repository. The same branches at the same commits say it's one.
  const holds = (address) => log.git(['ls-remote', address], { allow: true }).out;
  if (other && (!holds(other) || holds(other) !== holds(reads))) throw new BoardError(`This clone reads ${remote} from one repository and pushes it to another: ${withoutLogin(other)}. The board has to be on the one everybody reads. Look at: git remote -v`);

  const tracked = ask('rev-parse', '--symbolic-full-name', '@{upstream}').startsWith(`refs/remotes/${remote}/`);
  const to = tracked ? log.config(`branch.${branch}.merge`)?.replace(/^refs\/heads\//, '') ?? branch : branch;
  // What the remote has right now. What this clone remembers of it can be old: a branch may be gone since.
  const seen = log.git(['ls-remote', '--symref', remote, 'HEAD', 'refs/heads/*']).out;
  const heads = new Map([...seen.matchAll(/^([0-9a-f]+)\trefs\/heads\/(\S+)$/gm)].filter(([, , name]) => name !== 'agent-board').map(([, id, name]) => [name, id]));
  // A remote can name a main branch it doesn't have. Then go by the usual names.
  const main = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(seen)?.[1] ?? ['main', 'master'].find((name) => heads.has(name)) ?? to;
  const there = heads.get(to) ?? null;
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (there && (!head || !log.git(['merge-base', '--is-ancestor', there, head], { allow: true }).ok)) throw new BoardError(`${remote} has work on ${to} that isn't here yet, so a push would be refused. Get it first: git pull ${remote} ${to}`);
  const count = () => {
    const have = [...log.git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${[...heads.values()].join('\n')}\n`, allow: true }).out.matchAll(/^([0-9a-f]+) commit$/gm)].map(([, id]) => id);
    return { have, ahead: head ? Number(log.git(['rev-list', '--count', '--stdin'], { input: `${[head, ...have.map((id) => `^${id}`)].join('\n')}\n` }).out) : 0 };
  };
  let { have, ahead } = count();
  // Someone else's push to main can hold back what this clone would need to count right. Gets it, and moves no branch.
  if (ahead && heads.has(main) && !have.includes(heads.get(main))) {
    log.git(['fetch', '--quiet', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', '--refmap=', remote, `refs/heads/${main}`], { allow: true });
    ({ have, ahead } = count());
  }
  // An empty remote has no main branch yet, and takes the first one it's given.
  return { branch, to, there, ahead, tracked, main, other: other && withoutLogin(other), isMain: !heads.size || main === to };
}

/** As the person would do it themselves: their own git hooks, signing and sign-in. A question git has goes to their terminal. */
function own(root, args, hide = false) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  // On Windows git warns, file by file, that line ends will change. That's no news, and nothing to act on. Someone who
  // chose what git says about it keeps that.
  const calm = process.platform === 'win32' && !spawnSync('git', ['config', 'core.safecrlf'], { cwd: root, env, encoding: 'utf8', windowsHide: true }).stdout?.trim();
  const run = (stderr) => spawnSync('git', [...(calm ? ['-c', 'core.safecrlf=false'] : []), ...args], { cwd: root, env, stdio: ['inherit', 'inherit', stderr], windowsHide: true }).status === 0;
  if (!hide) return run('inherit');
  // Git would repeat what stands in the address. Through a file, not a pipe: that waits for whatever a git hook leaves running.
  const folder = mkdtempSync(path.join(tmpdir(), 'agent-board-'));
  const file = path.join(folder, 'said');
  const to = openSync(file, 'wx', 0o600);
  try {
    return run(to);
  } finally {
    closeSync(to);
    process.stderr.write(withoutLogin(readFileSync(file, 'utf8')));
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Commits these files and nothing else, whatever else is staged. A commit that's refused leaves nothing staged. One of
 * the project's own checks may have rewritten files before it said no: ours go back to how they were.
 */
export function commit(log, files, message) {
  const named = (list) => list.map((file) => `:(top,literal)${file}`);
  const paths = named(files);
  const fresh = rows(log, files).filter(({ staged }) => staged === '?').map(({ file }) => file);
  const were = files.filter((file) => file.startsWith(`${FOLDER}/`) || fresh.includes(file)).map((file) => path.join(log.root, file)).filter((full) => lstatSync(full, { throwIfNoEntry: false })?.isFile()).map((full) => [full, readFileSync(full)]);
  if ((!fresh.length || own(log.root, ['add', '--intent-to-add', '--', ...named(fresh)])) && own(log.root, ['commit', '--quiet', '-m', message, '--', ...paths])) return;
  if (fresh.length) log.git(['reset', '--quiet', '--', ...named(fresh)], { allow: true });
  for (const [full, data] of were) if (!readFileSync(full).equals(data)) writeFileSync(full, data);
  throw new BoardError(`The commit didn't go through; git says why above. The board is started and its files are here, but nobody else has those yet. If it was one of your project's own checks, tell it to skip ${FOLDER}/. Then run this again: it goes on from here.`);
}

/** Pushes this branch alone: no tags, and nothing in submodules, whatever the person's settings add to a push. */
export function push(log, remote, { to, tracked }) {
  const address = log.git(['remote', 'get-url', '--push', '--all', remote], { allow: true }).out;
  const hidden = withoutLogin(address) !== address;
  if (!own(log.root, ['push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', ...(tracked ? [] : ['--set-upstream']), remote, `HEAD:refs/heads/${to}`], hidden)) {
    throw new BoardError(`The push didn't go through; git says why above. The board is started and the commit is here, but nobody else has that commit yet. If ${to} is protected, send it as a pull request instead: git push ${remote} HEAD:refs/heads/add-agent-board\nOtherwise run this again: it goes on from here.`);
  }
  // A clone's settings can send pushes somewhere else than where it reads.
  const [there] = log.git(['ls-remote', remote, `refs/heads/${to}`]).out.split('\t');
  if (there !== log.git(['rev-parse', 'HEAD']).out.trim()) throw new BoardError(`Git pushed, but ${to} on ${remote} doesn't have the commit. Most likely this clone pushes to another address than it reads from. Look at: git remote -v`);
}

/** What the person is asked to agree to, in full, before anything is written or sent. */
export function proposal({ root, at, branch, to, ahead, isMain, main, other }, { changes, earlier, board }) {
  const inFolder = changes.filter(({ file }) => file.startsWith(`${FOLDER}/`)).length;
  const others = changes.filter(({ file }) => !file.startsWith(`${FOLDER}/`)).map(({ file, how }) => (how === 'new' ? file : `${file} (${how === 'add to' ? 'adds to yours' : how})`));
  const lines = [
    ...(inFolder ? [`put ${many(inFolder, 'file')} in ${FOLDER}/`] : []),
    ...(others.length ? [`write ${others.join(', ')}`] : []),
    ...(board ? [board] : []),
    ...(changes.length || earlier.length ? [`commit ${[...(changes.length ? ['those files'] : []), ...(earlier.length ? [`what the board wrote here earlier (${earlier.length > 8 ? many(earlier.length, 'file') : list(earlier)})`] : [])].join(' and ')} on ${branch}, and nothing else`] : []),
    `push ${branch} to ${at}${to === branch ? '' : `, as ${to}`}${ahead ? `, with ${many(ahead, 'commit')} of yours that ${ahead === 1 ? "isn't" : "aren't"} there yet` : ''}${other ? `. This clone pushes to ${other}` : ''}`,
  ];
  return `In ${root}, this will:\n${lines.map((line) => `  - ${line}`).join('\n')}\n\nEveryone who can read that repository can read the board, and entries stay for good.${isMain ? '' : `\nYou're on ${branch}, not ${main}: teammates get it once you merge that.`}`;
}
