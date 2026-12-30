import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { openLog } from '../tool/git.mjs';
import { git, repo } from './helpers.mjs';

const REF = 'refs/agent-board/log';
const base = mkdtempSync(path.join(tmpdir(), 'agent-board-race-'));
after(() => rmSync(base, { recursive: true, force: true }));

const team = (n) => repo({ people: Array.from({ length: n }, (_, i) => `p${i}`) });
const log = (cwd) => openLog({ cwd, ref: REF, remote: 'origin' });

const worker = path.join(base, 'worker.mjs');
writeFileSync(
  worker,
  `import { openLog } from ${JSON.stringify(new URL('../tool/git.mjs', import.meta.url).href)};
const [cwd, person, task] = process.argv.slice(2);
try {
  openLog({ cwd, ref: '${REF}', remote: 'origin' }).append(() => ({ type: 'claim', who: { person }, task }));
  console.log('got it');
} catch (error) { console.log(error.constructor.name + ': ' + error.message); }`,
);
const race = (jobs) =>
  Promise.all(
    jobs.map(
      (args) =>
        new Promise((resolve) => {
          const child = spawn(process.execPath, [worker, ...args]);
          let out = '';
          child.stdout.on('data', (chunk) => (out += chunk));
          child.stderr.on('data', (chunk) => (out += chunk));
          child.on('close', () => resolve(out.trim()));
        }),
    ),
  );

describe('writing at the same time', { concurrency: true }, () => {
  it("never tells two agents they both won when they write the same words", async () => {
    const { clones } = team(6);
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    for (const clone of clones) git(clone, 'config', 'user.name', 'Same'), git(clone, 'config', 'user.email', 'same@example.test');
    const said = await race(clones.map((clone) => [clone, 'Same', 'twin']));
    const { events } = log(clones[0]).read(log(clones[0]).fetch());
    assert.equal(events.filter((e) => e.task === 'twin').length, said.filter((line) => line === 'got it').length);
  });

  it('lets exactly one of eight have the task, and tells the rest who won', async () => {
    const { clones } = team(8);
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    const said = await race(clones.map((clone, i) => [clone, `P${i}`, 'the-task']));
    const won = said.filter((line) => line === 'got it');
    assert.equal(won.length, 1, said.join('\n'));
    const board = log(clones[0]).read(log(clones[0]).fetch());
    const winner = board.tasks.get('the-task').holder.person;
    for (const line of said) if (line !== 'got it') assert.match(line, new RegExp(`^Refused: "${winner}" already has the-task`));
  });

  it('loses nothing when eight write different things, even on an empty board or in one clone', async () => {
    const { remote, clones } = team(4);
    const said = await race(Array.from({ length: 8 }, (_, i) => [clones[i % 4], `P${i}`, `task-${i}`]).map((job) => job));
    // On an empty board `append` refuses to create one, so seed first when nobody could.
    assert.ok(said.every((line) => /no board/.test(line)));
    log(clones[0]).append(() => ({ type: 'add', who: { person: 'Host' }, task: 'setup' }), { create: true });
    const again = await race(Array.from({ length: 8 }, (_, i) => [clones[i % 4], `P${i}`, `task-${i}`]));
    assert.deepEqual(again, Array(8).fill('got it'));
    const board = log(clones[0]).read(log(clones[0]).fetch());
    assert.equal(board.tasks.size, 9);
    assert.equal(git(remote, 'rev-list', '--count', '--min-parents=2', REF), '0');
  });
});
