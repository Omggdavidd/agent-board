import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { openLog } from '../tool/git.mjs';
import { serve } from '../tool/page.mjs';
import { exec, git, repo, team } from './helpers.mjs';

const at = (root, file) => path.join(root, file);
const read = (root, file) => readFileSync(at(root, file), 'utf8');
function put(root, file, text) {
  mkdirSync(path.dirname(at(root, file)), { recursive: true });
  writeFileSync(at(root, file), text);
}

describe('init', { concurrency: 4 }, () => {
  it("adds to a repository's own hooks and rules, twice is the same as once, and uninstall puts them back", async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    const settings = `${JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'echo mine' }] }], Stop: [] } }, null, 4)}\n`;
    put(alex, '.claude/settings.json', settings);
    put(alex, 'AGENTS.md', '# Rules\n\nUse tabs. Cost: $& and $1.\n');
    git(alex, 'add', '-A');
    git(alex, 'commit', '-q', '-m', 'own');
    assert.equal((await exec(alex, ['init'])).code, 0);
    const merged = JSON.parse(read(alex, '.claude/settings.json'));
    assert.deepEqual(merged.permissions, { allow: ['Bash(ls)'] });
    assert.equal(merged.hooks.SessionStart[0].hooks[0].command, 'echo mine', 'theirs stays first: Codex counts by position');
    assert.equal(merged.hooks.SessionStart.length, 2);
    assert.match(read(alex, 'AGENTS.md'), /^# Rules\n\nUse tabs\. Cost: \$& and \$1\.\n\n<!-- agent-board:start -->/);
    const once = git(alex, 'status', '--porcelain') + read(alex, '.claude/settings.json') + read(alex, 'AGENTS.md');
    assert.equal((await exec(alex, ['init'])).code, 0);
    assert.equal(git(alex, 'status', '--porcelain') + read(alex, '.claude/settings.json') + read(alex, 'AGENTS.md'), once);

    assert.match((await exec(alex, ['uninstall'])).out, /Nothing was changed/);
    assert.ok(existsSync(at(alex, '.agent-board')));
    assert.equal((await exec(alex, ['uninstall', '--yes'])).code, 0);
    assert.equal(read(alex, '.claude/settings.json'), settings);
    assert.equal(read(alex, 'AGENTS.md'), '# Rules\n\nUse tabs. Cost: $& and $1.\n');
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('only looks with --dry-run', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    assert.match((await exec(alex, ['init', '--dry-run'])).out, /Would write:[\s\S]*AGENTS\.md[\s\S]*Would start the board/);
    assert.equal(git(alex, 'status', '--porcelain'), '');
    assert.equal(git(remote, 'for-each-ref', 'refs/agent-board'), '');
  });

  it("stops before changing anything when a file isn't what it expects", async () => {
    for (const [file, text] of [['.claude/settings.json', '{ // note\n}'], ['.codex/hooks.json', '{"hooks":[]}'], ['.codex/hooks.json', '{"hooks":{"SessionStart":{}}}'], ['AGENTS.md', 'x\n<!-- agent-board:start -->\nhalf']]) {
      const { remote, clones: [alex] } = repo({ people: ['Alex'] });
      put(alex, file, text);
      const before = git(alex, 'status', '--porcelain', '-uall');
      const { code, err } = await exec(alex, ['init']);
      assert.equal(code, 1);
      assert.match(err, /Nothing was changed/);
      assert.equal(git(alex, 'status', '--porcelain', '-uall'), before);
      assert.equal(read(alex, file), text);
      assert.equal(git(remote, 'for-each-ref', 'refs/agent-board'), '');
    }
  });

  it("won't follow a link out of the repository", async () => {
    const { dir, clones: [alex] } = repo({ people: ['Alex'] });
    put(dir, 'outside/AGENTS.md', 'private\n');
    symlinkSync(at(dir, 'outside/AGENTS.md'), at(alex, 'AGENTS.md'));
    assert.match((await exec(alex, ['init'])).err, /leads outside this repository/);
    assert.equal(read(dir, 'outside/AGENTS.md'), 'private\n');
    const { clones: [sam] } = repo({ people: ['Sam'] });
    put(sam, 'docs/rules.md', 'shared\n');
    symlinkSync('docs/rules.md', at(sam, 'AGENTS.md'));
    assert.equal((await exec(sam, ['init'])).code, 0);
    assert.match(read(sam, 'docs/rules.md'), /^shared\n\n<!-- agent-board:start -->/);
  });

  it('leaves the repository alone when the remote says no', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    writeFileSync(path.join(remote, 'hooks/pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    assert.equal((await exec(alex, ['init'])).code, 1);
    assert.equal(git(alex, 'status', '--porcelain'), '');
  });

  it('starts one board when two people set it up at once', async () => {
    const { remote, clones } = repo({ people: ['Alex', 'Sam', 'Kai'] });
    const results = await Promise.all(clones.map((clone) => exec(clone, ['init'])));
    assert.deepEqual(results.map((r) => r.code), [0, 0, 0], results.map((r) => r.err).join('\n'));
    assert.equal(git(remote, 'rev-list', '--count', '--max-parents=0', 'refs/agent-board/log'), '1');
  });

  it('can keep the board on a branch, without starting builds', async () => {
    const { remote, clones: [alex] } = repo({ people: ['Alex'] });
    await exec(alex, ['init', '--branch']);
    await exec(alex, ['claim', 'a']);
    assert.match(git(remote, 'log', '-1', '--format=%s', 'agent-board'), /Alex claimed a \[skip ci\]/);
  });

  it('works alone, with no remote', async () => {
    const { clones: [alex] } = repo({ people: ['Alex'] });
    git(alex, 'remote', 'remove', 'origin');
    assert.match((await exec(alex, ['init'])).out, /this computer only/);
    assert.equal((await exec(alex, ['claim', 'a'])).code, 0);
    const { out } = await exec(alex, ['doctor']);
    assert.match(out, /ok\s+You write as Alex/);
    assert.match(out, /claude hasn't run them/);
  });
});

describe('the page', () => {
  it('reads, answers only to its own address, and never runs what others wrote', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a', '--title', '<img src=x onerror=alert(1)>']);
    const page = await serve(openLog({ cwd: alex, ref: 'refs/agent-board/log', remote: 'origin' }), 0);
    try {
      const board = await (await fetch(`${page.url}/board.json`)).json();
      assert.equal(board.groups.working[0].holder, 'Alex');
      const home = await fetch(page.url);
      assert.match(home.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/);
      assert.ok(!/innerHTML|insertAdjacent|document\.write/.test(await (await fetch(`${page.url}/page.js`)).text()));
      assert.equal((await fetch(page.url, { method: 'POST' })).status, 405);
      const { request } = await import('node:http');
      const status = await new Promise((resolve) => request(page.url, { headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).end());
      assert.equal(status, 403);
    } finally {
      page.close();
    }
  });
});
