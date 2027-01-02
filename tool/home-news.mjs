// Asks GitHub what waits for this person in each project, for the page that shows all of them. In a thread of its own,
// two projects at a time, and only while someone looks at that page. What it says is kept beside the project's board,
// where the reader finds it.
import { parentPort } from 'node:worker_threads';
import { elsewhere, newsOf } from './home.mjs';
import { boardIn } from './projects.mjs';

const AT_ONCE = 2;
const waiting = [];
let busy = 0;

async function look(root, every) {
  const log = boardIn(root);
  const had = newsOf(log);
  if (Date.now() - Math.max(had.at ?? 0, had.asked) < every) return;
  const got = await elsewhere(log)('news');
  const good = !!got?.me; // without a name nobody was asked
  log.remember('waiting', { asked: Date.now(), failed: good ? null : (got?.problem ?? 'GitHub could not be asked.'), news: good ? { at: got.at, waiting: got.waiting } : (log.recall('waiting')?.news ?? null) });
}

async function next() {
  if (busy >= AT_ONCE || !waiting.length) return;
  busy += 1;
  const { root, every } = waiting.shift();
  try { await look(root, every); } catch { /* its reader says what is wrong with it */ }
  parentPort.postMessage(root);
  busy -= 1;
  void next();
}
parentPort.on('message', (job) => { waiting.push(job); void next(); });
