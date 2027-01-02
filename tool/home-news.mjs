// Asks GitHub what waits for this person in each project, for the page that shows all of them. In a thread of its own,
// two projects at a time, and only while someone looks at that page. What it says is kept beside the project's board,
// where the reader finds it.
import { parentPort } from 'node:worker_threads';
import { elsewhere, newsOf } from './home.mjs';
import { boardIn } from './projects.mjs';

const AT_ONCE = 2;
const AGAIN = [20_000, 60_000]; // what failed is tried again after these, and then at the usual time
const waiting = [];
let busy = 0;

async function look(root, every, turn) {
  const log = boardIn(root);
  const had = newsOf(log);
  if (!turn && Date.now() - Math.max(had.at ?? 0, had.failed ? 0 : had.asked) < every) return;
  const got = await elsewhere(log)('news');
  const good = !!got?.me; // without a name nobody was asked
  log.remember('waiting', { asked: Date.now(), failed: good ? null : (got?.problem ?? 'GitHub could not be asked.'), news: good ? { at: got.at, waiting: got.waiting } : (log.recall('waiting')?.news ?? null) });
  if (!good && AGAIN[turn]) setTimeout(() => { waiting.push({ root, every, turn: turn + 1 }); void next(); }, AGAIN[turn]);
}

async function next() {
  if (busy >= AT_ONCE || !waiting.length) return;
  busy += 1;
  const { root, every, turn = 0 } = waiting.shift();
  try { await look(root, every, turn); } catch { /* its reader says what is wrong with it */ }
  parentPort.postMessage(root);
  busy -= 1;
  void next();
}
parentPort.on('message', (job) => { waiting.push(job); void next(); });
