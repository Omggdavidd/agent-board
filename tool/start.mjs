// The git side of `start`: what a commit and a push would do here, and doing both. The rest of the board never commits
// or pushes someone's own files, so all of that is in this one place.
import { spawnSync } from 'node:child_process';
import { BoardError } from './git.mjs';
import { FILES, FOLDER } from './setup.mjs';

const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Where this branch goes, and what would go along with it. Refuses whatever would end halfway. */
export function look(log, remote, changes) {
  const ask = (...args) => log.git(args, { allow: true }).out.trim();
  const branch = ask('symbolic-ref', '--quiet', '--short', 'HEAD');
  if (!branch) throw new BoardError('You are not on a branch, so there is nothing to push to. Go to your main branch first, such as: git switch main');
  if (ask('rev-parse', '--verify', '--quiet', 'MERGE_HEAD') || ask('rev-parse', '--verify', '--quiet', 'CHERRY_PICK_HEAD')) throw new BoardError('This repository is halfway through a merge. Finish that first, then run this again.');
  // Only files with something of theirs in them. The commit takes a file whole, and their half of it isn't ours to send.
  const theirs = changes.map(({ file }) => file).filter((file) => FILES.includes(file) && ask('status', '--porcelain', '--', `:(top)${file}`));
  if (theirs.length) throw new BoardError(`${theirs.join(' and ')} ${theirs.length === 1 ? 'has' : 'have'} changes you haven't committed, and the board adds to ${theirs.length === 1 ? 'it' : 'them'} too. Commit or undo yours first, then run this again.`);

  const upstream = ask('rev-parse', '--symbolic-full-name', '@{upstream}');
  const tracked = upstream.startsWith(`refs/remotes/${remote}/`);
  const to = tracked ? log.config(`branch.${branch}.merge`)?.replace(/^refs\/heads\//, '') ?? branch : branch;
  const seen = log.git(['ls-remote', '--symref', remote, 'HEAD', `refs/heads/${to}`]).out;
  const main = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(seen)?.[1] ?? null;
  const there = seen.split('\n').map((row) => row.split('\t')).find(([, ref]) => ref === `refs/heads/${to}`)?.[0] ?? null;
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD');
  if (there && (!head || !log.git(['merge-base', '--is-ancestor', there, head], { allow: true }).ok)) throw new BoardError(`${remote} has work on ${to} that isn't here yet, so a push would be refused. Get it first: git pull ${remote} ${to}`);
  // Everything in this branch that the remote has nowhere, as far as this clone knows.
  const ahead = head ? Number(ask('rev-list', '--count', 'HEAD', ...(there ? [`^${there}`] : [`--not`, `--remotes=${remote}`]))) : 0;
  // An empty remote has no main branch yet, and takes the first one it's given.
  return { branch, to, there, ahead, tracked, main, isMain: !main || main === to || !/\trefs\/heads\//.test(seen) && !log.git(['ls-remote', '--heads', remote]).out.trim() };
}

/** What of ours git has yet to commit. Files it was told to ignore aren't in there. */
export const waiting = (log) => [FOLDER, ...FILES].filter((file) => log.git(['status', '--porcelain', '--untracked-files=normal', '--', `:(top)${file}`], { allow: true }).out.trim());

/** As the person would do it themselves: their own git hooks, signing and sign-in, on their screen. */
function own(root, ...args) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete env[key];
  return spawnSync('git', args, { cwd: root, env, stdio: 'inherit', windowsHide: true }).status === 0;
}

/** Commits only the board's files, whatever else is staged. */
export function commit(log, files, message) {
  if (own(log.root, 'add', '--', ...files) && own(log.root, 'commit', '--quiet', '-m', message, '--', ...files)) return;
  throw new BoardError(`The commit didn't go through; git says why above. The board's files are here, and nobody else has them yet. If it was one of your project's own checks, tell it to skip ${FOLDER}/. Then run this again: it goes on from here.`);
}

export function push(log, remote, { to, tracked }) {
  if (own(log.root, 'push', '--quiet', ...(tracked ? [] : ['--set-upstream']), remote, `HEAD:refs/heads/${to}`)) return;
  throw new BoardError(`The push didn't go through; git says why above. The commit is here, and nobody else has it yet. If ${to} is protected, send it as a pull request instead: git push ${remote} HEAD:refs/heads/add-agent-board\nOtherwise run this again: it goes on from here.`);
}

/** What the person is asked to agree to, in full, before anything is written or sent. */
export function proposal({ root, at, branch, to, ahead, isMain, main }, { changes, files, fresh, address }) {
  const inFolder = changes.filter(({ file }) => file.startsWith(`${FOLDER}/`)).length;
  const others = changes.filter(({ file }) => !file.startsWith(`${FOLDER}/`)).map(({ file, how }) => (how === 'new' ? file : `${file} (${how === 'add to' ? 'adds to yours' : how})`));
  const lines = [
    ...(inFolder ? [`put ${many(inFolder, 'file')} in ${FOLDER}/`] : []),
    ...(others.length ? [`write ${others.join(', ')}`] : []),
    ...(fresh ? [`start the board at ${address}`] : []),
    ...(changes.length || files.length ? [`commit those files on ${branch}, and nothing else`] : []),
    `push ${branch} to ${at}${to === branch ? '' : `, as ${to}`}${ahead ? `, with ${many(ahead, 'commit')} of yours that ${ahead === 1 ? "isn't" : "aren't"} there yet` : ''}`,
  ];
  return `In ${root}, this will:\n${lines.map((line) => `  - ${line}`).join('\n')}\n\nEveryone who can read that repository can read the board, and entries stay for good.${isMain ? '' : `\nYou're on ${branch}, not ${main}: teammates get it once you merge that.`}`;
}
