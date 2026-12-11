import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DeckExternalUpdateEventSchema, DraftTurnEventSchema, normalizeDeckInput, type DeckPayload,
  type DraftAgentTurn, type DraftDeckDocument, type DraftSlide, type GateSummary,
} from '@dsh-ppt-studio/contracts'
import { parseDraft, studio, StudioError } from '@/api/studio'
import type { DeckDocument, Slide } from '@/types/deck'

export function toEditorSlide({ motion, ...slide }: DraftSlide): Slide {
  return {
    ...slide,
    ...(slide.layout === 'funnel' ? { stagesFunnel: slide.stages } : {}),
    motion: typeof motion === 'object' ? motion.preset : motion,
    ...(typeof motion === 'object' ? { motionSpec: motion } : {}),
  } as Slide
}

export function toEditor(deck: DraftDeckDocument): DeckDocument {
  const slides = deck.slides.map(toEditorSlide)
  return {
    ...deck,
    charBudget: deck.charBudget ?? {
      targetVisibleCharsPerSlide: '60-110',
      policy: '屏幕保留核心结论，明细下沉至演讲备注。',
    },
    slides,
  }
}

export function toWire(deck: DeckDocument) {
  return parseDraft({
    ...deck,
    slides: deck.slides.map(({ stagesFunnel, motionSpec, ...slide }) => ({
      ...slide,
      ...(slide.layout === 'funnel' ? { stages: stagesFunnel ?? slide.stages } : {}),
      motion: motionSpec?.preset === slide.motion ? (motionSpec ?? slide.motion) : slide.motion,
    })),
  })
}

export function importDeck(value: unknown) {
  try { return toEditor(parseDraft(value)) }
  catch { return toEditor(normalizeDeckInput(value)) }
}

const signature = (deck: DeckDocument) => JSON.stringify(deck)

export function useWorkbench(deck: DeckDocument, setDeck: (deck: DeckDocument) => void) {
  const local = useRef(deck)
  local.current = deck
  const persisted = useRef<DeckPayload | null>(null)
  const baseline = useRef(signature(deck))
  const pending = useRef<Promise<DeckPayload> | null>(null)
  const seenEventIds = useRef(new Set<string>())
  const conflictRef = useRef<DeckPayload | null>(null)
  const [record, setRecord] = useState<DeckPayload | null>(null)
  const [conflict, setConflict] = useState<DeckPayload | null>(null)
  const [boot, setBoot] = useState<Awaited<ReturnType<typeof studio.bootstrap>> | null>(null)
  const [turn, setTurn] = useState<DraftAgentTurn | null>(null)
  const validatedSignature = useRef('')
  const [gate, setGate] = useState<GateSummary | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const adopt = useCallback((next: DeckPayload) => {
    if (persisted.current?.id === next.id && persisted.current.version > next.version) return
    const editor = toEditor(next.deck)
    persisted.current = next
    baseline.current = signature(editor)
    local.current = editor
    conflictRef.current = null
    setConflict(null)
    setRecord(next)
    setDeck(editor)
  }, [setDeck])

  const refresh = useCallback(async (id: string) => {
    const next = await studio.deck(id)
    if (persisted.current?.id !== id || next.version <= persisted.current.version ||
        (conflictRef.current?.version ?? 0) >= next.version) return
    if (baseline.current !== signature(local.current)) {
      conflictRef.current = next
      setConflict(next)
    } else adopt(next)
  }, [adopt])

  const reportError = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : '工作台操作失败')
  }, [])

  const openDeck = useCallback(async (id: string) => {
    if (persisted.current?.id === id) return
    if (signature(local.current) !== baseline.current && !window.confirm('打开另一文稿会放弃本地未保存修改。继续？')) return
    const payload = await studio.deck(id)
    setTurn(null)
    adopt(payload)
  }, [adopt])

  useEffect(() => {
    const controller = new AbortController()
    void studio.bootstrap(controller.signal).then(async (value) => {
      if (controller.signal.aborted) return
      setBoot(value)
      const current = value.decks[0]
      if (current) {
        const result = await studio.deck(current.id, controller.signal)
        if (!controller.signal.aborted) adopt(result)
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) reportError(reason)
    })
    return () => controller.abort()
  }, [adopt, reportError])

  const acceptExternal = useCallback((evt: MessageEvent<string>) => {
    try {
      const parsed = DeckExternalUpdateEventSchema.parse({
        event: 'deck.external-updated', id: evt.lastEventId, data: JSON.parse(evt.data),
      })
      const { deckId, version } = parsed.data
      if (seenEventIds.current.has(parsed.id)) return
      seenEventIds.current.add(parsed.id)
      if (seenEventIds.current.size > 512) {
        const oldest = seenEventIds.current.values().next().value
        if (oldest !== undefined) seenEventIds.current.delete(oldest)
      }
      if (persisted.current?.id === deckId && version > persisted.current.version) {
        void refresh(deckId).catch(reportError)
      }
    } catch (reason) { reportError(reason) }
  }, [reportError, refresh])

  const id = record?.id
  useEffect(() => {
    if (!id) return
    const source = studio.deckStream(id)
    const onOpen = () => { void refresh(id).catch(reportError) }
    source.addEventListener('open', onOpen)
    source.addEventListener('deck.external-updated', acceptExternal)
    return () => source.close()
  }, [acceptExternal, id, refresh, reportError])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    void studio.session(id, controller.signal).then((session) => {
      if (!controller.signal.aborted) setTurn(current => current ?? session.activeTurn ??
        session.recentTurns.find(item => item.status === 'review') ?? null)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) reportError(reason)
    })
    return () => controller.abort()
  }, [id, reportError])

  const turnId = turn?.turnId
  const turnStatus = turn?.status
  useEffect(() => {
    if (!turnId || turnStatus !== 'running') return
    const source = studio.turnStream(turnId)
    for (const type of ['completed', 'cancelled', 'failed'] as const) {
      source.addEventListener(type, (evt: MessageEvent<string>) => {
        try {
          const parsed = DraftTurnEventSchema.parse({ event: type, id: evt.lastEventId, data: JSON.parse(evt.data) })
          if (parsed.event === 'completed') setTurn(current => current?.turnId === turnId ? parsed.data.turn : current)
          if (parsed.event === 'cancelled' || parsed.event === 'failed') {
            setTurn(current => current?.turnId === turnId
              ? { ...current, status: parsed.event, errorMessage: parsed.event === 'failed' ? parsed.data.message : undefined }
              : current)
          }
        } catch (reason) { reportError(reason) }
      })
    }
    source.addEventListener('deck.external-updated', acceptExternal)
    return () => source.close()
  }, [acceptExternal, reportError, turnId, turnStatus])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void Promise.resolve().then(() => studio.validate(id, toWire(deck), controller.signal)).then((summary) => {
        if (!controller.signal.aborted) {
          validatedSignature.current = signature(deck)
          setGate(summary)
        }
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) reportError(reason)
      })
    }, 260)
    return () => { clearTimeout(timer); controller.abort() }
  }, [deck, id, reportError])

  const save = useCallback(async (override?: DeckDocument): Promise<DeckPayload> => {
    if (pending.current) {
      await pending.current
      return save(override)
    }
    if (conflictRef.current) throw new StudioError(409, '文稿存在外部更新，请先解决冲突')
    const original = persisted.current
    const editing = override ?? local.current
    const marker = signature(editing)
    if (original && marker === baseline.current) return original
    const wire = toWire(editing)
    if (!boot) throw new Error('尚未连接工作台，请检查宿主')
    setSaving(true)
    const work = (async () => {
      try {
        const updated = original ? await studio.save(original.id, wire, original.version) : await studio.create(wire)
        if (persisted.current?.id !== original?.id ||
            updated.version < (conflictRef.current?.version ?? 0)) return updated
        if (signature(local.current) === marker || override) adopt(updated)
        else if ((persisted.current?.version ?? 0) <= updated.version) {
          persisted.current = updated
          baseline.current = signature(toEditor(updated.deck))
          setRecord(updated)
        }
        setError('')
        return updated
      } catch (reason) {
        if (original && reason instanceof StudioError && reason.status === 409) await refresh(original.id)
        throw reason
      } finally {
        setSaving(false)
      }
    })()
    pending.current = work
    try { return await work }
    finally { pending.current = null }
  }, [adopt, boot, refresh])

  useEffect(() => {
    if (!boot || conflict || turn?.status === 'review' || signature(deck) === baseline.current) return
    const timer = window.setTimeout(() => { void save().catch(reportError) }, 700)
    return () => clearTimeout(timer)
  }, [boot, conflict, deck, reportError, save, turn?.status])

  const replace = async (value: DeckDocument) => {
    const created = await studio.create(toWire(value))
    setTurn(null)
    adopt(created)
    return created
  }

  const repair = async (scope: 'contrast' | 'notes') => {
    const current = await save()
    try {
      const result = await studio.repair(current.id, current.version, [scope])
      const updated = { ...current, deck: result.deck, version: result.version,
        gateStatus: result.validationSummary.status, errorCount: result.validationSummary.errorCount }
      if (persisted.current?.id !== current.id ||
          updated.version < Math.max(persisted.current.version, conflictRef.current?.version ?? 0)) return result
      if (signature(local.current) === baseline.current) adopt(updated)
      else {
        conflictRef.current = updated
        setConflict(updated)
      }
      validatedSignature.current = signature(toEditor(updated.deck))
      setGate(result.validationSummary)
      return result
    } catch (reason) {
      if (reason instanceof StudioError && reason.status === 409) await refresh(current.id)
      throw reason
    }
  }

  return {
    boot, record, gate: validatedSignature.current === signature(deck) ? gate : null, conflict, turn, error, saving,
    unsavedChanges: baseline.current !== signature(deck), adopt, openDeck, refresh, reportError, save, repair,
    setTurn, replace,
    useRemote: () => { if (conflictRef.current) adopt(conflictRef.current) },
    saveLocalCopy: () => replace(local.current),
  }
}
