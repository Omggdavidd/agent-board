// Opens an app in a browser that is on this computer, as the one who uses it would, and says what is there. It talks to
// Chrome over its DevTools protocol, with Node's own WebSocket, so nothing has to be installed for it.
//
// What an app shows, and the app itself, come from whoever wrote it. So the browser has its own sandbox, an empty
// profile that is thrown away, and no way off this computer, but for what the project's file names. And whatever comes
// back from a page is a stranger's text.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guarded } from './check.mjs';
import { family, processes, stillThere } from './crew.mjs';
import { BoardError } from './git.mjs';
import { Refused, clean } from './rules.mjs';
import { quote } from './text.mjs';

// Long, as a computer with many agents at work can be slow. But nothing here waits without an end.
const CALL = 60_000; // one question to the browser
const START = 90_000;
const OPEN = 90_000; // a server in development mode may build a page only when it's asked for it
const FIND = Number(process.env.AGENT_BOARD_EYES_WAIT) || 10_000; // for something to appear; shorter in its own tests
const QUIET = 400; // a page that asked for nothing this long is done loading
const TALL = 8_000; // how much of a long page is in a picture
/** The two widths a page is looked at: a laptop's, and a phone's. */
export const WIDE = 1280;
export const NARROW = 390;
const SIZES = { [WIDE]: { width: WIDE, height: 800, deviceScaleFactor: 1, mobile: false }, [NARROW]: { width: NARROW, height: 844, deviceScaleFactor: 1, mobile: true } };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- What must be gone afterwards ---

const MARK = 'AGENT_BOARD_EYES_RUN';
/**
 * Those that carry the mark of this run in their environment, also once whatever
 * started them is gone. Not every one shows it: on a Mac the system's own programs don't.
 */
function marked(mark) {
  const own = `${MARK}=${mark}`;
  if (process.platform === 'linux') return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).filter((pid) => { try { return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(own); } catch { return false; } }).map(Number);
  const { stdout } = spawnSync('ps', ['-Aww', '-E', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 5_000, maxBuffer: 64 * 1024 * 1024 });
  return (stdout ?? '').split('\n').filter((line) => line.includes(own)).map((line) => Number(/^\s*(\d+)\s/.exec(line)?.[1])).filter(Boolean);
}

/** Those that listen on this port. It was free when this run picked it, so one that began after that is the app's. */
function listening({ port, since }, all) {
  const { stdout } = spawnSync(existsSync('/usr/sbin/lsof') ? '/usr/sbin/lsof' : 'lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 5_000 });
  const there = (stdout ?? '').split('\n').map(Number);
  return all.filter(([pid, , at]) => there.includes(pid) && Date.parse(at) >= since - 1_000).map(([pid]) => pid); // ps gives whole seconds
}

/** Adds what these started to what was seen, each with when: a number is given out again. */
function trace({ pids, seen, mark, port }) {
  if (!pids.length && !seen.size && !mark) return;
  const all = processes();
  const own = new Set([...(mark ? marked(mark) : []), ...(port ? listening(port, all) : [])]);
  for (const [pid, , at] of all) if (own.has(pid)) seen.set(pid, at);
  for (const pid of [...pids, ...stillThere(seen, all)]) for (const [id, at] of family(pid, all)) seen.set(id, at);
}

/** Stops these processes with all they started, also what won't listen, and removes these folders. */
async function clear({ pids, seen: known, dirs, mark, port }) {
  const seen = new Map(known);
  trace({ pids, seen, mark, port });
  const send = (signal) => {
    for (const pid of pids) try { process.kill(-pid, signal); } catch { /* it's gone */ }
    for (const pid of stillThere(seen)) try { process.kill(pid, signal); } catch { /* it's gone */ }
  };
  const left = () => pids.some((pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } }) || stillThere(seen).length > 0;
  send('SIGTERM');
  for (let n = 0; n < 60; n += 1) {
    if (!left()) {
      trace({ pids: [], seen, mark, port }); // what one of them started just before it ended
      if (!left()) break;
      send('SIGTERM');
    }
    if (n >= 30) send('SIGKILL');
    await pause(100);
  }
  for (const dir of dirs) try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a folder in the temporary one, which the system clears too */ }
}

/**
 * Runs `work`, and leaves no browser, server or folder behind, however it ends. A second small process holds the same
 * list: when this one is killed outright, as an app does with a command that takes too long, nothing here can run any more.
 */
export async function safely(work) {
  const held = { pids: [], seen: [], dirs: [], mark: null, port: null };
  const other = spawn(process.execPath, [fileURLToPath(import.meta.url)], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: process.env.PATH } });
  other.on('error', () => {});
  other.stdin.on('error', () => {});
  other.unref();
  other.stdin.unref();
  const tell = () => { if (other.stdin.writable) other.stdin.write(`${JSON.stringify(held)}\n`); };
  const keep = {
    process(child) { if (child.pid) { held.pids.push(child.pid); tell(); } },
    dir(dir) { held.dirs.push(dir); tell(); },
    /** What to start an app with, so that all it starts is known as ours, also once the app itself has ended. */
    mark() {
      held.mark ??= randomBytes(16).toString('hex');
      tell();
      return { [MARK]: held.mark };
    },
    /** The free port that was picked for the app: not every server shows the mark. */
    port(port) { held.port = { port, since: Date.now() }; tell(); },
    /** A package manager can give a server a group of its own, and then end. So look who belongs to whom while all are there. */
    look() {
      const seen = new Map(held.seen);
      trace({ pids: held.pids, seen });
      held.seen = [...seen];
      tell();
    },
    /** Stops all there is so far. More can come after it. */
    async close() {
      const now = { ...held };
      Object.assign(held, { pids: [], seen: [], dirs: [] });
      await clear(now);
      tell();
    },
  };
  let stopped = null;
  const signals = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
  const onSignal = (signal) => { stopped ??= keep.close().finally(() => { other.stdin.end(); process.exit(signals[signal]); }); };
  for (const signal of Object.keys(signals)) process.on(signal, onSignal);
  try {
    return await work(keep);
  } finally {
    await (stopped ?? keep.close());
    other.stdin.end();
    for (const signal of Object.keys(signals)) process.off(signal, onSignal);
  }
}

// --- Which addresses ---

/** Whether an address is on this computer, by its name alone: another name could lead here today and elsewhere tomorrow. */
export const isHere = (url) => /^https?:$/.test(url.protocol) && (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || /^[a-z0-9.-]+\.localhost$/i.test(url.hostname)) && !url.username && !url.password;

// --- What a page says ---

const SAYS = 200; // how much is shown of any one thing a page says
const ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch', 'option', 'treeitem'];
const INPUTS = ['text', 'email', 'password', 'search', 'tel', 'url', 'number', 'date', 'time', 'datetime-local', 'month', 'week', 'color', 'range', 'file', 'textarea', 'submit', 'reset', 'image', 'checkbox', 'radio', 'button'];
const EXAMPLES = { date: ', as in 2027-01-31', time: ', as in 14:30', color: ', as in #2f6fed' };
/** Why a thing on a page can't be used. The page only gives which of these it is, and the names in it. */
const WHY = {
  off: ({ name }) => `${name} is there, but it's turned off.`,
  file: ({ name }) => `${name} takes a file, which a step can't give it.`,
  read: ({ name }) => `${name} can only be read.`,
  outside: ({ name }) => `${name} is there, but outside of what can be seen.`,
  covered: ({ name, by }) => `${name} is there, but something lies over it: ${by}.`,
  gone: (_, { what }) => `${quote(what)} was there a moment ago, and is gone.`,
  choice: ({ name, has }, { value }) => `${name} has no choice called ${quote(value, 60)}. It has: ${has.join(', ')}.`,
  set: ({ name, type }) => `${name} doesn't take that. It's a field for a ${type}${EXAMPLES[type] ?? ''}.`,
};
/** The only words of a page that are shown without quotes, as they are ours. */
const WORDS = { kind: [...ROLES, ...INPUTS, 'one of', 'opens and closes', 'choice', 'label'], type: INPUTS, how: ['select', 'set', 'file', 'text'], no: Object.keys(WHY) };

/**
 * What a page says, on one line. `safe` takes out what nobody should see, such as keys. `open` goes with things that
 * come one after the other, as a key can come in pieces.
 */
const lineOf = (text, safe, open = {}, max = SAYS) => clean(safe(text, max, open), max);
/** An error to show. Its end can say more than its start, as where React names the component. */
export const short = (text) => (text.length > 400 ? `${text.slice(0, 250)} … ${text.slice(-150)}` : text);
/**
 * All that comes back from a page goes through here. A word has to be one of ours, its text keeps its lines, and all
 * else is put in quotes, also what someone adds later.
 */
function shown(value, safe, key = null, open = {}) {
  if (Object.hasOwn(WORDS, key)) return WORDS[key].includes(value) ? value : 'unknown';
  if (typeof value === 'string') return key === 'text' ? safe(value, 100_000) : quote(lineOf(value, safe, open), SAYS);
  if (Array.isArray(value)) { const same = {}; return value.slice(0, 200).map((one) => shown(one, safe, null, same)); }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, shown(one, safe, name, name === 'name' ? open : {})]));
  return value;
}

// --- The browser ---

const MAC = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Chromium.app/Contents/MacOS/Chromium', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
const LINUX = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable'];
/** Where Playwright puts its own, inside a folder for each version. */
const PLAYWRIGHT = ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac'].flatMap((dir) => ['Google Chrome for Testing', 'Chromium'].map((name) => `${dir}/${name}.app/Contents/MacOS/${name}`))
  .concat(['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell', 'chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-mac/headless_shell', 'chrome-linux/headless_shell']);

const runs = (file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };

/** The browser to use: what this person named, then the usual places, then Playwright's. */
export function findBrowser(named, { env = process.env, home = homedir(), mac = process.platform === 'darwin', apps = '/Applications' } = {}) {
  if (named) {
    if (path.isAbsolute(named) && runs(named)) return named;
    throw new Refused(`git config agentboard.browser names ${quote(named)}, and there is no program there. It takes the full path of Chrome, Chromium or Edge itself${mac ? ', such as "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"' : ''}. To let the board look for one: git config --unset agentboard.browser`);
  }
  const usual = mac ? [apps, path.join(home, 'Applications')].flatMap((dir) => MAC.map((name) => path.join(dir, name))) : LINUX.flatMap((name) => (env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute).map((dir) => path.join(dir, name)));
  const store = env.PLAYWRIGHT_BROWSERS_PATH && path.isAbsolute(env.PLAYWRIGHT_BROWSERS_PATH) ? env.PLAYWRIGHT_BROWSERS_PATH : path.join(home, mac ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  const versions = existsSync(store) ? readdirSync(store).filter((name) => /^chromium(?:_headless_shell)?-\d+$/.test(name)) : [];
  versions.sort((a, b) => a.includes('shell') - b.includes('shell') || Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)));
  const found = [...usual, ...versions.flatMap((name) => PLAYWRIGHT.map((file) => path.join(store, name, file)))].find(runs);
  if (!found) throw new BoardError('There is no Chrome, Chromium or Edge in the usual places on this computer, so nothing here can open a page. Install one of them, or say where yours is: git config agentboard.browser "<full path of the program>"');
  return found;
}

/** Why a browser ended before it was ready, in words that say what to do. */
function whyNot(said) {
  if (/without --no-sandbox|No usable sandbox|SUID sandbox|sandbox_host_linux|Failed to move to new namespace/i.test(said)) return "it can't use its own sandbox here, and the board never turns that off. Run this as an ordinary user, not as root. On a newer Ubuntu, a Chrome from Google's own package works where a downloaded Chromium doesn't";
  const last = clean(said.trim().split('\n').at(-1) ?? '', 300);
  return `${last ? `its last words were ${quote(last)}` : 'it said nothing'}. If you are an agent in a sandbox, ask to run this same command outside it`;
}

/**
 * Starts one with an empty profile, and gives a way to ask it things. `allow` names the hosts a page may load from, and
 * `safe` makes what a page says fit to be shown.
 */
export async function startBrowser(named, keep, { allow = [], safe }) {
  const file = findBrowser(named);
  const profile = mkdtempSync(path.join(realpathSync(tmpdir()), 'agent-board-eyes-'));
  keep.dir(profile);
  // Every other name or number leads nowhere, whatever asks for it: this holds for what the look at each request can't
  // see, such as a WebSocket. A proxy would look names up itself, so none is used.
  const open = ['localhost', '*.localhost', '127.0.0.1', '::1', ...allow].map((host) => `EXCLUDE ${host}`).join(' , ');
  const child = spawn(file, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--host-resolver-rules=MAP * ~NOTFOUND , ${open}`, '--no-proxy-server',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-component-extensions-with-background-pages', '--disable-default-apps', '--disable-sync',
    '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability', '--disable-client-side-phishing-detection', '--disable-breakpad', '--no-pings',
    '--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,AutofillServerCommunication', '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy',
    '--password-store=basic', '--use-mock-keychain', // or a Mac asks its person for a password
    '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', 'about:blank',
  ], { detached: true, stdio: ['ignore', 'ignore', 'pipe'], env: guarded().env });
  keep.process(child);
  const address = await new Promise((resolve, reject) => {
    let said = '';
    const no = (why) => { clearTimeout(timer); reject(new BoardError(`${path.basename(file)} didn't start: ${why}.`)); };
    const timer = setTimeout(() => no(`it wasn't ready after ${START / 1000} seconds`), START);
    child.once('error', (error) => no(error.code ?? error.message));
    child.once('close', () => no(whyNot(said)));
    child.stderr.setEncoding('utf8').on('data', (part) => { // read to the end, or it would stop when nobody does
      said = (said + part).slice(-4_000);
      const [, found] = /DevTools listening on (ws:\/\/\S+)/.exec(said) ?? [];
      if (found) { clearTimeout(timer); resolve(found); }
    });
  });
  const browser = await connect(address);
  await browser.send('Target.setDiscoverTargets', { discover: true });
  return { ...browser, allow, safe, port: new URL(address).port };
}

/** One connection for all tabs. `send` asks and waits for the answer; `hear` is told what happens. */
async function connect(address) {
  const socket = new WebSocket(address);
  const waiting = new Map();
  const heard = new Set();
  let last = 0;
  let over = false;
  const end = () => {
    over = true;
    for (const { no } of waiting.values()) no(new BoardError('The browser stopped halfway.'));
    waiting.clear();
  };
  socket.addEventListener('message', ({ data }) => {
    const said = JSON.parse(data);
    if (said.id === undefined) { for (const one of heard) one(said); return; }
    const asked = waiting.get(said.id);
    waiting.delete(said.id);
    if (said.error) asked?.no(new Lost(said.error.message));
    else asked?.yes(said.result);
  });
  socket.addEventListener('close', end);
  socket.addEventListener('error', end);
  const send = (method, params = {}, sessionId = undefined, ms = CALL) => new Promise((resolve, reject) => {
    if (over) return reject(new BoardError('The browser stopped halfway.'));
    const id = (last += 1);
    const timer = setTimeout(() => { waiting.delete(id); reject(new BoardError(`The page didn't answer for ${Math.round(ms / 1000)} seconds. Something in it may run without an end.`)); }, ms);
    const settle = (go) => (value) => { clearTimeout(timer); go(value); };
    waiting.set(id, { yes: settle(resolve), no: settle(reject) });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new BoardError("The browser started, and couldn't be reached.")), { once: true });
  });
  return { send, hear: (one) => { heard.add(one); return () => heard.delete(one); } };
}
/** The browser's own no, such as for a page that has just gone: the next one is asked instead. */
class Lost extends Error {}

/**
 * A new tab that shares nothing with any other, not even a cookie. `seen` gathers what went wrong in it: { errors,
 * failed, blocked, said }, each on a line of its own and fit to be shown.
 */
export async function openTab(browser, width = WIDE) {
  const { send, hear, allow, safe, port } = browser;
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId: main } = await send('Target.attachToTarget', { targetId, flatten: true });
  const sessions = new Set([main]);
  const seen = { errors: [], failed: [], blocked: new Map(), said: [] };
  const going = new Map(); // requests without an answer yet, by when they were sent
  const stopped = new Set(); // those that were not let through: told apart from those that failed by themselves
  let busy = Date.now();
  let status = 0; // what the server answered for the page itself
  let away = null; // where the page itself wanted to go, off this computer
  let top = null; // the last request for the page itself
  let failed = null; // why that one failed, in the browser's words
  const inErrors = {};

  const says = (text) => shown(String(text), safe);
  const add = (list, one) => { if (list.length < 50 && !list.includes(one)) list.push(one); };
  const note = (list, text, before = null) => add(list, before ? `${before}: ${says(text)}` : lineOf(text, safe));
  // Kept whole, or two that differ only at their end would be one. It's cut where it's shown: `short`.
  const wrong = (text) => add(seen.errors, lineOf(text, safe, inErrors, 20_000));
  function request({ requestId, networkId, frameId, resourceType, request: { url: address } }, sessionId) {
    const url = new URL(address);
    const itself = sessionId === main && resourceType === 'Document' && frameId === targetId;
    const ok = ['data:', 'blob:', 'about:'].includes(url.protocol) || (isHere(url) ? url.port !== port : !itself && /^https?:$/.test(url.protocol) && allow.includes(url.hostname));
    if (ok) return send('Fetch.continueRequest', { requestId }, sessionId);
    if (networkId) stopped.add(networkId);
    if (itself) away = url;
    const host = lineOf(url.host, safe);
    seen.blocked.set(host, (seen.blocked.get(host) ?? 0) + 1);
    return send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sessionId);
  }
  const on = {
    'Fetch.requestPaused': (told, sessionId) => request(told, sessionId).catch(() => {}), // the page may be gone by now
    'Network.requestWillBeSent': ({ requestId, type, frameId }, sessionId) => {
      busy = Date.now();
      if (type === 'Document' && frameId === targetId && sessionId === main) [top, failed] = [requestId, null];
      if (type !== 'EventSource') going.set(requestId, Date.now());
    },
    'Network.responseReceived': ({ requestId, response, type, frameId }, sessionId) => {
      if (type === 'Document' && frameId === targetId && sessionId === main) status = response.status;
      if (type === 'EventSource') going.delete(requestId);
      if (response.status >= 400 && !/^[^?]*\/favicon\.ico$/.test(response.url)) note(seen.failed, `${response.status} ${response.url}`);
    },
    'Network.loadingFinished': ({ requestId }) => { busy = Date.now(); going.delete(requestId); },
    'Network.loadingFailed': ({ requestId, errorText, canceled }) => {
      busy = Date.now();
      going.delete(requestId);
      if (requestId === top) failed = errorText;
      if (!canceled && !stopped.has(requestId)) note(seen.failed, `${errorText} ${addresses.get(requestId) ?? ''}`.trim());
    },
    'Runtime.consoleAPICalled': ({ type, args }) => { if (['error', 'assert'].includes(type)) wrong(args.map((one) => one.value ?? one.description ?? one.type).join(' ')); },
    'Runtime.exceptionThrown': ({ exceptionDetails: { text, exception } }) => wrong(exception?.description ?? `${text} ${exception?.value ?? ''}`),
    // What failed on the network has its own list.
    'Log.entryAdded': ({ entry }) => { if (entry.level === 'error' && entry.source !== 'network') wrong(entry.text); },
    'Page.javascriptDialogOpening': ({ message, type }, sessionId) => {
      note(seen.said, message || type, 'The page asked in a window of its own, and OK was pressed');
      send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {});
    },
    'Page.windowOpen': ({ url }) => note(seen.said, url, "Something opened a new tab, which isn't looked at"),
    'Target.attachedToTarget': ({ sessionId, targetInfo }) => {
      if (targetInfo.type === 'page') return; // closed below, and not one that shares what this page is asked
      sessions.add(sessionId);
      return watch(sessionId).catch(() => {});
    },
  };
  const addresses = new Map();
  const deaf = hear(({ method, params, sessionId }) => {
    // A new tab or window of this page. Only the browser itself tells of each of them, and nothing looks at what it asks for.
    if (method === 'Target.targetCreated' && params.targetInfo.type === 'page' && params.targetInfo.browserContextId === browserContextId && params.targetInfo.targetId !== targetId) send('Target.closeTarget', { targetId: params.targetInfo.targetId }).catch(() => {});
    if (!sessions.has(sessionId)) return;
    if (method === 'Network.requestWillBeSent') addresses.set(params.requestId, params.request.url);
    on[method]?.(params, sessionId);
  });
  /** Each frame or worker from another address is asked for on its own. It waits until someone listens. */
  async function watch(sessionId) {
    const asks = [
      ['Fetch.enable', { patterns: [{ urlPattern: '*' }] }], ['Network.enable'], ['Network.setBypassServiceWorker', { bypass: true }], ['Runtime.enable'], ['Log.enable'], ['Page.enable'],
      ['Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
    ];
    // A worker knows only some of these.
    await Promise.all(asks.map(([method, params]) => send(method, params, sessionId).catch((error) => { if (sessionId === main) throw error; })));
    await send('Runtime.runIfWaitingForDebugger', {}, sessionId);
  }
  const ask = (method, params, ms) => send(method, params, main, ms);
  await watch(main);
  const size = async (wide) => {
    await ask('Emulation.setDeviceMetricsOverride', SIZES[wide]);
    await ask('Emulation.setTouchEmulationEnabled', { enabled: SIZES[wide].mobile });
  };
  await size(width);
  // The same picture twice has to come out the same. So nothing moves, and a Mac in dark mode changes nothing.
  await ask('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });

  /** Runs one of our own functions in the page. A page that is just going away is asked again. */
  async function inside(what, ...args) {
    for (let n = 0; ; n += 1) {
      try {
        const { result, exceptionDetails } = await ask('Runtime.evaluate', { expression: `(${page})(${JSON.stringify([ROLES, what, ...args])})`, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new BoardError(`The page couldn't be read: ${says(exceptionDetails.exception?.description ?? exceptionDetails.text)}`);
        return shown(result.value, safe);
      } catch (error) {
        if (!(error instanceof Lost) || n >= 20) throw error;
        await pause(100);
      }
    }
  }

  /** Waits until the page is there and asks for nothing more, or has had its time: some never stop asking. */
  async function settled(ms = OPEN) {
    const end = Date.now() + ms;
    await pause(100); // what a click starts isn't there at once
    for (let since = null; Date.now() < end; ) {
      const now = Date.now();
      since = (await inside('ready')) ? (since ?? now) : null;
      if (since && now - busy >= QUIET && ![...going.values()].some((at) => now - at < 10_000)) break;
      if (since && now - since > 15_000) break; // it's there, and goes on asking for something
      await pause(100);
    }
    await inside('still');
  }

  /** Waits for something to be there. `look` gives what it found, or a string that says why it can't be used yet. */
  async function until(look, otherwise) {
    const end = Date.now() + FIND;
    for (;;) {
      const found = await look();
      if (found && typeof found !== 'string') return found;
      if (Date.now() >= end) throw new Refused(found || otherwise);
      await pause(100);
    }
  }

  /** Where to press, once it stands still and nothing lies over it. */
  async function place(step) {
    const { verb: kind, what: text } = step;
    let before = '';
    return until(async () => {
      const found = await inside('find', kind, text);
      if (!found) return null;
      if (found.no) return WHY[found.no]?.(found, step) ?? null;
      const at = `${found.x} ${found.y}`;
      const moved = at !== before;
      before = at;
      return moved ? `${quote(text)} doesn't stand still, so it can't be pressed.` : found;
    }, `There is nothing ${kind === 'type' ? 'to type in' : 'to click'} called ${quote(text)} here, by its words or its label, and nothing fits it as a CSS selector.`);
  }
  async function press(x, y) {
    await ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await ask('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  }
  async function key({ key: name, code, number, text, modifiers }) {
    const same = { key: name, code, windowsVirtualKeyCode: number, modifiers };
    await ask('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...same, ...(text ? { text } : {}) });
    await ask('Input.dispatchKeyEvent', { type: 'keyUp', ...same });
  }

  const tab = {
    seen,
    /** What the server answered for the page itself, such as 404. */
    get status() { return status; },
    /** Why there is no page, as { at, why }, or null. What the browser shows then is a page of its own, and says nothing about the app. */
    async none() {
      const { frameTree: { frame } } = await ask('Page.getFrameTree');
      return frame.unreachableUrl ? { at: lineOf(new URL(frame.unreachableUrl).origin, safe), why: lineOf(failed ?? 'net::ERR_FAILED', safe), away: !!away } : null;
    },
    async go(address) {
      const { errorText } = await ask('Page.navigate', { url: address }, OPEN);
      if (away) throw new Refused(`It leads to ${says(away.origin)}, which isn't on this computer, so it wasn't opened.`);
      if (errorText && errorText !== 'net::ERR_ABORTED') throw new Refused(`${clean(address, 200)} couldn't be opened: ${clean(errorText, 100)}.`);
      await settled();
      if (away) throw new Refused(`It leads to ${says(away.origin)}, which isn't on this computer, so it wasn't opened.`);
    },
    /** Does one step, as stepOf reads it. Gives what there is to say about it, or nothing. */
    async step(one) {
      const { verb, what, value, key: pressed } = one;
      let more = null;
      if (verb === 'wait') await tab.shows(what);
      else if (verb === 'press') await key(pressed);
      else {
        const found = await place(one);
        if (found.count > 1) more = `there are ${found.count} called ${quote(what)}, and this was ${found.first ? `the first. For another one, give its CSS selector, such as ${verb === 'type' ? '"type form input = …"' : '"click form button"'}` : 'the one in the form where something was typed'}`;
        if (verb === 'click' || found.how === 'text') await press(found.x, found.y);
        if (verb === 'type') {
          const why = await inside('fill', what, value);
          if (why) throw new Refused(WHY[why.no](why, one));
          if (found.how === 'text') {
            if (value) await ask('Input.insertText', { text: value });
            else await key(KEYS.Delete);
          }
        }
      }
      await settled(verb === 'wait' ? 5_000 : OPEN);
      if (away) throw new Refused(`This leads to ${says(away.origin)}, which isn't on this computer, so it wasn't opened.`);
      return more;
    },
    /** Waits until these words can be seen on the page. */
    async shows(text) { await until(() => inside('shows', text), `${quote(text)} can't be seen on the page.`); },
    describe: () => inside('describe'),
    /**
     * A picture of the whole page at this width, as { png, height, cut, sideways, small, lined }. `small` is how wide a
     * phone lays out a page that doesn't ask for the phone's own width, and `lined` whether it asks for another one. It
     * then shrinks it until it fits, and so does this.
     */
    async picture(wide = width) {
      if (await tab.none()) throw new BoardError('There is no page to take a picture of.');
      if (wide !== width) { width = wide; await size(wide); await settled(5_000); }
      await inside('through', TALL); // what only loads or appears once someone scrolls to it
      await settled(10_000);
      const { cssContentSize: all } = await ask('Page.getLayoutMetrics');
      const full = all.width > wide + 1 ? Math.ceil(all.width) : null;
      const small = full && (await inside('wider', wide)) ? full : null;
      const sideways = small ? null : full;
      const scale = small ? wide / small : 1;
      // A phone shows a page that is too wide smaller, and the part below it then counts too. So go by what is there.
      const long = full ? await inside('bottom') : all.height;
      const height = Math.max(Math.round(SIZES[wide].height / scale), Math.min(Math.ceil(long), TALL));
      const { data } = await ask('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: small ?? wide, height, scale } });
      return { png: Buffer.from(data, 'base64'), height, cut: long > TALL + 1, sideways, small, ...(small && (await inside('lined')) ? { lined: true } : {}) };
    },
    async close() {
      deaf();
      await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    },
  };
  return tab;
}

// --- Steps ---

const KEYS = Object.fromEntries([['Enter', 13, '\r'], ['Tab', 9], ['Escape', 27], ['Backspace', 8], ['Delete', 46], ['ArrowUp', 38], ['ArrowDown', 40], ['ArrowLeft', 37], ['ArrowRight', 39], ['Home', 36], ['End', 35], ['PageUp', 33], ['PageDown', 34]].map(([key, number, text]) => [key, { key, code: key, number, text, modifiers: 0 }]));
KEYS.Space = { key: ' ', code: 'Space', number: 32, text: ' ', modifiers: 0 };
const HELD = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

function keyOf(text) {
  const parts = text.split('+').map((one) => one.trim());
  const name = parts.pop();
  const modifiers = parts.reduce((sum, one) => sum | (HELD[one] ?? NaN), 0);
  if (parts.some((one) => !HELD[one])) return null;
  const known = Object.hasOwn(KEYS, name) ? KEYS[name] : /^[a-z0-9]$/i.test(name) ? { key: name, code: /\d/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`, number: name.toUpperCase().charCodeAt(0), text: name } : null;
  // With Control held, a letter is an order and no text.
  return known && { ...known, modifiers, ...(modifiers & ~HELD.Shift ? { text: undefined } : {}) };
}

export const STEPS = '"click Sign in", "type Email = a@example.com", "press Enter" or "wait for Welcome back"';

/** One step as a person writes it, or a string that says what is wrong with it. */
export function stepOf(text) {
  const said = typeof text === 'string' ? text.trim() : '';
  const [, verb, rest] = /^(click|type|press|wait for) +(\S[^]*)$/.exec(said) ?? [];
  if (!verb || said.length > 500) return `${quote(said || 'an empty one')} isn't a step. One looks like ${STEPS}`;
  if (verb === 'press') {
    const key = keyOf(rest);
    return key ? { verb, what: rest, key } : `${quote(rest)} isn't a key. "press" takes ${Object.keys(KEYS).join(', ')}, a letter or a digit, also with ${Object.keys(HELD).join(', ')} and a + before it`;
  }
  if (verb !== 'type') return { verb: verb === 'click' ? verb : 'wait', what: rest };
  const [, what, value = ''] = /^([^]+?) +=(?: ([^]*))?$/.exec(rest) ?? [];
  return what ? { verb, what, value } : `${quote(said)} doesn't say what to type. It looks like "type Email = a@example.com", with a space on both sides of the =`;
}
/** A step to show: what was typed can be a password. */
export const sayStep = ({ verb, what }) => (verb === 'type' ? `type ${quote(what)}` : verb === 'wait' ? `wait for ${quote(what)}` : verb === 'press' ? `press ${what}` : `click ${quote(what)}`);

// --- In the page ---

/**
 * Runs inside the page, so it can use nothing from this file. A thing is found by what someone sees: its words, its
 * label, and only then by a CSS selector.
 */
/* c8 ignore start */
function page([roles, what, ...args]) {
  const CLICK = 'a[href],button,summary,label,select,textarea,input:not([type=hidden]),[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"]),' + roles.map((role) => `[role=${role}]`).join();
  const TYPE = 'input:not([type=hidden],[type=button],[type=submit],[type=reset],[type=image],[type=checkbox],[type=radio]),textarea,select,[contenteditable=""],[contenteditable=true]';
  const flat = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
  const all = (root = document) => [...root.querySelectorAll('*')].flatMap((node) => (node.shadowRoot ? [node, ...all(node.shadowRoot)] : [node]));
  const visible = (node) => node.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }) && [...node.getClientRects()].some((box) => box.width > 0 && box.height > 0);
  /** A label's own words, without those of the field inside it. */
  const words = (node) => flat([...node.childNodes].map((one) => (one.nodeType === 3 ? one.data : one.nodeType !== 1 || one.matches('input,select,textarea,button,script,style') ? '' : words(one))).join(' '));
  const names = (node) => [
    ...(node.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => node.getRootNode().getElementById?.(id)?.textContent),
    node.getAttribute('aria-label'), ...[...(node.labels ?? [])].map(words),
    ...(node.matches('input[type=button],input[type=submit],input[type=reset]') ? [node.value || { submit: 'Submit', reset: 'Reset' }[node.type]] : []),
    ...(node.matches('input,select,textarea') ? [] : node.matches('label') ? [words(node)] : [node.innerText]),
    ...[node, ...node.querySelectorAll('img[alt],svg')].map((one) => one.getAttribute('alt') ?? (one.matches('svg') ? one.getAttribute('aria-label') ?? one.querySelector('title')?.textContent : null)),
    node.getAttribute('placeholder'), node.getAttribute('title'), node.matches('input,select,textarea') ? node.name : null,
  ].map(flat).filter(Boolean);
  const isField = (node) => node.matches(TYPE);

  function found(kind, text) {
    const wanted = flat(text).toLowerCase();
    const nodes = all();
    const pool = nodes.filter((node) => node.matches(kind === 'type' ? TYPE : CLICK) && visible(node));
    const called = new Map(pool.map((node) => [node, names(node).map((name) => name.toLowerCase())]));
    const only = (hits) => hits.filter((one) => !hits.some((other) => other !== one && (other.contains(one) || (one.matches('label') && one.control === other))));
    for (const fits of [(name) => name === wanted, (name) => name.startsWith(wanted), (name) => name.includes(wanted)]) {
      const hits = pool.filter((node) => called.get(node).some(fits));
      if (hits.length) return only(hits);
    }
    if (kind === 'click') { // a plain element that only listens looks like any other; the innermost with these words
      const hits = nodes.filter((node) => visible(node) && flat(node.innerText).toLowerCase() === wanted);
      const inner = hits.filter((one) => !hits.some((other) => other !== one && one.contains(other)));
      if (inner.length) return inner;
    }
    try {
      return [...document.querySelectorAll(text)].filter((node) => visible(node) && (kind === 'click' || isField(node)));
    } catch {
      return []; // no selector either
    }
  }
  const at = (x, y) => { let node = document.elementFromPoint(x, y); while (node?.shadowRoot?.elementFromPoint(x, y) && node.shadowRoot.elementFromPoint(x, y) !== node) node = node.shadowRoot.elementFromPoint(x, y); return node; };
  const over = (node, hit) => { for (let one = hit; one; one = one.parentNode ?? one.host) if (one === node) return false; return !(hit?.closest('label')?.control === node) && !(node.matches('label') && hit === node.control); };
  const text = () => [document.body, ...all().filter((node) => node.shadowRoot).flatMap((node) => [...node.shadowRoot.children])].map((node) => node?.innerText ?? '').filter(Boolean).join('\n');
  const how = (node) => (node.matches('select') ? 'select' : ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'].includes(node.type) ? 'set' : node.type === 'file' ? 'file' : 'text');
  const MOST = 1_000; // it's cut shorter outside, once no key can be in it
  const say = (node) => (names(node)[0] ?? node.tagName.toLowerCase()).slice(0, MOST);

  const does = {
    ready: () => document.readyState === 'complete',
    async still() {
      await Promise.race([document.fonts.ready, new Promise((resolve) => setTimeout(resolve, 3_000))]);
      for (const one of document.getAnimations()) try { if (one.effect?.getComputedTiming().endTime === Infinity) { one.pause(); one.currentTime = 0; } else one.finish(); } catch { /* it ended by itself */ }
      await Promise.race([new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))), new Promise((resolve) => setTimeout(resolve, 500))]);
    },
    async through(most) {
      const root = document.scrollingElement;
      const [x, y] = [scrollX, scrollY];
      for (let top = 0; top < Math.min(root.scrollHeight, most); top += innerHeight) {
        scrollTo({ left: 0, top, behavior: 'instant' });
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      scrollTo({ left: x, top: y, behavior: 'instant' });
      if (!document.adoptedStyleSheets.some((sheet) => sheet.ours)) { // the line where someone types blinks
        const sheet = new CSSStyleSheet();
        sheet.replaceSync('*{caret-color:transparent!important}');
        sheet.ours = true;
        document.adoptedStyleSheets.push(sheet);
      }
    },
    /** Whether the page was given more room than this. What only sticks out of it doesn't count here. */
    wider: (than) => matchMedia(`(min-width: ${than + 2}px)`).matches,
    lined: () => !!document.querySelector('meta[name=viewport i]'),
    bottom: () => all().filter(visible).reduce((most, node) => Math.max(most, node.getBoundingClientRect().bottom + scrollY), 0),
    shows: (wanted) => flat(text()).toLowerCase().includes(flat(wanted).toLowerCase()),
    find(kind, wanted) {
      const hits = found(kind, wanted);
      // Many pages have "Sign in" at the top too. Whoever just typed in a form means the one in there.
      const form = document.activeElement?.closest('form');
      const node = hits.find((one) => form?.contains(one)) ?? hits[0];
      if (!node) return null;
      if (node.matches(':disabled')) return { no: 'off', name: say(node) };
      if (kind === 'type' && how(node) === 'file') return { no: 'file', name: say(node) };
      if (kind === 'type' && node.readOnly && how(node) === 'text') return { no: 'read', name: say(node) };
      node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const box = [...node.getClientRects()].find((one) => one.width > 0 && one.height > 0) ?? node.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const hit = at(x, y);
      if (!hit) return { no: 'outside', name: say(node) };
      if (over(node, hit)) return { no: 'covered', name: say(node), by: `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}`.slice(0, MOST) };
      return { x, y, count: hits.length, first: node === hits[0], how: how(node) };
    },
    /** Gives why it can't be filled in, or nothing. Text is typed from outside, like a person's, over what was there. */
    fill(wanted, value) {
      const form = document.activeElement?.closest('form');
      const hits = found('type', wanted);
      const node = hits.find((one) => form?.contains(one)) ?? hits[0];
      if (!node) return { no: 'gone' };
      const kind = how(node);
      const changed = () => { for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true })); return null; };
      if (kind === 'select') {
        const option = [...node.options].find((one) => flat(one.label) === flat(value)) ?? [...node.options].find((one) => one.value === value) ?? [...node.options].find((one) => flat(one.label).toLowerCase() === flat(value).toLowerCase());
        if (!option) return { no: 'choice', name: say(node), has: [...node.options].slice(0, 12).map((one) => flat(one.label).slice(0, MOST)) };
        option.selected = true;
        return changed();
      }
      if (kind === 'set') {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
        return node.value === value ? changed() : { no: 'set', name: say(node), type: node.type };
      }
      node.focus();
      if (node.select) node.select();
      else getSelection().selectAllChildren(node);
      return null;
    },
    describe() {
      const css = (node) => { const one = `${node.tagName.toLowerCase()}${node.id ? `#${CSS.escape(node.id)}` : [...node.classList].slice(0, 2).map((name) => `.${CSS.escape(name)}`).join('')}`; return one.length <= 100 && document.querySelectorAll(one).length === 1 ? { css: one } : {}; };
      const kinds = { A: 'link', SUMMARY: 'opens and closes', SELECT: 'choice', LABEL: 'label' };
      const seen = new Set();
      const once = (one) => { const key = JSON.stringify(one); return !seen.has(key) && seen.add(key); };
      const nodes = all().filter((node) => visible(node));
      const row = (node) => ({ ...(names(node).length ? { name: say(node) } : css(node)), ...(node.matches(':disabled') ? { off: true } : {}) });
      const types = nodes.filter(isField).map((node) => ({ ...row(node), ...(node.matches('select') ? { kind: 'one of', choices: [...node.options].slice(0, 9).map((one) => flat(one.label).slice(0, MOST)) } : { kind: node.type ?? 'text' }) })).filter(once);
      const clicks = nodes.filter((node) => node.matches(CLICK) && !isField(node) && !(node.matches('label') && node.control) && !node.parentElement?.closest('a[href],button')).map((node) => ({ ...row(node), kind: node.matches('input') ? node.type : (roles.find((role) => role === node.getAttribute('role')) ?? kinds[node.tagName] ?? 'button'), ...(node.matches('a[href]') ? { to: (node.origin === location.origin ? node.pathname + node.search + node.hash : node.href).slice(0, MOST) } : {}) })).filter(once);
      return { title: document.title.slice(0, MOST), address: location.href.slice(0, MOST), text: text().split('\n').map(flat).filter(Boolean).join('\n').slice(0, 20_000), types: types.slice(0, 200), clicks: clicks.slice(0, 200) };
    },
  };
  return does[what](...args);
}
/* c8 ignore stop */

// --- The second process ---

const started = () => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } };
if (started()) {
  // Whoever stops all of a group means the others. This one goes when its list is empty.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});
  let text = '';
  process.stdin.setEncoding('utf8').on('data', (part) => { text += part; }).on('end', () => {
    const last = text.split('\n').filter(Boolean).at(-1);
    if (last) clear(JSON.parse(last));
  });
}
