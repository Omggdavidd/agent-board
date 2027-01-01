import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { orders, steers } from '../tool/crew.mjs';
import { howTo, onMain, problems, readIt } from '../tool/goals.mjs';
import { openLog } from '../tool/git.mjs';
import { NAMES, exec, git, team } from './helpers.mjs';

/** The page that the how-to shows is the one everybody starts from, so it has to pass. */
const PAGE = howTo('board').split('\n').slice(...['   # Goals', '   At most one page'].map((start) => howTo('board').split('\n').findIndex((line) => line.startsWith(start)))).map((line) => line.slice(3)).join('\n');

describe('a page of goals', () => {
  it('has nothing wrong when it is written as the how-to says', () => {
    assert.match(PAGE, /^# Goals\n[^]*Right over fast\.\n$/);
    assert.deepEqual(problems(PAGE), []);
    assert.deepEqual(problems(PAGE.replaceAll('\n', '\r\n').replace('## How we measure it', '## 2. Measuring it ##').replace('- Fewer', '### Settings\n\n1. Fewer')), [], 'also in the words and the order of its owner');
  });

  it('is told what is missing, and what has a heading and no words', () => {
    assert.deepEqual(problems('').map((one) => /^It doesn't say ([^.,]+)/.exec(one)[1]), ['what this is for', 'how we measure it', 'what must never break', 'how we decide when two things pull apart']);
    const [one, ...more] = problems(PAGE.replace(/- An order that was[^\n]+/, '<!-- what would be worst? -->'));
    assert.match(one, /what must never break\. The heading is there, with nothing under it/);
    assert.deepEqual(more, []);
    assert.match(problems(PAGE.replace('## How we decide', '## Our style')).join(), /how we decide[^]*That goes under: ## How we decide/);
  });

  it('is told what nobody can check, what is no choice, and what is too much', () => {
    const [vague, ...rest] = problems(PAGE.replace('- The tests pass: `npm test`', '- People are happy\n  with it'));
    assert.match(vague, /Nobody can check this: "People are happy with it"/);
    assert.deepEqual(rest, []);
    for (const good of ['- Fast: `npm run bench`', '- Look at the page on a phone', '- https://example.com/status is green', 'Look at: /orders']) assert.deepEqual(problems(PAGE.replace('- The tests pass: `npm test`', good)), [], good);
    assert.match(problems(PAGE.replace('- Right over fast.', '- Be simple.')).join(), /I can't see a choice in this line: "Be simple\."\. If it is one, write it as this over that/);
    for (const good of ['We prefer clear code to short code.', 'When safety and speed pull apart, safety wins.', 'Never trade a right total for speed.', 'Ask rather than guess']) assert.deepEqual(problems(PAGE.replace('- Right over fast.', `- ${good}`)), [], good);
    for (const none of ['We prefer to be kind to everyone.', 'Never ask for a name.']) assert.equal(problems(PAGE.replace('- Right over fast.', `- ${none}`)).length, 1, none);
    const choices = (count) => problems(PAGE.replace('- Right over fast.', Array.from({ length: count }, (_, n) => `- A${n} over B${n}`).join('\n')));
    assert.deepEqual(choices(6), []);
    assert.match(choices(7).join(), /8 lines on how we decide, and the most is 7/);
    assert.match(problems(PAGE + 'x'.repeat(4001 - PAGE.length)).join(), /4001 characters, and the most is 4000/);
  });
});

describe('goals', () => {
  it('says how to write it, reads it back, and says whether it counts yet', async () => {
    const { clones: [alex, sam] } = await team();
    const goals = (at) => exec(at, ['goals']);
    const first = await goals(alex);
    assert.match(first.out, /Write GOALS\.md with the person[^]*Ask about choices that really came up/);
    writeFileSync(path.join(alex, 'GOALS.md'), PAGE.replace('## How we decide', '## Style \u001b[2J'));
    const draft = await exec(path.join(alex, '.agent-board'), ['goals']);
    assert.match(draft.out, /as it is in this folder:\n\s+\| # Goals[^]*To put right:\n- It doesn't say how we decide[^]*It isn't on origin\/main yet/);
    assert.ok(!draft.out.includes('\u001b'));
    assert.doesNotMatch((await exec(alex, ['plan'])).out, /GOALS\.md/, 'nobody is told to read a draft');
    writeFileSync(path.join(alex, 'GOALS.md'), PAGE);
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'goals');
    git(alex, 'push', '-q', 'origin', 'HEAD:main');
    assert.match((await goals(alex)).out, /all four parts[^]*It's on origin\/main, so the agents/);
    assert.match((await exec(alex, ['plan'])).out, /1\. Read what the person[^]*GOALS\.md[^]*git show origin\/main:GOALS\.md[^]*2\. Say it back BEFORE you split/);
    writeFileSync(path.join(alex, 'GOALS.md'), `${PAGE}- New over old.\n`);
    assert.match((await goals(alex)).out, /origin\/main has another version[^]*that one counts/);
    git(sam, 'fetch', '-q');
    assert.match((await goals(sam)).out, /as it is on origin\/main\. This folder doesn't have it[^]*It's on origin\/main/);
  });

  it('takes no link or folder for it', { skip: NAMES }, async () => {
    const { clones: [alex] } = await team();
    const log = openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' });
    symlinkSync('readme.txt', path.join(alex, 'GOALS.md'));
    assert.match((await exec(alex, ['goals'])).err, /link or a folder/);
    git(alex, 'add', '.');
    git(alex, 'commit', '-qm', 'a link');
    assert.equal(onMain(log, 'refs/heads/main'), null);
    rmSync(path.join(alex, 'GOALS.md'));
    mkdirSync(path.join(alex, 'GOALS.md'));
    writeFileSync(path.join(alex, 'GOALS.md/x'), 'x');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-qm', 'a folder');
    assert.equal(onMain(log, 'refs/heads/main'), null);
    assert.equal(onMain(log, null), null);
  });

  it('is changed on the main branch by a person, and by no crew', async () => {
    const { clones: [alex] } = await team();
    const log = openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' });
    const change = (file) => {
      git(alex, 'switch', '-qc', `t${file.replace(/\W/g, '')}`, 'origin/main');
      mkdirSync(path.dirname(path.join(alex, file)), { recursive: true });
      writeFileSync(path.join(alex, file), 'x');
      git(alex, 'add', '.');
      git(alex, 'commit', '-qm', file);
      return git(alex, 'rev-parse', 'HEAD');
    };
    const goals = change('GOALS.md');
    assert.equal(steers(log, 'refs/remotes/origin/main', goals, { merging: true }), true);
    assert.equal(steers(log, 'refs/remotes/origin/main', goals), false, 'a checker reads it from the main branch, and can start here');
    assert.equal(steers(log, 'refs/remotes/origin/main', change('docs/goals.md'), { merging: true }), false);
  });
});

it('who builds and who checks is told to read it only where it is, by its name and never by its words', () => {
  const task = { id: 'web/a', title: 'A' };
  const both = (more) => [orders({ job: 'build', task, why: 'starts' }, { main: 'origin/main', ...more }), orders({ job: 'check', task, result: { id: 'b'.repeat(40) }, why: 'checks' }, { main: 'origin/main', ...more })];
  for (const text of both({ goals: true })) {
    assert.match(text, /git show origin\/main:GOALS\.md/);
    assert.match(text, /Have each helper of yours read it too/);
    assert.ok(text.indexOf('GOALS.md') < text.indexOf('Nobody can answer questions'), 'the rules come after it, and count above it');
  }
  for (const text of both({})) assert.doesNotMatch(text, /GOALS/);
  assert.match(readIt('refs/remotes/origin/main'), /git show origin\/main:/);
});
