import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { readIssues, sortIssues } from '../tool/issues.mjs';

const now = '2027-01-01T12:00:00Z';
const issue = (number, more = {}) => ({ number, title: `Issue ${number}`, body: 'Expected: the saved name appears.',
  user: { login: 'alex' }, author_association: 'MEMBER', assignees: [], labels: [], comments: 0,
  created_at: '2026-12-30T12:00:00Z', updated_at: now, html_url: `https://github.com/acme/app/issues/${number}`, ...more });
const sort = (issues, more = {}) => sortIssues({ issues, me: 'alex', now, ...more });
const numbers = (rows) => rows.map(({ number }) => number);
const log = { remote: 'origin', config: () => 'https://github.com/acme/app.git', rewrites: () => false };

test('each of the six groups has the exact public shape and an evidence-based reason', () => {
  const groups = sort([issue(1), issue(2, { body: 'Please improve this.' }), issue(3),
    issue(4, { assignees: [{ login: 'sam' }] }), issue(5, { labels: [{ name: 'question' }] }),
    issue(6, { labels: [{ name: 'epic' }] })], { merged: [{ number: 31, body: 'Fixes #3' }] });
  for (const [index, group] of ['ready', 'almost', 'built', 'teammate', 'answer', 'big'].entries()) {
    assert.deepEqual(numbers(groups[group]), [index + 1]);
    const row = groups[group][0];
    assert.deepEqual(Object.keys(row), ['number', 'title', 'url', 'why', 'age', 'by', 'outside', 'hidden']);
    assert.ok(row.why.length < 120);
    assert.equal(row.age, 2);
    assert.equal(row.by, 'alex');
    assert.equal(row.url, `https://github.com/acme/app/issues/${index + 1}`);
  }
  assert.equal(groups.built[0].why, 'Finished work, number 31, says it fixes this. Look before you start.');
  assert.match(groups.teammate[0].why, /sam/);
});

test('first matching group wins, including outside issues, with no duplicates', () => {
  const issues = [issue(1, { body: '', labels: ['epic'], assignees: [{ login: 'sam' }] }),
    issue(2, { body: '', labels: ['epic'] }), issue(3, { labels: ['question', 'epic'] }),
    issue(4, { body: 'Large work', labels: ['epic'] }), issue(5, { author_association: 'NONE' })];
  const groups = sort(issues, { merged: [{ number: 10, body: 'Closes #1' }], open: [{ number: 11, body: '#2' }] });
  assert.deepEqual(numbers(groups.built), [1]);
  assert.deepEqual(numbers(groups.teammate), [2]);
  assert.deepEqual(numbers(groups.answer), [3]);
  assert.deepEqual(numbers(groups.big), [4]);
  assert.deepEqual(numbers(groups.almost), [5]);
  assert.equal(Object.values(groups).flat().length, issues.length);
  assert.equal(groups.almost[0].why, 'Someone outside the team wrote it. Read it first.');
  for (const author_association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIMER', undefined]) {
    assert.equal(sort([issue(9, { author_association })]).ready.length, 0);
  }
  for (const author_association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    assert.equal(sort([issue(9, { author_association })]).ready.length, 1);
  }
});

test('closing forms, title suffixes and branches count; unrelated numbers and repositories do not', () => {
  for (const word of ['close', 'closes', 'closed', 'fix', 'fixes', 'fixed', 'resolve', 'resolves', 'resolved']) {
    assert.equal(sort([issue(12)], { merged: [{ number: 31, body: `${word.toUpperCase()}: #12` }] }).built.length, 1);
  }
  for (const pull of [{ title: 'Save a name (#12)' }, { head: { ref: 'fixes-12-save' } }, { headRefName: 'fix/12' },
    { body: 'Fixes https://github.com/acme/app/issues/12' }]) {
    assert.equal(sort([issue(12)], { merged: [{ number: 31, ...pull }] }).built.length, 1);
  }
  for (const body of ['See #12', 'Fixes #123', 'Fixes other/repo#12', 'Fixes https://github.com/other/repo/issues/12', 'Prefixes #12']) {
    assert.equal(sort([issue(12)], { merged: [{ number: 31, body }] }).built.length, 0);
  }
  assert.equal(sort([issue(12)], { open: [{ number: 32, title: 'Discuss #12', draft: true }] }).teammate.length, 1);
  assert.equal(sort([issue(12)], { open: [{ number: 32, head: { ref: 'issue/12' } }] }).teammate.length, 1);
  assert.equal(sort([issue(12)], { open: [{ number: 32, body: 'other/repo#12' }] }).ready.length, 1);
});

test('qualified references identify local issues in merged and open pulls without matching other repositories', () => {
  for (const reference of ['acme/app#12', 'ACME/App#12', '#12', 'https://github.com/acme/app/issues/12']) {
    for (const field of ['body', 'title']) {
      const built = sort([issue(12)], { merged: [{ number: 31, [field]: `Fixes ${reference}` }] });
      assert.deepEqual(numbers(built.built), [12], `merged ${field}: ${reference}`);
      const taken = sort([issue(12)], { open: [{ number: 32, draft: true, [field]: `Work on ${reference}` }] });
      assert.deepEqual(numbers(taken.teammate), [12], `open ${field}: ${reference}`);
    }
  }
  for (const reference of ['other/app#12', 'acme/other#12', 'other/acme/app#12', 'https://example.test/acme/app#12', 'acme/app#123']) {
    const groups = sort([issue(12)], { merged: [{ number: 31, body: `Fixes ${reference}` }],
      open: [{ number: 32, body: `Work on ${reference}` }] });
    assert.deepEqual(numbers(groups.ready), [12], reference);
  }
});

test('reader recognizes qualified references from injected REST responses', async () => {
  const result = await readIssues(log, (bin, args) => {
    const address = args.at(-1);
    const data = address === 'user' ? { login: 'alex' }
      : address === 'repos/acme/app' ? { open_issues_count: 4 }
      : address.includes('/issues?') ? [issue(12), issue(13), issue(14)]
      : address.includes('state=open') ? [{ number: 32, draft: true, body: 'Work on acme/app#13 and other/app#14' }]
      : [{ number: 31, body: 'Fixes acme/app#12', merged_at: now, updated_at: now }];
    return { status: 0, stdout: JSON.stringify(data) };
  });
  assert.equal(result.problem, null);
  assert.deepEqual(numbers(result.groups.built), [12]);
  assert.deepEqual(numbers(result.groups.teammate), [13]);
  assert.deepEqual(numbers(result.groups.ready), [14]);
});

test('own assignment is ready, but another assignee takes precedence and names are cleaned', () => {
  assert.equal(sort([issue(1, { assignees: [{ login: 'ALEX' }] })]).ready.length, 1);
  const row = sort([issue(1, { title: '\u001b[31mTitle\u001b[0m\u200b', user: { login: 'a\u200blex' },
    assignees: [{ login: 'alex' }, { login: 's\u200bam' }] })]).teammate[0];
  assert.equal(row.title, 'Title');
  assert.equal(row.by, 'alex');
  assert.equal(row.why, 'Assigned to sam.');
});

test('answer and large labels accept case, spaces and punctuation', () => {
  for (const label of ['Decision needed', 'QUESTION', 'Needs_Info', 'needs info', 'Blocked', 'discussion', "Won’t-Fix"]) {
    assert.equal(sort([issue(1, { labels: [{ name: label }] })]).answer.length, 1, label);
  }
  for (const body of [null, '', '  \n  ']) assert.equal(sort([issue(1, { body })]).answer.length, 1);
  for (const label of ['Epic', 'size: XL', 'size/XXL']) assert.equal(sort([issue(1, { labels: [label] })]).big.length, 1, label);
});

test('five unticked issue tasks make work big; checked tasks and prose do not', () => {
  const tasks = Array.from({ length: 5 }, (_, i) => `- [ ] Resolve #${i + 10}`).join('\n');
  assert.equal(sort([issue(1, { body: tasks })]).big.length, 1);
  assert.equal(sort([issue(1, { body: tasks.replace('- [ ]', '- [x]') })]).ready.length, 1);
  assert.equal(sort([issue(1, { body: tasks.replaceAll(/#\d+/g, 'the name') })]).ready.length, 1);
  assert.equal(sort([issue(1, { body: tasks.replace('#10', '#1') })]).ready.length, 1);
  assert.equal(sort([issue(1, { body: tasks.replaceAll('- [ ]', '1. [ ]') })]).big.length, 1);
});

test('done evidence is a heading, line or checkbox, not a word somewhere in prose', () => {
  for (const body of ['Acceptance criteria\nSaved', '## Done when\nSaved', '**Expected**: saved', 'How to verify: save it',
    '### Steps\nSave it', '- [x] Save it', '* [ ] Save it']) {
    assert.equal(sort([issue(1, { body })]).ready.length, 1, body);
  }
  assert.equal(sort([issue(1, { body: 'I expected it to work, but here is no way to check.' })]).almost.length, 1);
});

test('hidden comments, invisible tags and zero-width characters are reported; hidden evidence does not make ready', () => {
  for (const extra of ['<!-- hidden -->', '<picture><source srcset="hidden"></picture>', '<SOURCE src="hidden">', '\u200b', '\u200d', '\ufeff']) {
    assert.equal(sort([issue(1, { body: `Expected: saved\n${extra}` })]).ready[0].hidden, true);
  }
  const row = sort([issue(1, { body: 'Please improve this.\n<!--\nExpected: saved\n-->' })]).almost[0];
  assert.equal(row.hidden, true);
  assert.equal(sort([issue(1)]).ready[0].hidden, false);
});

test('ready order is labelled priority, bugs, then oldest, with age based on creation', () => {
  const groups = sort([issue(1, { created_at: '2020-01-01' }), issue(2, { labels: ['bug'] }),
    issue(3, { labels: ['p1'] }), issue(4, { labels: ['high', 'bug'] }), issue(5, { labels: ['urgent'], created_at: '2025-01-01' }),
    issue(6, { labels: ['p0'], created_at: '2024-01-01' })]);
  assert.deepEqual(numbers(groups.ready), [4, 6, 5, 3, 2, 1]);
  assert.equal(sort([issue(1, { created_at: 'bad' })]).ready[0].age, null);
  assert.equal(sort([issue(1, { created_at: '2030-01-01' })]).ready[0].age, 0);
});

function reader(overrides = {}) {
  const calls = [];
  const run = (bin, args, options) => {
    calls.push({ bin, args, options });
    const address = args.at(-1);
    const page = Number(/&page=(\d+)/.exec(address)?.[1]);
    // 99 pull requests fill the first page, as they do on GitHub, where both come in one list.
    const data = address === 'user' ? { login: 'alex' } : address === 'repos/acme/app' ? { open_issues_count: 101 }
      : address.includes('/issues?') ? [[issue(1), ...Array.from({ length: 99 }, (_, i) => issue(i + 100, { pull_request: {} }))], [issue(2)]][page - 1]
      : address.includes('state=open') ? [{ number: 3, body: 'See #2', head: { ref: 'work' }, draft: true }] : [];
    return { status: 0, stdout: JSON.stringify(data), stderr: '', ...overrides };
  };
  return { calls, run };
}

test('reader uses only injected gh, reads every page of issues, and excludes REST pull rows', async () => {
  const { calls, run } = reader();
  const result = await readIssues(log, run);
  assert.equal(result.problem, null);
  assert.ok(Number.isFinite(Date.parse(result.at)));
  assert.deepEqual(numbers(result.groups.ready), [1]);
  assert.deepEqual(numbers(result.groups.teammate), [2]);
  assert.equal(calls.length, 6);
  for (const { bin, args, options } of calls) {
    assert.equal(bin, 'gh');
    assert.ok(args.includes('github.com'));
    assert.ok(options.timeout > 0 && options.timeout <= 20_000);
    assert.equal(options.env.GH_PROMPT_DISABLED, '1');
  }
});

test('reader returns actionable failures without partial groups or raw gh output', async () => {
  for (const [overrides, expected] of [[{ status: null, error: { code: 'ENOENT' } }, /Install.*gh/],
    [{ status: 1, stderr: 'private refusal details' }, /signed in/], [{ status: null, error: { code: 'ETIMEDOUT' } }, /slow right now/], [{ status: 1, stderr: 'gh: HTTP 502' }, /slow right now/],
    [{ status: 1, stderr: 'error connecting to api.github.com' }, /internet connection/],
    [{ stdout: 'not JSON' }, /update gh/]]) {
    const result = await readIssues(log, reader(overrides).run, 0);
    assert.equal(result.groups, null);
    assert.match(result.problem, expected);
    assert.ok(!result.problem.includes('private refusal details'));
  }
  assert.match((await readIssues({ ...log, remote: '.' }, () => assert.fail('must not ask gh'))).problem, /isn't on GitHub yet/);
  const result = await readIssues(log, () => { throw new Error('private process details'); });
  assert.equal(result.groups, null);
  assert.ok(!result.problem.includes('private process details'));
});

test('latest 200 means merge time, not recently updated old merges or unmerged closed pulls', async () => {
  const pages = [];
  const run = (bin, args) => {
    const address = args.at(-1);
    let data;
    if (address === 'user') data = { login: 'alex' };
    else if (address === 'repos/acme/app') data = { open_issues_count: 4 };
    else if (address.includes('/issues?')) data = [issue(1), issue(2), issue(3), issue(4)];
    else if (address.includes('state=open')) data = [];
    else {
      const page = Number(new URL(`https://example.test/${address}`).searchParams.get('page'));
      pages.push(page);
      data = page <= 2 ? Array.from({ length: 100 }, (_, i) => ({ number: page * 100 + i,
        body: i === 0 ? 'Fixes #1' : page === 2 && i === 99 ? 'Fixes #4' : '', merged_at: '2020-01-01', updated_at: now }))
        : [{ number: 900, body: 'Fixes #2', merged_at: '2026-12-31', updated_at: '2026-12-31' },
          { number: 901, body: 'Fixes #3', merged_at: null, updated_at: '2026-12-30' }];
    }
    return { status: 0, stdout: JSON.stringify(data) };
  };
  const result = await readIssues(log, run);
  assert.equal(result.problem, null);
  assert.deepEqual(pages, [1, 2, 3, 4]); // three at once after the first
  assert.deepEqual(numbers(result.groups.built), [1, 2]);
  assert.deepEqual(numbers(result.groups.ready), [3, 4]);
});

test('3,000 issues and pull requests sort in under one second without changing the inputs', () => {
  const issues = Array.from({ length: 3000 }, (_, i) => issue(i + 1));
  const merged = Array.from({ length: 1500 }, (_, i) => ({ number: 4000 + i, body: `Fixes #${i + 1}` }));
  const open = Array.from({ length: 1000 }, (_, i) => ({ number: 6000 + i, body: `See #${i + 1501}` }));
  const before = JSON.stringify({ issues, merged, open });
  const start = performance.now();
  const groups = sort(issues, { open, merged });
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 1000, `sorting took ${elapsed} ms`);
  assert.equal(groups.built.length, 1500);
  assert.equal(groups.teammate.length, 1000);
  assert.equal(groups.ready.length, 500);
  assert.equal(JSON.stringify({ issues, merged, open }), before);
});

test('words from outside the team take nothing away, and say whose they are', () => {
  const list = Array.from({ length: 5 }, (_, i) => `- [ ] #${i + 20}`).join('\n');
  const { big: [one] } = sort([issue(1, { author_association: 'NONE', body: list })]);
  assert.match(one.why, /outside the team/);
  const from = (author_association, body) => sort([issue(7)], { open: [{ number: 50, body, author_association }] });
  assert.equal(from('NONE', 'see #7').ready.length, 1);
  assert.equal(from('NONE', 'Fixes #7').teammate.length, 1);
  assert.equal(from('MEMBER', 'see #7').teammate.length, 1);
});
