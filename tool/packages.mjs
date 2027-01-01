/**
 * The packages a project installs, for a folder that an agent is about to work in. Each new folder of a crew is a worktree
 * without them, so each agent began by installing. Where the disk can share a file's contents until one of both changes,
 * copying them takes little time and no room. They come from this person's own folder only, never from one an agent worked in.
 */
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, statfsSync } from 'node:fs';
import path from 'node:path';

/**
 * From version 11 on, pnpm installs again before it runs anything when a folder looks out of date, as one with copied packages
 * does. In an app's sandbox, with no internet, that empties the folder and fails. Whoever set this themselves keeps theirs.
 */
export const asIs = (env) => ({ pnpm_config_verify_deps_before_run: 'false', ...env });

const LOCKS = ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb'];
/** What an install writes when it ends. The newest of these says when it was last done. */
const RECORDS = ['.package-lock.json', '.modules.yaml', '.pnpm-workspace-state-v1.json', '.yarn-integrity', '.yarn-state.yml'];
const NAME = 'node_modules';

const read = (file) => { try { return readFileSync(file); } catch { return null; } };
const time = (file) => { try { return statSync(file).mtimeMs; } catch { return 0; } };

/**
 * Whether what is installed here is what the new folder asks for: both have the same lock file, by the nearest one up to
 * the top, and the last install came after it. After a pull without an install, the file is newer.
 */
function fits(from, to, place) {
  for (let at = path.dirname(place); ; at = path.dirname(at)) {
    const pairs = LOCKS.map((name) => [name, read(path.join(from, at, name)), read(path.join(to, at, name))]).filter(([, a, b]) => a || b);
    if (pairs.length) {
      const top = path.join(from, at, NAME);
      const done = Math.max(...RECORDS.map((name) => time(path.join(top, name)))) || time(top);
      return pairs.every(([name, a, b]) => a && b && a.equals(b) && time(path.join(from, at, name)) <= done);
    }
    if (at === '.') return false;
  }
}

/** A link out of the project would be broken in another folder, and one by its full path would lead back into this one. */
function leadsOut(root, dir) {
  const names = readdirSync(dir).flatMap((name) => ((name.startsWith('@') || name === '.bin') && lstatSync(path.join(dir, name)).isDirectory() ? readdirSync(path.join(dir, name)).map((one) => path.join(name, one)) : [name]));
  return names.some((name) => {
    const at = path.join(dir, name);
    if (!lstatSync(at).isSymbolicLink()) return false;
    const to = readlinkSync(at);
    return path.isAbsolute(to) || path.relative(root, path.resolve(path.dirname(at), to)).split(path.sep)[0] === '..';
  });
}

/** Whether this place is in the folder itself, and not behind a link that a commit brought. */
const isIn = (dir, place) => { try { return realpathSync(path.join(dir, place)) === path.join(realpathSync(dir), place); } catch { return false; } };

/** Where a project has them: at the top, and in each of its own packages. */
function places(log, root) {
  const { ok, out } = log.git(['-C', root, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { allow: true, ms: 60_000 });
  return ok ? out.split('\0').map((one) => one.replace(/\/$/, '')).filter((one) => path.posix.basename(one) === NAME && !one.slice(0, -NAME.length).includes(`${NAME}/`)) : [];
}

/** How to copy without taking room. On a Mac cp would make full copies on a disk that can't, so it has to be like the system's own. */
const sharing = {
  darwin: (root) => (statfsSync(root).type === statfsSync('/').type ? ['-c', '-R', '-p'] : null),
  linux: () => ['-R', '-p', '--reflink=always'],
};

const ran = (bin, args) => new Promise((resolve) => {
  spawn(bin, args, { stdio: 'ignore', timeout: 120_000 }).once('error', () => resolve(false)).once('close', (code) => resolve(code === 0));
});

/**
 * On a Mac a whole folder can be shared in one call, clonefileat, where cp makes one for each file. For the 32,000 files of one
 * project that took 0.35 seconds instead of 12. Node has no way to make that call, and the Perl that every Mac has does.
 * It either makes all of it or nothing, and then cp does it.
 */
const CLONE = ['-e', 'exit(syscall(462, -2, $ARGV[0], -2, $ARGV[1], 0) == 0 ? 0 : 1)'];
const cp = async (args) => (process.platform === 'darwin' && (await ran('/usr/bin/perl', [...CLONE, ...args.slice(-2)]))) || ran('cp', args);

/**
 * Copies them to a new folder. All or none: half of them would be worse than an install. Gives whether they are there.
 * A failure is no reason to stop, as the agent can still install.
 */
export async function bring(log, root, dir, { flags = sharing[process.platform]?.(root), copy = cp } = {}) {
  const done = [];
  try {
    if (!flags || statSync(root).dev !== statSync(dir).dev) return false;
    const found = places(log, root).filter((one) => existsSync(path.join(dir, path.dirname(one))));
    if (!found.length || !found.every((one) => lstatSync(path.join(root, one)).isDirectory() && fits(root, dir, one) && !leadsOut(root, path.join(root, one)) && isIn(dir, path.dirname(one)) && !existsSync(path.join(dir, one)))) return false;
    for (const one of found) {
      done.push(path.join(dir, one));
      if (!(await copy([...flags, path.join(root, one), path.join(dir, one)]))) throw new Error(one);
    }
    return true;
  } catch {
    for (const one of done) rmSync(one, { recursive: true, force: true });
    return false;
  }
}
