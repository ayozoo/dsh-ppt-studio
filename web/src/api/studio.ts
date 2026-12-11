import {
  API_BASE_PATH, ApiErrorEnvelopeSchema, AutofixResponseSchema, BootstrapResponseSchema,
  CreateAgentTurnResponseSchema, DraftAgentSessionSchema, DeckPayloadSchema, DeckDocumentSchema,
  DraftDeckDocumentSchema, ExportResponseSchema, HtmlAnalysisSchema, MarkdownResponseSchema,
  MasterResponseSchema, ValidationSummarySchema, WishResponseSchema, AgentDecisionResponseSchema,
  CancelAgentTurnResponseSchema, IfMatchSchema, type DraftDeckDocument, type WishRequest,
  type CreateAgentTurnRequest, type ExportFormat,
} from '@dsh-ppt-studio/contracts'
import type { z } from 'zod'

export class StudioError extends Error {
  constructor(
    readonly status: number, message: string, readonly code?: string, readonly details?: Record<string, unknown>,
  ) { super(message) }
}

async function request<T>(path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, options?: {
  method?: 'POST' | 'PUT' | 'DELETE'; body?: unknown; version?: number; signal?: AbortSignal
}) {
  const { method = 'GET', body, version, signal } = options ?? {}
  const headers = new Headers()
  if (method !== 'GET') headers.set('Idempotency-Key', crypto.randomUUID())
  if (version !== undefined) headers.set('If-Match', `"${version}"`)
  if (body !== undefined && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(API_BASE_PATH + path, {
    method, body: body instanceof FormData ? body : JSON.stringify(body),
    headers, signal, credentials: 'same-origin',
  })
  const data: unknown = await response.json()
  if (!response.ok) {
    const failure = ApiErrorEnvelopeSchema.safeParse(data)
    if (!failure.success) throw new StudioError(response.status, '工作台请求失败')
    const { code, message, details } = failure.data.error
    throw new StudioError(response.status, message, code, details)
  }
  return { data: schema.parse(data), headers: response.headers }
}

export const studio = {
  bootstrap: async (signal?: AbortSignal) => (await request('/bootstrap', BootstrapResponseSchema, { signal })).data,
  deck: async (id: string, signal?: AbortSignal) => (await request(`/decks/${id}`, DeckPayloadSchema, { signal })).data,
  create: async (deck: DraftDeckDocument) => (await request('/decks', DeckPayloadSchema, { method: 'POST', body: { deck } })).data,
  save: async (id: string, deck: DraftDeckDocument, version: number) =>
    (await request(`/decks/${id}`, DeckPayloadSchema, { method: 'PUT', version, body: { deck } })).data,
  validate: async (id: string, deck: DraftDeckDocument, signal?: AbortSignal) =>
    (await request(`/decks/${id}/validate`, ValidationSummarySchema, { method: 'POST', body: { deck }, signal })).data,
  repair: async (id: string, version: number, scopes: ('contrast' | 'notes')[]) => {
    const { data, headers } = await request(`/decks/${id}/autofix`, AutofixResponseSchema,
      { method: 'POST', version, body: { scopes } })
    if (IfMatchSchema.parse(headers.get('etag')) !== data.version) {
      throw new StudioError(502, '修复响应的版本与 ETag 不一致')
    }
    return data
  },
  template: async (id: string) => (await request(`/gallery/${id}`, DeckDocumentSchema)).data,
  wish: async (body: WishRequest) => (await request('/launchpad/wish-outline', WishResponseSchema, { method: 'POST', body })).data,
  markdown: async (markdown: string, splitBy: 'h2' | 'hr', sinkLongTextToNotes: boolean) =>
    (await request('/launchpad/parse-markdown', MarkdownResponseSchema, {
      method: 'POST', body: { markdown, splitBy, sinkLongTextToNotes },
    })).data,
  analyzeHtml: async (source: string, format: 'html' | 'css' = 'html') =>
    (await request('/launchpad/analyze-html', HtmlAnalysisSchema, { method: 'POST', body: { source, format } })).data,
  uploadMaster: async (file: File) => {
    const body = new FormData()
    body.set('master', file)
    return (await request('/masters/pptx', MasterResponseSchema, { method: 'POST', body })).data
  },
  bindMaster: async (id: string, masterId: string | null) =>
    (await request(`/decks/${id}/master`, DeckPayloadSchema, { method: 'PUT', body: { masterId } })).data,
  bindSession: async (id: string, boundDshSessionId: string) =>
    (await request(`/decks/${id}/session-binding`, DeckPayloadSchema, { method: 'PUT', body: { boundDshSessionId } })).data,
  export: async (id: string, format: ExportFormat, acknowledgeWarnings: boolean) =>
    (await request(`/decks/${id}/exports`, ExportResponseSchema, { method: 'POST', body: { format, acknowledgeWarnings } })).data,
  startTurn: async (id: string, body: CreateAgentTurnRequest) =>
    (await request(`/decks/${id}/agent/turns`, CreateAgentTurnResponseSchema, { method: 'POST', body })).data,
  session: async (id: string, signal?: AbortSignal) =>
    (await request(`/decks/${id}/agent/session`, DraftAgentSessionSchema, { signal })).data,
  cancel: async (turnId: string) =>
    (await request(`/agent/turns/${turnId}/cancel`, CancelAgentTurnResponseSchema, { method: 'POST' })).data,
  decision: async (turnId: string, action: 'apply' | 'reject', version?: number) =>
    (await request(`/agent/turns/${turnId}/decision`, AgentDecisionResponseSchema,
      { method: 'POST', version, body: { action } })).data,
  deckStream: (id: string) => new EventSource(`${API_BASE_PATH}/decks/${id}/events`),
  turnStream: (id: string) => new EventSource(`${API_BASE_PATH}/agent/turns/${id}/events`),
}

export const parseDraft = (data: unknown) => DraftDeckDocumentSchema.parse(data)
