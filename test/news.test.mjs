import assert from 'node:assert/strict';
import { test } from 'node:test';
import { didWhat, readNews, tell } from '../tool/news.mjs';

// Everything here is made up. Times are this computer's own, as the words are, so the tests pass in any time zone.
const NOW = new Date(2027, 2, 10, 15, 0).getTime(); // a Wednesday
const at = (hours, minutes = 0, daysAgo = 0) => new Date(2027, 2, 10 - daysAgo, hours, minutes).toISOString();
const url = (number) => `https://github.com/acme/app/pull/${number}`;
const pull = (number, more = {}) => ({ number, title: 'Dark mode', url: url(number), author: 'sam', draft: false, files: 3, tests: 'pass', conflict: false, state: 'BLOCKED', decision: 'REVIEW_REQUIRED', requested: [], reviews: [], createdAt: at(9), pushedAt: at(9), ...more });
const landed = (number, more = {}) => ({ number, title: 'Add a dark mode', url: url(number), author: 'theo', by: 'theo', createdAt: at(8), mergedAt: at(10), ...more });
const run = (ok, time, more = {}) => ({ name: 'CI', ok, at: time, url: 'https://github.com/acme/app/actions/runs/1', pull: null, branch: 'main', ...more });
const say = (data) => tell({ me: 'sam', since: at(0), now: NOW, ...data });
const waiting = (...open) => say({ open }).waiting;
const texts = (data) => say(data).happened.map(({ text }) => text);

test('a broken main branch comes first, with since when and after what', () => {
  const { waiting: [one, ...more] } = say({ runs: [run(true, at(12)), run(false, at(14, 20), { pull: 31 }), run(false, at(14, 40), { pull: 32 })], open: [pull(52, { decision: 'APPROVED', state: 'CLEAN' })] });
  assert.deepEqual([one.kind, one.number, one.text, one.why, one.button], ['fix', 31, 'The main version of your project is broken.', 'The tests fail since 14:20, after change 31.', 'See what failed']);
  assert.deepEqual(more.map(({ kind }) => kind), ['merge']);
});

test('without a pass before it, nobody knows what broke the main branch', () => {
  const [one] = say({ runs: [run(false, at(14, 20), { pull: 31 })] }).waiting;
  assert.equal(one.why, 'The tests fail since 14:20 or longer.');
  assert.equal(one.number, null);
});

test('a main branch that passes again waits for nobody', () => {
  assert.deepEqual(say({ runs: [run(false, at(12)), run(true, at(13))] }).waiting, []);
});

test('the newest commit on the main branch counts, not the run that ended last', () => {
  const older = say({ runs: [run(true, at(14), { commit: 2 }), run(false, at(14, 10), { commit: 1, pull: 31 })] });
  assert.deepEqual(older.waiting, []);
  assert.deepEqual(older.happened.map(({ text }) => text), ["The tests on main failed on an older change. They passed on a newer one, so there's nothing to fix."]);
  const newer = say({ runs: [run(false, at(14), { commit: 2, pull: 32 }), run(true, at(14, 10), { commit: 1, pull: 31 })] });
  assert.deepEqual(newer.waiting.map(({ number, why }) => [number, why]), [[32, 'The tests fail since 14:00, after change 32.']]);
  assert.deepEqual(newer.happened.map(({ text }) => text), ['The tests on main failed.']);
  // Both fail, and the newer one ended first: it's broken since then, and the older one broke it.
  const both = say({ runs: [run(true, at(12), { commit: 1 }), run(false, at(14, 10), { commit: 2, pull: 31 }), run(false, at(14), { commit: 3, pull: 32 })] });
  assert.equal(both.waiting[0].why, 'The tests fail since 14:00, after change 31.');
  // The same commit, tested twice: then the later one counts.
  assert.deepEqual(say({ runs: [run(true, at(14), { commit: 1 }), run(false, at(13), { commit: 1 })] }).waiting, []);
});

test('your own pull request with failing tests', () => {
  const [one] = waiting(pull(52, { tests: 'fail' }));
  assert.deepEqual([one.kind, one.text, one.url], ['fix', 'The tests fail in 52.', `${url(52)}/checks`]);
});

test('a change that someone asked you for', () => {
  const [one] = waiting(pull(52, { decision: 'CHANGES_REQUESTED', reviews: [{ author: 'grace', state: 'CHANGES_REQUESTED', at: at(11) }] }));
  assert.deepEqual([one.kind, one.text, one.why], ['answer', 'grace asked you to change something in 52.', 'Nothing has changed in it since.']);
});

test('a conflict', () => {
  const [one] = waiting(pull(52, { conflict: true }));
  assert.deepEqual([one.kind, one.text], ['conflict', "52 can't go in yet: someone changed the same lines."]);
});

test('a review that you are asked for', () => {
  const [one] = waiting(pull(60, { author: 'theo', title: 'feat: make prices include tax (#60)', requested: ['Sam'] }));
  assert.deepEqual([one.kind, one.text, one.why, one.button, one.url], ['review', 'theo made prices include tax.', 'Tests pass. 3 files.', 'Review', url(60)]);
  const [other] = waiting(pull(61, { author: 'theo', requested: ['sam'], tests: 'fail', files: 1 }));
  assert.deepEqual([other.text, other.why], ['theo asks you to look at "Dark mode".', 'Tests fail. 1 file.']);
});

test('one that is ready to merge', () => {
  const [one] = waiting(pull(52, { decision: 'APPROVED', state: 'CLEAN' }));
  assert.deepEqual([one.kind, one.text, one.button], ['merge', '52 is approved and its tests pass.', 'Merge it on GitHub']);
  assert.equal(waiting(pull(52, { decision: 'APPROVED', state: 'CLEAN', tests: null }))[0].text, '52 is approved.');
  // Alone in a repository, nobody else will ever look at it.
  assert.equal(waiting(pull(52, { decision: null, state: 'CLEAN' }))[0].text, 'The tests pass in 52, and it needs no review.');
});

test('one that waits for somebody else, or for a machine, is left out', () => {
  assert.deepEqual(waiting(
    pull(1), // a review has to come first
    pull(2, { decision: null, state: 'CLEAN', requested: ['grace'] }),
    pull(3, { decision: 'CHANGES_REQUESTED', requested: ['grace'], reviews: [{ author: 'grace', state: 'CHANGES_REQUESTED', at: at(11) }] }), // asked to look again
    pull(4, { decision: 'APPROVED', state: 'BLOCKED', tests: 'running' }),
    pull(5, { decision: 'APPROVED', state: 'CLEAN', auto: true }),
    pull(6, { decision: 'APPROVED', state: 'BLOCKED' }),
    pull(7, { author: 'theo', tests: 'fail', conflict: true }), // theirs to solve
    pull(8, { author: 'theo', requested: ['grace'] }),
    pull(9, { author: 'theo', requested: ['sam'], draft: true }),
    pull(10, { draft: true, tests: 'fail' }),
  ), []);
});

test('the most urgent kind comes first', () => {
  const kinds = waiting(
    pull(1, { decision: 'APPROVED', state: 'CLEAN' }), pull(2, { author: 'theo', requested: ['sam'] }), pull(3, { conflict: true }),
    pull(4, { reviews: [{ author: 'grace', state: 'CHANGES_REQUESTED', at: at(11) }] }), pull(5, { tests: 'fail' }),
  ).map(({ kind }) => kind);
  assert.deepEqual(kinds, ['fix', 'answer', 'conflict', 'review', 'merge']);
});

test('a failure and then a pass are one line', () => {
  assert.deepEqual(texts({ runs: [run(false, at(13, 7), { name: 'Big test' }), run(false, at(13, 30), { name: 'Big test' }), run(true, at(14), { name: 'Big test' })] }), ["The big test on main passed. It had failed at 13:07, so there's nothing to fix."]);
  assert.deepEqual(texts({ runs: [run(false, at(13, 7, 1)), run(true, at(14))] }), ["The tests on main passed. They had failed on Tuesday, so there's nothing to fix."]);
  assert.deepEqual(texts({ runs: [run(true, at(13)), run(true, at(14))] }), []);
  // It failed again after that, so there is something to fix.
  assert.deepEqual(texts({ runs: [run(false, at(11)), run(true, at(12)), run(false, at(13))] }), ['The tests on main failed.', 'The tests on main passed. They had failed at 11:00.']);
});

test('merges by one person within a day are one line, and those by bots and by you are none', () => {
  assert.deepEqual(texts({ merged: [
    landed(1), landed(2, { mergedAt: at(11), title: 'fix: remove the old menu (#2)' }), landed(3, { mergedAt: at(9) }),
    landed(4, { author: 'renovate', bot: true }), landed(5, { author: 'sam', by: 'sam' }), landed(6, { author: 'ada', title: 'Dark mode', mergedAt: at(8) }),
    landed(7, { author: 'kim', mergedAt: at(8, 0, 3) }),
  ] }), ['theo removed the old menu, and finished 2 more.', 'ada finished "Dark mode".']);
});

test('what your agent did, and what others did with yours', () => {
  assert.deepEqual(texts({
    merged: [landed(1, { author: 'sam', by: 'sam', agent: 'Claude' }), landed(2, { author: 'sam', by: 'grace', mergedAt: at(9) })],
    closed: [{ number: 12, title: 'Paste crashes', url: url(12), by: 'grace', closedAt: at(8) }, { number: 13, title: 'Old', by: 'stale', bot: true, closedAt: at(8) }, { number: 14, title: 'Done', by: 'theo', byPull: true, closedAt: at(8) }],
    comments: [{ author: 'ada', at: at(7), url: url(2), number: 2, pull: true, what: 'APPROVED' }, { author: 'ada', at: at(6), number: 12 }, { author: 'ada', at: at(5), number: 12 }, { author: 'sam', at: at(7), number: 12 }, { author: 'helper', bot: true, at: at(7), number: 12 }],
  }), ['Your Claude added a dark mode.', 'grace accepted your change 2.', 'grace closed issue 12, "Paste crashes".', 'ada approved change 2.', 'ada wrote 2 times in issue 12.']);
});

test('twelve at most, the newest first', () => {
  const { happened } = say({ comments: Array.from({ length: 20 }, (_, i) => ({ author: 'ada', at: at(10, i), number: i, url: url(i) })) });
  assert.equal(happened.length, 12);
  assert.equal(happened[0].text, 'ada wrote in issue 19.');
  assert.equal(happened[0].at, Date.parse(at(10, 19)));
});

test('a title becomes a sentence, or stays a title', () => {
  for (const [title, words] of [
    ['feat(web): add a dark mode (#12)', 'added a dark mode'], ['Fixes a crash on paste.', 'fixed a crash on paste'], ['web: Removed the menu', 'removed the menu'], ['[app] Simplify sign-in', 'simplified sign-in'],
    ['Revert "Add a menu"', 'took back "Add a menu"'], ['Test the sign-in page', 'tested the sign-in page'],
    ['Dark mode', null], ['fix: long pastes crash', null], ['Fix for the crash', null], ['Updates to the guide', null], ['Test times in the guide', null], ['Add a page and fix the menu', null], ['Fix CI on Windows', null], ['Update', null], ['', null], [null, null],
  ]) assert.equal(didWhat(title), words, String(title));
});

test("strangers' words can't hide anything, and only safe addresses become links", () => {
  const { happened: [one] } = say({ merged: [landed(1, { author: 'th\u202eeo', title: 'Add \u001b[31ma\u200b dark 🎉 mode\n"now"', url: 'javascript:alert(1)' })] });
  assert.equal(one.text, 'theo added a dark mode "now".');
  assert.equal(one.url, null);
});

test('no word that only programmers know', () => {
  const all = say({
    runs: [run(true, at(9)), run(false, at(10)), run(false, at(11), { name: '.github/workflows/ci.yml' }), run(false, at(12), { name: 'PR workflow' })],
    open: [pull(1, { tests: 'fail' }), pull(2, { conflict: true }), pull(3, { author: 'theo', requested: ['sam'] })], merged: [landed(4)],
  });
  for (const { text, why = '' } of [...all.waiting, ...all.happened]) assert.doesNotMatch(`${text} ${why}`, /\b(?:CI|PR|HEAD|check suite|workflow)\b/i);
});

test('the numbers of 30 days', () => {
  const { numbers } = say({
    merged: [landed(1), landed(2, { author: 'sam' }), landed(3, { mergedAt: at(10, 0, 29), createdAt: at(10, 0, 40) }), landed(4, { mergedAt: at(10, 0, 30), createdAt: at(10, 0, 40) })],
    closed: [{ number: 5, closedAt: at(9), by: 'x' }, { number: 6, closedAt: at(9, 0, 30), by: 'x' }, { pull: true, createdAt: at(9) }], open: [pull(7)],
  });
  assert.equal(numbers.merged.length, 30);
  assert.deepEqual(numbers.merged.filter(({ count }) => count), [{ day: '2027-02-09', count: 1 }, { day: '2027-03-10', count: 2 }]);
  assert.deepEqual([numbers.closed, numbers.opened, numbers.mine], [1, 4, 1]);
});

// ---- asking GitHub, with a gh that isn't one ----

const log = (address = 'https://github.com/acme/app.git') => ({ ref: 'refs/heads/agent-board', remote: 'origin', config: () => address, rewrites: () => false });
const person = (login) => ({ __typename: 'User', login });
const connection = (nodes, next = null) => ({ pageInfo: { hasNextPage: !!next, endCursor: next }, nodes });
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const ended = (number, more = {}) => ({ number, title: 'Add a dark mode', url: url(number), body: '', headRefName: 'x', createdAt: ago(90), updatedAt: ago(20), mergedAt: ago(20), author: person('theo'), mergedBy: person('theo'), mergeCommit: { oid: `c${number}` }, ...more });
const suite = (conclusion, minutes, more = {}) => ({ conclusion, updatedAt: ago(minutes), url: 'https://github.com/acme/app', branch: { name: 'main' }, app: { name: 'GitHub Actions' }, workflowRun: { url: 'https://github.com/acme/app/actions/runs/9', event: 'push', workflow: { name: 'CI' } }, ...more });
const asking = { number: 60, title: 'Dark mode', url: url(60), isDraft: false, changedFiles: 2, createdAt: ago(50), mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', author: person('theo'), reviewRequests: { nodes: [{ requestedReviewer: null }] }, latestOpinionatedReviews: { nodes: [] }, commits: { nodes: [{ commit: { committedDate: ago(50), statusCheckRollup: { state: 'SUCCESS' } } }] } };
const whole = (more = {}) => ({
  viewer: { login: 'sam' }, own: { nodes: [] }, asked: { nodes: [asking] },
  repository: {
    open: connection([{ number: 60, createdAt: ago(50) }, { number: 61, createdAt: ago(40) }]), ended: connection([ended(31)]), closed: connection([]), talk: { nodes: [] }, pulls: { nodes: [] },
    defaultBranchRef: { name: 'main', target: { history: { nodes: [{ oid: 'c31', checkSuites: { nodes: [suite('FAILURE', 10), suite('SKIPPED', 5), suite('FAILURE', 5, { workflowRun: { url: 'https://github.com/x', event: 'dynamic', workflow: { name: 'Package updates' } } })] } }, { oid: 'c30', checkSuites: { nodes: [suite('SUCCESS', 60)] } }] } } }, ...more,
  },
});
const gives = (...answers) => {
  const calls = [];
  // The first look is three questions at once. Here each of them gets all of it.
  const first = answers.shift();
  const gh = (command, args, options) => { calls.push({ command, args, options }); const next = calls.length <= 3 || !answers.length ? first : answers.length > 1 ? answers.shift() : answers[0]; return { status: 0, stderr: '', ...(next.repository ? { stdout: JSON.stringify({ data: next }) } : next) }; };
  return { gh, calls };
};

test('three questions at once give all of it', async () => {
  const { gh, calls } = gives(whole());
  const news = await readNews(log(), Date.now() - 3_600_000, gh);
  assert.equal(news.problem, null);
  assert.equal(news.me, 'sam');
  assert.deepEqual(news.waiting.map(({ kind, number }) => [kind, number]), [['fix', 31], ['review', 60]]); // 60 asks a team of Sam's
  assert.deepEqual(news.happened.map(({ text }) => text), ['The tests on main failed.', 'theo added a dark mode.']);
  assert.deepEqual([news.numbers.opened, news.numbers.mine], [3, 0]);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].command, 'gh');
  assert.ok(calls[0].options.timeout <= 20_000);
});

test('runs that overlap on GitHub are told apart by their commits', async () => {
  const broken = async (newest, older) => (await readNews(log(), 0, gives(whole({ defaultBranchRef: { name: 'main', target: { history: { nodes: [{ oid: 'c31', checkSuites: { nodes: [newest] } }, { oid: 'c30', checkSuites: { nodes: [older] } }] } } } })).gh)).waiting.filter(({ kind }) => kind === 'fix').map(({ number, url }) => [number, url]);
  const slow = { workflowRun: { url: 'https://github.com/acme/app/actions/runs/8', event: 'push', workflow: { name: 'CI' } } };
  assert.deepEqual(await broken(suite('SUCCESS', 10), suite('FAILURE', 5, slow)), []);
  assert.deepEqual(await broken(suite('FAILURE', 10), suite('SUCCESS', 5, slow)), [[31, 'https://github.com/acme/app/actions/runs/9']]);
  assert.deepEqual(await broken(suite('SUCCESS', 5), suite('FAILURE', 10, slow)), []);
  assert.deepEqual(await broken(suite('FAILURE', 5), suite('SUCCESS', 10, slow)), [[31, 'https://github.com/acme/app/actions/runs/9']]);
});

test('what goes on over several pages is read to its end, and said when it is not', async () => {
  const two = { repository: { ended: connection([ended(29)]) } };
  const { gh, calls } = gives(whole({ ended: connection([ended(31)], 'next"one') }), two);
  const news = await readNews(log(), 0, gh);
  assert.equal(news.numbers.merged.reduce((sum, { count }) => sum + count, 0), 2);
  assert.equal(news.problem, null);
  assert.match(calls[3].args.join(' '), /after: "next\\"one"/);
  const half = await readNews(log(), 0, gives(whole({ ended: connection([ended(31)], 'x') }), { status: 1, stdout: '', stderr: 'HTTP 502' }).gh, 0);
  assert.match(half.problem, /numbers can be too low/);
  assert.equal(half.waiting.length, 2);
});

test('a busy moment at GitHub is asked about once more', async () => {
  let turns = 0;
  const news = await readNews(log(), 0, (command, args) => { turns += 1; return turns <= 3 ? { status: 1, stdout: '', stderr: 'gh: HTTP 502' } : { status: 0, stderr: '', stdout: JSON.stringify({ data: whole() }) }; }, 0);
  assert.equal(turns, 6);
  assert.equal(news.problem, null);
});

test('an agent is known by its branch or by what it wrote', async () => {
  const made = async (more) => (await readNews(log(), 0, gives(whole({ defaultBranchRef: null, ended: connection([ended(31, { author: person('sam'), ...more })]) })).gh)).happened.map(({ text }) => text);
  assert.deepEqual(await made({ headRefName: 'codex/menu' }), ['Your Codex added a dark mode.']);
  assert.deepEqual(await made({ body: 'A menu.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)' }), ['Your Claude added a dark mode.']);
  assert.deepEqual(await made({ mergedBy: person('sam') }), []);
});

test('without gh, a sign-in, GitHub or an answer, the lists are empty and a sentence says what to do', async () => {
  const failed = async (answer, address) => {
    const news = await readNews(log(address), 0, gives({ status: 1, stdout: '', ...answer }).gh, 0);
    assert.deepEqual([news.me, news.waiting, news.happened, news.numbers], [null, [], [], { merged: [], closed: null, opened: null, mine: null }]);
    return news.problem;
  };
  assert.match(await failed({ status: null, error: Object.assign(new Error('spawnSync gh ENOENT'), { code: 'ENOENT' }) }), /^GitHub's own small app is missing/);
  assert.match(await failed({ status: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' }), /^Sign in to GitHub/);
  assert.match(await failed({ status: null, error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) }), /slow right now/);
  assert.match(await failed({ stdout: JSON.stringify({ data: { repository: null }, errors: [{ message: "Could not resolve to a Repository with the name 'acme/app'." }] }) }), /can't see acme\/app/);
  assert.match(await failed({ stderr: 'gh: HTTP 502' }), /slow right now/); // not this person's connection
  assert.match(await failed({ stderr: 'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com' }), /your internet connection/);
  assert.match(await failed({ stderr: 'gh: odd\u001b[31m' }), /Try again in a minute\. It said: gh: odd\./);
  assert.match(await failed({}, '/srv/git/app.git'), /isn't on GitHub/);
});

test('says when each one last moved, and leaves codes out of titles it quotes', () => {
  const [one] = tell({ me: 'sam', now: at(12), open: [{ number: 7, title: 'docs(menu): propose 12, ask before closing (#40, #41)', url: 'https://github.com/o/r/pull/7', author: 'ada', requested: ['sam'], reviews: [{ author: 'theo', state: 'COMMENTED', at: at(9) }], createdAt: at(5), pushedAt: at(8), tests: 'pass' }] }).waiting;
  assert.equal(one.at, new Date(at(9)).getTime());
  assert.match(one.text, /propose/);
  assert.doesNotMatch(one.text, /docs\(menu\)|#/);
});

test('an approved pull request no longer waits for another look', () => {
  const pull = { number: 8, title: 'Add a page', url: 'https://github.com/o/r/pull/8', author: 'ada', requested: ['sam'], tests: 'pass' };
  assert.equal(tell({ me: 'sam', now: at(12), open: [{ ...pull, decision: 'APPROVED' }] }).waiting.length, 0);
  assert.equal(tell({ me: 'sam', now: at(12), open: [pull] }).waiting.length, 1);
});
