// The board in a browser, on this computer only. It can read and nothing else: there is no address that changes
// anything.
import { createServer } from 'node:http';
import path from 'node:path';
import { doubts, online, pushers, withLogins } from './github.mjs';
import { change, groups, named } from './text.mjs';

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
      }
    }
    return cached;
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
    const file = { '/': ['text/html', HTML], '/page.js': ['text/javascript', SCRIPT], '/page.css': ['text/css', STYLE] }[request.url];
    if (file) return send(200, ...file);
    if (request.url === '/board.json') return send(200, 'application/json', JSON.stringify(forPage(load(), log, problem)));
    return send(404, 'text/plain', 'Not here.');
  });
  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      if (error.code !== 'EADDRINUSE' || port === 0) return reject(error);
      server.listen(0, '127.0.0.1');
    });
    server.once('listening', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
    server.listen(port, '127.0.0.1');
  });
}

const names = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'who' || key === 'holder' || key === 'firstBy') && v?.person ? named(v) : v));

/** The repository's own name where there is one: a clone's folder can be called anything. */
function repoName(log) {
  const url = log.remote === '.' ? '' : (log.config(`remote.${log.remote}.url`) ?? '');
  return url.replace(/\/+$/, '').split(/[/:\\]/).at(-1).replace(/\.git$/, '') || path.basename(log.root);
}

export function forPage(board, log, problem) {
  const base = { repo: repoName(log), problem, now: log.now() };
  if (!board) return { ...base, groups: null, findings: [], events: [] };
  return names({
    ...base,
    settings: board.config,
    doubts: doubts(board),
    online: online(log),
    groups: Object.fromEntries(Object.entries(groups(board, base.now)).map(([name, tasks]) => [name, tasks.map((t) => ({ ...t, worked: Math.round(t.worked / 60_000) }))])),
    findings: [...board.findings.values()].reverse(),
    events: board.events.slice(-60).reverse().map((event) => ({ at: event.at, text: change(event) })),
  });
}

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Agent board</title><link rel="stylesheet" href="/page.css"></head>
<body><header><h1 id="repo">Agent board</h1><p id="sum" role="status"></p><ul id="doubts" hidden></ul><p id="online" hidden><a rel="noreferrer">Open the page your team can see</a></p></header>
<main><section id="work" aria-label="Tasks"></section>
<aside><section aria-labelledby="f"><h2 id="f">Findings</h2><ul id="findings"></ul></section>
<section aria-labelledby="h"><h2 id="h">What happened</h2><ol id="events"></ol></section></aside></main>
<script src="/page.js"></script></body></html>`;

const STYLE = `
:root{--paper:#fbfaf7;--card:#fff;--ink:#1c1b19;--soft:#69655e;--line:#dedad2;--warn:#a23b12;--ok:#2f6b45}
@media(prefers-color-scheme:dark){:root{--paper:#171513;--card:#1f1c19;--ink:#efebe4;--soft:#a39c91;--line:#393430;--warn:#f0966c;--ok:#84c79b}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 system-ui,sans-serif;padding:clamp(16px,4vw,48px)}
header,main{max-width:1120px;margin-inline:auto}header{margin-bottom:32px}
h1{font:600 clamp(24px,4vw,32px)/1.15 ui-serif,Georgia,serif;margin:0;overflow-wrap:anywhere}#sum{margin:6px 0 0;color:var(--soft)}#doubts{margin:12px 0 0;gap:4px;color:var(--warn)}#online{margin:6px 0 0;font-size:14px}[hidden]{display:none!important}a{color:inherit;text-underline-offset:3px}a:focus-visible{outline:2px solid var(--ink);outline-offset:3px;border-radius:2px}
main{display:grid;gap:40px;grid-template-columns:minmax(0,1fr)}@media(min-width:900px){main{grid-template-columns:minmax(0,1fr) 320px}}
h2{font-size:15px;font-weight:600;margin:0 0 8px}h2 span{color:var(--soft);font-weight:400;margin-left:6px}
.group{margin-bottom:32px}.rows{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}
details+details{border-top:1px solid var(--line)}summary{list-style:none;cursor:pointer;padding:12px 16px;min-height:44px;display:grid;gap:2px}
summary::-webkit-details-marker{display:none}summary:hover{background:color-mix(in srgb,var(--ink) 4%,transparent)}
summary:focus-visible{outline:2px solid var(--ink);outline-offset:-3px;border-radius:9px}
.id{font:500 14px/1.4 ui-monospace,Menlo,monospace;overflow-wrap:anywhere}.title{overflow-wrap:anywhere}.why{color:var(--soft);font-size:14px;overflow-wrap:anywhere}
.warn{color:var(--warn)}.ok{color:var(--ok)}.more{padding:4px 16px 16px;display:grid;gap:14px}
.entry p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.entry .by{color:var(--soft);font-size:13px}.entry b{font-weight:600}
ul,ol{list-style:none;margin:0 0 32px;padding:0;display:grid;gap:12px;font-size:14px}li{overflow-wrap:anywhere}li .by{display:block;color:var(--soft);font-size:13px}
.empty{color:var(--soft);margin:0 0 32px;font-size:14px}`;

const SCRIPT = `
const $=(id)=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
let now=0;
const span=(at)=>{const m=Math.max(0,Math.floor((now-at)/60000));return m<1?'just now':m<60?m+' min ago':m<2880?Math.floor(m/60)+' h ago':Math.floor(m/1440)+' days ago'};
// Times are updated where they stand. Rebuilding a row would drop a selection and lose a screen reader's place.
const ago=(at)=>{const n=el('span','',span(at));n.dataset.at=at;return n};
const set=(n,text)=>{if(n.textContent!==text)n.textContent=text};
const TITLES={trouble:'Needs someone',check:'Waiting for a check',working:'Being worked on',open:'Open',done:'Done'};
function why(t){
 const out=[];
 if(t.stuck&&!t.stale)out.push(['warn',t.holder+' is stuck: '+t.stuck.text]);
 else if(t.stale)out.push(['warn',t.holder+' went quiet ',ago(t.seen),'. Anyone can take it.']);
 else if(t.state==='claimed')out.push(['',t.holder+', last heard ',ago(t.seen)]);
 else if(t.state==='to-check')out.push(['','By '+t.result.who+', ',ago(t.result.at)]);
 else if(t.state==='done')out.push(t.check?['ok','By '+t.result.who+', checked by '+t.check.who]:['','By '+t.result.who+', not checked by anyone else']);
 if(t.state==='open'&&t.sentBack)out.push(['warn','Sent back by '+t.sentBack.who+': '+t.sentBack.why]);
 const last=t.notes.filter((n)=>n.tried).at(-1);
 if(last&&t.state==='open'&&last.at>=(t.sentBack?.at??0))out.push(['',last.who+' tried: '+last.tried]);
 if(t.hard)out.push(['warn',t.tries+(t.tries===1?' try':' tries')+' and '+t.worked+' min of work so far']);
 return out}
function entry(by,at,where,parts){
 const n=el('div','entry');const p=el('p','by',by+', ');p.append(ago(at));if(where)p.append(', at '+where);n.append(p);
 for(const [name,text] of parts)if(text){const p=el('p');if(name)p.append(el('b','',name+' '));p.append(text);n.append(p)}
 return n}
const rows=new Map();
function row(t,open){
 const key=JSON.stringify({...t,worked:t.hard?t.worked:0});const old=rows.get(t.id);
 if(old?.key===key)return old.node;
 const node=build(t,open);rows.set(t.id,{key,node});return node}
function build(t,open){
 const d=el('details');d.dataset.id=t.id;d.open=open.has(t.id);
 const s=el('summary');s.append(el('span','id',t.id));if(t.title)s.append(el('span','title',t.title));
 for(const [cls,...parts] of why(t)){const w=el('span','why '+cls);w.append(...parts);s.append(w)}
 const more=el('div','more');
 for(const n of t.notes)more.append(entry(n.who,n.at,n.where,[['',n.text],['Tried:',n.tried],['Next:',n.next],['Asked for:',n.need]]));
 if(t.result)more.append(entry('Result by '+t.result.who,t.result.at,t.result.where,[['',t.result.text],['Proof:',t.result.proof]]));
 if(t.sentBack)more.append(entry('Sent back by '+t.sentBack.who,t.sentBack.at,'',[['',t.sentBack.why]]));
 if(t.check)more.append(entry('Checked by '+t.check.who,t.check.at,t.check.where,[['',t.check.checked]]));
 for(const m of t.talk)more.append(entry(m.who,m.at,'',[['',m.text]]));
 if(!more.childNodes.length)more.append(el('p','why','No notes yet.'));
 d.append(s,more);return d}
let last='';
async function load(){
 let b;try{b=await(await fetch('/board.json')).json()}catch{set($('sum'),'This page lost its connection. Start it again in the terminal.');return}
 now=b.now;set($('repo'),b.repo);document.title=b.repo+' board';
 for(const n of document.querySelectorAll('[data-at]'))set(n,span(+n.dataset.at));
 const {now:_,...rest}=b;const same=JSON.stringify(rest);if(same===last)return;last=same;
 const g=b.groups;
 set($('sum'),(b.problem?b.problem+(g?' Showing the last copy.':''):!g?'':[g.trouble.length&&g.trouble.length+' need someone',g.check.length&&g.check.length+' to check',g.working.length&&g.working.length+' being worked on',g.open.length&&g.open.length+' open',g.done.length&&g.done.length+' done'].filter(Boolean).join(', ')||'Nothing on the board yet.')+(!b.problem&&b.settings?.check==='off'?'. Checking is off: nobody has to check finished work.':''));
 if(!g)return;
 $('doubts').hidden=!b.doubts.length;$('doubts').replaceChildren(...b.doubts.map((d)=>el('li','',d)));
 $('online').hidden=!b.online;if(b.online)$('online').firstChild.href=b.online;
 const open=new Set([...document.querySelectorAll('details[open]')].map((d)=>d.dataset.id));
 const focus=document.activeElement?.closest?.('details')?.dataset.id;
 $('work').replaceChildren(...Object.keys(TITLES).filter((k)=>g[k].length).map((k)=>{
  const s=el('section','group');const h=el('h2','',TITLES[k]);h.append(el('span','',g[k].length));
  const r=el('div','rows');r.append(...g[k].slice(0,100).map((t)=>row(t,open)));s.append(h,r);return s}));
 if(focus)[...document.querySelectorAll('details')].find((d)=>d.dataset.id===focus)?.firstChild.focus();
 const STATE={untested:'Not checked yet',checked:'Checked',dead:'Dead end'};
 $('findings').replaceChildren(...(b.findings.length?b.findings.slice(0,30).map((f)=>{const n=el('li');n.append(el('span','id',f.name));n.append(el('div','',f.text));n.append(el('span','by',STATE[f.state]+', '+f.who));return n}):[el('li','why','None yet.')]));
 $('events').replaceChildren(...b.events.map((e)=>{const n=el('li','',e.text);const w=el('span','by');w.append(ago(e.at));n.append(w);return n}));
}
load();setInterval(load,10000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()});`;
