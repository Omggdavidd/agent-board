// One question to GitHub, through its own command and the sign-in that has. Several can be asked at the same time. A
// busy moment there is not the end of it: what may well work the next time is asked once more.
import { execFile } from 'node:child_process';

export const LONG = 45_000; // for all questions of one look together. Nobody waits for it: the page shows what it had
const EACH = 20_000;
const PAUSE = 800;
const SIZE = 64 << 20;

/** As spawnSync answers, but without holding up the others: { status, stdout, stderr, error }. */
export const gh = (command, args, options) => new Promise((done) => {
  execFile(command, args, options, (error, stdout, stderr) => {
    if (!error) return done({ status: 0, stdout, stderr });
    if (typeof error.code === 'number') return done({ status: error.code, stdout, stderr });
    return done({ status: null, stdout, stderr, error: error.killed && typeof error.code !== 'string' ? Object.assign(error, { code: 'ETIMEDOUT' }) : error });
  });
});

const busy = ({ error, stderr = '' }) => error?.code === 'ETIMEDOUT' || /HTTP 5\d\d|stream error|connection reset|unexpected EOF|TLS handshake timeout/i.test(stderr);
/** Whether it was this computer that had no connection. Only then is there something to look at here. */
export const offline = ({ stderr = '' }) => /error connecting|could not resolve host|no such host|network is unreachable|dial tcp/i.test(stderr);

/** Asks within the time that is left until `ends`. `run` is for tests. */
export async function ask(args, { ends, run = gh, pause = PAUSE, env = {} }) {
  let got = { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT' } };
  for (let turn = 0; turn < 2; turn += 1) {
    const left = ends - Date.now();
    if (left < 1_000) break;
    got = await run('gh', args, { encoding: 'utf8', timeout: Math.min(EACH, left), maxBuffer: SIZE, windowsHide: true, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_DEBUG: '', ...env } });
    if (!busy(got)) break;
    if (!turn) await new Promise((next) => { setTimeout(next, pause); });
  }
  return got;
}
