import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DeckDocumentSchema, normalizeDeckInput } from '@dsh-ppt-studio/contracts';

const directory = process.argv[2];
if (!directory) {
  console.error('Usage: npm run test:base -- /path/to/html-ppt-studio');
  process.exit(1);
}

const readJson = (relativePath) => JSON.parse(readFileSync(resolve(directory, relativePath), 'utf8'));
const gallery = readJson('templates/gallery.json');
const fixtures = [
  'templates/saas-growth-review.json',
  'templates/product-keynote-dark.json',
  'templates/climate-research-report.json',
  'examples/slides.json',
];

for (const fixture of fixtures) {
  const input = readJson(fixture);
  const snapshot = structuredClone(input);
  const deck = normalizeDeckInput(input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(DeckDocumentSchema.parse(deck), deck);
  assert.deepEqual(normalizeDeckInput(deck), deck);
  assert.deepEqual(deck.slides.map(({ id, layout }) => [id, layout]), input.slides.map(({ id, layout }) => [id, layout]));

  const theme = gallery.styles.find(({ id }) => id === input.theme.style);
  assert.ok(theme, `Missing gallery theme for ${fixture}`);
  assert.equal(deck.theme.style, theme.id);
  assert.equal(deck.theme.family, theme.id);
  assert.equal(deck.theme.paper, input.theme.paper ?? theme.paper);
  assert.equal(deck.theme.accent, input.theme.accent ?? theme.defaultAccent);

  let convertedNotes = 0;
  let convertedCharts = 0;
  for (const [index, source] of input.slides.entries()) {
    const slide = deck.slides[index];
    if (typeof source.speakerNotes.talk === 'string') {
      assert.deepEqual(slide.speakerNotes.talk, [source.speakerNotes.talk.trim()]);
      convertedNotes += 1;
    }
    for (const list of ['blocks', 'rightBlocks']) {
      for (const [blockIndex, block] of (source[list] ?? []).entries()) {
        if (block.type !== 'chart') continue;
        const expected = block.series?.map(({ name, data, values }) => ({ name, data: data ?? values }))
          ?? [{ name: block.seriesName?.trim() || '数值', data: block.values }];
        assert.deepEqual(slide[list][blockIndex].series, expected);
        if (block.values || block.series?.some(({ values }) => values !== undefined)) convertedCharts += 1;
      }
    }
  }
  console.log(`${fixture}: ${deck.slides.length} slides, ${convertedNotes} legacy notes, ${convertedCharts} legacy charts, theme ${deck.theme.family}.`);
}
console.log(`Base deck compatibility passed: ${fixtures.length} originals parsed and round-tripped.`);
