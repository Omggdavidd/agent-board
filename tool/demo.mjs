// Two people's agents on one throwaway repository, using the real commands. Nothing leaves this computer.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLog } from './git.mjs';

const BOARD = fileURLToPath(new URL('./board.mjs', import.meta.url));

export async function play(say, { page = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'agent-board-demo-'));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(CLAUDE|CODEX|OPENCODE|GEMINI|COPILOT|AGENT_BOARD|GIT_)/.test(key)));
  try {
    const remote = path.join(dir, 'team.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
    const clones = {};
    for (const person of ['Alex', 'Sam']) {
      clones[person] = path.join(dir, person.toLowerCase(), 'shop');
      git(dir, 'clone', '-q', remote, clones[person]);
      git(clones[person], 'config', 'user.name', person);
      git(clones[person], 'config', 'user.email', `${person.toLowerCase()}@example.test`);
    }
    const run = (person, app, args, quiet = false) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [BOARD, ...args], { cwd: clones[person], env: { ...env, AGENT_BOARD_AS: app } });
        let out = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.stderr.on('data', (chunk) => (out += chunk));
        child.on('close', () => {
          if (!quiet) say(`${person}/${app}$ board ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n${out.trim().replace(/^/gm, '   ')}\n`);
          resolve(out);
        });
      });
    const alex = (...args) => run('Alex', 'Claude', args);
    const sam = (...args) => run('Sam', 'Codex', args);
    /** What a checker does first: reads the result, which names it. */
    const result = async (person, app) => ['--result', / --result (\w+)/.exec(await run(person, app, ['show', task], true))?.[1] ?? ''];

    const task = 'api/rate-limits';
    await run('Alex', 'Claude', ['init'], true);
    git(clones.Alex, 'add', '-A');
    git(clones.Alex, 'commit', '-q', '-m', 'Add the agent board');
    git(clones.Alex, 'push', '-q', 'origin', 'HEAD:main');
    git(clones.Sam, 'pull', '-q', 'origin', 'main');

    say('Both agents go for the same task at the same moment. Git lets one in.\n');
    const [first] = await Promise.all([alex('claim', task), sam('claim', task)]);
    const [winner, other] = /is yours/.test(first) ? [alex, sam] : [sam, alex];
    say('It says done too early. The other agent checks, and sends it back.\n');
    await winner('done', task, 'Limits each user to 100 requests a minute', '--proof', 'npm test: 12 passed');
    const early = await result('Alex', 'Claude');
    await winner('confirm', task, 'Looks right to me', ...early);
    await other('reject', task, 'Two servers each allow 100, so a user gets 200. Run it with two.', ...early);
    say('It stops, and leaves what it learned. The other one carries on from there.\n');
    await winner('claim', task);
    await winner('finding', 'memory-counter', 'A counter in memory is per server, so limits double with two servers', '--state', 'dead', '--task', task);
    await winner('release', task, '--tried', 'A counter in memory: wrong with two servers', '--next', 'Keep the counter in Redis');
    await other('claim', task);
    await other('done', task, 'Moved the counter to Redis', '--proof', 'two servers, 150 requests: 100 passed, 50 refused');
    await winner('confirm', task, 'Ran two servers myself: request 101 was refused', ...(await result('Alex', 'Claude')));
    await alex('status');
    if (page) {
      const { serve } = await import('./page.mjs');
      const { url } = await serve(openLog({ cwd: clones.Alex, ref: 'refs/agent-board/log', remote: 'origin' }), 4777);
      say(`The same board in your browser: ${url}\nStop it with Ctrl-C.`);
      await new Promise((resolve) => process.once('SIGINT', resolve));
    } else {
      say('That ran on a throwaway repository, which is gone now. To see it in a browser: demo --page');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
