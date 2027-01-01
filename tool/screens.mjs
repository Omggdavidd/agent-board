// What a project's app looks like: screens.json says how to start it and which places it has. `screens` explains and
// checks that file, `look` opens one place, and `shots` takes pictures of all of them before and after a change.
//
// The app is code someone wrote, and maybe someone else, so it runs as `check` runs it: without this person's keys. What
// its pages say is a stranger's text, and is only ever shown as that.
import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { request as requestSafely } from 'node:https';
import { createServer } from 'node:net';
import path from 'node:path';
import { guarded, localCheck } from './check.mjs';
import { SCREENS as FILE, codeBefore, mainOf } from './crew.mjs';
import { NARROW, STEPS, WIDE, isHere, openTab, safely, sayStep, short, startBrowser, stepOf } from './eyes.mjs';
import { BoardError } from './git.mjs';
import { bring } from './packages.mjs';
import { byChange, difference, howMuch, isSame, keepPictures, newFolder, troublesOf, widthOf } from './pictures.mjs';
import { Refused, clean, isTaskId } from './rules.mjs';
import { findSecret } from './secrets.mjs';
import { block, quote } from './text.mjs';

const MOST = 20; // screens: each is opened four times by `shots`
const STEPS_MOST = 30;
const READY = Number(process.env.AGENT_BOARD_EYES_READY) || 120_000; // how long an app may take to start; shorter in its own tests
const KNOWN = ['start', 'url', 'screens', 'allow'];

export const howTo = (tool) => `${FILE} says how to start this project's app and which screens it has, so that anyone here can look at them. Write it in the top folder of the repository, and commit it:

{
  "start": "npm run dev",
  "url": "http://localhost:{port}",
  "screens": [
    { "name": "home", "path": "/" },
    { "name": "signed-in", "path": "/login", "do": ["type Email = a@example.com", "click Sign in"], "expect": "Welcome back" }
  ]
}

start    what starts the app and goes on running. It gets a free port in PORT. An app that doesn't read that is told
         with {port}, as in "npx vite --port {port} --strictPort". Leave it out when something else starts the app.
         In a clean copy the packages may be missing: "[ -d node_modules ] || npm ci; npm run dev" installs them then.
url      where the app then answers, on this computer. {port} is that same port.
screens  up to ${MOST}. Pick what people use most, and what is easy to break: a list with things in it, an empty one, a form,
         an error. Each has a name in small letters, and a path.
         do      what to do there first: click, type, press or wait for, as in ${STEPS}.
                 A thing is found by the words or the label someone sees, and only then by a CSS selector.
         expect  words that can be seen when all went well. Without it, a broken page can pass for a good one.
allow    other computers a page may load from, such as ["fonts.gstatic.com"]. Nothing else leaves this computer.

No real names, passwords or keys: the file is in git. Use what the project's own test data has.
Then run this again. It opens each screen and says what doesn't work: ${tool} screens`;

/** What screens.json says, checked. Throws with everything that is wrong with it. */
export function readScreens(text) {
  let all;
  try {
    all = JSON.parse(text);
  } catch (error) {
    throw new Refused(`${FILE} isn't valid JSON: ${clean(error.message, 200)}.`);
  }
  const wrong = [];
  const no = (why) => { wrong.push(why); };
  const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const strange = (value, known, where) => { for (const key of Object.keys(value)) if (!known.includes(key)) no(`${where} has ${quote(key, 40)}, which means nothing here. It takes ${known.join(', ')}`); };
  if (!isObject(all)) throw new Refused(`${FILE} has to be one object, with "url" and "screens" in it.`);
  strange(all, KNOWN, 'it');
  const { start, url, allow = [] } = all;
  if (start !== undefined && !(typeof start === 'string' && start.trim() && start.length <= 500)) no('"start" takes the command that starts the app, of at most 500 characters');
  let base = null;
  try { base = new URL(String(url).replaceAll('{port}', '4000')); } catch { /* said below */ }
  if (!base || !isHere(base)) no('"url" takes an address on this computer, such as "http://localhost:{port}"');
  else if (base.pathname !== '/' || base.search || base.hash) no('"url" is only where the app answers, such as "http://localhost:{port}". What comes after that is the "path" of each screen');
  else if (start === undefined && url.includes('{port}')) no('"url" has {port}, and there is no "start" to give that port to');
  if (!Array.isArray(allow) || allow.length > 20 || !allow.every((host) => typeof host === 'string' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host))) no('"allow" takes a list of at most 20 names of computers, such as ["fonts.gstatic.com"], without https:// or a path');
  const screens = [];
  if (!Array.isArray(all.screens) || !all.screens.length || all.screens.length > MOST) no(`"screens" takes a list of 1 to ${MOST}`);
  else for (const [i, one] of all.screens.entries()) {
    if (!isObject(one)) { no(`screen ${i + 1} has to be an object, with a "name" and a "path"`); continue; }
    const named = typeof one.name === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(one.name);
    const where = named ? quote(one.name) : `screen ${i + 1}`;
    strange(one, ['name', 'path', 'do', 'expect'], where);
    if (!named) no(`screen ${i + 1} needs a "name" of small letters, digits and -, such as "signed-in"`);
    else if (screens.some(({ name }) => name === one.name)) no(`two screens are called ${where}`);
    if (!isPath(one.path)) no(`${where} needs a "path" that starts with one /, such as "/login"`);
    const steps = one.do ?? [];
    const read = Array.isArray(steps) && steps.length <= STEPS_MOST ? steps.map(stepOf) : ['it takes a list'];
    if (read[0] === 'it takes a list') no(`"do" of ${where} takes a list of at most ${STEPS_MOST} steps, such as ${STEPS}`);
    else for (const why of read) if (typeof why === 'string') no(`in "do" of ${where}, ${why}`);
    if (one.expect !== undefined && !(typeof one.expect === 'string' && one.expect.trim() && one.expect.length <= 200)) no(`"expect" of ${where} takes words that can be seen there, at most 200 characters`);
    screens.push({ name: one.name, path: one.path, steps: read, ...(one.expect === undefined ? {} : { expect: one.expect }) });
  }
  if (wrong.length) throw new Refused(`${FILE} can't be used yet:\n${wrong.slice(0, 8).map((why) => `- ${why}.`).join('\n')}${wrong.length > 8 ? `\nand ${wrong.length - 8} more.` : ''}`);
  return { start, url, allow: allow.map((host) => host.toLowerCase()), screens };
}
/** "//elsewhere" is another computer, and so is "/\elsewhere". */
const isPath = (value) => typeof value === 'string' && /^\/(?![/\\])/.test(value) && value.length <= 500 && URL.canParse(value, 'http://localhost') && new URL(value, 'http://localhost').host === 'localhost';

/** The file in a folder, or null when there is none. */
function fileIn(folder) {
  const at = path.join(folder, FILE);
  const stat = lstatSync(at, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > 100_000) throw new Refused(`${FILE} has to be an ordinary file of at most 100 KB.`);
  return readScreens(readFileSync(at, 'utf8'));
}

// --- The app ---

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer().once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

/** Whether a server answers there, whatever it says. Nothing it sends is kept. */
const answers = (address, ms) => new Promise((resolve) => {
  const { protocol, hostname, port, host } = new URL(address);
  const name = hostname.endsWith('.localhost') ? 'localhost' : hostname.replace(/^\[|\]$/g, ''); // not every system knows the longer ones
  const asked = (protocol === 'https:' ? requestSafely : request)({ hostname: name, port: port || (protocol === 'https:' ? 443 : 80), path: '/', headers: { host }, timeout: ms, rejectUnauthorized: false }, (reply) => { reply.destroy(); resolve(true); });
  asked.on('timeout', () => asked.destroy());
  asked.on('error', () => resolve(false));
  asked.end();
});

const nothingAt = (address) => `Nothing answers at ${address}. Start the app first, or put the command that does in ${FILE}, as "start".`;

/** Starts the app in a folder, and gives its address once it answers. `keep` stops it again. */
async function startApp({ start, url }, folder, keep, { env, safe, say }) {
  const free = /\{port\}/.test(url);
  const own = free ? await freePort() : Number(new URL(url).port || (url.startsWith('https:') ? 443 : 80));
  const address = url.replaceAll('{port}', own);
  if (start === undefined) {
    if (await answers(address, 10_000)) return address;
    throw new Refused(nothingAt(address));
  }
  // It could be this app from another folder, with other code in it, and nobody would notice.
  if (await answers(address, 3_000)) throw new Refused(`Something answers at ${address} already, and it may be another copy of this app. Write "url": "http://localhost:{port}" in ${FILE}, so each start gets a port of its own. To look at the one that runs: look ${address}/`);
  if (free) keep.port(own);
  const child = spawn(start.replaceAll('{port}', own), { cwd: folder, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, ...keep.mark(), PORT: String(own), BROWSER: 'none' } }); // the last one keeps some from opening a window
  keep.process(child);
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (part) => { said = (said + part).slice(-20_000); });
  let ended = null;
  child.once('error', (error) => { ended = `couldn't start: ${error.message}`; });
  child.once('exit', (code, signal) => { ended = `ended with ${signal ?? `exit code ${code}`} before it answered at ${address}. It has to go on running`; });
  // All of it is made safe first: the last lines alone could hold a key without the line that says it's one.
  const words = () => clean(safe(said, 20_000).split('\n').slice(-15).join('\n') || '(nothing)', 3_000, true).replace(/^/gm, '    | ');
  const other = start.includes('{port}') ? '' : `. Does it listen on another port? It gets ${own} in PORT. If it doesn't read that, write {port} in "start", such as "npx vite --port {port} --strictPort"`;
  let soon = Date.now() + Math.min(10_000, READY / 2);
  for (const end = Date.now() + READY; !ended; ) {
    const there = await answers(address, 15_000);
    keep.look(); // also while it starts: what starts a server can end before the server answers
    if (there) return address;
    if (Date.now() >= soon) {
      soon = Infinity;
      say(`Still waiting for the app to answer at ${address}, for ${Math.round(READY / 1000)} seconds at most …`);
    }
    if (Date.now() >= end) ended = `runs, and nothing answers at ${address} after ${Math.round(READY / 1000)} seconds${other}`;
    else await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await new Promise((resolve) => setTimeout(resolve, 100)); // its last words may still be on their way
  // It may have put a server in the background, which is known by its port once it listens.
  for (let n = 0; free && child.exitCode === 0 && n < 20 && !(await answers(address, 1_000)); n += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  throw new Refused(`The app's start command ${ended}. What it said last:\n${words()}`);
}

/** Why there is no page, for `none` of a tab. */
const noPage = ({ at, why }) => (why === 'net::ERR_CONNECTION_REFUSED' ? `Nothing answers at ${at} any more. The app may have stopped.`
  : `There is no page at ${at}: ${/EMPTY_RESPONSE|CONNECTION_(?:RESET|CLOSED)/.test(why) ? 'it closed the connection without an answer' : /INVALID_HTTP/.test(why) ? 'what answers there is no web server' : "the browser couldn't open it"} (${why}).`);

/** Opens one screen and does its steps. Gives why it isn't what it should be, or null. */
async function visit(tab, address, { path: where, steps, expect }, { did } = {}) {
  const unsure = []; // what could have been something else
  try {
    await tab.go(new URL(where, address).href);
    const first = tab.status; // what a step leads to has its own `expect`
    for (const step of steps) {
      const note = await tab.step(step);
      if (did) did(step, note);
      else if (note) unsure.push(note);
    }
    const none = await tab.none();
    if (none) return noPage(none);
    if (expect !== undefined) await tab.shows(expect);
    else if (Math.max(first, tab.status) >= 400) return `The server answered with ${tab.status >= 400 ? tab.status : first}.`;
    return null;
  } catch (error) {
    if (!(error instanceof Refused || error instanceof BoardError)) throw error;
    return [error.message, ...unsure.map((note) => `Before that, ${note}.`)].join(' ');
  }
}

// --- The commands ---

const onlyHere = () => {
  if (process.platform === 'win32') throw new BoardError("This opens a browser, and that only works on a Mac or Linux so far. On Windows, look at the app yourself and say what you saw.");
};

const KEY = '(lines are left out: they look like they hold a private key)';
const BEGIN = '-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?:[A-Z ]{0,20}-----)?';
const END = '-----END [A-Z ]{0,40}PRIVATE KEY[A-Z ]{0,20}-----';
const [WHOLE, FIRST, LAST] = [`${BEGIN}[^]*?${END}`, `^(.*?)${BEGIN}(.*)$`, `^(.*)${END}(.*)$`].map((form) => new RegExp(form, form.startsWith('^') ? '' : 'g'));
const SPACE = /\s+|\\[nr]/; // a line break can be written out
const LONG = /[A-Za-z0-9+/=]{40}/;
/** Whether a line can be one of a key's: a long run of what those are written in, or a short one that is no word and no number. */
function ofKey(line) {
  const bare = line.replace(/^[^\w+/=]+|[^\w+/=]+$/g, '');
  return !bare || LONG.test(bare) || /^(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset):/.test(bare) || (/^[A-Za-z0-9+/=]+$/.test(bare) && !/^(?:[A-Z]?[a-z]{0,18}|[A-Z]{0,19}|\d{0,19})$/.test(bare));
}
/**
 * The text without a whole private key, and without the lines of one that has no start or no end: those look like
 * nothing by themselves. Words that only stand near such a line stay. `open` goes with things that come one after the other:
 * `key` while the lines of one go on, and `began` once there was a start, as something else can stand between its lines.
 */
export function withoutKeys(text, open = {}) {
  const out = [];
  const put = (line) => { if (line !== KEY || out.at(-1) !== KEY) out.push(line); };
  for (const line of text.replace(WHOLE, KEY).split('\n')) {
    const [last, before, behind] = LAST.exec(line) ?? [];
    const [first, ahead, rest] = FIRST.exec(line) ?? [];
    if (last) {
      open.key = false;
      const words = before.split(SPACE);
      while (words.length && ofKey(words.at(-1))) words.pop();
      if (!words.length) while (out.length && ofKey(out.at(-1))) out.pop();
      put([...words, KEY, behind.trim()].filter(Boolean).join(' '));
    } else if (first) {
      const words = rest.split(SPACE);
      while (words.length && ofKey(words[0])) words.shift();
      Object.assign(open, { key: !words.length, began: true });
      put([ahead.trim(), KEY, ...words].filter(Boolean).join(' '));
    } else if ((open.key && ofKey(line)) || (open.began && LONG.test(line))) put(KEY);
    else {
      open.key = false;
      put(line);
    }
  }
  return out.join('\n');
}

/** What every command here needs: words made safe to show, and an environment without keys. */
function prepare(wanted, { say, secrets }, starts = true) {
  onlyHere();
  const { env, held } = guarded(wanted);
  if (starts && held.length) say(`This runs the project's own start command, without these from your environment: ${held.join(', ')}. To pass one on: --env <name>`);
  /** What an app says can hold a key from a file it reads, and an agent keeps what it reads. */
  // It's cut only at the end: half a key looks like none.
  const safe = (text, max = 2_000, open = {}) => clean(withoutKeys(clean(text, 100_000, true), open).split('\n').map((line) => { const what = findSecret(line, secrets); return what ? `(a line is left out: it looks like it holds ${what})` : line; }).join('\n'), max, true);
  return { env, safe, say };
}
const few = (list, max, more = (n) => `and ${n} more`) => [...list.slice(0, max), ...(list.length > max ? [more(list.length - max)] : [])];

/** What went wrong in a page, a line for each kind. */
function troubles(seen) {
  const list = (items) => few(items, 10).map((one) => `\n    | ${one}`).join('');
  const blocked = [...seen.blocked];
  return [
    seen.errors.length ? `Errors in its console:${list(seen.errors.map(short))}` : 'No errors in its console.',
    seen.failed.length ? `Requests that failed:${list(seen.failed)}` : 'No request failed.',
    ...(blocked.length ? [`Kept from leaving this computer:${list(blocked.map(([host, count]) => `${host}${count > 1 ? `, ${count} times` : ''}`))}\n  If the page needs one of these to look right, name it in ${FILE}: "allow": ["…"]`] : []),
    ...(seen.said.length ? [`Also:${list(seen.said)}`] : []),
  ];
}

/** `screens`: how to write the file, or whether each screen in it works. */
export async function screens({ log }, { env: wanted = [] }, deps) {
  const { say, tell, tool } = deps;
  const file = fileIn(log.root);
  if (!file) return say(howTo(tool));
  const app = prepare(wanted, deps, file.start !== undefined);
  let dir = null;
  const lines = await safely(async (keep) => {
    const address = await startApp(file, log.root, keep, app);
    const browser = await startBrowser(log.config('agentboard.browser'), keep, { allow: file.allow, safe: app.safe });
    const out = [];
    for (const screen of file.screens) {
      const tab = await openTab(browser);
      const why = await visit(tab, address, screen);
      const more = [tab.seen.errors.length && `${tab.seen.errors.length} in its console`, tab.seen.failed.length && `${tab.seen.failed.length} failed requests`].filter(Boolean);
      let line = `${why ? 'needs' : 'ok   '} ${screen.name}${why ? `: ${clean(app.safe(why))}` : ''}${more.length ? ` (also look at its errors: ${more.join(', ')})` : ''}`;
      if (!why && screen.expect === undefined) line += '. It has no "expect", so this only says that it opened';
      if (why) {
        process.exitCode = 1;
        const picture = await tab.picture().catch(() => null);
        if (picture) {
          const at = path.join(dir ??= newFolder(log), `${screen.name}-${WIDE}.png`);
          writeFileSync(at, picture.png, { mode: 0o600 });
          line += `\n      how it looked then: ${at}`;
        }
      }
      out.push(line);
      await tab.close();
    }
    return out;
  });
  tell(lines.join('\n'));
  if (process.exitCode) say(`\nOne screen in full, with what can be clicked there: ${tool} look <name>`);
}

/** `look`: one place, in words and in two pictures. */
export async function look({ log }, { where = '/' }, { do: more = [], env: wanted = [] }, deps) {
  const { say, tell, tool } = deps;
  const steps = more.map(stepOf);
  const wrong = steps.find((one) => typeof one === 'string');
  if (wrong) throw new Refused(`--do: ${wrong}.`);
  const whole = /^https?:\/\//i.test(where) && URL.canParse(where) ? new URL(where) : null;
  if (whole && !isHere(whole)) throw new Refused('This only opens addresses on this computer, such as http://localhost:3000/login.');
  const file = fileIn(log.root);
  if (!file && !whole) throw new Refused(`There is no ${FILE} here yet, so this can't know how to start the app. How to write it: ${tool} screens\nDoes the app run already? Then give its whole address: ${tool} look http://localhost:3000/`);
  const known = whole ? { path: `${whole.pathname}${whole.search}${whole.hash}`, steps: [] } : isPath(where) ? { path: where, steps: [] } : file.screens.find(({ name }) => name === where);
  if (!known) throw new Refused(`${FILE} has no screen called ${quote(where)}. It has: ${file.screens.map(({ name }) => name).join(', ')}. A path starts with a /.`);
  const app = prepare(wanted, deps, !whole && file.start !== undefined);
  const dir = newFolder(log);
  const lines = await safely(async (keep) => {
    const address = whole ? whole.origin : await startApp(file, log.root, keep, app);
    const browser = await startBrowser(log.config('agentboard.browser'), keep, { allow: file?.allow, safe: app.safe });
    const tab = await openTab(browser);
    const out = [];
    const why = await visit(tab, address, { ...known, steps: [...known.steps, ...steps] }, { did: (step, note) => out.push(`Did: ${sayStep(step)}${note ? ` (${note})` : ''}`) });
    const none = await tab.none();
    if (none && !none.away) throw new Refused([...out, none.why === 'net::ERR_CONNECTION_REFUSED' && (whole || file.start === undefined) ? nothingAt(none.at) : noPage(none)].join('\n'));
    if (why) {
      process.exitCode = 1;
      out.push(`This went wrong: ${clean(app.safe(why))}${none ? '' : '\nWhat follows is how the page stood then.'}`);
    }
    if (none) return [...out, ...troubles(tab.seen)];
    try {
      const page = await tab.describe();
      const name = known.name ?? (known.path.replace(/[?#].*$/s, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'home');
      const called = (one) => `${one.name ?? `(no name${one.css ? `: ${one.css}` : ''})`} (${one.kind}${one.choices ? `: ${few(one.choices, 8, () => '…').join(', ')}` : ''}${one.to ? `, ${one.to}` : ''}${one.off ? ', turned off' : ''})`;
      const { text } = page;
      out.push(`${page.address}, called ${page.title}, at ${WIDE} wide:\n${block(text.slice(0, 2_500)) || '    | (no words)'}${text.length > 2_500 ? '\n    (and more)' : ''}`);
      out.push(`To click: ${few(page.clicks.map(called), 40).join(', ') || 'nothing'}`, `To type in: ${few(page.types.map(called), 40).join(', ') || 'nothing'}`, ...troubles(tab.seen));
      for (const width of [WIDE, NARROW]) {
        const { png, cut, ...wide } = await tab.picture(width);
        const at = path.join(dir, `${name}-${width}.png`);
        writeFileSync(at, png, { mode: 0o600 });
        out.push(`Picture at ${width} wide: ${at}${widthOf(wide) ? `\n  ${widthOf(wide)}.` : ''}${cut ? '\n  Only the top of this long page is in it.' : ''}`);
      }
    } catch (error) {
      if (!(error instanceof BoardError) || !why) throw error; // or what went wrong first would be lost
      out.push(clean(app.safe(error.message)));
    }
    return out;
  });
  tell(lines.join('\n'));
  if (lines.some((line) => line.startsWith('Picture at'))) say('Open both pictures: words can\'t say whether it looks right.');
}

/** `shots`: every screen at both widths, of a commit and of the code before it, next to each other. */
export async function shots(ctx, { task: id, env: wanted = [] }, deps) {
  const { say, tell, current, tool } = deps;
  const { log } = ctx;
  const commitAt = (name) => { const { ok, out } = log.git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { allow: true }); return ok ? out.trim() : null; };
  let commit;
  if (id === undefined) {
    commit = commitAt('HEAD');
    if (!commit) throw new Refused('There is no commit here yet, so there is nothing to compare.');
    if (log.git(['status', '--porcelain', '--untracked-files=no'], { allow: true }).out.trim()) say("This goes by your last commit. What you changed since isn't in the pictures: commit it first, or use look.");
  } else {
    if (!isTaskId(id)) throw new Refused('--task takes the name of a task, such as web/orders.');
    const found = current(ctx).tasks.get(id);
    if (!found) throw new Refused(`${id} isn't on the board.`);
    if (!found.result?.commit) throw new Refused(`${id} has no result that names a commit, so there is nothing to take pictures of.`);
    commit = commitAt(found.result.commit);
    if (!commit) throw new Refused(`This clone does not have commit ${found.result.commit}. Get it with git fetch ${log.remote}, then try again. If it was not pushed, ask its author to push it first.`);
  }
  const fileAt = (one) => { const { ok, out } = log.git(['cat-file', 'blob', `${one}:${FILE}`], { allow: true }); return ok ? readScreens(out) : null; };
  const file = fileAt(commit);
  if (!file) throw new Refused(`There is no ${FILE} in commit ${commit.slice(0, 10)}, so this can't know how to start the app. How to write one: ${tool} screens`);
  if (file.start === undefined) throw new Refused(`${FILE} has no "start", and this has to start the app twice: once for the code before, and once for the code after.`);
  // On the main branch itself, what came before is the commit before.
  const base = commitAt(codeBefore(log, mainOf(log), commit).base ?? `${commit}^1`);
  let own = null;
  try { own = base && fileAt(base); } catch { /* it was broken then: the one there is now has to do */ }
  const app = prepare(wanted, deps);
  const dir = newFolder(log);

  /** All pictures of one commit, in a clean copy with its own server and its own browser. */
  const take = async (at, { start, url, allow }) => {
    const local = localCheck(log, ctx.me, { id: `shots ${at} ${process.pid}`, commit: at });
    const taken = new Map();
    try {
      const folder = local.copy();
      await safely(async (keep) => {
        keep.dir(path.dirname(folder));
        for (const root of new Set([log.root, log.git(['worktree', 'list', '--porcelain'], { allow: true }).out.split('\n')[0].replace(/^worktree /, '')])) if (await bring(log, root, folder)) break;
        const address = await startApp({ start, url }, folder, keep, app);
        const browser = await startBrowser(log.config('agentboard.browser'), keep, { allow, safe: app.safe });
        for (const screen of file.screens) for (const width of [WIDE, NARROW]) {
          const tab = await openTab(browser, width);
          const why = await visit(tab, address, screen);
          const picture = await tab.picture().catch((error) => { if (!(error instanceof BoardError)) throw error; return { why: error.message }; });
          taken.set(`${screen.name} ${width}`, { ...picture, why: why ?? picture.why ?? null, errors: tab.seen.errors });
          await tab.close();
        }
      });
    } finally {
      local.clear();
      local.unlock();
    }
    return taken;
  };
  say(`Taking ${file.screens.length} ${file.screens.length === 1 ? 'screen' : 'screens'} at ${WIDE} and ${NARROW} wide, of ${commit.slice(0, 10)}${base ? ` and of the code before it, ${base.slice(0, 10)}` : ''} …`);
  const after = await take(commit, file);
  let before = new Map();
  let notBefore = base ? null : 'There is no code before this commit, so there is nothing to compare it with';
  if (base) {
    try {
      before = await take(base, own?.start === undefined ? file : own);
    } catch (error) {
      if (!(error instanceof Refused || error instanceof BoardError)) throw error;
      notBefore = `There are no pictures of the code before: ${error.message}`;
    }
  }
  const rows = file.screens.flatMap(({ name }) => [WIDE, NARROW].map((width) => {
    const [a, b] = [before.get(`${name} ${width}`), after.get(`${name} ${width}`)];
    // Where in a file it happened changes with every edit, and each start has a port of its own.
    const plain = (one) => one.replace(/https?:\/\/\S+:\d+:\d+/g, '').replaceAll(/\blocalhost:\d+/g, 'localhost');
    const known = a?.errors.map(plain) ?? [];
    const fresh = b.errors.filter((one) => !known.includes(plain(one)));
    const why = [b.why && `After: ${clean(app.safe(b.why), 600)}`, a?.why && `Before: ${clean(app.safe(a.why), 600)}`, fresh.length && `${a ? 'New in' : 'In'} its console: ${few(fresh.map((one) => quote(short(one), 450)), 3).join('; ')}`].filter(Boolean).join(' ');
    return { name, width, failed: !!b.why, changed: a?.png && b.png ? difference(a.png, b.png) : null, why: why || null, sideways: b.sideways ?? null, ...(b.small ? { small: b.small } : {}), ...(b.lined ? { lined: true } : {}), ...((b.sideways && a?.sideways) || (b.small && a?.small) ? { asBefore: true } : {}), ...(a?.cut || b.cut ? { cut: true } : {}), png: { before: a?.png ?? null, after: b.png ?? null } };
  })).sort(byChange);
  const title = id === undefined ? `Pictures of ${commit.slice(0, 10)}` : id;
  const kept = keepPictures(dir, { title, commit, before: base?.slice(0, 10) ?? 'nothing', after: commit.slice(0, 10), rows, notes: notBefore ? [notBefore] : [] });
  const same = kept.filter(isSame);
  const said = (one) => [`${one.name} at ${one.width}: ${howMuch(one.changed)}`, ...troublesOf(one), one.before && one.changed !== 0 && `before: ${one.before}`, one.after && `after: ${one.after}`].filter(Boolean).join('\n').replaceAll('\n', '\n    ');
  say(`\nThe pictures are in ${dir}`);
  tell([...(notBefore ? [notBefore] : []), ...kept.filter((one) => !same.includes(one)).map(said), ...(same.length ? [`Looks the same: ${same.map((one) => `${one.name} at ${one.width}`).join(', ')}`] : [])].join('\n'));
  say("\nindex.html there has all of them next to each other. They stay on this computer, for a week. Open what changed, at both widths: a number can't say whether it looks right.");
  if (kept.some((one) => one.failed)) process.exitCode = 1;
}
