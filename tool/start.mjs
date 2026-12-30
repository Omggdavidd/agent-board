// The git side of `start`: what a commit and a push would do here, and doing both. The rest of the board never commits
// or pushes someone's own files, so all of that is in this one place.
import { spawnSync } from 'node:child_process';
import { BoardError, withoutLogin } from './git.mjs';
import { FOLDER } from './setup.mjs';

const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
const list = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));

/** Every file under these paths that git would commit or could: changed, staged, new or gone. Never what it ignores. */
export function dirty(log, paths) {
  const rows = log.git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...paths.map((file) => `:(top,literal)${file}`)], { allow: true }).out.split('\0');
  return rows.filter(Boolean).map((row) => row.slice(3));
}

/** Where this branch goes, and what would go along with it. Refuses whatever would end halfway. */
export function look(log, remote) {
  const ask = (...args) => log.git(args, { allow: true }).out.trim();
  const branch = ask('symbolic-ref', '--quiet', '--short', 'HEAD');
  if (!branch) throw new BoardError('You are not on a branch, so there is nothing to push to. Go to your main branch first, such as: git switch main');
  for (const [name, what] of [['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']]) if (ask('rev-parse', '--verify', '--quiet', name)) throw new BoardError(`This repository is halfway through a ${what}. Finish that first, then run this again.`);
  for (const name of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) if (!log.git(['var', name], { allow: true }).ok) throw new BoardError('Git doesn\'t know who you are yet, so it would refuse the commit. Tell it with: git config user.name "Your Name", and git config user.email you@example.com');

  const tracked = ask('rev-parse', '--symbolic-full-name', '@{upstream}').startsWith(`refs/remotes/${remote}/`);
  const to = tracked ? log.config(`branch.${branch}.merge`)?.replace(/^refs\/heads\//, '') ?? branch : branch;
  // What the remote has right now. What this clone remembers of it can be old: a branch may be gone since.
  const seen = log.git(['ls-remote', '--symref', remote, 'HEAD', 'refs/heads/*']).out;
  const main = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(seen)?.[1] ?? null;
  const heads = new Map([...seen.matchAll(/^([0-9a-f]+)\trefs\/heads\/(\S+)$/gm)].filter(([, , name]) => name !== 'agent-board').map(([, id, name]) => [name, id]));
  const there = heads.get(to) ?? null;
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (there && (!head || !log.git(['merge-base', '--is-ancestor', there, head], { allow: true }).ok)) throw new BoardError(`${remote} has work on ${to} that isn't here yet, so a push would be refused. Get it first: git pull ${remote} ${to}`);
  const have = [...log.git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: `${[...heads.values()].join('\n')}\n`, allow: true }).out.matchAll(/^([0-9a-f]+) commit$/gm)].map(([, id]) => id);
  const ahead = head ? Number(log.git(['rev-list', '--count', '--stdin'], { input: `${[head, ...have.map((id) => `^${id}`)].join('\n')}\n` }).out) : 0;
  // An empty remote has no main branch yet, and takes the first one it's given.
  return { branch, to, there, ahead, tracked, main, isMain: !heads.size || main === to };
}

/** As the person would do it themselves: their own git hooks, signing and sign-in. A question git has goes to their terminal. */
function own(root, args) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  const { status, stderr } = spawnSync('git', args, { cwd: root, env, stdio: ['inherit', 'inherit', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true });
  if (stderr) process.stderr.write(withoutLogin(stderr));
  return status === 0;
}

/** Commits these files and nothing else, whatever else is staged. */
export function commit(log, files, message) {
  const paths = files.map((file) => `:(top,literal)${file}`);
  if (own(log.root, ['add', '--', ...paths]) && own(log.root, ['commit', '--quiet', '-m', message, '--', ...paths])) return;
  throw new BoardError(`The commit didn't go through; git says why above. The board is started and its files are here, but nobody else has those yet. If it was one of your project's own checks, tell it to skip ${FOLDER}/. Then run this again: it goes on from here.`);
}

/** Pushes this branch alone: no tags, and nothing in submodules, whatever the person's settings add to a push. */
export function push(log, remote, { to, tracked }) {
  if (!own(log.root, ['push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', ...(tracked ? [] : ['--set-upstream']), remote, `HEAD:refs/heads/${to}`])) {
    throw new BoardError(`The push didn't go through; git says why above. The board is started and the commit is here, but nobody else has that commit yet. If ${to} is protected, send it as a pull request instead: git push ${remote} HEAD:refs/heads/add-agent-board\nOtherwise run this again: it goes on from here.`);
  }
  // A clone's settings can send pushes somewhere else than where it reads.
  const [there] = log.git(['ls-remote', remote, `refs/heads/${to}`]).out.split('\t');
  if (there !== log.git(['rev-parse', 'HEAD']).out.trim()) throw new BoardError(`Git pushed, but ${to} on ${remote} doesn't have the commit. Most likely this clone pushes to another address than it reads from. Look at: git remote -v`);
}

/** What the person is asked to agree to, in full, before anything is written or sent. */
export function proposal({ root, at, branch, to, ahead, isMain, main }, { changes, earlier, board }) {
  const inFolder = changes.filter(({ file }) => file.startsWith(`${FOLDER}/`)).length;
  const others = changes.filter(({ file }) => !file.startsWith(`${FOLDER}/`)).map(({ file, how }) => (how === 'new' ? file : `${file} (${how === 'add to' ? 'adds to yours' : how})`));
  const lines = [
    ...(inFolder ? [`put ${many(inFolder, 'file')} in ${FOLDER}/`] : []),
    ...(others.length ? [`write ${others.join(', ')}`] : []),
    ...(board ? [board] : []),
    ...(changes.length ? [`commit those files on ${branch}, and nothing else`] : []),
    ...(earlier.length ? [`commit what an earlier try wrote: ${earlier.length > 8 ? `${many(earlier.length, 'file')}, all the board's own` : list(earlier)}`] : []),
    `push ${branch} to ${at}${to === branch ? '' : `, as ${to}`}${ahead ? `, with ${many(ahead, 'commit')} of yours that ${ahead === 1 ? "isn't" : "aren't"} there yet` : ''}`,
  ];
  return `In ${root}, this will:\n${lines.map((line) => `  - ${line}`).join('\n')}\n\nEveryone who can read that repository can read the board, and entries stay for good.${isMain ? '' : `\nYou're on ${branch}, not ${main}: teammates get it once you merge that.`}`;
}
