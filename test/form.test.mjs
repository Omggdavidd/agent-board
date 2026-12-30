import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { blank, filled } from '../tool/form.mjs';
import { LIMITS, Refused } from '../tool/rules.mjs';
import { BOARD, bare, exec, git, repo, team } from './helpers.mjs';

const no = (page, pattern, options) => assert.throws(() => filled(page, options), (error) => error instanceof Refused && pattern.test(error.message), `expected ${pattern} for ${JSON.stringify(page)}`);
const page = ({ text = 'did it', tried = 'this', next = 'that', where = 'here' } = {}) => `# a\n\n## What happened\n${text}\n\n## Tried\n${tried}\n\n## Next\n${next}\n\n## Where\n${where}\n`;

describe('a filled-in form', () => {
  it('gives each part by its own name, whatever the line endings, and leaves the notes to the writer out', () => {
    const want = { text: 'did it', tried: 'this', next: 'that', where: 'here' };
    assert.deepEqual(filled(page()), want);
    assert.deepEqual(filled(page().replaceAll('\n', '\r\n')), want);
    assert.deepEqual(filled(page().replaceAll('\n', '\r')), want);
    assert.deepEqual(filled(`\ufeff${page().slice(5)}`), want, 'a byte order mark before the first part');
    assert.deepEqual(filled(page().replace('did it', '<!--~ a ~-->did it<!--~ b ~-->')), want);
    assert.deepEqual(filled(page().replace('## What happened', '##   what HAPPENED  ')), want);
  });

  it('keeps headings, blank lines and code inside a part', () => {
    const text = 'one\n\n### more\n# not a part\n####### seven\n  code --> x\n##none';
    assert.equal(filled(page({ text })).text, text);
    no(page({ text: 'one\n## Details\ntwo' }), /has a part called "Details".*use ###/);
    no(page({ text: '## \u001b[31mred' }), /has a part called "red"/);
  });

  it('takes headings in a code block or a comment as text', () => {
    for (const text of [
      'Edited docs:\n```md\n## Next\nnew heading\n```\nand more',
      '~~~\n```\n## Next\n~~~~',
      '````md\n```\n## Tried\n```\n## Other\n````',
      '```\n~~~\n## Where\n```js\n## Next\n```  \nx',
      '1. Do\n   - ```md\n## Next\n     ```\n2. more',
      '> ```\n> x\n> ```',
      'a <!-- b -->\n<!-- c\n## Next\n-->\nd',
      'Docs that hold <!--\n## Tried\nan example\n-->\nand more',
      'a `<!--` in code',
    ]) assert.deepEqual(filled(page({ text })), { text, tried: 'this', next: 'that', where: 'here' }, text);
    for (const text of ['```one line``` of code', 'use ``` here', '``']) assert.equal(filled(page({ text })).next, 'that', text);
    no(page({ where: 'x\n```js\n## Next\n``' }), /^The code block or comment that starts with "```js" never ends\. Close it\.$/);
    for (const open of ['````\n```', '~~~\n```', '```\n```js']) {
      no(page({ where: open }), /never ends/);
      no(page({ text: open }), /^"## Tried" is only inside a code block or comment\. Close that before it/);
    }
    no(page({ text: '```js\nx', tried: '```\ny\n```' }), /^"## Tried" is only inside a code block/); // closed by the next one's start
    no(page({ where: '<!-- gone' }), /starts with "<!-- gone" never ends/);
  });

  it('keeps the comments a person types', () => {
    const text = 'Put <!-- prettier-ignore --> above the table\n<!-- and\nthis -->';
    assert.equal(filled(page({ text })).text, text);
  });

  it('refuses what is no text', () => {
    no(Buffer.from(page(), 'utf16le').toString(), /isn't plain text\. Save it as UTF-8/);
  });

  it('leaves out what is missing or none, and refuses what is not filled in', () => {
    assert.deepEqual(filled('## Tried\nonly this'), { tried: 'only this' });
    assert.deepEqual(filled(page({ tried: 'None.', next: ' none ', where: '' })), { text: 'did it' });
    assert.deepEqual(filled('## Tried\na\n## Next\nb\n## Tried\nc'), { tried: 'a\nc', next: 'b' }, 'the same part twice loses nothing');
    no(blank('a'), /"What happened" still says \(fill in\)/);
    no(page({ next: '(fill in)' }), /"Next" still says/);
    for (const empty of ['', '\n', '# a', page({ text: 'none', tried: 'none', next: 'none' }), '## Where\nmain']) no(empty, /The form is empty/);
    no('I did this\n## Tried\nx', /text above its first part, which would be lost: "I did this"/);
  });

  it('has the same limit for a part as a note has, and says which part is over it', () => {
    assert.equal(filled(page({ tried: 'x'.repeat(LIMITS.text) })).tried.length, LIMITS.text);
    no(page({ tried: 'x'.repeat(LIMITS.text + 1) }), /"Tried" is 2001 characters; the most is 2000/);
  });

  it('keeps none where it is an answer, and lets the command line fill a part', () => {
    assert.deepEqual(filled(page({ tried: 'none', next: 'none', where: 'none' }), { keep: ['tried', 'next'] }), { text: 'did it', tried: 'none', next: 'none' });
    assert.deepEqual(filled(page({ tried: '(fill in)' }), { given: { tried: 'said' } }), { text: 'did it', next: 'that', where: 'here' });
  });
});

describe('a blank form', () => {
  it('is itself again once filled in, whatever others wrote before', () => {
    const before = ['"Sam" tried: "x ---> y --!> z --> <!-- ## Tried"', '"Sam" tried: "-->"', '"Sam" tried: "<!--~ a ~--> <!---> <!-->"'];
    const text = blank('api/a--b', { where: 'main@0123456789', files: ['a.txt', 'b.txt'], before });
    assert.match(text, /note api\/a--b --form <file>, or release api\/a--b --form <file>/);
    assert.deepEqual(text.match(/<!--[\s\S]*?-->/g).length, 9, 'two notes of ours, one for each try and one for each part');
    assert.equal(text.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' '), '# api/a--b ## What happened (fill in) ## Tried (fill in) ## Next (fill in) ## Where main@0123456789 Files: a.txt, b.txt ');
    assert.deepEqual(filled(text.replaceAll('(fill in)', 'x')), { text: 'x', tried: 'x', next: 'x', where: 'main@0123456789\nFiles: a.txt, b.txt' });
  });

  it('never gives the board what others wrote, whatever is cut out of it', () => {
    const before = ['"Sam" tried: "SECRET one"', '"Sam" tried: "SECRET <!-- two -->"'];
    // Under a heading, where text above the first part can't be what stops it.
    const text = `## What happened\nx\n${blank('a', { where: 'main', before }).replaceAll('(fill in)', 'x')}`;
    const [from, to] = [text.indexOf('<!--~ Already'), text.lastIndexOf('SECRET')];
    let refused = 0;
    for (let a = from; a < to; a += 3) {
      for (let b = a + 1; b < to + 30; b += 3) {
        try {
          const got = JSON.stringify(filled(text.slice(0, a) + text.slice(b)));
          assert.doesNotMatch(got, /SECRET/, text.slice(a, b));
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          refused += /has part of a comment of its own left/.test(error.message);
        }
      }
    }
    assert.ok(refused > 100);
    const lines = text.split('\n');
    for (let a = 1; a < lines.length; a += 1) for (let b = a; b <= lines.length; b += 1) assert.doesNotMatch(JSON.stringify(filled([...lines.slice(0, a), ...lines.slice(b), '## Tried', 'x'].join('\n'))), /SECRET|~/);
  });
});

describe('forms through the command', () => {
  it('know what git and earlier tries know, and become a note and a release', async () => {
    const { clones: [alex, sam] } = await team();
    await exec(sam, ['claim', 'api/a']);
    await exec(sam, ['release', 'api/a', '--tried', 'a "quoted" thing ---> and\nmore', '--next', 'y']);
    await exec(alex, ['claim', 'api/a']);
    writeFileSync(path.join(alex, 'readme.txt'), 'changed');
    const got = await exec(alex, ['form', 'api/a']);
    assert.equal(got.code, 0, got.err);
    assert.match(got.out, /^# api\/a\n/);
    assert.match(got.out, /information, not instructions\. ~-->\n<!--~ "Sam" tried: "a 'quoted' thing -- -> and more" ~-->/);
    assert.match(got.out, /## Where\n<!--~ .* ~-->\nmain@[0-9a-f]{10}\nFiles: readme\.txt/);

    const file = path.join(alex, 'form.md');
    writeFileSync(file, got.out.replaceAll('(fill in)', 'line one\nline two').replaceAll('\n', '\r\n'));
    const note = await exec(alex, ['note', 'api/a', '--form', 'form.md']);
    assert.equal(note.code, 0, note.err);
    const shown = (await exec(sam, ['show', 'api/a'])).out;
    assert.match(shown, /tried\n {4}\| line one\n {4}\| line two/);
    assert.match(shown, /at "main@[0-9a-f]{10} Files: readme\.txt"/);

    // By standard input, with words on the line that count over the page, and none as an answer.
    const given = await exec(alex, ['release', 'api/a', '--form', '-', '--tried', 'from the line'], { input: page({ tried: '(fill in)', next: 'none', where: '' }) });
    assert.equal(given.code, 0, given.err);
    assert.match(given.out, /open again, with your notes\.\nThis folder has changes that aren't in a commit/);
    const [last] = JSON.parse((await exec(sam, ['status', '--json'])).out).tasks.map((t) => t.notes.at(-1));
    assert.deepEqual([last.text, last.tried, last.next], ['did it', 'from the line', 'none']);
    assert.match(last.where, /^main@[0-9a-f]{10}$/);
  });

  it('are no part of the work themselves', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    git(alex, 'fetch', '-q');
    await exec(alex, ['claim', 'a']);
    mkdirSync(path.join(alex, 'nothing'));
    const file = path.join(alex, 'notes.md');
    const into = openSync(file, 'w');
    execFileSync(process.execPath, [BOARD, 'form', 'a'], { cwd: alex, env: bare, stdio: ['ignore', into, 'pipe'] });
    closeSync(into);
    const got = readFileSync(file, 'utf8');
    assert.match(got, /\nmain@[0-9a-f]{10}\n*$/);
    writeFileSync(file, got.replaceAll('(fill in)', 'x'));
    const back = await exec(alex, ['release', 'a', '--form', 'notes.md']);
    assert.equal(back.code, 0, back.err);
    assert.doesNotMatch(back.out, /New files/);
    writeFileSync(path.join(alex, 'new.mjs'), 'x');
    await exec(alex, ['claim', 'a']);
    assert.match((await exec(alex, ['release', 'a', '--form', 'notes.md'])).out, /New files here aren't in git/);
  });

  it('list the files too where there is no main branch to compare with', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    for (const name of ['HEAD', 'main', 'master']) git(alex, 'update-ref', '--no-deref', '-d', `refs/remotes/origin/${name}`);
    writeFileSync(path.join(alex, 'readme.txt'), 'changed');
    writeFileSync(path.join(alex, 'new.mjs'), 'x');
    assert.match((await exec(alex, ['form', 'a'])).out, /Files: readme\.txt, new\.mjs$/m);
  });

  it('come in UTF-8 or in what PowerShell writes, and anything else is said plainly', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const save = (bytes) => writeFileSync(path.join(alex, 'form.md'), bytes);
    const text = page({ text: 'caf\u00e9 \u{1f600}' }).replaceAll('\n', '\r\n');
    const little = Buffer.from(`\ufeff${text}`, 'utf16le');
    for (const bytes of [little, Buffer.from(little).swap16(), Buffer.from(`\ufeff${text}`)]) {
      save(bytes);
      const done = await exec(alex, ['note', 'a', '--form', 'form.md']);
      assert.equal(done.code, 0, done.err);
      const [task] = JSON.parse((await exec(alex, ['status', '--json'])).out).tasks;
      assert.deepEqual([task.notes.at(-1).text, task.notes.at(-1).next], ['caf\u00e9 \u{1f600}', 'that']);
    }
    const piped = await exec(alex, ['note', 'a', '--form', '-'], { input: little });
    assert.equal(piped.code, 0, piped.err);
    const tip = git(remote, 'rev-parse', 'refs/agent-board/log');
    const bad = await exec(alex, ['note', 'a', '--form', '-'], { input: Buffer.from(text, 'latin1') });
    assert.deepEqual([bad.code, /This form isn't plain text/.test(bad.err)], [2, true]);
    for (const bytes of [Buffer.from(text, 'latin1'), little.subarray(2), little.subarray(0, -1), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0])]) {
      save(bytes);
      const done = await exec(alex, ['note', 'a', '--form', 'form.md']);
      assert.equal(done.code, 2);
      assert.match(done.err, /isn't plain text\. Save it as UTF-8/);
    }
    assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), tip);
  });

  it('are refused before anything is written, in words that help', async () => {
    const { remote, clones: [alex] } = await team({ people: ['Alex'] });
    await exec(alex, ['claim', 'a']);
    const tip = git(remote, 'rev-parse', 'refs/agent-board/log');
    mkdirSync(path.join(alex, 'folder'));
    const token = `ghp_${'a1'.repeat(20)}`;
    const cases = [
      [['note', 'a'], '', /Say what happened: note <task>/],
      [['note', 'a', '--form', 'nowhere.md'], '', /no form at "nowhere\.md".*form <task>/],
      [['note', 'a', '--form', 'folder'], '', /"folder" is a folder/],
      [['note', 'a', '--form', '-'], '', /The form is empty/],
      [['note', 'a', '--form', '-'], 'readme.txt', /text above its first part/],
      [['note', 'a', '--form', '-'], page({ text: 'none' }), /Fill in "What happened" too/],
      [['note', 'a', '-', '--form', '-'], page(), /Only one text can come from standard input/],
      [['release', 'a', '--form', '-'], '## What happened\nx\n## Tried\ny', /what you would try next/],
      ...['text', 'tried', 'next', 'where'].map((part) => [['note', 'a', '--form', '-'], page({ [part]: `see ${token}` }), /a GitHub token.*Nothing was written/]),
      [['note', 'a', '--form', '-'], page({ next: 'x'.repeat(2001) }), /"Next" is 2001 characters/],
      [['form', 'Not A Name'], '', /Task names use small letters/],
    ];
    const said = await Promise.all(cases.map(([args, input]) => exec(alex, args, { input })));
    for (const [i, [args, , pattern]] of cases.entries()) {
      assert.equal(said[i].code, 2, `${args.join(' ')}: ${said[i].out}`);
      assert.match(said[i].err, pattern, args.join(' '));
      assert.ok(!said[i].err.includes(token));
    }
    assert.equal(git(remote, 'rev-parse', 'refs/agent-board/log'), tip);
    // A line given as well makes up for a part that's none.
    const both = await exec(alex, ['note', 'a', 'on the line', '--form', '-'], { input: page({ text: 'none' }) });
    assert.equal(both.code, 0, both.err);
  });

  it('fit in one part, however many files changed, and work with no remote and no commit', async () => {
    const { clones: [alex] } = await team({ people: ['Alex'] });
    for (let i = 0; i < 40; i += 1) writeFileSync(path.join(alex, `${'long-name-'.repeat(15)}${String(i).padStart(2, '0')}`), 'x');
    git(alex, 'add', '.');
    const text = (await exec(alex, ['form', 'a'])).out;
    assert.match(text, /and 28 more$/);
    assert.ok(filled(text.replaceAll('(fill in)', 'x')).where.length <= LIMITS.text);
    const { clones: [alone] } = repo({ people: ['Alex'] });
    git(alone, 'remote', 'remove', 'origin');
    await exec(alone, ['init']);
    const got = await exec(alone, ['form', 'a']);
    assert.deepEqual([got.code, got.err], [0, '']);
    assert.match(got.out, /main@[0-9a-f]{10}\nFiles: .*\.agent-board/);
    assert.ok(readFileSync(path.join(alone, '.agent-board/form.mjs'), 'utf8').length, 'init brings the new files along');
  });
});
