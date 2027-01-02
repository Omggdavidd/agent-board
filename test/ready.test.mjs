import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { replay } from '../tool/rules.mjs';
import { KNOWN, busy, ready } from '../tool/ready.mjs';

const MINUTE = 60_000;
const WORDS = {
  Claude: ['Big tasks that touch many files. Its work came back least often.', 'Two of them on one project use up your plan quickly.'],
  Codex: ['Quick builds, and it finds the most when it checks others.', 'Its own work came back most often.'],
  Grok: ['Small, separate bugs.', 'It sometimes stops halfway, so give it a time limit.'],
  Antigravity: ['A second opinion on finished work.', 'It is slow: about five minutes for a check.'],
};

test('the known apps stay in order, with only the measured words filled in', () => {
  assert.deepEqual(KNOWN.map(({ app }) => app), ['Claude', 'Codex', 'Grok', 'Antigravity', 'Copilot', 'DeepSeek', 'Cursor', 'OpenCode', 'Gemini CLI']);
  assert.deepEqual(KNOWN.map(({ bin }) => bin), ['claude', 'codex', 'grok', 'agy', 'copilot', null, 'cursor-agent', 'opencode', 'gemini']);
  for (const one of KNOWN) {
    assert.equal(one.get.includes('\n'), false, one.app);
    assert.match(one.get, /\.$/, one.app);
    const said = WORDS[one.app];
    assert.deepEqual([one.best, one.watch], said ?? [null, null], one.app);
  }
});

test('an app that is here, one that is missing, and a key that never shows', async () => {
  const secret = ['made', 'up', 'key', '9f3a'].join('-');
  const asked = [];
  const ran = [];
  const has = (bin) => {
    asked.push(bin);
    return bin === 'claude' || bin === 'opencode';
  };
  const run = (bin) => {
    ran.push(bin);
    if (bin === 'claude') return { stdout: `claude 1.2.3\nextra 9.9.9 ${secret}` };
    return { stderr: 'opencode dev' };
  };
  const found = await ready({ has, env: {}, run });
  const row = (app) => found.find((one) => one.app === app);
  assert.deepEqual(asked, ['claude', 'codex', 'grok', 'agy', 'copilot', 'cursor-agent', 'opencode', 'gemini']);
  assert.deepEqual(ran, ['claude', 'opencode']);
  assert.equal(row('Claude').state, 'here');
  assert.equal(row('Claude').version, '1.2.3');
  assert.equal(row('Codex').state, 'missing');
  assert.equal(row('Codex').version, null);
  assert.equal(row('OpenCode').state, 'here');
  assert.equal(row('OpenCode').version, null);
  assert.equal(row('DeepSeek').state, 'needs-key');
  assert.equal(row('DeepSeek').version, null);

  const empty = await ready({ has: () => false, env: { DEEPSEEK_API_KEY: '   ' }, run: () => { throw new Error('no program'); } });
  assert.equal(empty.find((one) => one.app === 'DeepSeek').state, 'needs-key');

  const held = await ready({
    has: () => true,
    env: { DEEPSEEK_API_KEY: secret },
    run: () => ({ stdout: `version 8.0.1 and ${secret}`, stderr: secret }),
  });
  assert.equal(held.find((one) => one.app === 'DeepSeek').state, 'here');
  assert.equal(held.find((one) => one.app === 'DeepSeek').version, null);
  assert.equal(held.find((one) => one.app === 'Claude').version, '8.0.1');
  assert.equal(JSON.stringify(held).includes(secret), false);
});

test('a version that hangs does not hold up the rest', async () => {
  const has = (bin) => bin === 'claude' || bin === 'codex' || bin === 'grok';
  const run = (bin) => (bin === 'grok' ? { stdout: 'grok 0.9.1' } : new Promise(() => {}));
  const started = Date.now();
  const found = await ready({ has, env: {}, run });
  const took = Date.now() - started;
  assert.ok(took < 4000, `took ${took}ms`);
  const row = (app) => found.find((one) => one.app === app);
  assert.equal(row('Grok').version, '0.9.1');
  assert.equal(row('Grok').state, 'here');
  assert.equal(row('Claude').state, 'here');
  assert.equal(row('Claude').version, null);
  assert.equal(row('Codex').state, 'here');
  assert.equal(row('Codex').version, null);
  assert.equal(row('Copilot').state, 'missing');
});

test('versions printed before hanging survive the deadline', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ready-versions-'));
  const oldPath = process.env.PATH;
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  });
  const fixtures = {
    claude: "writeSync(1, 'fixture 7.8.9\\n'); setInterval(() => {}, 1000);",
    codex: "writeSync(2, 'fixture 2.3.4\\n'); setInterval(() => {}, 1000);",
    grok: 'setInterval(() => {}, 1000);',
    agy: "writeSync(2, 'fixture 5.6.7\\n');",
  };
  for (const [bin, body] of Object.entries(fixtures)) {
    writeFileSync(join(dir, bin), `#!${process.execPath}\nconst { writeSync } = require('node:fs');\n${body}\n`, { mode: 0o755 });
  }
  process.env.PATH = dir;
  const started = Date.now();
  const found = await ready({ has: (bin) => Object.hasOwn(fixtures, bin), env: {} });
  const took = Date.now() - started;
  assert.ok(took < 4000, `took ${took}ms`);
  const version = (app) => found.find((one) => one.app === app).version;
  assert.equal(version('Claude'), '7.8.9');
  assert.equal(version('Codex'), '2.3.4');
  assert.equal(version('Grok'), null);
  assert.equal(version('Antigravity'), '5.6.7');
});

test('each of the five states, from a made-up board', () => {
  const now = 1_700_000_000_000;
  const who = (agent, person = 'Alex') => ({ person, agent });
  const id = (n) => String(n).padStart(4, 'a');
  const entry = (n, type, agent, task, at, extra = {}) => ({ id: id(n), raw: { v: 1, type, at, who: who(agent), task, ...extra } });
  const board = replay([
    entry(1, 'claim', 'Antigravity', 'quiet-one', now - 31 * MINUTE),
    entry(2, 'claim', 'Claude', 'build-one', now - 5 * MINUTE),
    entry(3, 'claim', 'Claude', 'build-two', now - 4 * MINUTE),
    entry(4, 'claim', 'Grok', 'ask-one', now - 3 * MINUTE),
    entry(5, 'stuck', 'Grok', 'ask-one', now - 2 * MINUTE, { text: 'need a person' }),
    entry(6, 'claim', 'Grok', 'ask-two', now - MINUTE),
    entry(7, 'claim', 'Cursor', 'check-one', now - 50_000),
    entry(8, 'done', 'Cursor', 'check-one', now - 40_000, { text: 'done', proof: 'saw it' }),
    entry(9, 'check', 'Codex', 'check-one', now - 30_000, { of: id(8) }),
    entry(10, 'claim', 'Gemini', 'gem-one', now - 20_000),
  ]);
  const rows = busy(board, now, KNOWN);
  const brief = (app) => {
    const one = rows.find((row) => row.app === app);
    return [one.doing, one.count, one.asks, one.best];
  };
  assert.deepEqual(brief('Claude'), ['building', 2, false, WORDS.Claude[0]]);
  assert.deepEqual(brief('Codex'), ['checking', 1, false, WORDS.Codex[0]]);
  assert.deepEqual(brief('Grok'), ['asks', 2, true, WORDS.Grok[0]]);
  assert.deepEqual(brief('Antigravity'), ['quiet', 1, false, WORDS.Antigravity[0]]);
  assert.deepEqual(brief('Copilot'), ['free', 0, false, null]);
  assert.deepEqual(brief('DeepSeek'), ['free', 0, false, null]);
  assert.deepEqual(brief('Cursor'), ['free', 0, false, null]);
  assert.deepEqual(brief('OpenCode'), ['free', 0, false, null]);
  // The board names this app Gemini. It is the same one as Gemini CLI.
  assert.deepEqual(brief('Gemini CLI'), ['building', 1, false, null]);
  assert.equal(JSON.stringify(rows).includes('problem'), false);
});
