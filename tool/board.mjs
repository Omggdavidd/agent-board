#!/usr/bin/env node
// agent-board: who is on what, what they found, and whether someone else checked it, kept in your own git remote.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { BoardError, openLog } from './git.mjs';
import { doubts, online, place, pushers, withLogins } from './github.mjs';
import { hook } from './hook.mjs';
import { DEFAULTS, FINDING_STATES, LIMITS, Refused, ago, alike, clean, isName, isTaskId, label, trouble } from './rules.mjs';
import { findSecret, isPrefix } from './secrets.mjs';
import { APPS, FOLDER, doctor, plan, reach, removal, remove, steps, write } from './setup.mjs';
import { THEIRS, TOOL, change, finding, news, runFrom, show, status, views } from './text.mjs';
import { whoami } from './who.mjs';

const HELP = `The board says who is on what, what they found, and whether someone else checked it.

Working on something
  claim <task> [--title "…"]        take it; refused if someone has it. Names look like api/rate-limits
                                    --take moves your own claim here from another session
  note <task> "what you did"        keeps it yours. Add --tried "…" and --next "…" for whoever comes after you
  stuck <task> "what you need"      asks for help, and keeps it yours
  release <task> --tried "…" --next "…"
  done <task> "what changed" --proof "the command you ran and what it printed"

Checking someone else's work: show <task> first, which gives the exact line to use
  confirm <task> "what you ran and saw" --result <id>
  reject <task> "what is wrong" --result <id>

Looking
  status                            everything unfinished     (--json for a program)
  show <task>                       notes, failed tries, proof
  unread                            what others did since you last looked
  wait [--minutes 5]                waits until someone does something
  findings [words]                  what the team learned
  page [--port 4777]                the board in your browser, on this computer only
  online                            the address of the page your whole team can open
  accounts                          which GitHub account pushed the entries under each name

Adding
  add <task> [--title "…"]          for someone to pick up
  say <task> "…"                    a message on a task, whoever has it
  finding <name> "what it is" [--state checked|dead] [--task <task>]

Setting up
  join [--name "Sam"]               on a computer that just pulled the board: checks it works, and says what's left
  init                              adds the board to this repository, or updates it to this version
       --apps claude,codex          only sets up live updates for these: claude, codex, antigravity, grok, copilot
       --dry-run                    only shows what it would do
       --rules short                adds two lines to AGENTS.md instead of twelve; --rules full goes back
       --secrets acme_              refuses text with your own tokens in it: anything that starts like this and is long.
                                    Adds to the ones it knows; --secrets none forgets them
       --remote upstream            which remote the team shares; also moves an existing board there
       --branch                     keeps it on a branch called agent-board. On GitHub that gives your team a page to
                                    open, and a record of who pushed what. A new board on GitHub starts this way
       --hidden                     keeps it off the branch list instead, without those two
  doctor                            what works here and what still needs you
  settings [name=value]             check=other-agent|other-person|off, staleMinutes, checkInMinutes, …
  uninstall [--yes]                 takes out what init put in
  To turn the live updates off for yourself only: git config agentboard.off true
  demo                              two agents, one task, on a throwaway repository

Use - in place of a text to read it from standard input, which is safest for text with quotes or backticks.
--as Claude, --as Claude#2 or --as me says who is asking when the board can't tell.`;

const text = { type: 'string' };
const flag = { type: 'boolean' };
const COMMANDS = {
  claim: { args: ['task'], options: { title: text, take: flag }, run: claim },
  note: { args: ['task', 'text'], options: { tried: text, next: text, where: text }, run: simple('note', { where: true }) },
  stuck: { args: ['task', 'text'], run: simple('stuck') },
  release: { args: ['task'], options: { tried: text, next: text, where: text }, run: simple('release', { where: true }) },
  done: { args: ['task', 'text'], options: { proof: text, where: text }, run: done },
  confirm: { args: ['task', 'checked'], options: { where: text, result: text }, run: simple('confirm', { where: true }) },
  reject: { args: ['task', 'why'], options: { result: text }, run: simple('reject') },
  say: { args: ['task', 'text'], run: simple('say') },
  add: { args: ['task'], options: { title: text }, run: add },
  finding: { args: ['name', 'text'], options: { state: text, task: text }, run: addFinding },
  findings: { args: ['words?'], run: findings },
  status: { args: [], options: { json: flag }, run: showStatus },
  show: { args: ['task'], run: showTask },
  unread: { args: [], run: unread },
  wait: { args: [], options: { minutes: text }, run: wait },
  settings: { args: ['change?'], run: settings },
  page: { args: [], options: { port: text }, run: page },
  online: { args: [], run: showOnline },
  accounts: { args: [], run: accounts },
  join: { args: [], options: { name: text }, run: join },
  init: { args: [], options: { 'dry-run': flag, branch: flag, hidden: flag, apps: text, rules: text, secrets: text, remote: text, restore: flag, fresh: flag }, run: init },
  uninstall: { args: [], options: { yes: flag }, run: uninstall },
  doctor: { args: [], run: runDoctor },
  demo: { args: [], options: { page: flag }, run: demo },
};

// Agents pipe this into `head`, which stops reading early. What was written to the board is written; that isn't a crash.
process.stdout.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});
const say = (line = '') => process.stdout.write(`${line}\n`);

function readConfig(log) {
  const { root } = log;
  // A hook goes by what was committed, its settings too. They came out of the commit beside this file.
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'board.json');
  const own = path.join(root, FOLDER, 'board.json');
  const from = !hooked && existsSync(own) ? own : existsSync(file) ? file : null;
  if (!from) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(from, 'utf8'));
  } catch {
    throw new BoardError(`${from} can't be read as JSON.`);
  }
  // Both end up as arguments to git, so neither may look like an option or a command to run. The board writes only to
  // its own two places, so no setting can point it at a branch with someone's work on it.
  const okRemote = (name) => name === '.' || /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name);
  if (!REFS.includes(value?.ref) || typeof value.remote !== 'string' || !okRemote(value.remote)) throw new BoardError(`${from} names a ref or remote this board can't use.`);
  const mine = log.config('agentboard.remote');
  if (mine && !okRemote(mine)) throw new BoardError("The git setting agentboard.remote names a remote this board can't use.");
  return { ref: value.ref, remote: mine ?? value.remote, shared: value.remote, apps: Array.isArray(value.apps) ? value.apps.filter((app) => APPS.includes(app)) : undefined, rules: value.rules === 'short' ? 'short' : undefined, secrets: Array.isArray(value.secrets) ? value.secrets.filter(isPrefix) : undefined, id: /^[0-9a-f]{12}$/.test(value.id) ? value.id : null };
}
const REFS = ['refs/agent-board/log', 'refs/heads/agent-board'];

/** The checkouts a hook may serve, when this is the copy it took out of the last commit. */
let hooked = null;

/** One of the folders git knows for this one. */
const ask = (dir, which, gitDir) => {
  const { stdout } = spawnSync('git', [...(gitDir ? [`--git-dir=${gitDir}`] : []), 'rev-parse', which], { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_COMMON_DIR: undefined } });
  const said = stdout?.trim();
  return said ? realpathSync(path.resolve(realpathSync(dir), said)) : null;
};

/**
 * Where a git folder's checkout is. A remote can be a path from there, and an agent can make a folder that points to our
 * git folder, so this asks the git folder. One kept under a name of its own doesn't know: then it's the folder itself.
 */
function top(gitDir, shared, dir) {
  if (gitDir !== shared) {
    const at = path.dirname(path.resolve(gitDir, readFileSync(path.join(gitDir, 'gitdir'), 'utf8').trimEnd()));
    return existsSync(at) ? at : gitDir; // moved by hand, and git doesn't know where to
  }
  const at = path.basename(shared) === '.git' ? path.dirname(shared) : dir;
  return ask(at, '--show-toplevel', shared) ?? at; // its settings can name another place, as a submodule's do
}

/**
 * An installed copy serves the repository it's in, even when the agent is in another one inside it. A hook's copy is in
 * the .git folder it serves, and goes by the first checkout that git made for that one. A folder can look like one and
 * bring settings of its own, or change after this look, so the git folder found here is the one that's used from now on.
 */
function home(cwd) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  if (hooked) {
    const shared = realpathSync(path.resolve(here, '../../../..'));
    for (const dir of [cwd, ...hooked]) {
      const found = dir && existsSync(dir) ? ask(dir, '--git-dir') : null;
      if (found === shared || found?.startsWith(path.join(shared, 'worktrees') + path.sep)) return { cwd: top(found, shared, dir), gitDir: found };
    }
    throw new BoardError('This is not the repository the hook was set up for.');
  }
  if (path.basename(here) !== FOLDER) return { cwd };
  return { cwd: ask(cwd, '--git-common-dir') === ask(here, '--git-common-dir') ? cwd : here };
}

function open({ cwd = process.cwd(), timeout, deadline } = {}) {
  const at = home(cwd);
  const config = readConfig(openLog({ ...at, ref: REFS[0], remote: '.', deadline }));
  if (!config) throw new BoardError('This repository has no board yet. Run init to add one.');
  return openLog({ ...at, ref: config.ref, remote: config.remote, timeout, deadline });
}

function noSecret(value, own) {
  // As typed, and as others will see it: a color code or an invisible character can hide where a token starts.
  const what = findSecret(value, own) ?? findSecret(clean(value, value.length, true), own);
  if (what) throw new Refused(`That looks like it holds ${what}, and the board keeps everything for good. Nothing was written. Take it out and try again.`);
}

/** Adds one entry, after a last look for secrets, and returns the board with it. */
function put(ctx, entry) {
  const own = readConfig(ctx.log)?.secrets;
  // A name goes into every entry too, and one given with --as can hold as much as a short token.
  noSecret(label(ctx.me), own);
  for (const [key, value] of Object.entries(entry)) {
    if (typeof value !== 'string') continue;
    const max = key === 'title' ? LIMITS.title : LIMITS.text;
    if (value.length > max) throw new Refused(`That is ${value.length} characters; the most is ${max}. Put the rest in a file or a commit and name it.`);
    noSecret(value, own);
  }
  const written = ctx.log.append(() => ({ who: ctx.me, ...entry }));
  if (ctx.log.rewritten()) say("Note: the board's shared history was rewritten since this computer last read it.");
  return written;
}

function task(id) {
  if (!isTaskId(id)) throw new Refused('Task names use small letters, digits, and - _ . / between them, such as api/rate-limits.');
  return id;
}

/** The branch and commit someone would check out to see this work. */
function here(log) {
  const commit = log.git(['rev-parse', '--short=10', '--verify', '--quiet', 'HEAD'], { allow: true }).out.trim();
  const branch = log.git(['symbolic-ref', '--short', '--quiet', 'HEAD'], { allow: true }).out.trim();
  return commit ? `${branch ? `${branch}@` : ''}${commit}` : '';
}

function simple(type, { where = false } = {}) {
  return (ctx, args, options) => {
    const { result, ...rest } = options;
    if (result !== undefined && !/^[0-9a-f]{7,64}$/.test(result)) throw new Refused(`--result takes the id that this gives: show ${args.task}`);
    const entry = { type, ...args, ...rest, ...(result ? { of: result } : {}), task: task(args.task) };
    if (where && !entry.where) entry.where = here(ctx.log);
    const { board } = put(ctx, entry);
    say(AFTER[type](args.task, board));
  };
}
const AFTER = {
  note: (id, board) => `Noted. ${id} stays yours; write again within ${board.config.staleMinutes} minutes.`,
  stuck: (id, board) => `The board shows ${id} needs help. It stays yours; write again within ${board.config.staleMinutes} minutes.`,
  release: (id) => `${id} is open again, with your notes.`,
  confirm: (id) => `${id} is done.`,
  reject: (id) => `${id} is open again, with your reason.`,
  say: (id) => `Written on ${id}.`,
};

function claim(ctx, { task: id }, options) {
  const { board, before } = put(ctx, { type: 'claim', task: task(id), title: options.title, ...(options.take ? { take: true } : {}) });
  const taken = board.tasks.get(id);
  const had = before.tasks.get(id)?.holder;
  say(before.tasks.get(id)?.state === 'claimed' && label(before.tasks.get(id).holder) === label(ctx.me) ? `${id} is still yours.` : `${id} is yours.`);
  if (had && label(had) !== label(ctx.me)) say(`"${label(had)}" had it${options.take ? '' : ' and went quiet'}.`);
  alone(ctx);
  const near = alike(before, id, options.title);
  if (near.length) {
    say(`\nThis looks close to ${near.map((t) => `"${t.id}"${t.holder ? ` ("${label(t.holder)}" has it)` : ''}`).join(', ')}. If it's the same work, release yours.`);
  }
  const found = [...board.findings.values()].some((f) => f.task === id);
  if (taken.notes.length || taken.sentBack || taken.talk.length || found) say(`\nSomeone worked on this before. ${THEIRS}\n\n${show(board, taken, ctx.log.now())}`);
}

/** A board started before there was a remote stays on this computer, and a claim nobody else sees means nothing. */
function alone(ctx) {
  if (ctx.log.remote !== '.') return;
  const [first, ...more] = remotes(ctx.log);
  if (first) say(`\nOnly this computer sees this board. To share it: ${TOOL} init --remote ${more.includes('origin') ? 'origin' : first}`);
}
const remotes = (log) => log.git(['remote'], { allow: true }).out.split('\n').filter(Boolean);

function done(ctx, args, options) {
  const where = options.where || here(ctx.log);
  const { board } = put(ctx, { type: 'done', task: task(args.task), text: args.text, proof: options.proof, where });
  say(board.tasks.get(args.task).state === 'done' ? `${args.task} is done. Nobody else checks work on this board.` : `${args.task} waits for a check by ${board.config.check === 'other-person' ? 'another person' : 'another agent or a person'}.`);
  const hints = [];
  if (ctx.log.git(['status', '--porcelain', '--untracked-files=no'], { allow: true }).out.trim()) hints.push('You have changes that are not committed, so nobody else can check those.');
  if (ctx.log.remote !== '.' && !options.where && !ctx.log.git(['branch', '-r', '--contains', 'HEAD'], { allow: true }).out.trim()) hints.push("This commit isn't on the remote yet. Push it so someone can check it.");
  if (hints.length) say(hints.join('\n'));
}

function add(ctx, { task: id }, options) {
  const { before } = put(ctx, { type: 'add', task: task(id), title: options.title });
  say(`${id} is on the board for anyone to take.`);
  const near = alike(before, id, options.title);
  if (near.length) say(`It looks close to ${near.map((t) => `"${t.id}"`).join(', ')}.`);
}

function addFinding(ctx, args, options) {
  const state = options.state ?? 'untested';
  if (!isTaskId(args.name)) throw new Refused('Give the finding a short name in small letters, such as orders-api-v2.');
  if (!FINDING_STATES.includes(state)) throw new Refused(`--state takes ${FINDING_STATES.join(', ')}.`);
  put(ctx, { type: 'finding', name: args.name, text: args.text, state, ...(options.task ? { task: task(options.task) } : {}) });
  say(`${args.name} is on the board.`);
}

function current(ctx) {
  const tip = ctx.log.fetch();
  if (!tip) throw new BoardError(ctx.log.missing());
  if (ctx.log.rewritten()) say("Note: the board's shared history was rewritten since this computer last read it.\n");
  return ctx.log.read(tip);
}

/** The board with GitHub's record of who pushed what, where there is one. It's a help, so nothing waits long for it. */
function withAccounts(ctx, board, ms, again = false) {
  const { logins, why } = pushers(ctx.log, board.tip, { ms, again });
  return { board: withLogins(board, logins), logins, why };
}

/** Others' words, with a line above that says what they are when it's an agent that reads them. */
const tell = (ctx, words) => say(ctx.me.agent ? `${THEIRS}\n\n${words}` : words);

function showStatus(ctx, _args, { json }) {
  const { board } = withAccounts(ctx, current(ctx), 3_000);
  const now = ctx.log.now();
  if (!json) return tell(ctx, [status(board, now), ...doubts(board).map((line) => `Look at this: ${line}`)].join('\n\n'));
  const tasks = views(board, now).map(({ holder, ...t }) => ({ ...t, holder: holder && label(holder), trouble: trouble({ holder, ...t }) }));
  say(JSON.stringify({ now, me: label(ctx.me), settings: board.config, tasks, findings: [...board.findings.values()] }, null, 2));
}

function showTask(ctx, { task: id }) {
  const { board } = withAccounts(ctx, current(ctx), 3_000);
  const found = board.tasks.get(id);
  if (!found) throw new Refused(`${clean(id, 80)} isn't on the board.`);
  tell(ctx, show(board, found, ctx.log.now()));
}

function findings(ctx, { words = '' }) {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  const found = [...current(ctx).findings.values()].filter((f) => wanted.every((w) => `${f.name} ${f.text} ${f.task ?? ''}`.toLowerCase().includes(w))).reverse();
  if (!found.length) return say('Nothing found.');
  tell(ctx, found.map((f) => finding(f)).join('\n'));
}

const seenKey = (me) => `me:${label(me)}`;
function unread(ctx) {
  const board = current(ctx);
  const seen = ctx.log.recall('unread') ?? {};
  const from = seen[seenKey(ctx.me)];
  ctx.log.remember('unread', { ...seen, [seenKey(ctx.me)]: board.events.at(-1)?.id });
  if (!from || !board.events.some((e) => e.id === from)) {
    const found = [...board.findings.values()].reverse();
    const learned = found.length ? `\n\nFindings (${found.length}), newest first\n${found.map((f) => `  ${finding(f)}`).join('\n')}` : '';
    return tell(ctx, `Your first look, so here is everything.\n\n${status(board, ctx.log.now())}${learned}`);
  }
  const fresh = news(board, ctx.me, from);
  if (!fresh.length) return say('Nothing new.');
  tell(ctx, fresh.map((e) => `- ${change(e)}`).join('\n'));
}

async function wait(ctx, _args, { minutes = '5' }) {
  const limit = Number(minutes);
  if (!(limit > 0 && limit <= 60)) throw new Refused('--minutes takes a number up to 60.');
  const board = current(ctx);
  const from = board.events.at(-1)?.id;
  const tip = board.tip;
  const end = Date.now() + limit * 60_000;
  while (Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(15_000, Math.max(0, end - Date.now()))));
    let fresh;
    try {
      if (ctx.log.remoteTip() === tip) continue;
      fresh = news(current(ctx), ctx.me, from);
    } catch (error) {
      if (ctx.log.deleted()) throw error;
      continue; // the connection dropped; it may be back at the next look
    }
    if (fresh.length) return tell(ctx, fresh.map((e) => `- ${change(e)}`).join('\n'));
  }
  say(`Nothing new in ${ago(limit * 60_000)}.`);
}

function settings(ctx, { change: wanted }) {
  if (wanted) {
    const [, key, value] = /^(\w+)=([\w-]+)$/.exec(wanted) ?? [];
    if (key !== 'skip' && !Object.hasOwn(DEFAULTS, key ?? '')) throw new Refused(`Settings are ${Object.keys(DEFAULTS).join(', ')}. Change one with name=value.`);
    put(ctx, { type: 'settings', settings: { [key]: key === 'check' ? value : key === 'skip' ? value : Number(value) } });
  }
  for (const [key, value] of Object.entries(current(ctx).config)) say(`${key}=${value}`);
}

async function page(ctx, _args, { port = '4777' }) {
  const { serve } = await import('./page.mjs');
  if (!/^\d{1,5}$/.test(port)) throw new Refused('--port takes a number.');
  const { url } = await serve(ctx.log, Number(port));
  say(`The board is at ${url} on this computer only. Stop it with Ctrl-C.`);
}

function init(options) {
  const probe = openLog({ ref: REFS[0], remote: '.' });
  const existing = readConfig(probe);
  const names = remotes(probe);
  const remote = options.remote ?? existing?.remote ?? (names.length === 0 ? '.' : names.length === 1 ? names[0] : null);
  if (!remote) throw new BoardError(`This repository has several remotes: ${names.join(', ')}. Say which one the whole team shares, not your own fork: init --remote <name>`);
  if (remote !== '.' && !names.includes(remote)) throw new BoardError(`There is no remote called ${clean(remote, 60)} here. If this clone has another name for it: git config agentboard.remote <name>`);
  if (options.branch && options.hidden) throw new Refused('Use --branch or --hidden, not both.');
  const apps = options.apps === undefined ? existing?.apps : options.apps.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const unknown = apps?.find((app) => !APPS.includes(app));
  if (unknown) throw new Refused(`--apps takes ${APPS.join(', ')}, separated by commas. Others need no setup: they read AGENTS.md.`);
  if (options.rules !== undefined && !['short', 'full'].includes(options.rules)) throw new Refused('--rules takes short or full.');
  const rules = options.rules ?? existing?.rules;
  const secrets = options.secrets === undefined ? existing?.secrets : options.secrets === 'none' ? [] : [...new Set([...(existing?.secrets ?? []), ...options.secrets.split(/[\s,]+/).filter(Boolean)])];
  if (secrets?.some((prefix) => !isPrefix(prefix))) throw new Refused('--secrets takes how your own tokens start, such as acme_ or acme-live-, separated by commas.');
  // GitHub shows a branch to the whole team and keeps a record of who pushed to it. It does neither for other refs.
  const start = remote !== '.' && place(openLog({ ref: REFS[1], remote })) ? REFS[1] : REFS[0];
  const ref = options.branch ? REFS[1] : options.hidden ? REFS[0] : (existing?.ref ?? start);
  const moving = !!existing && (existing.ref !== ref || existing.remote !== remote);
  const config = { ref, remote: options.remote || !existing ? remote : existing.shared, id: existing?.id ?? randomBytes(6).toString('hex'), ...(apps && apps.length < APPS.length ? { apps } : {}), ...(rules === 'short' ? { rules } : {}), ...(secrets?.length ? { secrets } : {}) };
  const changes = plan(probe.root, config);
  const dry = options['dry-run'];
  const list = changes.length ? `:\n${changes.map((c) => `  ${c.how.padEnd(7)}${c.file}`).join('\n')}` : null;
  if (dry && list) say(`Would write${list}`);
  const log = openLog({ ref, remote });
  const me = whoami(log, options);
  noSecret(label(me), secrets);
  const from = moving ? openLog({ ref: existing.ref, remote: existing.remote }) : null;
  const old = from?.fetch() ?? null;
  if (ref === REFS[1] && log.git(['ls-remote', remote, `${REFS[1]}/*`], { allow: true }).out.trim()) {
    throw new BoardError('The remote has a branch whose name starts with agent-board/, and git can\'t keep a branch called agent-board beside it. Rename or delete that one first.');
  }
  const tip = log.fetch();
  if (tip) log.read(tip); // refuses a branch that isn't a board
  // A move that was cut off leaves the start of the same log there. That one can go on.
  if (old && tip && !from.contains(old, tip)) throw new BoardError(`There is already another board at ${ref} on ${where(remote)}, so this one wasn't moved over it. To use that one, change "ref" and "remote" in ${FOLDER}/board.json by hand.`);
  if (!tip && !old && log.deleted() && !options.restore && !options.fresh) throw new BoardError(log.missing());
  // Two names for one remote. Nothing moves, and nothing may be taken away.
  const same = !!old && old === tip && existing.ref === ref;
  if (!tip && !old) {
    // Someone may have moved the board, and this clone hasn't pulled that yet. A second one would split the team.
    const other = REFS.find((name) => name !== ref);
    if (openLog({ ref: other, remote }).remoteTip()) throw new BoardError(`There is something at ${other} on ${where(remote)}, so the board may have moved there. Pull first, then try: ${TOOL} status`);
  }
  if (dry) return say(tip ? 'The board already exists there.' : old ? `Would move the board to ${ref} on ${where(remote)}.` : `Would start the board at ${ref} on ${where(remote)}.`);
  // The board first: if the remote says no, the repository is left as it was.
  if (old && !same) {
    move(from, log, old);
    // The page comes with an entry, and the ones that moved may have none. The move is done, so this mustn't stop the
    // new place from being written down: the next entry brings the page.
    try {
      if (ref === REFS[1]) log.append(() => ({ type: 'settings', who: me, settings: {} }));
    } catch {
      say('The board moved. Its page comes with the next entry.');
    }
  }
  else if (!tip && options.restore && log.deleted()) log.restore(log.deleted());
  // A teammate starting it at the same moment is fine: both just add an empty settings entry to one log.
  else if (!tip) log.append(() => ({ type: 'settings', who: me, settings: {} }), { create: true, fresh: options.fresh });
  write(changes);
  if (list) say(`Wrote${list}`);
  say(`\nThe board is at ${ref} on ${remote === '.' ? 'this computer only, because the repository has no remote' : remote}.${moving && !same ? ' Commit and push this now: until teammates pull it, the board is closed for them.' : ''}`);
  const address = online(log);
  if (address) say(`Your team can open it at ${address}`);
  const next = [
    'Look at the changes and commit them. Teammates get the board when they pull, and the live updates start once it\'s committed.',
    `If this project has a formatter or linter, tell it to skip ${FOLDER}/. Otherwise it may fail, or reformat files that the next update puts back.`,
    `Each person then runs this once. It checks everything, and says what their agents still need: ${TOOL} join`,
    ...(ref === REFS[1] ? ['This board is a branch. GitHub Actions and Vercel leave it alone. If another service builds every branch, turn that off for "agent-board".'] : []),
    ...reach(probe.root, log, apps),
    `Check with: ${TOOL} doctor`,
  ];
  say(`\nNext:\n${next.map((step, i) => `  ${i + 1}. ${step}`).join('\n')}`);
}
/** Copies the log to its new place, then takes it away from the old one. Anything written in between is copied too. */
function move(from, to, tip) {
  try {
    for (let i = 0; i < 8; i += 1) {
      to.restore(tip);
      if (from.close(tip)) return;
      tip = from.fetch() ?? tip;
    }
  } catch (error) {
    let there;
    try {
      there = from.remoteTip();
    } catch {
      throw new BoardError(`The connection dropped while the board was moving. It's safe: run the same init again to finish. (${error.message})`);
    }
    if (there && to.remoteTip() === tip) to.close(tip);
    throw error;
  }
  to.close(to.remoteTip());
  throw new BoardError('Agents kept writing to the board while it was being moved, so it stays where it was. Try again when they are done.');
}
const where = (remote) => (remote === '.' ? 'this computer' : remote);

function uninstall(options) {
  const log = openLog({ ref: REFS[0], remote: '.' });
  const config = readConfig(log);
  const changes = removal(log.root);
  if (changes.length === 0) return say('There is nothing to take out.');
  say(changes.map((c) => `  ${c.text === null ? 'delete' : 'edit  '} ${c.file}`).join('\n'));
  say("  delete this clone's own copy of the board's history, if it's shared");
  if (!options.yes) return say('\nNothing was changed. Add --yes to do this.');
  const left = remove(log.root, changes);
  log.forget();
  if (left.length) say(`\nLeft alone in ${FOLDER}, because the board didn't put them there: ${left.map((name) => clean(name, 60)).join(', ')}`);
  say('\nDone. Look at the changes and commit them.');
  if (config?.remote === '.') say(`The board's history is still in this repository. To delete it: git update-ref -d ${config.ref}`);
  else if (config) say(`The board's history is still on the remote, and in teammates' clones. To delete it there: git push ${config.remote} --delete ${config.ref}`);
}

function runDoctor(ctx) {
  const lines = doctor(ctx.log.root, ctx.log, label(ctx.me), Date.now(), { id: readConfig(ctx.log)?.id, apps: readConfig(ctx.log)?.apps, remotes: remotes(ctx.log) });
  for (const [ok, line] of lines) say(`${ok ? 'ok   ' : 'needs'} ${line}`);
}

async function demo(_ctx, _args, options) {
  const { play } = await import('./demo.mjs');
  await play(say, options);
}

function readArgs(name, argv) {
  const command = COMMANDS[name];
  const known = { as: text, ...command.options };
  // Notes and test output often start with a dash. After an option that takes text, or with a space in it, it's text.
  const dashed = [];
  const joined = [];
  for (let i = 0; i < argv.length; i += 1) {
    const option = argv[i].startsWith('--') ? argv[i].slice(2) : '';
    const next = argv[i + 1];
    if (known[option]?.type === 'string' && next !== undefined && !(next.startsWith('--') && Object.hasOwn(known, next.slice(2).split('=')[0]))) {
      joined.push(`--${option}=${next}`);
      i += 1;
    } else if (/^-[^\n]*\s/.test(argv[i]) && !/^--[\w-]+=/.test(argv[i])) joined.push(`\0${dashed.push(argv[i]) - 1}`);
    else joined.push(argv[i]);
  }
  let parsed;
  try {
    parsed = parseArgs({ args: joined, options: known, allowPositionals: true });
  } catch (error) {
    throw new Refused(`${error.message.split('. ')[0]}. See: ${TOOL} help. For text that starts with a dash, put - in its place and send the text on standard input.`);
  }
  const { values } = parsed;
  const positionals = parsed.positionals.map((value) => (value.startsWith('\0') ? dashed[Number(value.slice(1))] : value));
  const usage = `${name} ${command.args.map((a) => (a.endsWith('?') ? `[${a.slice(0, -1)}]` : a === 'task' || a === 'name' ? `<${a}>` : `"<${a}>"`)).join(' ')}`;
  if (positionals.length > command.args.length) throw new Refused(`Too many words. Put text in quotes: ${usage}`);
  let stdin = false;
  const input = (value) => {
    if (value !== '-') return value;
    if (stdin) throw new Refused('Only one text can come from standard input.');
    stdin = true;
    return readFileSync(0, 'utf8').trim();
  };
  const args = {};
  for (const [i, wanted] of command.args.entries()) {
    const key = wanted.replace('?', '');
    if (positionals[i] === undefined && wanted !== key) continue;
    if (positionals[i] === undefined) throw new Refused(`Missing the ${key}: ${usage}`);
    args[key] = input(positionals[i]);
  }
  for (const key of Object.keys(values)) if (typeof values[key] === 'string') values[key] = input(values[key]);
  return { args, options: values };
}

async function main([name, ...argv]) {
  if (!name || name === 'help' || name === '--help' || name === '-h' || argv.includes('--help')) return say(HELP);
  if (name === 'hook') return runHook(argv);
  if (!Object.hasOwn(COMMANDS, name)) throw new Refused(`There is no "${clean(name, 40)}" command. See: ${TOOL} help`);
  const { args, options } = readArgs(name, argv);
  if (name === 'init') return init(options);
  if (name === 'uninstall') return uninstall(options);
  if (name === 'demo') return demo(null, args, options);
  const log = open();
  // Only what gets written or judged by age needs the right time.
  if (!['show', 'findings', 'unread', 'wait', 'page'].includes(name)) await log.syncClock();
  const { as, ...rest } = options;
  return COMMANDS[name].run({ log, me: whoami(log, { as }) }, args, rest);
}

function showOnline(ctx) {
  const address = online(ctx.log);
  if (address) {
    const tip = ctx.log.fetch();
    if (tip && !ctx.log.git(['cat-file', '-e', `${tip}:README.md`], { allow: true }).ok) say('The newest entry came from an older copy of the board, so the page is empty until someone writes with this version. Ask your team to pull.\n');
  }
  if (address) return say(`${address}\nEveryone who can open the repository can open it. It's as private as the repository is.`);
  if (!place(ctx.log)) throw new Refused('This needs a board on GitHub. For a page on this computer: page');
  throw new Refused(`This board is off the branch list, and GitHub only shows branches. To move it to one: ${TOOL} init --branch`);
}

function accounts(ctx) {
  const { board, logins, why } = withAccounts(ctx, current(ctx), 20_000, true);
  if (why && !logins.size) throw new Refused(`GitHub's record of who pushed what can't be read: ${why}.`);
  const names = new Map();
  let unknown = 0;
  for (const { who } of board.events) {
    if (!who.login) unknown += 1;
    else names.set(who.person, (names.get(who.person) ?? new Map()).set(who.login, (names.get(who.person)?.get(who.login) ?? 0) + 1));
  }
  for (const [person, from] of names) say(`"${person}": ${[...from].map(([login, count]) => `@${login} (${count})`).join(', ')}`);
  if (unknown) say(`${unknown} ${unknown === 1 ? 'entry has' : 'entries have'} no account on record${why ? `, because ${why}` : ': pushed together with others, before the board was on a branch, or only just now'}.`);
  for (const line of doubts(board)) say(`\nLook at this: ${line}`);
  say("\nThis is GitHub's own record of who pushed. It doesn't say which agent it was, or whether they did what they wrote.");
}

/** The one thing a teammate runs after pulling. Approving hooks stays theirs: no program should do that for them. */
function join(ctx, _args, { name }) {
  const { log } = ctx;
  if (name !== undefined) {
    if (!isName(name)) throw new Refused('--name takes a name such as "Sam".');
    log.git(['config', 'agentboard.name', name]);
    ctx.me = whoami(log);
  }
  const board = current(ctx);
  const wrote = log.remote === '.' ? { ok: true } : log.canPush(board.tip);
  if (!wrote.ok) throw new BoardError(`This computer can read the board but not write to it: ${wrote.why} Ask for write access to the repository, or sign git in as an account that has it.`);
  say(`You're on the board as ${label({ ...ctx.me, worker: null })}. This computer can read it, and ${log.remote === '.' ? 'write it' : `${log.remote} lets it push`}.`);
  const address = online(log);
  if (address) say(`Your team's page: ${address}`);
  const { found, missing } = steps(readConfig(log)?.apps, (app) => log.recall(`fired-${app}`)?.at);
  if (found.length) say(`\nAgents on this computer:\n${found.map((line) => `  ${line}`).join('\n')}`);
  if (missing.length) say(`\nNot found here, so there's nothing to do for them: ${missing.join(', ')}.`);
  say('\nThen just work as usual: your agents read the rules in AGENTS.md.\n');
  say(status(board, log.now()));
}

function runHook(argv) {
  try {
    const given = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
    const app = given('--app');
    if (given('--root')) hooked = [given('--root'), given('--from')];
    const out = hook((options) => {
      const log = open(options);
      if (APPS.includes(app)) log.remember(`fired-${app}`, { at: Date.now() });
      return log;
    }, { app, checkouts: hooked ?? [] });
    if (out) process.stdout.write(out);
  } catch (error) {
    if (process.env.AGENT_BOARD_DEBUG) process.stderr.write(`agent-board: ${error.stack}\n`);
  }
  process.exitCode = 0;
}

try {
  runFrom(process.cwd(), fileURLToPath(import.meta.url));
  await main(process.argv.slice(2));
} catch (error) {
  const expected = error instanceof Refused || error instanceof BoardError;
  process.stderr.write(`${expected ? error.message : `agent-board broke: ${error.stack}`}\n`);
  if (error instanceof BoardError && (process.env.CODEX_THREAD_ID || process.env.CODEX_CI) && /unpack-objects|not permitted|read-only|resolve host|unable to (?:create|write)|permission denied/i.test(`${error.message} ${error.detail}`)) {
    process.stderr.write("Codex's sandbox blocks the network and .git. Ask to run this same command outside the sandbox.\n");
  }
  process.exitCode = error instanceof Refused ? 2 : 1;
}
