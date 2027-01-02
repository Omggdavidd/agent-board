// What happened on GitHub, and what of it waits for the person who asks, in words anyone can read. It only reads, through
// GitHub's own command, and says nothing that GitHub's answer doesn't show.
import { plain as readable } from './plain.mjs';
import { LONG, ask as question, offline } from './hub.mjs';
import { place } from './github.mjs';
import { clean } from './rules.mjs';

const DAY = 24 * 60 * 60_000;
const DAYS = 30;
const MOST = 12;
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---- words ----

const DEEDS = new Map(Object.entries({
  add: 'added', allow: 'allowed', apply: 'applied', avoid: 'avoided', bring: 'brought', bump: 'bumped', change: 'changed', clarify: 'clarified', correct: 'corrected', create: 'created', delete: 'deleted', disable: 'disabled', document: 'documented', drop: 'dropped', enable: 'enabled', ensure: 'ensured', explain: 'explained', extend: 'extended', fix: 'fixed', give: 'gave', handle: 'handled', hide: 'hid', ignore: 'ignored', implement: 'implemented', improve: 'improved', introduce: 'introduced', keep: 'kept', let: 'let', make: 'made', merge: 'merged', move: 'moved', prevent: 'prevented', reduce: 'reduced', refactor: 'refactored', remove: 'removed', rename: 'renamed', replace: 'replaced', restore: 'restored', revert: 'took back', rewrite: 'rewrote', show: 'showed', simplify: 'simplified', speed: 'sped', split: 'split', stop: 'stopped', support: 'supported', switch: 'switched', teach: 'taught', turn: 'turned', update: 'updated', upgrade: 'upgraded', use: 'used', write: 'wrote',
}));
/** As often a thing as a deed ("Test times", "Build folder"), so what follows has to show which. */
const MAYBE = new Map(Object.entries({ build: 'built', check: 'checked', cache: 'cached', design: 'designed', display: 'displayed', limit: 'limited', load: 'loaded', open: 'opened', release: 'released', run: 'ran', set: 'set', sort: 'sorted', start: 'started', test: 'tested' }));
const POINTS = /^(?:an?|the|all|each|every|our|its|this|that|these|those|your|their)$/i;
const A_THING = /^(?:for|of|in|is|are|was|were|and|or|from|by|at)$/i; // "Fix for the crash" is no deed
const JARGON = /\b(?:CI|CD|PRs?|HEAD|check suites?|workflows?)\b/i;
const EMOJI = /(?![#*\d])\p{Emoji_Presentation}|\p{Extended_Pictographic}/gu;

const plain = (text, max = 200) => clean(clean(readable(text), Infinity).replace(EMOJI, ''), max);
const quoted = (text) => `"${text.replaceAll('"', "'")}"`;

function deed(word, next) {
  const low = word.toLowerCase();
  const past = (map, test) => {
    for (const [now, then] of map) {
      if (low === now || low === then) return test() ? then : null;
      // "Fixes a crash", but not "Updates to the guide".
      if (low === `${now}s` || low === `${now}es` || low === `${now.replace(/y$/, 'ie')}s`) return test() && !/^to$/i.test(next) ? then : null;
    }
    return null;
  };
  return past(DEEDS, () => !A_THING.test(next)) ?? past(MAYBE, () => POINTS.test(next));
}

/** A title as what somebody did, to go after a name: "feat(web): add a dark mode (#12)" is "added a dark mode". Null when it can't be told. */
export function didWhat(title) {
  const words = plain(title).replace(/\s*\((?:#\d+(?:,\s*)?)+\)$/, '').replace(/^\[[^\]]*\]\s*/, '').replace(/^[\w./-]+(?:\([^)]*\))?!?:\s+/, '').replace(/\.$/, '');
  const [, first, rest] = /^(\p{L}+)\s+(\S.*)$/u.exec(words) ?? [];
  const then = first && deed(first, rest.split(' ')[0]);
  if (!then || JARGON.test(rest)) return null;
  // "Add a page and fix the menu" would need its second deed changed too, and that could be a name: "search and replace".
  const second = [...rest.matchAll(/(?:\band|,|;|&|\+)\s+(?:then\s+)?(\p{L}+)/giu)].some(([, word]) => DEEDS.has(word.toLowerCase()) || MAYBE.has(word.toLowerCase()));
  return second ? null : `${then} ${rest}`;
}
/** A title without the codes around it: the numbers at its end, and the "docs(adr): " at its start. */
export const bare = (title) => plain(title).replace(/\s*\((?:#\d+(?:,\s*)?)+\)$/, '').replace(/^[\w./-]+(?:\([^)]*\))?!?:\s+/, '').trim();
const titled = (title) => quoted(bare(title) || 'no title');
const stop = (text) => (/[.!?…]["']?$/.test(text) ? text : `${text}.`);

const ms = (time) => (typeof time === 'number' ? time : time instanceof Date ? time.getTime() : Date.parse(time ?? ''));
const two = (n) => String(n).padStart(2, '0');
const dayOf = (time) => { const d = new Date(time); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The day `back` days before, at noon: a day can have 23 or 25 hours. */
const daysBack = (now, back) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, 12).getTime(); };
/** 14:20 today, Monday before that. From a week ago on, a weekday would name the wrong one, so it's the date. */
function when(time, now, on = '') {
  const d = new Date(time);
  if (dayOf(time) === dayOf(now)) return `${on && 'at '}${two(d.getHours())}:${two(d.getMinutes())}`;
  for (let back = 1; back < 7; back += 1) if (dayOf(time) === dayOf(daysBack(now, back))) return `${on && 'on '}${WEEK[d.getDay()]}`;
  return `${on && 'on '}${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const nameOf = (login) => plain(login, 40) || 'Someone';
const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
/** Addresses go into links, and some come from other services: nothing but https gets through. */
const link = (url) => (/^https:\/\/[^\s"'<>]+$/.test(url ?? '') ? clean(url, 2000) : null);
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** What a run is called: "CI" is the tests, "Big test" is the big test, and any other name stays as it is, in quotes. */
function called(name) {
  const own = plain(name, 60);
  const left = own.replace(/^.*\/|\.ya?ml$/g, '').replace(/\b(?:CI|CD|PRs?|workflows?|pipelines?)\b/gi, ' ').replace(/[\s/&:_-]+/g, ' ').trim();
  if (!left || /^tests?$/i.test(left)) return { words: 'the tests', many: true };
  if (/\b(?:tests?|checks?|build)$/i.test(left)) return { words: `the ${left.toLowerCase()}`, many: /s$/i.test(left) };
  return { words: quoted(left), many: false };
}
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// ---- what needs this person ----

const TESTS = { pass: 'Tests pass.', fail: 'Tests fail.', running: 'Tests are still running.' };
const KINDS = ['fix', 'answer', 'conflict', 'review', 'merge'];

/** The one thing a pull request needs from `me`, or null when it waits for somebody else, or for nobody. */
function needs(one, me) {
  const n = one.number;
  const requested = one.requested ?? [];
  const reviews = one.reviews ?? [];
  const asked = (login) => requested.some((other) => same(other, login));
  if (!same(one.author, me)) {
    if (one.draft || !asked(me) || one.decision === 'APPROVED') return null; // approved: nobody waits for this one any more
    const did = didWhat(one.title);
    const files = Number.isInteger(one.files) ? ` ${one.files} ${one.files === 1 ? 'file' : 'files'}.` : '';
    return {
      kind: 'review',
      text: stop(did ? `${nameOf(one.author)} ${did}` : `${nameOf(one.author)} asks you to look at ${titled(one.title)}`),
      why: `${TESTS[one.tests] ?? 'No tests ran.'}${files}${one.conflict ? " It can't go in yet: someone changed the same lines." : ''}`,
      button: 'Review',
    };
  }
  // Asked to look again, a reviewer has the next move.
  const wants = reviews.filter((r) => r.state === 'CHANGES_REQUESTED' && !asked(r.author));
  const again = reviews.some((r) => r.state === 'CHANGES_REQUESTED' && asked(r.author));
  if (one.tests === 'fail' && !one.draft) return { kind: 'fix', text: `The tests fail in ${n}.`, why: wants.length ? `${nameOf(wants[0].author)} also asked you to change something.` : "It's your own change.", button: 'See what failed', url: one.url && `${one.url}/checks` };
  if (wants.length) {
    const names = list([...new Set(wants.map((r) => nameOf(r.author)))]);
    const since = wants.every((r) => ms(one.pushedAt) > ms(r.at));
    return { kind: 'answer', text: `${names} asked you to change something in ${n}.`, why: since ? 'It has changed since. If that was the answer, ask for another look.' : 'Nothing has changed in it since.', button: 'Read what they wrote' };
  }
  if (one.draft) return null;
  if (one.conflict) return { kind: 'conflict', text: `${n} can't go in yet: someone changed the same lines.`, why: 'Bring in the newest code and choose which lines stay.', button: 'See which files' };
  // Merging is for this person only when nothing else is in the way: no review to come, no test that runs, no rule that says no.
  if (again || requested.length || one.auto || one.tests === 'running' || one.state === 'BLOCKED' || one.decision === 'REVIEW_REQUIRED' || one.decision === 'CHANGES_REQUESTED') return null;
  const why = one.state === 'BEHIND' ? 'It has to be brought up to date first.' : 'Nothing else is in the way.';
  const button = 'Merge it on GitHub';
  const passed = one.tests === 'pass';
  if (one.decision === 'APPROVED' || reviews.some((r) => r.state === 'APPROVED')) return { kind: 'merge', text: `${n} is approved${passed ? ' and its tests pass' : ''}.`, why: passed ? why : `No tests ran. ${why}`, button };
  // Nobody was asked and nobody has to be: then it waits for its author alone. Only when GitHub itself says it can go in.
  return one.state === 'CLEAN' ? { kind: 'merge', text: passed ? `The tests pass in ${n}, and it needs no review.` : `${n} can go in, and it needs no review.`, why: passed ? 'Nobody else was asked to look at it.' : 'No tests ran, and nobody else was asked to look at it.', button } : null;
}

/**
 * Runs in a row that failed, per name, oldest first: { name, first, last, passed, start, url, pull, branch }. `start` says whether a pass came before.
 * In a row means commit after commit: a slow run of an older one can end last, and says nothing about the newest.
 */
function failures(runs) {
  const by = new Map();
  for (const run of [...runs].filter((r) => Number.isFinite(ms(r.at))).sort((a, b) => (a.commit ?? 0) - (b.commit ?? 0) || ms(a.at) - ms(b.at))) {
    const all = by.get(run.name) ?? by.set(run.name, { streaks: [], open: null, before: false }).get(run.name);
    if (run.ok) {
      if (all.open) Object.assign(all.open, { passed: ms(run.at), passedUrl: run.url });
      all.open = null;
      all.before = true;
    } else if (all.open) Object.assign(all.open, { first: Math.min(all.open.first, ms(run.at)), last: Math.max(all.open.last, ms(run.at)), url: run.url });
    else all.streaks.push((all.open = { name: run.name, first: ms(run.at), last: ms(run.at), passed: null, start: all.before, url: run.url, pull: run.pull ?? null, branch: run.branch }));
  }
  return [...by.values()].flatMap(({ streaks, open }) => streaks.map((one) => ({ ...one, fails: !!open })));
}

function brokenMain(broken, now) {
  if (!broken.length) return [];
  const [one] = [...broken].sort((a, b) => a.first - b.first);
  const { words, many } = called(one.name);
  const since = one.start ? `since ${when(one.first, now)}${one.pull ? `, after change ${one.pull}` : ''}` : `since ${when(one.first, now)} or longer`;
  const more = broken.length - 1;
  return [{ kind: 'fix', number: one.start ? one.pull : null, title: plain(one.name), text: 'The main version of your project is broken.', why: `${capital(words)} ${many ? 'fail' : 'fails'} ${since}.${more ? ` ${more} more ${more === 1 ? 'run fails' : 'runs fail'} too.` : ''}`, button: 'See what failed', url: link(one.url) }];
}

/** When an open pull request last moved, so that one from weeks ago can stand apart from today's. */
function moved(one) {
  const times = [one.createdAt, one.pushedAt, ...(one.reviews ?? []).map((r) => r.at)].map(ms).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

// ---- what happened ----

/** Newest first. What one person did of one sort within a day of its newest is one group. */
function grouped(items) {
  const out = [];
  for (const item of items.sort((a, b) => b.at - a.at)) {
    const group = out.find((g) => g[0].key === item.key && g[0].at - item.at < DAY);
    if (group) group.push(item);
    else out.push([item]);
  }
  return out;
}

function events({ me, merged, closed, comments, streaks, since, now }) {
  const after = (time) => ms(time) > since;
  const out = [];
  for (const one of streaks) {
    const { words, many } = called(one.name);
    const where = `${capital(words)} on ${plain(one.branch, 60) || 'main'}`;
    if (one.passed && one.passed < one.last) {
      // A newer commit had passed by then, so "it had failed" would tell it the wrong way round.
      if (one.last > since) out.push({ at: one.last, text: `${where} failed on an older change. ${many ? 'They' : 'It'} passed on a newer one${one.fails ? '' : ", so there's nothing to fix"}.`, url: link(one.url) });
    } else if (one.passed > since && one.passed) out.push({ at: one.passed, text: `${where} passed. ${many ? 'They' : 'It'} had failed ${when(one.first, now, 'on')}${one.fails ? '' : ", so there's nothing to fix"}.`, url: link(one.passedUrl) });
    else if (!one.passed && one.last > since) out.push({ at: one.last, text: `${where} failed${one.first === one.last ? '' : ` again. ${many ? 'They have' : 'It has'} failed since ${when(one.first, now)}`}.`, url: link(one.url) });
  }
  const items = [];
  for (const one of merged) {
    if (one.bot || !after(one.mergedAt)) continue;
    const at = ms(one.mergedAt);
    const mine = same(one.author, me);
    if (!mine || one.agent) {
      const who = mine ? `Your ${plain(one.agent, 40)}` : nameOf(one.author);
      items.push({ key: `in ${who}`, at, url: one.url, say: (n) => { const did = didWhat(one.title); return `${who} ${did ?? `finished ${titled(one.title)}`}${n > 1 ? `${did ? ', and finished' : ', and'} ${n - 1} more` : ''}`; } });
    } else if (one.by && !one.byBot && !same(one.by, me)) {
      items.push({ key: `merged ${one.by}`, at, url: one.url, say: (n) => `${nameOf(one.by)} accepted ${n > 1 ? `${n} of your changes` : `your change ${one.number}`}` });
    }
  }
  for (const one of closed) {
    // One that a pull request closed is told by that one. Who closed it isn't always known, and then it isn't said.
    if (one.pull || one.bot || one.byPull || !one.by || same(one.by, me) || !after(one.closedAt)) continue;
    items.push({ key: `closed ${one.by}`, at: ms(one.closedAt), url: one.url, say: (n) => `${nameOf(one.by)} closed ${n > 1 ? `${n} issues` : `issue ${one.number}, ${titled(one.title)}`}` });
  }
  for (const one of comments) {
    if (one.bot || !one.author || same(one.author, me) || !after(one.at)) continue;
    const where = `${one.pull ? 'change' : 'issue'} ${one.number}`;
    const what = { APPROVED: 'approved', CHANGES_REQUESTED: 'asked for changes in' }[one.what];
    items.push({ key: `${what} ${one.author} ${one.number}`, at: ms(one.at), url: one.url, say: (n) => (what ? `${nameOf(one.author)} ${what} ${where}` : `${nameOf(one.author)} wrote ${n > 1 ? `${n} times ` : ''}in ${where}`) });
  }
  for (const group of grouped(items)) out.push({ at: group[0].at, text: stop(group[0].say(group.length)), url: link(group[0].url) });
  return out.sort((a, b) => b.at - a.at).slice(0, MOST);
}

/**
 * What to show, from data alone. Times are as GitHub writes them, or in milliseconds.
 *
 * open: { number, title, url, author, draft, files, tests: 'pass' | 'fail' | 'running' | null, conflict, state, decision, auto, pushedAt,
 *   requested: [login], reviews: [{ author, state, at }] }, where state, decision and a review's state are GitHub's own words
 * merged: { number, title, url, author, bot, agent, by, byBot, createdAt, mergedAt }
 * runs: { name, ok, at, url, pull, branch, commit }, the finished ones on the main branch, where commit is higher for a newer commit;
 *   without it, the one that ended last counts as the newest
 * closed: { number, title, url, by, bot, byPull, closedAt }, or { pull: true, createdAt } for a pull request closed without merging
 * comments: { author, bot, at, url, number, pull, what }, where what is a review's state, or nothing
 *
 * numbers: merged has a row for each of 30 days, the oldest first; closed is issues; opened is pull requests; mine is
 * how many of the merged ones this person opened.
 */
export function tell({ me = null, open = [], merged = [], runs = [], closed = [], comments = [], since, now = Date.now() }) {
  now = ms(now);
  const from = Number.isFinite(ms(since)) ? ms(since) : now - DAY;
  const streaks = failures(runs);
  const mine = open.map((one) => ({ one, need: me ? needs(one, me) : null })).filter(({ need }) => need).map(({ one, need }) => ({
    kind: need.kind, number: one.number, title: plain(one.title), at: moved(one), text: need.text, why: need.why, button: need.button, url: link(need.url ?? one.url),
  }));
  mine.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.number - b.number);
  const days = new Map(Array.from({ length: DAYS }, (_, i) => [dayOf(daysBack(now, DAYS - 1 - i)), 0]));
  const within = (time) => Number.isFinite(ms(time)) && days.has(dayOf(ms(time)));
  const landed = merged.filter((one) => within(one.mergedAt));
  for (const one of landed) { const day = dayOf(ms(one.mergedAt)); days.set(day, days.get(day) + 1); }
  return {
    at: now,
    me: me && nameOf(me),
    waiting: [...brokenMain(streaks.filter((one) => !one.passed), now), ...mine],
    happened: events({ me, merged, closed, comments, streaks, since: from, now }),
    numbers: {
      merged: [...days].map(([day, count]) => ({ day, count })),
      closed: closed.filter((one) => !one.pull && within(one.closedAt)).length,
      opened: [...open, ...merged, ...closed.filter((one) => one.pull)].filter((one) => within(one.createdAt)).length,
      mine: landed.filter((one) => same(one.author, me)).length,
    },
  };
}

// ---- asking GitHub ----

const WHO = '{ __typename login }';
const PAGE = 'pageInfo { hasNextPage endCursor }';
const PULL = `... on PullRequest { number title url isDraft changedFiles createdAt mergeable mergeStateStatus reviewDecision isInMergeQueue author ${WHO} autoMergeRequest { enabledAt }
    reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }
    latestOpinionatedReviews(first: 20) { nodes { state submittedAt author ${WHO} } }
    commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } } }`;
/** What can need more than one page. Each part can also be asked on its own, for its next one. */
const PARTS = {
  open: (after) => `open: pullRequests(states: OPEN, first: 100, orderBy: { field: CREATED_AT, direction: DESC }${after}) { ${PAGE} nodes { number createdAt } }`,
  ended: (after) => `ended: pullRequests(states: [MERGED, CLOSED], first: 100, orderBy: { field: UPDATED_AT, direction: DESC }${after}) { ${PAGE} nodes {
    number title url body headRefName createdAt updatedAt mergedAt author ${WHO} mergedBy ${WHO} mergeCommit { oid } } }`,
  closed: (after) => `closed: issues(states: CLOSED, first: 100, filterBy: { since: $month }, orderBy: { field: UPDATED_AT, direction: DESC }${after}) { ${PAGE} nodes {
    number title url closedAt timelineItems(last: 1, itemTypes: CLOSED_EVENT) { nodes { ... on ClosedEvent { actor ${WHO} closer { __typename } } } } } }`,
};
/** What only needs asking once. A big repository has hundreds of open pull requests, so only this person's come with all that's known of them. */
const ONCE = `viewer { login }
  own: search(query: $own, type: ISSUE, first: 50) { nodes { ${PULL} } }
  asked: search(query: $asked, type: ISSUE, first: 50) { nodes { ${PULL} } }`;
const SAID = `comments(last: 10) { nodes { createdAt url author ${WHO} } }`;
const ALSO = `talk: issues(first: 20, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number ${SAID} } }
  pulls: pullRequests(first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number ${SAID} reviews(last: 10) { nodes { state submittedAt url author ${WHO} } } } }
  defaultBranchRef { name target { ... on Commit { history(first: 20) { nodes { oid checkSuites(first: 20) { nodes {
    conclusion updatedAt url branch { name } app { name } workflowRun { url event workflow { name } } } } } } } } }`;

const AGENTS = ['Claude', 'Codex', 'Cursor', 'Copilot', 'Gemini', 'Jules', 'Devin', 'Grok'];
/** The agent that made a pull request, where its branch or its text says so. An agent uses its person's account. */
function agentOf({ headRefName, body }) {
  const name = /^(\w+)\//.exec(headRefName ?? '')?.[1] ?? /^\W*(?:Generated (?:with|by)|Co-authored-by:) \[?(\w+)/im.exec(body ?? '')?.[1];
  return AGENTS.find((one) => same(one, name)) ?? null;
}

const nodes = (connection) => (connection?.nodes ?? []).filter(Boolean);
const isBot = (who) => who?.__typename === 'Bot' || /\[bot\]$/.test(who?.login ?? '');
const FAILED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE'];
const RUNS = ['push', 'schedule', 'workflow_dispatch', 'workflow_run', 'repository_dispatch', 'merge_group'];
const ROLLUP = { SUCCESS: 'pass', FAILURE: 'fail', ERROR: 'fail', PENDING: 'running', EXPECTED: 'running' };

/** GitHub's answer in the shapes that `tell` takes. */
function shaped(answer, me) {
  const asked = new Set(nodes(answer.asked).map(({ number }) => number));
  const whole = new Map([...nodes(answer.own), ...nodes(answer.asked)].filter((one) => one.number).map((one) => [one.number, one]));
  const said = (one, pull) => ({ author: one.author?.login, bot: isBot(one.author), at: one.submittedAt ?? one.createdAt, url: one.url, pull, what: one.state });
  const known = [...whole.values()].map((one) => {
    const requests = nodes(one.reviewRequests).map((r) => r.requestedReviewer);
    // GitHub's search knows whose teams were asked. It can be a little behind, so it only counts where a team still is.
    const team = requests.some((r) => r?.__typename !== 'User');
    const { committedDate, statusCheckRollup } = nodes(one.commits)[0]?.commit ?? {};
    return {
      number: one.number, title: one.title, url: one.url, author: one.author?.login, draft: one.isDraft, files: one.changedFiles, createdAt: one.createdAt,
      tests: ROLLUP[statusCheckRollup?.state] ?? null, conflict: one.mergeable === 'CONFLICTING', state: one.mergeStateStatus, decision: one.reviewDecision,
      auto: !!one.autoMergeRequest || !!one.isInMergeQueue, pushedAt: committedDate,
      requested: [...requests.map((r) => r?.login ?? 'a team'), ...(team && asked.has(one.number) ? [me] : [])],
      reviews: nodes(one.latestOpinionatedReviews).map((r) => ({ author: r.author?.login, state: r.state, at: r.submittedAt })),
    };
  });
  // Of all others only the day they came counts.
  const open = [...known, ...answer.open.filter(({ number }) => !whole.has(number))];
  const comments = [
    ...nodes(answer.pulls).flatMap((one) => [...nodes(one.comments), ...nodes(one.reviews).filter((r) => r.state !== 'PENDING')].map((c) => ({ ...said(c, true), number: one.number }))),
    ...nodes(answer.talk).flatMap((one) => nodes(one.comments).map((c) => ({ ...said(c, false), number: one.number }))),
  ];
  const merged = answer.ended.filter((one) => one.mergedAt).map((one) => ({
    number: one.number, title: one.title, url: one.url, author: one.author?.login, bot: isBot(one.author), agent: agentOf(one), by: one.mergedBy?.login, byBot: isBot(one.mergedBy), createdAt: one.createdAt, mergedAt: one.mergedAt,
  }));
  const closed = [
    ...answer.ended.filter((one) => !one.mergedAt).map((one) => ({ pull: true, createdAt: one.createdAt })),
    ...answer.closed.map((one) => {
      const { actor, closer } = nodes(one.timelineItems)[0] ?? {};
      return { number: one.number, title: one.title, url: one.url, by: actor?.login, bot: isBot(actor), byPull: closer?.__typename === 'PullRequest', closedAt: one.closedAt };
    }),
  ];
  const pulls = new Map(answer.ended.filter((one) => one.mergeCommit).map((one) => [one.mergeCommit.oid, one.number]));
  const main = answer.main?.name;
  const runs = nodes(answer.main?.target?.history).flatMap(({ oid, checkSuites }, i) => nodes(checkSuites)
    // A commit can have been tested on another branch before it came here, and a run about an issue or by a bot that
    // updates packages is no test of it. One that was stopped or skipped says nothing.
    .filter((one) => (!one.branch || one.branch.name === main) && (!one.workflowRun || RUNS.includes(one.workflowRun.event)) && (one.conclusion === 'SUCCESS' || FAILED.includes(one.conclusion)))
    .map((one) => ({ name: one.workflowRun?.workflow?.name ?? one.app?.name ?? '', ok: one.conclusion === 'SUCCESS', at: one.updatedAt, url: one.workflowRun?.url ?? one.url, pull: pulls.get(oid) ?? null, branch: main, commit: -i }))); // the newest commit comes first
  return { open, merged, runs, closed, comments };
}

/** Why GitHub gave no answer, as a sentence that says what to do. */
function refused({ error, stderr }, said, path) {
  const words = `${stderr ?? ''} ${said ?? ''}`;
  if (error?.code === 'ENOENT') return "GitHub's own small app is missing. Ask one of your agents: \"Install gh from cli.github.com and help me sign in.\"";
  if (error?.code === 'ETIMEDOUT') return 'GitHub is slow right now. It is asked again by itself.';
  if (/secondary rate limit/i.test(words)) return 'GitHub asks us to wait a minute. It is asked again by itself.';
  if (/rate limit/i.test(words)) return 'GitHub takes no more questions from you for now. Try again in an hour.';
  if (/auth login|bad credentials|HTTP 401/i.test(words)) return 'Sign in to GitHub with: gh auth login';
  if (/could not resolve to a repository|HTTP 404/i.test(words)) return `Your GitHub account can't see ${path}. Look which account is signed in with: gh auth status`;
  if (offline({ stderr: words })) return "GitHub can't be reached from here. Look at your internet connection.";
  if (/HTTP 5\d\d/.test(words)) return 'GitHub is slow right now. It is asked again by itself.';
  return stop(`GitHub gave no answer. Try again in a minute. It said: ${plain(said || stderr || error?.message || 'nothing', 200)}`);
}

/** What happened since `since`, and what waits for whoever is signed in to gh. Never throws: `problem` says what is wrong. */
export async function readNews(log, since, run, pause) {
  const now = Date.now();
  // No numbers rather than zeros: nobody counted.
  const nothing = (problem) => ({ at: now, me: null, waiting: [], happened: [], numbers: { merged: [], closed: null, opened: null, mine: null }, problem });
  const at = place(log);
  if (!at) return nothing("This project isn't on GitHub, so there is nothing to read from there.");
  const [owner, name] = at.path.split('/');
  const month = now - (DAYS + 1) * DAY;
  const from = Number.isFinite(ms(since)) ? ms(since) : now - DAY;
  const ends = now + LONG;
  const ask = async (query, given = {}) => {
    const values = Object.entries({ owner, name, ...given });
    const head = `query(${values.map(([key]) => `$${key}: ${['month', 'since'].includes(key) ? 'DateTime' : 'String'}!`).join(', ')})`;
    const done = await question(['api', 'graphql', '--hostname', 'github.com', '-f', `query=${head} { ${query} }`, ...values.flatMap(([key, value]) => ['-f', `${key}=${value}`])], { ends, run, pause });
    let data = null;
    let said = '';
    try {
      const all = JSON.parse(done.stdout);
      // gh also fails when one small part was refused, such as the name of a team, and the rest is there.
      data = all.data;
      said = all.errors?.[0]?.message ?? all.message ?? '';
    } catch { /* then stderr says why */ }
    return { data: data?.repository ? data : null, problem: data?.repository ? null : refused(done, said, at.path) };
  };
  const repository = (parts) => `repository(owner: $owner, name: $name) { ${parts.join('\n')} }`;
  // At the same time, and apart: one question for all of it takes GitHub so long that it sometimes gives up.
  const asking = [
    ask(`${ONCE} ${repository(['id'])}`, { own: `repo:${at.path} is:pr is:open author:@me`, asked: `repo:${at.path} is:pr is:open review-requested:@me` }),
    ask(repository(Object.values(PARTS).map((part) => part(''))), { month: new Date(month).toISOString() }),
    ask(repository([ALSO]), { since: new Date(from).toISOString() }),
  ];
  const [who, lists, more] = await Promise.all(asking);
  if (!who.data?.viewer?.login) return nothing(who.problem ?? 'Sign in to GitHub with: gh auth login');
  if (!lists.data || !more.data) return nothing(lists.problem ?? more.problem);
  const { viewer, own, asked } = who.data;
  const got = { ...lists.data.repository, talk: more.data.repository.talk, pulls: more.data.repository.pulls, defaultBranchRef: more.data.repository.defaultBranchRef };
  const answer = { own, asked, talk: got.talk, pulls: got.pulls, main: got.defaultBranchRef, open: [], ended: [], closed: [] };
  let missing = false;
  /** Every page of one kind. Newest first, and what ended last changed when it was merged or later: from a point on all of it is too old to count. */
  const rest = async (key) => {
    for (let some = got[key]; ;) {
      if (!some) { missing = true; return; }
      const page = nodes(some);
      answer[key].push(...page);
      const old = key !== 'closed' && page.length > 0 && Date.parse(page.at(-1).updatedAt ?? page.at(-1).createdAt) < month;
      if (!some.pageInfo?.hasNextPage || old) return;
      const { data } = await ask(repository([PARTS[key](`, after: ${JSON.stringify(some.pageInfo.endCursor)}`)]), key === 'closed' ? { month: new Date(month).toISOString() } : {});
      some = data?.repository[key];
    }
  };
  await Promise.all(Object.keys(PARTS).map(rest));
  // A page more can bring one again that changed in between.
  for (const key of Object.keys(PARTS)) answer[key] = [...new Map(answer[key].map((one) => [one.number, one])).values()];
  const ended = new Set(answer.ended.map(({ number }) => number));
  answer.open = answer.open.filter(({ number }) => !ended.has(number));
  answer.own = { nodes: nodes(own).filter(({ number }) => !ended.has(number)) };
  answer.asked = { nodes: nodes(asked).filter(({ number }) => !ended.has(number)) };
  const news = tell({ me: viewer.login, ...shaped(answer, viewer.login), since: from, now });
  return { ...news, problem: missing ? 'GitHub has more than it gave in time, so something can be missing here and the numbers can be too low. Try again in a minute.' : null };
}
