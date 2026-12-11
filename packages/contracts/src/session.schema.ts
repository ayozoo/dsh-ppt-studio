import { z } from 'zod';
import { SlideSchema } from './deck.schema.js';
import { DeckContentIdSchema, HostResourceIdSchema, TurnIdSchema } from './identifiers.schema.js';

export const ModelSelectionSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().optional(),
});

export const AgentTurnStatusSchema = z.enum([
  'running',
  'review',
  'applied',
  'rejected',
  'cancelled',
  'failed',
]);

export const AgentTurnSchema = z.object({
  turnId: TurnIdSchema,
  sessionId: HostResourceIdSchema,
  deckId: HostResourceIdSchema,
  slideId: DeckContentIdSchema,
  targetKey: z.string().min(1), // region('title'|'subtitle'|'kicker'|'body') 或 blockId
  instruction: z.string().min(1).max(2000),
  status: AgentTurnStatusSchema,
  engine: z.string(), // '<provider>/<model>' 或 'fallback-rules'
  summary: z.string().default(''),
  beforeSlide: SlideSchema.optional(),
  afterSlide: SlideSchema.optional(),
  wcagReport: z.string().optional(),
  tokenUsage: z
    .object({
      inputTokens: z.number().int().nonnegative().optional(),
      outputTokens: z.number().int().nonnegative().optional(),
      totalTokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const AgentSessionSnapshotSchema = z.object({
  sessionId: HostResourceIdSchema, // 'dsh-ppt-deck-<deckId>'
  deckId: HostResourceIdSchema,
  boundDshSessionId: z.string().nullable(),
  modelSelection: ModelSelectionSchema.nullable(),
  rollingSummary: z.string().default(''),
  activeTurn: AgentTurnSchema.nullable(), // 刷新后自动恢复 Running / DiffReview
  recentTurns: z.array(AgentTurnSchema),
});

export const SseEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('progress'),
    id: z.string(),
    data: z.object({
      turnId: TurnIdSchema,
      stage: z.enum(['context', 'llm', 'patch', 'validate']),
      detail: z.string(),
    }),
  }),
  z.object({
    event: z.literal('delta'),
    id: z.string(),
    data: z.object({ turnId: TurnIdSchema, text: z.string() }),
  }),
  z.object({
    event: z.literal('completed'),
    id: z.string(),
    data: z.object({ turn: AgentTurnSchema }),
  }),
  z.object({
    event: z.literal('cancelled'),
    id: z.string(),
    data: z.object({ turnId: TurnIdSchema }),
  }),
  z.object({
    event: z.literal('failed'),
    id: z.string(),
    data: z.object({
      turnId: TurnIdSchema,
      code: z.string(),
      message: z.string(),
      retryable: z.boolean(),
    }),
  }),
  z.object({
    event: z.literal('deck.external-updated'),
    id: z.string(),
    data: z.object({
      deckId: HostResourceIdSchema,
      version: z.number().int(),
      source: z.enum(['dsh-chat', 'tool']),
    }),
  }),
]);

export type ModelSelection = z.infer<typeof ModelSelectionSchema>;
export type AgentTurn = z.infer<typeof AgentTurnSchema>;
export type AgentSessionSnapshot = z.infer<typeof AgentSessionSnapshotSchema>;
export type SseEvent = z.infer<typeof SseEventSchema>;
