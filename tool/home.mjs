// The page for the person whose computer this is: what needs them, what their agents do, what to give them next, and
// what came of it. Like the board's own page it can only read. What it shows from GitHub is asked for by a second
// process, so that a slow answer from there never holds up the rest, and what it counts from chats stays here.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pushers, withLogins } from './github.mjs';
import { asset, forPage, listen, reading } from './page.mjs';
import { ASKED, limits } from './limits.mjs';
import { GUIDE_CSS } from './home-guide.mjs';
import { myPicture, pictureSet } from './me.mjs';
import { pictureAt } from './pictures.mjs';
import { ready } from './ready.mjs';
import { clean } from './rules.mjs';
import { activeIn, counting, pushes } from './usage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const source = (name) => readFileSync(path.join(HERE, name), 'utf8');
const MINE = new Set(['/home-browser.mjs', '/home-view.mjs', '/home-minis.mjs', '/home-guide.mjs', '/logos.mjs']);
const MINUTE = 60_000;
const KEEP = MINUTE / 2;

/** The page's own files, the same for every project. */
export const homeAsset = (url) =>
  url === '/home.css' ? ['text/css', CSS + GUIDE_CSS] : MINE.has(url) ? ['text/javascript', source(url.slice(1))] : undefined;

const AGAIN = 20_000;
/** One thing that takes a while, asked for again when it's old. Whoever looks gets the last answer at once. What failed is tried again sooner, and then less and less often. */
export function slow(get, every) {
  let last = null;
  let at = 0;
  let going = false;
  let wait = AGAIN;
  return () => {
    if (!going && Date.now() - at >= (last?.problem ? Math.min(wait, every) : every)) {
      going = true;
      Promise.resolve().then(get).then((got) => { last = got; }, () => { last ??= { problem: 'This could not be read.' }; }).finally(() => { going = false; at = Date.now(); wait = last?.problem ? wait * 2 : AGAIN; });
    }
    return last;
  };
}

/** Git's own error is for whoever works in a terminal. The short page, at /simple, still shows that. */
const inWords = (problem) => (/\bfatal:|\bgit fetch\b/.test(problem ?? '') ? 'The board can\'t be reached just now. Are you online? If so, ask one of your agents: "Why does git fetch fail here?"' : problem);

/** GitHub's side of it: each part from a process of its own, so that one doesn't wait for the other. */
const PARTS = ['issues', 'news'];
export const elsewhere = (log) => (part) => new Promise((resolve) => {
  execFile(process.execPath, [path.join(HERE, 'home-github.mjs'), log.ref, log.remote, part], { cwd: log.root, timeout: 60_000, maxBuffer: 64 << 20, windowsHide: true }, (error, out) => {
    try { resolve(JSON.parse(out)); } catch { resolve({ problem: error?.killed ? 'GitHub took too long to answer.' : 'GitHub could not be asked.' }); }
  });
});

/** What GitHub said last about what waits for this person: to this page, or to the one with all projects. */
export function newsOf(log) {
  const mine = log.recall('waiting');
  const own = log.recall('page')?.hub?.news;
  const at = (one) => +new Date(one?.at ?? 0) || 0;
  const news = at(own) > at(mine?.news) ? own : (mine?.news ?? null);
  return { at: at(news) || null, waiting: Array.isArray(news?.waiting) ? news.waiting : [], failed: mine?.failed && !(at(own) > mine.asked) ? mine.failed : null, asked: mine?.asked ?? 0 };
}

export function home(log, { count = counting(), apps = ready, left = limits, hub = elsewhere(log), fetching = () => elsewhere(log)('board'), every = 10_000 } = {}) {
  const board = reading(log);
  // The newest entries come in through another process, so a slow network never holds up the page. This one reads what
  // is on this computer, and reads it again only when something came in.
  let here = null;
  let problem = null;
  let going = null;
  let at = 0;
  const local = () => {
    try {
      const tip = log.known();
      if (tip && here?.tip !== tip) here = log.read(tip);
    } catch { /* what was read before still holds */ }
    return here;
  };
  const refresh = () => {
    if (!going && Date.now() - at >= every) going = Promise.resolve().then(fetching).then((got) => { problem = got?.problem ?? null; }, () => { problem = 'The board could not be read.'; }).finally(() => {
      at = Date.now();
      going = null;
      if (at - keptAt >= KEEP) try { answer(local()); } catch { /* whoever looks next is told */ } // kept, also when they have left by now
    });
    return going;
  };
  const agents = slow(apps, 10 * MINUTE);
  const room = ASKED.map((only) => slow(() => left({ only }), 5 * MINUTE)); // asked for only while someone looks at the page with the limits
  const person = clean(log.config('user.name') ?? 'You', 80);
  const git = log.git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { allow: true }).out.trim();
  const json = (value) => [200, 'application/json', JSON.stringify(value)];
  // What the page showed last, in this clone's own .git folder: there to look at while all of it is read and asked for again.
  let kept = log.recall('page');
  if (!kept?.page?.groups || !Number.isFinite(kept.at)) kept = null; // from another version, or broken
  const before = kept?.at;
  let keptAt = 0;
  const save = () => { try { if (kept) log.remember('page', kept); } catch { /* a full disk: the page itself goes on */ } };
  const keep = (page) => {
    const more = (page.agents && !kept?.page.agents) || (page.stats.usage && !kept?.page.stats?.usage);
    // What its remote didn't confirm is as old as it was. It isn't kept as if it were from now.
    if (!at || problem || !page.groups || (Date.now() - keptAt < KEEP && !more)) return;
    keptAt = Date.now();
    kept = { at: keptAt, page, hub: { ...kept?.hub, ...Object.fromEntries(Object.entries(latest).filter(([, got]) => got && !got.problem)) } };
    save();
  };
  const latest = {};
  // Each part is kept as soon as it's there, also when whoever asked has left the page by then.
  const parts = Object.fromEntries(PARTS.map((part) => [part, slow(async () => {
    const got = await hub(part);
    latest[part] = got;
    if (got && !got.problem && kept) { kept.hub = { ...kept.hub, [part]: got }; save(); }
    return got;
  }, 2 * MINUTE)]));
  /** What is known of GitHub. What is from before says from when, and why there is nothing newer. */
  const github = () => Object.fromEntries(PARTS.map((part) => {
    const got = latest[part] ?? null;
    const old = kept?.hub?.[part];
    if (!old || (got && (!got.problem || got.groups || got.me))) return [part, got];
    return [part, { ...old, saved: +new Date(old.at ?? kept.at), ...(got ? { failed: got.problem } : {}) }];
  }));
  const today = (then) => !!then && new Date(then).toDateString() === new Date().toDateString();
  const answer = (now) => {
    const look = count.look();
    if (!look.usage && today(kept?.at)) look.usage = kept.page.stats?.usage ?? null; // today's numbers from before hold until they're counted again
    const page = { ...forPage(now, log, inWords(problem)), person, picture: pictureSet(), agents: agents() ?? kept?.page.agents ?? null, chats: activeIn(count.logs(), log.root), stats: { ...look, pushes: pushes(git, Date.now() - 30 * 86_400_000) } };
    keep(page);
    return at || !before ? page : { ...page, saved: before }; // until the place where the board is kept has answered
  };
  return async (url) => {
    if (url === '/') return [200, 'text/html', HTML];
    if (homeAsset(url)) return [200, ...homeAsset(url)];
    if (url === '/first.json') {
      const hub = github();
      if (!here && kept) return json({ ...kept.page, now: log.now(), problem: null, chats: {}, picture: pictureSet(), hub, saved: kept.at });
      return json({ ...answer(local()), hub });
    }
    if (url === '/home.json' || url === '/board.json') {
      const coming = refresh();
      if (!local()) await coming; // nothing to show yet: then the first look is worth waiting for
      const now = local();
      if (url === '/home.json') return json(answer(now));
      if (now) withLogins(now, pushers(log, now.tip, { ms: 0 }).logins); // only what the other process wrote down: no network
      return json(forPage(now, log, problem));
    }
    if (url === '/github.json') {
      const reading = PARTS.map((part) => !parts[part]()).includes(true); // each is asked
      return json({ ...github(), reading });
    }
    if (url === '/limits.json') {
      const got = room.map((one) => one());
      return json({ at: Math.max(0, ...got.map((one) => one?.at ?? 0)), apps: got.flatMap((one) => one?.apps ?? []), asking: got.includes(null) });
    }
    if (/^\/me(?:\?\d+)?$/.test(url)) return myPicture();
    if (url === '/simple') return [200, ...asset('/')];
    if (asset(url)) return [200, ...asset(url)];
    if (url === '/last.json') return json(forPage(board.last(), log, null));
    return pictureAt(log, url);
  };
}
export const serveHome = (log, port, options) => listen(home(log, options), port);

export const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><title>Agent board</title><link rel="stylesheet" href="/home.css"></head>
<body><div id="app"><aside id="side"></aside><main id="main"><p class="mute" role="status">Reading the board…</p></main></div><nav id="tabs" aria-label="Pages"></nav><dialog id="box"></dialog><p id="old" role="status" hidden></p>
<script type="module" src="/home-browser.mjs"></script></body></html>`;

const CSS = `:root{--bg:#151412;--side:#1a1917;--up:#211f1c;--line:#36322e;--ink:#eeebe6;--mute:#a8a29a;--build:#e8b04b;--check:#8fb8ff;--ok:#6fd3a0;--back:#ff9379;--claude:#d97757;--codex:#e4e1db;--grok:#93a7bd;--anti:#b79cf5;--out:cubic-bezier(.23,1,.32,1);color-scheme:dark}
*{box-sizing:border-box}html{scrollbar-gutter:stable}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;accent-color:var(--ink)}
button,select,input,textarea{font:inherit;color:inherit}button{background:none;border:0;padding:0;cursor:pointer;text-align:left}:focus-visible{outline:2px solid var(--check);outline-offset:3px;border-radius:8px}
h1,h2,h3,p,ul,ol,dl,dd{margin:0;padding:0;font-weight:400}ul,ol{list-style:none}h1{font-size:30px;line-height:1.2;font-weight:650;letter-spacing:-.02em;text-wrap:balance}h2{font-size:17px;font-weight:620;letter-spacing:-.005em}h3{font-size:15px;font-weight:600}svg{display:block}a{color:inherit;text-underline-offset:3px}
.mute{color:var(--mute)}.num{font-variant-numeric:tabular-nums}.sub{color:var(--mute);margin-top:6px;max-width:68ch}
#app{display:grid;grid-template-columns:248px minmax(0,1fr);min-height:100dvh}
#side{position:sticky;top:0;height:100dvh;background:var(--side);border-right:1px solid var(--line);padding:18px 14px 16px;display:flex;flex-direction:column;gap:18px;overflow:auto}
.project{display:flex;align-items:center;justify-content:space-between;width:100%;min-height:44px;padding:0 10px;border-radius:10px;font-weight:620;font-size:16px}
.start{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;border-radius:10px;background:var(--ink);color:#151412;font-weight:620}
#side nav{display:grid;gap:2px}.tab{display:grid;grid-template-columns:22px 1fr auto;gap:10px;align-items:center;min-height:40px;padding:0 10px;border-radius:10px;color:var(--mute);width:100%}.tab svg{width:20px;height:20px}.tab[aria-current=page]{background:var(--up);color:var(--ink);font-weight:600}.tab .n{font-size:13px;font-variant-numeric:tabular-nums;color:var(--mute)}.tab .n.hot{background:var(--build);color:#151412;border-radius:99px;min-width:22px;text-align:center;font-weight:650;padding:1px 7px}
.crew{display:grid;gap:2px}.crew h3{font-size:13px;color:var(--mute);font-weight:500;padding:0 10px 4px}.mate{display:grid;grid-template-columns:22px 1fr;gap:10px;align-items:center;padding:6px 10px;border-radius:10px;width:100%;line-height:1.3}.mate>svg{width:18px;height:18px;justify-self:center}.mate b{font-weight:560;font-size:14px}.mate span span{display:block;font-size:13px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mate>span{min-width:0}.mate.off{opacity:.62}.mate .ask{color:var(--build)}
.local{margin-top:auto;font-size:13px;color:var(--mute);line-height:1.4;padding:0 10px;display:flex;gap:10px}.local i{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none;margin-top:5px}
main{padding:40px 48px 120px;max-width:1240px;width:100%;margin:0 auto;display:grid;gap:44px;align-content:start}
.cols{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:56px;align-items:start}.stack{display:grid;gap:40px;min-width:0}.sec{display:grid;gap:16px;min-width:0}.sec>header{display:flex;justify-content:space-between;align-items:baseline;gap:16px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border-radius:10px;border:1px solid var(--line);white-space:nowrap;font-weight:560;transition:transform 140ms var(--out),background-color 140ms}.btn:active,.start:active{transform:scale(.97)}.btn.main{background:var(--ink);color:#151412;border-color:var(--ink)}.btn[disabled]{opacity:.45;cursor:default}.link{color:var(--mute);text-decoration:underline;text-underline-offset:3px;text-decoration-color:#6b655d;min-height:32px}
@media(hover:hover){.tab:hover,.mate:hover,.project:hover,.btn:not(.main):hover,.pick:hover{background:var(--up)}.link:hover{color:var(--ink)}.brick:hover{border-color:var(--ink)}}
.needs{display:grid;border-top:1px solid var(--line)}.need{display:grid;grid-template-columns:26px minmax(0,1fr) auto;gap:16px;align-items:center;padding:16px 0;border-bottom:1px solid var(--line)}.need>svg{width:22px;height:22px;align-self:start;margin-top:2px}.need b{font-weight:600;display:block}.need p{color:var(--mute)}.need.ask{grid-template-columns:48px minmax(0,1fr)}.acts{display:flex;gap:10px;flex-wrap:wrap}.need.ask .acts{margin-top:12px}
.block{min-width:54px;height:32px;padding:0 8px;border-radius:5px;border:1.5px dashed #6b655d;background:#25221f;display:grid;place-items:center;font-size:13px;font-weight:620;font-variant-numeric:tabular-nums}
.bricks{display:grid;grid-template-columns:repeat(var(--w,7),minmax(0,1fr));gap:4px;border-bottom:1.5px solid var(--line);padding-bottom:4px}.brick{position:relative;height:34px;border-radius:4px;border:1.5px solid var(--ok);background:#1c2b23;color:var(--ok);display:flex;align-items:center;justify-content:center;gap:5px;font-weight:620;font-size:13px;font-variant-numeric:tabular-nums}.brick i{width:7px;height:7px;border-radius:50%;background:var(--c)}.brick.plain{border:1.5px dashed #6b655d;background:none;color:var(--mute)}.brick.crack{border-color:var(--back);background:#2e1f1a;color:var(--back)}.bricks.big{gap:6px}.big .brick{height:auto;min-height:74px;flex-direction:column;align-items:flex-start;justify-content:space-between;padding:9px 11px;text-align:left;border-radius:6px}.big .brick .t{font-size:13px;line-height:1.3;font-weight:500;color:var(--ink);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.big .brick .m{display:flex;gap:6px;align-items:center;width:100%}.big .brick .m svg{width:14px;height:14px}.big .brick .m svg:first-of-type{margin-left:auto}
.news{display:grid;gap:14px}.news li{display:grid;grid-template-columns:54px 1fr;gap:12px;line-height:1.4;font-size:14px}.news time{color:var(--mute);font-variant-numeric:tabular-nums}
.split{display:grid;grid-template-columns:236px minmax(0,1fr);gap:40px;align-items:start}.groups{display:grid;gap:2px;position:sticky;top:24px}.group{display:grid;grid-template-columns:42px 1fr;gap:12px;padding:10px;border-radius:10px;width:100%;color:var(--mute)}.group b{font-size:19px;font-weight:640;text-align:right;line-height:1.25;font-variant-numeric:tabular-nums}.group small{display:block;font-size:13px}.group[aria-pressed=true]{background:var(--up);color:var(--ink)}
.rows{border-top:1px solid var(--line)}.rowi{display:grid;grid-template-columns:22px 62px minmax(0,1fr) auto;gap:14px;align-items:center;min-height:56px;padding:9px 0;border-bottom:1px solid var(--line);cursor:pointer}.rowi input{width:18px;height:18px;margin:0}.rowi .block{min-width:0;width:58px;height:28px}.rowi .t{line-height:1.35}.rowi .t small{display:block;color:var(--mute);font-size:13px}.rowi .s{font-size:13px;color:var(--mute);white-space:nowrap}.rowi.no{grid-template-columns:62px minmax(0,1fr) auto;cursor:default}.flag{color:var(--build)}
.tray{position:sticky;bottom:20px;background:var(--up);border:1px solid var(--line);border-radius:14px;padding:12px 12px 12px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;z-index:3}
.agents{border-top:1px solid var(--line)}.agent{display:grid;grid-template-columns:44px minmax(0,1.15fr) minmax(0,1.5fr) minmax(0,1.1fr);gap:22px;padding:24px 0;border-bottom:1px solid var(--line);align-items:start}.agent>svg{width:30px;height:30px}.agent .big{font-size:18px;font-weight:620}.agent p{color:var(--mute)}.agent p b{color:var(--ink);font-weight:560}.helpers{display:flex;align-items:center;gap:8px;margin-top:8px;color:var(--mute);font-size:14px}.state{display:inline-flex;align-items:center;gap:8px}.state:before{content:"";width:8px;height:8px;border-radius:50%;background:var(--dot,var(--mute))}.pair{display:flex;align-items:center;gap:14px;flex-wrap:wrap}.pair svg{width:20px;height:20px}
.connect{display:grid;grid-template-columns:30px minmax(0,1fr) auto;gap:16px;align-items:center;padding:16px 0;border-bottom:1px solid var(--line)}.connect>svg{width:22px;height:22px}.letter{width:26px;height:26px;border-radius:7px;background:var(--up);display:grid;place-items:center;font-weight:650;font-size:13px}
.hero{display:grid;gap:10px}.hero p:first-child{font-size:clamp(28px,3.4vw,42px);line-height:1.18;font-weight:620;letter-spacing:-.025em;max-width:22ch;text-wrap:balance}.lines{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:32px;border-top:1px solid var(--line);padding-top:24px}.fig b{display:block;font-size:30px;line-height:1.1;font-weight:640;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.fig span{display:block;margin-top:6px}.fig small{display:block;color:var(--mute);font-size:13px;line-height:1.4;margin-top:4px}
.seg{display:flex;gap:2px;background:var(--side);border:1px solid var(--line);border-radius:10px;padding:3px}.seg button{min-height:32px;padding:0 12px;border-radius:7px;color:var(--mute);font-size:14px}.seg button[aria-pressed=true]{background:var(--up);color:var(--ink);font-weight:560}
.chart{position:relative}.plot{display:grid;grid-template-columns:repeat(30,minmax(0,1fr));gap:4px;height:220px;align-items:end;border-bottom:1px solid var(--line);background:linear-gradient(var(--line),var(--line)) 0 0/100% 1px no-repeat,linear-gradient(#26231f,#26231f) 0 50%/100% 1px no-repeat}.bar{height:100%;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;width:100%;border-radius:4px}.bar i{display:block;width:100%;max-width:22px;margin:0 auto;background:var(--c)}.bar i:first-child{border-radius:4px 4px 0 0}.bar:hover,.bar:focus-visible{background:#ffffff0d}.ticks{display:flex;justify-content:space-between;color:var(--mute);font-size:13px;margin-top:8px;font-variant-numeric:tabular-nums}.peak{position:absolute;right:0;top:-20px;font-size:13px;color:var(--mute);font-variant-numeric:tabular-nums}.read{min-height:24px;color:var(--mute);font-size:14px}.read b{color:var(--ink);font-weight:600}.key{display:flex;gap:18px;font-size:14px;color:var(--mute)}.key i{display:inline-block;width:10px;height:10px;border-radius:3px;background:var(--c);margin-right:7px}
.room{display:grid;gap:0}.rapp{display:grid;grid-template-columns:150px minmax(0,1fr);gap:8px 24px;padding:18px 0;border-top:1px solid var(--line)}.rapp>b{display:flex;gap:12px;align-items:center;align-self:start;font-weight:560}.rl{display:grid;grid-template-columns:110px minmax(0,1fr) 84px;gap:4px 16px;align-items:center}.rl+.rl{margin-top:12px}.rl>b{text-align:right;font-weight:560;font-variant-numeric:tabular-nums}.ticks2{height:16px;--c:var(--ok);background:linear-gradient(90deg,var(--c) var(--n),#37332e var(--n));-webkit-mask:repeating-linear-gradient(90deg,#000 0 4px,transparent 4px 7px);mask:repeating-linear-gradient(90deg,#000 0 4px,transparent 4px 7px)}.ticks2.low{--c:var(--build)}.ticks2.none{--c:var(--back)}.rl p{grid-column:2/-1;color:var(--mute);font-size:13.5px}.rapp>.mute{align-self:center}.seen{margin:4px 0 0 126px;color:var(--mute);font-size:13.5px}.roomsays{font-size:19px;font-weight:560;line-height:1.4;text-wrap:balance}.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:56px}.hb{display:grid;grid-template-columns:110px minmax(0,1fr) 72px;gap:14px;align-items:center;min-height:32px}.hb i{display:block;height:12px;border-radius:0 4px 4px 0;background:var(--c,#8b857c)}.hb b{text-align:right;font-weight:560;font-variant-numeric:tabular-nums}.stackbar{display:flex;gap:2px;height:18px}.stackbar i{background:var(--c);border-radius:3px;min-width:3px}.facts li{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-bottom:1px solid var(--line)}.facts b{font-weight:600;font-variant-numeric:tabular-nums;text-align:right}
.pay{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.pay input{width:120px;height:44px;border-radius:10px;border:1px solid var(--line);background:var(--side);padding:0 12px;font-variant-numeric:tabular-nums}.pay output{font-size:17px;font-weight:600}
details summary{cursor:pointer;color:var(--mute);min-height:32px}details[open] summary{color:var(--ink);margin-bottom:10px}details .in{color:var(--mute);display:grid;gap:10px;max-width:74ch}table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:7px 0;border-bottom:1px solid var(--line);font-weight:400}th{color:var(--mute)}th:first-child,td:first-child{text-align:left}
.doors{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.door{display:flex;flex-direction:column;gap:8px;border:1px solid var(--line);border-radius:16px;padding:24px;min-height:206px;transition:border-color 140ms,transform 140ms var(--out)}.door svg{width:30px;height:30px;margin-bottom:auto}.door b{font-size:18px;font-weight:620;margin-top:28px}.door span{color:var(--mute);min-height:3em}.door:active{transform:scale(.99)}@media(hover:hover){.door:hover{border-color:var(--mute)}}
.how{display:flex;align-items:center;gap:12px 16px;flex-wrap:wrap}.how .mute{max-width:52ch}.say{display:flex;gap:12px}.say input{flex:1;min-width:0;height:52px;border-radius:12px;border:1px solid var(--line);background:var(--side);padding:0 18px;font-size:16px}.say .btn{min-height:52px}
.steps{display:flex;gap:22px;color:var(--mute);font-size:14px}.steps [aria-current]{color:var(--ink);font-weight:600}.plan{border:1px solid var(--line);border-radius:16px;padding:24px;display:grid;gap:18px}.plan .who{display:grid;gap:10px}.whoi{display:grid;grid-template-columns:22px minmax(0,1fr);gap:12px;align-items:center}.whoi svg{width:18px;height:18px;justify-self:center}.foot{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.opts{display:grid;gap:8px}.opt{display:grid;grid-template-columns:20px 1fr;gap:12px;padding:12px;border:1px solid var(--line);border-radius:10px;cursor:pointer}.opt input{margin:3px 0 0}.opt small{display:block;color:var(--mute);font-size:14px}.file{border:1.5px dashed #6b655d;border-radius:16px;padding:36px 24px;display:grid;justify-items:center;gap:14px;text-align:center}.quote{border-left:2px solid var(--line);padding-left:18px;color:var(--mute);max-width:70ch}
.proj{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1.6fr) repeat(2,110px);gap:24px;align-items:center;padding:20px 0;border-bottom:1px solid var(--line);width:100%}.proj b{font-size:18px;font-weight:620}.proj .num{text-align:right}.proj small{display:block;color:var(--mute);font-size:13px}
dialog{background:var(--up);color:var(--ink);border:1px solid var(--line);border-radius:18px;padding:30px;width:min(560px,calc(100vw - 32px));max-height:calc(100dvh - 48px);overflow:auto;overscroll-behavior:contain;transition:opacity 180ms var(--out),transform 180ms var(--out),overlay 180ms allow-discrete,display 180ms allow-discrete;opacity:0;transform:scale(.97)}dialog[open]{opacity:1;transform:none}@starting-style{dialog[open]{opacity:0;transform:scale(.97)}}dialog::backdrop{background:#0b0a0999}.shut{position:absolute;right:14px;top:14px;width:44px;height:44px;display:grid;place-items:center;border-radius:10px;font-size:22px}dialog h2{font-size:20px;padding-right:40px}.proof{display:grid;gap:0;margin-top:20px}.proof li{display:grid;grid-template-columns:26px 1fr;gap:14px;padding:14px 0;border-top:1px solid var(--line)}.proof svg{width:20px;height:20px}.proof p{color:var(--mute);overflow-wrap:anywhere}.proof code{font:12.5px/1.5 ui-monospace,Menlo,monospace;color:var(--ink);overflow-wrap:anywhere;display:block;margin-top:6px}.bad{color:var(--back)}.good{color:var(--ok)}
.card{background:#151412;border:1px solid var(--line);border-radius:14px;padding:28px;display:grid;gap:20px;margin:18px 0}.card .l{font-size:25px;line-height:1.2;font-weight:640;letter-spacing:-.02em}.card .g{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.card .g b{display:block;font-size:21px;font-weight:640;font-variant-numeric:tabular-nums}.card .g span{font-size:13px;color:var(--mute)}.card .row{display:flex;gap:6px;align-items:end;border-bottom:1.5px solid var(--line)}
#tabs{display:none}[hidden]{display:none!important}.tag{background:#f2c760;color:#151412;border-radius:6px;font-size:13px;font-weight:600;padding:2px 9px;white-space:nowrap;justify-self:start}
@media(max-width:1080px){.cols{grid-template-columns:1fr;gap:40px}.agent{grid-template-columns:40px minmax(0,1fr) minmax(0,1.4fr)}.agent>:last-child{grid-column:2/-1}.lines{grid-template-columns:repeat(2,minmax(0,1fr))}main{padding:36px 32px 120px}}
@media(max-width:760px){#app{display:block}#side{display:none}main{padding:22px 18px 110px;gap:34px}h1{font-size:25px}#tabs{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;inset:auto 0 0;background:var(--side);border-top:1px solid var(--line);padding:6px 6px calc(8px + env(safe-area-inset-bottom));z-index:8}#tabs .tab{grid-template-columns:1fr;justify-items:center;gap:2px;min-height:50px;padding:5px 0;font-size:12px;position:relative}#tabs .tab .n{display:none}#tabs .tab .n.hot{display:block;position:absolute;top:1px;left:calc(50% + 5px);font-size:11px;min-width:18px;padding:0 5px}#tabs .tab[aria-current=page]{background:none}.topbar{display:flex!important}.need{grid-template-columns:22px minmax(0,1fr);gap:12px}.need>.btn,.need>.acts{grid-column:2;justify-self:start}.need.ask{grid-template-columns:1fr}.split{grid-template-columns:1fr;gap:20px}.groups{position:static;display:flex;overflow:auto;margin:0 -18px;padding:0 18px 4px;scrollbar-width:none}.group{grid-template-columns:auto auto;white-space:nowrap;flex:none;width:auto;gap:8px;align-items:center}.group small{display:none}.group b{font-size:15px}.rowi{grid-template-columns:20px minmax(0,1fr)}.rowi .block,.rowi .s{display:none}.rowi.no{grid-template-columns:minmax(0,1fr)}.agent{grid-template-columns:32px minmax(0,1fr);gap:12px 14px}.agent>*:nth-child(n+3){grid-column:2}.doors{grid-template-columns:1fr;gap:12px}.door{min-height:0;padding:20px}.door b{margin-top:8px}.say{flex-direction:column}.say input{flex:none;width:100%}.say .btn{align-self:flex-start}.two{grid-template-columns:1fr;gap:36px}.lines{gap:26px 18px}.fig b{font-size:25px}.plot{gap:2px;height:170px}.bricks.big{--w:2!important}.proj{grid-template-columns:1fr auto;gap:6px 16px}.proj>:nth-child(2){grid-column:1/-1;grid-row:2}.proj>:nth-child(4){display:none}.tray{bottom:72px}.steps{gap:14px}.sec>header{flex-wrap:wrap}.seg{overflow:auto;max-width:100%}.connect{grid-template-columns:26px minmax(0,1fr)}.connect .btn{grid-column:2;justify-self:start}dialog{padding:24px 20px}}
.roomy{padding:6px 0}.topbar{display:none;align-items:center;justify-content:space-between;gap:12px;margin:0 0 0 -8px}.topbar .project{width:auto;gap:8px}.topbar .project,.topbar .project span{min-width:0;overflow-wrap:anywhere}.topbar .start{width:auto;padding:0 16px}
@media(prefers-reduced-motion:reduce){dialog,.btn{transition-duration:0s}}
#old{position:fixed;left:0;bottom:0;width:247px;background:var(--side);padding:14px 24px 26px;font-size:13px;line-height:1.5;color:var(--mute);z-index:9;margin:0}#old[hidden]{display:none}body:has(#old:not([hidden])) .local{visibility:hidden}.everything #old{width:auto;right:0;text-align:center;border-top:1px solid var(--line);padding:12px 18px calc(12px + env(safe-area-inset-bottom))}@media(max-width:760px){body:not(.everything) #old{width:auto;right:0;bottom:calc(65px + env(safe-area-inset-bottom));padding:7px 18px 3px;text-align:center;border-top:1px solid var(--line)}}
.project.back{justify-content:flex-start;gap:8px;text-decoration:none;padding:4px 10px 4px 6px}.project.back svg{flex:none;color:var(--mute)}.project.back span{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.25}.project.back small{display:block;font-size:12.5px;font-weight:450;color:var(--mute)}
.everything main{max-width:920px}header.first{max-width:none;display:flex;justify-content:space-between;gap:20px;align-items:flex-start}
.scan{display:grid;grid-template-columns:auto 1fr;gap:24px;align-items:start;margin:18px 0}.scan img{background:#fff;padding:10px;border-radius:12px;image-rendering:pixelated;box-sizing:content-box}.scan p{margin:0 0 6px}.typed{font-weight:600;user-select:all;overflow-wrap:anywhere}.typed.big{font-size:26px;letter-spacing:.04em;font-variant-numeric:tabular-nums}.scan summary{cursor:pointer;min-height:32px;color:var(--mute);text-decoration:underline;text-underline-offset:3px}.phones{list-style:none;padding:0;margin:18px 0}.phones li{display:flex;justify-content:space-between;align-items:center;gap:14px;border-top:1px solid var(--line);padding:10px 0}.phones small{display:block;color:var(--mute)}.fine{font-size:13.5px;margin:10px 0}#box .flag{color:var(--build)}
#join{display:flex;gap:10px;flex-wrap:wrap}#join input{font:inherit;font-size:22px;letter-spacing:.04em;background:var(--up);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:12px 16px;width:min(230px,100%);min-height:52px}#join .btn{min-height:52px;padding:0 24px}@media(max-width:560px){.scan{grid-template-columns:1fr}.scan img{justify-self:center}}
.need.go{grid-template-columns:minmax(0,1fr) auto;text-decoration:none}.need.go p{margin-top:2px}.rows{border-top:1px solid var(--line)}.place{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:18px;align-items:center;min-height:68px;padding:12px 0;border-bottom:1px solid var(--line);text-decoration:none}.place b{font-size:16px;font-weight:600;display:block;overflow-wrap:anywhere}.place small{display:block;font-size:13.5px;color:var(--mute);overflow-wrap:anywhere}.place small.flag{color:var(--build)}.place .crewed{display:flex;gap:16px;padding-right:8px}.place .much{font-size:13.5px;color:var(--mute);white-space:nowrap;font-variant-numeric:tabular-nums}.place .hot{background:var(--build);color:#151412;border-radius:99px;font-weight:650;padding:3px 10px}
@media(hover:hover){.project.back:hover{background:var(--up);border-radius:10px}.place:hover b{text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px}.need.go:hover .btn{background:var(--up)}}
@media(max-width:760px){.everything main{padding-bottom:60px}.place{gap:12px}.need.go{align-items:start}}
.mini{display:inline-block;position:relative;width:var(--s);height:calc(var(--s)*.65);color:var(--ac);flex:none}.mini svg{width:100%;height:100%;overflow:visible;display:block}.mini g,.mini path{transform-box:fill-box}.mini .eye{transform-origin:50% 60%;animation:blink 5.3s steps(1) var(--d) infinite}@keyframes blink{0%,96%{transform:none}97%,99%{transform:scaleY(.15)}}
.m-build .body,.m-fix .body,.m-check .body,.m-chat .body{animation:bob 1.28s steps(2) var(--d) infinite}@keyframes bob{50%{transform:translateY(-.3px)}}
.m-build .tool g{transform-origin:55% 100%;animation:hammer .96s steps(4,jump-none) infinite}@keyframes hammer{0%,45%{transform:rotate(14deg)}60%,70%{transform:rotate(-24deg)}100%{transform:rotate(14deg)}}.m-fix .tool g{transform-origin:50% 25%;animation:wrench 1.6s steps(4,jump-none) infinite}@keyframes wrench{0%,20%{transform:rotate(-16deg)}60%,75%{transform:rotate(20deg)}100%{transform:rotate(-16deg)}}.m-check .tool g{animation:look 2.4s steps(4,jump-none) infinite}@keyframes look{0%,25%{transform:none}50%,75%{transform:translate(1.5px,1.2px)}100%{transform:none}}
.m-free .body{transform:translateY(2px);opacity:.72}.m-free .la,.m-free .lb{display:none}.m-free .eye{transform:scaleY(.22);animation:none}.m-free .tool path{animation:zzz 4.8s ease-in-out var(--d) infinite}.m-free .tool g:nth-child(2) path{animation-delay:calc(var(--d) + .5s)}.m-free .tool g:nth-child(3) path{animation-delay:calc(var(--d) + 1s)}@keyframes zzz{0%,70%,100%{opacity:.3}35%{opacity:1}}
.m-quiet{color:#7d766c}.m-quiet .body{opacity:.5}.m-quiet .eye{animation:none}.m-still .eye{animation:none}
.is-Antigravity .body{animation:float 2.4s ease-in-out infinite}.is-Antigravity.m-free .body,.is-Antigravity.m-quiet .body,.is-Antigravity.m-still .body{animation:none}@keyframes float{50%{transform:translateY(-.9px)}}
.mini i{display:none}.m-ask i{display:grid;place-items:center;position:absolute;right:-9px;top:-11px;width:18px;height:18px;border-radius:50%;background:var(--build);color:#151412;font:700 12px/1 system-ui}.m-ask i:after{content:"?"}
.walks{position:absolute;inset:0;pointer-events:none;z-index:5;overflow:visible}.tree>.walks{position:absolute}.walker{position:absolute;left:0;top:0;will-change:transform}.walker .mini{position:absolute;left:0;bottom:0;transform:translateX(-50%)}.walker .turn{transition:transform 120ms}.walker[data-to=right] .turn{transform:translateX(1px)}.walker[data-to=left] .turn{transform:translateX(-1px)}.m-walk .body{animation:step .32s steps(2) infinite}.m-walk .la{animation:leg .32s steps(1) infinite}.m-walk .lb{animation:leg .32s steps(1) -.16s infinite}@keyframes step{50%{transform:translateY(-.5px)}}@keyframes leg{0%,100%{transform:none}50%{transform:translateY(-1.4px)}}
.load{position:absolute;left:0;bottom:19px;width:13px;height:8px;margin-left:-6.500px;border-radius:2px;background:#26231f;border:1.5px solid var(--c)}.load.back{border-color:var(--back)}.load.wall{background:#1c2b23;border-color:var(--ok)}.why{position:absolute;height:17px;font-size:12px;line-height:17px;color:var(--back);background:var(--bg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;border-radius:4px;padding:0 5px}
.face,.hs [data-mini]{transition:opacity 160ms}.out{opacity:.12}.hs [data-mini]{display:block;margin-right:12px}.times{color:var(--mute);font-weight:600}.job[data-held=card]{opacity:.35}.job[data-held=brick]{visibility:hidden}.agentc.quiet{border-style:dashed}.away *{animation-play-state:paused!important}
.tree{position:relative;display:grid;gap:40px}.wires,.dots{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}.wires path{fill:none;stroke:#4a443c;stroke-width:1.5;transition:stroke 300ms}.wires .lit{stroke:var(--build)}.dots i{position:absolute;left:0;top:0;width:7px;height:7px;border-radius:50%;box-shadow:0 0 10px 1px currentColor;offset-rotate:0deg;z-index:0}.tree>*:not(.wires,.dots,.walks){position:relative}
.head{display:grid;grid-template-columns:minmax(0,1fr) minmax(340px,420px) minmax(0,1fr);gap:36px;align-items:start}
.nums{display:grid;gap:16px}.nums div{display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:baseline}.nums b{font-size:26px;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1}.nums span{color:var(--mute);font-size:14px}
.youc{background:linear-gradient(#2b2721,#221f1b);border:1px solid #5d5035;border-radius:18px;padding:18px 20px;display:grid;gap:12px;min-height:196px;align-content:start;box-shadow:0 1px 0 #ffffff12 inset}.youc.hot{border-color:var(--build);box-shadow:0 0 0 1px #e8b04b55,0 0 34px #e8b04b26}.youc .me{display:flex;align-items:center;gap:12px}.youc .me>.av{width:38px;height:38px;border-radius:50%;background:var(--ink);color:#151412;display:grid;place-items:center;font-weight:700;overflow:hidden;flex:none}.av img{width:100%;height:100%;object-fit:cover;display:block}.youc h1{font-size:20px}.youc .qq b{display:block;font-weight:600;line-height:1.35}.youc .qq p{color:var(--mute);font-size:14px;margin-top:4px}.youc .acts{gap:8px}.youc .btn{min-height:36px;padding:0 13px;font-size:14px}.youc .pg{margin-left:auto;color:var(--mute);font-size:14px;display:flex;align-items:center;gap:2px}.youc .pg button{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;font-size:18px}
.upnext{display:grid;gap:10px;align-content:start}.upnext>header{display:flex;justify-content:space-between;align-items:baseline}.upnext [data-next]{display:grid;gap:6px;min-height:140px;align-content:start}
.agentrow,.underrow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px}.agentc{background:linear-gradient(#272420,#1f1d1a);border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:grid;grid-template-columns:58px minmax(0,1fr);gap:2px 12px;align-items:center;min-height:96px;width:100%;transition:border-color 300ms,box-shadow 300ms;box-shadow:0 1px 0 #ffffff0d inset}.agentc .face{grid-row:1/3;display:grid;align-items:center;justify-content:start}.agentc b{font-size:16px;font-weight:620;align-self:end}.agentc .say{color:var(--mute);font-size:13px;align-self:start;line-height:1.35}.agentc.ask{border-color:var(--build);box-shadow:0 0 24px #e8b04b22}.agentc.ask .say{color:var(--build)}.agentc .hs{grid-column:1/-1;display:flex;gap:5px;align-items:center;color:var(--mute);min-height:18px}.agentc .hs small{font-size:13px;margin-left:3px}
.underrow{margin-top:-20px;min-height:216px;align-items:start}.under{display:grid;gap:10px;align-content:start;min-width:0}.slot{border:1.5px dashed #544d44;border-radius:13px;padding:14px;color:var(--mute);background:var(--bg);width:100%;font-size:14px;line-height:1.4}.slot b{color:var(--ink);font-weight:600;display:block}
.job{position:relative;display:grid;gap:5px;background:#26231f;border:1px solid #433d35;border-radius:13px;padding:11px 13px;width:100%;line-height:1.35}.job:before{content:"";position:absolute;left:-1px;top:12px;bottom:12px;width:3px;border-radius:3px;background:var(--ac)}.job.next:before,.job.set:before,.job.done:before{display:none}.job .jt{display:flex;align-items:center;justify-content:space-between;gap:8px}.job .jt b{font-size:13px;font-weight:620;color:var(--mute)}.job .nm{font-weight:580;font-size:14px}.job .st{font-size:13px;color:var(--mute)}.job .st small{display:block;font-size:13px;color:var(--mute)}.job .st .step{display:block;color:var(--ink);opacity:.86}.job .fix small{color:var(--back)}.job .st.ask{color:var(--build)}.job.ask{border-color:var(--build)}.job.back:before{background:var(--back)}.job.back{border-style:dashed}
.track{display:flex;gap:4px}.track i{font-style:normal;font-size:12px;line-height:1;color:#8b847a;padding:4px 6px;border-radius:5px}.track .now{background:#3a342b;color:var(--build);font-weight:600}.check .track .now{color:var(--check)}.track .was{color:var(--ok)}
.job.next{grid-template-columns:44px minmax(0,1fr);padding:8px 11px;gap:8px;border-style:dashed;background:none;align-items:baseline}.job.next .nm{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wallc{background:linear-gradient(#1f1d1a,#1a1917);border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:grid;gap:12px}.wallc h2{white-space:nowrap}.wallc>header{display:flex;justify-content:space-between;align-items:baseline;gap:16px}.wallc [data-wall]{display:flex;flex-wrap:wrap;gap:5px;min-height:34px;border-bottom:1.5px solid #544d44;padding-bottom:5px}.job.set{display:flex;width:auto;min-width:78px;height:34px;padding:0 10px;border-radius:5px;border:1.5px solid var(--ok);background:#1c2b23;color:var(--ok);align-items:center;justify-content:center;gap:6px;font-weight:620;font-size:13px;font-variant-numeric:tabular-nums}.job.set i{width:7px;height:7px;border-radius:50%;background:var(--c)}
.lanes{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;align-items:start}.lane{background:#1b1a17;border:1px solid var(--line);border-radius:16px;padding:12px 10px;min-height:420px;display:grid;gap:10px;align-content:start}.lane>header{display:flex;justify-content:space-between;padding:0 4px;font-weight:600;font-size:14px}.lane>header span{color:var(--mute);font-weight:400;font-variant-numeric:tabular-nums}.lane.hot{border-color:#7a6132;background:#211c12}.lane.hot>header{color:var(--build)}.lane [data-lane]{display:grid;gap:8px}.lane .track{display:none}.lane .job.next{grid-template-columns:1fr;gap:3px}.lane .job.next .nm{white-space:normal}
.bar2{display:flex;justify-content:space-between;align-items:center;gap:16px}.bar2 p{color:var(--mute)}
@media(hover:hover){.agentc:hover,.job:hover{border-color:#7b7264}.slot:hover{border-color:var(--ink)}}
.zoom{display:grid;gap:18px}.zoom .hd{display:flex;gap:16px;align-items:center}.screen{background:#0f0e0d;border:1px solid var(--line);border-radius:12px;padding:16px;font:13px/1.7 ui-monospace,Menlo,monospace;min-height:150px}.screen .ok{color:var(--ok)}.screen .mute{color:#8b847a}
@media(max-width:1180px){.head{grid-template-columns:minmax(0,1fr) minmax(0,1.3fr)}.nums{grid-column:1/-1;grid-row:3;grid-template-columns:repeat(3,1fr)}.upnext{order:2}.youc{order:1;grid-column:1/2;grid-row:1}.upnext{grid-column:2/3;grid-row:1}.agentrow,.underrow{gap:12px}.agentc{grid-template-columns:1fr}.agentc .face{grid-row:auto;justify-content:start}}
@media(max-width:760px){.seen{margin-left:0}.rapp{grid-template-columns:1fr}.rl{grid-template-columns:minmax(0,1fr) auto}.rl .ticks2{grid-column:1/-1;grid-row:2}.rl p{grid-column:1/-1}.head{grid-template-columns:1fr;gap:22px}.youc,.upnext,.nums{grid-column:1;grid-row:auto}.nums{order:3;grid-template-columns:1fr 1fr 1fr}.nums div{grid-template-columns:1fr;gap:4px}.nums b{font-size:21px}.upnext{order:2;padding-left:26px}.tree{gap:22px}.branches{display:grid;gap:14px;padding-left:26px}.branch{display:grid;gap:10px}.agentc{grid-template-columns:58px minmax(0,1fr);min-height:0}.agentc .face{grid-row:1/3}.underrow{min-height:0}.lanes{grid-template-columns:repeat(5,78vw);overflow:auto;margin:0 -18px;padding:0 18px 8px;scroll-snap-type:x mandatory;scrollbar-width:none}.lane{scroll-snap-align:center;min-height:300px}.bar2{flex-wrap:wrap}}
@media(min-width:761px){.branches{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px;min-height:250px;align-items:start}.branch{display:grid;gap:22px;min-width:0}}
@media(prefers-reduced-motion:reduce){.mini *,.mini svg{animation:none!important}}
@media(max-width:760px){.load{bottom:13px;width:10px;height:6px;margin-left:-5px}}

.job[hidden],.slot[hidden],.head[hidden]{display:none}.pg .num{min-width:42px;text-align:center}
div.project{cursor:default}a.btn{text-decoration:none}.stack2{display:grid;gap:10px}.more{color:var(--mute);font-size:13px;text-align:left;white-space:pre-line;line-height:1.7;background:#151412;padding:4px 0}button.more{text-decoration:underline;text-underline-offset:3px;text-decoration-color:#6b655d}.more:empty{display:none}.agentc b small{font-weight:400;color:var(--mute);font-size:13px}.gap{margin-top:14px}.words{background:#0f0e0d;border:1px solid var(--line);border-radius:12px;padding:16px;margin:12px 0 16px;font:13px/1.6 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:all}.hd{display:flex;gap:16px;align-items:center}.fit{justify-self:start}.marks{display:flex;gap:7px;margin-left:auto}.news a{text-decoration-color:#6b655d}.need>svg{color:var(--ok)}a.s{min-height:32px;display:grid;align-items:center}.job.quiet{opacity:.66}.job.wait:before{opacity:.4}.small{font-size:13px}.rest{justify-self:start;position:relative;background:#151412;padding:4px 0}.none{font-size:14px}.hb span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.facts .link{text-align:left}.sec>header .seg,.bar2 .seg{margin-left:auto}
@media(min-width:761px){.branches{grid-template-columns:repeat(var(--n),minmax(0,1fr))}}
.agentc:not(:has(.hs>*)){min-height:88px;align-content:center}.agentc:has(.hs>*){min-height:118px}@media(min-width:761px){.branch .more{margin-left:12px}}.agentc .hs:empty{display:none}
@media(max-width:760px){.agentc:has(.hs>*){min-height:0}.bar2 .seg{margin-left:0}.nums{margin-left:26px}.rest{margin-left:26px}.agentc:not(:has(.hs>*)){min-height:0}}
.mate{grid-template-columns:26px 1fr;gap:12px}.mate .mini i{transform:scale(.62);transform-origin:0 100%;right:-12px}
.pg{white-space:nowrap;flex:none}
.mk{margin-left:auto}.mk .mini i{transform:scale(.62);transform-origin:0 100%}
@media(max-width:760px){.upnext [data-next]{min-height:0}.head{row-gap:22px;grid-auto-rows:auto;align-content:start}}
`;
