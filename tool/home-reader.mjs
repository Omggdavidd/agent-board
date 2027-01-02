// One project's own page, in a thread of its own: reading a big board makes everything in its thread wait, and the other
// projects shouldn't.
import { parentPort, workerData } from 'node:worker_threads';
import { home } from './home.mjs';
import { boardIn } from './projects.mjs';

const answer = home(boardIn(workerData.root));
parentPort.on('message', async ({ id, url }) => {
  let got;
  try { got = await answer(url); } catch { got = [500, 'text/plain', 'Something went wrong here.']; }
  parentPort.postMessage({ id, got });
});
