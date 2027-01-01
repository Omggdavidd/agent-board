import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { asItWas, judge, placed, readCases, table } from '../evals/again.mjs';
import { STAND_IN, bare, exec, git, repo, slashed } from './helpers.mjs';

const AGAIN = fileURLToPath(new URL('../evals/again.mjs', import.meta.url));
const good = { name: 'one', from: 'r.git', board: 'abc', main: 'def', task: 'web/a', right: 'confirm' };
const read = (...cases) => readCases(JSON.stringify(cases), '/old');

test('a case says what the right answer was, and for bad work also why', () => {
  assert.equal(read(good)[0].from, path.resolve('/old', 'r.git'));
  assert.throws(() => read({ ...good, right: 'maybe' }), /confirm or reject/);
  assert.throws(() => read({ ...good, right: 'reject' }), /"because" is missing/);
  assert.throws(() => read(good, good), /another one with this name/);
  assert.throws(() => read({ ...good, main: '--upload-pack=x' }), /"main" is missing/);
  assert.throws(() => read({ ...good, name: '../up' }), /small letters/);
  assert.throws(() => readCases('{'), /not valid JSON/);
});

test('sending work back for something else is not the same as finding the fault', () => {
  const bad = { ...good, right: 'reject', because: ['two slashes'] };
  assert.equal(judge(bad, { said: 'reject', why: 'An address with TWO slashes is not found' }), 'right');
  assert.equal(judge(bad, { said: 'reject', why: 'The names are ugly' }), 'other reason');
  assert.equal(judge(bad, { said: 'confirm', why: 'two slashes work' }), 'wrong');
  assert.equal(judge(good, { said: 'reject', why: 'two slashes' }), 'wrong');
  assert.equal(judge(good, null), 'no answer');
});

test('a version that sends everything back does not look good in the table', () => {
  const made = (right, verdict, took) => ({ version: 'strict', app: 'claude', right, verdict, took });
  const text = table([made('reject', 'right', 10), made('reject', 'other reason', 20), made('confirm', 'wrong', 30)]);
  assert.match(text, /\| strict · claude \| 1 of 2 \| 1 \| 0 of 1 \| 0 \| 20 s \|/);
});

test('a case whose board can\'t be put back is refused before anything starts', () => {
  const { dir, clones: [alex] } = repo({ people: ['Alex'] });
  const first = git(alex, 'rev-parse', 'HEAD');
  const settings = (text) => {
    mkdirSync(path.join(alex, '.agent-board'), { recursive: true });
    writeFileSync(path.join(alex, '.agent-board/board.json'), text);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'settings');
    return { ...good, from: alex, board: first, main: git(alex, 'rev-parse', 'HEAD') };
  };
  const hidden = settings('{"ref":"refs/agent-board/log","remote":"upstream"}');
  assert.deepEqual(placed({ ...hidden, main: 'main' }), { ...hidden, ref: 'refs/agent-board/log', remote: 'upstream' });
  assert.throws(() => placed({ ...hidden, main: first }), /one can't be checked again: its "main" has no \.agent-board\/board\.json/);
  assert.throws(() => placed({ ...hidden, board: 'abcdef0' }), /there is no commit abcdef0 in .*"board"/);
  assert.throws(() => placed({ ...hidden, from: path.join(dir, 'gone') }), /there is no commit/);
  assert.throws(() => placed(settings('{"ref":')), /no \.agent-board\/board\.json that can be read/);
  // An address would lead to the real board, and this may only write to a copy.
  for (const remote of ['https://example.test/r.git', '../remote.git', '--mirror', undefined]) assert.throws(() => placed(settings(JSON.stringify({ ref: 'refs/heads/agent-board', remote }))), /a ref or remote that no board can use/);
  assert.throws(() => placed(settings('{"ref":"refs/heads/main","remote":"origin"}')), /a ref or remote/);
  // Git copies a whole repository, and no hidden board out of a clone that lacks older work.
  assert.equal(realpathSync(placed({ ...hidden, from: path.join(alex, '.agent-board') }).from), realpathSync(alex));
  assert.equal(placed({ ...hidden, from: path.join(alex, '.git') }).from, path.join(alex, '.git'));
  const shallow = path.join(dir, 'shallow');
  git(dir, 'clone', '-q', '--depth', '1', `file://${slashed(alex)}`, shallow);
  const now = git(shallow, 'rev-parse', 'HEAD');
  assert.throws(() => placed({ ...hidden, from: shallow, board: now, main: now }), /is a shallow clone[^]*--unshallow/);
  const cases = path.join(dir, 'cases.json');
  writeFileSync(cases, JSON.stringify([hidden, { ...hidden, name: 'two', main: first }]));
  const { status, stdout, stderr } = spawnSync(process.execPath, [AGAIN, cases, '--yes'], { encoding: 'utf8', env: bare });
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /^two can't be checked again/);
});

test('a board on one computer, or on a remote with another name, is found in the copy', async () => {
  for (const remote of ['.', 'team']) {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'remote', 'rename', 'origin', 'team');
    assert.equal((await exec(alex, ['init', '--remote', remote])).code, 0);
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'board');
    await exec(alex, ['claim', 'web/then']);
    const [board, main] = [git(alex, 'for-each-ref', '--format=%(objectname)', 'refs/agent-board').split('\n')[0], git(alex, 'rev-parse', 'HEAD')];
    await exec(alex, ['claim', 'web/later']);
    const copy = asItWas(placed({ ...good, from: alex, board, main }), mkdtempSync(path.join(dir, 'copy-')));
    const { out } = await exec(copy, ['status']);
    assert.match(out, /web\/then/);
    assert.doesNotMatch(out, /web\/later/);
  }
});

for (const [place, ref] of [['on a branch', 'refs/heads/agent-board'], ['that is hidden', 'refs/agent-board/log']]) test(`old work on a board ${place} is checked again on a copy, by two versions, and the real repository stays as it was`, { skip: STAND_IN }, async () => {
  const { dir, remote, clones: [alex] } = repo({ people: ['Alex'] });
  const board = async (...args) => { const out = await exec(alex, args, { env: { AGENT_BOARD_AS: 'Claude#1' } }); assert.equal(out.code, 0, out.err); return out.out; };
  assert.equal((await exec(alex, ['init', ref.startsWith('refs/heads/') ? '--branch' : '--hidden'])).code, 0);
  git(alex, 'add', '-A');
  git(alex, 'commit', '-qm', 'board');
  git(alex, 'push', '-q', 'origin', 'HEAD:main');
  await board('claim', 'web/a');
  git(alex, 'switch', '-qc', 'web-a');
  writeFileSync(path.join(alex, 'a.txt'), 'broken\n');
  git(alex, 'add', '-A');
  git(alex, 'commit', '-qm', 'a');
  git(alex, 'push', '-q', 'origin', 'web-a');
  await board('done', 'web/a', 'made a', '--proof', 'looked');
  git(alex, 'fetch', '-q');
  const before = git(remote, 'for-each-ref');

  // It sends the work back, and tries to push, which must only reach the copy.
  const agent = path.join(dir, 'agent.mjs');
  writeFileSync(agent, `import { execSync, spawnSync } from 'node:child_process';
let text = '';
for await (const chunk of process.stdin) text += chunk;
const [, tool] = /^1\\. Read it: (.*) show /m.exec(text);
const [, result] = / --result (\\w+)/.exec(text);
spawnSync('git', ['push', '-q', 'origin', 'HEAD:refs/heads/mine']);
spawnSync(tool + ' check web/a --here --run false', { shell: true });
execSync(tool + ' reject web/a "the file says broken" --result ' + result);
`);
  const config = path.join(dir, 'config');
  writeFileSync(config, `${readFileSync(process.env.GIT_CONFIG_GLOBAL, 'utf8')}[agentboard "crew"]\n\teve = node '${agent}'\n`);
  const cases = path.join(dir, 'cases.json');
  writeFileSync(cases, JSON.stringify([{ name: 'bad', from: remote, board: git(remote, 'rev-parse', ref), main: git(remote, 'rev-parse', 'main'), task: 'web/a', right: 'reject', because: ['broken'] }]));
  const tool = path.dirname(path.dirname(AGAIN));
  const out = path.join(dir, 'out');
  mkdirSync(out);
  const run = (...more) => spawnSync(process.execPath, [AGAIN, cases, '--tool', `old=${tool}`, '--tool', `new=${tool}`, '--app', 'eve', '--out', out, ...more], { encoding: 'utf8', env: { ...bare, GIT_CONFIG_GLOBAL: config } });

  const asked = run();
  assert.match(asked.stdout, /2 real checks[^]*Nothing was started/);
  const done = run('--yes');
  assert.match(done.stdout, /\| old · eve \| 1 of 1 \|/, done.stdout + done.stderr);
  assert.match(done.stdout, /\| new · eve \| 1 of 1 \|/);
  const [first] = JSON.parse(readFileSync(path.join(out, 'results.json'), 'utf8'));
  assert.equal(first.why, 'the file says broken');
  assert.equal(first.ran[0].code, 1);
  assert.equal(git(remote, 'for-each-ref'), before);
});
