// The same page on someone's own phone, straight from their computer. It is off until they turn it on in the app, it can
// only look, and every phone has a key of its own that can be taken away. Nothing goes through anyone else.
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, hostname, networkInterfaces } from 'node:os';
import path from 'node:path';
import { homeAsset } from './home.mjs';
import { HEAD } from './page.mjs';

const PORT = 47_780; // the same one every time, or the icon on the phone leads nowhere
const TRY = 20;
const FOR = 5 * 60_000; // how long a code works
const WRONG = 10; // and how many wrong ones end it
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // none that look alike
const COOKIE = 'agent-board-phone';
const YEAR = 365 * 86_400;
const MOST = 20;
const EACH = 20; // lines at once from one device

const hash = (text) => createHash('sha256').update(text).digest('hex');
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const fileOf = (home = homedir()) => path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agent-board', 'phones.json');
const run = (command, args) => new Promise((done) => execFile(command, args, { timeout: 3_000 }, (error, out) => done(error ? '' : out)));

/**
 * A home's or an office's own network, or Tailscale. An address the whole internet can reach is never one of them, and
 * neither is another VPN: Tailscale is known by the second address that only it gives (`beside`).
 */
export function kindOf(address, name = '', beside = []) {
  const [a, b] = address.split('.').map(Number);
  if (a === 100 && b >= 64 && b < 128) return /^(?:utun|tailscale)/i.test(name) && beside.some((one) => one.toLowerCase().startsWith('fd7a:115c:a1e0:')) ? 'tailscale' : null;
  if (!/^(?:en|eth|wl)/.test(name)) return null;
  return a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) ? 'wifi' : null;
}
const here = () => Object.entries(networkInterfaces()).flatMap(([name, all]) => all.filter((one) => one.family === 'IPv4' && !one.internal).map(({ address }) => ({ name, address, kind: kindOf(address, name, all.map((one) => one.address)) }))).filter((one) => one.kind);

/** Which network this is, by the box it goes through: names and addresses are the same in many places. Null if unknown. */
async function placeOf({ name }) {
  const gateway = /gateway: ([\d.]+)/.exec(await run('/sbin/route', ['-n', 'get', '-ifscope', name, 'default']))?.[1];
  const box = gateway && / at ([0-9a-f:]{11,17}) /.exec(await run('/usr/sbin/arp', ['-n', gateway]))?.[1];
  return box ? hash(`${gateway} ${box}`).slice(0, 24) : null;
}
const nameHere = async () => (await run('/usr/sbin/scutil', ['--get', 'LocalHostName'])).trim() || hostname().replace(/\..*$/, '');

const device = (agent = '') => (/iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android phone' : 'Browser');

const JOIN = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="apple-mobile-web-app-title" content="Agent board"><title>Agent board</title><link rel="stylesheet" href="/home.css"></head>
<body class="everything"><main id="main"><header><h1>Connect this phone</h1><p class="sub">In the app on your Mac, click Phone. Then type the code you see there.</p></header>
<form id="join"><input id="code" type="text" aria-label="The code from your Mac" placeholder="ABCD-EFGH" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12"><button class="btn main">Connect</button></form>
<p class="mute" id="said" role="status"></p></main><script type="module" src="/join.mjs"></script></body></html>`;
const JOIN_CODE = `const code = document.querySelector('#code'), said = document.querySelector('#said');
code.value = location.hash.slice(1).replace(/^(.{4})(.{4})$/, '$1-$2');
if (code.value) document.querySelector('.sub').textContent = 'The code is filled in. Press Connect.'; else code.focus();
history.replaceState(null, '', location.pathname);
document.querySelector('#join').addEventListener('submit', async (event) => {
  event.preventDefault();
  said.textContent = 'Connecting…';
  try {
    const got = await fetch('/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.value }) });
    if (got.ok) location.replace('/'); else said.textContent = await got.text();
  } catch { said.textContent = 'Your Mac does not answer. Is it awake, and the app open?'; }
});`;

/**
 * answer(address) gives [status, type, body], as for the page on the computer itself. `changed` is called with how things
 * stand whenever that changes. The rest is for tests.
 */
export async function phones({ answer, changed = () => {}, file = fileOf(), port = PORT, nets = here, place = placeOf, name, every = 10_000, now = Date.now, clock = () => performance.now() }) {
  const called = name ?? (await nameHere());
  const kept = { on: false, port, places: [], phones: [] };
  try {
    const was = JSON.parse(readFileSync(file, 'utf8'));
    const list = (all) => (Array.isArray(all) ? all : []);
    kept.phones = list(was.phones).filter((one) => [one?.id, one?.name, one?.key].every((text) => typeof text === 'string')).map(({ id, name: title, key, at, seen }) => ({ id, name: title, key, at: +at || 0, seen: +seen || 0 }));
    kept.places = list(was.places).filter((one) => typeof one === 'string');
    if (Number.isInteger(was.port) && was.port >= 1024 && was.port <= 65_535) kept.port = was.port;
    kept.on = was.on === true && !!kept.phones.length; // without one, the app was quit while the first code was shown
  } catch { /* never used yet, or nothing that can be read */ }
  let unsaved = false; // tried again at every look
  const save = () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(kept), { mode: 0o600 });
      renameSync(temp, file);
      unsaved = false;
    } catch { unsaved = true; }
  };
  const open = new Map(); // address → its server
  const places = new Map(); // address → { id, missed }
  let code = null; // { text, until, ends, wrong }
  let problem = null;
  let ended = false;
  let busy = Promise.resolve();

  // By two clocks: one can be set back, and the other stands still while the computer sleeps.
  const live = () => (code && now() < code.until && clock() < code.ends && code.wrong < WRONG ? code : null);
  const status = () => {
    const all = [...open.keys()].map((address) => ({ address, kind: nets().find((one) => one.address === address)?.kind }));
    const wifi = all.find((one) => one.kind === 'wifi');
    const tail = all.find((one) => one.kind === 'tailscale');
    const at = (host) => `http://${host}:${kept.port}`;
    return {
      on: kept.on, problem: unsaved ? 'This could not be saved on your Mac. Until it is, a phone you removed can come back after a restart.' : problem,
      address: wifi ? at(`${called}.local`) : tail ? at(tail.address) : null,
      other: wifi ? at(wifi.address) : null,
      tailscale: tail ? at(tail.address) : null,
      away: kept.on && !wifi && nets().some((one) => one.kind === 'wifi'), // on a network it doesn't know
      code: live() ? { text: code.text.replace(/^(.{4})/, '$1-'), until: code.until } : null,
      phones: kept.phones.map(({ id, name: title, at: since, seen }) => ({ id, name: title, at: since, seen })),
    };
  };
  const tell = () => { if (!ended) changed(status()); };

  const keyOf = (request) => new RegExp(`(?:^|; )${COOKIE}=([\\w-]{43})(?:;|$)`).exec(request.headers.cookie ?? '')?.[1];
  const phoneOf = (request) => {
    const key = keyOf(request);
    const known = key && kept.phones.find((one) => same(one.key, hash(key)));
    if (known && now() - known.seen > 60_000) { known.seen = now(); save(); tell(); }
    return known ?? null;
  };
  const body = (request) => new Promise((done) => {
    let text = '';
    request.on('data', (part) => { text += part; if (text.length > 200) { done(''); request.destroy(); } });
    request.on('end', () => done(text));
    request.on('error', () => done(''));
  });
  const join = async (request, send) => {
    if (request.headers.origin !== `http://${request.headers.host}` || request.headers['content-type'] !== 'application/json') return send(403, 'text/plain', 'Open this page by its own address.');
    let typed = '';
    try { typed = String(JSON.parse(await body(request)).code).toUpperCase().replace(/[^A-Z0-9]/g, ''); } catch { /* counts as a wrong one */ }
    if (!live()) return send(410, 'text/plain', 'There is no code right now, or it ran out. Get a new one on your Mac.');
    if (!same(typed.padEnd(8).slice(0, 12), code.text)) {
      code.wrong += 1;
      if (!live()) tell();
      return send(403, 'text/plain', live() ? 'That is not the code. Look at your Mac and try again.' : 'Too many wrong codes. Get a new one on your Mac.');
    }
    code = null;
    const key = randomBytes(32).toString('base64url');
    const kind = device(request.headers['user-agent']);
    const taken = kept.phones.map((one) => one.name);
    let title = kind;
    for (let i = 2; taken.includes(title); i += 1) title = `${kind} ${i}`;
    kept.phones = [...kept.phones, { id: randomBytes(6).toString('hex'), name: title, key: hash(key), at: now(), seen: now() }].slice(-MOST);
    const id = places.get(request.socket.localAddress?.replace(/^::ffff:/, ''))?.id;
    if (id && !kept.places.includes(id)) kept.places.push(id);
    save();
    void sync();
    return send(200, 'text/plain', 'Connected.', { 'set-cookie': `${COOKIE}=${key}; Path=/; Max-Age=${YEAR}; HttpOnly; SameSite=Strict` });
  };

  const handle = (address) => async (request, response) => {
    const send = (code_, type, text, more = {}) => { if (!response.headersSent) response.writeHead(code_, { ...HEAD, ...more, 'content-type': `${type}; charset=utf-8` }).end(text); };
    // Another website could point its own name at this address. Only our own names count.
    if (![`${address}:${kept.port}`, `${called}.local:${kept.port}`.toLowerCase()].includes(request.headers.host?.toLowerCase())) return send(403, 'text/plain', 'Open this page by its own address.');
    try {
      if (request.method === 'POST' && request.url === '/join') return await join(request, send);
      if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.');
      if (request.url === '/join.mjs') return send(200, 'text/javascript', JOIN_CODE);
      if (request.url === '/home.css') return send(200, ...homeAsset('/home.css'));
      if (request.url === '/join') return send(200, 'text/html', JOIN);
      if (!phoneOf(request)) return /text\/html/.test(request.headers.accept ?? '') ? send(401, 'text/html', JOIN) : send(401, 'text/plain', 'This phone is not connected.');
      const [status_, type, text] = (await answer(request.url)) ?? [404, 'text/plain', 'Not here.'];
      return send(status_, type, type === 'text/html' ? String(text).replace(/<body(?: data-app)?(?: data-phone="on")?/, '<body data-phone="here"') : text);
    } catch {
      return send(500, 'text/plain', 'Something went wrong here.');
    }
  };
  const start = (address) => new Promise((done) => {
    const server = createServer({ connectionsCheckingInterval: 2_000 }, handle(address));
    // One device can't keep the others out by holding on to every line.
    const lines = new Map();
    server.maxConnections = 200;
    server.headersTimeout = 5_000;
    server.setTimeout(30_000);
    server.on('connection', (socket) => {
      const from = socket.remoteAddress;
      const held = (lines.get(from) ?? 0) + 1;
      if (held > EACH) return socket.destroy();
      lines.set(from, held);
      socket.once('close', () => { if (lines.get(from) > 1) lines.set(from, lines.get(from) - 1); else lines.delete(from); });
    });
    server.once('error', (error) => done(error.code));
    server.listen(kept.port, address, () => { open.set(address, server); done(null); });
  });
  const stop = (address) => { const server = open.get(address); open.delete(address); server?.close(); server?.closeAllConnections(); };

  const stopAll = () => { for (const address of [...open.keys()]) stop(address); };

  /** Opens and closes what should be open now: on Tailscale always, and on a Wi-Fi only where a phone was connected before, or while a code is shown. */
  async function look() {
    if (ended) return;
    if (kept.on && !kept.phones.length && !live()) { kept.on = false; save(); } // nobody took the code
    if (unsaved) save();
    const all = kept.on ? nets() : [];
    for (const address of open.keys()) if (!all.some((one) => one.address === address)) stop(address);
    const wanted = [];
    for (const one of all) {
      if (one.kind === 'wifi') {
        // Asked every time: another network can give the very same address. Not knowing for a moment is no other network.
        const id = await place(one);
        const was = places.get(one.address);
        places.set(one.address, id || !was?.id || was.missed >= 2 ? { id, missed: 0 } : { id: was.id, missed: was.missed + 1 });
      }
      if (one.kind === 'tailscale' || live() || kept.places.includes(places.get(one.address)?.id)) wanted.push(one.address);
      else stop(one.address);
    }
    for (let i = 0; i < TRY; i += 1) {
      let failed = null;
      for (const address of wanted) if (kept.on && !ended && !open.has(address)) failed = (await start(address)) ?? failed;
      problem = failed ? (failed === 'EADDRINUSE' ? 'Another program uses the address of the phone view. Quit that one first.' : 'The phone view could not be opened on this network.') : null;
      // Its address may still change as long as no phone knows it, and then on every network at once.
      if (failed !== 'EADDRINUSE' || kept.phones.length || kept.port >= 65_535) break;
      stopAll();
      kept.port += 1;
      save();
    }
    if (!kept.on || ended) stopAll();
  }
  let said = '';
  const sync = () => (busy = busy.then(look, look).then(() => { const is = JSON.stringify(status()); if (is !== said) { said = is; tell(); } }));
  const timer = setInterval(sync, every).unref();
  const fresh = () => { code = { text: Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(''), until: now() + FOR, ends: clock() + FOR, wrong: 0 }; };
  if (kept.on) void sync();

  return {
    status,
    get on() { return kept.on; },
    /** Turns it on if it wasn't, and shows a new code. */
    async connect() {
      kept.on = true;
      fresh();
      save();
      await sync();
      tell();
    },
    /** No code any more. And when no phone took it, there is nothing to stay open for. */
    async hide() { code = null; await sync(); tell(); },
    // What is open closes first, whatever else goes wrong or takes its time.
    async off() { kept.on = false; code = null; stopAll(); save(); tell(); await sync(); },
    async remove(id) {
      kept.phones = kept.phones.filter((one) => one.id !== id);
      for (const server of open.values()) server.closeAllConnections();
      save();
      tell();
      await sync();
    },
    close() { ended = true; clearInterval(timer); stopAll(); },
  };
}
