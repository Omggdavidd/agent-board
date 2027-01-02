// Counts this computer's chats once for all open projects: the numbers are the same for each, and take a lot of memory.
import { counting } from './usage.mjs';

const count = counting();
const line = new BroadcastChannel('agent-board-count');
line.onmessage = ({ data }) => {
  if (data !== 'look') return;
  const recent = Date.now() - 10 * 60_000; // only who is at work now is looked up by project
  line.postMessage({ look: count.look(), logs: count.logs().filter((one) => one.changed > recent).map(({ changed, cwd, kind, helper }) => ({ changed, cwd, kind, helper })) });
};
line.postMessage('ready');
