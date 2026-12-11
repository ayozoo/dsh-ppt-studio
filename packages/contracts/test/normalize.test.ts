import { describe, expect, it } from 'vitest';
import { DeckDocumentSchema } from '../src/deck.schema.js';
import { DeckImportSchema, normalizeDeckInput } from '../src/normalize.js';
import { cover, deck } from './fixtures.js';

const funnelStages = [
  { label: 'Trials', value: '100', rate: '100%', pct: 100 },
  { label: 'Sales', value: '40', rate: '40%', pct: 40 },
];
const chart = {
  id: 'chart',
  type: 'chart',
  chartType: 'donut',
  title: 'Distribution',
  labels: ['A', 'B'],
};
const contrastSplit = {
  ...cover,
  layout: 'contrast-split',
  leftPanel: { title: 'Inputs', colALabel: 'A', colBLabel: 'B', colA: [], colB: [] },
};

function importWithSlide(slide: unknown) {
  return { ...deck, slides: [slide] };
}

describe('legacy deck normalization', () => {
  it('fills missing version/theme values and wraps legacy notes without splitting the text', () => {
    const input = {
      deckTitle: deck.deckTitle,
      theme: { family: 'pitch-dark' },
      slides: [
        {
          ...cover,
          layout: 'funnel',
          stagesFunnel: funnelStages,
          speakerNotes: { purpose: cover.speakerNotes.purpose, talk: 'Line one\nLine two' },
        },
      ],
    };
    const before = structuredClone(input);
    const parsed = normalizeDeckInput(input);
    expect(input).toEqual(before);
    expect(parsed).toMatchObject({
      schemaVersion: 'ppt-deck.1',
      theme: { style: 'pitch-dark', family: 'pitch-dark', accent: '#38bdf8', paper: '#0b1220' },
      slides: [
        { stages: funnelStages, speakerNotes: { talk: ['Line one\nLine two'], transition: '' } },
      ],
    });
    expect(parsed.slides[0]).not.toHaveProperty('stagesFunnel');
    expect(normalizeDeckInput(parsed)).toEqual(parsed);
    expect(DeckDocumentSchema.parse(parsed)).toEqual(parsed);
  });

  it.each([
    ['swiss', '#fafaf8', '#1d4ed8'],
    ['magazine', '#f6f2ea', '#9f1239'],
    ['minimal', '#ffffff', '#1d4ed8'],
    ['pitch-dark', '#0b1220', '#38bdf8'],
    ['academic', '#fcfbf7', '#166534'],
    ['bento-warm', '#f7f4ef', '#c2410c'],
  ])('uses the default paper and accent for %s', (style, paper, accent) => {
    expect(normalizeDeckInput({ ...deck, theme: { style } }).theme).toMatchObject({
      style,
      family: style,
      paper,
      accent,
    });
  });

  it('uses explicit theme colors first, custom tokens next and builtin paper for builtin themes', () => {
    const customTokens = {
      name: 'Extracted',
      paper: '#fff',
      grey1: '#ddd',
      line: '#666',
      lineSubtle: '#aaa',
      textPrimary: '#000',
      textSecondary: '#111',
      textHelper: '#222',
      accent: '#0af',
      accentInk: '#fff',
      fontDisplay: 'serif',
      radiusCard: 5,
      isDark: false,
    };
    expect(
      normalizeDeckInput({ ...deck, theme: { style: 'custom', customTokens } }).theme,
    ).toMatchObject({ paper: '#fff', accent: '#0af' });
    expect(
      normalizeDeckInput({ ...deck, theme: { style: 'swiss', customTokens } }).theme,
    ).toMatchObject({ paper: '#fafaf8', accent: '#0af' });
    expect(
      normalizeDeckInput({
        ...deck,
        theme: { style: 'custom', customTokens, paper: '#111', accent: '#a50' },
      }).theme,
    ).toMatchObject({ paper: '#111', accent: '#a50' });
    expect(
      DeckImportSchema.safeParse({ ...deck, theme: { style: 'swiss', paper: null } }).success,
    ).toBe(false);
  });

  it('converts the two chart aliases in both types of block lists', () => {
    const rootValues = { ...chart, values: [40, 60], seriesName: '  Channel mix  ' };
    const parsed = normalizeDeckInput({
      ...deck,
      slides: [
        { ...cover, layout: 'compose', blocks: [rootValues] },
        {
          ...contrastSplit,
          id: 'split',
          rightBlocks: [{ ...chart, series: [{ name: 'Revenue', values: [0, 2.5] }] }],
        },
      ],
    });
    expect(parsed.slides[0]).toHaveProperty('blocks.0.series', [
      { name: 'Channel mix', data: [40, 60] },
    ]);
    expect(parsed.slides[0]).not.toHaveProperty('blocks.0.values');
    expect(parsed.slides[0]).not.toHaveProperty('blocks.0.seriesName');
    expect(parsed.slides[1]).toHaveProperty('rightBlocks.0.series', [
      { name: 'Revenue', data: [0, 2.5] },
    ]);
    expect(
      normalizeDeckInput(
        importWithSlide({ ...cover, layout: 'compose', blocks: [{ ...chart, values: [0, 1] }] }),
      ).slides[0],
    ).toHaveProperty('blocks.0.series.0.name', '数值');
  });

  it.each([
    [
      { ...cover, layout: 'funnel', stages: funnelStages, stagesFunnel: funnelStages },
      ['slides', 0, 'stagesFunnel'],
    ],
    [
      {
        ...cover,
        layout: 'compose',
        blocks: [{ ...chart, series: [{ name: 'n', data: [1, 2] }], values: [1, 2] }],
      },
      ['slides', 0, 'blocks', 0, 'values'],
    ],
    [
      {
        ...contrastSplit,
        rightBlocks: [{ ...chart, series: [{ name: 'n', data: [1, 2], values: [1, 2] }] }],
      },
      ['slides', 0, 'rightBlocks', 0, 'series', 0, 'values'],
    ],
  ])('rejects duplicate aliases even when their content matches (%#)', (slide, path) => {
    const result = DeckImportSchema.safeParse(importWithSlide(slide));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(path);
  });

  it.each([
    '',
    'ppt-deck.2',
    null,
    1,
  ])('rejects an explicit unknown version %s', (schemaVersion) => {
    expect(DeckImportSchema.safeParse({ ...deck, schemaVersion }).success).toBe(false);
  });

  it('rejects mismatched theme mirrors and malformed chart alias values', () => {
    expect(
      DeckImportSchema.safeParse({ ...deck, theme: { ...deck.theme, family: 'minimal' } }).success,
    ).toBe(false);
    for (const values of [[], ['2'], [NaN], null]) {
      expect(
        DeckImportSchema.safeParse(
          importWithSlide({ ...cover, layout: 'compose', blocks: [{ ...chart, values }] }),
        ).success,
      ).toBe(false);
    }
  });
});
