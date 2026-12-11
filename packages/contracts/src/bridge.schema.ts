import { z } from 'zod';
import { HostResourceIdSchema } from './identifiers.schema.js';

const Envelope = z.object({
  protocol: z.literal('dsh-ppt-bridge.1'),
  requestId: z.string().uuid(),
  timestamp: z.number().int(),
});

// DSH Client Shell (React 18) -> Workbench iframe (React 19)
export const HostToWorkbenchMessageSchema = z.discriminatedUnion('type', [
  Envelope.extend({
    type: z.literal('dsh-ppt:host-context'),
    payload: z.object({
      colorScheme: z.enum(['light', 'dark']), // 来自 ctx.theme.getTheme() / 'theme/change'
      locale: z.enum(['zh', 'en']), // 来自 ctx.locale.getSnapshot() / 'locale/change'
      workspaceCwd: z.string().optional(), // 当前 DSH 工作区路径
      reducedMotion: z.boolean().default(false),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:command'),
    payload: z.object({
      action: z.enum(['open-launchpad', 'open-export', 'save-now', 'focus-deck']),
      deckId: HostResourceIdSchema.optional(),
      slideIndex: z.number().int().min(0).optional(),
    }),
  }),
  Envelope.extend({
    type: z.literal('dsh-ppt:chat-session-result'),
    payload: z.object({
      ok: z.boolean(),
      sessionId: z.string().optional(),
      errorMessage: z.string().optional(),
    }),
  }),
]);

// Workbench iframe (React 19) -> DSH Client Shell (React 18)
export const WorkbenchToHostMessageSchema = z
  .discriminatedUnion('type', [
    Envelope.extend({
      type: z.literal('dsh-ppt:ready'),
      payload: z.object({
        pluginVersion: z.string(),
        schemaVersion: z.literal('ppt-deck.1'),
        webgl2Supported: z.boolean(),
      }),
    }),
    Envelope.extend({
      type: z.literal('dsh-ppt:state-changed'),
      payload: z.object({
        deckId: HostResourceIdSchema,
        deckTitle: z.string(),
        dirty: z.boolean(),
        slideCount: z.number().int(),
        gateStatus: z.enum(['PASS', 'WARN', 'FAIL']),
        errorCount: z.number().int(),
      }),
    }),
    Envelope.extend({
      type: z.literal('dsh-ppt:open-chat-session'),
      payload: z.object({
        deckId: HostResourceIdSchema,
        mode: z.enum(['resume-bound', 'start-new']),
        boundSessionId: z.string().trim().min(1).optional(), // resume-bound 时调用 ctx.uiWorkspace.openSession
        draftPrompt: z.string().max(8000).optional(), // start-new 时填入草稿不自动发送
      }),
    }),
  ])
  .superRefine((message, ctx) => {
    if (
      message.type === 'dsh-ppt:open-chat-session' &&
      message.payload.mode === 'resume-bound' &&
      message.payload.boundSessionId === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'boundSessionId'],
        message: 'A bound session ID is required to resume a session',
      });
    }
  });

export type HostToWorkbenchMessage = z.infer<typeof HostToWorkbenchMessageSchema>;
export type WorkbenchToHostMessage = z.infer<typeof WorkbenchToHostMessageSchema>;
