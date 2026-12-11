import { describe, expect, it } from 'vitest';
import {
  AgentSessionSnapshotSchema,
  AgentTurnSchema,
  AgentTurnStatusSchema,
  SseEventSchema,
} from '../src/session.schema.js';
import { turn, turnId } from './fixtures.js';

describe('Agent sessions and events', () => {
  it.each([
    'running',
    'review',
    'applied',
    'rejected',
    'cancelled',
    'failed',
  ])('parses the %s Turn status', (status) => {
    expect(AgentTurnSchema.parse({ ...turn, status }).status).toBe(status);
  });

  it('preserves an unresolved Diff and nullable native binding on rehydration', () => {
    const parsed = AgentSessionSnapshotSchema.parse({
      sessionId: turn.sessionId,
      deckId: turn.deckId,
      boundDshSessionId: null,
      modelSelection: { provider: 'provider', model: 'model', reasoningEffort: 'low' },
      activeTurn: turn,
      recentTurns: [],
    });
    expect(parsed).toMatchObject({
      rollingSummary: '',
      boundDshSessionId: null,
      activeTurn: { status: 'review', afterSlide: { title: 'New title' } },
    });
  });

  it.each([
    { event: 'progress', data: { turnId, stage: 'validate', detail: 'Validating' } },
    { event: 'delta', data: { turnId, text: 'Updating the title' } },
    { event: 'completed', data: { turn } },
    { event: 'cancelled', data: { turnId } },
    {
      event: 'failed',
      data: { turnId, code: 'LLM_UNAVAILABLE', message: 'Model unavailable', retryable: true },
    },
    {
      event: 'deck.external-updated',
      data: { deckId: turn.deckId, version: 2, source: 'dsh-chat' },
    },
  ])('parses the $event SSE event', (event) => {
    expect(SseEventSchema.parse({ id: '1', ...event }).event).toBe(event.event);
  });

  it.each([
    { status: 'idle' },
    { turnId: 'not-a-uuid' },
    { createdAt: 'today' },
    { instruction: 'x'.repeat(2001) },
    { tokenUsage: { inputTokens: -1 } },
    { afterSlide: { id: 'bad-slide', layout: 'compose' } },
  ])('rejects a malformed Turn %#', (change) => {
    expect(AgentTurnSchema.safeParse({ ...turn, ...change }).success).toBe(false);
  });

  it('rejects unknown stages and empty completed events', () => {
    expect(AgentTurnStatusSchema.safeParse('completed').success).toBe(false);
    expect(
      SseEventSchema.safeParse({
        id: '1',
        event: 'progress',
        data: { turnId, stage: 'other', detail: 'Invalid' },
      }).success,
    ).toBe(false);
    expect(SseEventSchema.safeParse({ id: '1', event: 'completed', data: {} }).success).toBe(false);
  });
  it('rejects old flat completion and newVersion update payloads', () => {
    expect(
      SseEventSchema.safeParse({
        id: '1',
        event: 'completed',
        data: { beforeSlide: turn.beforeSlide, afterSlide: turn.afterSlide, summary: 'Old format' },
      }).success,
    ).toBe(false);
    expect(
      SseEventSchema.safeParse({
        id: '2',
        event: 'deck.external-updated',
        data: { deckId: turn.deckId, newVersion: 2, source: 'dsh-chat' },
      }).success,
    ).toBe(false);
  });
});
