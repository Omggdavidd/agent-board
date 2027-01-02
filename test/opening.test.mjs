import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { openingPage } from '../tool/app.mjs';
import { dice, lands, squares } from '../tool/home-scene.mjs';
import { MARK } from '../tool/home-minis.mjs';

const light = ([r, g, b]) => { const [x, y, z] = [r, g, b].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };

describe('the covers', () => {
  it('are the same every time, and another at night', () => {
    assert.deepEqual(squares('shop'), squares('shop'));
    assert.notDeepEqual(squares('shop'), squares('shop', { lit: true }));
    assert.equal(dice('a')(), dice('a')());
    for (const lit of [true, false]) for (let land = 0; land < 12; land += 1) assert.ok(squares(`p${land}`, { lit, land }).flat().every((one) => one.length === 3 && one.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)));
  });

  it('give no two projects the same land while there are enough', () => {
    const names = Array.from({ length: 12 }, (_, i) => `project-${i}`);
    assert.equal(new Set(lands(names).values()).size, 12);
    assert.deepEqual([...lands(names)].sort(), [...lands([...names].reverse())].sort(), 'in whatever order they come');
    assert.equal(lands([...names, ...names.map((one) => `${one}b`)]).size, 24);
  });

  it('leave a name of two lines readable', () => {
    for (const lit of [true, false]) for (let i = 0; i < 48; i += 1) {
      for (const row of squares(`p${i}`, { lit, land: i % 12 }).slice(3, 17)) for (const one of row.slice(4, 78)) assert.ok((light([251, 248, 243]) + 0.05) / (light(one) + 0.05) >= 4.5, `p${i} ${lit} ${one}`);
    }
  });
});

describe('the opening', () => {
  it('is one page that loads nothing, says who made it and can be read as code', async () => {
    const page = openingPage();
    assert.doesNotMatch(page, /src=|href=|https?:\/\/(?!www\.w3\.org\/2000\/svg)|^import |^export /m);
    assert.match(page, /default-src 'none'/);
    assert.match(page, /Design by David Amaefula/);
    assert.match(page, /@omggdavidd/);
    for (const name of ['claude', 'codex', 'grok', 'anti']) assert.match(page, new RegExp(`--${name}:#[0-9a-f]{6};`));
    const code = /<script type="module">([\s\S]*)<\/script>/.exec(page)[1];
    assert.doesNotThrow(() => new Function(`return async () => {${code}}`));
  });

  it('draws the board\'s character in the window as on the page: each sign has a color there', () => {
    const window = readFileSync(new URL('../tool/app-window.mjs', import.meta.url), 'utf8');
    for (const sign of new Set(MARK.join('').replaceAll('.', ''))) assert.ok(window.includes(`@\\"${sign}\\": `) || window.includes(`@"${sign}": `), sign);
    assert.ok(MARK.every((row) => row.length === 16));
  });
});
