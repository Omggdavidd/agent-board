import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { render } from '../tool/online.mjs';
import { forPage } from '../tool/page.mjs';
import { next } from '../tool/next.mjs';
import { MOST_TASKS, readPlan, rounds, withGoal } from '../tool/plan.mjs';
import { LIMITS, Refused, decide, replay } from '../tool/rules.mjs';
import { brief, concerns, show, status } from '../tool/text.mjs';
import { exec, git, team } from './helpers.mjs';

const PAGE = `# A shop
Why we build it, for people.

## Goal
Sell things. After: nothing is read here.

## web/base
Set up the app
Next.js, in \`web/\`. Leave api/ alone.
\`\`\`
## not/a-task
Done when: not this either
\`\`\`
Done when: npm test passes

## \`web/list\`
Show all orders
**Done when:**
- /orders lists them
- newest first
- After: web/base, \`api/orders\`.

### api/orders ###
Read orders
Done when: GET /orders answers
After: none
`;
const none = () => false;
const task = (name, after = '') => `## ${name}\nDo ${name}\nDone when: it runs\nAfter: ${after || 'none'}\n`;

describe('a page of work', () => {
  it('is read as tasks, with what each asks for', () => {
    const { goal, tasks, left, wrong } = readPlan(PAGE.replaceAll('\n', '\r\n'));
    assert.deepEqual(wrong, []);
    assert.equal(goal, 'Sell things. After: nothing is read here.');
    assert.deepEqual(left, ['not/a-task (in a code block)']);
    assert.deepEqual(tasks.map((one) => [one.task, one.title, one.after]), [['web/base', 'Set up the app', []], ['web/list', 'Show all orders', ['web/base', 'api/orders']], ['api/orders', 'Read orders', []]]);
    assert.match(tasks[0].text, /Leave api\/ alone\.\n```\n## not\/a-task/);
    assert.equal(tasks[0].doneWhen, 'npm test passes');
    assert.equal(tasks[1].doneWhen, '- /orders lists them\n- newest first');
  });

  it('starts with its goal, in any way people write one', () => {
    const goal = (top, rest = task('web/a')) => { const read = readPlan(`${top}\n${rest}`); assert.deepEqual(read.wrong, [], top); assert.deepEqual(read.tasks.map((one) => one.task), ['web/a'], top); return read.goal; };
    for (const top of ['Goal: Sell', '**Goal:** Sell', '# Shop\n\nWords.\n\n- Goal: Sell\n', '## Goal\n\nSell\n', '## Goal: Sell', '# goal\nSell', '## **The goal**\nSell', 'GOAL\uff1aSell', '<!-- Goal: what? -->\nGoal: Sell\n\n---']) assert.equal(goal(top), 'Sell', top);
    assert.equal(goal('## Goal\nSell things,\nfor shops.\n\n- Wrong if slow.\n\n## Notes\nNot this'), 'Sell things,\nfor shops.\n\n- Wrong if slow.');
    assert.equal(goal(`Goal: Sell things,\nfor shops.\n \nBackground: ${'x'.repeat(700)}\n`), 'Sell things,\nfor shops.', 'a line ends where its paragraph does');
    for (const top of ['**Goal:**\n\nSell\n\nNot this\n', 'Goal:\n \n\nSell\n\n- Nor this\n']) assert.equal(goal(top), 'Sell', 'an empty line before its first words is no end');
    assert.equal(goal('Goal:\n\n- Sell\n- Fast\n\nNot this\n'), '- Sell\n- Fast');
    for (const top of ['', 'Goal:', '## Goal\n\u2026', '<!-- Goal: what? -->', 'The goalkeeper: a game', 'Goals are for later']) assert.equal(goal(top), '', top);
    assert.equal(goal('', '## web/a\nA\nGoal: a fast list\nDone when: it runs\n'), '', 'inside a task it is about that task');
    assert.equal(goal('', `${task('web/a')}\n## Goal\nSell`), 'Sell');
  });

  it('gives no task the goal of another phase or one that is too long, and is used all the same', () => {
    const read = (page) => { const { goal, tasks, wrong, notes } = readPlan(page); assert.deepEqual([wrong, tasks.length], [[], 2], page); return [goal, notes.join()]; };
    const phases = (one, two, top = '') => `${top}## Phase 1\n${one}\n#${task('web/a')}## Phase 2\n${two}\n#${task('web/b')}`;
    for (const page of [phases('Goal: Keep', 'Goal: Pay'), phases('### Goal\nKeep', '### Goal\nPay', '# Shop\n'), phases('Goal: Keep', 'Goal: Pay', 'Goal: Sell\nGoal: Give away\n')]) {
      const [goal, note] = read(page);
      assert.equal(goal, '', page);
      assert.match(note, /^It has \d goals\. No task gets one of them[^]*at the top of the file: Goal: /);
    }
    for (const top of ['Goal: Sell\n', '# Shop\nGoal: Sell\n', '# Shop\n## Goal\nSell\n']) for (const own of ['Goal: Keep', '### Goal\nKeep']) {
      const [goal, note] = read(`${phases(own, 'Goal: Pay', top)}## Notes\nNone`);
      assert.equal(goal, 'Sell', top);
      assert.match(note, /^It has 3 goals\. The tasks get only the one that stands above all of them\.$/);
    }
    // One goal, and it's that of a phase.
    for (const own of ['Goal: Keep\n', '### Goal\nKeep\n']) {
      const [goal, note] = read(`# Shop\n## Phase 1\n${own}#${task('a')}## Phase 2\n#${task('b')}`);
      assert.equal(goal, '');
      assert.match(note, /^Its goal stands in a part with only some of the tasks, so no task gets it\./);
    }
  });

  it('finds the goal of all tasks also in a part without any, or where the phases have the level of the title', () => {
    const read = (page) => { const { goal, tasks, wrong, notes } = readPlan(page); assert.deepEqual([wrong, tasks.length], [[], 2], page); return [goal, notes.join()]; };
    const phases = (one, two, top) => `${top}## Phase 1\n${one}\n#${task('web/a')}## Phase 2\n${two}\n#${task('web/b')}`;
    // Above all tasks, in a part without any, or where the phases have the level of the title.
    for (const top of ['# Shop\n## Overview\nGoal: Sell\n', '# Shop\nGoal: Sell\n# Plan\n']) {
      const [goal, note] = read(phases('Goal: Keep', 'Goal: Pay', top));
      assert.equal(goal, 'Sell', top);
      assert.match(note, /^It has 3 goals\. The tasks get only the one/);
    }
    assert.equal(read(`# Shop\nGoal: Sell\n\n# Phase 1\nGoal: Keep\n${task('a')}# Phase 2\nGoal: Pay\n${task('b')}`)[0], 'Sell');
    assert.deepEqual(read(`${task('a')}${task('b')}# Goal\nSell`), ['Sell', '']);
  });

  it('says so when the goal is too long', () => {
    const read = (page) => { const { goal, notes } = readPlan(page); return [goal, notes.join()]; };
    assert.deepEqual(read(`Goal: ${'x'.repeat(600)}\n${task('a')}${task('b')}`), ['x'.repeat(600), '']);
    const [goal, note] = read(`Goal: ${'x'.repeat(601)}\n${task('a')}${task('b')}`);
    assert.equal(goal, '');
    assert.match(note, /goal has 601 characters and the most is 600, so the tasks don't get it/);
  });

  it('is put in rounds of what can run at the same time', () => {
    const order = (page, there = none) => rounds(readPlan(page), there).map((round) => round.map((one) => one.task));
    assert.deepEqual(order(PAGE), [['web/base', 'api/orders'], ['web/list']]);
    assert.deepEqual(order(PAGE, (id) => id === 'web/base'), [['api/orders'], ['web/list']], 'what is there already is not added again');
    assert.deepEqual(order(task('a', 'old'), (id) => id === 'old'), [['a']]);
  });

  it('never takes one task for a part of another without saying so', () => {
    const wrong = (page) => readPlan(page).wrong.join('\n');
    const names = (page) => readPlan(page).tasks.map((one) => one.task);
    assert.match(wrong(`### web/base\nBase\nDone when: x\n### Web/orders\nOrders\nDone when: y\n`), /"Web\/orders" is no task's name/);
    assert.match(wrong(`## web/base\nBase\nDone when: x\n### Orders list\nOrders\nDone when: y\n`), /web\/base has two lines that start with "Done when:"\. Is "Orders list" meant to be a task/);
    assert.match(wrong(`${task('a')}## Orders\nOrders\nDone when: y\n`), /"Orders" says when it's done, but it isn't under a task's name/);
    assert.match(wrong(`${task('a')}\`\`\`js\n${task('b')}`), /code block never ends.*```js/);
    assert.match(wrong(`${task('a')}<!-- later\n${task('b')}`), /comment never ends.*<!-- later/);
    assert.deepEqual(names(`${task('a')}\`\`\`npm test\`\`\`\n${task('b')}`), ['a', 'b']);
    assert.deepEqual(names(`# web/x\nX\nDone when: it runs\n${task('b')}`), ['web/x', 'b']);
    assert.deepEqual(names(`# shop\n${task('b')}`), ['b'], 'a title of one word is a title');
    const { tasks, wrong: none } = readPlan(`## a\nUse \`<!--\` as it is\nmore <!-- not this --> here\n<!-- nor\nthis -->\n\`\`\`html\n<!-- kept -->\n\`\`\`\nDone when: it runs\n\n---\n\n## b\nSee \`-->\`\nDone when: it runs\nAfter: a\n\n***\n`);
    assert.deepEqual(none, []);
    assert.deepEqual(tasks, [{ task: 'a', title: 'Use `<!--` as it is', text: 'more  here\n```html\n<!-- kept -->\n```', doneWhen: 'it runs', after: [] }, { task: 'b', title: 'See `-->`', text: '', doneWhen: 'it runs', after: ['a'] }]);
  });

  it('reads the ways people and agents write "Done when" and "After"', () => {
    const last = (body) => { const { tasks, wrong } = readPlan(`${task('web/base')}${task('api/b')}## web/list\nList\n\n${body}\n`); assert.deepEqual(wrong, [], body); return [tasks[2].doneWhen, tasks[2].after]; };
    for (const after of ['After: web/base', '### After\n- web/base', '### After:\n\n1. web/base', '#### After: web/base', '**After** web/base', '**After**\n- web/base', '_After:_ web/base', '**After:** `web/base`', '+ After: web/base', '- [ ] After: web/base', '1. After: web/base', '> After: web/base', 'After\uff1aweb/base', 'AFTER : web/base']) assert.deepEqual(last(`Done when: it lists\n\n${after}`), ['it lists', ['web/base']], after);
    for (const done of ['### Done when\nit lists', '### Done when:\n\nit lists\n', '**Done when** it lists', '__Done when:__ it lists', '- [ ] Done when: it lists']) assert.deepEqual(last(`${done}\n\nAfter: web/base and api/b`), ['it lists', ['web/base', 'api/b']], done);
    assert.deepEqual(last('Done when: it lists\nAfter:\n- [ ] web/base\n- [x] api/b\n\n### Notes\nKeep it small'), ['it lists', ['web/base', 'api/b']]);
    // A sentence is not a list of tasks, and isn't dropped without a word either.
    assert.deepEqual(last('After the release, look again.\nDone when: it lists'), ['it lists', []]);
    const there = (id) => id === 'api/on.board_1';
    for (const line of ['After web/base is in, wire it up.', '**After** web/base is in, show it.', '**After** web/base (the frame)', '**After** - web/base first', 'After `web/base`, wire it up', '2. After web/base: wire it up', 'After api/on.board_1 is in, wire it up.']) assert.throws(() => rounds(readPlan(`${task('web/base')}## web/list\nList\n${line}\nDone when: it lists\n`), there), /web\/list has a line that begins with "After (?:web\/base|api\/on\.board_1)"/, line);
    assert.deepEqual(rounds(readPlan(`${task('web/base')}## web/list\nList\nDone when: it lists\n**After** web/base, api/on.board_1\n`), there)[1][0].after, ['web/base', 'api/on.board_1']);
    assert.equal(rounds(readPlan(`${task('web/base')}## web/list\nList\nAfter the release, and after src/app changes, look.\nDone when: it lists\n`), there).length, 1);
    assert.deepEqual(last('After web/base is in, wire it up.\nDone when: it lists\nAfter: web/base'), ['it lists', ['web/base']]);
  });

  it('keeps every task after a code block in a list, and finds a title below a heading', () => {
    const steps = (name, mark) => { const quote = mark.startsWith('>') ? '> ' : ''; return `## ${name}\nDo ${name}\nDone when:\n${mark}\`\`\`sh\n${quote}   npm test\n${quote}   \`\`\`\n`; };
    for (const mark of ['1. ', '- ', '* ', '> - ', '']) {
      const { tasks, left, wrong } = readPlan(steps('web/a', mark) + task('web/b') + steps('web/c', mark) + task('web/d'));
      assert.deepEqual([tasks.map((one) => one.task), left, wrong], [['web/a', 'web/b', 'web/c', 'web/d'], [], []], mark);
    }
    assert.deepEqual(readPlan(`${task('web/a')}\`\`\`\n# install\n${task('login')}\`\`\`\n`).left, ['login (in a code block)']);
    assert.deepEqual(readPlan(`${task('web/a')}<!--\n${task('login')}-->\n`).left, ['login (in a comment)']);
    // A quote ends its own block, with or without the closing marks.
    for (const end of ['> ```\n', '']) for (const more of [`## login\nLog in\nDone when: this prints 1:\n\`\`\`js\nprint(1)\n\`\`\`\n`, '']) {
      const { tasks, wrong } = readPlan(`${task('web/base')}## web/x\nShow x\nDone when: this answers:\n> \`\`\`\n> curl localhost:3000\n${end}After: web/base\n${more}`);
      assert.deepEqual([tasks.map((one) => one.task), tasks[1].after, wrong], [['web/base', 'web/x', ...(more ? ['login'] : [])], ['web/base'], []]);
    }
    const { tasks: [one], wrong } = readPlan('## web/list\n\n### Goal\nShow orders\n### Files\n- a\nDone when: x\n');
    assert.deepEqual(wrong, []);
    assert.deepEqual([one.title, one.text], ['Show orders', '### Goal\n### Files\n- a']);
  });

  it('says all that is wrong with it at once', () => {
    const no = (page, ...patterns) => assert.throws(() => rounds(readPlan(page), none), (error) => error instanceof Refused && patterns.every((one) => one.test(error.message)) || assert.fail(error.message));
    no('Just words', /no task in it/);
    no(`## a\n\n## b\n${'x'.repeat(141)}\nDone when: y\nAfter: Not A, c\n${task('a')}`, /a has no title/, /a doesn't say when/, /a is there twice/, /b has a title of 141/, /"Not"/, /b comes after c, which is not/);
    no(task('a', 'a'), /a comes after itself/);
    no(task('d', 'a') + task('a', 'b') + task('b', 'c') + task('c', 'a'), /could ever start: a after b after c after a\./);
    no(Array.from({ length: MOST_TASKS + 1 }, (_, i) => task(`t${i}`)).join(''), /has 61 new tasks/);
    const page = readPlan(Array.from({ length: MOST_TASKS + 1 }, (_, i) => task(`t${i}`)).join(''));
    assert.deepEqual(rounds(page, (id) => id !== 't60').flat().map((one) => one.task), ['t60'], 'only what is new counts');
  });
});

const T0 = Date.parse('2026-12-29T09:00:00Z');
const alex = { person: 'Alex', agent: 'Claude' };
const sam = { person: 'Sam', agent: 'Codex' };
function board() {
  const log = [];
  let at = T0;
  const read = () => replay(log);
  const act = (who, type, id, given = {}) => log.push({ id: `e${log.length}00000000`, raw: decide(read(), { type, who, task: id, ...(['confirm', 'reject'].includes(type) ? { of: read().tasks.get(id).result.id } : {}), ...given }, (at += 60_000)) });
  const refuse = (pattern, ...args) => assert.throws(() => act(...args), (error) => error instanceof Refused && pattern.test(error.message) || assert.fail(error.message));
  return { log, act, read, refuse, now: () => at };
}
const DONE = { text: 'did', proof: 'p' };

describe('a task that comes after another', () => {
  const set = () => {
    const b = board();
    b.act(alex, 'add', 'web/base', { title: 'Base', doneWhen: 'npm test passes' });
    b.act(alex, 'add', 'web/list', { title: 'List', text: 'Newest first', after: ['web/base'] });
    return b;
  };
  const offers = (b, who) => next(b.read(), who, b.now()).map((one) => one.task.id);

  it('is offered and given to nobody until that one is done, unless they insist', () => {
    const b = set();
    assert.deepEqual(offers(b, sam), ['web/base']);
    b.refuse(/web\/list comes after web\/base \(nobody is on it\)/, sam, 'claim', 'web/list');
    b.act(alex, 'claim', 'web/base');
    b.act(alex, 'done', 'web/base', DONE);
    b.refuse(/waiting for a check/, sam, 'claim', 'web/list');
    b.act(sam, 'confirm', 'web/base', { checked: 'ran it' });
    assert.deepEqual(offers(b, sam), ['web/list']);
    b.act(sam, 'claim', 'web/list');
    const c = set();
    c.act(sam, 'claim', 'web/list', { anyway: true });
    assert.equal(c.read().tasks.get('web/list').holder.person, 'Sam');
  });

  it('can only come after what is there, so nothing can wait in a circle', () => {
    const b = set();
    b.refuse(/no task called web\/gone/, alex, 'add', 'x', { after: ['web/gone'] });
    b.refuse(/can't come after itself/, alex, 'add', 'x', { after: ['x'] });
    // Written past the rules, by hand: it's left out rather than waited for.
    const log = [...b.log, { id: 'x', raw: { v: 1, type: 'add', who: alex, at: b.now() + 1, task: 'y', after: ['z', 'y', 'web/base'] } }, { id: 'z', raw: { v: 1, type: 'add', who: alex, at: b.now() + 2, task: 'z', after: ['y'] } }];
    assert.deepEqual(replay(log).tasks.get('y').after, ['web/base']);
  });

  it('can be found out by whoever hands it back, and still never makes a circle', () => {
    const b = set();
    for (const id of ['web/shape', 'web/menu']) b.act(alex, 'add', id);
    const back = { tried: 'looked', next: 'go on' };
    b.act(sam, 'claim', 'web/menu');
    b.refuse(/no task called web\/gone/, sam, 'release', 'web/menu', { ...back, after: ['web/gone'] });
    b.refuse(/can't come after itself/, sam, 'release', 'web/menu', { ...back, after: ['web/menu'] });
    b.act(sam, 'release', 'web/menu', { ...back, after: ['web/list', 'web/shape'] });
    assert.deepEqual(b.read().tasks.get('web/menu').after, ['web/list', 'web/shape']);
    b.refuse(/web\/menu comes after web\/list/, sam, 'claim', 'web/menu');
    b.act(sam, 'claim', 'web/base');
    b.refuse(/web\/menu already comes after web\/base/, sam, 'release', 'web/base', { ...back, after: ['web/menu'] });
    // Two such entries can be written at the same time. Then the second one is left out.
    const log = [...b.log, { id: 'x', raw: { v: 1, type: 'release', who: sam, at: b.now() + 1, task: 'web/base', ...back, after: ['web/menu', 'web/shape'] } }];
    assert.deepEqual(replay(log).tasks.get('web/base').after, ['web/shape']);
    assert.equal(replay(log).tasks.get('web/base').state, 'open');
  });

  it('tells who builds on it when it is sent back later, and leaves their claim alone', () => {
    const b = set();
    for (const [who, ...rest] of [[alex, 'claim', 'web/base'], [alex, 'done', 'web/base', DONE], [sam, 'confirm', 'web/base', { checked: 'c' }], [sam, 'claim', 'web/list'], [{ person: 'Kim' }, 'reject', 'web/base', { why: 'broken' }]]) b.act(who, ...rest);
    assert.equal(b.read().tasks.get('web/list').state, 'claimed');
    assert.equal(concerns(b.read(), sam, b.read().events.at(-1)), true);
    b.act(sam, 'note', 'web/list', { text: 'still on it' });
    b.act(sam, 'done', 'web/list', DONE);
  });

  it('says so everywhere it is shown', () => {
    const b = set();
    const [now, read] = [b.now(), b.read()];
    assert.match(status(read, now), /Open \(1\)[\s\S]*web\/base[\s\S]*Not yet, because they come after another task \(1\)[\s\S]*comes after "web\/base"/);
    assert.match(status(read, now, { mine: sam }), /1 that comes after a task that isn't done/);
    assert.match(show(read, read.tasks.get('web/list'), now), /about it[\s\S]*Newest first[\s\S]*Comes after: "web\/base" \(nobody is on it\)/);
    assert.match(show(read, read.tasks.get('web/base'), now), /done when[\s\S]*npm test passes/);
    assert.match(brief(read, sam, now), /1 more can start once/);
    assert.match(render(read, now), /\*\*List\*\* \(web\\\/list\)<br>Comes after web\\\/base\./);
    const open = forPage(read, null, null, { repo: 'r', now, online: null }).groups.open;
    assert.deepEqual(open.map((t) => [t.id, t.waits]), [['web/base', []], ['web/list', ['web/base']]]);
  });
});

describe('plan', () => {
  it('shows the list, writes nothing without a yes, and then writes all of it at once', async () => {
    const { clones: [alex, sam] } = await team();
    const how = await exec(alex, ['plan']);
    assert.match(how.out, /Turn the work into tasks/);
    writeFileSync(path.join(alex, 'plan.md'), PAGE);
    const shown = await exec(alex, ['plan', 'plan.md'], { env: { AGENT_BOARD_AS: 'Claude' } });
    assert.equal(shown.code, 0, shown.err);
    assert.match(shown.out, /3 tasks\. Up to 2 agents can work at the same time/);
    assert.match(shown.out, /^What you want[^\n]*\n\s+\| Sell things\.[^]*not read as one: "not\/a-task/);
    assert.match(shown.out, /Nothing is on the board yet/);
    const count = () => Number(git(alex, 'ls-remote', 'origin').split('\n').length && git(path.join(alex, '../remote.git'), 'for-each-ref', '--format=%(refname)').split('\n').filter((ref) => /board/.test(ref)).map((ref) => git(path.join(alex, '../remote.git'), 'rev-list', '--count', ref))[0]);
    const before = count();
    const yes = await exec(alex, ['plan', 'plan.md', '--yes'], { env: { AGENT_BOARD_AS: 'Claude' } });
    assert.match(yes.out, /All 3 are on the board/);
    assert.equal(count(), before + 3);
    const { out } = await exec(sam, ['status']);
    assert.match(out, /Open \(2\)/);
    assert.match((await exec(sam, ['claim', 'web/list'])).err, /comes after web\/base \(nobody is on it\), api\/orders/);
    assert.match((await exec(sam, ['claim', 'web/base'])).out, /What it asks for[\s\S]*Leave api\/ alone[\s\S]*npm test passes/);
    assert.match((await exec(alex, ['plan', 'plan.md', '--yes'])).out, /Already on the board[^\n]*web\/base, web\/list, api\/orders[\s\S]*nothing new/);
  });

  it('shows the goal above everything, and gives it to whoever builds and checks a task', async () => {
    const { clones: [alex, sam] } = await team();
    const plan = (page, ...more) => exec(alex, ['plan', '-', ...more], { input: page });
    assert.match((await exec(alex, ['plan'])).out, /Say it back BEFORE you split anything[^]*wait for their yes[^]*Write a file[^]*Goal: Shop owners/);
    const without = await plan(task('web/a'));
    assert.match(without.out, /^It doesn't say what all of this is for\.[^]*put it at the top of the file as: Goal: [^]*1 task\./);
    const page = `Goal: Shops sell on a phone.\nWrong if it needs an app.\n\n## web/a\nA\nKeep it small.\nDone when: it runs\n${task('web/b')}`;
    assert.match((await plan(page)).out, /^What you want, as your agent understood it[^\n]*\n\s+\| Shops sell on a phone\.\n\s+\| Wrong if it needs an app\.\n\n2 tasks/);
    // A task that has no room left for it is named, and goes on the board without.
    const long = await plan(`Goal: Sell\n${task('api/a')}## api/long\nLong\n${'word '.repeat(395)}\nDone when: it runs\n`, '--yes');
    assert.match(long.out, /\| Sell\n\nWith the goal, "api\/long" would have more than 2000 characters, so there it's left out[^]*All 2 are on the board/);
    assert.match((await exec(alex, ['show', 'api/a'])).out, /Goal of the whole plan/);
    assert.doesNotMatch((await exec(alex, ['show', 'api/long'])).out, /Goal of the whole plan/);
    const two = await plan(`## Phase 1\nGoal: Keep\n#${task('api/b')}## Phase 2\nGoal: Pay\n#${task('api/c')}`);
    assert.match(two.out, /^It has 2 goals\. No task gets one[^]*\n2 tasks/);
    assert.doesNotMatch(two.out, /doesn't say what all of this is for/);
    assert.match((await plan(page, '--yes')).out, /All 2 are on the board/);
    const told = /about it[^]*Keep it small\.[^]*Goal of the whole plan, and this is one part of it: Shops sell on a phone\.\n[^]*needs an app[^]*done when/;
    assert.match((await exec(sam, ['claim', 'web/a'], { env: { AGENT_BOARD_AS: 'Codex' } })).out, told);
    await exec(sam, ['done', 'web/a', 'did it', '--proof', 'saw it'], { env: { AGENT_BOARD_AS: 'Codex' } });
    assert.match((await exec(alex, ['show', 'web/a'], { env: { AGENT_BOARD_AS: 'Claude' } })).out, told);
    assert.match((await exec(alex, ['show', 'web/b'])).out, /about it[^]*Goal of the whole plan/, 'also where the task itself says no more than its title');
  });

  it('writes none of it when one part is refused', async () => {
    const { clones: [alex] } = await team();
    const token = `ghp_${'a1B2'.repeat(9)}`;
    writeFileSync(path.join(alex, 'plan.md'), `${task('a')}${task('b').replace('it runs', token)}`);
    const { code, err } = await exec(alex, ['plan', 'plan.md', '--yes']);
    assert.notEqual(code, 0);
    assert.match(err, /keeps everything for good/);
    assert.match((await exec(alex, ['status'])).out, /nothing/i);
    assert.match((await exec(alex, ['plan', 'gone.md'])).err, /can't be read \(ENOENT\)/);
    assert.match((await exec(alex, ['add', 'c', '--title', 'C', '--done-when', 'it runs', '--after', 'gone'])).err, /no task called gone/);
    assert.match((await exec(alex, ['plan', '-', '--yes'], { input: task('a') + task('b', 'a') })).out, /They go one after the other[\s\S]*All 2 are/);
    // What is on the board and isn't done holds a new one up.
    assert.match((await exec(alex, ['plan', '-'], { input: task('c', 'b') })).out, /Round 1, once what they come after is done\n[\s\S]*after: b \(on the board, not done yet\)/);
    assert.match((await exec(alex, ['plan', '-'], { input: task('c', 'b') + task('d') })).out, /Round 1, can start right away/);
  });
});

it('the goal is in the words of a task, which every version of the board shows', () => {
  // As an entry from before there were goals: a task, and what it's about.
  const b = board();
  b.act(alex, 'add', 'web/a', { title: 'A', text: withGoal('Small.', 'Sell'), doneWhen: 'it runs' });
  assert.deepEqual(Object.keys(b.log[0].raw).toSorted(), ['at', 'doneWhen', 'task', 'text', 'title', 'type', 'v', 'who']);
  assert.equal(b.read().tasks.get('web/a').about, 'Small.\n\nGoal of the whole plan, and this is one part of it: Sell');
  assert.equal(withGoal('', ''), '');
  assert.ok(withGoal('', 'x'.repeat(600)).length < LIMITS.text / 2);
});

it('a task can say that it is big or small, and other lines about a size stay words', () => {
  const page = (line) => `## web/a\nA\nDone when: it runs\n${line}\n`;
  for (const line of ['Size: big', '- **Size:** Big.', '### Size: big']) assert.equal(readPlan(page(line)).tasks[0].size, 'big', line);
  // A part of the page about size, and a task of that name, are no size of the task above.
  const about = readPlan('## web/a\nA\nDone when: it runs\n\n## Size\nAll of it is 3000 lines.\n');
  assert.equal(about.tasks[0].doneWhen, 'it runs');
  assert.ok(about.left.join().includes('Size'));
  assert.deepEqual(readPlan('## web/a\nA\nDone when: it runs\n\n## size\nB\nDone when: it fits\n').tasks.map(({ task }) => task), ['web/a', 'size']);
  const other = readPlan('## web/a\nA\nSize: 20 px at most\nDone when: it runs\n').tasks[0];
  assert.equal(other.size, undefined);
  assert.match(other.text, /20 px/);
  assert.match(readPlan(page('Size: big\nSize: small')).wrong.join(), /two lines that start with "Size:"/);
});
