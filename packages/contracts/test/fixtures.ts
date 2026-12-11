import type { z } from 'zod';
import type { AgentTurnSchema } from '../src/session.schema.js';
import type { DeckDocumentSchema, SlideSchema } from '../src/deck.schema.js';

export const cover = {
  id: 'slide-cover',
  layout: 'cover',
  title: 'Opening slide',
  speakerNotes: { purpose: 'Introduce the topic', talk: ['Opening remarks'], transition: '' },
} satisfies z.input<typeof SlideSchema>;

export const deck = {
  schemaVersion: 'ppt-deck.1',
  deckTitle: 'Review deck',
  theme: { style: 'swiss', family: 'swiss', accent: '#1d4ed8', paper: '#fafaf8' },
  slides: [cover],
} satisfies z.input<typeof DeckDocumentSchema>;

export const turnId = 'd6982b10-5fdf-47a2-b11a-614b688901dd';
export const turn = {
  turnId,
  sessionId: 'dsh-ppt-deck-sample000',
  deckId: 'sample000',
  slideId: 'slide-cover',
  targetKey: 'title',
  instruction: 'Make the headline more concise',
  status: 'review',
  engine: 'fallback-rules',
  beforeSlide: cover,
  afterSlide: { ...cover, title: 'New title' },
  wcagReport: 'WCAG 7:1, APCA Lc 67',
  tokenUsage: { inputTokens: 12, outputTokens: 6, totalTokens: 18 },
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:01.000Z',
} satisfies z.input<typeof AgentTurnSchema>;
