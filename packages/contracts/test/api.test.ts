import { describe, expect, it } from 'vitest';
import {
  API_ERROR_RULES,
  ApiErrorCodeSchema,
  ApiErrorEnvelopeSchema,
  CancelAgentTurnResponseSchema,
  CreateAgentTurnRequestSchema,
  CreateAgentTurnResponseSchema,
  IfMatchSchema,
  REQUIRED_IDEMPOTENCY_ROUTES,
  SaveHeadersSchema,
  SseHeadersSchema,
  WriteHeadersSchema,
  writeHeadersSchemaForRoute,
} from '../src/api.schema.js';
import { turn, turnId } from './fixtures.js';

const writeHeaders = { 'sec-fetch-site': 'same-origin', 'idempotency-key': turnId };
const accepted = {
  sessionId: turn.sessionId,
  turnId,
  status: 'running',
  streamUrl: `/ppt-studio/api/v1/agent/turns/${turnId}/events`,
};
const serviceError = {
  code: 'DECK_VERSION_CONFLICT',
  message: 'Deck has a new revision.',
  retryable: true,
  requestId: 'local-request-12',
  details: { currentVersion: 8, context: ['external-update'] },
};

describe('HTTP boundaries', () => {
  it('carries the exactly six routes that require a UUID-v4 idempotency key', () => {
    expect(REQUIRED_IDEMPOTENCY_ROUTES).toEqual([
      'POST /decks',
      'POST /masters/pptx',
      'POST /decks/{id}/agent/turns',
      'POST /decks/{id}/exports',
      'POST /decks/{id}/autofix',
      'POST /launchpad/wish-outline',
    ]);
    for (const route of REQUIRED_IDEMPOTENCY_ROUTES) {
      const schema = writeHeadersSchemaForRoute('POST', route.slice('POST '.length));
      expect(schema.safeParse(writeHeaders).success).toBe(true);
      expect(schema.safeParse({ 'sec-fetch-site': 'same-origin' }).success).toBe(false);
      expect(
        schema.safeParse({
          ...writeHeaders,
          'idempotency-key': 'd6982b10-5fdf-17a2-b11a-614b688901dd',
        }).success,
      ).toBe(false);
    }
  });

  it.each([
    ['POST', '/decks/{id}/validate'],
    ['POST', '/launchpad/parse-markdown'],
    ['POST', '/launchpad/analyze-html'],
    ['POST', '/agent/turns/{turnId}/cancel'],
    ['POST', '/agent/turns/{turnId}/decision'],
    ['PUT', '/decks/{id}'],
    ['PUT', '/decks/{id}/master'],
    ['PUT', '/settings/model'],
    ['DELETE', '/decks/{id}'],
    ['DELETE', '/decks/{id}/agent/session'],
  ])('allows an optional idempotency key for %s %s', (method, route) => {
    const schema = writeHeadersSchemaForRoute(method, route);
    expect(schema.safeParse({ 'sec-fetch-site': 'none' }).success).toBe(true);
    expect(schema.safeParse(writeHeaders).success).toBe(true);
    expect(schema.safeParse({ ...writeHeaders, 'idempotency-key': 'invalid' }).success).toBe(false);
  });

  it('requires an allowed fetch-site even when the idempotency key is optional', () => {
    expect(WriteHeadersSchema.safeParse({}).success).toBe(false);
    expect(
      WriteHeadersSchema.safeParse({ ...writeHeaders, 'sec-fetch-site': 'same-site' }).success,
    ).toBe(false);
  });

  it.each([
    '1',
    'W/"1"',
    '*',
    '"0"',
    '"1", "2"',
    '"9007199254740992"',
  ])('rejects an invalid deck version tag %s', (value) => {
    expect(IfMatchSchema.safeParse(value).success).toBe(false);
  });

  it('parses the quoted save version and accepts an optional SSE resume token', () => {
    expect(
      SaveHeadersSchema.parse({ 'sec-fetch-site': 'same-origin', 'if-match': '"23"' })['if-match'],
    ).toBe(23);
    expect(SaveHeadersSchema.safeParse(writeHeaders).success).toBe(false);
    expect(SseHeadersSchema.parse({ 'last-event-id': '17' })).toEqual({ 'last-event-id': '17' });
    expect(SseHeadersSchema.parse({})).toEqual({});
  });

  it('bounds edit instructions and accepts the explicit cancel response', () => {
    const request = { slideId: 'cover', targetKey: 'title', instruction: 'Simplify' };
    expect(CreateAgentTurnRequestSchema.parse(request)).toMatchObject({ preempt: false });
    expect(CreateAgentTurnRequestSchema.safeParse({ ...request, instruction: '' }).success).toBe(
      false,
    );
    expect(
      CreateAgentTurnRequestSchema.safeParse({ ...request, instruction: 'x'.repeat(2001) }).success,
    ).toBe(false);
    expect(CancelAgentTurnResponseSchema.parse({ status: 'cancelled' })).toEqual({
      status: 'cancelled',
    });
  });

  it('requires the complete 202 payload, including the running status', () => {
    expect(CreateAgentTurnResponseSchema.parse(accepted)).toEqual(accepted);
    expect(
      CreateAgentTurnResponseSchema.safeParse({ turnId, streamUrl: accepted.streamUrl }).success,
    ).toBe(false);
    expect(CreateAgentTurnResponseSchema.safeParse({ ...accepted, status: 'review' }).success).toBe(
      false,
    );
    expect(CreateAgentTurnResponseSchema.safeParse({ ...accepted, sessionId: 's1' }).success).toBe(
      false,
    );
  });

  it('validates all nineteen error codes and the nested envelope', () => {
    expect(ApiErrorCodeSchema.options).toHaveLength(19);
    for (const code of ApiErrorCodeSchema.options) {
      expect(ApiErrorEnvelopeSchema.parse({ error: { ...serviceError, code } }).error.code).toBe(
        code,
      );
    }
    expect(ApiErrorEnvelopeSchema.parse({ error: serviceError })).toEqual({ error: serviceError });
    expect(
      ApiErrorEnvelopeSchema.safeParse({ error: { ...serviceError, requestId: undefined } })
        .success,
    ).toBe(false);
    expect(
      ApiErrorEnvelopeSchema.safeParse({ error: { ...serviceError, code: 'STALE_ALIAS' } }).success,
    ).toBe(false);
    expect(
      ApiErrorEnvelopeSchema.safeParse({ error: { ...serviceError, details: ['unsupported'] } })
        .success,
    ).toBe(false);
    expect(ApiErrorEnvelopeSchema.safeParse(serviceError).success).toBe(false);
  });

  it('uses the exact rejection, upload and concurrency status mappings', () => {
    expect(API_ERROR_RULES).toMatchObject({
      UNAUTHORIZED: { status: 401, retryable: false },
      ORIGIN_FORBIDDEN: { status: 403, retryable: false },
      INVALID_PAYLOAD: { status: 400, retryable: false },
      DECK_VERSION_CONFLICT: { status: 409, retryable: true },
      VALIDATION_GATE_BLOCKED: { status: 422, retryable: false },
      AGENT_UPSTREAM_TIMEOUT: { status: 504, retryable: true },
      UNSUPPORTED_FILE_TYPE: { status: 415, retryable: false },
      FILE_TOO_LARGE: { status: 413, retryable: false },
      INVALID_ARCHIVE_ZIPBOMB: { status: 400, retryable: false },
    });
  });
});
