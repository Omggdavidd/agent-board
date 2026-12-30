// Two people's agents on one throwaway repository, using the real commands. Nothing leaves this computer.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLog } from './git.mjs';

const PORT = 4777;
// A small program that really passes its test, and really is wrong.
const PROJECT = {
  'test.mjs': `import { server } from './limits.mjs';\nconst allow = server(new Map());\nconst passed = Array.from({ length: 150 }, () => allow('kim')).filter(Boolean).length;\nconsole.log(\`\${passed} of 150 got through\`);\nprocess.exit(passed === 100 ? 0 : 1);\n`,
  'two-servers.mjs': `import { server } from './limits.mjs';\nconst store = new Map();\nconst servers = [server(store), server(store)];\nconst passed = Array.from({ length: 300 }, (_, i) => servers[i % 2]('kim')).filter(Boolean).length;\nconsole.log(\`Two servers, one user, a limit of 100: \${passed} got through\`);\nprocess.exit(passed === 100 ? 0 : 1);\n`,
};
const count = (where) => `(user) => {\n    ${where}.set(user, (${where}.get(user) ?? 0) + 1);\n    return ${where}.get(user) <= 100;\n  }`;
const EARLY = `export function server() {\n  const mine = new Map();\n  return ${count('mine')};\n}\n`;
const FIXED = `export function server(store) {\n  return ${count('store')};\n}\n`;
const BOARD = fileURLToPath(new URL('./board.mjs', import.meta.url));

export async function play(say, { page = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-board-demo-'));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  // However this ends, the folder goes. A second Ctrl-C must not stop that halfway.
  const running = new Set();
  const stopped = new Promise((resolve) => {
    const stop = () => {
      for (const child of running) child.kill('SIGKILL');
      resolve(true);
    };
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|OPENCODE|GEMINI|COPILOT|AGENT_BOARD|GIT_)/.test(key)));
  const story = async () => {
    const remote = path.join(dir, 'team.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
    const clones = {};
    for (const person of ['Alex', 'Sam']) {
      clones[person] = path.join(dir, person.toLowerCase(), 'shop');
      git(dir, 'clone', '-q', remote, clones[person]);
      git(clones[person], 'config', 'user.name', person);
      git(clones[person], 'config', 'user.email', `${person.toLowerCase()}@example.test`);
    }
    /** Runs the board for one agent. `keep` picks the lines to show, and a cut is marked; false shows nothing at all. */
    const run = (person, app, args, keep = () => true) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [BOARD, ...args], { cwd: clones[person], env: { ...env, AGENT_BOARD_AS: app } });
        running.add(child);
        let out = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.stderr.on('data', (chunk) => (out += chunk));
        child.on('close', () => {
          running.delete(child);
          if (keep) {
            const lines = out.trim().split('\n').map((line) => (keep(line) ? `   ${line}` : '   …')).filter((line, i, all) => line !== '   …' || all[i - 1] !== line);
            say(`${person}/${app}$ board ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n${lines.join('\n')}\n`);
          }
          resolve(out);
        });
      });
    const agent = (person, app) => {
      const act = (...args) => run(person, app, args);
      act.only = (keep, ...args) => run(person, app, args, keep);
      /** The work itself: a real commit, so a result has something to name. */
      act.work = (text, code) => {
        writeFileSync(path.join(clones[person], 'limits.mjs'), code);
        git(clones[person], 'add', 'limits.mjs');
        git(clones[person], 'commit', '-q', '-m', text);
        git(clones[person], 'push', '-q', 'origin', 'HEAD:main');
      };
      act.pull = () => git(clones[person], 'pull', '-q', 'origin', 'main');
      return act;
    };
    const alex = agent('Alex', 'Claude');
    const sam = agent('Sam', 'Codex');
    const named = (shown) => ['--result', / --result (\w+)/.exec(shown)?.[1] ?? ''];

    const task = 'api/rate-limits';
    for (const [file, code] of Object.entries(PROJECT)) writeFileSync(path.join(clones.Alex, file), code);
    await alex.only(false, 'init');
    git(clones.Alex, 'add', '-A');
    git(clones.Alex, 'commit', '-q', '-m', 'Add the agent board');
    git(clones.Alex, 'push', '-q', 'origin', 'HEAD:main');
    git(clones.Sam, 'pull', '-q', 'origin', 'main');

    say('Both agents go for the same task at the same moment. Git lets one in.\n');
    const [first] = await Promise.all([alex('claim', task), sam('claim', task)]);
    const [winner, other] = /is yours/.test(first) ? [alex, sam] : [sam, alex];
    say('It says done, and its tests pass. The other agent reads the result before believing it.\n');
    winner.work('Limit each user to 100 requests a minute', EARLY);
    await winner.only((line) => /waits|allowed|ended/.test(line), 'done', task, 'Limits each user to 100 requests a minute', '--run', 'node test.mjs');
    other.pull();
    const early = named(await other.only((line) => /Result by|^ +\| |proof$|If you check| --result /.test(line), 'show', task));
    say("The one who did the work can't confirm it. The other one tries what the tests don't, and sends it back.\n");
    await winner('confirm', task, 'Looks right to me', ...early);
    await other.only((line) => /got through|ended/.test(line), 'check', task, '--run', 'node two-servers.mjs');
    await other('reject', task, 'With two servers a user gets 200 requests, not 100', ...early);
    say('Now the other one takes it on, and learns what already failed before it starts.\n');
    await winner.only(false, 'claim', task);
    await winner('release', task, '--tried', 'A counter in memory: each server has its own', '--next', 'Keep one counter that every server sees');
    await other.only((line) => /is yours|tried$|next$|counter|Sent back|two servers/.test(line), 'claim', task);
    other.work('Keep the counter where every server sees it', FIXED);
    await other.only((line) => /waits/.test(line), 'done', task, 'One counter for all servers', '--run', 'node test.mjs', '--run', 'node two-servers.mjs');
    winner.pull();
    say('A different agent runs it, and only now is it done.\n');
    await winner.only((line) => /got through|ended/.test(line), 'check', task, '--run', 'node two-servers.mjs');
    const fixed = named(await winner.only((line) => / confirm .*--result /.test(line), 'show', task));
    await winner('confirm', task, 'Two servers now stop at 100 together', ...fixed);
    await alex.only((line) => !/What others/.test(line), 'status');
    if (page) {
      const { serve } = await import('./page.mjs');
      const { url, port, close } = await serve(openLog({ cwd: clones.Alex, ref: 'refs/agent-board/log', remote: 'origin' }), PORT);
      say(`The same board in your browser: ${url}${port === PORT ? '' : ` (${PORT} is in use)`}\nStop it with Ctrl-C.`);
      await stopped;
      close();
    } else {
      say('That ran on a throwaway repository, which is gone now. To see it in a browser: demo --page');
    }
  };
  let cut = false;
  try {
    cut = await Promise.race([story(), stopped]);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  if (cut) process.exit(); // whatever the story had started has nowhere left to run
}
