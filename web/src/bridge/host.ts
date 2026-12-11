import { useEffect, useRef, useState } from 'react'
import { HostToWorkbenchMessageSchema, WorkbenchToHostMessageSchema, type WorkbenchToHostMessage } from '@dsh-ppt-studio/contracts'

type EventInput = WorkbenchToHostMessage extends infer Message
  ? Message extends { type: string; payload: unknown }
    ? Pick<Message, 'type' | 'payload'>
    : never
  : never

export function postHost(input: EventInput) {
  if (window.parent === window) return false
  const message = WorkbenchToHostMessageSchema.parse({
    ...input, protocol: 'dsh-ppt-bridge.1', requestId: crypto.randomUUID(), timestamp: Date.now(),
  })
  window.parent.postMessage(message, window.location.origin)
  return message.requestId
}

export function useHostBridge(onEvent?: (event: ReturnType<typeof HostToWorkbenchMessageSchema.parse>) => void) {
  const handle = useRef(onEvent)
  const [connected, setConnected] = useState(false)
  useEffect(() => { handle.current = onEvent }, [onEvent])
  useEffect(() => {
    if (window.parent === window) return
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.source !== window.parent) return
      const parsed = HostToWorkbenchMessageSchema.safeParse(event.data)
      if (!parsed.success) return
      const message = parsed.data
      if (message.type === 'dsh-ppt:host-context') {
        document.documentElement.lang = message.payload.locale
        document.documentElement.dataset.hostScheme = message.payload.colorScheme
        window.dispatchEvent(new CustomEvent('ppt-host-motion', { detail: message.payload.reducedMotion }))
        setConnected(true)
      }
      handle.current?.(message)
    }
    window.addEventListener('message', receive)
    postHost({
      type: 'dsh-ppt:ready',
      payload: {
        pluginVersion: '1.0.0', schemaVersion: 'ppt-deck.1',
        webgl2Supported: document.documentElement.dataset.glassMode === 'webgl2',
      },
    })
    return () => window.removeEventListener('message', receive)
  }, [])
  return connected
}
