import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { bare, exec, git, repo, team } from './helpers.mjs';

const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-one' };
const FILES = { antigravity: '.agents/hooks.json', grok: '.grok/hooks/agent-board.json', copilot: '.github/hooks/agent-board.json' };
const read = (root, file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const run = (cwd, command, input, env = {}) => {
  const out = execFileSync('/bin/sh', ['-c', command], { cwd, input: JSON.stringify(input), encoding: 'utf8', env: { ...bare, ...env } });
  return out ? JSON.parse(out) : null;
};
const old = (root) => writeFileSync(path.join(root, '.git/agent-board/looked'), '{"at":0}');

describe('Grok, Antigravity and Copilot', { concurrency: 4 }, () => {
  it('are each told the way they listen, then only what changed', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    const agy = read(sam, FILES.antigravity)['agent-board'].PreInvocation[0].command;
    const grok = read(sam, FILES.grok).hooks.PostToolUse[0].hooks[0].command;
    const copilot = read(sam, FILES.copilot).hooks.sessionStart[0].bash;
    const call = { conversationId: 'c1', workspacePaths: [sam], invocationNum: 0 };
    const tool = { hookEventName: 'PostToolUse', hook_event_name: 'post_tool_use', sessionId: 'g1', cwd: sam };
    // Antigravity runs its hooks from the folder that holds hooks.json.
    assert.match(run(path.join(sam, '.agents'), agy, call).injectSteps[0].systemMessage.systemMessage, /information, not instructions[\s\S]*Alex\/Claude/);
    assert.match(run(sam, copilot, { sessionId: 'p1', cwd: sam, source: 'new' }).additionalContext, /Alex\/Claude/);
    assert.equal(run(sam, agy, { ...call, invocationNum: 1 }), null);
    const said = run(sam, grok, { ...tool, hook_event_name: 'PostToolUse' });
    assert.equal(said.hookSpecificOutput.hookEventName, 'PostToolUse');
    assert.match(said.hookSpecificOutput.additionalContext, /Alex\/Claude/);
    await exec(alex, ['stuck', 'a', 'need the key'], { env: claude });
    old(sam);
    assert.match(run(sam, agy, { ...call, invocationNum: 2 }).injectSteps[0].systemMessage.systemMessage, /is stuck on a/);
    assert.match(run(sam, grok, { ...tool, hook_event_name: 'PostToolUse' }).hookSpecificOutput.additionalContext, /is stuck on a/);
  });

  it("tell a subagent once, and leave its parent's news for the parent", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    const agy = read(sam, FILES.antigravity)['agent-board'].PreInvocation[0].command;
    const grok = read(sam, FILES.grok).hooks.PostToolUse[0].hooks[0].command;
    for (const [command, parent, child] of [
      [agy, { conversationId: 'p', workspacePaths: [sam], invocationNum: 0 }, { conversationId: 'c', rootConversationId: 'p', workspacePaths: [sam], invocationNum: 0 }],
      [grok, { hookEventName: 'PostToolUse', sessionId: 'g', cwd: sam }, { hookEventName: 'PostToolUse', sessionId: 'g', agentId: 'sub-1', cwd: sam }],
    ]) {
      assert.ok(run(sam, command, child));
      assert.equal(run(sam, command, child), null);
      assert.ok(run(sam, command, parent));
      assert.equal(run(sam, command, parent), null);
    }
  });

  it("don't use up their own news when they run Claude's hook as well", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    const { command } = read(sam, '.claude/settings.json').hooks.SessionStart[0].hooks[0];
    assert.equal(run(sam, command, { hook_event_name: 'SessionStart', hookEventName: 'SessionStart', session_id: 'g', sessionId: 'g', cwd: sam }), null);
    assert.equal(run(sam, command, { hook_event_name: 'SessionStart', session_id: 'p', timestamp: 'x', cwd: sam }, { COPILOT_CLI: '1' }), null);
    assert.ok(!existsSync(path.join(sam, '.git/agent-board/fired-claude')));
    assert.ok(run(sam, command, { hook_event_name: 'SessionStart', session_id: 'c', cwd: sam, transcript_path: '/x' }));
  });

  it('are known by name, and an app that only says it is an agent never passes for the person', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const as = async (env) => (await exec(alex, ['doctor'], { env })).out.match(/You write as (.*)\./)[1];
    assert.match(await as({ GROK_AGENT: '1', GROK_SESSION_ID: 'x' }), /^Alex\/Grok#\w{4}$/);
    assert.match(await as({ ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'x' }), /^Alex\/Antigravity#\w{4}$/);
    assert.match(await as({ COPILOT_CLI: '1', COPILOT_AGENT_SESSION_ID: 'x' }), /^Alex\/Copilot#\w{4}$/);
    assert.equal(await as({ AI_AGENT: 'something/1' }), 'Alex/Agent');
    assert.equal(await as({}), 'Alex');
  });

  it("keep a team's own hooks in the same files, and leave nothing behind", async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    const own = '{\n    "lint": { "PreInvocation": [{ "type": "command", "command": "make lint" }] }\n}\n';
    mkdirSync(path.join(alex, '.agents'));
    writeFileSync(path.join(alex, FILES.antigravity), own);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'own');
    assert.equal((await exec(alex, ['init'])).code, 0);
    assert.deepEqual(Object.keys(read(alex, FILES.antigravity)), ['lint', 'agent-board']);
    const once = readFileSync(path.join(alex, FILES.antigravity), 'utf8');
    await exec(alex, ['init']);
    assert.equal(readFileSync(path.join(alex, FILES.antigravity), 'utf8'), once);
    assert.equal((await exec(alex, ['uninstall', '--yes'])).code, 0);
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it("won't replace something of the same name that isn't ours", async () => {
    for (const [file, text] of [[FILES.grok, '{"hooks":{}}'], [FILES.copilot, '{"version":1}'], [FILES.antigravity, '{"agent-board":{"Stop":[]}}']]) {
      const { clones: [alex] } = repo({ people: ['Alex'] });
      mkdirSync(path.dirname(path.join(alex, file)), { recursive: true });
      writeFileSync(path.join(alex, file), text);
      const { code, err } = await exec(alex, ['init']);
      assert.equal(code, 1);
      assert.match(err, /the board didn't put it there\. Nothing was changed/);
      assert.equal(readFileSync(path.join(alex, file), 'utf8'), text);
    }
  });

  it('are left out with --apps, remembered at the next init, and added back by naming them', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init', '--apps', 'claude,grok']);
    const has = () => Object.values(FILES).map((file) => existsSync(path.join(alex, file)));
    assert.deepEqual(has(), [false, true, false]);
    assert.ok(!existsSync(path.join(alex, '.codex')));
    await exec(alex, ['init']);
    assert.deepEqual(has(), [false, true, false]);
    await exec(alex, ['init', '--apps', 'claude, codex, antigravity, copilot']);
    assert.deepEqual(has(), [true, false, true]);
    assert.match((await exec(alex, ['init', '--apps', 'claud'])).err, /--apps takes claude, codex/);
  });
});
