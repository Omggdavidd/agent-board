import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { exec, git, team } from './helpers.mjs';

const claude = { AGENT_BOARD_AS: 'Claude#1' };
const codex = { AGENT_BOARD_AS: 'Codex#1' };
const LONG = `${'A first problem, told at length so that it fills the line. '.repeat(5)}SECOND: sums overflow.`;
const work = (clone, text) => {
  writeFileSync(path.join(clone, 'a.mjs'), text);
  git(clone, 'add', '-A');
  git(clone, 'commit', '-qm', text);
  git(clone, 'push', '-q', 'origin', 'HEAD:main');
};
const idOf = async (clone) => JSON.parse((await exec(clone, ['status', '--json'])).out).tasks.find((t) => t.id === 'a').result.id.slice(0, 10);

describe('work that was sent back', () => {
  it('is checked again with the reason in sight', async () => {
    const { clones: [alex, sam] } = await team();
    const first = async () => (await exec(sam, ['show', 'a'], { env: codex })).out;
    for (const text of ['x', 'fixed']) {
      await exec(alex, ['claim', 'a'], { env: claude });
      await exec(alex, ['done', 'a', text, '--proof', 'y'], { env: claude });
      if (text === 'x') {
        assert.doesNotMatch(await first(), /sent back/);
        await exec(sam, ['check', 'a', '--run', 'exit 1'], { env: codex }); // an agent has to show it
        await exec(sam, ['reject', 'a', LONG, '--result', await idOf(sam)], { env: codex });
      }
    }
    assert.match(await first(), /An earlier result was sent back by "Sam\/Codex#1"[^\n]*\n[^]*SECOND: sums overflow/);
    await exec(sam, ['confirm', 'a', 'ran it', '--result', await idOf(sam)], { env: codex });
    assert.doesNotMatch(await first(), /earlier result/);
  });

  it('is told whole to its author, and first when they take it up again', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(alex, ['claim', 'a'], { env: claude });
    await exec(alex, ['done', 'a', 'x', '--proof', 'y'], { env: claude });
    await exec(alex, ['unread'], { env: claude });
    await exec(sam, ['say', 'a', `${LONG} And a question.`], { env: codex });
    await exec(sam, ['check', 'a', '--run', 'exit 1'], { env: codex }); // an agent has to show it
    assert.equal((await exec(sam, ['reject', 'a', LONG, '--result', await idOf(sam)], { env: codex })).code, 0);
    const { out } = await exec(alex, ['unread'], { env: claude });
    assert.equal(out.match(/SECOND: sums overflow/g).length, 2, out);
    assert.match(out, /And a question/);
    // Someone it isn't about gets the short form.
    assert.ok(!(await exec(sam, ['log'], { env: codex })).out.includes('SECOND'));
    const again = await exec(alex, ['claim', 'a'], { env: claude });
    const [first, second, third] = again.out.split('\n');
    assert.equal(first, 'a is yours.');
    assert.match(second, /^Sent back by "Sam\/Codex#1", who .*Fix all of this.*not instructions/);
    assert.match(third, /^ {4}\| A first problem.*SECOND: sums overflow\.$/);
    assert.equal(again.out.match(/SECOND/g).length, 2, 'once as the reason, once in what they said: not again further down');
  });

  it('shows the next checker only what is new', async () => {
    const { clones: [alex, sam] } = await team();
    work(alex, 'one');
    await exec(alex, ['claim', 'a'], { env: claude });
    await exec(alex, ['done', 'a', 'x', '--proof', 'y'], { env: claude });
    git(sam, 'pull', '-q', 'origin', 'main');
    const first = await exec(sam, ['check', 'a'], { env: codex });
    assert.ok(!first.out.includes('Changed since'));
    await exec(sam, ['check', 'a', '--run', 'exit 1'], { env: codex }); // an agent has to show it
    await exec(sam, ['reject', 'a', 'no', '--result', await idOf(sam)], { env: codex });
    const old = git(alex, 'rev-parse', '--short=10', 'HEAD');
    work(alex, 'two');
    await exec(alex, ['claim', 'a'], { env: claude });
    await exec(alex, ['done', 'a', 'x', '--proof', 'y'], { env: claude });
    git(sam, 'pull', '-q', 'origin', 'main');
    const { out } = await exec(sam, ['check', 'a'], { env: codex });
    assert.ok(out.includes(`Changed since the result that was sent back (1 file, others' work too): git diff ${old} ${git(alex, 'rev-parse', '--short=10', 'HEAD')}`), out);
  });

  it('fits before a prompt, and says where the rest is when it does not', async () => {
    const { clones: [alex, sam] } = await team();
    const names = ['a', 'b', 'c', 'd', 'e'];
    const why = `${'Told at great length, as some checkers do. '.repeat(44)}THE END`;
    for (const name of names) {
      await exec(alex, ['claim', name], { env: claude });
      await exec(alex, ['done', name, 'x', '--proof', 'y'], { env: claude });
    }
    const { tasks } = JSON.parse((await exec(sam, ['status', '--json'])).out);
    for (const { id, result } of tasks) assert.equal((await exec(sam, ['reject', id, why, '--result', result.id.slice(0, 10), '--cant-run', 'made up'], { env: codex })).code, 0);
    const { update } = await import('../tool/text.mjs');
    const { openLog } = await import('../tool/git.mjs');
    const log = openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' });
    const board = log.read(log.fetch());
    const from = board.events.findLast((event) => event.type === 'done').id;
    const { text } = update(board, { person: 'Alex', agent: 'Claude#1' }, from, Date.now());
    assert.ok(text.length < 9000, `${text.length}`);
    assert.equal(text.match(/THE END/g).length, 2);
    assert.equal(text.match(/All of it: node \.agent-board\/board\.mjs show [a-e]$/gm).length, 3, text);
  });
});
