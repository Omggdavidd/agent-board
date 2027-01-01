import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, test } from 'node:test';
import { both, onlyIn, plain } from '../tool/compare.mjs';
import { readRuns, runReport, shows } from '../tool/rules.mjs';
import { exec, git, team } from './helpers.mjs';

const as = (name) => ({ env: { AGENT_BOARD_AS: name } });
const claude = as('Claude#1');
const codex = as('Codex#1');
const ok = (answer) => { assert.equal(answer.code, 0, answer.err || answer.out); return answer.out; };
const commit = (root, files) => {
  for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); }
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
};

test('what differs by itself from run to run is no difference', () => {
  const lines = (at, n) => plain(`started ${at} on http://localhost:${n}\n\u001b[32m✓\u001b[0m adds (${n % 90}ms)\nDuration  ${n / 100}s (transform ${n}ms)\n(node:${n}) a warning\nwrote /var/folders/wg/k_5m/T/run-${n}/x.txt and ${'/private/tmp/here'}/a.mjs:3\nid 3f2b8c1e-0000-4000-8000-${String(n).padStart(12, '0')}\n# duration_ms ${n}.25`, '/private/tmp/here');
  assert.deepEqual(lines('2027-01-01T04:10:11.123Z', 4123), lines('2027-01-02T14:09:01.9Z', 51877));
  assert.match(lines('10:11', 1).join('\n'), /<here>\/a\.mjs:3/, 'a place in the code stays');
  assert.deepEqual(plain('   Duration  1.02s (transform 43%, import 40%, tests 16%)'), plain('   Duration  980ms (tests 52%, import 30%, transform 17%)'));
  assert.notDeepEqual(plain('total 41'), plain('total 42'));
  assert.notDeepEqual(plain('/about/me'), plain('/about/me/'));
  assert.notDeepEqual(plain('200 {"id":12345}'), plain('200 {"id":54321}'));
  assert.deepEqual(onlyIn(['a', 'b', 'a'], ['a', 'b']), ['a'], 'one more of the same is a difference');
  assert.deepEqual(onlyIn(['a', 'b'], ['b', 'a']), [], 'another order is none');
});

test('the same tests twice on the same code are never called different', () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const run = () => plain(spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'test/known.test.mjs'], { encoding: 'utf8', env }).stdout);
  const first = run();
  assert.deepEqual([onlyIn(first, run()), first.length > 3], [[], true]);
});

test('what two runs say together', () => {
  const run = (code, lines = [], why = '') => ({ code, lines, why });
  const says = (a, b) => both(a, b).says;
  assert.equal(says(run(1), run(0)), 'fixed');
  assert.equal(says(run(0), run(1)), 'broken');
  assert.equal(says(run(1), run(1)), 'neither');
  assert.equal(says(run(0, ['a']), run(0, ['a'])), 'same');
  assert.equal(says(run(0, ['/a/ -> /a']), run(0, ['/a/ -> /'])), 'differs');
  for (const pair of [[run(1, [], 'could not start'), run(0)], [run(0), run(127, [], 'could not start')], [run(null, [], 'was stopped'), run(0)]]) assert.equal(says(...pair), 'unknown');
  const many = both(run(0, []), run(0, Array.from({ length: 40 }, (_, n) => `line ${n}`))).words;
  assert.match(many, /… 28 more/);
});

test('a run on the code before is kept with an answer, and an older copy leaves it out', () => {
  const [one] = readRuns([{ command: 'node a', code: 1, was: 0 }]);
  assert.deepEqual(one, { command: 'node a', code: 1, was: 0 });
  assert.deepEqual(readRuns([{ command: 'node a', code: null, was: 0 }, { command: 'b', code: 0, was: 999 }, { command: 'c', code: 0, was: 'x' }]), [{ command: 'node a', code: null }, { command: 'b', code: 0 }, { command: 'c', code: 0 }]);
  assert.deepEqual(readRuns([{ command: 'node a', code: 0, was: 1 }], { result: true }), [{ command: 'node a', code: 0 }], 'its author has --proves for that');
  assert.match(runReport({ ran: [one] }), /exit 1, and 0 on the code before/);
  assert.deepEqual(shows({ ran: [one, { command: 'node b', code: 0, was: 2 }, { command: 'node c', code: 0, was: 0 }] }), [['Passed before, fails now', 'node a'], ['Failed before, passes now', 'node b']]);
});

const WORDS = { 'end.mjs': "export const end = (path) => path.replace(/\\/$/, '') || '/';\n", 'package.json': '{"type":"module"}' };
async function handedIn(changes, before = WORDS) {
  const { clones: [alex] } = await team();
  commit(alex, before);
  git(alex, 'push', '-q', 'origin', 'HEAD:main');
  git(alex, 'switch', '-qc', 'fix');
  ok(await exec(alex, ['claim', 'a'], claude));
  commit(alex, changes);
  git(alex, 'push', '-q', 'origin', 'fix');
  ok(await exec(alex, ['done', 'a', 'Trims all of them', '--run', 'node -e 0'], claude));
  return { alex, compare: (...commands) => exec(alex, ['check', 'a', ...commands.flatMap((one) => ['--compare', one])], codex) };
}
const ask = (inputs) => `node --input-type=module -e "import { end } from './end.mjs'; for (const one of ${JSON.stringify(inputs).replaceAll('"', "'")}) console.log(one, end(one))"`;
const wants = (input, answer) => `node --input-type=module -e "import { end } from './end.mjs'; if (end('${input}') !== '${answer}') process.exit(3)"`;

describe('check --compare', { concurrency: 3 }, () => {
  it('tells what the change fixed, what it broke, and what nobody asked for', async () => {
    const { alex, compare } = await handedIn({ 'end.mjs': "export const end = (path) => path.replace(/\\/+$/, '').toLowerCase();\n" });
    const fixed = await compare(wants('/a//', '/a'));
    assert.match(ok(fixed), /this is what the change does/);
    const broken = await compare(wants('/', '/'));
    assert.equal(broken.code, 1);
    assert.match(broken.out, /the change broke this/);
    const asked = ok(await compare(ask(['/a', '/A', '/a/'])));
    assert.match(asked, /answers differently[^]*- before: \/A \/A\n- now: {4}\/A \/a\n/);
    assert.doesNotMatch(asked, /before: \/a/, 'what stayed the same is not shown');
    assert.match(ok(await compare(ask(['/a', '/b/']))), /says nothing about the change/);
    const [, result] = /reject a "<what is wrong>" --result (\w+)/.exec(asked);
    const back = ok(await exec(alex, ['reject', 'a', 'The root is an empty path now', '--result', result], codex));
    assert.match(back, /open again/);
    assert.match(ok(await exec(alex, ['show', 'a'])), /Passed before, fails now/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('can\'t tell when one of them never ran the code', async () => {
    const { compare } = await handedIn({ 'more.mjs': 'export const more = 1;\n', 'test/more.test.mjs': "import { more } from '../more.mjs';\nif (more !== 1) process.exit(1);\n" });
    const unknown = async (command, why) => { const ran = await compare(command); assert.match(ran.out, /Can't tell/, ran.err + ran.out); assert.match(ran.out, why); assert.equal(ran.code, 1); };
    await unknown('node nothing.mjs', /could not start/);
    await unknown('node test/more.test.mjs', /needs "more\.mjs", which isn't there/);
    await unknown('node --input-type=module -e "import \'no-such-package\'"', /could not start|needs "no-such-package"/);
    await unknown('node -e "if (("', /could not start/);
    await unknown('no-such-program --now', /could not start/);
  });

  it('runs in copies of its own, and keeps them out of --here', async () => {
    const { compare, alex } = await handedIn({ 'end.mjs': "export const end = (path) => path;\n" });
    // What the first one leaves behind isn't there for the other, nor in this folder.
    assert.match(ok(await compare('echo x >> left.txt; test $(grep -c x left.txt) -eq 1')), /passes on both/);
    assert.equal(existsSync(path.join(alex, 'left.txt')), false);
    const no = await exec(alex, ['check', 'a', '--here', '--compare', 'true'], codex);
    assert.equal(no.code, 2);
    assert.match(no.err, /clean copies of its own/);
  });
});
