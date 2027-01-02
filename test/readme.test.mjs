import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pictureOf, readReadme, readmeOf } from '../tool/readme.mjs';
import { WINDOWS } from './helpers.mjs';

const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'agent-board-test-readme-')));
after(() => rmSync(base, { recursive: true, force: true }));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const said = (parts) => parts.map((one) => one.t).join('');
const all = (pieces) => pieces.map((one) => one.h ?? (one.p || one.quote ? said(one.p ?? one.quote) : one.list ? one.list.map((item) => said(item.said)).join('\n') : one.table ? [one.table.head, ...one.table.rows].flat().map(said).join('\n') : one.code ?? one.alt)).join('\n');

describe('a README as plain pieces', () => {
  it('keeps the words, the spaces between them and what is bold, and none of the signs', () => {
    const { title, what, pieces } = readReadme('# Shop\n\nA *small* shop with **bold**text, `code` and a [link](https://example.test).\n\n- one\n- [ ] two\n  - three\n\n> said\n\n| A | B |\n| - | - |\n| 1 | **2** |\n\n```js\nconst a = "**not bold**";\n```\n');
    assert.equal(title, 'Shop');
    assert.equal(what, 'A small shop with boldtext, code and a link.');
    assert.deepEqual(pieces.find((one) => one.p).p.filter((one) => one.b || one.c || one.a), [{ t: 'bold', b: 1 }, { t: 'code', c: 1 }, { t: 'link', a: 'https://example.test/' }]);
    assert.doesNotMatch(all(pieces.filter((one) => !one.code)), /[*`|\[\]>]/);
    assert.equal(pieces.find((one) => one.code).code.trim(), 'const a = "**not bold**";', 'code is shown as it is');
  });

  it('reads bold inside italics, and leaves a name_with_lines alone', () => {
    assert.equal(all(readReadme('# A\n\nIt _**means fire**_ and uses my_own_name here.\n').pieces).split('\n')[1], 'It means fire and uses my_own_name here.');
  });

  it('shows no tag, badge, comment or drawing in code', () => {
    const { what, pieces, pictures } = readReadme('<p align="center">\n    <img src="https://example.test/logo.png" alt="Logo">\n</p>\n\n# Tool\n\n[![build](https://ci.example.test/badge.svg)](https://ci.example.test)\n\n<!-- secret -->\n\nIt does one thing well for everyone.\n\n```mermaid\nflowchart LR\n```\n<script>alert(1)</script>\n<style>p{}</style>\n');
    assert.equal(what, 'It does one thing well for everyone.');
    assert.doesNotMatch(all(pieces), /[<>]|badge|secret|flowchart|alert|p\{/);
    assert.equal(pictures.length, 0, 'nothing from another site');
  });

  it('takes the first words under the title, short or not, and never the licence', () => {
    for (const [text, what] of [['# Foo\n\nA tiny shop.', 'A tiny shop.'], ['# 請求書\n\n小さなスタジオのためのアプリ。', '小さなスタジオのためのアプリ。'], ['# X\n\n- one\n\n## License\n\nReleased under a licence that you can read in the file.', null], ['# X\n\n## What it is\n\nA page that shows what is ripe in your garden.', 'A page that shows what is ripe in your garden.']]) assert.equal(readReadme(text).what, what);
  });

  it('says where a link goes when its words name another place, and hides no sign in code', () => {
    const [login] = readReadme('[https://github.com/login](https://evil.test/x)').pieces[0].p;
    assert.deepEqual(login, { t: 'https://github.com/login (evil.test)', a: 'https://evil.test/x' });
    assert.equal(readReadme('[https://github.com/a](https://github.com/b)').pieces[0].p[0].t, 'https://github.com/a');
    assert.equal(readReadme('[x](https://me:pw@ok.test/)').pieces[0].p[0].a, undefined);
    for (const text of ['```\n  npm i x \u202e\u2066// y\u200b\n```', '    npm i x \u202e\u0007// y']) assert.match(readReadme(text).pieces[0].code, /^ *npm i x \/\/ y$/);
  });

  it('makes a link only of what starts with http', () => {
    const links = readReadme('# A\n\n[a](javascript:alert(1)) [b](data:text/html,x) [c](file:///etc/passwd) [d](//evil.test) [e](https://ok.test) [f](JaVaScRiPt:x)\n').pieces.flatMap((one) => one.p ?? []).filter((one) => one.a).map((one) => one.a);
    assert.deepEqual(links, ['https://ok.test/']);
  });

  it('is quick with text made to be slow, and with a very long one', () => {
    for (const text of ['*'.repeat(50_000), '['.repeat(50_000), '<'.repeat(50_000), '_a'.repeat(30_000), '`'.repeat(50_001), '|'.repeat(50_000), `${'![a]('.repeat(9_000)}`, '<!--'.repeat(20_000), '- '.repeat(40_000), `${' '.repeat(60_000)}x`, 'word '.repeat(400_000), '**a'.repeat(20_000), `# a${' '.repeat(190_000)}b`, `a|b\n${' '.repeat(190_000)}x|`, '<a '.repeat(60_000), '<p '.repeat(60_000), '<img '.repeat(40_000), `# a ${'#'.repeat(150_000)}x`, `# a\n\n${`${' '.repeat(39)}x`.repeat(4_000)}`, '<h1>'.repeat(40_000), '<summary>'.repeat(20_000), 'a.'.repeat(60_000), `# A\n\n${'a_b*c'.repeat(10_000)}`]) {
      const began = performance.now();
      readReadme(text);
      const took = performance.now() - began;
      assert.ok(took < 1_000, `${text.slice(0, 8)} took ${Math.round(took)} ms`);
    }
  });
});

describe("a project's README and its pictures", () => {
  const make = (name, text, files = {}) => {
    const root = path.join(base, name);
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    if (text !== null) writeFileSync(path.join(root, 'README.md'), text);
    for (const [file, what] of Object.entries(files)) writeFileSync(path.join(root, file), what);
    return root;
  };

  it('gives a picture that is in the project, and nothing else', () => {
    writeFileSync(path.join(base, 'outside.png'), PNG);
    const root = make('pictures', '# P\n\nWords about this project.\n\n![ok](docs/a.png)\n\n![up](../outside.png)\n\n![abs](/etc/hosts)\n\n![far](https://example.test/x.png)\n\n![svg](docs/b.svg)\n\n![text](docs/c.png)\n\n![git](.git/d.png)\n\n![enc](%2e%2e/outside.png)\n', { 'docs/a.png': PNG, 'docs/b.svg': '<svg onload="alert(1)"/>', 'docs/c.png': 'SECRET=1' });
    mkdirSync(path.join(root, '.git'));
    writeFileSync(path.join(root, '.git', 'd.png'), PNG);
    const readme = readmeOf(root);
    const given = Array.from({ length: 20 }, (_, n) => pictureOf(root, readme, n)).filter(Boolean);
    assert.deepEqual(given.map(([type]) => type), ['image/png']);
    for (const n of [-1, 1.5, NaN, 99, 'x', '__proto__']) assert.equal(pictureOf(root, readme, n), null);
  });

  it('follows no link out of the project', { skip: WINDOWS && 'links need a right there' }, () => {
    const root = make('links', '# L\n\nWords about this project.\n\n![a](docs/link.png)\n\n![b](away/outside.png)\n');
    symlinkSync(path.join(base, 'outside.png'), path.join(root, 'docs', 'link.png'));
    symlinkSync(base, path.join(root, 'away'));
    const readme = readmeOf(root);
    assert.deepEqual([0, 1, 2].map((n) => pictureOf(root, readme, n)), [null, null, null]);
    const other = make('linked-readme', null);
    writeFileSync(path.join(base, 'private.md'), '# Private\n\nNot for anyone.\n');
    symlinkSync(path.join(base, 'private.md'), path.join(other, 'README.md'));
    assert.doesNotMatch(JSON.stringify(readmeOf(other) ?? ''), /Private|Not for/);
  });

  it('reads it again only when it changed, and knows when there is none', () => {
    const root = make('again', '# One\n\nThe first words here.\n');
    const first = readmeOf(root);
    assert.equal(readmeOf(root, first), first);
    writeFileSync(path.join(root, 'README.md'), '# One\n\nQuite other words in here now.\n');
    assert.equal(readmeOf(root, first).what, 'Quite other words in here now.');
    assert.equal(readmeOf(make('none', null)), null);
  });
});
