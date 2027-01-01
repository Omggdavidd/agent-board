// The pictures of an app: where they are kept, how much two of them differ, and the page that puts them next to each
// other. They stay in this clone's own folder in .git and never go on the board: a picture can show anything.
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { BoardError } from './git.mjs';
import { clean } from './rules.mjs';

const WEEK = 7 * 86_400_000;
const FOLDER = /^(\d{13})-[0-9a-f]{6}$/;
const PICTURE = /^[a-z0-9][a-z0-9-]{0,80}\.png$/;
const ALIKE = 12; // of 255, in one color: less is how a browser draws the same thing twice
const home = (log) => path.join(log.local, 'shots');

/** Removes pictures older than a week. */
export function sweepPictures(log) {
  try {
    for (const name of readdirSync(home(log))) if (Date.now() - Number(FOLDER.exec(name)?.[1] ?? NaN) > WEEK) rmSync(path.join(home(log), name), { recursive: true, force: true });
  } catch { /* none kept, or another process is clearing them */ }
}

/** A new folder for what is taken now. */
export function newFolder(log) {
  sweepPictures(log);
  const dir = path.join(home(log), `${Date.now()}-${randomBytes(3).toString('hex')}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EROFS'].includes(error.code)) throw error;
    throw new BoardError(`Pictures are kept in ${home(log)}, and this may not write there. If you are an agent in a sandbox, ask to run this same command outside it.`);
  }
  return dir;
}

/** What `shots` took, by the commit it is of, for the page: the newest for each. The files can hold anything, so each is read with care. */
export function picturesOf(log) {
  const found = new Map();
  let names = [];
  try { names = readdirSync(home(log)).filter((name) => Date.now() - Number(FOLDER.exec(name)?.[1] ?? NaN) < WEEK).sort(); } catch { /* none yet */ }
  for (const name of names) {
    try {
      const { commit, rows } = JSON.parse(readFileSync(path.join(home(log), name, 'shots.json'), 'utf8'));
      if (!/^[0-9a-f]{40,64}$/.test(commit)) continue;
      const file = (one) => (typeof one === 'string' && PICTURE.test(one) ? `shots/${name}/${one}` : null);
      found.set(commit, { at: Number(FOLDER.exec(name)[1]), rows: rows.slice(0, 60).map((one) => ({ name: clean(one.name, 60), width: Number(one.width) || 0, changed: Number.isFinite(one.changed) ? one.changed : null, before: file(one.before), after: file(one.after), why: one.why ? clean(one.why, 1_500) : null, sideways: Number(one.sideways) || null, ...(Number(one.small) ? { small: Number(one.small) } : {}), ...(one.lined === true ? { lined: true } : {}), ...(one.asBefore === true ? { asBefore: true } : {}) })) });
    } catch { /* looks that weren't compared have no such file, and one that is broken shows nothing */ }
  }
  return found;
}

/** One picture for the page on this computer, by its address, or null. */
export function pictureAt(log, address) {
  const [, folder, file] = /^\/shots\/([^/]+)\/([^/]+)$/.exec(address) ?? [];
  if (!folder || !FOLDER.test(folder) || !PICTURE.test(file)) return null;
  const at = path.join(home(log), folder, file);
  try {
    return lstatSync(at).isFile() ? [200, 'image/png', readFileSync(at)] : null;
  } catch {
    return null;
  }
}

/** A picture as Chrome writes it: { width, height, step, data }, one byte for each color. */
export function readPng(png) {
  if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  const parts = [];
  let head;
  for (let at = 8; at < png.length; ) {
    const size = png.readUInt32BE(at);
    const kind = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (kind === 'IHDR') head = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], woven: body[12] };
    if (kind === 'IDAT') parts.push(body);
    at += size + 12;
  }
  const step = { 2: 3, 6: 4 }[head?.color];
  if (!step || head.depth !== 8 || head.woven) throw new Error('a PNG of another kind');
  const { width, height } = head;
  const raw = inflateSync(Buffer.concat(parts));
  const row = width * step;
  const data = Buffer.alloc(row * height);
  // Each line is written as what differs from the pixel to its left, the one above, or both.
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (row + 1)];
    const from = y * (row + 1) + 1;
    const to = y * row;
    for (let x = 0; x < row; x += 1) {
      const left = x >= step ? data[to + x - step] : 0;
      const up = y ? data[to + x - row] : 0;
      let more = 0;
      if (filter === 1) more = left;
      else if (filter === 2) more = up;
      else if (filter === 3) more = (left + up) >> 1;
      else if (filter === 4) {
        const corner = x >= step && y ? data[to + x - row - step] : 0;
        const [a, b, c] = [Math.abs(up - corner), Math.abs(left - corner), Math.abs(left + up - 2 * corner)];
        more = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      data[to + x] = raw[from + x] + more;
    }
  }
  return { width, height, step, data };
}

/** How much of two pictures differs, as a part of the larger one: 0 is the same, 1 is all of it. */
export function difference(before, after) {
  if (before.equals(after)) return 0;
  const [a, b] = [readPng(before), readPng(after)];
  const [width, height] = [Math.max(a.width, b.width), Math.max(a.height, b.height)];
  const [both, tall] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
  let other = width * height - both * tall; // what only one of them has
  for (let y = 0; y < tall; y += 1) {
    for (let x = 0; x < both; x += 1) {
      const [i, j] = [(y * a.width + x) * a.step, (y * b.width + x) * b.step];
      if (Math.abs(a.data[i] - b.data[j]) > ALIKE || Math.abs(a.data[i + 1] - b.data[j + 1]) > ALIKE || Math.abs(a.data[i + 2] - b.data[j + 2]) > ALIKE) other += 1;
    }
  }
  return other / (width * height);
}

/** How much changed, in words. */
export const howMuch = (changed) => (changed === null ? 'only one picture' : changed === 0 ? 'looks the same' : changed < 0.001 ? 'less than 0.1% changed' : `${(changed * 100).toFixed(1)}% changed`);

/** What is wrong with how wide a page is, or null. */
export const widthOf = ({ sideways, small, lined }) => (small && lined ? `Its viewport line makes a phone lay it out ${small} wide${small > 600 ? ', very small' : ''}` : small ? `It has no <meta name="viewport" content="width=device-width"> in its head, so a phone shows it as a page ${small} wide, very small` : sideways ? `The page is ${sideways} wide there, so it scrolls sideways` : null);

/** What someone should know about one picture besides that. */
export const troublesOf = (one) => [one.why, widthOf(one) && `${widthOf(one)}${one.asBefore ? ', as it did before' : ''}`, one.cut && 'Only the top of this long page is in the picture'].filter(Boolean);

const wrong = (one) => !!one.why || (!!widthOf(one) && !one.asBefore);
/** Whether there is nothing to look at: no change, and no trouble that wasn't there before. */
export const isSame = (one) => one.changed === 0 && !wrong(one);
/** First what has a problem or is new, then what changed the most. */
export const byChange = (a, b) => wrong(b) - wrong(a) || (b.changed ?? 2) - (a.changed ?? 2);

const escaped = (text) => clean(text, 2_000).replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** One file that needs nothing else, and can load nothing. `rows` are sorted; each has its pictures as bytes. */
export function pageOf({ title, before, after, rows, notes = [] }) {
  const image = (png, says) => `<img src="data:image/png;base64,${png.toString('base64')}" alt="${escaped(says)}">`;
  const side = (label, png, says) => `<figure><figcaption>${label}</figcaption>${png ? image(png, says) : '<p class="none">No picture</p>'}</figure>`;
  const facts = (one) => troublesOf(one).map((text) => `<p class="warn">${escaped(text)}</p>`).join('');
  const sections = rows.map((one) => {
    const head = `<b>${escaped(one.name)}</b> <span>${one.width} wide, ${howMuch(one.changed)}</span>`;
    if (isSame(one)) return `<details><summary>${head}</summary>${facts(one)}<div class="w${one.width}">${side('Before and after', one.png.after, `${one.name}, unchanged`)}</div></details>`;
    return `<section><h2>${head}</h2>${facts(one)}<div class="w${one.width}">${side('Before', one.png.before, `${one.name} before`)}${side('After', one.png.after, `${one.name} after`)}</div></section>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${escaped(title)}</title><style>
body{margin:0;padding:clamp(16px,3vw,40px);font:15px/1.5 system-ui,sans-serif;background:light-dark(#faf9f7,#151412);color:light-dark(#1c1a17,#eeebe6)}
h1{font-size:22px;line-height:1.25;margin:0 0 4px;overflow-wrap:anywhere}h2,summary{font-size:15px;font-weight:400;margin:0 0 10px}h2 span,summary span,header p,figcaption{color:light-dark(#69655e,#a39e95)}p{margin:0 0 6px}.warn{color:light-dark(#9a4a00,#f0a35e);overflow-wrap:anywhere}
header{margin-bottom:28px}section,details{padding:20px 0;border-top:1px solid light-dark(#e6e3dd,#33302c)}summary{cursor:pointer;margin:0}details[open] summary{margin-bottom:10px}
div{display:grid;gap:20px;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}.w390{grid-template-columns:repeat(2,minmax(0,390px))}
figure{margin:0;min-width:0}figcaption{font-size:13px;margin-bottom:6px}img{display:block;max-width:100%;height:auto;border:1px solid light-dark(#e6e3dd,#33302c)}.none{padding:40px 16px;border:1px dashed light-dark(#a09a90,#7d776d)}
</style></head><body><header><h1>${escaped(title)}</h1><p>Before: ${escaped(before)}. After: ${escaped(after)}.</p>${notes.map((text) => `<p class="warn">${escaped(text)}</p>`).join('')}</header>
${sections.join('\n')}
</body></html>
`;
}

/** Writes the pictures, the page with all of them, and what the board's own page reads. Gives each row with its files. */
export function keepPictures(dir, { title, commit, before, after, rows, notes }) {
  const out = rows.map(({ png, ...one }) => {
    const save = (which) => {
      if (!png[which]) return null;
      const name = `${one.name}-${one.width}-${which}.png`;
      writeFileSync(path.join(dir, name), png[which], { mode: 0o600 });
      return name;
    };
    return { ...one, before: save('before'), after: save('after') };
  });
  writeFileSync(path.join(dir, 'index.html'), pageOf({ title, before, after, rows, notes }), { mode: 0o600 });
  writeFileSync(path.join(dir, 'shots.json'), JSON.stringify({ commit, rows: out }), { mode: 0o600 });
  return out;
}
