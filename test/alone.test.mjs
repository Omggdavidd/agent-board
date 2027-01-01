import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const run = promisify(execFile);

// Files that need each other work or break by which one is asked for first, so each of them is asked for first here.
test('every file of the tool can be the first one that is loaded', async () => {
  const folder = new URL('../tool/', import.meta.url);
  const files = readdirSync(folder).filter((file) => /^export /m.test(readFileSync(new URL(file, folder), 'utf8')) && !/\b(?:document|window)\./.test(readFileSync(new URL(file, folder), 'utf8')));
  assert.ok(files.includes('text.mjs') && files.includes('crew.mjs'));
  await Promise.all(files.map((file) => assert.doesNotReject(run(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL(file, folder).href)})`]), file)));
});
