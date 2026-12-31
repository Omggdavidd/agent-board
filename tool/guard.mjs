// Which addresses a researcher may open. Claude asks this before each page: it can also reach sites on this computer and
// its network, and a page on the web can name one.
import { lookup } from 'node:dns/promises';
import { readFileSync, realpathSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { fileURLToPath } from 'node:url';

const INSIDE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) INSIDE.addSubnet(net, bits, 'ipv4');
const NAMES = /(?:^|\.)(?:local|localhost|localdomain|internal|intranet|corp|private|lan|home|test|arpa|onion|ts\.net|nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me)$/i;

/** Only what is given out for the public internet counts: for IPv6 that is 2000::/3, less the ways to write an IPv4 one in it. */
export function isPublicIp(ip) {
  if (isIP(ip) === 4) return !INSIDE.check(ip, 'ipv4');
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !/^(?:2002:|2001:0{0,4}:)/i.test(ip);
}

/** A public page's address, or null. */
export function publicUrl(text) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/\.$/, '');
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port || url.href.length > 500) return null;
  if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(host) || NAMES.test(host)) return null;
  return url.href.replace(/[<>()[\]`\\|\s]/g, encodeURIComponent);
}

/** The same, and every address its name stands for right now is a public one. */
export async function mayOpen(text, find = lookup) {
  const url = publicUrl(text);
  if (!url) return false;
  const ips = await find(new URL(url).hostname, { all: true });
  return ips.length > 0 && ips.every(({ address }) => isPublicIp(address));
}

const started = () => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } };
if (started()) {
  // Whatever goes wrong here means no.
  const no = () => { console.error('This is not a page on the public internet, or its name leads nowhere. Go on without it.'); process.exit(2); };
  setTimeout(no, 5_000);
  try {
    if (await mayOpen(JSON.parse(readFileSync(0, 'utf8')).tool_input.url)) process.exit(0);
  } catch { /* no */ }
  no();
}
