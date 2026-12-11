import { describe, expect, it } from 'vitest';
import {
  HostToWorkbenchMessageSchema,
  WorkbenchToHostMessageSchema,
} from '../src/bridge.schema.js';
import { turnId } from './fixtures.js';

const envelope = { protocol: 'dsh-ppt-bridge.1', requestId: turnId, timestamp: 1733774400000 };
const hostContext = {
  ...envelope,
  type: 'dsh-ppt:host-context',
  payload: { colorScheme: 'dark', locale: 'zh', workspaceCwd: '/workspace' },
};

describe('postMessage bridge', () => {
  it('decodes all three Host messages and defaults reduced motion', () => {
    expect(HostToWorkbenchMessageSchema.parse(hostContext).payload).toMatchObject({
      reducedMotion: false,
    });
    expect(
      HostToWorkbenchMessageSchema.safeParse({
        ...envelope,
        type: 'dsh-ppt:command',
        payload: { action: 'focus-deck', deckId: 'sample000', slideIndex: 0 },
      }).success,
    ).toBe(true);
    expect(
      HostToWorkbenchMessageSchema.safeParse({
        ...envelope,
        type: 'dsh-ppt:chat-session-result',
        payload: { ok: false, errorMessage: 'The bound session could not be opened.' },
      }).success,
    ).toBe(true);
  });

  it('decodes all three Workbench messages and rejects them in the reverse direction', () => {
    const messages = [
      {
        type: 'dsh-ppt:ready',
        payload: { pluginVersion: '1.0.0', schemaVersion: 'ppt-deck.1', webgl2Supported: true },
      },
      {
        type: 'dsh-ppt:state-changed',
        payload: {
          deckId: 'sample000',
          deckTitle: 'Review',
          dirty: true,
          slideCount: 2,
          gateStatus: 'PASS',
          errorCount: 0,
        },
      },
      {
        type: 'dsh-ppt:open-chat-session',
        payload: { deckId: 'sample000', mode: 'start-new', draftPrompt: 'Refine the outline' },
      },
    ];
    for (const message of messages) {
      const wireMessage = { ...envelope, ...message };
      expect(WorkbenchToHostMessageSchema.safeParse(wireMessage).success).toBe(true);
      expect(HostToWorkbenchMessageSchema.safeParse(wireMessage).success).toBe(false);
    }
  });

  it.each([
    { protocol: 'dsh-ppt-bridge.2' },
    { requestId: 'invalid' },
    { timestamp: 1.5 },
    { payload: { colorScheme: 'light', locale: 'es' } },
  ])('rejects invalid envelopes and payloads %#', (change) => {
    expect(HostToWorkbenchMessageSchema.safeParse({ ...hostContext, ...change }).success).toBe(
      false,
    );
  });

  it('enforces the draft prompt length and command slide index range', () => {
    expect(
      WorkbenchToHostMessageSchema.safeParse({
        ...envelope,
        type: 'dsh-ppt:open-chat-session',
        payload: { deckId: 'sample000', mode: 'start-new', draftPrompt: 'x'.repeat(8001) },
      }).success,
    ).toBe(false);
    expect(
      HostToWorkbenchMessageSchema.safeParse({
        ...envelope,
        type: 'dsh-ppt:command',
        payload: { action: 'focus-deck', slideIndex: -1 },
      }).success,
    ).toBe(false);
  });
  it('requires a bound native ID for resume and rejects the old prompt-only message', () => {
    const message = { ...envelope, type: 'dsh-ppt:open-chat-session' };
    const resume = { deckId: 'sample000', mode: 'resume-bound', boundSessionId: 'native-123' };
    expect(WorkbenchToHostMessageSchema.safeParse({ ...message, payload: resume }).success).toBe(
      true,
    );
    expect(
      WorkbenchToHostMessageSchema.safeParse({
        ...message,
        payload: { ...resume, boundSessionId: undefined },
      }).success,
    ).toBe(false);
    expect(
      WorkbenchToHostMessageSchema.safeParse({
        ...message,
        payload: { deckId: resume.deckId, prompt: 'old prompt' },
      }).success,
    ).toBe(false);
  });
});
