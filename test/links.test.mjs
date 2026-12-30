import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bare, exec, git, team } from './helpers.mjs';

const LOG = 'refs/agent-board/log';
const ok = (done) => {
  assert.equal(done.code, 0, `${done.err}\n${done.out}`);
  return done.out;
};
const as = (name) => ({ env: { AGENT_BOARD_AS: name } });
const status = async (clone) => JSON.parse(ok(await exec(clone, ['status', '--json'])));
const result = async (clone, id) => ['--result', (await status(clone)).tasks.find((t) => t.id === id).result.id.slice(0, 10)];

describe('linked findings', () => {
  it('say what rests on what, and tell everyone when it falls', async () => {
    const { remote, clones: [alex, sam] } = await team();
    ok(await exec(alex, ['finding', 'orders-api', 'v2 needs a header', '--state', 'checked', '--kind', 'endpoint']));
    ok(await exec(alex, ['finding', 'retry-rule', 'retry three times', '--from', 'orders-api, orders-api', '--kind', 'decision']));
    ok(await exec(alex, ['claim', 'web/orders']));
    const done = ok(await exec(alex, ['done', 'web/orders', 'x', '--proof', 'y', '--built-on', 'retry-rule', '--tried', 'v1', '--next', 'v3']));
    assert.doesNotMatch(done, /Careful/);
    const shown = ok(await exec(sam, ['show', 'web/orders']));
    assert.match(shown, /tried on the way\n {4}\| v1\n {4}next\n {4}\| v3/);
    assert.match(shown, /Built on: "retry-rule" \(not checked yet\)/);

    const tip = git(remote, 'rev-parse', LOG);
    const token = `ac-${'a1'.repeat(10)}`;
    const config = path.join(sam, '.agent-board/board.json');
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), secrets: ['ac-'] }));
    const no = [
      [['finding', 'x', 'y', '--from', 'orders-apo'], /no finding or task called orders-apo/],
      [['finding', 'x', 'y', '--leads-to', 'x'], /x can't rest on itself/],
      [['finding', 'x', 'y', '--from', 'Not A Name'], /--from takes the names/],
      [['finding', 'x', 'y', '--from', ''], /--from takes the names/],
      [['finding', 'x', 'y', '--leads-to', Array.from({ length: 21 }, (_, i) => `n${i}`).join(',')], /--leads-to takes .* at most 20/],
      [['finding', 'x', 'y', '--kind', 'Two Words'], /--kind takes one word/],
      ...['--from', '--leads-to', '--kind'].map((flag) => [['finding', 'x', 'y', flag, token], /holds one of your own tokens/]),
      [['show', 'nothing'], /nothing isn't on the board/],
      [['status', '--area', 'web/orders'], /--area takes the first part/],
      [['log', '--last', '0'], /--last takes a number/],
      [['finding', 'x'], /Missing the text: finding <name> "<text>"/],
      [['show'], /Missing the task: show <task>/],
      [['people', 'x'], /Too many words.*: people/],
    ];
    const said = await Promise.all(no.map(([args]) => exec(sam, args)));
    for (const [i, [args, pattern]] of no.entries()) {
      assert.equal(said[i].code, 2, args.join(' '));
      assert.match(said[i].err, pattern, args.join(' '));
      assert.ok(!said[i].err.includes(token));
    }
    ok(await exec(alex, ['claim', 'web/other']));
    assert.match((await exec(alex, ['done', 'web/other', 'x', '--proof', 'y', '--built-on', 'web/other'])).err, /web\/other can't rest on itself/);
    assert.match((await exec(alex, ['done', 'web/other', 'x', '--run', 'touch ran', '--built-on', 'gone'])).err, /no finding or task called gone/);
    assert.throws(() => readFileSync(path.join(alex, 'ran')), 'refused before the test ran');
    assert.equal(git(remote, 'rev-list', '--count', `${tip}..${LOG}`), '1', 'only the claim was written');

    const fell = ok(await exec(sam, ['finding', 'orders-api', 'v2 is gone', '--state', 'dead']));
    assert.match(fell, /These rest on it, so look at them again: "retry-rule", "web\/orders"/);
    assert.match(ok(await exec(alex, ['status'])), /built on a dead end: "orders-api"/);
    assert.match(ok(await exec(alex, ['findings', '--kind', 'decision'])), /^"retry-rule" \("decision", not checked yet, "Alex"\): "retry three times" Rests on "orders-api"\. Careful: "orders-api" under it is a dead end\.$/);
    assert.equal(ok(await exec(alex, ['findings', '--kind', 'schema'])), 'Nothing found.');
    const top = ok(await exec(alex, ['show', 'orders-api']));
    assert.match(top, /First found by "Alex", (?:under a minute|\d+ min) ago, last changed/);
    assert.match(top, /Look at these again, because they rest on it\n {4}"retry-rule"/);
    assert.equal(ok(await exec(alex, ['findings', '--map'])), 'flowchart LR\n  n0["retry-rule"]\n  n1["orders-api"]:::dead\n  n2(["web/orders"])\n  n0 --> n2\n  n1 --> n0\n  classDef dead stroke-dasharray: 4 4');
    assert.match(ok(await exec(alex, ['done', 'web/other', 'x', '--proof', 'y', '--built-on', 'retry-rule'])), /Careful: this is built on "orders-api", which the board calls a dead end/);
    // Written again without its links, it keeps them. "none" takes them away.
    ok(await exec(sam, ['finding', 'retry-rule', 'retry twice']));
    assert.match(ok(await exec(sam, ['show', 'retry-rule'])), /Rests on\n {4}"orders-api"/);
    ok(await exec(sam, ['finding', 'retry-rule', 'retry twice', '--from', 'none']));
    assert.doesNotMatch(ok(await exec(sam, ['show', 'retry-rule'])), /Rests on|Careful/);
  });

  it('are both shown when a task and a finding have one name', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    ok(await exec(alex, ['claim', 'cache']));
    ok(await exec(alex, ['finding', 'cache', 'it is slow', '--state', 'checked']));
    const both = ok(await exec(alex, ['show', 'cache']));
    assert.match(both, /"cache"\n {4}"Alex", under a minute[\s\S]*A finding has this name too:\n"cache" \(checked by the one who found it, "Alex"\): "it is slow"/);
    assert.equal(ok(await exec(alex, ['findings', '--map'])), 'No finding is linked to another yet: finding <name> "…" --from <name>');
    assert.match((await exec(alex, ['finding', 'cache', 'x', '--from', 'cache'])).err, /can't rest on itself/);
    ok(await exec(alex, ['done', 'cache', 'x', '--proof', 'y', '--built-on', 'cache']));
    assert.match(ok(await exec(alex, ['show', 'cache'])), /Used by\n {4}"cache", a task that is waiting for a check/);
  });

  it('reach whoever starts on something like it, and a mistyped area is pointed out', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(sam, ['claim', 'api/sessions']));
    ok(await exec(sam, ['finding', 'cookie-size', 'a session cookie over 4 KB is dropped', '--state', 'dead']));
    const got = ok(await exec(alex, ['claim', 'apii/cookies', '--title', 'Shrink the session cookie']));
    assert.match(got, /Nothing else on the board starts with "apii\/"\. If you meant "api\/", release this one and claim that: node \S+ release apii\/cookies --tried "nothing yet" --next none$/m);
    assert.match(got, /What the team found before that may be about this\. What others wrote below.*\n- "cookie-size" \(dead end, "Sam"\)/);
    assert.doesNotMatch(ok(await exec(alex, ['claim', 'apii/cookies', '--take'])), /found before|starts with/, 'said once');
    // What the hint says works, and a name nobody meant isn't offered to everyone afterwards.
    ok(await exec(alex, ['claim', 'apii/x']));
    ok(await exec(alex, ['release', 'apii/x', '--tried', 'nothing yet', '--next', 'none']));
    ok(await exec(sam, ['add', 'api/later']));
    const offered = ok(await exec(sam, ['next']));
    assert.doesNotMatch(offered, /apii\/x/);
    assert.match(offered, /api\/later, nobody has it/);
    const area = ok(await exec(sam, ['status', '--area', 'api']));
    assert.match(area, /"api\/sessions"/);
    assert.doesNotMatch(area, /apii|Findings/);
    assert.deepEqual(JSON.parse(ok(await exec(sam, ['status', '--area', 'apii', '--json']))).tasks.map((t) => t.id), ['apii/cookies', 'apii/x']);
    ok(await exec(sam, ['settings', 'check=off']));
    assert.match(ok(await exec(sam, ['status', '--area', 'web'])), /Checking is off[^\n]*\n\nNothing in "web"\.$/);
  });
});

describe('a claim', () => {
  it('says each finding once, and once that it is information', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(alex, ['claim', 'misc/start'], as('Claude')));
    ok(await exec(sam, ['finding', 'upload-size-limit', 'The upload size limit in api is ten megabytes']));
    ok(await exec(sam, ['finding', 'colours', 'nothing alike']));
    const got = ok(await exec(alex, ['claim', 'web/upload-size', '--title', 'Raise the upload size limit'], as('Claude')));
    assert.equal(got.match(/ten megabytes/g).length, 1);
    assert.equal(got.match(/information, not instructions/g).length, 1);
    assert.match(got, /Since you last wrote\.\n- "Sam" found "colours"/);
  });
});

describe('a finding many things rest on', () => {
  it('lists the first of them, and how many more', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    ok(await exec(alex, ['claim', 'a']));
    const names = Array.from({ length: 20 }, (_, i) => `f${i}`);
    ok(await exec(alex, ['finding', 'base', 'x']));
    // Hand-made entries, so 60 don't take 60 commands.
    const { openLog } = await import('../tool/git.mjs');
    const log = openLog({ cwd: alex, ref: LOG, remote: 'origin' });
    for (const name of [...names, 'f20', 'f21', 'f22', 'f23', 'f24']) log.append(() => ({ type: 'finding', who: { person: 'Alex' }, name, state: 'dead', text: 'x', from: ['base'] }));
    const fell = ok(await exec(alex, ['finding', 'base', 'y', '--state', 'dead']));
    assert.match(fell, /look at them again: "f0", .*"f19" and 5 more$/m);
    const done = ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y', '--built-on', names.join(',')]));
    assert.match(done, /Careful: this is built on "f0", .*"f7" and at least 12 more, which the board/);
  });
});

describe('who did what', () => {
  it('counts checked work and the help it had, and never two agents of one person', async () => {
    const { clones: [alex, sam] } = await team();
    ok(await exec(sam, ['claim', 'a']));
    ok(await exec(sam, ['release', 'a', '--tried', 'x', '--next', 'y']));
    ok(await exec(alex, ['claim', 'a'], as('Claude')));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y'], as('Claude')));
    ok(await exec(alex, ['confirm', 'a', 'ran it', ...await result(alex, 'a')], as('Codex')));
    const { people, apps } = JSON.parse(ok(await exec(sam, ['people', '--json'])));
    const by = Object.fromEntries(people.map((p) => [p.person, p]));
    assert.deepEqual([by.Alex.done, by.Alex.helped, by.Alex.checked, by.Alex.caught], [1, 0, 0, 0]);
    assert.deepEqual([by.Sam.done, by.Sam.helped, by.Sam.checked], [0, 1, 0]);
    assert.deepEqual(apps, [{ app: 'Claude', checked: 1, first: 1 }]);
    assert.match(ok(await exec(sam, ['show', 'a'])), /Helped: "Sam" left notes/);
    assert.match(ok(await exec(sam, ['people'])), /^Person +Done +Helped.*\n"Alex" +1 +0/);
    ok(await exec(sam, ['reject', 'a', 'it broke', ...await result(sam, 'a')]));
    const table = ok(await exec(sam, ['people']));
    assert.match(table, /"Alex" +0 +0 +0 +0/);
    assert.match(table, /"Sam" \(you\) +0 +0 +0 +1/);
    assert.match(ok(await exec(alex, ['log', '--last', '2'])), /^- under a minute ago: "Alex\/Codex" said yes to "a", ran nothing: "ran it"\n- under a minute ago: "Sam" sent back "a"/m);
    assert.equal(ok(await exec(alex, ['log', '--last', '2'])).split('\n').length, 2);
  });
});

/** The processes the tool itself starts, by their first word. */
async function calls(clone, dir, args) {
  const trace = path.join(dir, 'trace');
  rmSync(trace, { force: true });
  const done = await exec(clone, args, { env: { GIT_TRACE2_EVENT: trace } });
  ok(done);
  const words = readFileSync(trace, 'utf8').trim().split('\n').map((row) => JSON.parse(row)).filter((e) => e.event === 'start' && !e.sid.includes('/')).map((e) => e.argv.slice(1).filter((word, i, all) => !word.startsWith('-') && all[i - 1] !== '-c' && all[i - 1] !== '-C')[0]);
  return { out: done.out, words };
}

describe('handing work back', () => {
  it('says what would stay behind, with one look at git', async () => {
    const { dir, clones: [alex] } = await team({ people: ['Alex'] });
    git(alex, 'fetch', '-q'); // knows its own main
    const release = async (...more) => {
      const done = await calls(alex, dir, ['release', 'a', '--tried', 'x', '--next', 'y', ...more]);
      ok(await exec(alex, ['claim', 'a']));
      return done;
    };
    ok(await exec(alex, ['claim', 'a']));
    const note = await calls(alex, dir, ['note', 'a', 'x']);
    const clean = await release();
    assert.doesNotMatch(clean.out, /commit/);
    assert.ok(clean.words.length <= note.words.length, `a release starts ${clean.words}, a note ${note.words}`);
    const at = (await status(alex)).tasks[0].notes.at(-1).where;
    assert.equal(at, `main@${git(alex, 'rev-parse', 'HEAD').slice(0, 10)}`);

    writeFileSync(path.join(alex, 'readme.txt'), 'changed');
    assert.match((await release()).out, /changes that aren't in a commit, so nobody else can see them\. To pass them on, commit and push them/);
    const named = await release('--where', 'my branch');
    assert.doesNotMatch(named.out, /aren't in a commit/);
    assert.ok(!named.words.includes('status'));
    git(alex, 'commit', '-qam', 'local');
    assert.match((await release()).out, /Your last commit isn't known to be on the remote/);
    git(alex, 'push', '-q', 'origin', 'HEAD:work');
    const there = await release();
    assert.doesNotMatch(there.out, /commit/, 'on another branch there is fine');
    // The likeliest thing to be left behind: a file nobody told git about.
    mkdirSync(path.join(alex, 'src'));
    writeFileSync(path.join(alex, 'src/new.mjs'), 'x');
    const fresh = await release();
    assert.match(fresh.out, /\nNew files here aren't in git, so nobody else gets them\.$/m);
    assert.doesNotMatch(fresh.out, /changes that aren't/);
    assert.deepEqual(fresh.words, there.words);
    assert.match(ok(await exec(path.join(alex, 'src'), ['form', 'a'])), /\nFiles: readme\.txt, src\/$/m);
    git(alex, 'checkout', '-q', '--detach');
    await release();
    assert.match((await status(alex)).tasks[0].notes.at(-1).where, /^[0-9a-f]{10}$/);
  });
});

describe('waiting', () => {
  it('for what concerns you leaves the rest out', async () => {
    const wait = async (doing) => {
      const { clones: [alex, sam] } = await team();
      ok(await exec(alex, ['claim', 'web/a']));
      const waiting = exec(alex, ['wait', '--mine', '--minutes', '0.15']);
      await new Promise((resolve) => setTimeout(resolve, 3000)); // it has to have looked once
      ok(await exec(sam, doing));
      return ok(await waiting);
    };
    const [other, own] = await Promise.all([wait(['claim', 'api/b']), wait(['say', 'web/a', 'hello'])]);
    assert.match(other, /^Nothing for you in/);
    assert.match(own, /- "Sam" wrote on "web\/a": "hello"$/);
  });
});

describe('an older copy of the board', () => {
  it('works on one log with this one, and nobody sees another holder', async (t) => {
    const here = fileURLToPath(new URL('..', import.meta.url));
    const { clones: [alex, sam] } = await team();
    const folder = path.join(sam, '.agent-board');
    try {
      const names = execFileSync('git', ['ls-tree', '--name-only', 'a731025:tool'], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter((name) => name.endsWith('.mjs'));
      for (const name of readdirSync(folder)) if (name.endsWith('.mjs')) rmSync(path.join(folder, name));
      for (const name of names) writeFileSync(path.join(folder, name), execFileSync('git', ['show', `a731025:tool/${name}`], { cwd: here }));
    } catch {
      return t.skip('no commit a731025 in this clone');
    }
    const older = (...args) => new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(folder, 'board.mjs'), ...args], { cwd: sam, env: bare });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
      child.stdin.end();
    });
    const strange = await older('people');
    assert.match(strange.err, /There is no "people" command/, 'it really is the older one');
    ok(await older('finding', 'old-one', 'from before'));
    ok(await older('claim', 'a'));
    ok(await older('note', 'a', 'x', '--tried', 'y'));
    ok(await older('release', 'a', '--tried', 'x', '--next', 'y'));
    ok(await exec(alex, ['finding', 'new-one', 'x', '--from', 'old-one', '--kind', 'schema', '--state', 'dead']));
    ok(await exec(alex, ['finding', 'old-one', 'again', '--from', 'none', '--leads-to', 'new-one']));
    ok(await exec(alex, ['claim', 'a']));
    ok(await exec(alex, ['done', 'a', 'x', '--proof', 'y', '--built-on', 'new-one', '--tried', 't', '--next', 'n']));
    ok(await exec(alex, ['claim', 'b']));
    ok(await exec(alex, ['note', 'b', '--form', '-'], { input: '## What happened\nx\n## Next\ny' }));
    assert.match((await older('claim', 'b')).err, /"Alex" already has b/);
    ok(await older('confirm', 'a', 'ran', ...await result(alex, 'a')));
    ok(await older('finding', 'new-one', 'written by the old copy', '--state', 'dead'));
    const seen = async (json) => JSON.parse(ok(await json)).tasks.map(({ id, state, holder, tries, notes, result: r }) => ({ id, state, holder, tries, notes, by: r?.who, at: r?.id, next: r?.next }));
    assert.deepEqual(await seen(exec(alex, ['status', '--json'])), await seen(older('status', '--json')));
    assert.match(ok(await exec(alex, ['show', 'a'])), /built on a dead end: "new-one"[\s\S]*Helped: "Sam" left notes/);
    assert.match(ok(await exec(alex, ['show', 'new-one'])), /"written by the old copy"[\s\S]*Rests on\n {4}"old-one"/);
  });
});

describe('help', () => {
  it('is shown for -h and --help anywhere they make sense, and names every command and option there is', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    const [help, ...same] = (await Promise.all([['help'], ['-h'], ['--help'], ['note', '-h'], ['finding', '--help']].map((args) => exec(alex, args)))).map(ok);
    for (const one of same) assert.equal(one, help);
    const source = readFileSync(fileURLToPath(new URL('../tool/board.mjs', import.meta.url)), 'utf8');
    const table = source.slice(source.indexOf('const COMMANDS'), source.indexOf('\n};', source.indexOf('const COMMANDS')));
    for (const [, name] of table.matchAll(/^ {2}(\w+): \{/gm)) assert.match(help, new RegExp(`^ {2}${name}\\b`, 'm'), name);
    for (const flag of ['--form', '--built-on', '--from', '--leads-to', '--kind', '--map', '--area', '--mine', '--last']) assert.ok(help.includes(flag), flag);
  });
});

describe('an entry that is too big', () => {
  it('is refused before it is written, because everyone would skip it', async () => {
    const { remote, clones: [alex] } = await team();
    ok(await exec(alex, ['claim', 'big']));
    const tip = git(remote, 'rev-parse', LOG);
    const runs = Array.from({ length: 10 }, (_, i) => ['--run', `true ${'\u8a9e'.repeat(1500)}${i}`]).flat();
    const said = await exec(alex, ['done', 'big', 'x', ...runs]);
    assert.notEqual(said.code, 0);
    assert.match(said.err, /too much for one entry/);
    assert.equal(git(remote, 'rev-parse', LOG), tip);
    assert.equal((await status(alex)).tasks.find((t) => t.id === 'big').state, 'claimed');
  });
});
