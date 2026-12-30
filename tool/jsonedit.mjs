// Small changes to someone's JSON file that leave the rest of it exactly as they laid it out. Printing the whole file
// again would bury a three-line change under everything their formatter does differently.

/** Where every value sits: { from, to, items: [{ key, from, to, value }] }. The text must already parse as JSON. Throws on a repeated key. */
export function spans(text) {
  let at = text.startsWith('\ufeff') ? 1 : 0;
  const space = () => {
    while (/\s/.test(text[at] ?? '')) at += 1;
  };
  const string = () => {
    const from = at;
    for (at += 1; text[at] !== '"'; at += 1) if (text[at] === '\\') at += 1;
    at += 1;
    return JSON.parse(text.slice(from, at));
  };
  const value = () => {
    const from = at;
    const open = text[at];
    if (open === '"') string();
    else if (open !== '{' && open !== '[') while (at < text.length && !/[\s,\]}]/.test(text[at])) at += 1;
    else {
      const items = [];
      at += 1;
      for (space(); text[at] !== '}' && text[at] !== ']'; space()) {
        if (text[at] === ',') {
          at += 1;
          continue;
        }
        const start = at;
        let key = null;
        if (open === '{') {
          key = string();
          space();
          at += 1; // the colon
          space();
        }
        // JSON.parse keeps the last of two equal keys. An edit to the other one would do nothing.
        if (key !== null && items.some((item) => item.key === key)) throw new Error(`${JSON.stringify(key)} is in one object twice`);
        const inner = value();
        items.push({ key, from: start, to: at, value: inner });
      }
      at += 1;
      return { from, to: at, items };
    }
    return { from, to: at, items: [] };
  };
  space();
  return value();
}

export const child = (node, key) => node?.items.find((item) => item.key === key)?.value;

/** Adds one entry at the end of an object or list, laid out like the ones before it. */
export function append(text, node, key, value) {
  const before = text.slice(0, node.from);
  const outer = /(?:^|\n)([ \t]*)[^\n]*$/.exec(before)[1];
  const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
  const last = node.items.at(-1);
  const own = last && /\n([ \t]*)$/.exec(text.slice(0, last.from))?.[1];
  const indent = own ?? outer + unit;
  const body = (key === null ? '' : `${JSON.stringify(key)}: `) + JSON.stringify(value, null, unit).replaceAll('\n', `\n${indent}`);
  if (!last) return `${before}${text[node.from]}\n${indent}${body}\n${outer}${text[node.to - 1]}${text.slice(node.to)}`;
  if (own === undefined) return `${text.slice(0, last.to)}, ${(key === null ? '' : `${JSON.stringify(key)}: `) + JSON.stringify(value)}${text.slice(last.to)}`;
  return `${text.slice(0, last.to)},\n${indent}${body}${text.slice(last.to)}`;
}

/** Takes one entry out, with its comma. */
export function drop(text, node, index) {
  const { items } = node;
  if (items.length === 1) return `${text.slice(0, node.from + 1)}${text.slice(node.to - 1)}`;
  const [from, to] = index > 0 ? [items[index - 1].to, items[index].to] : [items[0].from, items[1].from];
  return text.slice(0, from) + text.slice(to);
}
