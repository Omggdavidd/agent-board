// What an agent is asked before it stops, and what the next one hears when nobody could ask.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { exec, git, repo } from './helpers.mjs';

const fire = async (cwd, app, input, env = {}) => {
  const { out, err } = await exec(cwd, ['hook', '--app', app], { input: JSON.stringify({ cwd, ...input }), env: { AGENT_BOARD_AS: undefined, AGENT_BOARD_DEBUG: '1', ...env } });
  assert.equal(err, '');
  return out ? JSON.parse(out) : null;
};
const SAYS = {
  claude: (id, start) => ({ session_id: id, transcript_path: '/x', hook_event_name: start ? 'SessionStart' : 'Stop', ...(start ? {} : { stop_hook_active: false }) }),
  codex: (id, start) => ({ session_id: id, hook_event_name: start ? 'SessionStart' : 'Stop', ...(start ? {} : { stop_hook_active: false }) }),
  grok: (id, start) => ({ sessionId: id, hookEventName: start ? 'PostToolUse' : 'Stop', ...(start ? {} : { reason: 'end_turn' }) }),
  copilot: (id, start) => ({ sessionId: id, timestamp: 1, ...(start ? {} : { stopReason: 'end_turn' }) }),
  antigravity: (id, start) => ({ conversationId: id, ...(start ? { invocationNum: 0 } : { terminationReason: 'DONE', executionNum: 1 }) }),
};
const begin = (cwd, app, id) => fire(cwd, app, SAYS[app](id, true));
const stop = (cwd, app, id, more = {}, env) => fire(cwd, app, { ...SAYS[app](id, false), ...more }, env);
const words = (said) => said?.hookSpecificOutput?.additionalContext ?? '';
async function shop() {
  const { clones: [alex] } = repo({ people: ['Alex'] });
  await exec(alex, ['init']);
  git(alex, 'add', '-A');
  git(alex, 'commit', '-qm', 'board');
  git(alex, 'push', '-q', 'origin', 'HEAD');
  return { alex, change: (name = 'cart.mjs', text = String(Math.random())) => writeFileSync(path.join(alex, name), text) };
}

describe('before an agent stops', () => {
  for (const app of Object.keys(SAYS)) {
    it(`${app} is asked once to write down what it changed`, async () => {
      const { alex, change } = await shop();
      await begin(alex, app, 's1');
      assert.equal(await stop(alex, app, 's1'), null, 'nothing changed');
      change();
      const said = await stop(alex, app, 's1');
      assert.equal(said.decision, app === 'antigravity' ? 'continue' : 'block');
      assert.match(said.reason, /before you stop[\s\S]*--next/);
      change();
      assert.equal(await stop(alex, app, 's1'), null, 'not at every stop');
    });
  }

  it('is left alone when it wrote that down, works in a crew, goes on already, or is a helper', async () => {
    const { alex, change } = await shop();
    const me = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's1', AGENT_BOARD_AS: undefined };
    await begin(alex, 'claude', 's1');
    change();
    assert.equal(await stop(alex, 'claude', 's1', { stop_hook_active: true }), null);
    assert.equal(await stop(alex, 'claude', 's1', { agent_id: 'h' }), null);
    assert.equal(await stop(alex, 'claude', 's1', {}, { AGENT_BOARD_CREW: '1' }), null);
    await exec(alex, ['claim', 'web/a'], { env: me });
    await exec(alex, ['note', 'web/a', 'began', '--next', 'the total'], { env: me });
    assert.equal(await stop(alex, 'claude', 's1'), null);
  });

  it('is asked too when it committed straight to the main branch', async () => {
    const { alex, change } = await shop();
    await begin(alex, 'claude', 's1');
    change();
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'cart');
    git(alex, 'push', '-q', 'origin', 'HEAD');
    assert.equal((await stop(alex, 'claude', 's1')).decision, 'block');
  });
});

describe('after one was cut off', () => {
  it('the next one here hears who it was and what lies there, until someone wrote about it', async () => {
    const { alex, change } = await shop();
    await begin(alex, 'claude', 's1');
    change();
    change('$(touch x).mjs');
    for (const id of ['c1', 'c2']) {
      const heard = words(await begin(alex, 'codex', id));
      assert.match(heard, /Last at work in this folder: "Alex\/C(?:laude|odex)#\w+"[\s\S]*2 changed files that aren't committed \(at least|2 changed files that aren't committed \("cart\.mjs"/);
      assert.doesNotMatch(heard, /touch/);
    }
    const me = { CODEX_THREAD_ID: 'c2', AGENT_BOARD_AS: undefined };
    await exec(alex, ['claim', 'web/a'], { env: me });
    await exec(alex, ['note', 'web/a', 'half a cart', '--tried', 'floats', '--next', 'add shipping'], { env: me });
    await stop(alex, 'codex', 'c2');
    const heard = words(await begin(alex, 'claude', 's3'));
    assert.doesNotMatch(heard, /Last at work/);
    assert.match(heard, /next, says "Alex\/Codex#\w+": "add shipping"/);
  });

  it('says nothing in a folder where nothing lies', async () => {
    const { alex } = await shop();
    await begin(alex, 'claude', 's1');
    assert.doesNotMatch(words(await begin(alex, 'codex', 'c1')), /Last at work/);
  });

  it('hears of what was committed without a word here, on a fresh copy too, until someone hands in work', async () => {
    const { alex, change } = await shop();
    change();
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'Add a cart');
    git(alex, 'push', '-q', 'origin', 'HEAD');
    const me = { AGENT_BOARD_AS: 'Codex#1' };
    const told = (await exec(alex, ['brief'], { env: me })).out;
    assert.match(told, /nobody wrote about it here:\n- \w{7} "Add a cart", by "/);
    assert.doesNotMatch(told, /"board"/, 'not the board itself');
    assert.match(words(await begin(alex, 'claude', 's1')), /Add a cart/);
    await exec(alex, ['claim', 'web/a'], { env: me });
    const handed = await exec(alex, ['done', 'web/a', 'The cart', '--proof', 'looked'], { env: me });
    assert.match(handed.out, /what comes next\?[\s\S]*add <name>[\s\S]*Tried/);
    await exec(alex, ['say', 'web/a', 'Tried floats: a cent off'], { env: me });
    const then = (await exec(alex, ['brief'], { env: { AGENT_BOARD_AS: 'Grok#1' } })).out;
    assert.doesNotMatch(then, /Add a cart/);
    assert.match(then, /Finished last, newest first:\n- "web\/a"[^\n]*"The cart" \| last said there: "Tried floats: a cent off"/);
  });

  it("doesn't call a commit cut off that was handed in on the board", async () => {
    const { alex, change } = await shop();
    const me = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's1', AGENT_BOARD_AS: undefined };
    await begin(alex, 'claude', 's1');
    await exec(alex, ['claim', 'web/a'], { env: me });
    change();
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'Add a cart');
    await exec(alex, ['done', 'web/a', 'The cart', '--proof', 'looked'], { env: me });
    assert.doesNotMatch(words(await begin(alex, 'codex', 'c1')), /Last at work/);
  });

  it('still hears the board when a folder became a file', async () => {
    const { alex } = await shop();
    mkdirSync(path.join(alex, 'src'));
    writeFileSync(path.join(alex, 'src/a.mjs'), '1');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'a');
    rmSync(path.join(alex, 'src'), { recursive: true });
    writeFileSync(path.join(alex, 'src'), 'f');
    assert.match(words(await begin(alex, 'claude', 's1')), /Agent board/);
  });
});

describe('an agent is not asked about what it did not do', () => {
  it('a pull, another branch, or a file that was only touched', async () => {
    const { alex } = await shop();
    const other = `${alex}-other`;
    git(alex, 'clone', '-q', git(alex, 'remote', 'get-url', 'origin').trim(), other);
    for (const key of ['user.name', 'user.email']) git(other, 'config', key, git(alex, 'config', key).trim());
    writeFileSync(path.join(other, 'far.mjs'), '1');
    git(other, 'add', '-A');
    git(other, 'commit', '-qm', 'from another computer');
    git(other, 'push', '-q', 'origin', 'HEAD');
    git(alex, 'branch', 'side');
    await begin(alex, 'claude', 's1');
    git(alex, 'pull', '-q', '--ff-only');
    utimesSync(path.join(alex, 'AGENTS.md'), new Date(), new Date(Date.now() + 5000));
    assert.equal(await stop(alex, 'claude', 's1'), null);
    git(alex, 'switch', '-q', 'side');
    assert.equal(await stop(alex, 'claude', 's1'), null);
  });

  it('a commit made in the second before it began, but one made in the second after', async () => {
    const { alex } = await shop();
    const commit = (name) => { writeFileSync(path.join(alex, `${name}.mjs`), name); git(alex, 'add', '-A'); git(alex, 'commit', '-qm', name); };
    git(alex, 'branch', 'side');
    commit('before');
    await begin(alex, 'claude', 's1');
    git(alex, 'switch', '-q', 'side');
    assert.equal(await stop(alex, 'claude', 's1'), null);
    await begin(alex, 'claude', 's2');
    commit('after');
    assert.match((await stop(alex, 'claude', 's2')).reason, /before you stop/);
  });

  it('but is, about a commit on a branch that it left again', async () => {
    const { alex } = await shop();
    await begin(alex, 'claude', 's1');
    git(alex, 'switch', '-qc', 'work');
    writeFileSync(path.join(alex, 'new.mjs'), '1');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'new');
    git(alex, 'switch', '-q', '-');
    assert.match((await stop(alex, 'claude', 's1')).reason, /before you stop/);
  });

  it('but is, about what it did before it ran out of room, and not twice for that', async () => {
    const { alex, change } = await shop();
    await begin(alex, 'claude', 's1');
    change();
    const compact = () => fire(alex, 'claude', { ...SAYS.claude('s1', true), source: 'compact' });
    await compact();
    assert.match((await stop(alex, 'claude', 's1')).reason, /before you stop/);
    await compact();
    change();
    assert.equal(await stop(alex, 'claude', 's1'), null);
  });
});
