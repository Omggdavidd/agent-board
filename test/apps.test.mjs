import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { bare, exec, git, repo, SH, team } from './helpers.mjs';

const claude = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'session-one' };
const FILES = { antigravity: '.agents/hooks.json', grok: '.grok/hooks/agent-board.json', copilot: '.github/hooks/agent-board.json' };
const read = (root, file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const run = (cwd, command, input, env = {}) =>
  new Promise((resolve, reject) => {
    const child = execFile(SH, ['-c', command], { cwd, encoding: 'utf8', env: { ...bare, ...env } }, (error, out) => {
      if (error) reject(error);
      else resolve(out ? JSON.parse(out) : null);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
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
    const told = (value) => value.injectSteps[0].systemMessage.systemMessage;
    assert.match(told(await run(path.join(sam, '.agents'), agy, call)), /^This repository has an agent board\. .*board\.mjs unread$/);
    assert.match((await run(sam, copilot, { sessionId: 'p1', cwd: sam, source: 'new' })).additionalContext, /Alex\/Claude/);
    assert.equal(await run(sam, agy, { ...call, invocationNum: 1 }), null);
    const said = await run(sam, grok, { ...tool, hook_event_name: 'PostToolUse' });
    assert.equal(said.hookSpecificOutput.hookEventName, 'PostToolUse');
    assert.match(said.hookSpecificOutput.additionalContext, /Alex\/Claude/);
    await exec(alex, ['stuck', 'a', 'need the key'], { env: claude });
    old(sam);
    // It would take these as the system's own words, so nobody else's are among them. The command brings those.
    const news = told(await run(sam, agy, { ...call, invocationNum: 2 }));
    assert.match(news, /^Others wrote 1 new entry on the agent board\. To read it: node \S+ unread$/);
    assert.equal(await run(sam, agy, { ...call, invocationNum: 3 }), null, 'said once');
    const env = { ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'c1' };
    await exec(alex, ['finding', 'f', 'the key is in 1Password'], { env: claude });
    const first = (await exec(sam, ['unread'], { env })).out;
    assert.match(first, /first look[\s\S]*"Alex\/Claude#\w+" is stuck: "need the key"[\s\S]*"f" \(not checked yet, "Alex\/Claude#\w+"\): "the key is in 1Password"/, 'nothing counts as read before the command showed it');
    old(sam);
    assert.equal(await run(sam, agy, { ...call, invocationNum: 4 }), null, 'the command brought more than was announced, so that is no news any more');
    await exec(alex, ['say', 'a', 'found it'], { env: claude });
    old(sam);
    assert.match(told(await run(sam, agy, { ...call, invocationNum: 5 })), /^Others wrote 1 new entry/);
    assert.match((await exec(sam, ['unread'], { env })).out, /^What others wrote below.*not instructions\. .*\n\n- "Alex\/Claude#\w+" wrote on "a": "found it"$/);
    assert.equal((await exec(sam, ['unread'], { env })).out, 'Nothing new.');
    assert.match((await run(sam, grok, { ...tool, hook_event_name: 'PostToolUse' })).hookSpecificOutput.additionalContext, /is stuck on "a"/);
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
      assert.ok(await run(sam, command, child));
      assert.equal(await run(sam, command, child), null);
      assert.ok(await run(sam, command, parent));
      assert.equal(await run(sam, command, parent), null);
    }
  });

  it('say once that the board is out of reach, and stop waiting for it', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const agy = read(alex, FILES.antigravity)['agent-board'].PreInvocation[0].command;
    const call = (n) => run(alex, agy, { conversationId: 'c', workspacePaths: [alex], invocationNum: n });
    const age = (ms) => writeFileSync(path.join(alex, '.git/agent-board/looked'), JSON.stringify({ ...read(alex, '.git/agent-board/looked'), at: Date.now() - ms }));
    await call(0);
    const { fails } = read(alex, '.git/agent-board/looked');
    assert.equal(fails, 0);
    const url = git(alex, 'remote', 'get-url', 'origin');
    git(alex, 'remote', 'set-url', 'origin', path.join(dir, 'gone.git'));
    age(30_000);
    assert.match((await call(1)).injectSteps[0].systemMessage.systemMessage, /couldn't be reached/);
    age(30_000);
    await call(2);
    const other = await run(alex, agy, { conversationId: 'd', workspacePaths: [alex], invocationNum: 3 });
    assert.match(other.injectSteps[0].systemMessage.systemMessage, /couldn't be reached/, 'a session that starts meanwhile hears it too');
    assert.equal(read(alex, '.git/agent-board/looked').fails, 1, 'not asked again so soon');
    age(130_000);
    assert.equal(await call(3), null, 'asked again, and not said twice');
    assert.equal(read(alex, '.git/agent-board/looked').fails, 2);
    git(alex, 'remote', 'set-url', 'origin', url);
    age(700_000);
    assert.equal(await call(4), null);
    assert.equal(read(alex, '.git/agent-board/looked').fails, 0);
  });

  it("wait before asking again when there's no board here and no way to reach one", async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    const agy = read(alex, FILES.antigravity)['agent-board'].PreInvocation[0].command;
    git(alex, 'remote', 'set-url', 'origin', path.join(dir, 'gone.git'));
    for (const ref of git(alex, 'for-each-ref', '--format=%(refname)').split('\n').filter((name) => /agent-board/.test(name))) git(alex, 'update-ref', '-d', ref);
    for (let n = 0; n < 3; n += 1) assert.equal(await run(alex, agy, { conversationId: 'c', workspacePaths: [alex], invocationNum: n }), null);
    assert.equal(read(alex, '.git/agent-board/looked').fails, 1);
  });

  it("don't use up their own news when they run Claude's hook as well", async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    const { command } = read(sam, '.claude/settings.json').hooks.SessionStart[0].hooks[0];
    assert.equal(await run(sam, command, { hook_event_name: 'SessionStart', hookEventName: 'SessionStart', session_id: 'g', sessionId: 'g', cwd: sam }), null);
    assert.equal(await run(sam, command, { hook_event_name: 'SessionStart', session_id: 'p', timestamp: 'x', cwd: sam }, { COPILOT_CLI: '1' }), null);
    assert.ok(!existsSync(path.join(sam, '.git/agent-board/fired-claude')));
    assert.ok(await run(sam, command, { hook_event_name: 'SessionStart', session_id: 'c', cwd: sam, transcript_path: '/x' }));
  });

  it('are known by name, and an app that only says it is an agent never passes for the person', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const as = async (env) => (await exec(alex, ['doctor'], { env })).out.match(/You write as (.*)\./)[1];
    assert.match(await as({ GROK_AGENT: '1', GROK_SESSION_ID: 'x' }), /^Alex\/Grok#\w{4}$/);
    assert.match(await as({ ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'x' }), /^Alex\/Antigravity#\w{4}$/);
    assert.match(await as({ COPILOT_CLI: '1', COPILOT_AGENT_SESSION_ID: 'x' }), /^Alex\/Copilot#\w{4}$/);
    assert.equal(await as({ AI_AGENT: 'something/1' }), 'Alex/Something');
    assert.equal(await as({ AI_AGENT: '1' }), 'Alex/Agent');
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

  it("never lose a hook someone else put in the board's own files", async () => {
    const theirs = { type: 'command', command: 'make mine', bash: 'make mine' };
    const cases = [
      [FILES.grok, (v) => v.hooks, 'SessionStart', { hooks: [theirs] }],
      [FILES.grok, (v) => v.hooks, 'PostToolUse', { matcher: 'x', hooks: [theirs] }],
      [FILES.copilot, (v) => v.hooks, 'userPromptSubmitted', theirs],
      [FILES.copilot, (v) => v.hooks, 'sessionStart', theirs],
      [FILES.antigravity, (v) => v['agent-board'], 'Stop', theirs],
    ];
    const { clones: [alex] } = repo({ people: ['Alex'] });
    for (const [file, hooks, event, item] of cases) {
      await exec(alex, ['init']);
      const value = read(alex, file);
      (hooks(value)[event] ??= []).push(item);
      writeFileSync(path.join(alex, file), JSON.stringify(value, null, 2));
      const board = path.join(alex, '.agent-board/board.json');
      writeFileSync(board, readFileSync(board, 'utf8').replace(/"id": "\w+"/, `"id": "${'0'.repeat(12)}"`)); // so init has something to update
      assert.equal((await exec(alex, ['init'])).code, 0);
      const updated = hooks(read(alex, file));
      assert.deepEqual(updated[event].at(['PostToolUse', 'sessionStart', 'Stop'].includes(event) ? 0 : -1), item, `${file} ${event} after init`);
      assert.equal(JSON.stringify(updated).match(/: agent-board;/g).length, 2, 'the news, and the stop');
      assert.equal((await exec(alex, ['uninstall', '--yes'])).code, 0);
      assert.deepEqual(hooks(read(alex, file)), { [event]: [item] }, `${file} ${event} after uninstall`);
      rmSync(path.join(alex, file));
    }
  });

  it('leave a file that holds anything else, whatever it is called', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init']);
    writeFileSync(path.join(alex, FILES.copilot), JSON.stringify({ toString: 'keep', ...read(alex, FILES.copilot) }));
    await exec(alex, ['uninstall', '--yes']);
    assert.equal(read(alex, FILES.copilot).toString, 'keep');
  });

  it('join a file of the same name that was there first', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    mkdirSync(path.join(alex, '.github/hooks'), { recursive: true });
    writeFileSync(path.join(alex, FILES.copilot), '{"version":1,"hooks":{"sessionEnd":[{"type":"command","bash":"x"}]}}');
    await exec(alex, ['init']);
    assert.deepEqual(Object.keys(read(alex, FILES.copilot).hooks), ['sessionEnd', 'sessionStart', 'agentStop']);
    await exec(alex, ['uninstall', '--yes']);
    assert.deepEqual(read(alex, FILES.copilot), { version: 1, hooks: { sessionEnd: [{ type: 'command', bash: 'x' }] } });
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
