// Puts the board in someone's Applications, as an app to click. It is built here, on their own Mac, from the code in
// app-window.mjs: nothing is downloaded, and it holds its own copy of the tool, so it works whatever a project does.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WINDOW } from './app-window.mjs';
import { MARK } from './home-minis.mjs';
import { OPENING_CSS } from './opening.mjs';
import { Refused } from './rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = 'io.github.omggdavidd.agent-board';
const NAME = 'Agent Board.app';
const USUAL = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];

const xml = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
/** Where a click on an icon looks for git and the agents: as this terminal does, without what only this session has. */
export function pathFor(env = process.env) {
  const passing = [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  const lasting = (dir) => path.isAbsolute(dir) && !dir.includes('node_modules') && !passing.some((one) => dir === one || dir.startsWith(`${one}/`)) && existsSync(dir);
  return [...new Set([...(env.PATH ?? '').split(path.delimiter).filter(lasting), path.join(homedir(), '.local', 'bin'), ...USUAL])].join(path.delimiter);
}
const plist = (values) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${Object.entries(values).map(([key, value]) => `<key>${key}</key>${typeof value === 'string' ? `<string>${xml(value)}</string>` : value === true ? '<true/>' : `<dict>${Object.keys(value).map((one) => `<key>${one}</key><true/>`).join('')}</dict>`}`).join('\n')}
</dict></plist>
`;
const isThere = (at) => { try { return !!lstatSync(at); } catch { return false; } }; // also a link that leads nowhere
const isOurs = (app) => { try { return readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8').includes(`<string>${ID}</string>`); } catch { return false; } };

/** The opening as one page that needs nothing else: the window shows it before anything of ours runs. */
export function openingPage() {
  const plain = (name) => readFileSync(path.join(HERE, name), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const colors = /--claude:[^;]+;--codex:[^;]+;--grok:[^;]+;--anti:[^;]+;/.exec(readFileSync(path.join(HERE, 'home.mjs'), 'utf8'))[0];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><title>Agent Board</title>
<style>:root{${colors}color-scheme:dark}html,body{margin:0;height:100%;background:#151412;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,sans-serif;-webkit-font-smoothing:antialiased;-webkit-user-select:none;user-select:none}${OPENING_CSS}</style></head><body><div id="opening"></div><script type="module">
const { SPRITES, MARK, TEAM, color } = (() => { ${plain('home-minis.mjs')}
return { SPRITES, MARK, TEAM, color }; })();
${plain('opening.mjs')}
play(document.querySelector('#opening'), { leave: async (fast) => { window.webkit?.messageHandlers?.opening?.postMessage(fast ? 'fast' : 'done'); } });
</script></body></html>`;
}

/** Builds it, and only then puts it where the old one was. Says where it is. */
export function installApp({ folder = path.join(homedir(), 'Applications'), source = WINDOW, env = process.env } = {}) {
  if (process.platform !== 'darwin') throw new Refused('The app is for a Mac. Everywhere else, this opens the same page in your browser: page --all');
  const run = (command, args) => {
    const { status, error, stderr } = spawnSync(command, args, { encoding: 'utf8', timeout: 120_000 });
    if (status !== 0) throw new Refused(`The app could not be built. ${path.basename(command)} said: ${String(error?.message ?? stderr).trim().split('\n')[0].slice(0, 300)}`);
  };
  if (spawnSync('/usr/bin/xcode-select', ['-p']).status !== 0) throw new Refused("This needs Apple's own free tools to build the app. Install them with: xcode-select --install");
  const to = path.join(folder, NAME);
  if (isThere(to) && !isOurs(to)) throw new Refused(`There is another app at ${to}. Move that one first.`);
  mkdirSync(folder, { recursive: true });
  for (const name of readdirSync(folder)) { // what an install that was broken off left here
    const old = path.join(folder, name);
    if (/^\.agent-board-\w{6}$/.test(name) && lstatSync(old).isDirectory() && Date.now() - lstatSync(old).mtimeMs > 10 * 60_000) rmSync(old, { recursive: true, force: true });
  }
  const work = mkdtempSync(path.join(realpathSync(folder), '.agent-board-'));
  try {
    const app = path.join(work, NAME);
    const inside = (...parts) => path.join(app, 'Contents', ...parts);
    const icons = path.join(work, 'board.iconset');
    for (const one of [inside('MacOS'), inside('Resources', 'tool'), icons]) mkdirSync(one, { recursive: true });
    for (const name of readdirSync(HERE)) if (/\.mjs$|^LICENSE$/.test(name) && statSync(path.join(HERE, name)).isFile()) copyFileSync(path.join(HERE, name), inside('Resources', 'tool', name));
    writeFileSync(inside('Resources', 'opening.html'), openingPage());
    writeFileSync(path.join(work, 'window.m'), source);
    run('/usr/bin/clang', ['-fobjc-arc', '-O2', '-mmacosx-version-min=12.0', '-framework', 'Cocoa', '-framework', 'WebKit', '-framework', 'CoreImage', '-o', inside('MacOS', 'Agent Board'), path.join(work, 'window.m')]);
    run(inside('MacOS', 'Agent Board'), ['--icon', icons, MARK.join(',')]);
    run('/usr/bin/iconutil', ['-c', 'icns', '-o', inside('Resources', 'board.icns'), icons]);
    writeFileSync(inside('Info.plist'), plist({
      CFBundleIdentifier: ID, CFBundleName: 'Agent Board', CFBundleDisplayName: 'Agent Board', CFBundleExecutable: 'Agent Board', CFBundleIconFile: 'board', CFBundlePackageType: 'APPL', CFBundleShortVersionString: '1.0', CFBundleVersion: String(Math.floor(Date.now() / 1000)),
      LSMinimumSystemVersion: '12.0', NSHighResolutionCapable: true, LSMultipleInstancesProhibited: true, NSAppTransportSecurity: { NSAllowsLocalNetworking: true }, BoardNode: process.execPath, BoardPath: pathFor(env),
    }));
    run('/usr/bin/codesign', ['--force', '--sign', '-', app]);
    const had = existsSync(to);
    if (had) renameSync(to, path.join(work, 'old.app'));
    renameSync(app, to);
    return { to, had };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Takes it out again. What is on the boards stays. */
export function removeApp({ folder = path.join(homedir(), 'Applications') } = {}) {
  const at = path.join(folder, NAME);
  if (!isThere(at)) return null;
  if (!isOurs(at)) throw new Refused(`The app at ${at} isn't this one, so it stays.`);
  rmSync(at, { recursive: true });
  return at;
}
