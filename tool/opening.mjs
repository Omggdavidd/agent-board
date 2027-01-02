// The opening. The agents walk in, each becomes a part of the board's own character, and its light goes on. It
// plays over the page while that loads, so nobody waits for it, and a click or any key ends it. Nothing here knows about
// a project: in the Mac app it runs before there is one.
import { MARK, SPRITES, TEAM, color } from './home-minis.mjs';

const WALK = 640;
const FLY = 800; // the squares leave
const LIGHT = 1_360;
const WORDS = 1_120;
const MAKER = 1_220;
const END = 2_100;
const CALM = 1_100; // the same for someone who asked for less movement: it stands still
const LATEST = 6_000; // whatever goes wrong, it is gone by then
const LAMP = [232, 176, 75];

const out = (t) => 1 - (1 - t) ** 3;
const both = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const part = (now, from, long) => Math.min(1, Math.max(0, (now - from) / long));
const cells = (rows, want) => rows.flatMap((row, y) => [...row].flatMap((c, x) => (want.includes(c) ? [{ x, y, c }] : [])));
const rgb = (text) => { const named = /^var\((.+)\)$/.exec(text); const value = named ? getComputedStyle(document.documentElement).getPropertyValue(named[1]).trim() : text; return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)); };
const mix = (a, b, by) => `rgb(${a.map((one, i) => Math.round(one + (b[i] - one) * by)).join(' ')})`;

export const OPENING_CSS = `#opening{position:fixed;inset:0;z-index:50;background:#151412;color:#eeebe6;cursor:default;animation:past 0s ${LATEST + 2_000}ms forwards}
#opening canvas{position:absolute;inset:0;width:100%;height:100%}#opening p{position:absolute;left:0;right:0;margin:0;text-align:center;opacity:0;transform:translateY(8px)}
#opening .mark{top:calc(50% + var(--under));font-size:clamp(34px,4.4vw,56px);line-height:1.2;font-weight:650;letter-spacing:-.03em}#opening .maker{bottom:calc(44px + env(safe-area-inset-bottom));font-size:17px;line-height:1.5;color:#a8a29a}#opening .maker b{display:block;font-weight:600;color:#eeebe6}
#opening p.in{opacity:1;transform:none;transition:opacity 420ms cubic-bezier(.23,1,.32,1),transform 420ms cubic-bezier(.23,1,.32,1)}#opening.leave{opacity:0;transition:opacity 300ms ease-out;pointer-events:none}#opening.leave.fast{transition-duration:150ms}
[data-app] #opening{display:none}@keyframes past{to{visibility:hidden}}@media(prefers-reduced-motion:reduce){#opening p{transform:none}#opening p.in{transition:opacity 200ms linear}}`;

/** Plays it in `place`. `ready` is a promise: what it covers can be seen. `leave(fast)` takes it away. */
export function play(place, { ready = Promise.resolve(), leave }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  const say = (name, ...words) => { const one = document.createElement('p'); one.className = name; one.append(...words); return one; };
  const who = document.createElement('b');
  who.textContent = 'Design by David Amaefula';
  const mark = say('mark', 'Agent Board');
  const maker = say('maker', who, '@omggdavidd');
  canvas.setAttribute('aria-hidden', 'true');
  place.replaceChildren(canvas, mark, maker);

  const draw = canvas.getContext('2d');
  const sharp = Math.min(2, devicePixelRatio || 1);
  const [width, height] = [innerWidth, innerHeight];
  canvas.width = width * sharp;
  canvas.height = height * sharp;
  draw.scale(sharp, sharp);
  const small = Math.max(3, Math.min(7, Math.floor(Math.min(width / 130, height / 90))));
  const big = small * 2;
  const center = Math.round(width / 2);
  const floor = Math.round(height / 2) + big * 2; // where all of them stand
  const gap = small * 20;
  place.style.setProperty('--under', `${big * 2 + 26}px`);
  const at = (one) => ({ x: center + (one.x - 8) * big, y: floor - (10 - one.y) * big });

  // Where each square starts, in the agents' own shapes, and the place it has in the part that agent becomes.
  const own = TEAM.map((app) => rgb(color(app)));
  const board = cells(MARK, '1234').map((one) => ({ ...at(one), of: Number(one.c) - 1 }));
  const starts = (app, i, want) => { const left = Math.round(center + (i - 1.5) * gap - 8 * small); return cells(SPRITES[app], want).map((one) => ({ c: one.c, side: i < 2 ? -1 : 1, x: left + one.x * small, y: floor - (10 - one.y) * small })); };
  const squares = TEAM.flatMap((app, i) => {
    const there = board.filter((one) => one.of === i);
    return starts(app, i, '#abwd').map((one, n, all) => { const to = there[Math.floor((n / all.length) * there.length)]; return { ...one, from: one.c === 'w' ? [245, 242, 236] : one.c === 'd' ? [58, 54, 49] : own[i], to: own[i], tx: to.x, ty: to.y, late: ((n * 37) % 100) * 1.7 }; });
  });
  const eyes = TEAM.flatMap((app, i) => starts(app, i, 'o'));

  const square = (x, y, size, fill) => { draw.fillStyle = fill; draw.fillRect(x, y, size, size); };
  const lamp = (on) => {
    if (on <= 0) return;
    const [x, y] = [center, floor - 9.6 * big];
    const wide = big * 15;
    const light = draw.createRadialGradient(x, y, 2, x, y, wide);
    light.addColorStop(0, `rgb(${LAMP.join(' ')} / ${0.42 * on})`);
    light.addColorStop(1, `rgb(${LAMP.join(' ')} / 0)`);
    draw.fillStyle = light;
    draw.fillRect(x - wide, y - wide, wide * 2, wide * 2);
  };
  const face = (shut) => { for (const one of cells(MARK, 'oe')) { const { x, y } = at(one); square(x, y, big, shut ? mix(own[one.x < 5 ? 0 : one.x < 8 ? 1 : one.x < 11 ? 2 : 3], [21, 20, 18], one.y === 6 ? 0.55 : 0) : one.c === 'e' ? 'rgb(245 242 236)' : 'rgb(21 20 18)'); } };
  const top = (by) => { for (const one of cells(MARK, 'w')) { const { x, y } = at(one); square(x, y, big, mix([96, 84, 62], LAMP, by)); } };
  const whole = () => { for (const one of board) square(one.x, one.y, big, mix(own[one.of], own[one.of], 0)); };
  function frame(now) {
    draw.clearRect(0, 0, width, height);
    if (now >= LIGHT || calm) {
      const on = calm ? 1 : part(now, LIGHT, 90);
      lamp(on * (1 - 0.35 * part(now, LIGHT + 90, 500)));
      whole();
      top(on);
      face(!calm && now > 1_700 && now < 1_800);
      return;
    }
    const walked = out(part(now, 0, WALK));
    const away = (1 - walked) * Math.min(420, width * 0.42);
    draw.globalAlpha = part(now, 0, 180);
    const step = now < WALK ? Math.floor(now / 90) % 2 : 2;
    const hop = Math.sin(Math.PI * part(now, WALK, 150)) * small * 2;
    for (const one of squares) {
      const fly = both(part(now, FLY + one.late, 380));
      const x = one.x + one.side * away;
      const y = one.y - hop - (one.c === (step ? 'a' : 'b') && step < 2 ? small : 0);
      const size = small + (big - small) * fly;
      // A little up on the way over, so that they gather instead of sliding.
      square(x + (one.tx - x) * fly, y + (one.ty - y) * fly - Math.sin(Math.PI * fly) * big * 3.5, size + (fly > 0.98 ? 0 : 0.4), mix(one.from, one.to, fly));
    }
    if (now < FLY) for (const one of eyes) square(one.x + one.side * away, one.y - hop, small, 'rgb(21 20 18)');
    draw.globalAlpha = 1;
  }

  return new Promise((done) => {
    let began = null;
    let over = false;
    let asked = 0;
    const words = () => { mark.classList.add('in'); maker.classList.add('in'); };
    const stop = async (fast) => {
      if (over) return;
      over = true;
      clearTimeout(limit);
      removeEventListener('keydown', skip);
      await Promise.race([ready, new Promise((next) => { setTimeout(next, LATEST); })]);
      cancelAnimationFrame(asked);
      await leave(fast);
      done();
    };
    const skip = (event) => { if (event.type !== 'keydown' || !(event.metaKey || event.ctrlKey || event.altKey)) { event.preventDefault(); void stop(true); } };
    const limit = setTimeout(() => stop(true), END + 900); // the pictures stop coming when nobody can see them
    const turn = (time) => {
      began ??= time;
      const now = time - began;
      frame(now);
      if (calm) words();
      if (now > WORDS) mark.classList.add('in');
      if (now > MAKER) maker.classList.add('in');
      if (now > (calm ? CALM : END)) void stop(false);
      asked = requestAnimationFrame(turn);
    };
    addEventListener('keydown', skip);
    place.addEventListener('pointerdown', skip);
    if (document.hidden) void stop(true);
    else asked = requestAnimationFrame(turn);
  });
}
