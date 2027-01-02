// GitHub's records suggest what to read next; a closing reference is not proof of a fix.
import { plainTitle } from './plain.mjs';
import { LONG, ask, offline } from './hub.mjs';
import { place, TEAM } from './github.mjs';
import { clean } from './rules.mjs';

const DAY = 86_400_000;
const hiddenTag = /<(?:picture|source|script|style|template|head)\b/i;
const invisible = /\p{Default_Ignorable_Code_Point}/u;
const normalized = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
const names = (issue) => (issue.labels ?? []).map((label) => normalized(typeof label === 'string' ? label : label.name));
const time = (value) => value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
const visible = (body) => body.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(picture|script|style|template|head)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '').replace(/<[^>]*>/g, '');

function manyIssues(body, number) {
  let count = 0;
  for (const [line] of body.matchAll(/^\s*(?:[-+*]|\d+[.)])\s+\[ \].*$/gm)) {
    if ([...line.matchAll(/(?:#|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/)(\d+)\b/g)].some((match) => +match[1] !== number)) count += 1;
    if (count >= 5) return true;
  }
  return false;
}

/** Index references once, rather than comparing every issue with every pull request. */
function references(pulls, merged, urls) {
  const found = new Map();
  for (const pull of pulls) {
    // Naming an issue is enough from someone on the team. A stranger has to say they fix it, or one list could take them all.
    const closing = merged || (pull.author_association !== undefined && !TEAM.includes(pull.author_association));
    const put = (number) => { if (!found.has(+number)) found.set(+number, pull.number); };
    const title = String(pull.title ?? '');
    // Resolve full URLs and owner/repo#number only against the issues in this repository.
    const local = (text) => String(text ?? '')
      .replace(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/gi, (url) => urls.has(url.toLowerCase()) ? `#${urls.get(url.toLowerCase())}` : url)
      .replace(/(^|[^\w./:#-])([\w.-]+\/[\w.-]+)#(\d+)\b/g, (match, before, repo, number) => {
        const url = `https://github.com/${repo}/issues/${number}`.toLowerCase();
        return urls.has(url) ? `${before}#${urls.get(url)}` : match;
      });
    const text = `${local(title)}\n${local(pull.body)}`;
    const pattern = closing
      ? /\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi
      : /(?:^|[^\w/#])#(\d+)\b/g;
    for (const match of text.matchAll(pattern)) put(match[1]);
    if (closing) for (const match of title.matchAll(/\(#(\d+)\)/g)) put(match[1]);
    const branch = String(pull.head?.ref ?? pull.headRefName ?? '');
    const branchPattern = closing
      ? /(?:^|[/_-])(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)[/_-]+#?(\d+)(?=$|[/_-])/gi
      : /(?:^|[/_-])(?:issues?|close[sd]?|fix(?:es|ed)?|resolve[sd]?)[/_-]+#?(\d+)(?=$|[/_-])/gi;
    for (const match of branch.matchAll(branchPattern)) put(match[1]);
  }
  return found;
}

/** Returns the six groups alone. age is whole days since creation (null for an unknown date); by is the author. */
export function sortIssues({ issues = [], open = [], merged = [], me, now = Date.now() } = {}) {
  const groups = { ready: [], almost: [], built: [], teammate: [], answer: [], big: [] };
  const urls = new Map(issues.filter((issue) => issue.html_url).map((issue) => [issue.html_url.toLowerCase(), issue.number]));
  const built = references(merged, true, urls);
  const taken = references(open, false, urls);
  const order = new Map();
  for (const issue of issues) {
    if (issue.pull_request) continue; // REST's issues endpoint includes pull requests.
    const body = String(issue.body ?? '');
    const words = visible(body);
    const labels = names(issue);
    const outside = !TEAM.includes(issue.author_association);
    const assigned = (issue.assignees ?? []).find(({ login }) => login && login.toLowerCase() !== String(me ?? '').toLowerCase());
    const done = /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:acceptance\b|done when\b|expected\b|how to verify\b|steps\b)/im.test(words)
      || /^\s*(?:[-+*]|\d+[.)])\s+\[[ xX]\]/m.test(words);
    let group;
    let why;
    if (built.has(issue.number)) {
      group = 'built';
      why = `Finished work, number ${built.get(issue.number)}, says it fixes this. Look before you start.`;
    } else if (assigned || taken.has(issue.number)) {
      group = 'teammate';
      why = assigned ? `Assigned to ${clean(assigned.login, 40)}.` : `Someone's change, number ${taken.get(issue.number)}, is about this.`;
    } else if (!words.trim() || labels.some((label) => /decision|question|needsinfo|blocked|discussion|wontfix/.test(label))) {
      group = 'answer';
      why = !words.trim() ? 'It has no description; ask what needs to happen.' : 'Its labels say it needs an answer before work starts.';
    } else if (labels.some((label) => /epic|sizex+l/.test(label)) || manyIssues(words, issue.number)) {
      group = 'big';
      why = outside ? 'Several pieces of work, and someone outside the team wrote it. Read it first.' : 'Its label or list of other issues describes several pieces of work.';
    } else if (outside || !done) {
      group = 'almost';
      why = outside ? 'Someone outside the team wrote it. Read it first.' : 'It needs a description of how to tell when it is done.';
    } else {
      group = 'ready';
      why = 'It says what done looks like.';
    }
    const created = time(issue.created_at);
    groups[group].push({ number: issue.number, title: clean(plainTitle(issue.title), 200), url: issue.html_url ?? null, why,
      age: Number.isFinite(created) ? Math.max(0, Math.floor((time(now) - created) / DAY)) : null,
      by: clean(issue.user?.login, 60), outside, hidden: body.includes('<!--') || hiddenTag.test(body) || invisible.test(body) });
    // Labelled priority, then bugs, then creation time. No ranking value leaves this function.
    order.set(issue.number, { priority: labels.some((label) => /^(?:p[01]|priorityp[01]|high|priorityhigh|highpriority|urgent|priorityurgent)$/.test(label)), bug: labels.some((label) => label.includes('bug')), created: Number.isFinite(created) ? created : Infinity });
  }
  groups.ready.sort((a, b) => {
    const x = order.get(a.number), y = order.get(b.number);
    return Number(y.priority) - Number(x.priority) || Number(y.bug) - Number(x.bug) || x.created - y.created || a.number - b.number;
  });
  return groups;
}

const FULL = 100; // GitHub's largest page
const AT_ONCE = 6; // pages of what is open asked at once: GitHub says no to someone who asks a hundred things together
const AHEAD = 3; // pages of closed pull requests asked at once: a busy project has more than one
const BROKEN = 'GitHub gave an answer that could not be read. Ask one of your agents to update gh, then try again.';

/** Read through gh's existing sign-in. at is the ISO time of this attempt; failed reads never look like an empty backlog. */
export async function readIssues(log, run, pause) {
  const at = new Date().toISOString();
  const ends = Date.now() + LONG;
  try {
    const repo = place(log);
    if (!repo) return { at, groups: null, problem: "This project isn't on GitHub yet, so there are no issues to read." };
    const base = `repos/${repo.path}`;
    const look = async (address, list = true) => {
      const result = await ask(['api', '--hostname', 'github.com', address], { ends, run, pause });
      if (result.error?.code === 'ENOENT') throw new Error(`GitHub's own small app is missing. Ask one of your agents: "Install gh from cli.github.com and help me sign in."`);
      if (offline(result)) throw new Error("GitHub can't be reached from here. Look at your internet connection.");
      if (result.error?.code === 'ETIMEDOUT' || /HTTP 5\d\d/.test(result.stderr ?? '')) throw new Error('GitHub is slow right now. It is asked again by itself.');
      if (/secondary rate limit/i.test(result.stderr ?? '')) throw new Error('GitHub asks us to wait a minute. It is asked again by itself.');
      if (/rate limit/i.test(result.stderr ?? '')) throw new Error('GitHub takes no more questions from you for now. Try again in an hour.');
      if (result.status !== 0) throw new Error('GitHub said no. Ask one of your agents to check that you are signed in and may see this project.');
      try {
        const data = JSON.parse(result.stdout);
        if (list && !Array.isArray(data)) throw new Error();
        return data;
      } catch {
        throw new Error(BROKEN);
      }
    };
    // The project says how many are open, so that all pages but the first can be asked at once.
    const count = look(base, false).then((one) => Number(one?.open_issues_count) || 0);
    const all = async (kind) => {
      const first = await look(`${base}/${kind}?state=open&per_page=${FULL}&page=1`);
      if (first.length < FULL) return first;
      const pages = kind === 'issues' ? Math.ceil((await count) / FULL) : 2;
      const left = Array.from({ length: Math.max(1, pages - 1) }, (_, i) => i + 2);
      const rest = [];
      for (let i = 0; i < left.length; i += AT_ONCE) rest.push(...(await Promise.all(left.slice(i, i + AT_ONCE).map((page) => look(`${base}/${kind}?state=open&per_page=${FULL}&page=${page}`)))));
      // More may have come in since, or there are more pull requests than that.
      for (let page = rest.length + 2; rest.at(-1).length === FULL; page += 1) rest.push(await look(`${base}/${kind}?state=open&per_page=${FULL}&page=${page}`));
      return [...new Map([...first, ...rest.flat()].map((one) => [one.number, one])).values()];
    };
    // Closed pulls are ordered by update time, not merge time. Read until older updates cannot hide a newer merge.
    const landed = async () => {
      let merged = [];
      for (let page = 1; ; page += page === 1 ? 1 : AHEAD) {
        const some = await Promise.all(Array.from({ length: page === 1 ? 1 : AHEAD }, (_, i) => look(`${base}/pulls?state=closed&sort=updated&direction=desc&per_page=${FULL}&page=${page + i}`)));
        for (const rows of some) {
          merged = [...new Map([...merged, ...rows.filter((pull) => pull.merged_at)].map((one) => [one.number, one])).values()].sort((a, b) => time(b.merged_at) - time(a.merged_at)).slice(0, 200);
          if (rows.length < FULL || (merged.length === 200 && time(rows.at(-1).updated_at) <= time(merged.at(-1).merged_at))) return merged;
        }
      }
    };
    const [me, issues, open, merged] = await Promise.all([look('user', false), all('issues'), all('pulls'), landed(), count]);
    if (typeof me?.login !== 'string' || !me.login) throw new Error("GitHub doesn't know who you are. Ask one of your agents to help you sign in to gh.");
    return { at, groups: sortIssues({ issues, open, merged, me: me.login, now: at }), problem: null };
  } catch (error) {
    // Only our own actionable messages escape; gh output can contain private details.
    const problem = /^GitHub(?:'s own small app)?\b/.test(error.message ?? '')
      ? error.message : 'GitHub could not be read. Ask one of your agents to check that this project is on GitHub and that you are signed in.';
    return { at, groups: null, problem };
  }
}
