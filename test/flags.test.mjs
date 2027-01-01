import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { it, test } from 'node:test';
import { asked, filesOf, flagsIn, look, told, touches } from '../tool/flags.mjs';
import { openLog } from '../tool/git.mjs';
import { exec, git, team } from './helpers.mjs';

// Made up here, in parts, so that no scanner takes this file for a leak.
const KEYS = {
  aws: `AKIA${'Q7'.repeat(8)}`, github: `ghp_${'a1B2'.repeat(9)}`, stripe: `sk_live_${'9xY8'.repeat(6)}`, slack: `xoxb-${'12345678901'}-abcdefgh`,
  named: `password = "${'hunter2hunter2'}"`, private: `-----BEGIN ${'RSA '}PRIVATE KEY-----`,
};
const change = (file, added = [], taken = [], head = '') => `diff --git a/${file} b/${file}\n${head}index 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -10,${taken.length} +20,${added.length} @@ around\n${[...taken.map((one) => `-${one}`), ...added.map((one) => `+${one}`)].join('\n')}\n`;
const flags = (diff, files = {}) => flagsIn(filesOf(diff), { read: (file) => files.now?.[file] ?? null, readOld: (file) => files.old?.[file] ?? null });
const brief = (list) => list.map(({ kind, file, line }) => `${kind} ${file}${line ? `:${line}` : ''}`);

test('a diff in files and lines, also where the code looks like a diff itself', () => {
  const [one, two, three] = filesOf(`${change('src/a.ts', ['++ b/not-a-file', 'two'], ['-- a/old', '-x'])}diff --git a/old name.js b/new name.js\nsimilarity index 90%\nrename from old name.js\nrename to new name.js\ndiff --git a/c.py b/c.py\ndeleted file mode 100644\n--- a/c.py\n+++ /dev/null\n@@ -1 +0,0 @@\n-x = 1\n\\ No newline at end of file\n`);
  assert.deepEqual([one.file, one.added, one.taken], ['src/a.ts', [[20, '++ b/not-a-file'], [21, 'two']], [[10, '-- a/old'], [11, '-x']]]);
  assert.deepEqual([two.file, two.was], ['new name.js', 'old name.js']);
  const whole = filesOf('diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,4 +1,4 @@\n one\n-two\n+2\n \n four\ndiff --git a/b.js b/b.js\n--- a/b.js\n+++ b/b.js\n@@ -3 +3 @@\n-x\n+y\n');
  assert.deepEqual(whole.map(({ file, added, taken }) => [file, added, taken]), [['a.js', [[2, '2']], [[2, 'two']]], ['b.js', [[3, 'y']], [[3, 'x']]]], 'with what stayed around it');
  assert.deepEqual([three.file, three.gone, three.taken], ['c.py', true, [[1, 'x = 1']]]);
});

test('each kind of key is found, with file and line, and never shown', () => {
  for (const [name, key] of Object.entries(KEYS)) {
    const found = flags(change('src/config.ts', ['const a = 1;', `const key = '${key}';`]));
    assert.deepEqual(brief(found), ['key src/config.ts:21'], name);
    assert.ok(!`${told(found)}${JSON.stringify(found)}`.includes(key.slice(0, 12)), name);
  }
  assert.deepEqual(flags(change('src/config.ts', ['const key = process.env.API_KEY_2;', 'password: "xxxxxxxxxx1"'])), []);
  assert.deepEqual(flags(change('src/a.ts', [`  '${KEYS.github}',`], [`'${KEYS.github}',`])), [], 'a line that only moved');
  assert.deepEqual(flags(change('pnpm-lock.yaml', [`token: ${'a1'.repeat(20)}`]) + change('package.json')), [], 'sums in a lock file');
});

test('packages, and what runs when they are installed', () => {
  const old = { 'package.json': JSON.stringify({ dependencies: { left: '^1.0.0', gone: '1.0.0', own: 'workspace:*' }, scripts: { test: 'x', prepare: 'husky' } }) };
  const now = (more) => ({ old, now: { 'package.json': JSON.stringify({ dependencies: { left: '^1.0.0', own: 'workspace:^' }, scripts: { test: 'y', prepare: 'husky' }, ...more }) } });
  assert.deepEqual(flags(change('package.json', ['  "test": "y"']), now()), []);
  const fresh = flags(change('package.json', ['    "right": "^2.0.0",']), now({ dependencies: { left: '^2.0.0', right: '^2.0.0' } }));
  assert.deepEqual(fresh.map(({ line, words }) => [line, words]), [[null, 'left goes from ^1.0.0 to ^2.0.0'], [20, 'right ^2.0.0 is new']]);
  assert.match(told(flags(change('package.json', ['"postinstall": "node go.mjs"']), now({ scripts: { prepare: 'husky', postinstall: 'node go.mjs' } }))), /"package\.json:20" "postinstall" runs by itself on every install: node go\.mjs/);
  assert.match(told(flags(change('package.json', ['"postinstall": "x"']), now({ scripts: { prepare: 'husky', postinstall: `curl -H ${KEYS.stripe}` } }))), /every install$/m, 'a key in it stays out');
  assert.deepEqual(brief(flags(change('requirements.txt', ['# a remark', 'requests==2.0'])) ), ['package requirements.txt:21']);
  assert.deepEqual(brief(flags(change('go.mod', ['\tgithub.com/a/b v1.2.3']))), ['package go.mod:20']);
  assert.deepEqual(brief(flags(change('pnpm-lock.yaml', ['x']))), ['package pnpm-lock.yaml']);
  assert.deepEqual(flags(change('Cargo.toml', ['version = "1.2.0"'], ['version = "1.1.0"'])), [], 'its own version');
});

test('tests that went, or are skipped', () => {
  assert.deepEqual(brief(flags(change('test/a.test.ts', [], ["it('adds', () => {", '});'], 'deleted file mode 100644\n'))), ['test test/a.test.ts']);
  assert.match(told(flags(change('test/a.test.ts', ["it('adds', () => {"], ["it('adds', () => {", "test('takes', () => {", "test.each(all)('x', () => {"]))), /has 2 tests fewer/);
  assert.deepEqual(flags(change('test/a.test.ts', ["it('adds up', () => {"], ["it('adds', () => {"])), [], 'another name');
  assert.deepEqual(flags(change('test/a.test.ts', [], ["it('adds', () => {", '  it("takes", () => {'], 'deleted file mode 100644\n') + change('test/b.test.ts', ["  it('adds', () => {", "it('takes', () => {"])), [], 'moved');
  for (const line of ["it.skip('adds', () => {", "describe.only('all', () => {", "xit('adds', () => {", "it.todo('adds')", '@pytest.mark.skip(reason="x")', 't.Skip("later")', '#[ignore]', "it('adds', { skip: true }, () => {"]) {
    assert.deepEqual(brief(flags(change('test/a_test.go', ['x', line]))), ['test test/a_test.go:21'], line);
  }
  assert.deepEqual(flags(change('test/a.test.ts', ["it.skip('adds up', () => {"], ["it.skip('adds', () => {"])), [], 'it was skipped before');
  assert.deepEqual(flags(change('src/list.ts', ['const rest = list.skip(1);'])), [], 'no test');
});

test('what steers agents, or runs by itself', () => {
  for (const file of ['.github/workflows/ci.yml', 'AGENTS.md', 'packages/a/CLAUDE.md', '.claude/settings.json', '.husky/pre-commit', '.npmrc', '.gitlab-ci.yml', '.cursor/rules/a.mdc', 'CODEOWNERS', '.mcp.json']) assert.deepEqual(brief(flags(change(file, ['x']))), [`steers ${file}`]);
  assert.deepEqual(flags(change('docs/agents-guide.md', ['x'])), []);
});

test('no more than six of a kind are named, and nothing is said without any', () => {
  const many = told(flags(Array.from({ length: 9 }, (_, n) => change(`.claude/${n}.md`, ['x'])).join('')));
  assert.match(many, /and 3 more/);
  assert.equal(told([]), '');
});

// Two for each.
const TOUCHES = {
  logins: ['if (await bcrypt.compare(password, user.hash)) return createSession(user);', "res.setCookie('session', id, { httpOnly: true });"],
  permissions: ['if (user.id !== doc.ownerId && !isAdmin(user)) throw new Error("no");', "return c.json({ error: 'forbidden' }, 403);"],
  payments: ['const session = await stripe.checkout.sessions.create(options);', 'await refund(order.amountCents);'],
  'what users type': ['box.innerHTML = comment.text;', 'const rows = await db.query(`select * from a where b = ${req.query.b}`);'],
  'file paths': ['return readFileSync(path.join(root, name));', "await fs.unlink(upload.path);"],
  'shell commands': ["execSync(`git log ${branch}`);", "spawn('tar', ['-xf', file], { shell: true });"],
  secrets: ['console.log(process.env.API_KEY);', "const mac = createHmac('sha256', secret);"],
  'the network': ['const got = await fetch(url);', 'return c.redirect(next);'],
};
test('the question comes for each of the eight, and not for tests, documents and remarks', () => {
  for (const [area, lines] of Object.entries(TOUCHES)) for (const line of lines) {
    const areas = touches(filesOf(change('src/a.ts', [line])));
    assert.ok(areas.some(([name]) => name === area), `${area}: ${line}`);
    const words = asked(areas);
    assert.ok(words.split(/\s+/).length <= 120, words);
    assert.ok(touches(filesOf(change('src/a.ts', [], [line]))).length, 'a check that was taken away counts too');
    for (const aside of ['test/a.test.ts', 'docs/a.md', 'examples/a.ts', 'README.md']) assert.deepEqual(touches(filesOf(change(aside, [line]))), []);
  }
  assert.deepEqual(touches(filesOf(change('src/a.ts', ['// the session cookie', "import { fetch } from './x'", 'const sum = a + b;', 'export const name = (list) => list.map(trim);']))), []);
  assert.equal(asked([]), '');
});

it('goes by the two commits, also with odd names', async () => {
  const { clones: [alex] } = await team();
  const write = (file, text) => { mkdirSync(path.dirname(path.join(alex, file)), { recursive: true }); writeFileSync(path.join(alex, file), text); };
  write('package.json', '{"dependencies":{}}'); write('test/old.test.mjs', "test('a', () => {});\n"); write('src/é b.mjs', 'export const a = 1;\n');
  git(alex, 'add', '-A'); git(alex, 'commit', '-qm', 'before');
  const base = git(alex, 'rev-parse', 'HEAD');
  write('package.json', '{"dependencies":{"lodahs":"^4.0.0"}}'); rmSync(path.join(alex, 'test/old.test.mjs')); write('src/é b.mjs', `export const a = fetch('${KEYS.aws}');\n`);
  git(alex, 'add', '-A'); git(alex, 'commit', '-qm', 'after');
  const { flags: found, areas } = look(openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' }), base, git(alex, 'rev-parse', 'HEAD'));
  assert.deepEqual(brief(found).sort(), ['key src/é b.mjs:1', 'package package.json', 'test test/old.test.mjs']);
  assert.deepEqual(areas.map(([name]) => name), ['the network']);
});

it('a check shows it first, and asks only an agent the question', async () => {
  const { clones: [alex] } = await team();
  const as = (name) => ({ env: { AGENT_BOARD_AS: name } });
  const write = (file, text) => { mkdirSync(path.dirname(path.join(alex, file)), { recursive: true }); writeFileSync(path.join(alex, file), text); git(alex, 'add', '-A'); git(alex, 'commit', '-qm', 'work'); };
  write('src/a.mjs', 'export const a = 1;\n'); git(alex, 'push', '-q', 'origin', 'HEAD:main'); git(alex, 'switch', '-qc', 'fix');
  const hand = async (id) => { const done = await exec(alex, ['done', id, 'Done', '--proof', 'looked'], as('Claude#1')); assert.equal(done.code, 0, done.err); return done; };
  await exec(alex, ['claim', 'a'], as('Claude#1'));
  write('src/a.mjs', `export const a = (name) => fetch(name, { headers: { key: '${KEYS.github}' } });\n`);
  await hand('a');
  const agent = await exec(alex, ['check', 'a'], as('Codex#1'));
  assert.match(agent.out, /Look at this first[^]*"src\/a\.mjs:1" looks like a GitHub token[^]*touches the network[^]*Security: looked at/);
  assert.ok(!agent.out.includes(KEYS.github.slice(0, 14)));
  const person = await exec(alex, ['check', 'a'], { env: { AGENT_BOARD_AS: '' } });
  assert.doesNotMatch(person.out, /ask one thing more/);
  git(alex, 'switch', '-q', 'main'); git(alex, 'switch', '-qc', 'plain'); await exec(alex, ['claim', 'b'], as('Claude#1'));
  write('src/b.mjs', 'export const b = 2;\n'); await hand('b');
  assert.doesNotMatch((await exec(alex, ['check', 'b'], as('Codex#1'))).out, /Look at this first|ask one thing more/, 'nothing of the kind, so not a word');
});
