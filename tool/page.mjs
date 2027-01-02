// The board in a browser, on this computer only. It can read and nothing else: there is no address that changes
// anything.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waiting } from './decisions.mjs';
import { online, pushers, sameAccount, twoAccounts, withLogins } from './github.mjs';
import { plain, plainIn, plainTitle } from './plain.mjs';
import { pictureAt, picturesOf } from './pictures.mjs';
import { MOST, apps, asTask, deadBelow, helpers, links, nameOf, notesOf, people, tokens } from './known.mjs';
import { SKEW, areaFor, buildsHere, clean, seen, shown, sortedAreas, takers } from './rules.mjs';
import { amount, change, groups, named, tokensText } from './text.mjs';

const source = (name) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
const PORTS = 20; // how many to try after the one that was asked for
const EVERY = 10_000; // one look at the remote serves every open tab for this long

/** What every answer carries: nothing is kept, and the page can load and call only itself. */
export const HEAD = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

/** The page's own files by address, as [type, text], or undefined. */
export const asset = (url) =>
  url === '/' ? ['text/html', HTML] : url === '/page.css' ? ['text/css', STYLE] : url === '/browser.mjs' || url === '/logos.mjs' ? ['text/javascript', source(url.slice(1))] : undefined;

/** One board, read again when it's old enough, with a copy to fall back on. */
export function reading(log) {
  let cached = null;
  let at = 0;
  let problem = null;
  /** What this computer already has, with no network: something to read at once while the first look is on its way. */
  const last = () => {
    try {
      const tip = log.known();
      return tip && cached?.tip !== tip ? log.read(tip) : cached; // another agent here may have read on since
    } catch {
      return null;
    }
  };
  return {
    log,
    last,
    get problem() { return problem; },
    load({ every = 0, logins = true } = {}) {
      if (Date.now() - at >= every) {
        at = Date.now();
        try {
          const tip = log.fetch(8_000);
          if (!cached || cached.tip !== tip) cached = tip ? log.read(tip) : null;
          if (cached && logins) withLogins(cached, pushers(log, tip).logins);
          problem = tip ? null : `${log.missing()}.`;
        } catch (error) {
          problem = error.message;
          cached = last() ?? cached;
        }
      }
      return cached;
    },
  };
}

export function serve(log, port) {
  const board = reading(log);
  const json = (value) => [200, 'application/json', JSON.stringify(value)];
  return listen((url) => {
    if (asset(url)) return [200, ...asset(url)];
    if (url === '/last.json') return json(forPage(board.last(), log, null));
    if (url !== '/board.json') return pictureAt(log, url);
    const now = board.load({ every: EVERY });
    return json(forPage(now, log, board.problem));
  }, port);
}

/** Answers this computer's own browser, and nobody else. `answer` gives [status, type, body] for an address, or null. */
export function listen(answer, port) {
  const server = createServer(async (request, response) => {
    const { port: own } = server.address();
    // Another website could point its own name at this address. Answer only to our own.
    const host = request.headers.host;
    const safe = host === `127.0.0.1:${own}` || host === `localhost:${own}`;
    const send = (status, type, body) => response.writeHead(status, { ...HEAD, 'content-type': `${type}; charset=utf-8` }).end(body);
    if (!safe) return send(403, 'text/plain', 'Open this page by its own address.');
    // Nor may another website make this one look something up. A link to the page itself is fine.
    const { 'sec-fetch-site': from, 'sec-fetch-mode': how } = request.headers;
    if (from && !['same-origin', 'none'].includes(from) && (how !== 'navigate' || request.url.includes('.json'))) return send(403, 'text/plain', 'Only this page itself can ask for that.');
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.');
    try {
      return send(...((await answer(request.url)) ?? [404, 'text/plain', 'Not here.']));
    } catch {
      return send(500, 'text/plain', 'Something went wrong here.'); // one bad board must not end the page
    }
  });
  return new Promise((resolve, reject) => {
    let next = port;
    const taken = (error) => {
      if (error.code !== 'EADDRINUSE' || port === 0) return reject(error);
      next = next < port + PORTS && next < 65_535 ? next + 1 : 0; // 0 is any free one
      server.listen(next, '127.0.0.1');
    };
    server.on('error', taken);
    server.once('listening', () => {
      server.off('error', taken);
      const close = () => {
        server.close();
        server.closeAllConnections(); // an open tab keeps its own, and would keep this running
      };
      resolve({ url: `http://127.0.0.1:${server.address().port}`, port: server.address().port, close });
    });
    server.listen(port, '127.0.0.1');
  });
}

/** A name the page can shorten: the person and the app at a glance, all of it when asked. */
const name = (who) => ({ person: seen(who.person), app: who.agent ? seen(who.agent) : null, worker: who.worker ?? null, label: shown(who), full: named(who) });
const names = (value) => JSON.parse(JSON.stringify(value, (key, v) => ['who', 'holder', 'firstBy', 'author'].includes(key) && v?.person ? name(v) : v));

const DID = { add: 'added', claim: 'is on', note: 'wrote a note on', stuck: 'is stuck on', say: 'wrote on', release: 'handed back', done: 'finished', check: 'is checking', confirm: 'checked', reject: 'sent back', finding: 'found', area: 'set who works on', settings: 'changed the settings' };
/** What the page can narrow the story down to. */
const KIND = { claim: 'work', note: 'work', release: 'work', done: 'results', check: 'checks', confirm: 'checks', reject: 'checks', stuck: 'help', finding: 'findings' };
const roles = ({ does, checks }) => [does?.length && `Builds: ${does.map(seen).join(', ')}`, checks?.length && `Checks: ${checks.map(seen).join(', ')}`].filter(Boolean).join('. ');
/** How a check went, without the commands: those are in the task itself. */
const ranWords = (runs) => { const bad = runs.filter((run) => run.code !== 0).length; return runs.length === 1 ? (bad ? 'Ran it, and it failed' : 'Ran it, and it passed') : bad ? `Ran it ${runs.length} ways, and ${bad} failed` : `Ran it ${runs.length} ways, and all passed`; };
/** One change as the page shows it: who, what they did to what, and their words apart from ours. */
function happened(event) {
  const words = event.type === 'claim' ? [event.lost ? `Taken over from ${named(event.lost.who)}` : '', event.outside ? `Outside ${event.outside}` : ''].filter(Boolean).join('. ') : event.type === 'area' ? roles(event) : event.type === 'settings' ? Object.entries(event.settings).map(([key, value]) => `${key}: ${value}`).join(', ') : (event.checked ?? event.why ?? event.text ?? event.next);
  const text = clean(words === undefined ? plainTitle(event.title) : plain(words, { sites: true }), 300);
  const did = event.type === 'confirm' && !event.ran?.length ? 'said yes to' : event.clear ? 'opened up' : event.type === 'settings' && !Object.keys(event.settings).length ? 'started the board' : DID[event.type];
  return did ? { at: event.at, who: event.who, did, what: event.type === 'finding' ? event.name : (event.area ?? event.task ?? ''), text, ...(['confirm', 'reject'].includes(event.type) ? { ran: event.ran ?? [], runSummary: event.ran?.length ? ranWords(event.ran) : '' } : {}) } : { at: event.at, who: null, did: plain(change(event, { bare: true })), what: '', text: '' };
}

/** The repository's own name where there is one: a clone's folder can be called anything. */
export function repoName(log) {
  const url = log.remote === '.' ? '' : (log.config(`remote.${log.remote}.url`) ?? '');
  return url.replace(/\/+$/, '').split(/[/:\\]/).at(-1).replace(/\.git$/, '') || path.basename(log.root);
}

/** What the browser is sent. `at` says where the board is; the hosted page has no clone to ask, and brings its own. */
export function forPage(board, log, problem, at = { repo: repoName(log), now: log.now(), online: online(log) }) {
  const base = { repo: at.repo, problem, now: at.now };
  if (!board) return { ...base, groups: null, accounts: [], findings: [], events: [] };
  const areas = sortedAreas(board).map(({ name, does, checks }) => ({ name, does: does.map(seen), checks: checks.map(seen) }));
  const all = links(board);
  const undecided = waiting(board).map(({ name, text }) => ({ name, text: plain(text, { lines: true }) }));
  const spent = tokens(board);
  const pictures = log?.local ? picturesOf(log) : new Map(); // only on the computer where they were taken
  // The page names three at most. All of them, under each thing, could be more than an answer can hold.
  const wrong = (key) => {
    const dead = deadBelow(board, key);
    return dead.length ? { dead: dead.slice(0, 3), ...(dead.length > 3 ? { more: dead.length - 3, ...(dead.length >= MOST ? { least: true } : {}) } : {}) } : {};
  };
  const row = ({ outside: wasOutside, caught, began, ...t }) => {
    const area = areaFor(board, t);
    const outside = wasOutside && t.holder && !buildsHere(board, t, t.holder) ? area?.doesFrom : null;
    const checks = t.state === 'to-check' && area?.checks.length ? area.checks.map(seen) : null;
    const helped = helpers(board, t).map(({ who, how }) => ({ who, how }));
    const used = tokensText(board, t, shown);
    return { ...t, notes: notesOf(board, t), ...(used ? { tokens: used } : {}), ...(helped.length ? { helped } : {}), ...wrong(asTask(board, t.id)), ...(t.holder && t.seen > base.now + SKEW ? { ahead: true } : {}), area: t.id.includes('/') ? t.id.split('/')[0] : null, worked: Math.round(t.worked / 60_000), account: sameAccount(t) ? t.check.who.login : null, ...(t.stale ? { takers: takers(board, t, (name) => name) } : {}), ...(outside ? { outside } : {}), ...(checks ? { checks } : {}), ...(pictures.has(t.result?.commit) ? { pictures: pictures.get(t.result.commit) } : {}) };
  };
  return plainIn(names({
    ...base,
    settings: board.config,
    ...(areas.length ? { areas } : {}),
    accounts: twoAccounts(board),
    ...(undecided.length ? { decide: undecided } : {}),
    online: at.online ?? null,
    groups: Object.fromEntries(Object.entries(groups(board, base.now)).map(([name, tasks]) => [name, tasks.map(row)])),
    findings: [...board.findings.values()].reverse().map((f) => {
      const { from = [], leads = [] } = all.get(f.name) ?? {};
      const near = f.state === 'dead' ? [] : [...from].filter((key) => board.findings.get(key)?.state === 'dead');
      return { ...f, ...(near.length ? { near } : {}), from: [...from].map(nameOf), leads: [...leads].map(nameOf), ...(f.state === 'dead' ? {} : wrong(f.name)) };
    }),
    people: people(board).map((p) => ({ ...p, person: seen(p.person) })),
    apps: apps(board),
    ...(spent.people.length ? { tokens: { ...spent, tasks: undefined, more: Math.max(0, spent.people.length - 30), people: spent.people.slice(0, 30).map(({ who, part, in: read, out }) => ({ who, ...(read + out ? { read: `${part ? 'over ' : ''}${amount(read)}`, written: amount(out) } : { read: 'not yet', written: '' }) })) } } : {}),
    events: board.events.slice(-60).reverse().map((event) => ({ ...happened(event), kind: KIND[event.type] ?? 'other' })),
  }), ['events', 'decide']);
}

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Agent board</title><link rel="stylesheet" href="/page.css"></head>
<body class="loading"><header><div><a id="back" href="/" hidden>All projects</a><h1 id="repo">Agent board</h1><p id="about" hidden></p><p id="sum" role="status">Reading the board…</p><p id="who" class="soft" hidden></p></div><a id="online" rel="noreferrer" hidden>On GitHub</a></header>
<details id="doubts" hidden></details>
<main><div><section id="areas" aria-labelledby="a" hidden><div class="head"><h2 id="a">Areas</h2><p id="only" role="status"></p><button id="whole" type="button" hidden>Show everything</button></div><div id="places"></div></section>
<section id="work" aria-label="Tasks"><div class="rows wait" aria-hidden="true"><i></i><i></i><i></i><i></i></div></section></div>
<aside><section id="found" aria-labelledby="f" hidden><div class="head"><h2 id="f">Findings<span></span></h2></div><input id="look" type="search" aria-label="Look for a finding" placeholder="Look for a finding" autocomplete="off" hidden><div id="findings"></div></section>
<section id="team" aria-labelledby="t" hidden><div class="head"><h2 id="t">People</h2></div><div id="people"></div></section>
<section id="happened" aria-labelledby="h" hidden><div class="head"><h2 id="h">What happened</h2><span class="pick"><select id="kind" aria-label="What to show" autocomplete="off"><option value="">Everything</option><option value="results">Results</option><option value="checks">Checks</option><option value="findings">Findings</option><option value="help">Asked for help</option></select></span></div><div id="events"></div></section></aside></main>
<script type="module" src="/browser.mjs"></script></body></html>`;

const STYLE = `
:root{color-scheme:light dark;--page:light-dark(#faf9f7,#151412);--card:light-dark(#fff,#1c1b19);--ink:light-dark(#1c1a17,#eeebe6);--soft:light-dark(#69655e,#a39e95);--line:light-dark(#e6e3dd,#33302c);--hover:light-dark(#f7f5f1,#22201d);--picked:light-dark(#efece5,#2b2924);--fill:light-dark(#a09a90,#7d776d);--warn:light-dark(#9a4a00,#f0a35e);--ok:light-dark(#1f7a43,#6fcf97)}
#back{display:inline-block;margin:0 0 10px;padding:2px 0;color:var(--soft);text-decoration:none}#back::before{content:"";display:inline-block;width:6px;height:6px;margin:0 8px 1px 2px;border:solid;border-width:0 0 1.5px 1.5px;transform:rotate(45deg)}#back:hover{color:var(--ink)}
/* The team's own color, made light or dark enough to be seen on either page. */
.own{--fill:light-dark(oklch(from var(--own) .55 min(c,.2) h),oklch(from var(--own) .72 min(c,.17) h))}.own h1::before{content:"";display:inline-block;width:.6em;height:.6em;margin-right:.45em;border-radius:3px;background:var(--fill)}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--page);color:var(--ink);font:14px/1.5 system-ui,sans-serif;padding:clamp(20px,4vw,48px) clamp(16px,4vw,40px)}
header,#doubts,main{max-width:1240px;margin-inline:auto}p,ul,ol,h1,h2{margin:0;padding:0}ul,ol{list-style:none}
header{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;margin-bottom:24px}header div{min-width:0}
h1{font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-.01em;overflow-wrap:anywhere}#sum{color:var(--soft)}#who{overflow-wrap:anywhere}
h2{font-size:14px;font-weight:600}h2 span{color:var(--soft);font-weight:400;margin-left:6px;font-variant-numeric:tabular-nums}
.head{display:flex;gap:12px;align-items:center;min-height:32px;margin-bottom:6px}.head h2{flex:none}#only{flex:1;min-width:0;text-align:right;color:var(--soft);overflow-wrap:anywhere}.means{color:var(--soft);font-size:13px}
a{color:inherit;text-underline-offset:3px;text-decoration-color:var(--soft)}#online{flex:none;padding:6px 0}
code,.id{font:12px/1.5 ui-monospace,Menlo,monospace}code{color:var(--soft);overflow-wrap:anywhere}
.warn,.person.warn .said,#sum.warn{color:var(--warn)}.person.warn{color:inherit}.soft{color:var(--soft)}
.hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:pre}
:is(a,summary,button,select,input,[tabindex]):focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:6px}
summary{list-style:none;cursor:pointer}summary::-webkit-details-marker{display:none}
button,select,input{font:inherit;font-size:13px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:8px;min-height:32px;padding:4px 10px}button{cursor:pointer}:is(button,select):hover{background:var(--hover)}
select{appearance:none;padding-right:28px}.pick{position:relative;margin-left:auto}.pick::after{content:"";position:absolute;right:12px;top:calc(50% - 5px);width:6px;height:6px;border:solid var(--soft);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);pointer-events:none}#look{width:100%;margin-bottom:14px}::placeholder{color:var(--soft);opacity:1}::-webkit-search-cancel-button{filter:grayscale(1)}
.icon{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.icon.open{color:var(--soft)}[open]>summary .icon.open{transform:rotate(90deg)}
#doubts{margin-bottom:24px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
#doubts summary{display:flex;gap:8px;align-items:center;padding:10px 14px;min-height:44px}#doubts summary span{flex:1}
#doubts div{padding:0 14px 14px 38px;display:grid;gap:8px}#doubts p{color:var(--soft)}#doubts li{overflow-wrap:anywhere;padding:3px 0}
main{display:grid;gap:12px 40px;grid-template-columns:minmax(0,1fr)}@media(min-width:1080px){main{grid-template-columns:minmax(0,1fr) 312px}}
#areas,.group{margin-bottom:24px}.group>.soft{margin-top:8px}.rows{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.rows details+details{border-top:1px solid var(--line)}
.rows summary{display:grid;grid-template-columns:minmax(0,1fr) auto 16px;gap:4px 20px;align-items:center;padding:12px 14px;min-height:60px}
.rows summary:hover,.rows [open]>summary{background:var(--hover)}.rows :is(summary,.all):focus-visible{outline-offset:-3px;border-radius:10px}
.all{margin-top:16px}.rows .all{display:block;width:100%;margin:0;padding:10px 14px;min-height:44px;text-align:left;color:var(--soft);border:0;border-top:1px solid var(--line);border-radius:0;background:none}.rows .all:hover{background:var(--hover);color:var(--ink)}
table{width:100%;border-spacing:0;font-variant-numeric:tabular-nums}th{font-weight:400;text-align:left;overflow-wrap:anywhere}thead th{color:var(--soft);font-size:12px;line-height:1.35;vertical-align:bottom}tbody :is(th,td){border-top:1px solid var(--line)}
.bar{display:block;height:3px;border-radius:2px;background:var(--line);overflow:hidden}.bar i{display:block;height:100%;border-radius:2px;background:var(--fill)}
.places :is(th,td){padding:9px 0 9px 20px;vertical-align:top;text-align:right;white-space:nowrap}.places :is(th,td):first-child{padding-left:14px;text-align:left;white-space:normal;min-width:min(168px,14vw)}.places :is(th,td):last-child{padding-right:14px}
.places :is(th,td):nth-child(2){width:100%;text-align:left;white-space:normal}.places thead th:nth-child(n){vertical-align:bottom;white-space:normal}@media(min-width:761px){.places thead th:nth-child(n+3):nth-child(-n+5){min-width:88px}}.group .head{align-items:baseline;min-height:0;margin-bottom:10px}.places tbody tr{position:relative;isolation:isolate}
.places a{font-weight:500;text-decoration:none}.places a::before{content:"";display:inline-block;width:8px;height:8px;margin-right:10px;border-radius:3px;background:var(--fill)}.places button{all:unset;cursor:pointer;font-weight:500}.places :is(a,button)::after{content:"";position:absolute;inset:0;z-index:-1}.places tr:hover :is(a,button)::after{background:var(--hover)}.places button[aria-pressed=true]::after{background:var(--picked)}.places :is(a,button):focus-visible{outline:none}.places :is(a,button):focus-visible::after{outline:2px solid var(--ink);outline-offset:-3px;border-radius:10px}
.does{color:var(--soft);font-size:13px;line-height:21px;padding-top:.5px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere}.does.warn{color:var(--warn)}.does time{white-space:nowrap}.much{display:inline-grid;grid-template-columns:auto 56px;gap:10px;align-items:center}
.task{display:grid;min-width:0}.title{font-size:15px;font-weight:500;overflow-wrap:anywhere}.id{color:var(--soft);overflow-wrap:anywhere}.from{font:500 13px/1.5 system-ui,sans-serif;margin-right:8px}
.hint{color:var(--soft);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;overflow-wrap:anywhere}.hint.warn{color:var(--warn)}
.chain{display:grid;grid-template-columns:144px 16px 164px;gap:0 12px;align-items:center}.chain>:only-child{grid-column:1/-1;justify-self:start}
.chain>.arrow{color:var(--soft)}.free{display:grid;gap:7px;color:var(--soft);font-size:13px;line-height:1.35}
.person{display:grid;grid-template-columns:20px minmax(0,1fr);gap:0 10px;align-items:center;min-width:0;position:relative}
.person .mark{grid-row:1/3}.person .name{font-weight:500;line-height:1.35;overflow-wrap:anywhere}.person .said{grid-column:2;color:var(--soft);font-size:13px;line-height:1.35;display:flex;flex-wrap:wrap;gap:0 4px;align-items:center}
.person .said .icon{width:14px;height:14px}.person.ok .said{color:var(--ok)}.nobody .mark{grid-row:auto}.nobody .name{color:var(--soft);font-weight:400}.nobody.wait .name{color:var(--ink)}
.mark{width:20px;height:20px;flex:none;fill:currentColor;display:grid;place-items:center}.letter{border:1px solid var(--line);border-radius:6px;font-size:11px;font-weight:600}.ring{border:1.5px dashed var(--soft);border-radius:50%}
.more{padding:14px 14px 18px;display:grid;gap:16px;border-top:1px solid var(--line)}.more>p:last-child>a{color:var(--soft)}.more a:hover{color:var(--ink)}.entry{display:grid;gap:4px}.by{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;color:var(--soft);font-size:13px}.by b{color:var(--ink);font-weight:600}.by .mark{width:16px;height:16px;color:var(--ink)}.by>*{min-width:0;overflow-wrap:anywhere}
.text{white-space:pre-wrap;overflow-wrap:anywhere;max-width:80ch}.fact{display:grid;grid-template-columns:76px minmax(0,1fr);gap:0 12px}.label{color:var(--soft)}.warn .label{color:inherit}
.pictures{display:grid;gap:14px 20px;grid-template-columns:repeat(2,minmax(0,1fr));max-width:80ch;align-items:start}.pictures>.by,.pictures>.text{grid-column:1/-1}.pictures a{min-width:0;color:var(--soft);font-size:13px}.pictures img{display:block;width:100%;max-height:420px;object-fit:cover;object-position:top;border:1px solid var(--line);border-radius:6px;margin-top:4px}.pictures .narrow img{width:auto;max-width:100%}
.empty{color:var(--soft)}aside{display:grid;gap:28px;align-content:start;min-width:0}.list{display:grid;gap:14px}[tabindex="-1"]:focus{outline:none}
.did{display:grid;grid-template-columns:16px minmax(0,1fr);gap:10px}.did .mark,.app .mark{width:16px;height:16px}.did .mark{margin-top:3px}
.line,.words,.when{overflow-wrap:anywhere;font-size:13px}.line b{font-weight:500}.line{color:var(--soft)}.line b{color:var(--ink)}.words{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}details[open]>.words{-webkit-line-clamp:none}.when{color:var(--soft)}.when.warn{color:var(--warn)}
.dead :is(b,.words){color:var(--soft)}.dead b{text-decoration:line-through}
:is(.who,.apps) :is(th,td){padding:6px 0;font-size:13px;}:is(.who,.apps) thead th{font-size:12px;padding-top:0}:is(.who,.apps) :is(th,td):not(:first-child){text-align:right;white-space:nowrap;padding-left:12px}
.why{color:var(--soft);font-size:13px;margin:10px 0 20px}.apps+.apps{margin-top:20px}.app{display:flex;gap:10px;align-items:center}
.wait i{display:block;height:60px;position:relative}.wait i+i{border-top:1px solid var(--line)}.wait i::before,.wait i::after{content:"";position:absolute;left:14px;border-radius:4px;background:var(--line)}.wait i::before{top:16px;height:12px;width:38%}.wait i::after{top:36px;height:8px;width:18%}
@media(prefers-reduced-motion:no-preference){.rows.wait{animation:wait 1.6s ease-in-out infinite}@keyframes wait{50%{opacity:.55}}}
@media(max-width:760px){button,select,input,.head{min-height:40px}select,input{font-size:16px}.rows summary{grid-template-columns:minmax(0,1fr) 16px;row-gap:10px}.chain:empty{display:none}.chain{grid-column:1/-1;grid-row:2;grid-template-columns:minmax(0,1fr) 16px minmax(0,1fr)}
.places tr{display:grid;grid-template-columns:minmax(0,1fr) 52px 34px 58px 56px;column-gap:8px;align-items:baseline;padding:10px 14px}.places tbody tr{border-top:1px solid var(--line)}.places :is(th,td),.places :is(th,td):first-child,.places :is(th,td):last-child{padding:0;min-width:0;border:0}.places thead tr{align-items:end}.places thead th:nth-child(n){white-space:normal;min-width:0}.places :is(th,td):nth-child(2){grid-row:2;grid-column:1/-1;width:auto}.places thead th:nth-child(2){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.group .head{flex-wrap:wrap;gap:0 12px}.means{width:100%}.much{display:inline}.much .bar{display:none}}
@media(max-width:359px){.places :is(th,td):first-child{grid-column:1/-1}.places :is(th,td):nth-child(2){grid-row:3}.places :is(th,td):nth-child(3){grid-column:2}}`;
