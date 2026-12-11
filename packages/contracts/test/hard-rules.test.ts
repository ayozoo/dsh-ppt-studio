import { describe, expect, it } from 'vitest';
import { ComposeBlockSchema, DeckDocumentSchema, SlideSchema } from '../src/deck.schema.js';
import { DeckContentIdSchema, HostResourceIdSchema } from '../src/identifiers.schema.js';
import { cover, deck } from './fixtures.js';

const text = { id: 's1', type: 'text', title: ' Heading ', text: ' Content ' };
const swimlane = {
  id: 'review',
  type: 'swimlane',
  title: 'Review flow',
  lanes: [
    { role: 'Author', task: 'Draft' },
    { role: 'Reviewer', task: 'Review' },
  ],
  return: { from: 1, to: 0, label: 'Revise' },
};
const stages = ['01', '02', '03', '04'].map((n) => ({ n, title: `Stage ${n}`, scope: 'Review' }));
const ring = { ...cover, id: 'ring', layout: 'cycle-ring', centerDiagram: 'four-step', stages };

describe('shared renderer rules', () => {
  it.each([
    's1',
    'cover',
    'review',
    'step:04',
    'deck.ref-04',
    'x'.repeat(64),
  ])('accepts internal ID %s', (id) => {
    expect(DeckContentIdSchema.parse(id)).toBe(id);
  });

  it.each(['', 'a b', 'a/b', 'a\\b', 'a..b', 'x'.repeat(65)])('rejects internal ID %s', (id) => {
    expect(DeckContentIdSchema.safeParse(id).success).toBe(false);
  });

  it('keeps the 8–64 identifier rule at the storage and resource boundary', () => {
    expect(HostResourceIdSchema.safeParse('cover').success).toBe(false);
    expect(HostResourceIdSchema.safeParse('sample01').success).toBe(true);
    expect(HostResourceIdSchema.safeParse('sample.01').success).toBe(false);
    expect(HostResourceIdSchema.safeParse('x'.repeat(64)).success).toBe(true);
    expect(HostResourceIdSchema.safeParse('x'.repeat(65)).success).toBe(false);
  });

  it('rejects repeated slide and block IDs in the same list', () => {
    expect(DeckDocumentSchema.safeParse({ ...deck, slides: [cover, cover] }).success).toBe(false);
    expect(
      SlideSchema.safeParse({ ...cover, layout: 'compose', blocks: [text, text] }).success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({
        ...cover,
        layout: 'contrast-split',
        leftPanel: { title: 'Source', colALabel: 'A', colBLabel: 'B', colA: [], colB: [] },
        rightBlocks: [text, text],
      }).success,
    ).toBe(false);
    expect(
      DeckDocumentSchema.safeParse({
        ...deck,
        slides: [
          { ...cover, layout: 'compose', blocks: [text] },
          { ...cover, id: 's2', layout: 'compose', blocks: [text] },
        ],
      }).success,
    ).toBe(true);
  });

  it('checks each editable text without changing its whitespace', () => {
    expect(ComposeBlockSchema.parse(text)).toMatchObject(text);
    expect(ComposeBlockSchema.safeParse({ ...text, title: ' ' }).success).toBe(false);
    expect(ComposeBlockSchema.safeParse({ ...text, text: '\t' }).success).toBe(false);
    expect(
      ComposeBlockSchema.safeParse({ ...swimlane, lanes: [{ role: ' ', task: 'Draft' }] }).success,
    ).toBe(false);
    expect(
      ComposeBlockSchema.safeParse({ ...swimlane, lanes: [{ role: 'Author', task: ' ' }] }).success,
    ).toBe(false);
    expect(
      ComposeBlockSchema.safeParse({ ...swimlane, return: { ...swimlane.return, label: ' ' } })
        .success,
    ).toBe(false);
  });

  it('requires swimlane returns to point backward between existing lanes', () => {
    expect(ComposeBlockSchema.safeParse(swimlane).success).toBe(true);
    for (const [from, to] of [
      [0, 1],
      [1, 1],
      [2, 0],
      [1, -1],
      [1.5, 0],
    ]) {
      expect(
        ComposeBlockSchema.safeParse({ ...swimlane, return: { from, to, label: 'Revise' } })
          .success,
      ).toBe(false);
    }
  });

  it.each([
    'png',
    'jpeg',
    'webp',
  ])('accepts embedded %s at block and ring image positions', (type) => {
    const src = `data:image/${type};base64,YQ==`;
    expect(
      ComposeBlockSchema.safeParse({ ...text, type: 'image', alt: 'Chart', src }).success,
    ).toBe(true);
    expect(
      SlideSchema.safeParse({
        ...ring,
        centerDiagram: 'three-arrow',
        centerImage: { src, alt: 'Chart' },
      }).success,
    ).toBe(true);
  });

  it.each([
    'https://image.test/demo.png',
    'data:image/svg+xml;base64,YQ==',
    'data:image/png;base64,',
    'data:image/png;base64,YQ==?foo=1',
  ])('rejects a non-raster or malformed image in both slots (%s)', (src) => {
    expect(
      ComposeBlockSchema.safeParse({ ...text, type: 'image', alt: 'Chart', src }).success,
    ).toBe(false);
    expect(
      SlideSchema.safeParse({
        ...ring,
        centerDiagram: 'three-arrow',
        centerImage: { src, alt: 'Chart' },
      }).success,
    ).toBe(false);
  });

  it('requires four named stages and forbids a center image in a four-step ring', () => {
    expect(SlideSchema.safeParse(ring).success).toBe(true);
    expect(SlideSchema.safeParse({ ...ring, stages: stages.slice(0, 3) }).success).toBe(false);
    expect(
      SlideSchema.safeParse({
        ...ring,
        centerImage: { src: 'data:image/png;base64,YQ==', alt: 'Chart' },
      }).success,
    ).toBe(false);
  });
});
