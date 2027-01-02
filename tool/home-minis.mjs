// The small characters, and how they walk. Each is made from its app's own mark. One only walks when the board says
// something changed hands, and the words beside it say the same thing. Nothing here can be clicked, and nothing walks
// for someone who asked their computer for less movement.

const NS = 'http://www.w3.org/2000/svg';
const make = (name, set = {}, ...parts) => { const one = document.createElementNS(NS, name); for (const [key, value] of Object.entries(set)) one.setAttribute(key, value); one.append(...parts); return one; };
const box = (name, ...parts) => { const one = document.createElement('span'); one.className = name; one.append(...parts); return one; };

// 16 by 10: # body, o eye, w light, d dark, e eyes that are light, a and b legs that take turns.
export const SPRITES = {
  Claude: ['..############..', '..############..', '..##o######o##..', '..##o######o##..', '################', '################', '..############..', '..############..', '...a.b....a.b...', '...a.b....a.b...'],
  Codex: ['...##########...', '..############..', '..#dddddddddd#..', '###dedddddddd###', '###ddeddddddd###', '..#deddeeeddd#..', '..############..', '...##########...', '....a.b..a.b....', '....a.b..a.b....'],
  Grok: ['.............ww.', '....#######ww...', '...#######ww##..', '..###o##oww###..', '..###o##o#####..', '..####ww######..', '...#ww#######...', '..ww.######.....', 'ww..a.b..a.b....', '....a.b..a.b....'],
  Antigravity: ['......####......', '.....######.....', '....########....', '....#o####o#....', '...##o####o##...', '...##########...', '..#####..#####..', '..####....####..', '.###........###.', '.##..........##.'],
  Copilot: ['...##########...', '..############..', '.##wwww##wwww##.', '.##woow##woow##.', '.##wwww##wwww##.', '..############..', '..##dddddddd##..', '...##########...', '....a.b..a.b....', '....a.b..a.b....'],
  other: ['.......ww.......', '.......##.......', '...##########...', '..############..', '..##oo####oo##..', '..##oo####oo##..', '..############..', '...##########...', '....a.b..a.b....', '....a.b..a.b....'],
};
/** The board's own character: one made of the four of them. 1 Codex, 2 Claude, 3 Grok, 4 Antigravity. */
export const MARK = ['.......ww.......', '.......23.......', '...1122233344...', '..111222333444..', '..111222333444..', '..11oe2233oe44..', '..11oo2233oo44..', '..111222333444..', '...1122233344...', '....12....34....'];
export const TEAM = ['Codex', 'Claude', 'Grok', 'Antigravity'];
// What one holds, in the same squares: m metal, s handle, g glass.
const TOOLS = {
  build: ['.mmmmm', 'mmmmmm', '.mmmmm', '...s..', '...s..', '...s..', '...s..'],
  fix: ['m..m', 'm..m', 'mmmm', '.mm.', '.mm.', '.mm.', '.mm.'],
  check: ['.ggg..', 'g...g.', 'g...g.', 'g...g.', '.ggg..', '....s.', '.....s'],
};
const Z = ['zzzz', '..z.', '.z..', 'zzzz'];
const COLORS = { Claude: 'var(--claude)', Codex: 'var(--codex)', Grok: 'var(--grok)', Antigravity: 'var(--anti)', Copilot: '#8fc7a8', DeepSeek: '#7f9cf5' };
export const color = (app) => (Object.hasOwn(COLORS, app ?? '') ? COLORS[app] : '#b5aea4');
const cells = (rows, want) => rows.map((row, y) => [...row].map((c, x) => (c === want ? `M${x} ${y}h1v1h-1z` : '')).join('')).join('');
const part = (rows, want, fill, name) => make('path', { d: cells(rows, want), fill, ...(name ? { class: name } : {}) });
/** So that they don't all blink at once: the same agent always has the same moment. */
const beat = (seed) => [...String(seed)].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 5300, 7);

/**
 * mood: still, free, quiet (not heard from), chat (at work, but not on the board), build, fix, check, ask, or walk. What it
 * shows is always in words beside it too.
 */
export function mini(app, mood = 'still', size = 40, seed = app) {
  const rows = SPRITES[Object.hasOwn(SPRITES, app ?? '') ? app : 'other'];
  // Behind an eye is the rest of the face, so that it can close and look aside.
  const face = [part(rows, 'w', '#f5f2ec'), part(rows, 'd', '#151412'), part(rows, 'o', app === 'Copilot' ? '#f5f2ec' : 'currentColor'), part(rows, 'e', '#151412'), make('g', { class: 'turn' }, part(rows, 'o', '#151412', 'eye'), part(rows, 'e', '#f5f2ec', 'eye'))];
  const tool = mood === 'free' ? make('g', { class: 'tool', 'shape-rendering': 'auto' }, ...[[12.6, .6, .42], [14.6, -2, .56], [17.2, -5.2, .72]].map(([x, y, by]) => make('g', { transform: `translate(${x} ${y}) scale(${by})` }, part(Z, 'z', '#b9b2a6')))) : Object.hasOwn(TOOLS, mood) ? make('g', { class: 'tool', transform: 'translate(14.5 2)' }, make('g', {}, part(TOOLS[mood], 'm', '#cfc8bd'), part(TOOLS[mood], 's', '#a9784a'), part(TOOLS[mood], 'g', 'var(--check)'))) : null;
  const one = box(`mini m-${mood}${app === 'Antigravity' ? ' is-Antigravity' : ''}`, make('svg', { viewBox: '0 0 16 10.4', 'shape-rendering': 'crispEdges' }, make('g', { class: 'body' }, part(rows, 'a', 'currentColor', 'la'), part(rows, 'b', 'currentColor', 'lb'), part(rows, '#', 'currentColor'), ...face), ...(tool ? [tool] : [])), document.createElement('i'));
  one.style.setProperty('--s', `${size}px`);
  one.style.setProperty('--ac', color(app));
  one.style.setProperty('--d', `-${beat(seed)}ms`);
  one.setAttribute('aria-hidden', 'true');
  return one;
}

// --- Where they walk ---

const LINE = 20; // the line between you and the agents runs this far above their boxes
const SIDE = 10; // and on a phone it runs down the left, this far in
/**
 * The way from one to another, as corners: along the lines and through the gaps, never over what someone reads.
 * `from` and `to` are boxes { l, r, t } with the place of the character in it, x. For the wall, `to` is { t, x }.
 */
export function wayOf(kind, from, to, { thin = false, width = Infinity } = {}) {
  if (kind === 'wall') {
    const gap = from.r + SIDE < width ? from.r + 9 : from.l - 9;
    return thin ? [[SIDE, from.t + 34], [SIDE, to.t], [to.x, to.t]] : [[from.x, from.t], [gap, from.t], [gap, to.t], [to.x, to.t]];
  }
  if (from.t === to.t && from.l === to.l) return [[from.x, from.t], [Math.abs(to.x - from.x) > 40 ? to.x : Math.min(from.x + 90, from.r - 16), from.t]]; // two sessions in one box
  if (thin) return [[SIDE, from.t + 34], [SIDE, to.t + 34]];
  const line = Math.min(from.t, to.t) - LINE;
  return [[from.x, from.t], [from.x, line], [to.x, line], [to.x, to.t]];
}

// --- Who walks when ---

const AT_ONCE = 3; // the rest of it just moves to its new place
const LINED_UP = 3;
const APART = 900;
const OLD = 9_000; // a walk that couldn't start by now would show the past
const LONGEST = 4_000; // one way, however far it is
const PACE = { check: 190, back: 125, wall: 190, home: 300 }; // in dots a second: what came back goes a little slower
const FIRST = { back: 0, wall: 1, check: 2 };
/** Of all that happened at once, what is worth a walk, the most important first. */
export const worth = (moves, room, can = () => true) => moves.filter((move) => move.walk && can(move.walk)).sort((a, b) => FIRST[a.walk.kind] - FIRST[b.walk.kind]).slice(0, Math.max(0, room));

/**
 * The stage they walk on. `look` says what is on the page now: layer(), box(key, label), wall(id), job(id), mini(key,
 * label), known(key), calm(). `changed` is called when what an agent's box says about a walk changed.
 */
export function stage(look, changed) {
  const going = new Map(); // who is on the way, by session: the walk
  let line = [];
  const left = new Map(); // when someone of each app last set off: two at once would be on top of each other
  let era = 0;
  let later = null;
  const hold = (id, how) => { const one = look.job(id); if (!one) return; if (how) one.dataset.held = how; else delete one.dataset.held; };
  /** What was carried is there now, unless someone else carries the same task on already. */
  const lay = (walk) => { if (![...line, ...going.values()].some((one) => one !== walk && one.id === walk.id)) hold(walk.id); };
  const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
  const hop = (key, label) => look.mini(key, label)?.animate([{ transform: 'none' }, { transform: 'translateY(-6px)', offset: .4 }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.3,.7,.4,1)' });
  const next = () => {
    line = line.filter((walk) => { return Date.now() - walk.since <= OLD || void lay(walk); });
    while (going.size < AT_ONCE) {
      const at = line.findIndex((walk) => !going.has(walk.from.label) && Date.now() - (left.get(walk.from.key) ?? 0) > APART);
      if (at < 0) { if (line.length) later ??= setTimeout(() => { later = null; next(); }, APART); return; }
      const [walk] = line.splice(at, 1);
      going.set(walk.from.label, walk);
      left.set(walk.from.key, Date.now());
      go(walk, era).catch(() => {}).finally(() => { lay(walk); if (going.get(walk.from.label) === walk) going.delete(walk.from.label); changed(); next(); });
    }
  };
  async function go(walk, mine) {
    const on = () => mine === era;
    const thin = look.thin();
    const where = () => {
      const from = look.box(walk.from.key, walk.from.label);
      const to = walk.kind === 'wall' ? look.wall(walk.id) : look.box(walk.to.key, walk.to.label);
      return from && to && wayOf(walk.kind, from, to, { thin, width: look.width() });
    };
    let way = where();
    const layer = look.layer();
    if (!way || !layer) return;
    changed();
    const size = thin ? 19 : 28;
    const load = document.createElement('b');
    load.className = `load ${walk.kind}`;
    load.style.setProperty('--c', color(walk.made?.app));
    const one = box('walker', mini(walk.from.app, 'walk', size, walk.from.label), load);
    layer.append(one);
    const note = walk.why && !thin && way.length === 4 && Math.abs(way[2][0] - way[1][0]) > 120 ? box('why', walk.why) : null;
    if (note) {
      Object.assign(note.style, { top: `${way[1][1] + 2}px`, maxWidth: `${Math.min(520, look.width())}px` });
      layer.append(note);
      const wide = note.offsetWidth;
      note.style.left = `${Math.max(0, Math.min(look.width() - wide, (way[1][0] + way[2][0] - wide) / 2))}px`;
    }
    const at = ([x, y]) => `translate(${x}px,${y}px)`;
    const along = async (home, normal) => {
      const points = () => (home ? [...way].reverse() : way);
      const all = points().slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points()[i][0], y - points()[i][1]), 0);
      const pace = Math.max(normal, all / LONGEST * 1000);
      for (let i = 1; i < way.length && on(); i++) {
        for (let done = 0, again = true; again && on();) {
          const [a, b] = [points()[i - 1], points()[i]];
          const start = a.map((n, k) => n + (b[k] - n) * done);
          const far = Math.hypot(b[0] - start[0], b[1] - start[1]);
          again = false;
          if (far < 1) break;
          if (Math.abs(a[0] - b[0]) > 1) one.dataset.to = b[0] > a[0] ? 'right' : 'left';
          one.style.transform = at(b);
          const going = one.animate([{ transform: at(start) }, { transform: at(b) }], { duration: far / pace * 1000 });
          // The page changed under someone who is on the way: they go on from the same point of it, where it is now.
          walk.moved = () => { const now = where(); if (!now || now.length !== way.length || String(now) === String(way)) return; way = now; done += (1 - done) * (going.effect.getComputedTiming().progress ?? 1); again = true; going.finish(); };
          await going.finished;
        }
      }
    };
    try {
      await along(false, PACE[walk.kind]);
      if (!on()) return;
      load.remove();
      lay(walk);
      if (walk.kind === 'wall') { look.job(walk.id)?.animate([{ transform: 'translateY(-7px)', opacity: 0 }, { transform: 'none', opacity: 1, offset: .6 }, { transform: 'translateY(-1px)', offset: .8 }, { transform: 'none' }], { duration: 300, easing: 'ease-in' }); hop(walk.made?.key, walk.made?.label); }
      await wait(380);
      await along(true, PACE.home);
    } finally {
      one.remove();
      if (note) setTimeout(() => note.remove(), on() ? 1_600 : 0);
    }
  }
  return {
    /** Takes what will be walked out of what happened, and gives back the rest. What is carried isn't there yet. */
    take(moves) {
      if (look.calm() || document.hidden) return moves;
      const mine = worth(moves, AT_ONCE + LINED_UP - going.size - line.length, (walk) => look.known(walk.from.key) && (walk.kind === 'wall' || look.known(walk.to.key)));
      for (const { id, walk } of mine) line.push({ ...walk, id, since: Date.now() });
      return moves.filter((move) => !mine.includes(move));
    },
    /** Once everything is in its new place. */
    start() { for (const walk of line) hold(walk.id, walk.kind === 'wall' ? 'brick' : 'card'); next(); },
    carried: (id) => line.some((walk) => walk.id === id) || [...going.values()].some((walk) => walk.id === id),
    out: (label) => going.get(label) ?? null,
    of: (key) => [...going.values()].filter((walk) => walk.from.key === key),
    /** The page changed: whoever is on the way goes along with it. */
    moved() { for (const walk of going.values()) walk.moved?.(); },
    stop() { era += 1; for (const walk of [...line, ...going.values()]) hold(walk.id); line = []; going.clear(); look.layer()?.replaceChildren(); changed(); },
  };
}
