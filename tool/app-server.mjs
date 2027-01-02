// What the Mac app starts: the page with all projects, and the phone view when that's on. The app talks to it through
// its own line in, which no web page and no address can reach. When the app is gone, so is all of this.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const PORT = 47_770; // not the one that the command uses, so that both can be open

if (process.argv[2] !== 'inside') {
  // In a group of its own, so that whatever it started ends with it.
  const inside = spawn(process.execPath, [fileURLToPath(import.meta.url), 'inside', ...process.argv.slice(2)], { detached: true, stdio: ['inherit', 'inherit', 'ignore'] });
  const end = () => { try { process.kill(-inside.pid, 'SIGTERM'); } catch { /* it's gone already */ } };
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, end);
  inside.on('exit', (code) => { end(); process.exit(code ?? 0); });
} else {
  const { serveAll } = await import('./projects.mjs');
  const { phones } = await import('./phone.mjs');
  const tell = (what) => process.stdout.write(`${JSON.stringify(what)}\n`);
  const end = () => { try { process.kill(-process.pid, 'SIGTERM'); } catch { process.exit(); } };
  process.stdout.on('error', end);
  let phone = null;
  const dress = (html) => html.replace('<body', `<body data-app${phone?.on ? ' data-phone="on"' : ''}`);
  const page = await serveAll([process.argv[3] ?? homedir()], PORT, { dress });
  tell({ ready: page.url });
  phone = await phones({ answer: page.answer, changed: (now) => tell({ phone: now }) });
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    const [what, how, id] = line.trim().split(' ');
    if (what !== 'phone') return;
    const work = how === 'on' ? phone.connect() : how === 'hide' ? phone.hide() : how === 'off' ? phone.off() : how === 'remove' ? phone.remove(id) : null;
    if (!how) tell({ phone: phone.status() });
    work?.catch(() => tell({ phone: { ...phone.status(), problem: 'That did not work. Try it again.' } }));
  });
  lines.on('close', end);
}
