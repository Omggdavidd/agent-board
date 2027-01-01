import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { openLog } from '../tool/git.mjs';
import { bring } from '../tool/packages.mjs';
import { git } from './helpers.mjs';

/** A project with a package of its own inside, its packages installed, and a new worktree without them. */
function project(more = () => {}) {
  const top = mkdtempSync(path.join(tmpdir(), 'packages-'));
  const [root, dir] = [path.join(top, 'mine'), path.join(top, 'new')];
  const write = (file, text, at = root) => { mkdirSync(path.dirname(path.join(at, file)), { recursive: true }); writeFileSync(path.join(at, file), text); };
  mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  write('.gitignore', 'node_modules\n');
  write('pnpm-lock.yaml', 'one');
  write('packages/a/package.json', '{}');
  git(root, 'add', '.');
  git(root, '-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-qm', 'x');
  write('node_modules/left/index.js', 'left');
  write('node_modules/left/node_modules/inner/index.js', 'inner');
  write('packages/a/node_modules/right/index.js', 'right');
  symlinkSync('../packages/a', path.join(root, 'node_modules/a'));
  git(root, 'worktree', 'add', '-q', '--detach', dir);
  more({ top, root, dir, write });
  return { top, root, dir, log: openLog(root) };
}
// A plain copy, as not every disk in a test can share.
const plain = { flags: [], copy: async ([from, to]) => { cpSync(from, to, { recursive: true, verbatimSymlinks: true }); return true; } };
async function tried(more, options = plain) {
  const one = project(more);
  after(() => rmSync(one.top, { recursive: true, force: true }));
  return { brought: await bring(one.log, one.root, one.dir, options), has: (file) => existsSync(path.join(one.dir, file)), read: (file) => readFileSync(path.join(one.dir, file), 'utf8'), ...one };
}

test('a new folder gets the installed packages of the person\'s own, those of its inner packages too', async () => {
  const one = await tried();
  assert.equal(one.brought, true);
  assert.equal(one.read('node_modules/left/node_modules/inner/index.js'), 'inner');
  assert.equal(one.read('packages/a/node_modules/right/index.js'), 'right');
  writeFileSync(path.join(one.dir, 'node_modules/left/index.js'), 'changed there');
  assert.equal(readFileSync(path.join(one.root, 'node_modules/left/index.js'), 'utf8'), 'left', 'what an agent changes there is not changed here');
  writeFileSync(path.join(one.dir, 'packages/a/own.js'), 'x');
  assert.ok(one.has('node_modules/a/own.js') && !existsSync(path.join(one.root, 'packages/a/own.js')), 'a link between packages stays in its own folder');
});

test('they are left where they are when they are for something else, or lead back', async () => {
  assert.equal((await tried(({ dir, write }) => write('pnpm-lock.yaml', 'two', dir))).brought, false, 'another lock file');
  assert.equal((await tried(({ dir, write }) => write('yarn.lock', 'x', dir))).brought, false, 'one more lock file');
  assert.equal((await tried(({ root, dir }) => { rmSync(path.join(root, 'pnpm-lock.yaml')); rmSync(path.join(dir, 'pnpm-lock.yaml')); })).brought, false, 'no lock file');
  const led = await tried(({ root }) => symlinkSync(path.join(root, 'packages/a'), path.join(root, 'node_modules/b')));
  assert.equal(led.brought, false, 'a link by its full path');
  assert.ok(!led.has('node_modules'));
  assert.equal((await tried(({ root }) => { mkdirSync(path.join(root, 'node_modules/.bin')); symlinkSync('/usr/bin/true', path.join(root, 'node_modules/.bin/t')); })).brought, false, 'a command by its full path');
  assert.equal((await tried(({ root }) => symlinkSync('../../elsewhere', path.join(root, 'node_modules/b')))).brought, false, 'a link out of the project');
  assert.equal((await tried(({ root }) => utimesSync(path.join(root, 'pnpm-lock.yaml'), new Date(), new Date(Date.now() + 60_000)))).brought, false, 'a pull without an install');
  const behind = await tried(({ top, dir }) => { rmSync(path.join(dir, 'packages/a'), { recursive: true }); mkdirSync(path.join(top, 'outside')); symlinkSync(path.join(top, 'outside'), path.join(dir, 'packages/a')); });
  assert.equal(behind.brought, false, 'a commit that puts a link there');
  assert.ok(!existsSync(path.join(behind.top, 'outside/node_modules')));
  assert.equal((await tried(({ root }) => { rmSync(path.join(root, 'node_modules'), { recursive: true }); rmSync(path.join(root, 'packages/a/node_modules'), { recursive: true }); })).brought, false, 'nothing installed');
  assert.equal((await tried(() => {}, { flags: null })).brought, false, 'a computer that cannot share');
});

test('half of them is none', async () => {
  let times = 0;
  const one = await tried(() => {}, { flags: [], copy: (args) => ((times += 1) === 2 ? false : plain.copy(args)) });
  assert.equal(one.brought, false);
  assert.ok(!one.has('node_modules') && !one.has('packages/a/node_modules'));
});

test('on a disk that can share, it works for real', { skip: !['darwin', 'linux'].includes(process.platform) }, async () => {
  const one = await tried(() => {}, {});
  assert.equal(one.brought, one.has('node_modules/left/index.js'), 'all of it, or nothing');
  if (process.platform === 'darwin') assert.equal(one.brought, true);
});

test('on a Mac they are shared in one go, with links and times as they were', { skip: process.platform !== 'darwin' }, async () => {
  const at = new Date('2026-01-02T03:04:05Z');
  const one = await tried(({ root }) => utimesSync(path.join(root, 'node_modules/left/index.js'), at, at), {});
  assert.equal(one.brought, true);
  assert.equal(one.read('packages/a/node_modules/right/index.js'), 'right');
  assert.equal(statSync(path.join(one.dir, 'node_modules/left/index.js')).mtimeMs, at.getTime());
  assert.ok(lstatSync(path.join(one.dir, 'node_modules/a')).isSymbolicLink());
  writeFileSync(path.join(one.dir, 'node_modules/left/index.js'), 'changed there');
  assert.equal(readFileSync(path.join(one.root, 'node_modules/left/index.js'), 'utf8'), 'left');
});
