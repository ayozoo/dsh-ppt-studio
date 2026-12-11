import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  ChartTypeSchema,
  ComposeBlockSchema,
  DeckDocumentSchema,
  MotionConfigSchema,
  SlideSchema,
  StyleOverridesSchema,
} from '../src/deck.schema.js';
import { cover, deck } from './fixtures.js';

const common = { id: 'sample-slide', title: cover.title, speakerNotes: cover.speakerNotes };
const chart = {
  id: 'chart-01',
  type: 'chart',
  title: 'Growth',
  chartType: 'line',
  labels: ['Q1', 'Q2'],
  series: [{ name: 'ARR', data: [0, 4] }],
} satisfies z.input<typeof ComposeBlockSchema>;

const stages = [
  { n: '01', title: 'Plan', scope: 'Strategy' },
  { n: '02', title: 'Ship', scope: 'Delivery' },
];
const quadrants = [
  { tag: '1', title: 'First', items: ['A'] },
  { tag: '2', title: 'Second', items: ['B'] },
  { tag: '3', title: 'Third', items: ['C'] },
  { tag: '4', title: 'Fourth', items: ['D'] },
];

const layouts = [
  cover,
  {
    ...common,
    layout: 'cards-grid',
    cards: [{ badge: '01', title: 'Summary', desc: 'Stage one' }],
  },
  {
    ...common,
    layout: 'process-flow',
    steps: [
      { code: '01', desc: 'Input' },
      { code: '02', desc: 'Output' },
    ],
    hoverTips: true,
  },
  {
    ...common,
    layout: 'kpi-stepper',
    kpis: [{ value: '25%', label: 'Growth' }],
    stepper: [{ step: 'Q1', title: 'Plan', status: 'Done' }],
  },
  {
    ...common,
    layout: 'layered-arch',
    layers: [
      { badge: '01', title: 'UI', desc: 'View', tags: [] },
      { badge: '02', title: 'API', desc: 'Gateway', tags: ['ESM'] },
    ],
  },
  {
    ...common,
    layout: 'contrast-split',
    leftPanel: { title: 'Before', colALabel: 'A', colBLabel: 'B', colA: ['Alpha'], colB: ['Beta'] },
    rightBlocks: [chart],
  },
  { ...common, layout: 'cycle-ring', stages, centerMotion: 'float-in' },
  { ...common, layout: 'matrix-2x2', quadrants },
  {
    ...common,
    layout: 'funnel',
    stages: [
      { label: 'Lead', value: '100', rate: '100%', pct: 100 },
      { label: 'Win', value: '25', rate: '25%', pct: 25 },
    ],
  },
  {
    ...common,
    layout: 'scorecard',
    options: [{ name: 'Option A' }],
    rows: [{ metric: 'Cost', values: ['$20'] }],
  },
  {
    ...common,
    layout: 'timeline-action',
    phases: [
      { num: '1', name: 'Pilot', tags: ['Q1'] },
      { num: '2', name: 'Scale', tags: ['Q2'] },
    ],
  },
  { ...common, layout: 'compose', blocks: [chart] },
] satisfies z.input<typeof SlideSchema>[];

describe('ppt-deck.1', () => {
  it.each(layouts)('decodes a $layout slide', (slide) => {
    expect(SlideSchema.parse(slide)).toMatchObject({
      layout: slide.layout,
      speakerNotes: cover.speakerNotes,
    });
  });

  it('sets defaults, keeps draft quality values and rejects unknown versions', () => {
    expect(DeckDocumentSchema.parse(deck)).toMatchObject({
      schemaVersion: 'ppt-deck.1',
      headerTag: '',
      theme: { aspectRatio: '16:9' },
      presenter: { timerMode: 'off', countdownMinutes: 15, rehearsal: false, showNextSlide: true },
      margin: 44,
      globalScale: 100,
    });
    expect(DeckDocumentSchema.safeParse({ ...deck, schemaVersion: 'ppt-deck.2' }).success).toBe(
      false,
    );
  });

  it('requires one to sixty slides and rejects invalid theme colors and paper ratio', () => {
    expect(DeckDocumentSchema.safeParse({ ...deck, slides: [] }).success).toBe(false);
    expect(
      DeckDocumentSchema.safeParse({ ...deck, slides: Array.from({ length: 61 }, () => cover) })
        .success,
    ).toBe(false);
    expect(
      DeckDocumentSchema.safeParse({ ...deck, theme: { ...deck.theme, accent: '#ffaa0033' } })
        .success,
    ).toBe(false);
    expect(
      DeckDocumentSchema.safeParse({ ...deck, theme: { ...deck.theme, aspectRatio: '4:3' } })
        .success,
    ).toBe(false);
  });

  it('requires layout-specific fields and canonical speaker notes', () => {
    expect(SlideSchema.safeParse({ ...common, layout: 'ring-metrics' }).success).toBe(false);
    expect(SlideSchema.safeParse({ ...common, layout: 'compose', blocks: [] }).success).toBe(false);
    expect(
      SlideSchema.safeParse({ ...common, layout: 'matrix-2x2', quadrants: quadrants.slice(0, 3) })
        .success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({ ...cover, speakerNotes: { purpose: 'Plan', talk: 'Legacy' } })
        .success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({ ...cover, speakerNotes: { purpose: ' ', talk: ['Point'] } }).success,
    ).toBe(false);
  });

  it('checks all chart types, applies block defaults and rejects nonfinite numbers', () => {
    for (const chartType of ChartTypeSchema.options) {
      expect(ComposeBlockSchema.parse({ ...chart, chartType })).toMatchObject({
        chartType,
        span: 1,
        engine: 'svg',
        unit: '',
        showValues: true,
      });
    }
    expect(
      ComposeBlockSchema.safeParse({ ...chart, series: [{ name: 'ARR', data: [Infinity] }] })
        .success,
    ).toBe(false);
  });

  it.each([
    { fontSize: 9 },
    { fontSize: 97 },
    { lineHeight: 2.51 },
    { letterSpacing: -5 },
    { padding: 65 },
    { offsetX: -481 },
    { offsetY: 481 },
    { zIndex: 1.5 },
    { zIndex: 51 },
    { fontWeight: 700 },
  ])('rejects invalid style overrides %#', (override) => {
    expect(StyleOverridesSchema.safeParse(override).success).toBe(false);
  });

  it('bounds motion and keeps the default CSS engine', () => {
    expect(
      MotionConfigSchema.parse({ preset: 'stagger', durationMs: 120, staggerMs: 400 }),
    ).toEqual({ preset: 'stagger', durationMs: 120, staggerMs: 400, engine: 'css' });
    expect(MotionConfigSchema.safeParse({ preset: 'zoom-in', durationMs: 119 }).success).toBe(
      false,
    );
    expect(MotionConfigSchema.safeParse({ preset: 'fade-up', durationMs: 2001 }).success).toBe(
      false,
    );
    expect(MotionConfigSchema.safeParse({ preset: 'none', staggerMs: 401 }).success).toBe(false);
  });
});
