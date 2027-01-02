import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { addUp, counting, logsHere, price, projectOf, pushes, readLog, stretches } from '../tool/usage.mjs';

// Every line here is made up. No test may look at the logs of whoever runs it.
const dir = mkdtempSync(path.join(tmpdir(), 'usage-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const NOW = new Date(2026, 11, 10, 18, 0).getTime();
const at = (day, hour, minute = 0, second = 0) => new Date(2026, 11, day, hour, minute, second).toISOString();
const said = (id, when, out, more = {}) => JSON.stringify({ type: 'assistant', timestamp: when, cwd: '/work/shop', entrypoint: 'cli', message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_1h_input_tokens: 100 }, output_tokens: out } }, ...more });
const wrote = (when, more = {}) => JSON.stringify({ type: 'user', timestamp: when, cwd: '/work/shop', entrypoint: 'cli', origin: { kind: 'human' }, message: { content: 'SECRET WORDS' }, ...more });
const file = (name, lines) => { const to = path.join(dir, name); mkdirSync(path.dirname(to), { recursive: true }); writeFileSync(to, `${lines.join('\n')}\n`); return to; };
const day = (sum, d) => sum.days.find((one) => one.d === `2026-12-${String(d).padStart(2, '0')}`);

const at9 = new Date(2026, 11, 9, 10, 0).getTime();

describe('what agents did on this computer', () => {
  it('counts an answer once, with the most it wrote, also when a second log has it again', () => {
    const one = readLog(file('a/one.jsonl', [said('msg_1', at(9, 10), 5), said('msg_1', at(9, 10, 1), 50), said('msg_2', at(9, 10, 2), 7)]), 'Claude');
    const two = readLog(file('a/two.jsonl', [said('msg_1', at(9, 10, 1), 50), said('msg_3', at(9, 11), 1)]), 'Claude');
    assert.deepEqual(day(addUp([one, two], NOW), 9).tokens, [300, 3000, 600, 300, 58]);
  });
  it('gives each kind of token its own price, and says what it has no price for', () => {
    assert.equal(price('claude-opus-5-6', [1e6, 0, 0, 0, 0]), 4);
    assert.equal(price('claude-opus-5-6-20261120', [0, 1e6, 0, 0, 0]), .2);
    assert.equal(price('claude-opus-5-6', [0, 0, 0, 1e6, 1e6]), 28);
    assert.equal(price('claude-opus-5-6', [0, 0, 0, 0, 1e6], true), 40);
    assert.equal(price('gpt-6.2-sol', [300_000, 0, 0, 0, 1e6]), 1.2 + 15, 'a long question costs more');
    assert.equal(price('someone-elses', [1, 1, 1, 1, 1]), null);
    const sum = addUp([readLog(file('b.jsonl', [said('m', at(9, 10), 5, { message: { id: 'm', model: 'new-one', usage: { input_tokens: 10, output_tokens: 5 } } })]), 'Claude')], NOW);
    assert.equal(sum.unpriced, 15);
    assert.equal(day(sum, 9).usd, 0);
  });
  it('takes no word of a chat', () => {
    assert.ok(!JSON.stringify(readLog(file('c.jsonl', [wrote(at(9, 10)), said('m', at(9, 10, 1), 1)]), 'Claude')).includes('SECRET'));
  });
  it('ends a stretch of work after five quiet minutes, and splits one at midnight', () => {
    assert.deepEqual(stretches([0, 200, 500, 801, 900]), [[0, 500], [801, 900]]);
    const night = Array.from({ length: 31 }, (_, i) => said(`n${i}`, new Date(2026, 11, 8, 23, 0).getTime() + i * 240_000, 1)).map((line) => line.replace(/"timestamp":(\d+)/, (_, t) => `"timestamp":"${new Date(Number(t)).toISOString()}"`));
    const sum = addUp([readLog(file('night.jsonl', night), 'Claude')], NOW);
    assert.equal(day(sum, 8).work, 1);
    assert.equal(day(sum, 9).work, 1);
    assert.deepEqual([day(sum, 8).peak, day(sum, 9).peak], [1, 1], 'it was at work on both days');
  });
  it('tells the hours side by side from those on the clock, and those while the person was away', () => {
    const every = (name, from, to) => Array.from({ length: (to - from) / 4 + 1 }, (_, i) => said(`${name}${i}`, at(9, 10, from + i * 4), 1));
    const main = readLog(file('d/main.jsonl', [wrote(at(9, 10)), ...every('a', 0, 40)]), 'Claude');
    const helper = readLog(file('d/main/subagents/x.jsonl', [wrote(at(9, 10, 30)), ...every('b', 0, 40)]), 'Claude');
    const sum = addUp([main, helper], NOW);
    const d = day(sum, 9);
    assert.ok(Math.abs(d.work - 80 / 60) < 1e-9);
    assert.ok(Math.abs(d.on - 40 / 60) < 1e-9);
    assert.ok(Math.abs(d.helpers - 40 / 60) < 1e-9);
    assert.ok(Math.abs(d.away - 30 / 60) < 1e-9, 'away from ten minutes after the only thing they wrote');
    assert.equal(d.peak, 2);
    assert.equal(d.you, 1, 'what a helper was told is not the person');
    assert.equal(sum.longest.to - sum.longest.from, 30 * 60_000);
  });
  it('keeps two Codex chats apart that used as much in the same second', () => {
    const chat = (name, ms) => readLog(file(name, [JSON.stringify({ timestamp: new Date(at9 + ms).toISOString(), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 520 }, last_token_usage: { input_tokens: 500, output_tokens: 20 } } } })]), 'Codex');
    const one = chat('same/one.jsonl', 100);
    assert.equal(day(addUp([one, chat('same/two.jsonl', 300)], NOW), 9).tokens[4], 40);
    assert.equal(day(addUp([one, chat('same/again.jsonl', 100)], NOW), 9).tokens[4], 20, 'a chat that goes on in a new file counts once');
  });
  it('reads what Codex keeps, by the better of its two counts', () => {
    const line = (type, payload, when) => JSON.stringify({ timestamp: when, type, payload });
    const head = [line('session_meta', { cwd: '/work/shop', originator: 'codex-tui' }, at(9, 9)), line('turn_context', { model: 'gpt-6.2-sol' }, at(9, 9))];
    const total = (all) => line('event_msg', { type: 'token_count', info: { total_token_usage: { total_tokens: all }, last_token_usage: { input_tokens: 500, cached_input_tokens: 400, output_tokens: 20 } } }, at(9, 9, 1));
    const old = readLog(file('x/old.jsonl', [...head, total(520), total(520)]), 'Codex');
    assert.deepEqual(day(addUp([old], NOW), 9).tokens, [100, 400, 0, 0, 20]);
    const both = readLog(file('x/new.jsonl', [...head, total(520), line('token_usage_record', { response_id: 'r1', model: 'gpt-6.2-sol', usage: { input_tokens: 600, cached_input_tokens: 400, cache_write_input_tokens: 50, output_tokens: 30 } }, at(9, 9, 2)), total(630)]), 'Codex');
    assert.deepEqual(day(addUp([both], NOW), 9).tokens, [150, 400, 50, 0, 30]);
  });
  it('reads on where it stopped, also after half a line', () => {
    const to = file('grow.jsonl', [said('g1', at(9, 10), 1)]);
    const next = said('g2', at(9, 10, 1), 2);
    appendFileSync(to, next.slice(0, 40));
    const first = readLog(to, 'Claude');
    assert.equal(first.rows.length, 1);
    appendFileSync(to, `${next.slice(40)}\n`);
    const second = readLog(to, 'Claude', first);
    assert.equal(second.rows.length, 2);
    assert.equal(second.at, statSync(to).size);
    assert.equal(first.rows.length, 1, 'what was kept stays as it was');
  });
  it('knows a worktree and a crew copy by their project, and lumps temporary ones together', () => {
    const root = path.join(path.parse(process.cwd()).root, 'nowhere', 'shop');
    assert.equal(projectOf(path.join(root, '.claude', 'worktrees', 'x')), root);
    assert.equal(projectOf(`${root}-crew${path.sep}one`), root);
    assert.equal(projectOf(path.join(tmpdir(), 'try-1')), 'Temporary folders');
  });
  it('counts pushes from what git keeps, each once', () => {
    const git = path.join(dir, 'repo', '.git');
    mkdirSync(path.join(git, 'logs', 'refs', 'remotes', 'origin'), { recursive: true });
    const t = new Date(2026, 11, 9, 12).getTime() / 1000;
    const line = (commit, when, what) => `${'0'.repeat(40)} ${commit.repeat(40)} Ann <a@example.com> ${when} +0000\t${what}\n`;
    for (const name of ['main', 'HEAD']) writeFileSync(path.join(git, 'logs', 'refs', 'remotes', 'origin', name), line('a', t, 'update by push') + line('b', t + 60, 'fetch origin') + line('c', t - 90 * 86_400, 'update by push'));
    assert.deepEqual(pushes(git, NOW - 30 * 86_400_000), { '2026-12-09': 1 });
  });
  it('answers at once while it counts, keeps the count where only its owner can read it, and is quick the second time', async () => {
    const home = path.join(dir, 'home');
    file('home/.claude/projects/p/s.jsonl', [said('h1', new Date().toISOString(), 9)]);
    const kept = path.join(dir, 'kept', 'usage.json');
    const logs = () => logsHere(Date.now(), { env: {}, home });
    assert.equal(logs().length, 1);
    const page = counting({ file: kept, logs, every: 0 });
    assert.equal(page.look().usage, null);
    assert.equal((await page.done()).days.at(-1).tokens[4], 9);
    if (process.platform !== 'win32') assert.equal(statSync(kept).mode & 0o777, 0o600);
    assert.ok(!readFileSync(kept, 'utf8').includes('SECRET'));
    assert.equal((await counting({ file: kept, logs }).done()).days.at(-1).tokens[4], 9);
  });
});
