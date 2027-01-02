// What would be lost when an agent stops: it is asked once to write down what it did, and when nobody could ask it, as
// its window was closed or its plan ran out, the next agent in this folder hears what lies there. That second part is
// worked out from git alone, and stays on this computer: no words of the agent or the person are kept.
import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ago, label, same, shown } from './rules.mjs';
import { TOOL, few, quote } from './text.mjs';

const MINUTE = 60_000;
/** At most this often, however long someone works: every time costs the agent one more answer. */
const AGAIN = 30 * MINUTE;
const WRITES = new Set(['note', 'done', 'release', 'finding', 'decision', 'stuck', 'say', 'add']);

/** What lies in this folder that isn't on the main branch: the branch, its own commits, and the files with changes. */
function lies(log, main, board) {
  // Not `status`: that runs the filters and watchers a repository names in its settings, and this runs from a hook.
  const ask = (...args) => log.git(['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { allow: true }).out;
  const list = (...args) => ask(...args).split('\0').filter(Boolean);
  const head = ask('rev-parse', '--verify', '--quiet', 'HEAD').trim();
  const files = [...new Set([...changedFiles(log.root, list('diff-files', '--raw', '--no-abbrev', '--ignore-submodules', '-z')), ...(head ? list('diff-index', '--cached', '--name-only', '--ignore-submodules', '-z', head) : []), ...list('ls-files', '--others', '--exclude-standard', '--full-name', '-z', ':/')])];
  // What was handed in on the board isn't left lying, pushed or not.
  const handed = [...board.tasks.values()].map((task) => task.result?.commit).filter((id) => /^[0-9a-f]{40,64}$/.test(id ?? '')).slice(-100).map((id) => `^${id}`);
  const own = main && head ? Number(ask('rev-list', '--count', '--ignore-missing', 'HEAD', `^${main}`, ...handed).trim()) || 0 : 0;
  // A file's time and size say that it changed again, without reading it.
  const marks = files.slice(0, 500).map((file) => { const at = about(path.join(log.root, file)); return `${file} ${at?.mtimeMs} ${at?.size}`; });
  const hash = (lines) => createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16);
  return { head, files, own, branch: ask('branch', '--show-current').trim(), marks: hash(marks), print: hash([own ? head : '', ...marks]), empty: !files.length && !own };
}

/** Null for what isn't there, also when a folder of its path is a file now. */
function about(file) {
  try { return lstatSync(file); } catch { return null; }
}

/** Git lists a file that was only touched as well. This leaves out the ones that still say what they said. */
function changedFiles(root, raw) {
  const out = [];
  for (let at = 0; at + 1 < raw.length; at += 2) {
    const [was, is, id] = raw[at].slice(1).split(' ');
    const file = path.join(root, raw[at + 1]);
    const size = out.length < 200 && was === is && was.startsWith('100') ? about(file)?.size : null;
    if (size == null || size > 2_000_000 || blobId(file, id) !== id) out.push(raw[at + 1]);
  }
  return out;
}
function blobId(file, like) {
  try {
    const body = readFileSync(file);
    return createHash(like.length === 64 ? 'sha256' : 'sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
  } catch { return null; } // gone since, or not to be read: git says it changed
}

/** Whether something was committed in this folder since then. What a pull or another branch brought was made elsewhere. */
function made(log, from, to, since) {
  if (!from || !to) return false; // the same isn't enough: it may have committed on a branch and come back
  const { out } = log.git(['log', '-g', '-50', '--no-show-signature', '--date=unix', '--format=%gd%x1f%gs%x1f%H', 'HEAD'], { allow: true });
  const rows = out.split('\n').map((row) => row.split('\x1f')).map(([at, what, id]) => ({ at: Number(/\{(\d+)\}/.exec(at)?.[1]) * 1000, what: what ?? '', id })).filter(({ at }) => at + 1000 > since);
  // Git only knows the second. Of the one in which the session began, what led up to where it began was there before it.
  const began = rows.findLastIndex(({ at, id }) => at <= since && id === from);
  return (began < 0 ? rows : rows.slice(0, began)).some(({ what }) => /^(commit|cherry-pick|revert|am)\b/.test(what));
}

const book = (log) => log.recall('left') ?? {};
function keep(log, here) {
  const all = Object.entries({ ...book(log), [log.root]: here }).sort(([, a], [, b]) => b.at - a.at).slice(0, 50);
  log.remember('left', Object.fromEntries(all));
}
const lastBy = (board, me) => board.events.findLast((event) => WRITES.has(event.type) && same(event.who, me))?.id ?? null;
const sessions = (here) => Object.fromEntries(Object.entries(here?.sessions ?? {}).sort(([, a], [, b]) => b.at - a.at).slice(0, 20));

/**
 * At a session's start: what an earlier one left here that the board doesn't know of, or ''. `again` is for a session that
 * ran out of room and goes on: what it did before that still counts as its own.
 */
export function begin(log, board, me, main, now, again = false) {
  const here = book(log)[log.root];
  const it = lies(log, main, board);
  const mine = label(me);
  const said = [];
  if (here && here.saved !== it.print && !it.empty && here.who && here.who !== shown(me)) {
    // A name can hold words meant for the agent, or for a shell. Only what looks like a file is said.
    const plain = it.files.filter((file) => /^[\w@+-][\w@+./-]{0,120}$/.test(file));
    const parts = [it.files.length && `${it.files.length} changed ${it.files.length === 1 ? 'file that isn\'t' : 'files that aren\'t'} committed${plain.length ? ` (${few(plain, 6, plain.length < it.files.length ? 'at least ' : '')})` : ''}`, it.own && `${it.own} ${it.own === 1 ? 'commit that isn\'t' : 'commits that aren\'t'} on the main branch`].filter(Boolean);
    said.push(`Last at work in this folder: ${quote(here.who)}, ${ago(now - here.at)} ago. The board doesn't say how far it got; it may have been cut off. Here${/^[\w./-]{1,100}$/.test(it.branch) ? `, on branch ${quote(it.branch)},` : ''} ${it.files.length + it.own === 1 ? 'is' : 'are'} ${parts.join(' and ')}. Look at that before you change it or start over: git status, git diff, git log`);
  }
  keep(log, { ...here, saved: here ? (it.empty ? it.print : here.saved) : it.print, at: here?.at ?? now, sessions: { ...sessions(here), [mine]: (again && sessions(here)[mine]) || { ...fresh(it), entry: lastBy(board, me), since: now, at: now } } });
  return said.join('\n');
}

/** Someone is at work here. Kept so that the next one knows who it was, also when this one is cut off halfway. */
export function working(log, me, now) {
  const here = book(log)[log.root];
  if (here) keep(log, { ...here, who: shown(me), at: now });
}

/** What `init` writes. Committing only that is no news. */
const OURS = ['.agent-board', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json', '.codex/hooks.json', '.agents/hooks.json', '.grok/hooks', '.github/hooks'];
/**
 * What was committed here since anyone last handed in work on the board: an app that couldn't write to it, or a person who
 * never does, still leaves this. Three at most, and nothing once the board is ahead of them.
 */
export function unsaid(log, board, main, now) {
  const last = board.events.findLast((event) => event.type === 'done') ?? board.events[0];
  if (!main || !last) return '';
  const named = new Set([...board.tasks.values()].map((task) => task.result?.commit).filter(Boolean));
  const { out } = log.git(['--no-optional-locks', 'log', '-12', '--no-merges', '--no-show-signature', '--format=%H%x1f%ct%x1f%an%x1f%s', main, 'HEAD', '--', '.', ...OURS.map((file) => `:(exclude)${file}`)], { allow: true });
  const all = out.split('\n').map((row) => row.split('\x1f')).filter(([id, at]) => id && (Number(at) + 1) * 1000 > last.at && ![...named].some((one) => id.startsWith(one)));
  return all.length ? `Committed lately, and nobody wrote about it here:\n${all.slice(0, 3).map(([id, at, who, text]) => `- ${id.slice(0, 7)} ${quote(text, 100)}, by ${quote(who, 40)}, ${ago(now - at * 1000)} ago`).join('\n')}${all.length > 3 ? `\n- and ${all.length === 12 ? 'more' : `${all.length - 3} more`}: git log` : ''}` : '';
}

/** How it is here now, to tell later what changed. */
const fresh = (it) => ({ print: it.marks, head: it.head });
const ASK = `One thing before you stop. Something changed in this folder since you started, and the agent board doesn't know it. Was none of it yours? Then write nothing. Otherwise: Whoever goes on tomorrow, in this app or another, sees only what is on the board. So write it down now, in a few words:
- The work is finished: ${TOOL} done <task> "what changed" --run "<your test command>"
- It isn't, or you only looked into it: ${TOOL} note <task> "what you did" --tried "what didn't work" --next "what comes next, in the person's own words"
- No task for it yet: first ${TOOL} claim <short-name> --title "what it is for"
- The person settled something that later work has to follow: ${TOOL} decision <short-name> "what was decided" --about "other words for it". They approve it themselves.
Leave out what isn't true, and never write a secret. Was it too small for anyone to ever ask about? Then write nothing. Afterwards end with one short line, and don't repeat your last answer.`;

/** When an agent is about to stop: what to ask it, or '' to let it go. */
export function stopping(log, board, me, main, now) {
  const here = book(log)[log.root];
  const it = lies(log, main, board);
  const mine = label(me);
  const before = here?.sessions?.[mine];
  const entry = lastBy(board, me);
  const save = (one, more = {}) => keep(log, { saved: it.print, ...here, ...more, sessions: { ...sessions(here), [mine]: { asked: before?.asked, ...one, at: now } } });
  // The first this computer hears of this session: what lies here may be someone else's.
  if (!before) { save({ ...fresh(it), entry, since: now }); return ''; }
  if (entry !== before.entry) { save({ ...fresh(it), entry, since: now }, { saved: it.print, who: shown(me), at: now }); return ''; }
  if ((it.marks === before.print || !it.files.length) && !made(log, before.head, it.head, before.since ?? 0)) return '';
  if (now - (before.asked ?? 0) < AGAIN) return '';
  save({ ...before, asked: now }, { who: shown(me), at: now });
  // Where nothing can be kept, this would come back at every stop.
  return book(log)[log.root]?.sessions?.[mine]?.asked === now ? ASK : '';
}
