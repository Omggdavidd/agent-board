// A fence around code that agents wrote, for when this program runs it: their tests, the project's tests on their work, an
// install they changed, and what the project runs on a commit. Their own apps look at what they run themselves. What this
// program runs for them, nobody looks at, and it would have this person's logins. So the operating system holds it: it
// reads its own folder and the tools that are installed, writes in its own folder, and reaches no other computer. Only an
// install may reach the internet, and it has no login either.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { guarded } from './check.mjs';
import { findSecret } from './secrets.mjs';

const MAC = '/usr/bin/sandbox-exec';
const SYSTEM = {
  darwin: ['/usr', '/bin', '/sbin', '/System', '/opt', '/nix', '/dev', '/private/etc', '/private/var/db', '/private/var/select', '/Library/Developer', '/Library/Frameworks', '/Library/Java', '/Library/Apple', '/Library/Fonts', '/Library/Ruby', '/Library/Perl', '/Applications/Xcode.app', '/Applications/Xcode-beta.app'],
  linux: ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/opt', '/nix', '/gnu', '/run/current-system', '/run/systemd/resolve', '/snap', '/home/linuxbrew'],
};
/** Where languages keep themselves and what they downloaded. Each is named, as a folder beside it often holds a login. */
const TOOLS = [
  '.tool-versions', '.nvm', '.fnm', '.local/share/fnm', 'Library/Application Support/fnm', '.volta', '.nodenv', '.n', '.asdf', '.local/share/mise/installs', '.local/share/mise/shims',
  '.cache/node/corepack', 'Library/Caches/node/corepack', 'Library/pnpm', '.local/share/pnpm', '.local/share/vite-plus/package_manager', '.local/share/vite-plus/js_runtime', '.bun/bin', '.bun/install', '.deno/bin', '.cache/deno', 'Library/Caches/deno',
  '.cache/ms-playwright', 'Library/Caches/ms-playwright', '.cache/puppeteer', '.cache/Cypress', 'Library/Caches/Cypress',
  '.proto/tools', '.proto/shims', '.proto/bin', '.yarn/berry/cache', '.cache/pre-commit', '.local/pipx', '.local/share/pipx',
  '.cache/pypoetry/virtualenvs', 'Library/Caches/pypoetry/virtualenvs', '.local/share/pypoetry/venv', 'Library/Application Support/pypoetry/venv', 'Library/Java',
  '.pyenv', '.local/share/uv/python', '.local/share/uv/tools', '.cache/uv', 'Library/Python', '.rbenv', '.rvm', '.gem/ruby', '.rustup', '.cargo/bin', '.cargo/registry', '.cargo/git', 'go/bin', 'go/pkg/mod',
  '.sdkman/candidates', '.m2/repository', '.gradle/caches', '.gradle/wrapper', '.nuget/packages', '.dotnet', '.pub-cache/hosted', '.pub-cache/bin',
];
/** Other ways to a login or out of here. A name that ends in KEY or TOKEN is left out already. */
const WAYS = /^(?:CLAUDE|ANTHROPIC_|OPENAI_|CODEX_|GEMINI_|ANTIGRAVITY_|GROK_|XAI_|COPILOT_|CURSOR_|MCP_|SSH_|GPG_|GIT_|DOCKER_|KUBE|DBUS_|XDG_|npm_config_|NPM_CONFIG_(?!OFFLINE)|AWS_|AZURE_|GOOGLE_|GCP_|CLOUDSDK_|DISPLAY$|WAYLAND_|XAUTHORITY$|BASH_ENV$|ENV$|__CF|XPC_|HISTFILE$|MAIL$)|EMAIL|SOCK(?:ET)?$/;

const real = (place) => { try { return realpathSync(place); } catch { return null; } };
const isIn = (place, folder) => place === folder || place.startsWith(folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`);

/** What such code is told about this computer: no keys, no logins, and a home folder of its own, which only leads to tools. */
export function bareEnv(from, home) {
  const { env } = guarded([], from);
  const kept = Object.entries(env).filter(([name, value]) => !WAYS.test(name) && !findSecret(`${name}=${value}`));
  const clean = Object.fromEntries(kept);
  // By their real names, as a link on the way there may not be seen from inside.
  if (clean.PATH) clean.PATH = [...new Set(clean.PATH.split(path.delimiter).map((one) => real(one) ?? one))].join(path.delimiter);
  return { ...clean, HOME: home, TMPDIR: path.join(path.dirname(home), 'tmp'), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', CI: '1' };
}

/** Other repositories this one takes its objects from, as after `git clone --shared`. */
function borrowed(shared) {
  const objects = path.join(shared, 'objects');
  try { return readFileSync(path.join(objects, 'info/alternates'), 'utf8').split('\n').filter(Boolean).map((one) => path.resolve(objects, one)); } catch { return []; }
}

/** The folders it may read, without one that the whole home folder is in. */
function readable({ shared, env, home, more }) {
  const named = [...SYSTEM[process.platform], ...TOOLS.map((one) => path.join(home, one)), env.VIRTUAL_ENV, env.CONDA_PREFIX, env.JAVA_HOME, ...(env.PATH ?? '').split(path.delimiter), path.dirname(path.dirname(process.execPath)), shared, ...borrowed(shared), ...more];
  const wide = (one) => one === path.sep || isIn(real(home) ?? home, one) || isIn(path.join(real(home) ?? home, '.local'), one);
  return [...new Set(named.filter((one) => one && path.isAbsolute(one)).map(real).filter((one) => one && !wide(one)))];
}

/**
 * The rules for a Mac. All is refused but what stands here. A path is given beside them and never stands in them, as a
 * folder's name could hold a quote. What is asked for by name only tells that it's there, so programs can find their way.
 * The one name it may use itself is how a browser for tests talks to its own helpers. It isn't the one of your own browser.
 */
function macRules({ reads, writes, hidden, still, net }) {
  const given = [];
  const at = (kind, place) => { given.push('-D', `P${given.length}=${place}`); return `(${kind} (param "P${given.length - 2}"))`; };
  const ups = new Set([...reads, ...writes].flatMap((one) => { const all = []; for (let up = path.dirname(one); ; up = path.dirname(up)) { all.push(up); if (up === path.dirname(up)) return all; } }));
  const own = writes.map((one) => at('subpath', one)).join(' ');
  const rules = `(version 1)
(deny default)
(allow process-fork) (allow process-exec*) (allow signal (target same-sandbox)) (allow process-info* (target same-sandbox))
(allow file-read-metadata)
(allow sysctl-read) (deny sysctl-read (sysctl-name-prefix "kern.proc"))
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.FSEvents"))
(allow mach-register mach-lookup (global-name-regex #"^(org\\.chromium\\.Chromium|com\\.google\\.chrome\\.for\\.testing)\\.MachPortRendezvousServer\\.[0-9]+$"))
(allow ipc-posix-sem) (allow ipc-posix-shm*) (allow pseudo-tty)
(allow file-ioctl (regex #"^/dev/(ttys[0-9]+|ptmx|tty)$"))
(allow file-read-data ${[...ups].map((one) => at('literal', one)).join(' ')})
(allow file-read* ${reads.map((one) => at('subpath', one)).join(' ')} ${own})
(allow file-write* (regex #"^/dev/(null|zero|tty|ptmx|ttys[0-9]+|fd/[0-9]+)$") ${own})
(deny file-read-data (regex #"/etc/npmrc$") (regex #"^/(opt/homebrew|usr/local)/var/") (require-all (regex #"^/(opt/homebrew|usr/local)/etc/") (require-not (regex #"^/(opt/homebrew|usr/local)/etc/(openssl|ca-certificates|fonts|gitconfig)"))) ${hidden.map((one) => at('subpath', one)).join(' ')})
${still.length ? `(deny file-write* ${still.map((one) => at('subpath', one)).join(' ')})` : ''}
(deny file-write-unlink ${writes.map((one) => at('literal', one)).join(' ')})
(allow network-bind network-inbound (local ip "*:*")) (allow network-outbound (remote ip "localhost:*"))
${writes.map((one) => at('subpath', one)).map((one) => `(allow network-bind network-inbound (local unix-socket ${one})) (allow network-outbound (remote unix-socket ${one}))`).join('\n')}
${net ? '(allow network-outbound (remote ip "*:*") (literal "/private/var/run/mDNSResponder")) (allow mach-lookup (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.trustd.agent") (global-name "com.apple.trustd"))' : ''}
(deny process-exec* (literal "/bin/launchctl"))`; // it could wake a program this person has, or keep one from starting
  return [...given, '-p', rules];
}

/** The same on Linux, where it sees a computer that has only these folders. */
function linuxRules({ reads, writes, hidden, still, net, cwd }) {
  const bind = (how, list) => list.flatMap((one) => [how, one, one]);
  const links = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32'].filter((one) => { try { return lstatSync(one).isSymbolicLink(); } catch { return false; } });
  return ['--die-with-parent', '--new-session', '--unshare-all', ...(net ? ['--share-net'] : []), '--cap-drop', 'ALL',
    '--tmpfs', '/tmp', '--tmpfs', '/var/tmp', ...bind('--ro-bind', reads), ...links.flatMap((one) => ['--symlink', real(one), one]), '--proc', '/proc', '--dev', '/dev',
    ...hidden.flatMap((one) => (lstatSync(one).isDirectory() ? ['--tmpfs', one] : ['--ro-bind', '/dev/null', one])),
    ...bind('--bind', writes), ...bind('--ro-bind', still), '--chdir', cwd, '--'];
}

/**
 * The first of git's settings that names a program in the project, or null. Git runs it for this person, outside any fence,
 * when it adds a file or puts two together, and agents can change what it starts.
 */
export function ownProgram(log) {
  const keys = '^(filter\\..*\\.(clean|smudge|process)|merge\\..*\\.driver|diff\\.(external|.*\\.(command|textconv))|trailer\\..*\\.(command|cmd)|core\\.(sshcommand|gitproxy|askpass|alternaterefscommand)|credential\\.(.*\\.)?helper|gpg\\.(.*\\.)?(program|defaultkeycommand))$';
  for (const row of log.git(['config', '-z', '--get-regexp', keys], { allow: true }).out.split('\0')) {
    const [key, command = ''] = row.split(/\n([^]*)/);
    const words = command.replace(/["'!]/g, ' ').split(/\s+/).filter(Boolean);
    // `python -m x` looks for x in the folder it's in first, and npx and its like in its packages.
    if (words.some((one, n) => /^(?:npx|npm|pnpm|yarn|bunx|-m)$/.test(one) || (!path.isAbsolute(one) && (one.includes('/') || n > 0) && !one.startsWith('-') && existsSync(path.join(log.root, one))))) return key;
  }
  return null;
}

/** Git's settings for this repository can hold a login, in an address or a header. */
const holdsLogin = (file) => { try { const text = readFileSync(file, 'utf8'); return !!findSecret(text) || /:\/\/[^/\s@]+:?[^/\s@]*@|extraheader/i.test(text.replace(/ssh:\/\/[\w.-]+@/g, '')); } catch { return false; } };

/** Settings as git writes them in a file. */
export const asConfig = (pairs) => pairs.map(([key, value]) => {
  const [, section, , sub, name] = /^([^.]+)(\.([^]*))?\.([^.]+)$/.exec(key);
  const quoted = (text) => `"${text.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n').replaceAll('\t', '\\t')}"`;
  return `[${section}${sub === undefined ? '' : ` ${quoted(sub)}`}]\n\t${name}${value === undefined ? '' : ` = ${quoted(value)}`}\n`;
}).join('');
/** What a repository of its own has for itself, what starts another program, and files that can't be read in there. */
const NOT_ALONG = /^(?:extensions|filter|include|includeif|credential|gpg|http|url|lfs|pager|maintenance)\.|^core\.(?:repositoryformatversion|bare|worktree|hookspath|fsmonitor|excludesfile|attributesfile|sshcommand|askpass|gitproxy|editor|pager|sparse.*)$|^commit\.template$|^diff\.(?:external|.*\.(?:command|textconv))$|^merge\..*\.driver$|^index\.sparse$/;
/** What goes along from the settings a person has for all projects. The rest is nobody's business here, and may hold anything. */
const COMMON = /^(?:user\.(?:name|email)|core\..*|i18n\..*|commit\.cleanup|secrets\.(?:patterns|allowed))$/;
/** The git settings of this repository, for a check of a commit that reads them. Without any that can be a login, by its name or its value. */
export function settingsFor(log) {
  const all = log.git(['config', '--null', '--show-scope', '--list'], { allow: true }).out.split('\0');
  const rows = all.filter((_, n) => n % 2 && (/^(?:local|worktree)$/.test(all[n - 1]) || (/^(?:global|system)$/.test(all[n - 1]) && COMMON.test(all[n].split('\n')[0])))).map((row) => { const at = row.indexOf('\n'); return at < 0 ? [row] : [row.slice(0, at), row.slice(at + 1)]; });
  return asConfig(rows.filter(([key, value = '']) => !NOT_ALONG.test(key) && !/token|pass|pwd|secret|key|auth|cred|cookie|header/i.test(key.split('.').at(-1)) && !/:\/\/[^/\s@]+:[^/\s@]*@|^https?:\/\/[^/\s@]+@/i.test(value) && !findSecret(`${key}=${value}`)));
}

/**
 * A fence for everything one crew runs. `folder` is where its own folders are. Gives `within(command, cwd)`, which is what to
 * start, with which environment, and what to call when it's over; or `why` there is none.
 */
export function fenced(log, folder, { env = process.env, home = homedir() } = {}) {
  const program = process.platform === 'darwin' ? MAC : process.platform === 'linux' ? ['/usr/bin/bwrap', '/usr/local/bin/bwrap', '/run/current-system/sw/bin/bwrap'].find((one) => existsSync(one)) : null;
  if (!program || !existsSync(program)) return { why: process.platform === 'linux' ? 'bubblewrap isn\'t installed. To get it: sudo apt install bubblewrap (or dnf, pacman or apk)' : 'this system has none that we know' };
  // What is at /usr/bin/java on a Mac asks a service where Java is, and the fence keeps it from that.
  if (process.platform === 'darwin' && !env.JAVA_HOME && ['/', home].some((one) => existsSync(path.join(one, 'Library/Java/JavaVirtualMachines')))) {
    const java = spawnSync('/usr/libexec/java_home', { encoding: 'utf8', timeout: 5_000 });
    if (java.status === 0) env = { ...env, JAVA_HOME: java.stdout.trim() };
  }
  const shared = realpathSync(log.git(['rev-parse', '--path-format=absolute', '--git-common-dir']).out.trim());
  const own = realpathSync(mkdtempSync('/tmp/ab-')); // short, as the name of a socket may have only about 100 letters
  const free = () => { try { rmSync(own, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a folder nobody may write in: the system clears it */ } };
  try {
    const empty = path.join(own, 'home');
    mkdirSync(empty);
    // Programs look for what they downloaded in the home folder. There it leads to the real one, which can only be read.
    for (const one of TOOLS) {
      const at = path.join(empty, one);
      if (!existsSync(path.join(home, one))) continue;
      mkdirSync(path.dirname(at), { recursive: true });
      symlinkSync(real(path.join(home, one)) ?? path.join(home, one), at);
    }
    const set = (name) => log.git(['config', '--get', name], { allow: true }).out.trim();
    for (const name of ['user.name', 'user.email', 'init.defaultBranch', 'core.autocrlf']) if (set(name)) log.git(['config', '--file', path.join(empty, '.gitconfig'), name, set(name)]);
    let count = 0;
    const config = path.join(shared, 'config');
    const within = (command, cwd, { net = false, git = false, read = [] } = {}) => {
      const at = realpathSync(cwd);
      // A home folder for each: what one agent's tests leave there, such as a setting, must not wait for another's.
      const mine = path.join(own, `${count += 1}`);
      mkdirSync(path.join(mine, 'tmp'), { recursive: true });
      cpSync(empty, path.join(mine, 'home'), { recursive: true, verbatimSymlinks: true });
      const over = () => { try { rmSync(mine, { recursive: true, force: true, maxRetries: 3 }); } catch { /* it goes at the end */ } };
      const reads = readable({ shared, env, home, more: read });
      const npmrc = process.platform === 'linux' ? reads.map((one) => path.join(one, 'etc/npmrc')).concat('/etc/npmrc').filter((one) => existsSync(one)) : [];
      const hidden = [path.join(shared, 'agent-board'), ...(holdsLogin(config) ? [config] : []), ...npmrc].filter((one) => existsSync(one));
      const dot = path.join(at, '.git');
      const all = { reads, writes: [at, mine], hidden, still: git || !existsSync(dot) ? [] : [dot], net, cwd: at };
      return { bin: program, args: [...(process.platform === 'darwin' ? macRules(all) : linuxRules(all)), '/bin/sh', '-c', command], env: bareEnv(env, path.join(mine, 'home')), over };
    };
    // Whether it holds, here and now: inside another app's own fence, for one, none can be made.
    const secret = path.join(folder, 'outside');
    const inside = path.join(folder, 'inside');
    mkdirSync(inside, { recursive: true });
    writeFileSync(secret, 'x');
    const { bin, args, env: around } = within(`echo in > it || exit 3; cat '../outside' > /dev/null 2>&1 && exit 4; (echo y > ../outside) 2> /dev/null; exit 0`, inside);
    const tried = spawnSync(bin, args, { cwd: inside, env: around, encoding: 'utf8', timeout: 20_000 });
    const held = tried.status === 0 && readFileSync(secret, 'utf8') === 'x';
    for (const one of [secret, inside]) rmSync(one, { recursive: true, force: true });
    if (held) return { within, free };
    free();
    return { why: /not permitted|denied|permission/i.test(tried.stderr) ? `this system refuses to make one (${tried.stderr.trim().split('\n')[0].slice(0, 160)}). Inside an app that has a fence of its own, start it from a terminal instead${process.platform === 'linux' ? '. Ubuntu since 24.04 also needs a rule that lets bubblewrap do this: look for bwrap and AppArmor' : ''}` : `the one we tried didn't hold${tried.stderr.trim() ? ` (${tried.stderr.trim().split('\n')[0].slice(0, 160)})` : ''}` };
  } catch (error) {
    free();
    throw error;
  }
}
