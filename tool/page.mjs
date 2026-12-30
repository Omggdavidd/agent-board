// The board in a browser, on this computer only. It can read and nothing else: there is no address that changes
// anything.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { online, pushers, sameAccount, twoAccounts, withLogins } from './github.mjs';
import { areaFor, buildsHere, clean, label, runReport, sortedAreas, takers } from './rules.mjs';
import { change, groups, named } from './text.mjs';

const source = (name) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8');
const PORTS = 20; // how many to try after the one that was asked for
const EVERY = 10_000; // one look at the remote serves every open tab for this long

export function serve(log, port) {
  let cached = null;
  let at = 0;
  let problem = null;
  const load = () => {
    if (Date.now() - at > EVERY) {
      at = Date.now();
      try {
        const tip = log.fetch(8_000);
        if (!cached || cached.tip !== tip) cached = tip ? log.read(tip) : null;
        if (cached) withLogins(cached, pushers(log, tip).logins);
        problem = tip ? null : `${log.missing()}.`;
      } catch (error) {
        problem = error.message;
        cached ??= last();
      }
    }
    return cached;
  };
  /** What this computer already has, with no network: something to read at once while the first look is on its way. */
  const last = () => {
    try {
      return cached ?? (log.known() ? log.read(log.known()) : null);
    } catch {
      return null;
    }
  };
  const server = createServer((request, response) => {
    const { port: own } = server.address();
    // Another website could point its own name at this address. Answer only to our own.
    const host = request.headers.host;
    const safe = host === `127.0.0.1:${own}` || host === `localhost:${own}`;
    const head = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
    const send = (status, type, body) => response.writeHead(status, { ...head, 'content-type': `${type}; charset=utf-8` }).end(body);
    if (!safe) return send(403, 'text/plain', 'Open this page by its own address.');
    if (request.method !== 'GET') return send(405, 'text/plain', 'This page only reads.');
    const file = { '/': ['text/html', HTML], '/page.css': ['text/css', STYLE], '/browser.mjs': ['text/javascript', source('browser.mjs')], '/logos.mjs': ['text/javascript', source('logos.mjs')] }[request.url];
    if (file) return send(200, ...file);
    if (request.url === '/last.json') return send(200, 'application/json', JSON.stringify(forPage(last(), log, null)));
    if (request.url === '/board.json') return send(200, 'application/json', JSON.stringify(forPage(load(), log, problem)));
    return send(404, 'text/plain', 'Not here.');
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
const name = (who) => ({ person: who.person, app: who.agent ?? null, worker: who.worker ?? null, label: label(who), full: named(who) });
const names = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'who' || key === 'holder' || key === 'firstBy') && v?.person ? name(v) : v));

const DID = { add: 'added', claim: 'is on', note: 'wrote a note on', stuck: 'is stuck on', say: 'wrote on', release: 'handed back', done: 'finished', check: 'is checking', confirm: 'checked', reject: 'sent back', finding: 'found', area: 'set who works on', settings: 'changed the settings' };
const roles = ({ does, checks }) => [does?.length && `Builds: ${does.join(', ')}`, checks?.length && `Checks: ${checks.join(', ')}`].filter(Boolean).join('. ');
/** One change as the page shows it: who, what they did to what, and their words apart from ours. */
function happened(event) {
  const words = event.type === 'claim' ? [event.lost ? `Taken over from ${named(event.lost.who)}` : '', event.outside ? `Outside ${event.outside}` : ''].filter(Boolean).join('. ') : event.type === 'area' ? roles(event) : event.type === 'settings' ? Object.entries(event.settings).map(([key, value]) => `${key}: ${value}`).join(', ') : (event.checked ?? event.why ?? event.text ?? event.next ?? event.title ?? '');
  const did = event.type === 'confirm' && !event.ran?.length ? 'said yes to' : event.clear ? 'opened up' : event.type === 'settings' && !Object.keys(event.settings).length ? 'started the board' : DID[event.type];
  return did ? { at: event.at, who: event.who, did, what: event.type === 'finding' ? event.name : (event.area ?? event.task ?? ''), text: clean(words, 300), ...(['confirm', 'reject'].includes(event.type) ? { ran: event.ran ?? [], runSummary: event.ran?.length ? runReport(event) : '' } : {}) } : { at: event.at, who: null, did: change(event, { bare: true }), what: '', text: '' };
}

/** The repository's own name where there is one: a clone's folder can be called anything. */
function repoName(log) {
  const url = log.remote === '.' ? '' : (log.config(`remote.${log.remote}.url`) ?? '');
  return url.replace(/\/+$/, '').split(/[/:\\]/).at(-1).replace(/\.git$/, '') || path.basename(log.root);
}

export function forPage(board, log, problem) {
  const base = { repo: repoName(log), problem, now: log.now() };
  if (!board) return { ...base, groups: null, accounts: [], findings: [], events: [] };
  const areas = sortedAreas(board).map(({ name, does, checks }) => ({ name, does, checks }));
  const row = ({ outside: wasOutside, ...t }) => {
    const area = areaFor(board, t);
    const outside = wasOutside && t.holder && !buildsHere(board, t, t.holder) ? area?.doesFrom : null;
    const checks = t.state === 'to-check' && area?.checks.length ? area.checks : null;
    return { ...t, worked: Math.round(t.worked / 60_000), account: sameAccount(t) ? t.check.who.login : null, ...(t.stale ? { takers: takers(board, t, (name) => name) } : {}), ...(outside ? { outside } : {}), ...(checks ? { checks } : {}) };
  };
  return names({
    ...base,
    settings: board.config,
    ...(areas.length ? { areas } : {}),
    accounts: twoAccounts(board),
    online: online(log),
    groups: Object.fromEntries(Object.entries(groups(board, base.now)).map(([name, tasks]) => [name, tasks.map(row)])),
    findings: [...board.findings.values()].reverse(),
    events: board.events.slice(-60).reverse().map(happened),
  });
}

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Agent board</title><link rel="stylesheet" href="/page.css"></head>
<body class="loading"><header><div><h1 id="repo">Agent board</h1><p id="sum" role="status">Reading the board…</p><p id="areas" class="soft" hidden></p></div><a id="online" rel="noreferrer" hidden>Your team’s page</a></header>
<details id="doubts" hidden></details>
<main><section id="work" aria-label="Tasks"><div class="rows wait" aria-hidden="true"><i></i><i></i><i></i><i></i></div></section>
<aside><section id="found" aria-labelledby="f" hidden><h2 id="f">Findings</h2><ul id="findings"></ul></section>
<section id="happened" aria-labelledby="h" hidden><h2 id="h">What happened</h2><ol id="events"></ol><button id="all" type="button" hidden>Show earlier</button></section></aside></main>
<script type="module" src="/browser.mjs"></script></body></html>`;

const STYLE = `
:root{color-scheme:light dark;--page:light-dark(#fafafa,#141414);--card:light-dark(#fff,#1b1b1b);--ink:light-dark(#1a1a1a,#ededed);--soft:light-dark(#666,#a0a0a0);--line:light-dark(#e4e4e4,#303030);--hover:light-dark(#f5f5f5,#222);--warn:light-dark(#9a4a00,#f0a35e);--ok:light-dark(#1f7a43,#6fcf97)}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--page);color:var(--ink);font:14px/1.5 system-ui,sans-serif;padding:clamp(20px,4vw,48px) clamp(16px,4vw,40px)}
header,#doubts,main{max-width:1180px;margin-inline:auto}p,ul,ol,h1,h2{margin:0;padding:0}ul,ol{list-style:none}
header{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;margin-bottom:24px}header div{min-width:0}
h1{font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-.01em;overflow-wrap:anywhere}#sum{color:var(--soft)}
h2{font-size:14px;font-weight:600;margin-bottom:8px}h2 span{color:var(--soft);font-weight:400;margin-left:6px;font-variant-numeric:tabular-nums}
a{color:inherit;text-underline-offset:3px;text-decoration-color:var(--soft)}#online{flex:none;padding:6px 0}
code,.id{font:12px/1.5 ui-monospace,Menlo,monospace}code{color:var(--soft);overflow-wrap:anywhere}
.text.warn,.person.warn .said,#sum.warn{color:var(--warn)}.soft{color:var(--soft)}
.hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:pre}
:is(a,summary,button):focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:6px}
summary{list-style:none;cursor:pointer}summary::-webkit-details-marker{display:none}
.icon{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.icon.open{color:var(--soft)}[open]>summary .icon.open{transform:rotate(90deg)}
#doubts{margin-bottom:24px;border:1px solid var(--line);border-radius:10px;background:var(--card)}
#doubts summary{display:flex;gap:8px;align-items:center;padding:10px 14px;min-height:44px}#doubts summary span{flex:1}#doubts .icon.warn{color:var(--warn)}
#doubts div{padding:0 14px 14px 38px;display:grid;gap:8px}#doubts p{color:var(--soft)}#doubts li{overflow-wrap:anywhere;padding:3px 0}
main{display:grid;gap:40px;grid-template-columns:minmax(0,1fr)}@media(min-width:1080px){main{grid-template-columns:minmax(0,1fr) 280px}}
.group{margin-bottom:28px}.group>.soft{margin-top:8px}.rows{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.rows details+details{border-top:1px solid var(--line)}
.rows summary{display:grid;grid-template-columns:minmax(0,1fr) auto 16px;gap:4px 20px;align-items:center;padding:12px 14px;min-height:60px}
.rows summary:hover{background:var(--hover)}.rows summary:focus-visible{outline-offset:-3px;border-radius:10px}
.task{display:grid;min-width:0}.title{font-size:15px;font-weight:500;overflow-wrap:anywhere}.id{color:var(--soft);overflow-wrap:anywhere}
.hint{color:var(--soft);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;overflow-wrap:anywhere}.hint.warn{color:var(--warn)}
.chain{display:grid;grid-template-columns:136px 16px 136px;gap:0 12px;align-items:center}.chain>:only-child{grid-column:1/-1;justify-self:start}
.chain>.arrow{color:var(--soft)}
.person{display:grid;grid-template-columns:20px minmax(0,1fr);gap:0 10px;align-items:center;min-width:0;position:relative}
.person .mark{grid-row:1/3}.person .name{font-weight:500;line-height:1.35;overflow-wrap:anywhere}.person .said{grid-column:2;color:var(--soft);font-size:13px;line-height:1.35;display:flex;flex-wrap:wrap;gap:0 4px;align-items:center}
.person .said .icon{width:14px;height:14px}.person.ok .said{color:var(--ok)}.nobody .mark{grid-row:auto}.nobody .name{color:var(--soft);font-weight:400}.nobody.wait .name{color:var(--ink)}
.mark{width:20px;height:20px;flex:none;fill:currentColor;display:grid;place-items:center}.letter{border:1px solid var(--line);border-radius:6px;font-size:11px;font-weight:600}.ring{border:1.5px dashed var(--soft);border-radius:50%}
.more{padding:4px 14px 16px;display:grid;gap:16px}.entry{display:grid;gap:4px}.by{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;color:var(--soft);font-size:13px}.by b{color:var(--ink);font-weight:600}.by .mark{width:16px;height:16px;color:var(--ink)}.by>*{min-width:0;overflow-wrap:anywhere}
.text{white-space:pre-wrap;overflow-wrap:anywhere;max-width:80ch}.label{color:var(--soft)}
.empty{color:var(--soft)}aside{display:grid;gap:32px;align-content:start;min-width:0}#findings,#events{display:grid;gap:14px}#events li:focus{outline:none}#all{font:inherit;font-size:13px;color:var(--ink);background:none;border:1px solid var(--line);border-radius:8px;padding:6px 12px;min-height:36px;margin-top:16px;cursor:pointer}#all:hover{background:var(--hover)}
.did{display:grid;grid-template-columns:16px minmax(0,1fr);gap:10px}.did .mark{width:16px;height:16px;margin-top:3px}
.line,.words,.when{overflow-wrap:anywhere;font-size:13px}.line b{font-weight:500}.line{color:var(--soft)}.line b{color:var(--ink)}.words{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.when{color:var(--soft)}
.wait i{display:block;height:60px;position:relative}.wait i+i{border-top:1px solid var(--line)}.wait i::before,.wait i::after{content:"";position:absolute;left:14px;border-radius:4px;background:var(--line)}.wait i::before{top:16px;height:12px;width:38%}.wait i::after{top:36px;height:8px;width:18%}
@media(prefers-reduced-motion:no-preference){.wait{animation:wait 1.6s ease-in-out infinite}@keyframes wait{50%{opacity:.55}}}
@media(max-width:760px){.rows summary{grid-template-columns:minmax(0,1fr) 16px;row-gap:10px}.chain:empty{display:none}.chain{grid-column:1/-1;grid-row:2;grid-template-columns:minmax(0,1fr) 16px minmax(0,1fr)}}`;
