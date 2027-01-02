// Everything the page needs from a network, in a process of its own: the board's newest entries, the issues sorted by
// what can be done with them, and what happened on GitHub.
import { openLog } from './git.mjs';
import { pushers } from './github.mjs';
import { readIssues } from './issues.mjs';
import { readNews } from './news.mjs';

const [ref, remote, part] = process.argv.slice(2);
const log = openLog({ ref, remote });
/** Brings the newest entries to this computer, and who pushed them, where the page finds both. */
const board = () => { const tip = log.fetch(8_000); if (tip) pushers(log, tip); return { problem: tip ? null : `${log.missing()}.` }; };
let got;
try { got = part === 'board' ? board() : part === 'issues' ? await readIssues(log) : await readNews(log, Date.now() - 24 * 3_600_000); } catch (error) { got = { problem: part === 'board' ? error.message : 'GitHub could not be asked.' }; }
process.stdout.write(JSON.stringify(got));
