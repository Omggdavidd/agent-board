// A helper can't check what its starter did, also where the app gives the helper a session of its own.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { topOf } from '../tool/starter.mjs';
import { STAND_IN, exec, team } from './helpers.mjs';

const at = async (repo, task) => ['--result', / --result (\w+)/.exec((await exec(repo, ['show', task])).out)[1]];
const finish = async (repo, task, env, name = []) => {
  assert.equal((await exec(repo, ['claim', task, ...name], { env })).code, 0);
  const done = await exec(repo, ['done', task, 'Did it', '--proof', 'ran it', ...name], { env });
  assert.equal(done.code, 0, done.err);
};
const confirm = async (repo, task, env, name = []) => exec(repo, ['confirm', task, 'ran it: ok', ...await at(repo, task), ...name], { env });
const who = async (repo, task) => JSON.parse((await exec(repo, ['status', '--json'])).out).tasks.find((one) => one.id === task);

describe('helpers of Codex', { concurrency: 4 }, () => {
  const starter = { CODEX_THREAD_ID: 'thread-one', CODEX_SESSION_ID: 'thread-one' };
  const helper = { CODEX_THREAD_ID: 'thread-two', CODEX_SESSION_ID: 'thread-one' };
  const brother = { CODEX_THREAD_ID: 'thread-three', CODEX_SESSION_ID: 'thread-one' };
  const other = { CODEX_THREAD_ID: 'thread-four', CODEX_SESSION_ID: 'thread-four' };

  it("can't check each other's work or their starter's, by any name", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await finish(alex, 'a', starter);
    await finish(alex, 'b', helper);
    for (const [task, env, name] of [['a', helper], ['a', helper, ['--as', 'me']], ['a', helper, ['--as', 'Codex#9']], ['b', starter], ['b', brother]]) {
      const no = await confirm(alex, task, env, name);
      assert.equal(no.code, 2, `${task} ${JSON.stringify(env)} ${name}`);
      assert.match(no.err, /this same session did it/);
      assert.match((await exec(alex, ['check', task, ...(name ?? [])], { env })).err, /this same session did it/);
    }
    assert.equal((await confirm(alex, 'a', other)).code, 0);
    assert.equal((await confirm(alex, 'b', other)).code, 0);
  });

  it('still never take the same task, and keep a name each', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    assert.equal((await exec(alex, ['claim', 'a'], { env: starter })).code, 0);
    const no = await exec(alex, ['claim', 'a'], { env: helper });
    assert.equal(no.code, 2);
    assert.match(no.err, /already has a/);
  });

  it('work as before in a Codex that names no session', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await finish(alex, 'a', { CODEX_THREAD_ID: 'thread-one' });
    assert.match((await confirm(alex, 'a', { CODEX_THREAD_ID: 'thread-one' })).err, /did it, so an agent or person other than them/);
    assert.equal((await confirm(alex, 'a', { CODEX_THREAD_ID: 'thread-two' })).code, 0);
  });
});

/** T3 Code's own command, as far as the board uses it: `chats` says for each who started it. It writes down what it was asked. */
function t3(repo, chats) {
  const bin = path.join(path.dirname(repo), 'bin');
  const file = path.join(bin, 'chats.json');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 't3'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const thread = process.argv.at(-1);
appendFileSync(${JSON.stringify(path.join(bin, 'asked'))}, thread + '\\n');
const one = JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8'))[thread];
if (!one) process.exit(1);
console.log(JSON.stringify({ thread: { threadId: thread, parentThreadId: one.parent ?? null, ...(one.from ? { delegatedFrom: { threadId: one.from, title: 'x' } } : {}) }, messages: [{ role: 'user', senderThreadId: one.sender ?? null, text: 'go' }] }));
`, { mode: 0o755 });
  const say = (now) => writeFileSync(file, JSON.stringify(now));
  say(chats);
  const asked = () => (existsSync(path.join(bin, 'asked')) ? readFileSync(path.join(bin, 'asked'), 'utf8').split('\n').filter(Boolean) : []);
  return { say, asked, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}
const claude = (chat, PATH) => ({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: `claude ${chat}`, T3CODE_THREAD_ID: chat, PATH });
const codex = (chat, PATH) => ({ CODEX_THREAD_ID: `codex ${chat}`, CODEX_SESSION_ID: `codex ${chat}`, T3CODE_THREAD_ID: chat, PATH });

describe('chats in T3 Code', { concurrency: 4, skip: STAND_IN }, () => {
  it("can't check what the chat that started them did, in any app, at any depth", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const { PATH, asked } = t3(alex, { top: {}, 'mcp:2': { parent: 'top' }, 'mcp:3': { from: 'mcp:2' }, 'mcp:4': { sender: 'top' }, own: {} });
    await finish(alex, 'a', claude('top', PATH));
    for (const env of [codex('mcp:2', PATH), claude('mcp:3', PATH), codex('mcp:4', PATH)]) {
      assert.match((await confirm(alex, 'a', env)).err, /this same session did it/);
      assert.match((await confirm(alex, 'a', env, ['--as', 'me'])).err, /this same session did it/);
    }
    await finish(alex, 'b', codex('mcp:2', PATH));
    assert.match((await confirm(alex, 'b', claude('top', PATH))).err, /this same session did it/);
    assert.equal((await confirm(alex, 'a', codex('own', PATH))).code, 0);
    assert.equal((await confirm(alex, 'b', claude('own', PATH))).code, 0);
    assert.deepEqual(asked().toSorted(), ['mcp:2', 'mcp:3', 'mcp:4', 'own', 'top'], 'each chat is asked about once');
  });

  it("can't in an app that says nothing of its session either", async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const { PATH } = t3(alex, { top: {}, 'mcp:2': { parent: 'top' }, 'mcp:3': { parent: 'top' }, own: {} });
    const bare = (app, chat) => ({ ...(app === 'Cursor' ? { CURSOR_AGENT: '1' } : { AI_AGENT: app }), AGENT_BOARD_AS: '', T3CODE_THREAD_ID: chat, PATH });
    await finish(alex, 'a', claude('top', PATH));
    await finish(alex, 'b', bare('Cursor', 'mcp:2'));
    for (const [task, env] of [['a', bare('Cursor', 'mcp:2')], ['a', bare('Amp', 'mcp:3')], ['b', bare('Amp', 'mcp:3')], ['b', claude('top', PATH)]]) assert.match((await confirm(alex, task, env)).err, /this same session did it/, task);
    const named = { AGENT_BOARD_AS: 'DeepSeek', T3CODE_THREAD_ID: 'mcp:3', PATH };
    assert.match((await confirm(alex, 'a', named)).err, /this same session did it/, 'one that only has a name from its settings');
    assert.equal((await confirm(alex, 'a', bare('Amp', 'own'))).code, 0);
  });

  it('keep a name each, and who only reads asks nothing', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const { PATH, asked } = t3(alex, { top: {}, 'mcp:2': { parent: 'top' } });
    await exec(alex, ['status'], { env: claude('top', PATH) });
    assert.deepEqual(asked(), []);
    await exec(alex, ['claim', 'a'], { env: claude('top', PATH) });
    assert.match((await exec(alex, ['claim', 'a'], { env: claude('mcp:2', PATH) })).err, /already has a/);
  });

  it("can't check when T3 Code doesn't say who started whom, until it does", async () => {
    const { clones: [alex, sam] } = await team();
    const { say, PATH } = t3(alex, { top: {} });
    await finish(alex, 'a', claude('top', PATH));
    const env = codex('mcp:2', PATH);
    for (const act of [confirm(alex, 'a', env), exec(alex, ['check', 'a'], { env })]) {
      const { code, err } = await act;
      assert.equal(code, 2);
      assert.match(err, /T3 Code doesn't say who started this agent/);
    }
    assert.equal((await who(alex, 'a')).state, 'to-check');
    await finish(alex, 'b', env); // working is no trouble
    assert.match((await confirm(alex, 'b', claude('top', PATH))).err, /doesn't say who started "Alex\/Codex#\w{4}", who did it/);
    assert.equal((await confirm(alex, 'b', { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'in a terminal' })).code, 0);
    say({ top: {}, 'mcp:2': {} });
    assert.equal((await confirm(alex, 'a', env)).code, 0);
    await finish(alex, 'c', claude('top', PATH));
    say({});
    assert.equal((await confirm(sam, 'c', codex('new', PATH))).code, 0, "another person's chat is no helper of this one");
  });

  it('a person in a terminal is not asked anything', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const { PATH, asked } = t3(alex, { top: {} });
    await finish(alex, 'a', claude('top', PATH));
    assert.equal((await confirm(alex, 'a', { PATH })).code, 0);
    assert.deepEqual(asked(), ['top']);
  });
});

/** Each app's own notes of who started whom, as they were there on 2 January 2027 while a helper ran. */
const KEPT = {
  Grok: {
    env: (id, home) => ({ GROK_AGENT: '1', GROK_SESSION_ID: id, GROK_HOME: path.join(home, '.grok') }),
    top: (home, id) => mkdirSync(path.join(home, '.grok/sessions/%2Fwork', id), { recursive: true }),
    helper(home, id, from) {
      const folder = path.join(home, '.grok/sessions/%2Fwork', from, 'subagents', id);
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'meta.json'), '{}');
      this.top(home, id);
    },
  },
  Antigravity: {
    env: (id, home) => ({ ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: id, HOME: home }),
    top: (home, id) => mkdirSync(path.join(home, '.gemini/antigravity-cli/brain', id), { recursive: true }),
    helper(home, id, from) {
      const folder = path.join(home, '.gemini/antigravity-cli/brain', from, '.system_generated/subagents');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, `${id}.json`), '{}');
      this.top(home, id);
    },
  },
  Copilot: {
    env: (id, home) => ({ COPILOT_CLI: '1', COPILOT_AGENT_SESSION_ID: id, COPILOT_HOME: path.join(home, '.copilot') }),
    top(home, id) {
      const folder = path.join(home, '.copilot/session-state', id);
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'events.jsonl'), '{"type":"session.start"}\n');
    },
    helper: (home, id, from) => writeFileSync(path.join(home, '.copilot/session-state', from, 'events.jsonl'), `{"type":"tool.execution_start","data":{"ownerNativeSessionId":"${id}"}}\n`, { flag: 'a' }),
  },
};
describe('helpers of apps that give each a session of its own', { concurrency: 3 }, () => {
  for (const [app, { env, ...notes }] of Object.entries(KEPT)) {
    it(`${app}'s can't check what their starter did`, async () => {
      const { clones: [alex] } = await team({ people: ['Alex'] });
      const home = path.join(path.dirname(alex), 'home');
      for (const id of ['first', 'other']) notes.top(home, id);
      notes.helper(home, 'kid', 'first');
      await finish(alex, 'a', env('first', home));
      assert.match((await confirm(alex, 'a', env('kid', home))).err, /this same session did it/);
      await finish(alex, 'b', env('kid', home));
      assert.match((await confirm(alex, 'b', env('first', home))).err, /this same session did it/);
      assert.equal((await confirm(alex, 'b', env('other', home))).code, 0);
      if (app !== 'Copilot') return;
      assert.match((await confirm(alex, 'a', env('not/one', home))).err, /Copilot doesn't say who started this agent/);
      assert.match((await confirm(alex, 'a', env('unknown', home))).err, /Copilot doesn't say who started this agent/);
    });
  }
});

describe('the chat at the top', () => {
  it('is found over any steps, once, and a circle or silence gives none', () => {
    const chats = { a: { from: null }, b: { from: 'a' }, c: { from: 'b' }, x: { from: 'y' }, y: { from: 'x' } };
    const ask = (one) => chats[one] ?? null;
    assert.deepEqual(topOf('c', {}, ask), { top: 'a', known: { c: 'b', b: 'a', a: '' } });
    assert.equal(topOf('c', { c: 'b', b: 'a', a: '' }, () => assert.fail('it was known')).top, 'a');
    assert.equal(topOf('x', {}, ask).top, null);
    assert.equal(topOf('gone', {}, ask).top, null);
    assert.equal(topOf('--help', {}, ask).top, null);
    for (const odd of [null, [], 'x', { c: 4, b: null }]) assert.equal(topOf('c', odd, ask).top, 'a');
    const long = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`n${i}`, { from: `n${i + 1}` }]));
    assert.equal(topOf('n0', {}, (one) => long[one] ?? null).top, null);
  });
});
