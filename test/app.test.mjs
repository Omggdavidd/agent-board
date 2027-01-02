import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installApp, pathFor, removeApp } from '../tool/app.mjs';
import { WINDOWS, bare, exec, team } from './helpers.mjs';

const MAC = process.platform === 'darwin';
const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'agent-board-test-app-')));
after(() => rmSync(base, { recursive: true, force: true }));
const SERVER = fileURLToPath(new URL('../tool/app-server.mjs', import.meta.url));
const gone = async (pid) => { for (let i = 0; i < 60; i += 1) { try { process.kill(pid, 0); } catch { return true; } await new Promise((done) => setTimeout(done, 50)); } return false; };

/** As the app starts it: a line in, a line out. */
async function run(home) {
  const child = spawn(process.execPath, [SERVER, home], { env: { ...bare, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'conf') }, stdio: ['pipe', 'pipe', 'inherit'] });
  const told = [];
  let wake = () => {};
  let text = '';
  child.stdout.on('data', (part) => { text += part; const lines = text.split('\n'); text = lines.pop(); told.push(...lines.map((line) => JSON.parse(line))); wake(); });
  const wait = async (want) => { for (;;) { const at = told.findIndex(want); if (at >= 0) return told.splice(0, at + 1).at(-1); await new Promise((done) => { wake = done; }); } };
  return { child, wait, url: (await wait((one) => one.ready)).ready };
}

describe('the app', () => {
  it('builds a Mac app with its own copy of the tool, and takes it out again', { skip: !MAC && 'only a Mac has those' }, () => {
    const folder = path.join(base, 'Applications');
    for (const [name, old] of [['.agent-board-Ab12Cd', true], ['.agent-board-Ef34Gh', false], ['.agent-board-mine', true]]) {
      mkdirSync(path.join(folder, name), { recursive: true });
      if (old) utimesSync(path.join(folder, name), new Date(0), new Date(0));
    }
    const first = installApp({ folder });
    assert.deepEqual(readdirSync(folder), ['.agent-board-Ef34Gh', '.agent-board-mine', 'Agent Board.app'], 'only what an old broken-off install left is tidied away');
    for (const name of ['.agent-board-Ef34Gh', '.agent-board-mine']) rmSync(path.join(folder, name), { recursive: true });
    assert.equal(first.had, false);
    const inside = path.join(first.to, 'Contents');
    for (const one of ['MacOS/Agent Board', 'Resources/board.icns', 'Resources/tool/app-server.mjs', 'Resources/tool/projects.mjs']) assert.ok(existsSync(path.join(inside, one)), one);
    assert.equal(spawnSync('/usr/bin/plutil', ['-lint', path.join(inside, 'Info.plist')]).status, 0);
    assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--strict', first.to]).status, 0);
    assert.equal(installApp({ folder }).had, true, 'again, over the one that was there');
    assert.deepEqual(readdirSync(folder), ['Agent Board.app'], 'nothing is left beside it');
    assert.equal(removeApp({ folder }), first.to);
    assert.equal(removeApp({ folder }), null);
  });

  it("leaves another app of that name alone, and what was there when it can't be built", { skip: !MAC && 'only a Mac has those' }, () => {
    const folder = path.join(base, 'Other');
    const other = path.join(folder, 'Agent Board.app', 'Contents');
    mkdirSync(other, { recursive: true });
    writeFileSync(path.join(other, 'Info.plist'), '<string>com.example.other</string>');
    assert.throws(() => installApp({ folder }), /another app/);
    assert.throws(() => removeApp({ folder }), /isn't this one/);
    rmSync(path.dirname(other), { recursive: true });
    const { to } = installApp({ folder });
    const before = readFileSync(path.join(to, 'Contents', 'Info.plist'), 'utf8');
    assert.throws(() => installApp({ folder, source: 'this is no program' }), /could not be built/);
    assert.equal(readFileSync(path.join(to, 'Contents', 'Info.plist'), 'utf8'), before);
    assert.deepEqual(readdirSync(folder), ['Agent Board.app']);
  });

  it('says what to do on a computer that is no Mac', { skip: MAC && 'this is one' }, async () => {
    const { code, err } = await exec(base, ['app']);
    assert.equal(code, 2);
    assert.match(err, /page --all/);
  });

  it('looks for git and the agents where this terminal does, and not in what only this session has', { skip: WINDOWS && 'only on a Mac is there an app' }, () => {
    const lasting = path.dirname(process.execPath);
    const found = pathFor({ PATH: [lasting, tmpdir(), path.join(base), '/no/such/folder', 'bin', lasting].join(':') }).split(':');
    assert.equal(found.filter((one) => one === lasting).length, 1);
    assert.ok(found.includes('/usr/bin'));
    for (const one of [tmpdir(), base, '/no/such/folder', 'bin']) assert.ok(!found.includes(one), one);
  });

  it('runs every project on one page, says that it is the app, and ends with the app', { skip: WINDOWS && 'only on a Mac is there an app' }, async () => {
    const home = path.join(base, 'home');
    mkdirSync(home);
    const { clones: [alex] } = await team();
    cpSync(alex, path.join(home, 'shop'), { recursive: true });
    const { child, url, wait } = await run(home);
    try {
      assert.match(await (await fetch(url)).text(), /<body data-app class="everything">/);
      const one = await (await fetch(`${url}/board.json`)).json();
      assert.equal(one.projects.length, 1);
      assert.match(await (await fetch(`${url}/p/${one.projects[0].key}/`)).text(), /<body data-app[ >]/);
      child.stdin.write('phone\n');
      assert.equal((await wait((said) => said.phone)).phone.on, false);
      for (const address of ['/phone', '/phone/on', '/?phone on', '/join']) assert.ok((await fetch(url + address, { method: 'POST' })).status >= 400);
      child.stdin.write('phone\nsomething else\nphone remove ../../x\nphone\n');
      assert.equal((await wait((said) => said.phone)).phone.on, false);
    } finally {
      child.stdin.end(); // as when the app quits, or falls over
    }
    assert.ok(await gone(child.pid));
    await assert.rejects(fetch(url));
  });
});
