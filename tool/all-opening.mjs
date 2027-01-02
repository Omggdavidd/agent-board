// Plays the opening in a browser and on a phone, once for each time it's opened. In the Mac app the window does that.
import { play } from './opening.mjs';

const place = document.querySelector('#opening');
const KEY = 'agent-board-opened';
let was = true;
try { was = !!sessionStorage.getItem(KEY); sessionStorage.setItem(KEY, '1'); } catch { /* a browser that keeps nothing: then it isn't shown every time */ }
if (!place || was || 'app' in document.body.dataset) place?.remove();
else {
  const main = document.querySelector('#main');
  // Ready once there is more behind it than the line that says it's looking.
  const ready = new Promise((done) => { const look = () => main.querySelector('h1') && (see.disconnect(), done()); const see = new MutationObserver(look); see.observe(main, { childList: true }); look(); });
  await play(place, { ready, leave: (fast) => { place.classList.add('leave'); if (fast) place.classList.add('fast'); return new Promise((done) => { setTimeout(() => { place.remove(); done(); }, fast ? 160 : 310); }); } });
}
