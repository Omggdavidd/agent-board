// The picture of whoever's computer this is, for their own page. It's one file in their own folder, outside every
// project: it isn't on the board, it isn't in git, and no teammate gets it.
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { Refused } from './rules.mjs';

const MOST = 8 << 20;
const file = (home = homedir()) => path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agent-board', 'me');

/** What kind of picture this is, by its first bytes: a name can say anything. No SVG, as that can hold a program. */
export function kindOf(bytes) {
  const text = bytes.subarray(0, 12).toString('latin1');
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(text)) return 'image/gif';
  return text.startsWith('RIFF') && text.endsWith('WEBP') ? 'image/webp' : null;
}

/** Keeps a copy of the picture, or takes it away again with "none". */
export function setPicture(from, home) {
  const to = file(home);
  if (from === 'none') {
    rmSync(to, { force: true });
    return false;
  }
  let bytes;
  try {
    const about = statSync(from);
    if (!about.isFile()) throw new Error('not a file');
    if (about.size > MOST) throw new Refused('That picture is over 8 MB. Use a smaller one.');
    bytes = readFileSync(from);
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused("That file can't be read. Type the command, a space, and then drag the picture into the terminal.");
  }
  if (!kindOf(bytes)) throw new Refused('That is no picture this can show. It takes PNG, JPEG, WebP and GIF.');
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, bytes, { mode: 0o600 });
  chmodSync(to, 0o600);
  return true;
}

/** When the picture was set, so the page can tell a new one from an old one, or null. */
export function pictureSet(home) {
  try { return Math.round(statSync(file(home)).mtimeMs); } catch { return null; }
}
export function myPicture(home) {
  try {
    const bytes = readFileSync(file(home));
    const kind = kindOf(bytes);
    return kind && [200, kind, bytes];
  } catch {
    return null;
  }
}
