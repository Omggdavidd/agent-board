// A cover for a project: a small scene drawn from the same squares as the characters. Which one it is comes from the
// project's own name, so it is always the same. Lights on when someone is at work there, night when nobody is.

const PAPER = [21, 20, 18];
const hex = (text) => [1, 3, 5].map((at) => parseInt(text.slice(at, at + 2), 16));
const mix = (a, b, by) => a.map((one, i) => Math.round(one + (b[i] - one) * by));
/** The same numbers every time for the same name. */
export function dice(name) {
  let h = 2166136261;
  for (const c of String(name)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// sky from the top down (the top stays dark: the name is written there), then what is far, what is near, and the ground.
const LANDS = [
  { kind: 'hills', sky: ['#2a1f3d', '#4a2c4f', '#84405a', '#c9655a', '#f0a25e'], far: '#6a3450', near: '#3a2238', ground: '#241826', glow: '#ffd08a' },
  { kind: 'city', sky: ['#141c33', '#1f2d52', '#35487a', '#6a6f9f', '#d99a8a'], far: '#2b3763', near: '#171f3d', ground: '#10162b', glow: '#ffc76b' },
  { kind: 'sea', sky: ['#0e2a33', '#15424c', '#22646a', '#4c9487', '#e7bf7c'], far: '#1c5058', near: '#123a44', ground: '#0c2830', glow: '#ffe2a0' },
  { kind: 'forest', sky: ['#14261d', '#1f3b2b', '#35593c', '#6a8450', '#d3bb6a'], far: '#274a34', near: '#152c20', ground: '#0e1f17', glow: '#ffe08f' },
  { kind: 'desert', sky: ['#33201f', '#5a3029', '#8e4a33', '#c97845', '#f2b566'], far: '#8a4a32', near: '#5c2f26', ground: '#3a1f1b', glow: '#ffdf9c' },
  { kind: 'peaks', sky: ['#1b2230', '#2b3750', '#46597a', '#7b8fab', '#e3c9b0'], far: '#54688a', near: '#2b384f', ground: '#1a2231', glow: '#fff0d0' },
  { kind: 'hills', sky: ['#1a2b2c', '#26433f', '#3f6a55', '#86a162', '#ecd58a'], far: '#3a6147', near: '#21402f', ground: '#162b21', glow: '#fff0b0' },
  { kind: 'city', sky: ['#2b1a2c', '#472540', '#7a3a4e', '#b85f4f', '#efab63'], far: '#5a2f48', near: '#2c1a30', ground: '#1e1222', glow: '#ffd37e' },
  { kind: 'sea', sky: ['#22204a', '#39326b', '#64508f', '#b0769b', '#f3b392'], far: '#4a4583', near: '#2c2a5c', ground: '#1e1d42', glow: '#ffdcb4' },
  { kind: 'forest', sky: ['#2b1d1a', '#4b2b22', '#7f4328', '#bd6f35', '#edb765'], far: '#6b3825', near: '#3a2119', ground: '#261611', glow: '#ffe09a' },
  { kind: 'desert', sky: ['#1d1f3f', '#353064', '#68477f', '#b56783', '#f2a77c'], far: '#6b4278', near: '#3e2b57', ground: '#271d3b', glow: '#ffd9a6' },
  { kind: 'peaks', sky: ['#2c1e30', '#4a2f4a', '#7d4b62', '#bb7872', '#f2c08d'], far: '#7a5570', near: '#412f48', ground: '#2a1f31', glow: '#ffe6bd' },
];
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

/** Which land each of these gets: its own, or the next free one, so that no two look alike while there are enough of them. */
export function lands(names) {
  const had = new Map();
  for (const name of [...names].sort()) {
    const own = Math.floor(dice(name)() * LANDS.length);
    const all = LANDS.map((_, i) => (own + i) % LANDS.length);
    const times = (land) => [...had.values()].filter((one) => one === land).length;
    had.set(name, all.reduce((best, land) => (times(land) < times(best) ? land : best)));
  }
  return had;
}

/** The colors of every square, as rows of [r, g, b]. Apart from drawing it, so that it can be looked at without a screen. */
export function squares(name, { width = 84, height = 52, lit = false, land: own } = {}) {
  const roll = dice(name);
  const sparks = dice(`${name} at night`); // apart, so that day and night show the same place
  const first = Math.floor(roll() * LANDS.length);
  const land = LANDS[own ?? first];
  // At night all of it is the same place, with most of the light gone.
  const shade = (text, by = 0.42) => (lit ? hex(text) : mix(hex(text), PAPER, by));
  const sky = land.sky.map((one, i) => shade(one, 0.34 + i * 0.06));
  const grid = Array.from({ length: height }, () => new Array(width));
  const ground = height - 6;
  const low = ground - 2;
  for (let y = 0; y < height; y += 1) {
    const at = Math.min(0.999, (y / low) ** 1.35) * (sky.length - 1);
    for (let x = 0; x < width; x += 1) grid[y][x] = sky[Math.min(sky.length - 1, Math.floor(at) + (at % 1 > (BAYER[y % 4][x % 4] + 0.5) / 16 ? 1 : 0))];
  }
  const put = (x, y, color) => { if (x >= 0 && y >= 0 && x < width && y < height) grid[y][x] = color; };
  const from = (x, top, color) => { for (let y = Math.round(top); y < height; y += 1) put(x, y, color); };
  const glow = lit ? hex(land.glow) : mix(hex(land.glow), PAPER, 0.35);

  if (!lit) for (let i = 0; i < width * 0.5; i += 1) {
    const [x, y, shine] = [Math.floor(sparks() * width), Math.floor(sparks() ** 1.6 * low * 0.8), sparks()];
    put(x, y, mix(glow, sky[0], y < low * 0.5 ? 0.72 + shine * 0.2 : 0.3 + shine * 0.5)); // faint where the name is
  }
  // The sun low over the land, or the moon. Never in the first half: the name is there.
  const [big, along, up] = [roll(), roll(), roll()];
  const size = lit ? 5 + Math.floor(big * 2) : 3;
  const [sx, sy] = [Math.floor(width * (0.62 + along * 0.24)), lit ? low - 12 - Math.floor(up * 6) : Math.floor(low * 0.5)];
  for (let y = -size; y <= size; y += 1) for (let x = -size; x <= size; x += 1) if (x * x + y * y <= size * size + 1 && (lit || (x - 2) ** 2 + (y + 1) ** 2 > size * size)) put(sx + x, sy + y, glow);

  const far = shade(land.far);
  const near = shade(land.near);
  const wave = (top, tall, long) => { const [a, b, c] = [roll() * 6.3, roll() * 6.3, 0.6 + roll() * 0.8]; return (x) => top - tall * (0.5 + 0.35 * Math.sin(x / long + a) + 0.25 * Math.sin(x / (long * 0.43) * c + b)); };
  const light = (x, y) => put(x, y, glow);
  if (land.kind === 'hills' || land.kind === 'desert') {
    const [back, front] = [wave(low - 4, 12, 15), wave(low + 1, 8, 11)];
    for (let x = 0; x < width; x += 1) { from(x, back(x), far); from(x, front(x), near); }
    for (let i = 0; i < 5; i += 1) {
      const x = Math.floor(roll() * width);
      const top = Math.round(front(x));
      if (land.kind === 'desert') { for (let y = 1; y < 7; y += 1) put(x, top - y, near); put(x - 2, top - 4, near); put(x - 1, top - 3, near); put(x - 2, top - 3, near); put(x + 1, top - 4, near); put(x + 2, top - 4, near); put(x + 2, top - 5, near); } else { put(x, top - 1, near); for (const [dx, dy] of [[-1, 2], [0, 2], [1, 2], [-1, 3], [0, 3], [1, 3], [0, 4]]) put(x + dx, top - dy, near); }
    }
  }
  if (land.kind === 'peaks') {
    const tops = Array.from({ length: 5 }, (_, i) => [Math.floor((i + roll() * 0.8) * width / 4.4), 12 + roll() * 12]);
    const at = (x) => Math.max(...tops.map(([px, tall]) => tall - Math.abs(x - px) * 0.95));
    const snow = lit ? [238, 232, 226] : mix([238, 232, 226], PAPER, 0.55);
    for (let x = 0; x < width; x += 1) { const top = low - Math.max(2, at(x)); from(x, top, far); const [, tall] = tops.reduce((a, b) => (b[1] - Math.abs(x - b[0]) * 0.95 > a[1] - Math.abs(x - a[0]) * 0.95 ? b : a)); for (let y = Math.round(top); y < low - tall + 5 + (x % 3); y += 1) put(x, y, snow); }
    const front = wave(low + 1, 7, 9);
    for (let x = 0; x < width; x += 1) from(x, front(x), near);
  }
  if (land.kind === 'city') {
    for (const [color, most, lights] of [[far, 22, lit ? 0.1 : 0.03], [near, 15, lit ? 0.34 : 0.07]]) {
      for (let x = -2; x < width;) {
        const wide = 5 + Math.floor(roll() * 7);
        const top = low - 4 - Math.floor(roll() * most);
        for (let i = 0; i < wide; i += 1) from(x + i, top, color);
        if (roll() > 0.6) for (let y = 1; y < 4; y += 1) put(x + Math.floor(wide / 2), top - y, color);
        for (let y = top + 2; y < low + 1; y += 3) for (let i = 1; i < wide - 1; i += 2) if (roll() < lights) light(x + i, y);
        x += wide + (roll() > 0.7 ? 1 : 0);
      }
    }
  }
  if (land.kind === 'forest') {
    for (const [color, tall, step] of [[far, 19, 5], [near, 13, 7]]) {
      for (let x = Math.floor(roll() * 4) - 2; x < width + 4; x += step - 1 + Math.floor(roll() * 4)) {
        const high = tall - roll() * 7;
        for (let y = 0; y < high; y += 1) { const half = Math.floor((y % 4) * 0.55 + y * 0.26); for (let i = -half; i <= half; i += 1) put(x + i, Math.round(low + 2 - high + y), color); }
      }
      for (let x = 0; x < width; x += 1) from(x, low + 1, color);
    }
    if (lit) for (let i = 0; i < 9; i += 1) light(Math.floor(roll() * width), low - Math.floor(roll() * 14));
  }
  if (land.kind === 'sea') {
    const water = low - 11;
    for (let y = water; y < height; y += 1) for (let x = 0; x < width; x += 1) put(x, y, mix(far, near, Math.min(1, (y - water) / 9)));
    for (let y = water + 1; y < ground; y += 2) { const wide = 2 + Math.floor((y - water) * 0.5); for (let i = -wide; i <= wide; i += 1) if (roll() > 0.35) put(sx + i, y, mix(glow, far, lit ? 0.15 : 0.5)); }
    const island = Math.floor(width * (0.1 + roll() * 0.25));
    for (let i = -11; i <= 11; i += 1) for (let y = 0; y < 4 - Math.abs(i) * 0.33; y += 1) put(island + i, water - y, near);
    for (let y = 3; y < 12; y += 1) for (let i = -1; i <= 1; i += 1) put(island + i, water - y, y % 4 < 2 ? shade('#e9e2d6') : shade('#c9655a')); // a lighthouse
    for (let i = -1; i <= 1; i += 1) light(island + i, water - 12);
    put(island, water - 13, near);
  }
  const earth = shade(land.ground, 0.3);
  for (let x = 0; x < width; x += 1) { from(x, ground, earth); if (roll() > 0.55) put(x, ground, mix(earth, glow, lit ? 0.22 : 0.08)); }
  return grid;
}

/** The same, as a picture to put on the page. The words beside it say what it means. */
export function scene(name, how = {}) {
  const grid = squares(name, how);
  const canvas = document.createElement('canvas');
  canvas.width = grid[0].length;
  canvas.height = grid.length;
  canvas.setAttribute('aria-hidden', 'true');
  const draw = canvas.getContext('2d');
  const data = draw.createImageData(canvas.width, canvas.height);
  grid.flat().forEach((color, i) => data.data.set([...color, 255], i * 4));
  draw.putImageData(data, 0, 0);
  return canvas;
}
