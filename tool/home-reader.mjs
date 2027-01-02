// One project's own page, in a thread of its own: reading a big board makes everything in its thread wait, and the other
// projects shouldn't.
import { parentPort, workerData } from 'node:worker_threads';
import { home } from './home.mjs';
import { boardIn } from './projects.mjs';

// The chats are counted in one thread for all of them. This has what that said last, and asks again at every look.
const line = new BroadcastChannel('agent-board-count');
let last = { look: { usage: null }, logs: [] };
line.onmessage = ({ data }) => { if (data === 'ready') line.postMessage('look'); else if (data.look) last = data; };
line.postMessage('look');

const answer = home(boardIn(workerData.root), { count: { look: () => { line.postMessage('look'); return { ...last.look }; }, logs: () => last.logs } });
parentPort.on('message', async ({ id, url }) => {
  let got;
  try { got = await answer(url); } catch { got = [500, 'text/plain', 'Something went wrong here.']; }
  parentPort.postMessage({ id, got });
});
