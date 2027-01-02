import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { kindOf, phones } from '../tool/phone.mjs';
import { WINDOWS } from './helpers.mjs';

const base = mkdtempSync(path.join(tmpdir(), 'agent-board-test-phone-'));
const open = new Set();
after(() => { for (const one of open) one.close(); rmSync(base, { recursive: true, force: true }); });
let count = 0;
const free = () => 49_200 + ((process.pid * 7) % 9_000) + (count += 25);
const SECRET = 'what the board says';
/** The phone view on a network that only this test has. */
async function start({ file = path.join(base, `${(count += 1)}`, 'phones.json'), ...more } = {}) {
  const at = { address: '127.0.0.1', kind: 'wifi', name: 'en0' };
  const is = { nets: [at], place: 'home', now: Date.now(), told: [] };
  const phone = await phones({ answer: (url) => [200, url === '/' ? 'text/html' : 'application/json', url === '/' ? `<body data-app class="x">${SECRET}</body>` : JSON.stringify({ url, SECRET })], file, port: free(), nets: () => is.nets, place: async () => is.place, name: 'Mac', every: 3_600_000, now: () => is.now, changed: (how) => is.told.push(how), ...more });
  open.add(phone);
  return { phone, is, file, at: () => phone.status().other, code: () => phone.status().code?.text };
}
/** As a phone asks: fetch sets a Host of its own, and keeps what it's told about cookies to itself. */
const ask = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((done) => {
  const call = request(url, { method, headers }, (got) => { let text = ''; got.on('data', (part) => { text += part; }); got.on('end', () => done({ status: got.statusCode, headers: got.headers, text })); });
  call.on('error', (error) => done({ status: error.code, text: '' }));
  call.end(body);
});
const join = (at, code, headers = {}) => ask(`${at}/join`, { method: 'POST', body: JSON.stringify({ code }), headers: { origin: at, 'content-type': 'application/json', 'user-agent': 'iPhone', ...headers } });
const cookieOf = (got) => got.headers['set-cookie'][0].split(';')[0];

describe('the phone view', () => {
  it('is off, with nothing open, until someone turns it on', async () => {
    const { phone, file } = await start();
    assert.deepEqual([phone.status().on, phone.status().address, existsSync(file)], [false, null, false]);
  });

  it('shows nothing of a board to who is not connected, at any address', async () => {
    const { phone, at } = await start();
    await phone.connect();
    for (const url of ['/', '/board.json', '/last.json', '/p/shop/', '/p/shop/home.json', '/p/shop/shots/x.png', '/limits.json', '/me', '/home-browser.mjs', '/join/../board.json', '//board.json']) {
      for (const headers of [{}, { accept: 'text/html' }, { cookie: 'agent-board-phone=' }, { cookie: `agent-board-phone=${'A'.repeat(43)}` }]) {
        const got = await ask(at() + url, { headers });
        assert.equal(got.status, 401, url);
        assert.ok(!got.text.includes(SECRET), url);
      }
    }
    for (const url of ['/join', '/join.mjs', '/home.css']) assert.equal((await ask(at() + url)).status, 200);
  });

  it('connects with the code, once, and then shows the page as on the computer', async () => {
    const { phone, is, file, at, code } = await start();
    await phone.connect();
    const first = code();
    assert.match(first, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    const got = await join(at(), ` ${first.toLowerCase()} `);
    assert.equal(got.status, 200);
    assert.match(got.headers['set-cookie'][0], /HttpOnly; SameSite=Strict$/);
    const cookie = cookieOf(got);
    const page = await ask(`${at()}/`, { headers: { cookie } });
    assert.ok(page.text.includes(SECRET) && page.text.includes('<body data-phone="here" class="x">'), page.text);
    assert.equal(JSON.parse((await ask(`${at()}/board.json`, { headers: { cookie: `a=b; ${cookie}` } })).text).url, '/board.json');
    assert.equal((await join(at(), first)).status, 410, 'a code that was used');
    assert.deepEqual(is.told.at(-1).phones.map((one) => one.name), ['iPhone']);
    const kept = readFileSync(file, 'utf8');
    assert.ok(!kept.includes(cookie.split('=')[1]), 'its key is not written down, only what it is known by');
    if (!WINDOWS) assert.equal(statSync(file).mode & 0o777, 0o600);
    await phone.connect();
    await join(at(), code());
    assert.deepEqual(phone.status().phones.map((one) => one.name), ['iPhone', 'iPhone 2']);
  });

  it('ends a code after five minutes, and after ten wrong ones', async () => {
    const { phone, is, at, code } = await start();
    await phone.connect();
    const old = code();
    is.now += 5 * 60_000 + 1;
    assert.equal((await join(at(), old)).status, 410);
    await phone.connect();
    const right = code();
    for (let i = 0; i < 10; i += 1) assert.equal((await join(at(), i % 2 ? 'AAAA-AAAA' : '')).status, 403);
    assert.equal((await join(at(), right)).status, 410);
    assert.equal(phone.status().code, null);
  });

  it('puts a phone out at once when it is removed, and closes when it is turned off', async () => {
    const { phone, at, code } = await start();
    const cookies = [];
    for (let i = 0; i < 2; i += 1) { await phone.connect(); cookies.push(cookieOf(await join(at(), code()))); }
    await phone.remove(phone.status().phones[0].id);
    assert.deepEqual(await Promise.all(cookies.map(async (cookie) => (await ask(`${at()}/board.json`, { headers: { cookie } })).status)), [401, 200]);
    const was = at();
    await phone.off();
    assert.equal((await ask(`${was}/`)).status, 'ECONNREFUSED');
    await phone.connect();
    assert.equal((await ask(`${at()}/board.json`, { headers: { cookie: cookies[1] } })).status, 200, 'it is still known when it is on again');
    await phone.remove(phone.status().phones[0].id);
    await phone.hide();
    assert.equal(phone.status().on, false, 'nobody is left to be open for');
  });

  it('is open only on a network where a phone was connected, and opens there by itself after a restart', async () => {
    const { phone, is, file, at, code } = await start();
    await phone.connect();
    await join(at(), code());
    phone.close();
    const settled = async (one) => { await one.hide(); return one.status(); };
    const again = await start({ file });
    assert.ok((await settled(again.phone)).other);
    assert.equal(again.phone.status().other, `http://127.0.0.1:${JSON.parse(readFileSync(file, 'utf8')).port}`, 'the same address as before');
    again.phone.close();
    const away = await start({ file, place: async () => 'a café' });
    const there = await settled(away.phone);
    assert.deepEqual([there.on, there.other, there.away], [true, null, true]);
    away.phone.close();
    const unknown = await start({ file, place: async () => null });
    assert.equal((await settled(unknown.phone)).other, null);
    unknown.phone.close();
    is.nets = [];
  });

  it('answers only to its own names, and lets no other website connect or ask', async () => {
    const { phone, at, code } = await start();
    await phone.connect();
    const port = new URL(at()).port;
    assert.equal((await ask(`${at()}/`, { headers: { host: `evil.example:${port}` } })).status, 403);
    assert.equal((await ask(`${at()}/`, { headers: { host: `mac.local:${port}` } })).status, 401);
    assert.equal((await join(at(), code(), { origin: 'http://evil.example' })).status, 403);
    assert.equal((await join(at(), code(), { 'content-type': 'text/plain' })).status, 403);
    const cookie = cookieOf(await join(at(), code()));
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await ask(`${at()}/board.json`, { method, headers: { cookie } })).status, 405);
    const long = await ask(`${at()}/join`, { method: 'POST', body: 'x'.repeat(100_000), headers: { origin: at(), 'content-type': 'application/json' } });
    assert.notEqual(long.status, 200);
  });

  it('never opens on an address that the whole internet can reach', () => {
    for (const address of ['10.0.0.2', '172.16.3.4', '172.31.0.1', '192.168.1.5']) assert.equal(kindOf(address, 'en0'), 'wifi');
    for (const address of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.1.1', '100.64.0.1', '169.254.3.4', '11.0.0.1']) assert.equal(kindOf(address, 'en0'), null, address);
    assert.equal(kindOf('100.100.1.2', 'utun4'), 'tailscale');
    assert.equal(kindOf('100.128.1.2', 'utun4'), null);
  });

  it('goes on when its file is broken', async () => {
    const file = path.join(base, 'broken.json');
    writeFileSync(file, '{"on":true,"phones":');
    const { phone } = await start({ file });
    assert.equal(phone.status().on, false);
  });
});
