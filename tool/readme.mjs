// A project's README, ready to be read beside the others: what it says, in pieces the page can set as text. Anyone can
// have written it, so nothing in it ever runs, and nothing is loaded from anywhere else. Its pictures are shown when they
// are files in the project itself.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { clean } from './rules.mjs';

const BIG = 200_000; // of its text, more than anyone reads
const MOST = 240; // pieces
const LONG = 8_000; // letters in one paragraph: what is longer wasn't written to be read
const HEAVY = 6 << 20; // one picture
const KINDS = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif' }; // no SVG: that can hold code
const STARTS = { 'image/png': /^\x89PNG/, 'image/jpeg': /^\xff\xd8\xff/, 'image/gif': /^GIF8/, 'image/webp': /^RIFF[^]{4}WEBP/, 'image/avif': /^[^]{4}ftyp/ }; // what such a file begins with
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', bull: '•', middot: '·', times: '×', trade: '™' };
const entities = (text) => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 31 && code < 0x110000 && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : '';
});
const attribute = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>"']+))`, 'i').exec(tag)?.slice(1).find((one) => one !== undefined) ?? '';

/** The HTML people put in a README, as the markdown that says the same. What has no words goes. */
function withoutTags(text) {
  // A long run of spaces, or a line that never ends, would be looked at from each of its letters.
  return text.replace(/[ \t]{41,}/g, ' '.repeat(40)).split('\n').map((one) => one.slice(0, LONG)).join('\n')
    .replace(/^[ \t]+(?=<)/gm, '') // how HTML is laid out says nothing
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|svg|template|head|iframe|video|audio|object)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<img\b[^<>]{0,2000}>/gi, (tag) => ` ![${attribute(tag, 'alt').replace(/[[\]]/g, '')}](${attribute(tag, 'src').replace(/[\s()]/g, encodeURIComponent)}) `)
    .replace(/<h([1-6])\b[^<>]{0,2000}>([\s\S]{0,2000}?)<\/h\1\s*>/gi, (all, level, inside) => `\n\n${'#'.repeat(level)} ${inside.replace(/\s+/g, ' ')}\n\n`)
    .replace(/<a\b[^<>]{0,2000}>/gi, (tag) => `\u0001${attribute(tag, 'href')}\u0002`).replace(/<\/a\s*>/gi, '\u0003')
    .replace(/\u0001([^\u0001\u0002\u0003]*)\u0002([^\u0001\u0002\u0003]*)\u0003/g, (all, href, inside) => (/!\[/.test(inside) ? inside : `[${inside.replace(/\s+/g, ' ').trim()}](${href.replace(/[\s()]/g, encodeURIComponent)})`))
    .replace(/\u0001[^\u0001\u0002\u0003]*\u0002|[\u0001-\u0003]/g, '')
    .replace(/<\/?(?:b|strong)\s*>/gi, '**').replace(/<\/?(?:i|em)\s*>/gi, '*').replace(/<\/?(?:code|kbd|samp)\s*>/gi, '`')
    .replace(/<li\b[^<>]{0,2000}>/gi, '\n- ').replace(/<summary\b[^<>]{0,2000}>([\s\S]{0,500}?)<\/summary\s*>/gi, '\n\n**$1**\n\n')
    .replace(/<(?:br|hr)\b[^<>]{0,2000}>/gi, '\n').replace(/<\/?(?:p|div|center|table|tr|ul|ol|details|blockquote|section|picture|td|th|thead|tbody|li)\b[^<>]{0,2000}>/gi, '\n\n')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/gi, '');
}

const web = (href) => { try { const { protocol, username, password, href: whole } = new URL(href); return ['http:', 'https:'].includes(protocol) && !username && !password ? whole : null; } catch { return null; } };
/** Words that look like one address, on a link to another. */
const poses = (said, to) => { const named = /(?:https?:\/\/)?((?:[\p{L}\p{N}-]{1,63}\.){1,6}[\p{L}]{2,24})(?=[/:\s]|$)/iu.exec(said.slice(0, 300))?.[1]; const host = new URL(to).host; return !!named && /^(?:https?:|www\.)|\//i.test(said) && !host.endsWith(named.toLowerCase().replace(/^www\./, '')); };
/** As someone wrote it, without signs nobody can see. The spaces around it stay: more words can stand next to it. */
const words = (text) => { const said = entities(text).replace(/\s+/g, ' '); const whole = clean(said, 4_000); return whole ? `${said.startsWith(' ') ? ' ' : ''}${whole}${said.endsWith(' ') ? ' ' : ''}` : said && !said.trim() ? ' ' : ''; };

/** One line of words: text, bold, code and links, without the signs they are written with. `links` holds `[name]: address`. */
export function line(text, links = new Map()) {
  const out = [];
  const say = (value, more = {}) => { const said = words(value); if (said) { const last = out.at(-1); if (last && !last.b && !last.i && !last.c && !last.a && !Object.keys(more).length) last.t += said; else out.push({ t: said, ...more }); } };
  const plain = (value) => value.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, '$1');
  // Code first: nothing inside it means anything. Then links, then bold, then italics.
  const sign = /(?<!`)(`{1,4})(?!`)((?:(?!\1)[\s\S]){1,400}?)\1(?!`)|\[((?:[^[\]]|\[[^[\]]{0,200}\]){1,400})\](?:\(\s*<?([^()\s>]{0,2000}(?:\([^()\s]{0,200}\)[^()\s>]{0,200})?)>?(?:\s+["'(][^\n]{0,300}?["')])?\s*\)|\[([^[\]]{0,200})\])|<(https?:\/\/[^\s<>]{1,2000})>|(\*\*|__)(?=\S)((?:(?!\7)[\s\S]){1,1000}?)\7|(?<![\w*])([*_])(?=\S)(?!\9)((?:\[[^\]\n]{0,300}\]\([^)\n]{0,600}\)|(?!\9)[^\n]){1,600}?)\9(?![\w*])|~~([^~\n]{1,300})~~/g;
  let at = 0;
  for (const match of text.matchAll(sign)) {
    if (match.index < at) continue;
    if (text[match.index - 1] === '\\') continue;
    say(plain(text.slice(at, match.index)));
    at = match.index + match[0].length;
    const [, tick, code, label, href, name, bare, , bold, , slanted, struck] = match;
    if (tick) say(code.trim(), { c: 1 });
    else if (label !== undefined) { const to = web(href ?? links.get((name || label).toLowerCase()) ?? ''); const inner = line(label, links).map((one) => one.t).join(''); if (inner) say(to && poses(inner, to) ? `${inner} (${new URL(to).host})` : inner, to ? { a: to } : {}); } else if (bare) say(bare, { a: web(bare) });
    else if (bold !== undefined) for (const one of line(bold, links)) out.push({ ...one, b: 1 });
    else if (slanted !== undefined) for (const one of line(slanted, links)) out.push({ ...one, i: 1 });
    else if (struck) say(struck);
  }
  say(plain(text.slice(at)));
  return out;
}
/** "Name ##" is "Name": the signs after it are only there to look even. */
const withoutEnd = (title) => { let end = title.trimEnd(); while (end.endsWith('#')) end = end.slice(0, -1); return /\s$/.test(end) || !end ? end.trimEnd() : title.trimEnd(); };
/** As it stands there, but without signs that nobody sees or that turn the order around: someone may copy it. */
const asCode = (text) => { const from = text.slice(0, 20_000).replace(/^(?:[ \t]{0,40}\n)+/, ''); return /^[ \t]{0,40}/.exec(from)[0] + clean(from, 4_000, true); };
const told = (parts) => parts.map((one) => one.t).join('').replace(/\s+/g, ' ').trim();

/**
 * The README as pieces: { h, level }, { p }, { list, ordered }, { code }, { quote }, { table: { head, rows } } and
 * { picture, alt }, where a picture is its place in `pictures`. `title` is its first heading, `what` its first words.
 */
export function readReadme(text, { picture = () => null } = {}) {
  const pieces = [];
  const pictures = [];
  const links = new Map();
  // What stands between ``` is code, whatever it looks like. The rest can be HTML.
  const parts = String(text).slice(0, BIG).replace(/^\uFEFF?(?:---\n[\s\S]{0,5000}?\n---\n)?/, '').replace(/\r\n?/g, '\n').split(/^( {0,3}(?:`{3,12}|~{3,12}))(?![`~])([^\n]*)\n([\s\S]*?)(?:^\1[ \t]*$|$(?![\s\S]))/m);
  const put = (piece) => { if (pieces.length < MOST) pieces.push(piece); };
  /** Takes the pictures out of a line, puts those that can be shown, and gives back its words. */
  const look = (value) => value.slice(0, LONG).replace(/\[ {0,9}(!\[[^[\]]{0,300}\](?:\([^()]{0,2000}\)|\[[^[\]]{0,200}\])) {0,9}\](?:\([^()]{0,2000}\)|\[[^[\]]{0,200}\])/g, '$1').replace(/!\[([^[\]]{0,300})\](?:\( {0,9}<?([^()\s>]{1,2000})>?[^()]{0,400}\)|\[([^[\]]{0,200})\])/g, (all, alt, src, name) => {
    const at = picture(src ?? links.get((name || alt).toLowerCase()) ?? '');
    if (at && pictures.length < 20 && !pictures.includes(at)) { pictures.push(at); put({ picture: pictures.length - 1, alt: words(alt).trim() }); }
    return ' ';
  });
  const prose = (chunk) => {
    const lines = withoutTags(chunk).split('\n').filter((one) => { const link = /^ {0,3}\[([^\]^]{1,200})\]:\s*<?(\S{1,2000}?)>?(?:\s+["'(].*)?$/.exec(one); if (link) links.set(link[1].toLowerCase(), link[2]); return !link && !/^ {0,3}\[\^/.test(one); });
    let para = [];
    const flush = () => { const said = line(look(para.join(' ')).trim(), links); para = []; if (/[\p{L}\p{N}]/u.test(told(said))) put({ p: said }); };
    for (let i = 0; i < lines.length; i += 1) {
      const one = lines[i];
      const head = /^ {0,3}(#{1,6})\s+(\S.*)$/.exec(one);
      const under = para.length === 1 && /^ {0,3}(=+|-{2,})\s*$/.exec(one);
      if (head || under) {
        const level = head ? head[1].length : under[1][0] === '=' ? 1 : 2;
        const title = head ? withoutEnd(head[2]) : para[0];
        if (under) para = [];
        flush();
        const said = told(line(look(title).trim(), links));
        if (said) put({ h: said, level });
      } else if (!one.trim()) flush();
      else if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(one)) flush();
      else if (/^ {0,3}>/.test(one)) {
        flush();
        const said = [];
        for (; i < lines.length && /^ {0,3}>/.test(lines[i]); i += 1) said.push(lines[i].replace(/^ {0,3}>\s?/, '').replace(/^\[!\w+\]\s*$/, ''));
        i -= 1;
        const quote = line(look(said.join(' ')).trim(), links);
        if (told(quote)) put({ quote });
      } else if (!para.length && /^\s*(?:[-*+]|\d{1,4}[.)])\s+\S/.test(one)) {
        const list = [];
        const ordered = /^\s*\d/.test(one);
        const first = /^\s*/.exec(one)[0].length;
        for (; i < lines.length; i += 1) {
          const item = /^(\s*)(?:[-*+]|\d{1,4}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(lines[i]);
          if (item) list.push({ deep: item[1].replace(/\t/g, '    ').length > first + 1, said: item[2] });
          else if (!lines[i].trim()) { if (!/^\s*(?:[-*+]|\d{1,4}[.)])\s+\S|^\s{2,}\S/.test(lines[i + 1] ?? '')) break; } else if (/^\s+\S/.test(lines[i]) || !/^ {0,3}(?:#|>|\|)/.test(lines[i])) list.at(-1).said += ` ${lines[i].trim()}`;
          else { i -= 1; break; }
        }
        const items = list.map(({ deep, said }) => ({ deep, said: line(look(said).trim(), links) })).filter(({ said }) => told(said));
        if (items.length) put({ list: items.slice(0, 60), ordered });
      } else if (/\|/.test(one) && /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '') && /\|/.test(lines[i + 1])) {
        flush();
        const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).slice(0, 8).map((cell) => line(look(cell).trim(), links));
        const head = cells(one);
        const rows = [];
        for (i += 2; i < lines.length && /\|/.test(lines[i]) && lines[i].trim(); i += 1) if (rows.length < 40) rows.push(cells(lines[i]));
        i -= 1;
        if (rows.length) put({ table: { head, rows } });
      } else if (/^(?: {4}|\t)/.test(one) && !para.length) {
        const code = [];
        for (; i < lines.length && (/^(?: {4}|\t)/.test(lines[i]) || !lines[i].trim()); i += 1) code.push(lines[i].replace(/^(?: {4}|\t)/, ''));
        i -= 1;
        put({ code: asCode(code.join('\n')) });
      } else para.push(one.trim());
    }
    flush();
  };
  for (let i = 0; i < parts.length; i += 4) {
    prose(parts[i] ?? '');
    if (/^\s*(?:mermaid|plantuml|dot|graphviz)\b/i.test(parts[i + 2] ?? '')) continue; // a drawing, where only its code would show
    const code = asCode(parts[i + 3] ?? '');
    if (code.trim()) put({ code });
  }
  const title = pieces.find((one) => one.h && one.level === 1)?.h ?? null;
  // What it is: the first words that say something. A row of links, or "Read this in Spanish", doesn't. Under the title a
  // short sentence will do; further down there is as much about the licence as about what it is.
  const start = pieces.findIndex((one) => one.h && one.level === 1) + 1;
  const next = pieces.findIndex((one, i) => i >= start && one.h);
  const intro = pieces.slice(start, next < 0 ? undefined : next);
  const second = next < 0 || /licen[cs]e|install|contribut|requirement|content/i.test(pieces[next].h) ? [] : pieces.slice(next + 1, pieces.findIndex((one, i) => i > next && one.h) + 1 || undefined);
  const first = (some, least) => some.map((one) => one.p ?? one.quote).find((one) => { const said = one && told(one); return said?.length >= least && one.filter((part) => part.a).reduce((n, part) => n + part.t.length, 0) < said.length * 0.6; });
  const says = first(intro, 25) ?? first(intro, 4) ?? first(second, 25);
  return { title, what: says ? shorten(told(says)) : null, pieces, pictures };
}
const shorten = (text, most = 220) => { if (text.length <= most) return text; const cut = text.slice(0, most); const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? ')); return end > 60 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`; };

const inside = (root, at) => { const [real, base] = [realpathSync(at), realpathSync(root)]; const from = path.relative(base, real); return from && !from.startsWith('..') && !path.isAbsolute(from) && !/^\.git(?:[\\/]|$)/.test(from) ? real : null; };
/** A file that a README names, when it's a picture in the same project. */
function pictureIn(root, from, src) {
  try {
    const name = decodeURIComponent(src.replace(/[?#].*$/, ''));
    if (!name || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(name) || !Object.hasOwn(KINDS, path.extname(name).toLowerCase())) return null;
    const at = inside(root, name.startsWith('/') ? path.join(root, name) : path.join(path.dirname(from), name));
    const is = at && statSync(at);
    return is?.isFile() && is.size <= HEAVY && Object.hasOwn(KINDS, path.extname(at).toLowerCase()) ? at : null;
  } catch {
    return null; // it isn't there
  }
}

/** The README of a project's folder, or null. `last` is what it was before, to keep when nothing changed. */
export function readmeOf(root, last = null) {
  for (const folder of [root, path.join(root, 'docs'), path.join(root, '.github')]) {
    let names = [];
    try { names = readdirSync(folder).filter((name) => /^readme(?:\.(?:md|markdown|mdown|txt))?$/i.test(name)).sort((a, b) => /\.m/i.test(b) - /\.m/i.test(a)); } catch { continue; }
    for (const name of names) {
      try {
        const at = inside(root, path.join(folder, name));
        const is = at && statSync(at);
        if (!is?.isFile()) continue;
        const stamp = `${at} ${is.mtimeMs} ${is.size}`;
        if (last?.stamp === stamp) return last;
        if (is.size > 20 * BIG) return { stamp, title: null, what: null, pieces: [{ p: [{ t: 'This README is too long to show here.' }] }], pictures: [] };
        return { stamp, ...readReadme(readFileSync(at, 'utf8'), { picture: (src) => pictureIn(root, at, src) }) };
      } catch { /* the next one may be fine */ }
    }
  }
  return null;
}

/** One of its pictures, as [type, bytes], or null. It is looked up again: the file can have changed since. */
export function pictureOf(root, readme, n) {
  try {
    const at = readme?.pictures[n] && inside(root, readme.pictures[n]);
    const is = at && statSync(at);
    if (!is?.isFile() || is.size > HEAVY) return null;
    const [type, bytes] = [KINDS[path.extname(at).toLowerCase()], readFileSync(at)];
    return STARTS[type]?.test(bytes.toString('latin1', 0, 12)) ? [type, bytes] : null;
  } catch {
    return null;
  }
}
