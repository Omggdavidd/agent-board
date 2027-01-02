// What agents and GitHub write, as a person reads it: no stars, backticks, tags or link addresses around the words. It only
// takes the marks away. What is between backticks stays letter for letter, and so does a star or an underscore that
// belongs to a name, a path or a sum. What a page would hide (a comment, the words behind a link) is shown, as an agent
// reads it too. Terminals and agents still get the text as it was written. Use it once on a text: what it gives back can
// hold signs that were meant, and a second time would take those.

/** Nothing on a board is this long. The rest of a longer text is left as it is, so that no text can hold up a page. */
const MOST = 10_000;
const MARKS = /(?<![^\s(*_])(?::(?:rocket|tada|sparkles|bug|fire|white_check_mark|heavy_check_mark|x|warning|construction|memo|art|zap|lock|recycle|boom|bulb|wrench|hammer|bookmark|arrow_up|arrow_down|eyes|star|rotating_light|truck|lipstick):){1,9}(?![^\s.,!)*_])[ \t]?/g;
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', rarr: '\u2192', larr: '\u2190', times: '\u00d7' };
const LINK = String.raw`\([ \t]{0,3}<?((?:https?:|mailto:|#|\.{0,2}\/|[\w.-]{1,80}\/|[\w-]{1,80}\.\w)(?:[^\s()<>]|\([^\s()]{0,200}\)){0,1500})>?(?:[ \t]{1,3}(?:"([^"\n]{0,300})"|'([^'\n]{0,300})'))?[ \t]{0,3}\)`;
const IMAGE = new RegExp(String.raw`!\[([^\]\n]{0,300})\]${LINK}`, 'g');
const NAMED = new RegExp(String.raw`(?<![\w\]])\[((?:[^\[\]\n]|\[[^\[\]\n]{0,80}\]){1,300})\]${LINK}`, 'g');
const RULE = /^\s*(?:-[\s-]*-[\s-]*-|\*[\s*]*\*[\s*]*\*|_[\s_]*_[\s_]*_|=+)\s*$/;

/** An address short enough to read: where it leads, and how it ends. */
const address = (url) => {
  const short = url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '');
  if (short.length <= 44) return short;
  const end = short.split(/[?#]/)[0].split('/').at(-1);
  return `${short.split('/')[0]}/\u2026/${end.length > 24 ? `${end.slice(0, 23)}\u2026` : end}`;
};
const host = (url) => /^(?:https?:)?\/\/(?:www\.)?([^/?#]+)/i.exec(url)?.[1] ?? /^mailto:([^?]+)/i.exec(url)?.[1] ?? '';

const QUOTES = new Set(['"', "'", '\u201c', '\u201d', '\u2018', '\u2019']);
/** Whether what stands between two marks is more than the text between two names or signs, as in "*_test.go and test_*". */
const between = (words, before) => !(QUOTES.has(words[0]) && QUOTES.has(before)) && !(/-$/.test(words) || (/_$/.test(words) && (words[0] !== '_' || /^_\w+\.\w/.test(words))));
const unmark = (text, mark) => text.replace(mark, (all, words, at, whole) => (between(words, whole[at - 1]) ? words : all));
/** The marks around words in one line: bold, slanted, crossed out. */
const inline = (text) => {
  let out = unmark(text, /(?<![\w*/\\])\*\*\*(?=[^\s*/])([^\n]{1,400}?)(?<=[^\s*\\])\*\*\*(?![\w*])/g);
  out = unmark(out, /(?<![\w*\\])(?<!(?<!\w\*\*)\/)\*\*(?=[^\s*/])([^\n]{1,400}?)(?<=[^\s\\])\*\*(?![\w*]|\/(?!\*\*\w))/g);
  out = unmark(out, /(?<![\w*/.\\])\*(?=[^\s*/.,)])([^*\n]{1,400}?)(?<=[^\s\\(/])\*(?![\w*/]|\.\w)/g);
  // __init__ and __DEV__ are names.
  out = out.replace(/(?<![\w_/\\])__(?=[^\s_])([^\n]{1,400}?)(?<=[^\s_\\])__(?![\w_/])/g, (all, words) => (/^(?:[a-z]\w*|(?!(?:NOTE|WARNING|IMPORTANT|TODO)$)[A-Z][A-Z0-9_]*)$/.test(words) ? all : words));
  out = out.replace(/(?<![\w_/.\\*])_(?=[^\s_])([^_\n]{1,400}?)(?<=[^\s_\\])_(?![\w_/*])/g, '$1');
  return out.replace(/~~(?=\S)([^\n]{1,400}?)(?<=\S)~~/g, '(crossed out: $1)');
};

/** Code on lines of its own, between two fences. More than a language behind the first fence is text, and stays. */
function fences(text, keep) {
  if (!/^[ \t]*(?:`{3}|~{3})/m.test(text)) return text;
  const out = [];
  let open = null;
  for (const row of text.split('\n')) {
    const line = row.trimStart();
    const run = line[0] === '`' || line[0] === '~' ? line.length - line.replace(line[0] === '`' ? /^`+/ : /^~+/, '').length : 0;
    const rest = line.slice(run).trim();
    if (open) {
      if (run >= open.run && line[0] === open.sign && !rest) { out.push(keep(open.rows.join('\n'))); open = null; }
      else open.rows.push(row);
    } else if (run >= 3 && !rest.includes('`')) {
      open = { sign: line[0], run, rows: [] };
      if (/\s/.test(rest)) out.push(rest);
    } else out.push(row);
  }
  if (open?.rows.length) out.push(keep(open.rows.join('\n')));
  return out.join('\n');
}

/** Code between backticks in a line: as many behind it as in front. */
const spans = (text, keep) => (!text.includes('`') ? text : text.split('\n').map((row) => {
  const runs = [...row.matchAll(/`+/g)].map((m) => ({ at: m.index, size: m[0].length }));
  const ends = new Map(); // by size, where the next one of that size is
  for (let i = runs.length - 1; i >= 0; i -= 1) { runs[i].end = ends.get(runs[i].size) ?? null; ends.set(runs[i].size, runs[i]); }
  let out = '';
  let from = 0;
  for (const run of runs) {
    if (run.at < from || !run.end || row[run.at - 1] === '\\') continue;
    const code = row.slice(run.at + run.size, run.end.at);
    out += row.slice(from, run.at) + keep(/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code);
    from = run.end.at + run.size;
  }
  return out + row.slice(from);
}).join('\n'));

const cells = (row) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
const isLine = (row) => row.includes('|') && row.includes('-') && !/[^\s|:-]/.test(row) && cells(row).every((cell) => /^:?-+:?$/.test(cell));
/** A table, a row a line, with each value behind the name of its column: an empty cell then moves nothing to another one. */
function tables(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (!rows[i].includes('|') || !rows[i + 1]?.includes('|') || !isLine(rows[i + 1])) { out.push(rows[i]); continue; }
    const names = cells(rows[i]);
    let at = i + 2;
    for (; rows[at]?.includes('|'); at += 1) out.push(`\u0003${cells(rows[at]).map((cell, n) => (!cell ? '' : names[n] ? `${names[n]}: ${cell}` : cell)).filter(Boolean).join(', ')}`);
    if (at === i + 2) out.push(names.filter(Boolean).join(', '));
    i = at - 1;
  }
  return out;
}

/** A heading, a quote or a point in a list, without its sign. */
function rowOf(row, lines) {
  if (row[0] === '\u0003') return [lines ? row.slice(1) : row];
  if (RULE.test(row)) return [];
  const item = /^(\s*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(row);
  if (item) return item[3] ? [`${lines ? `${item[1].length > 1 ? '   ' : ''}\u2022 ` : '\u0003'}${item[2] === ' ' ? 'To do: ' : item[2] ? 'Done: ' : ''}${item[3]}`] : [];
  if (/^ {0,3}#{1,6}\s+(?!of\b)\S/.test(row)) { // "# of failures" is a number of them
    const words = row.replace(/^ {0,3}#{1,6}\s+/, '').trimEnd();
    const end = words.replace(/#+$/, '');
    return [/\s$/.test(end) ? end.trimEnd() : words];
  }
  // "> 5" and ">= 80%" are more than that, not a quote.
  return [/^\s*>/.test(row) ? row.replace(/^\s*(?:> ?)+(?!\s*(?:[\d=$\u20ac\u00a3~.+>]|-\s?\d))/, '') : row];
}

/**
 * `lines` keeps paragraphs and lists, each on lines of their own. Without it, everything is one line. `sites` names the
 * site behind a link. A link that says one address and goes to another always gets that.
 */
export function plain(value, { lines = false, sites = lines } = {}) {
  const kept = [];
  const keep = (text) => `\u0001${kept.push(text) - 1}\u0002`; // these can't be in the text: they go first
  const whole = String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0001-\u0003]/g, '');
  let text = spans(fences(whole.slice(0, MOST), keep), keep);
  text = text.replace(/<!--([\s\S]*?)-->/g, '$1'); // what GitHub would hide, an agent still reads: so a person sees it here
  if (text.includes('<')) {
    for (let was = null, n = 0; was !== text && n < 4; n += 1) { was = text; text = text.replace(/<(b|i|em|strong|u|ins|mark|small|sub|sup|kbd|code|summary)>([^<\n]{0,500})<\/\1>/gi, (_, tag, words) => (/^sup$/i.test(tag) ? `^${words}` : words)); }
    text = text.replace(/<\/?(?:details|summary)(?: open)?>/gi, '').replace(/(?<=\S)<br ?\/?>|<br ?\/?>(?=\S)/gi, '\n');
  }
  text = text.replace(IMAGE, (_, words, url, one, two) => `${words || 'a picture'}${one || two ? ` ("${one ?? two}")` : ''}`);
  text = text.replace(NAMED, (_, words, url, one, two) => {
    const to = host(url);
    const named = /^(?:https?:\/\/)?(?:www\.)?((?:[\w-]+\.)+[a-z]{2,})(?:[/?#]\S*)?$/i.exec(words.replace(/[*_`]/g, ''))?.[1];
    const other = named && to && named.toLowerCase() !== to.toLowerCase();
    const more = [(sites && to && !(named && !other)) || other ? to : '', one || two ? `"${one ?? two}"` : ''].filter(Boolean).join(', ');
    return `${/^https?:\/\/[^\u0001]*$/.test(words) ? keep(address(words)) : words}${more ? ` (${more})` : ''}`;
  });
  text = text.replace(/<?\bhttps?:\/\/[^\s<>"'\u0001]*[^\s<>"'\u0001.,;:!?)*~]>?/g, (url) => keep(address(url.replace(/^<|>$/g, ''))));
  text = text.replace(/&(?:([a-z]{2,6})|#(\d{2,6})|#x([0-9a-f]{2,5}));/gi, (all, name, ten, hex) => {
    if (name) return SIGNS[name] ?? all;
    const code = ten ? Number(ten) : Number.parseInt(hex, 16);
    return (code > 31 && code < 127) || (code > 160 && code < 0x2000) ? String.fromCodePoint(code) : all;
  }).replace(MARKS, '').replace(/\b([0-9a-f]{7})[0-9a-f]{33}\b/g, '$1');

  const rows = text.split('\n');
  const done = tables(rows).flatMap((row) => rowOf(row, lines));
  if (lines) text = done.join('\n');
  else {
    const parts = [];
    for (const row of done.map((one) => one.trim()).filter(Boolean)) {
      const ended = !parts.length || '.!?:;,\u2026'.includes(parts.at(-1).at(-1));
      if (!ended) parts.push(row[0] === '\u0003' ? ';' : rows.length > 1 && /^[\p{Lu}\u0001]/u.test(row) ? '.' : '');
      parts.push(`${parts.length ? ' ' : ''}${row}`);
    }
    text = parts.join('');
  }
  text = text.split('\n').map(inline).join('\n');
  // A backslash in a path or a search belongs there. One in front of a mark was only to keep that from being one.
  if (text.includes('\\')) text = text.replace(/\S+/g, (word) => (!word.includes('\\') || /^["'(]?[A-Za-z]:\\|\\[A-Za-z0-9]|\w\\\|\w/.test(word) ? word : word.replace(/\\([*_`#[\]|~>])/g, '$1')));
  // Text that was cut short can have lost the second half of a pair.
  if (text.endsWith('\u2026')) text = text.replace(/(^|[\s("'])(?:\*{1,3}|`+)(?=[\p{L}\p{N}])(?![^*`]*[*`])/gu, '$1');
  text = text.replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n]).replaceAll('\u0003', '') + whole.slice(MOST);
  return lines ? text.split('\n').map((row) => row.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim() : text.replace(/\s+/g, ' ').trim();
}

const KINDS = /^(feat|fix|docs?|chore|refactor|test|build|ci|perf|style|revert|spike|epic|task|bug|feature)(?:\([^)\n]{0,80}\))?!?:\s+(?=\S)/;
/** What a title would lose its meaning without. */
const SAID = { revert: 'Undo: ', docs: 'Docs: ', doc: 'Docs: ', test: 'Tests: ' };
/** A title without the code that tools put in front of it: "feat(web): add a dark mode" is "add a dark mode". */
export const plainTitle = (value) => plain(value).replace(/^(Do GitHub issue \d+: |)(.*)$/, (_, said, title) => `${said}${title.replace(KINDS, (all, kind) => SAID[kind] ?? '')}`);

const TITLES = new Set(['title']);
const TEXTS = new Set(['text', 'why', 'checked', 'proof', 'tried', 'next', 'need', 'doneWhen', 'about', 'stuck', 'says']);
/** Everything in an answer that someone wrote, made plain. What they ran stays exactly as it was. `done`: what is plain already. */
export function plainIn(value, done = []) {
  if (Array.isArray(value)) return value.map((one) => plainIn(one));
  if (!value || typeof value !== 'object') return value;
  const made = value.ran?.length && value.proof === `Ran ${value.ran.map(({ command }) => command).join(' && ')}`; // only says what was run
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, done.includes(key) ? one : typeof one === 'string' ? (TITLES.has(key) ? plainTitle(one) : TEXTS.has(key) && !(made && key === 'proof') ? plain(one, { lines: true }) : one) : key === 'ran' ? one : plainIn(one)]));
}
