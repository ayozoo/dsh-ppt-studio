import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'
import { ScaledSlideBox } from '@/components/stage/SlideRenderer'
import { Topbar } from '@/components/workbench/Topbar'
import { Filmstrip } from '@/components/workbench/Filmstrip'
import { FormatHud } from '@/components/workbench/FormatHud'
import { AgentHud } from '@/components/workbench/AgentHud'
import { Inspector } from '@/components/workbench/Inspector'
import { LaunchpadDialog, type LaunchpadTab } from '@/components/modals/LaunchpadDialog'
import { ExportDialog, type ExportFormat } from '@/components/modals/ExportDialog'
import { JsonGateView } from '@/components/views/JsonGateView'
import { AudienceScreen, PresenterView } from '@/components/views/PresenterView'
import {
  FileDropOverlay,
  FullscreenPresentOverlay,
  OverviewGridOverlay,
} from '@/components/overlays/FullscreenOverlays'
import { evaluateContrast, findSafeAccentColor, findSafeTextColor } from '@/lib/contrast'
import { studio } from '@/api/studio'
import { postHost, useHostBridge } from '@/bridge/host'
import { importDeck, toEditorSlide, useWorkbench } from '@/store/workbench'
import { masterPresentation } from '@/lib/master'
import { API_BASE_PATH } from '@dsh-ppt-studio/contracts'
import { nextUniqueId } from '@/lib/launchpadEngine'
import {
  createInitialDeck,
  createSlideForLayout,
} from '@/lib/templates'
import { BUILTIN_THEMES, resolveThemeTokens } from '@/lib/themes'
import {
  clampStyleOverride,
  validateDeck,
} from '@/lib/validator'
import type {
  AgentDiffState,
  BuiltinStyleId,
  ComposeBlock,
  CustomThemeTokens,
  DeckDocument,
  HarnessStepState,
  LayoutType,
  PptxMasterBinding,
  PresenterConfig,
  Slide,
  SpeakerNotes,
  StyleOverrides,
  ThemeStyleId,
  ValidationIssue,
  WorkspaceView,
} from '@/types/deck'


function loadInitialDeck(): DeckDocument { return createInitialDeck() }

function cloneDeck(d: DeckDocument): DeckDocument {
  return JSON.parse(JSON.stringify(d))
}

function useSynchronousState<T>(initial: T | (() => T)) {
  const [value, setValue] = useState(initial)
  const current = useRef(value)
  const update = useCallback((next: T | ((previous: T) => T)) => {
    current.current = typeof next === 'function' ? (next as (previous: T) => T)(current.current) : next
    setValue(current.current)
  }, [])
  return [value, update, current] as const
}

export default function App() {
  // Check if launched as standalone dual-screen Audience Window (?mode=audience)
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), [])
  const isAudienceMode = urlParams.get('mode') === 'audience'
  const audienceSession = urlParams.get('session') || 'default'
  const audienceInitialSlide = Number(urlParams.get('slide') || 0)

  if (isAudienceMode) {
    let seed = loadInitialDeck()
    try {
      const stored = localStorage.getItem(`dsh-ppt-deck:${audienceSession}`)
      if (stored) seed = importDeck(JSON.parse(stored))
    } catch {
      // ignore
    }
    return (
      <AudienceScreen
        initialDeck={seed}
        sessionId={audienceSession}
        initialSlideIndex={Number.isNaN(audienceInitialSlide) ? 0 : audienceInitialSlide}
      />
    )
  }

  return <WorkbenchShell />
}

function WorkbenchShell() {
  const [deck, setDeck, deckState] = useSynchronousState<DeckDocument>(loadInitialDeck)
  const [past, setPast, pastState] = useSynchronousState<DeckDocument[]>([])
  const [future, setFuture, futureState] = useSynchronousState<DeckDocument[]>([])
  const [dirty, setDirty] = useState(false)

  const [view, setView] = useState<WorkspaceView>('canvas')
  const [activeIndex, setActiveIndex] = useState(0)
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  // Guardrails & visual helpers
  const [autoContrastGuard, setAutoContrastGuard] = useState(true)
  const [showHoverTips, setShowHoverTips] = useState(true)
  const [showSafeGrid, setShowSafeGrid] = useState(false)

  // Motion preview trigger
  const [motionPlayActive, setMotionPlayActive] = useState(false)
  const [motionPlayTick, setMotionPlayTick] = useState(0)
  const motionTimerRef = useRef<number>(0)

  // Modals & Overlays
  const [launchpadOpen, setLaunchpadOpen] = useState(false)
  const [launchpadTab, setLaunchpadTab] = useState<LaunchpadTab>('wish')
  const [externalMdSeed, setExternalMdSeed] = useState<string | null>(null)
  const [externalHtmlSeed, setExternalHtmlSeed] = useState<string | null>(null)

  const [exportOpen, setExportOpen] = useState(false)
  const [exportResetKey, setExportResetKey] = useState(0)
  const [closePopoversSignal, setClosePopoversSignal] = useState(0)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [presentOpen, setPresentOpen] = useState(false)
  const [fileDropActive, setFileDropActive] = useState(false)

  // Narrow viewport responsive drawers (<= 1024px)
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false)

  // Bound Corporate PPTX Master (initially unbound so AC-17 can be verified directly!)
  const [boundMaster, setBoundMaster] = useState<PptxMasterBinding | null>(null)

  // Agent local revision state machine (Idle / Running / Diff Review / Error)
  const [agentInput, setAgentInput] = useState('')
  const [agentInputError, setAgentInputError] = useState<string | null>(null)
  const [agentPrefillSeq, setAgentPrefillSeq] = useState(0)
  const [agentPrefillBadge, setAgentPrefillBadge] = useState<string | null>(null)
  const [agentState, setAgentState] = useState<AgentDiffState>({
    status: 'idle',
    instruction: '',
    targetSlideId: '',
    targetKey: '',
    summary: '',
    showingBefore: false,
  })
  const workbench = useWorkbench(deck, setDeck)
  const { adopt, openDeck, record, refresh, reportError, save, setTurn } = workbench
  const saveLabel = workbench.conflict ? '有待合并的外部版本' : workbench.saving ? '正在保存…' :
    workbench.unsavedChanges ? '待同步' : record ? '已同步' : '本地预览'
  const chatRequests = useRef(new Map<string,string>())
  const bridgeReady = useHostBridge((event) => {
    if (event.type === 'dsh-ppt:chat-session-result') {
      const deckId=chatRequests.current.get(event.requestId)
      if (!deckId) return
      chatRequests.current.delete(event.requestId)
      if (!event.payload.ok) toast.error(event.payload.errorMessage ?? '无法打开主对话')
      if (event.payload.ok && event.payload.sessionId) {
        void studio.bindSession(deckId,event.payload.sessionId).catch(reportError)
      }
    }
    if (event.type === 'dsh-ppt:command') {
      const { action, deckId, slideIndex } = event.payload
      if (action === 'open-launchpad') setLaunchpadOpen(true)
      if (action === 'open-export') setExportOpen(true)
      if (action === 'save-now') void save().catch(reportError)
      if (action === 'focus-deck' && deckId) void openDeck(deckId).then(() => setActiveIndex(slideIndex ?? 0)).catch(reportError)
    }
  })

  const sliderBaselineRef = useRef<DeckDocument | null>(null)
  const sliderTimerRef = useRef<number>(0)
  const sliderPointerRef = useRef<number | null>(null)

  const safeActiveIndex = Math.max(0, Math.min(deck.slides.length - 1, activeIndex))
  const activeSlide = deck.slides[safeActiveIndex] || deck.slides[0]
  const validation = useMemo(() => {
    const local = validateDeck(deck)
    const gate = workbench.gate
    if (!gate) return local
    return {
      ...local, status: gate.status, errorCount: gate.errorCount, warningCount: gate.warningCount,
      perSlide: local.perSlide.map((entry) => {
        const issues = gate.issues.filter(issue => issue.slideId === entry.slideId ||
          (issue.slideId === undefined && issue.slideIndex === entry.slideIndex))
        return {...entry, badge: issues.some(issue=>issue.severity==="error") ? "ERR" :
          issues.some(issue=>issue.severity==="warning") ? "WARN" : entry.badge}
      }),
      issues: gate.issues.map((issue, index): ValidationIssue => ({
        ...issue, id: `host-gate-${index}`,
        suggestion: ({
          speakerNotes: '补全讲稿',
          charBudget: '将正文细节下沉至 speakerNotes.talk[]，保留屏幕上的核心结论。',
          tableBudget: '精简表格，将剩余明细下沉至 speakerNotes.talk[]。',
        } as Partial<Record<ValidationIssue['ruleId'], string>>)[issue.ruleId] ?? '按门禁提示修订',
        fixable: issue.ruleId === 'contrast' ? 'contrast' : issue.ruleId === 'speakerNotes' ? 'notes' : undefined,
      })),
    }
  }, [deck, workbench.gate])
  useEffect(() => {
    if (!record) return
    postHost({ type: 'dsh-ppt:state-changed', payload: {
      deckId: record.id, deckTitle: deck.deckTitle, dirty, slideCount: deck.slides.length,
      gateStatus: validation.status, errorCount: validation.errorCount,
    } })
  }, [record, deck.deckTitle, deck.slides.length, dirty, validation.status, validation.errorCount])

  // Flush any pending slider transaction before a discrete commit
  const flushSliderTransaction = useCallback(() => {
    if (sliderTimerRef.current) {
      window.clearTimeout(sliderTimerRef.current)
      sliderTimerRef.current = 0
    }
    if (sliderBaselineRef.current) {
      const snap = sliderBaselineRef.current
      sliderBaselineRef.current = null
      setPast((p) => [...p.slice(-39), snap])
      setFuture([])
    }
  }, [setPast, setFuture])

  // Discrete Undo-tracked state commit
  const commitDeck = useCallback(
    (updater: (prev: DeckDocument) => DeckDocument, markDirty = true) => {
      flushSliderTransaction()
      const previous = deckState.current
      const next = updater(previous)
      setPast((items) => [...items.slice(-39), cloneDeck(previous)])
      setFuture([])
      setDeck(next)
      if (markDirty) setDirty(true)
    },
    [deckState, flushSliderTransaction, setDeck, setFuture, setPast],
  )

  // Continuous slider / notes debounced Undo transaction
  const applyBatchedDeck = useCallback((updater: (prev: DeckDocument) => DeckDocument) => {
    const previous = deckState.current
    const next = updater(previous)
    if (next === previous) return
    sliderBaselineRef.current ??= cloneDeck(previous)
    setDeck(next)
    setDirty(true)
    if (sliderPointerRef.current !== null) return
    if (sliderTimerRef.current) window.clearTimeout(sliderTimerRef.current)
    sliderTimerRef.current = window.setTimeout(() => {
      if (sliderBaselineRef.current) {
        const snap = sliderBaselineRef.current
        sliderBaselineRef.current = null
        setPast((p) => [...p.slice(-39), snap])
        setFuture([])
      }
      sliderTimerRef.current = 0
    }, 380)
  }, [deckState, setDeck, setFuture, setPast])

  function startSliderDrag(event: React.PointerEvent<HTMLElement>) {
    if (sliderPointerRef.current !== null ||
        !(event.target instanceof Element) || !event.target.closest('[data-slot="slider-track"]')) return
    flushSliderTransaction()
    sliderPointerRef.current = event.pointerId
  }

  function finishSliderDrag(event: React.PointerEvent<HTMLElement>) {
    const pointerId = event.pointerId
    if (sliderPointerRef.current !== pointerId) return
    queueMicrotask(() => {
      if (sliderPointerRef.current !== pointerId) return
      sliderPointerRef.current = null
      flushSliderTransaction()
    })
  }

  function changeDeckSpacing(field: 'margin' | 'globalScale', value: number) {
    const next = Math.round(value)
    applyBatchedDeck(previous => previous[field] === next ? previous : { ...previous, [field]: next })
  }

  const handleUndo = useCallback(() => {
    flushSliderTransaction()
    const previous = pastState.current.at(-1)
    if (!previous) return
    setFuture(items => [cloneDeck(deckState.current), ...items.slice(0, 39)])
    setPast(items => items.slice(0, -1))
    setDeck(previous)
    setDirty(true)
    setActiveIndex(idx => Math.min(idx, previous.slides.length - 1))
  }, [deckState, flushSliderTransaction, pastState, setDeck, setFuture, setPast])

  const handleRedo = useCallback(() => {
    flushSliderTransaction()
    const next = futureState.current[0]
    if (!next) return
    setPast(items => [...items.slice(-39), cloneDeck(deckState.current)])
    setFuture(items => items.slice(1))
    setDeck(next)
    setDirty(true)
    setActiveIndex(idx => Math.min(idx, next.slides.length - 1))
  }, [deckState, flushSliderTransaction, futureState, setDeck, setFuture, setPast])

  // Settle Agent Diff Review cleanly if user switches slide or leaves selection
  const settleAgentReviewIfNeeded = useCallback(() => {
    if (agentState.status === 'review') {
      setAgentState({
        status: 'idle',
        instruction: '',
        targetSlideId: '',
        targetKey: '',
        summary: '',
        showingBefore: false,
      })
    }
  }, [agentState.status])

  const handleSelectSlide = useCallback(
    (idx: number) => {
      settleAgentReviewIfNeeded()
      setActiveIndex(Math.max(0, Math.min(deck.slides.length - 1, idx)))
      setSelectedTarget(null)
    },
    [deck.slides.length, settleAgentReviewIfNeeded],
  )

  const handleSelectTarget = useCallback(
    (target: string | null) => {
      if (target === null) settleAgentReviewIfNeeded()
      setSelectedTarget(target)
    },
    [settleAgentReviewIfNeeded],
  )

  // Harness pipeline status reflecting real deck & agent state
  const harnessSteps: HarnessStepState[] = useMemo(
    () => [
      {
        id: 'analyze',
        label: '1. Analyze 输入解析',
        script: boundMaster ? 'analyze_reference_pptx.py' : 'parse_markdown_to_outline.py',
        status: 'done',
        detail: boundMaster ? boundMaster.filename : '双层结构已对齐',
      },
      {
        id: 'build',
        label: '2. Build / Patch 构建',
        script: agentState.status === 'running' ? 'patch_slide.py (运行中)' : 'build_deck.py',
        status: agentState.status === 'running' ? 'running' : 'done',
        detail: `${deck.slides.length} 页 · ${deck.theme.style}`,
      },
      {
        id: 'validate',
        label: '3. Validate 质量门禁',
        script: 'validate_deck.py',
        status:
          validation.errorCount > 0 ? 'error' : validation.warningCount > 0 ? 'warn' : 'done',
        detail: `${validation.errorCount} ERR · ${validation.warningCount} WARN`,
      },
      {
        id: 'pptx',
        label: '4. PPTX 母版回填',
        script: 'fill_pptx_from_layouts.py',
        status: boundMaster ? 'done' : 'idle',
        detail: boundMaster ? `已绑定 ${boundMaster.filename}` : '未绑定企业母版',
      },
    ],
    [agentState.status, boundMaster, deck.slides.length, deck.theme.style, validation.errorCount, validation.warningCount],
  )

  // Sweep helper for light<->dark theme transitions & loading fresh decks
  const runWithSweep = useCallback(
    (originEl: HTMLElement | null | undefined, colors: readonly string[], applyChange: () => void) => {
      if (!originEl || typeof document === 'undefined' ||
        document.documentElement.dataset.glassMode !== 'webgl2' || !('startViewTransition' in document)) {
        applyChange()
        return
      }
      try {
        const origin = sweepFrom(originEl, 'center')
        void sweepPage({
          ...origin,
          under: null,
          colors,
          tune: { gather: 120 },
          work: Promise.resolve(),
          change: applyChange,
        })
      } catch {
        applyChange()
      }
    },
    [],
  )

  // Theme change (with sweep when crossing light <-> dark!)
  const handleChangeThemeStyle = useCallback(
    (style: ThemeStyleId, originEl?: HTMLElement | null) => {
      const prevDark = resolveThemeTokens(deck.theme).isDark
      const nextBuiltin =
        style !== 'custom' && style in BUILTIN_THEMES
          ? BUILTIN_THEMES[style as BuiltinStyleId]
          : null
      const nextDark = style === 'custom' ? Boolean(deck.theme.customTokens?.isDark) : Boolean(nextBuiltin?.isDark)

      const apply = () => {
        commitDeck((prev) => {
          const nextAccent =
            style === 'custom' && prev.theme.customTokens
              ? prev.theme.customTokens.accent
              : nextBuiltin?.defaultAccent || prev.theme.accent
          const nextPaper =
            style === 'custom' && prev.theme.customTokens
              ? prev.theme.customTokens.paper
              : nextBuiltin?.paper || prev.theme.paper
          return {
            ...prev,
            theme: {
              ...prev.theme,
              style,
              family: style,
              accent: nextAccent,
              paper: nextPaper,
            },
          }
        })
      }

      if (prevDark !== nextDark) {
        const colors = nextDark
          ? ['#0b1220', '#1e3a8a', '#38bdf8', '#e0f2fe']
          : ['#1d4ed8', '#3b82f6', '#93c5fd', '#f8fafc']
        runWithSweep(originEl, colors, apply)
      } else {
        apply()
      }
    },
    [commitDeck, deck.theme, runWithSweep],
  )

  // Global Accent change with real Auto Contrast Guard
  const handleChangeAccent = useCallback(
    (hex: string) => {
      const tokens = resolveThemeTokens(deck.theme)
      let finalHex = hex
      if (autoContrastGuard) {
        const safe = findSafeAccentColor(hex, tokens.paper)
        if (safe.toLowerCase() !== hex.toLowerCase()) {
          finalHex = safe
          toast(`主色 ${hex} 对比度不足，已自动校准为安全色 ${safe}`, {
            action: {
              label: '关闭保护',
              onAction: () => setAutoContrastGuard(false),
            },
          })
        }
      }
      commitDeck((prev) => ({
        ...prev,
        theme: {
          ...prev.theme,
          accent: finalHex,
        },
      }))
    },
    [autoContrastGuard, commitDeck, deck.theme],
  )

  // Update slide region / block styleOverrides with Auto Contrast Guard + 1:1 clamp
  const handlePatchOverride = useCallback(
    (patch: Partial<StyleOverrides>, commit = true) => {
      if (!selectedTarget) return
      const tokens = resolveThemeTokens(deck.theme)
      const isBlock = [...(activeSlide.blocks || []), ...(activeSlide.rightBlocks || [])].some(
        (b) => b.id === selectedTarget,
      )
      const bgHex = isBlock ? tokens.grey1 : tokens.paper

      const nextPatch = { ...patch }
      if (nextPatch.color && autoContrastGuard) {
        const ev = evaluateContrast(nextPatch.color, bgHex)
        if (!ev.pass) {
          const safe = findSafeTextColor(nextPatch.color, bgHex)
          toast(`字色 ${nextPatch.color} 在当前底色上对比度不足 (${ev.wcag.toFixed(1)}:1)，已自动校准为 ${safe}`, {
            action: {
              label: '临时关闭保护',
              onAction: () => setAutoContrastGuard(false),
            },
          })
          nextPatch.color = safe
        }
      }

      const updater = (prev: DeckDocument): DeckDocument => {
        const slides = prev.slides.map((s, idx) => {
          if (idx !== safeActiveIndex) return s
          if (s.blocks?.some((b) => b.id === selectedTarget)) {
            return {
              ...s,
              blocks: s.blocks.map((b) =>
                b.id === selectedTarget
                  ? { ...b, styleOverrides: clampStyleOverride({ ...(b.styleOverrides || {}), ...nextPatch }) }
                  : b,
              ),
            }
          }
          const curMap = s.styleOverrides || {}
          return {
            ...s,
            styleOverrides: {
              ...curMap,
              [selectedTarget]: clampStyleOverride({ ...(curMap[selectedTarget] || {}), ...nextPatch }),
            },
          }
        })
        return { ...prev, slides }
      }

      if (commit) commitDeck(updater)
      else applyBatchedDeck(updater)
    },
    [activeSlide.blocks, activeSlide.rightBlocks, applyBatchedDeck, autoContrastGuard, commitDeck, deck.theme, safeActiveIndex, selectedTarget],
  )

  const handleOneClickSafeColor = useCallback(
    (safeHex: string) => {
      if (!selectedTarget) return
      commitDeck((prev) => {
        const slides = prev.slides.map((s, idx) => {
          if (idx !== safeActiveIndex) return s
          if (s.blocks?.some((b) => b.id === selectedTarget)) {
            return {
              ...s,
              blocks: s.blocks.map((b) =>
                b.id === selectedTarget
                  ? { ...b, styleOverrides: { ...(b.styleOverrides || {}), color: safeHex } }
                  : b,
              ),
            }
          }
          return {
            ...s,
            styleOverrides: {
              ...(s.styleOverrides || {}),
              [selectedTarget]: { ...(s.styleOverrides?.[selectedTarget] || {}), color: safeHex },
            },
          }
        })
        return { ...prev, slides }
      })
      toast.success(`已应用自适应安全色 ${safeHex}`, {
        action: { label: '撤销', onAction: handleUndo },
      })
    },
    [commitDeck, handleUndo, safeActiveIndex, selectedTarget],
  )

  // Drag offset handler
  const handleDragOffset = useCallback(
    (targetKey: string, ox: number, oy: number, commit: boolean) => {
      const updater = (prev: DeckDocument): DeckDocument => {
        const slides = prev.slides.map((s, idx) => {
          if (idx !== safeActiveIndex) return s
          if (s.blocks?.some((b) => b.id === targetKey)) {
            return {
              ...s,
              blocks: s.blocks.map((b) =>
                b.id === targetKey
                  ? { ...b, styleOverrides: clampStyleOverride({ ...(b.styleOverrides || {}), offsetX: ox, offsetY: oy }) }
                  : b,
              ),
            }
          }
          return {
            ...s,
            styleOverrides: {
              ...(s.styleOverrides || {}),
              [targetKey]: clampStyleOverride({ ...(s.styleOverrides?.[targetKey] || {}), offsetX: ox, offsetY: oy }),
            },
          }
        })
        return { ...prev, slides }
      }
      applyBatchedDeck(updater)
      if (commit) flushSliderTransaction()
    },
    [applyBatchedDeck, flushSliderTransaction, safeActiveIndex],
  )

  // Double-click inline text edit
  const handleUpdateText = useCallback(
    (fieldPath: string, nextValue: string) => {
      commitDeck((prev) => {
        const slides = prev.slides.map((s, idx) => {
          if (idx !== safeActiveIndex) return s
          const nextSlide: Slide = JSON.parse(JSON.stringify(s))
          if (fieldPath === 'title') nextSlide.title = nextValue
          else if (fieldPath === 'subtitle') nextSlide.subtitle = nextValue
          else if (fieldPath === 'kicker') nextSlide.kicker = nextValue
          else if (fieldPath.startsWith('blocks.')) {
            const [, blkId, prop] = fieldPath.split('.')
            nextSlide.blocks = (nextSlide.blocks || []).map((b) =>
              b.id === blkId ? { ...b, [prop]: nextValue } : b,
            )
          } else if (fieldPath.startsWith('pillars.')) {
            const [, iStr, prop] = fieldPath.split('.')
            const i = Number(iStr)
            if (nextSlide.pillars?.[i]) (nextSlide.pillars[i] as Record<string, string>)[prop] = nextValue
          } else if (fieldPath.startsWith('cards.')) {
            const [, iStr, prop] = fieldPath.split('.')
            const i = Number(iStr)
            if (nextSlide.cards?.[i]) (nextSlide.cards[i] as Record<string, unknown>)[prop] = nextValue
          } else if (fieldPath.startsWith('steps.')) {
            const [, iStr, prop] = fieldPath.split('.')
            const i = Number(iStr)
            if (nextSlide.steps?.[i]) (nextSlide.steps[i] as Record<string, unknown>)[prop] = nextValue
          } else if (fieldPath.startsWith('quadrants.')) {
            const [, iStr, prop] = fieldPath.split('.')
            const i = Number(iStr)
            if (nextSlide.quadrants?.[i]) (nextSlide.quadrants[i] as Record<string, unknown>)[prop] = nextValue
          }
          return nextSlide
        })
        return { ...prev, slides }
      })
    },
    [commitDeck, safeActiveIndex],
  )

  // Slide CRUD (monotonic unique IDs + single-slide delete protection)
  const handleAddSlide = useCallback(
    (layout: LayoutType) => {
      const newSlide = createSlideForLayout(layout, nextUniqueId('slide'), deck.slides.length + 1)
      commitDeck((prev) => {
        const nextSlides = [...prev.slides]
        nextSlides.splice(safeActiveIndex + 1, 0, newSlide)
        return { ...prev, slides: nextSlides }
      })
      setActiveIndex(safeActiveIndex + 1)
      setSelectedTarget(null)
      toast.success(`已插入「${layout}」骨架新页`)
    },
    [commitDeck, deck.slides.length, safeActiveIndex],
  )

  const handleDuplicateSlide = useCallback(() => {
    const copy: Slide = JSON.parse(JSON.stringify(activeSlide))
    copy.id = nextUniqueId('slide')
    copy.title = `${copy.title} (副本)`
    commitDeck((prev) => {
      const nextSlides = [...prev.slides]
      nextSlides.splice(safeActiveIndex + 1, 0, copy)
      return { ...prev, slides: nextSlides }
    })
    setActiveIndex(safeActiveIndex + 1)
    toast('已复制当前页')
  }, [activeSlide, commitDeck, safeActiveIndex])

  const handleDeleteSlide = useCallback(() => {
    if (deck.slides.length <= 1) return
    const removedTitle = activeSlide.title
    commitDeck((prev) => ({
      ...prev,
      slides: prev.slides.filter((_, idx) => idx !== safeActiveIndex),
    }))
    setActiveIndex((idx) => Math.max(0, Math.min(idx, deck.slides.length - 2)))
    setSelectedTarget(null)
    toast(`已删除「${removedTitle}」`, {
      action: { label: '撤销', onAction: handleUndo },
    })
  }, [activeSlide.title, commitDeck, deck.slides.length, handleUndo, safeActiveIndex])

  const handleMoveSlide = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (fromIdx === toIdx || toIdx < 0 || toIdx >= deck.slides.length) return
      commitDeck((prev) => {
        const next = [...prev.slides]
        const [item] = next.splice(fromIdx, 1)
        next.splice(toIdx, 0, item)
        return { ...prev, slides: next }
      })
      setActiveIndex(toIdx)
    },
    [commitDeck, deck.slides.length],
  )

  // Change current slide layout while preserving title & speakerNotes
  const handleChangeSlideLayout = useCallback(
    (layout: LayoutType) => {
      commitDeck((prev) => {
        const slides = prev.slides.map((s, idx) => {
          if (idx !== safeActiveIndex) return s
          const template = createSlideForLayout(layout, s.id, idx + 1)
          return {
            ...template,
            kicker: s.kicker,
            title: s.title,
            motion: s.motion,
            speakerNotes: s.speakerNotes,
            styleOverrides: s.styleOverrides,
          }
        })
        return { ...prev, slides }
      })
      setSelectedTarget(null)
    },
    [commitDeck, safeActiveIndex],
  )

  // Single-pass Motion Preview (AC-08)
  const handlePreviewMotion = useCallback(() => {
    if (motionTimerRef.current) window.clearTimeout(motionTimerRef.current)
    setMotionPlayActive(true)
    setMotionPlayTick((t) => t + 1)
    motionTimerRef.current = window.setTimeout(() => {
      setMotionPlayActive(false)
    }, 1150)
  }, [])

  // Compose block add / delete / chart update
  const handleAddComposeBlock = useCallback(
    (kind: ComposeBlock['type']) => {
      const id = nextUniqueId(kind)
      const newBlock: ComposeBlock =
        kind === 'chart'
          ? {
              id,
              type: 'chart',
              span: 1,
              motion: 'zoom-in',
              chartType: 'bar',
              title: '新增指标对比图表',
              unit: '%',
              showValues: true,
              labels: ['Q1', 'Q2', 'Q3', 'Q4'],
              series: [{ name: '达成率', data: [62, 74, 83, 95] }],
            }
          : kind === 'swimlane'
            ? {
                id,
                type: 'swimlane',
                span: 2,
                title: '跨团队协作泳道',
                lanes: [
                  { role: '产品规划', task: '确认核心目标与缺口业务口径' },
                  { role: '工程研发', task: '生成 ppt-deck.1 并跑通门禁校验' },
                  { role: '管理层', task: '审阅决策页并拍板资源预算' },
                ],
                return: { from: 2, to: 0, label: '驳回修订' },
              }
            : kind === 'image'
              ? {
                  id,
                  type: 'image',
                  span: 1,
                  title: '产品截图 / 视觉素材',
                  alt: '16:9 高清产品架构图占位',
                  caption: '支持嵌入 PNG / JPEG / WebP 素材',
                }
              : {
                  id,
                  type: 'text',
                  span: 1,
                  title: '新增结构化结论块',
                  text: '保持 60–110 字精简屏幕表达，详细论证统一沉淀至 speakerNotes.talk[]。',
                }

      commitDeck((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === safeActiveIndex ? { ...s, blocks: [...(s.blocks || []), newBlock] } : s,
        ),
      }))
      setSelectedTarget(id)
      toast.success(`已向自由组合页添加「${kind}」区块`)
    },
    [commitDeck, safeActiveIndex],
  )

  const handleDeleteComposeBlock = useCallback(
    (blockId: string) => {
      commitDeck((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === safeActiveIndex
            ? { ...s, blocks: (s.blocks || []).filter((b) => b.id !== blockId) }
            : s,
        ),
      }))
      setSelectedTarget(null)
      toast('已删除选中组合块', { action: { label: '撤销', onAction: handleUndo } })
    },
    [commitDeck, handleUndo, safeActiveIndex],
  )

  const handleUpdateChartBlock = useCallback(
    (blockId: string, updater: (blk: ComposeBlock) => ComposeBlock) => {
      applyBatchedDeck((prev) => ({
        ...prev,
        slides: prev.slides.map((s, idx) =>
          idx === safeActiveIndex
            ? { ...s, blocks: (s.blocks || []).map((b) => (b.id === blockId ? updater(b) : b)) }
            : s,
        ),
      }))
    },
    [applyBatchedDeck, safeActiveIndex],
  )

  useEffect(() => {
    const turn = workbench.turn
    if (!turn) return
    setAgentState({
      status: turn.status === 'running' ? 'running' : turn.status === 'review' ? 'review' :
        turn.status === 'failed' ? 'error' : 'idle',
      instruction: turn.instruction, targetSlideId: turn.slideId, targetKey: turn.targetKey,
      summary: turn.summary, showingBefore: false, errorMessage: turn.errorMessage,
      beforeSnapshot: turn.beforeSlide ? toEditorSlide(turn.beforeSlide) : undefined,
      afterSnapshot: turn.afterSlide ? toEditorSlide(turn.afterSlide) : undefined,
      wcagReport: turn.wcagReport,
    })
  }, [workbench.turn])

  const runAgentRevision = useCallback(async (overrideInstruction?: string) => {
    const instruction = (overrideInstruction ?? agentInput).trim()
    if (!instruction) { setAgentInputError('请输入修订指令'); return }
    setAgentInputError(null)
    try {
      const current = await save()
      const started = await studio.startTurn(current.id, {
        instruction, slideId: activeSlide.id, targetKey: selectedTarget ?? 'title', preempt: false,
      })
      const session = await studio.session(current.id)
      const next = session.activeTurn?.turnId === started.turnId ? session.activeTurn :
        session.recentTurns.find(turn => turn.turnId === started.turnId)
      if (next) setTurn(next)
    } catch (error) {
      setAgentState(previous => ({ ...previous, status: 'error', errorMessage: error instanceof Error ? error.message : '局部修订失败' }))
    }
  }, [activeSlide.id, agentInput, save, selectedTarget, setTurn])

  const handleCancelAgentRunning = async () => {
    const turn = workbench.turn
    if (!turn) return
    try { await studio.cancel(turn.turnId); setTurn({ ...turn, status: 'cancelled' }) }
    catch (reason) { reportError(reason) }
  }
  const handleToggleAgentCompare = () => setAgentState(state => ({ ...state, showingBefore: !state.showingBefore }))
  const decide = async (action: 'apply' | 'reject') => {
    if (!workbench.turn || !record) return
    try {
      await studio.decision(workbench.turn.turnId, action, action === 'apply' ? record.version : undefined)
      if (action === 'apply') {
        setPast(previous => [...previous.slice(-39), deck])
        setFuture([])
        adopt(await studio.deck(record.id))
        setDirty(true)
      }
      setTurn({ ...workbench.turn, status: action === 'apply' ? 'applied' : 'rejected' })
    } catch (reason) {
      reportError(reason)
      void refresh(record.id).catch(reportError)
    }
  }
  const handleAcceptAgentDiff = () => { void decide('apply') }
  const handleRejectAgentDiff = () => { void decide('reject') }
  const previewSlide = agentState.status === 'review' && agentState.targetSlideId === activeSlide.id && !agentState.showingBefore
    ? agentState.afterSnapshot ?? activeSlide : activeSlide

  const autoFix = async (scope: 'contrast' | 'notes') => {
    try {
      const previous = deck
      const fixed = await workbench.repair(scope)
      if (fixed.fixedCount > 0) {
        setPast(items => [...items.slice(-39), previous])
        setFuture([])
        setDirty(true)
        toast.success('已修复并保存', { action: { label: '撤销', onAction: handleUndo } })
      } else toast('当前没有可修复项')
    } catch (error) { reportError(error) }
  }
  const handleAutoFixContrast = () => { void autoFix('contrast') }
  const handleAutoFixNotes = () => { void autoFix('notes') }

  const handleRunExport = async (format: ExportFormat, acknowledgeWarnings = false) => {
    const tab = format === 'pdf' ? window.open('', '_blank') : null
    try {
      const current = await save()
      const result = await studio.export(current.id, format === 'html-final' ? 'html-clean' : format, acknowledgeWarnings)
      if (!result.downloadUrl.startsWith(`${API_BASE_PATH}/exports/`)) throw new Error('无效的下载地址')
      if (format === 'pdf') {
        if (!tab) throw new Error('请允许新窗口以打开打印预览')
        const response = await fetch(result.downloadUrl, { credentials: 'same-origin' })
        if (!response.ok) throw new Error('打印预览下载失败')
        const printDocument = await response.text()
        const blob = new Blob([printDocument, '<script>addEventListener("load",()=>print(),{once:true})</script>'], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        tab.location.replace(url)
        window.setTimeout(() => URL.revokeObjectURL(url), 60000)
      } else {
        const link = document.createElement('a')
        link.href = result.downloadUrl
        link.download = result.filename
        link.click()
      }
      setDirty(false)
      setExportResetKey(key => key + 1)
      toast.success(`交付已生成：${result.filename}`)
    } catch (error) { tab?.close(); throw error }
  }

  const uploadMaster = useCallback(async (file: File) => masterPresentation(await studio.uploadMaster(file)), [])
  const bindMaster = useCallback(async (master: PptxMasterBinding) => {
    const current = await save()
    adopt(await studio.bindMaster(current.id, master.id))
    setBoundMaster(master)
  }, [adopt, save])
  const openConversation = async () => {
    try {
      const saved = await save()
      const current = await studio.deck(saved.id)
      const request = postHost({ type: 'dsh-ppt:open-chat-session', payload: {
        deckId: current.id, mode: current.boundDshSessionId ? 'resume-bound' : 'start-new',
        boundSessionId: current.boundDshSessionId ?? undefined,
        draftPrompt: `请使用 html-ppt-studio 技能继续完善文稿《${current.title}》。`,
      } })
      if (request) chatRequests.current.set(request, current.id)
    } catch (error) { reportError(error) }
  }

  // Global keyboard shortcuts (strictly disabled inside input/textarea/contenteditable!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (e.defaultPrevented || el?.closest('[role="dialog"], [role="alertdialog"]') || launchpadOpen || exportOpen) return
      const inEditable = Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable),
      )

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !inEditable) {
        e.preventDefault()
        if (e.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y' && !inEditable) {
        e.preventDefault()
        handleRedo()
        return
      }
      if (inEditable) return

      if (e.key === 'Escape') {
        if (presentOpen) setPresentOpen(false)
        else if (overviewOpen) setOverviewOpen(false)
        else if (leftDrawerOpen || rightDrawerOpen) {
          setLeftDrawerOpen(false)
          setRightDrawerOpen(false)
        } else if (selectedTarget) {
          handleSelectTarget(null)
        } else if (view === 'canvas') {
          setOverviewOpen(true)
        }
        return
      }

      if ((e.key === 'f' || e.key === 'F') && view === 'canvas' && !overviewOpen) {
        e.preventDefault()
        setPresentOpen((p) => !p)
        return
      }

      // Arrow key nudging when a block is selected in Canvas view (2px / Shift 8px)
      if (
        view === 'canvas' &&
        selectedTarget &&
        !overviewOpen &&
        !presentOpen &&
        ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        e.preventDefault()
        const step = e.shiftKey ? 8 : 2
        const blk = [...(activeSlide.blocks || []), ...(activeSlide.rightBlocks || [])].find(
          (b) => b.id === selectedTarget,
        )
        const cur = (blk ? blk.styleOverrides : activeSlide.styleOverrides?.[selectedTarget]) || {}
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        handlePatchOverride(
          { offsetX: (cur.offsetX ?? 0) + dx, offsetY: (cur.offsetY ?? 0) + dy },
          false,
        )
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeSlide.blocks,
    activeSlide.rightBlocks,
    activeSlide.styleOverrides,
    exportOpen,
    handlePatchOverride,
    handleRedo,
    handleSelectTarget,
    handleUndo,
    launchpadOpen,
    leftDrawerOpen,
    overviewOpen,
    presentOpen,
    rightDrawerOpen,
    selectedTarget,
    view,
  ])

  // Global Zero-Click File Drag-and-Drop Router
  useEffect(() => {
    let dragCounter = 0
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        dragCounter += 1
        setFileDropActive(true)
      }
    }
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
      }
    }
    const onDragLeave = () => {
      dragCounter = Math.max(0, dragCounter - 1)
      if (dragCounter === 0) setFileDropActive(false)
    }
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      dragCounter = 0
      setFileDropActive(false)
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
      if (['.md', '.markdown', '.txt'].includes(ext)) {
        const reader = new FileReader()
        reader.onload = () => {
          setExternalMdSeed(String(reader.result || ''))
          setLaunchpadTab('markdown')
          setLaunchpadOpen(true)
        }
        reader.readAsText(file)
      } else if (['.pptx', '.potx'].includes(ext)) {
        void uploadMaster(file).then(bindMaster).catch(reportError)
        setLaunchpadTab('pptx')
        setLaunchpadOpen(true)
      } else if (['.html', '.htm', '.css'].includes(ext)) {
        const reader = new FileReader()
        reader.onload = () => {
          setExternalHtmlSeed(String(reader.result || ''))
          setLaunchpadTab('html')
          setLaunchpadOpen(true)
        }
        reader.readAsText(file)
      } else if (ext === '.json') {
        const reader = new FileReader()
        reader.onload = () => {
          try {
            const parsed = importDeck(JSON.parse(String(reader.result ?? '')))
            if (dirty && !window.confirm('导入将切换文稿。继续？')) return
            void workbench.replace(parsed).then(() => {
              setActiveIndex(0)
              toast.success(`已导入源稿 ${file.name}`)
            }).catch(reportError)
          } catch (error) { reportError(error) }
        }
        reader.readAsText(file)
      } else {
        toast.error(`不支持 ${ext || '该文件类型'}，请拖入 .md / .pptx / .potx / .html / .json 文件`)
      }
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [bindMaster, dirty, reportError, uploadMaster, workbench.replace])

  const buildAgentPromptForIssue = useCallback((issue: ValidationIssue): string => {
    const pageNum = typeof issue.slideIndex === 'number' ? issue.slideIndex + 1 : safeActiveIndex + 1
    const target = issue.targetKey && issue.targetKey !== 'speakerNotes' ? issue.targetKey : 'title'
    if (issue.ruleId === 'charBudget') {
      return `将第 ${pageNum} 页可见正文精简至 110 字以内，将明细说明自动下沉至 speakerNotes.talk[]，保留核心结论`
    }
    if (issue.ruleId === 'contrast') {
      return `修复第 ${pageNum} 页 ${target} 配色对比度，按当前底色自适应校准至 WCAG ≥ 4.5:1 且 APCA Lc ≥ 60`
    }
    if (issue.ruleId === 'tableBudget') {
      return `将第 ${pageNum} 页表格精简至 ≤ 5 列 × 5 行，其余明细下沉至 speakerNotes.talk[]`
    }
    if (issue.ruleId === 'speakerNotes') {
      return `补全第 ${pageNum} 页三段式演讲备注（purpose / talk[] / transition）`
    }
    return `修复第 ${pageNum} 页异常：${issue.message}（${issue.suggestion}）`
  }, [safeActiveIndex])

  const handleLocateIssue = useCallback(
    (issue: ValidationIssue) => {
      const prompt = buildAgentPromptForIssue(issue)
      const target = issue.targetKey && issue.targetKey !== 'speakerNotes' ? issue.targetKey : 'title'
      setClosePopoversSignal((s) => s + 1)
      settleAgentReviewIfNeeded()
      if (typeof issue.slideIndex === 'number') {
        setActiveIndex(issue.slideIndex)
      }
      setView('canvas')
      setSelectedTarget(target)
      setAgentInput(prompt)
      setAgentInputError(null)
      setAgentPrefillBadge('已带入门禁修复指令')
      setAgentPrefillSeq((seq) => seq + 1)
      toast(`已定位至第 ${(issue.slideIndex ?? safeActiveIndex) + 1} 页并带入修复指令，按回车或点「局部修订」即可执行`)
    },
    [buildAgentPromptForIssue, safeActiveIndex, settleAgentReviewIfNeeded],
  )

  const hideShellForOverlay = presentOpen || overviewOpen

  return (
    <div className="grid h-dvh w-screen grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
      {/* Hide underlying workbench shell with display:none during Fullscreen/Overview overlays so background glass buttons exit WebGL2 SDF pool completely */}
      <div className={hideShellForOverlay ? 'hidden' : 'contents'}>
      {/* Liquid Glass Topbar (48px uniform control row, ZERO fake macOS traffic lights) */}
      <Topbar
        deck={deck}
        view={view}
        onViewChange={(nextView) => {
          setClosePopoversSignal((s) => s + 1)
          setView(nextView)
        }}
        dirty={dirty}
        saveLabel={saveLabel}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenLaunchpad={() => {
          setClosePopoversSignal((s) => s + 1)
          setLaunchpadTab('wish')
          setLaunchpadOpen(true)
        }}
        onOpenExport={() => {
          setClosePopoversSignal((s) => s + 1)
          setLaunchpadOpen(false)
          setExportOpen(true)
        }}
        onOpenOverview={() => setOverviewOpen(true)}
        onOpenPresent={() => setPresentOpen(true)}
        validation={validation}
        onSearchQueryChange={setSearchQuery}
        onJumpToSlide={(idx, target) => {
          setActiveIndex(idx)
          setSelectedTarget(target || null)
        }}
        onToggleLeftDrawer={() => {
          setLeftDrawerOpen((v) => !v)
          setRightDrawerOpen(false)
        }}
        onToggleRightDrawer={() => {
          setRightDrawerOpen((v) => !v)
          setLeftDrawerOpen(false)
        }}
        exportResetKey={exportResetKey}
      />

      {(workbench.error || workbench.conflict || bridgeReady || (workbench.boot?.decks.length ?? 0) > 1) &&
        <div className="fixed bottom-3 left-3 z-20 flex max-w-[74vw] flex-wrap items-center gap-2 rounded-xl bg-white/95 px-3 py-2 text-xs shadow">
          {workbench.error && <span role="alert">{workbench.error}</span>}
          {workbench.conflict && <><span role="alert">文稿已从主对话更新，本地编辑尚未合并。</span>
            <button type="button" onClick={workbench.useRemote}>载入外部版本</button>
            <button type="button" onClick={() => void workbench.saveLocalCopy().catch(reportError)}>保留本地副本</button></>}
          {bridgeReady && <button type="button" onClick={() => void openConversation()}>打开主对话</button>}
          {(workbench.boot?.decks.length ?? 0) > 1 && <select aria-label="文稿列表" value={record?.id ?? ''} onChange={event => void openDeck(event.target.value).catch(reportError)}>
            {workbench.boot?.decks.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>}
        </div>}
      {/* Main Content Area */}
      {view === 'canvas' && (
        <main
          className="relative grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[224px_minmax(0,1fr)_292px] xl:grid-cols-[252px_minmax(0,1fr)_328px] gap-3 p-3 overflow-hidden"
          onPointerDownCapture={startSliderDrag}
          onPointerUpCapture={finishSliderDrag}
          onPointerCancelCapture={finishSliderDrag}
          onLostPointerCapture={finishSliderDrag}
        >
          {/* Desktop Left Filmstrip */}
          <div className="hidden lg:block min-h-0 h-full">
            <Filmstrip
              deck={deck}
              activeIndex={safeActiveIndex}
              onSelectSlide={handleSelectSlide}
              onAddSlide={handleAddSlide}
              onDuplicateSlide={handleDuplicateSlide}
              onDeleteSlide={handleDeleteSlide}
              onMoveSlide={handleMoveSlide}
              validation={validation}
              searchQuery={searchQuery}
              onClearSearch={() => setSearchQuery('')}
            />
          </div>

          {/* Center Column: Dedicated non-overlapping flex/grid slots for Format HUD + 16:9 Stage + Agent HUD */}
          <section
            aria-label="16:9 幻灯片主舞台区"
            className="grid min-h-0 min-w-0 h-full grid-rows-[auto_minmax(0,1fr)_auto] gap-2.5 overflow-hidden"
          >
            {/* Slot 1: Format HUD (never overlaps 16:9 stage!) */}
            <FormatHud
              deck={deck}
              slide={previewSlide}
              selectedTarget={selectedTarget}
              closePopoversSignal={closePopoversSignal}
              onPatchOverride={handlePatchOverride}
              onResetOffset={() => handlePatchOverride({ offsetX: 0, offsetY: 0 }, true)}
              onOneClickSafeColor={handleOneClickSafeColor}
            />

            {/* Slot 2: Optical-Pure 16:9 Stage (NO glass refraction or blur filters!) */}
            <div className="min-h-0 min-w-0 rounded-2xl border border-slate-300/60 bg-slate-200/45 p-3 sm:p-4 flex items-center justify-center overflow-hidden">
              <ScaledSlideBox
                deck={deck}
                slide={previewSlide}
                slideIndex={safeActiveIndex}
                interactive
                selectedTarget={selectedTarget}
                onSelectTarget={handleSelectTarget}
                onUpdateText={handleUpdateText}
                onDragOffset={handleDragOffset}
                showSafeGrid={showSafeGrid}
                showHoverTips={showHoverTips}
                playMotion={motionPlayActive}
                motionPlayTick={motionPlayTick}
              />
            </div>

            {/* Slot 3: Agent Local Revision HUD (never overlaps 16:9 stage!) */}
            <AgentHud
              selectedTarget={selectedTarget}
              agentState={agentState}
              inputValue={agentInput}
              onInputChange={(v) => {
                setAgentInput(v)
                if (agentInputError) setAgentInputError(null)
                if (!v.trim()) setAgentPrefillBadge(null)
              }}
              onSubmit={(chipCmd) => runAgentRevision(chipCmd)}
              onCancelRunning={handleCancelAgentRunning}
              onToggleCompare={handleToggleAgentCompare}
              onAcceptDiff={handleAcceptAgentDiff}
              onRejectDiff={handleRejectAgentDiff}
              onRetry={() => runAgentRevision(agentState.instruction || agentInput)}
              inputError={agentInputError}
              prefillSeq={agentPrefillSeq}
              prefillBadge={agentPrefillBadge}
            />
          </section>

          {/* Desktop Right Inspector */}
          <div className="hidden lg:block min-h-0 h-full">
            <Inspector
              deck={deck}
              slide={activeSlide}
              selectedTarget={selectedTarget}
              closePopoversSignal={closePopoversSignal}
              validation={validation}
              autoContrastGuard={autoContrastGuard}
              onToggleAutoContrast={setAutoContrastGuard}
              showHoverTips={showHoverTips}
              onToggleHoverTips={setShowHoverTips}
              showSafeGrid={showSafeGrid}
              onToggleSafeGrid={setShowSafeGrid}
              onChangeThemeStyle={handleChangeThemeStyle}
              onChangeAccent={handleChangeAccent}
              onChangeMargin={value => changeDeckSpacing('margin', value)}
              onChangeGlobalScale={value => changeDeckSpacing('globalScale', value)}
              onChangeSlideLayout={handleChangeSlideLayout}
              onChangeSlideMotion={(motion) =>
                commitDeck((prev) => ({
                  ...prev,
                  slides: prev.slides.map((s, i) => (i === safeActiveIndex ? { ...s, motion } : s)),
                }))
              }
              onPreviewMotion={handlePreviewMotion}
              onAddComposeBlock={handleAddComposeBlock}
              onDeleteComposeBlock={handleDeleteComposeBlock}
              onUpdateChartBlock={handleUpdateChartBlock}
              onClearOverrides={() => {
                if (!selectedTarget) return
                commitDeck((prev) => ({
                  ...prev,
                  slides: prev.slides.map((s, idx) => {
                    if (idx !== safeActiveIndex) return s
                    if (s.blocks?.some((b) => b.id === selectedTarget)) {
                      return {
                        ...s,
                        blocks: s.blocks.map((b) =>
                          b.id === selectedTarget ? { ...b, styleOverrides: undefined } : b,
                        ),
                      }
                    }
                    const nextOvr = { ...(s.styleOverrides || {}) }
                    delete nextOvr[selectedTarget]
                    return { ...s, styleOverrides: nextOvr }
                  }),
                }))
                toast('已清除选中区块的 styleOverrides')
              }}
              onOpenJsonGate={() => setView('json')}
              harnessSteps={harnessSteps}
            />
          </div>

          {/* Responsive Slide-Over Drawers for <= 1024px viewports (AC-19) */}
          {leftDrawerOpen && (
            <div className="lg:hidden fixed inset-0 z-50 flex">
              <button type="button" aria-label="关闭页面胶片栏" className="absolute inset-0 bg-slate-900/35 backdrop-blur-xs" onClick={() => setLeftDrawerOpen(false)} />
              <div className="relative w-[272px] h-full p-3">
                <Filmstrip
                  deck={deck}
                  activeIndex={safeActiveIndex}
                  onSelectSlide={(idx) => {
                    handleSelectSlide(idx)
                    setLeftDrawerOpen(false)
                  }}
                  onAddSlide={handleAddSlide}
                  onDuplicateSlide={handleDuplicateSlide}
                  onDeleteSlide={handleDeleteSlide}
                  onMoveSlide={handleMoveSlide}
                  validation={validation}
                  searchQuery={searchQuery}
                  onClearSearch={() => setSearchQuery('')}
                />
              </div>
            </div>
          )}

          {rightDrawerOpen && (
            <div className="lg:hidden fixed inset-0 z-50 flex justify-end">
              <button type="button" aria-label="关闭属性面板" className="absolute inset-0 bg-slate-900/35 backdrop-blur-xs" onClick={() => setRightDrawerOpen(false)} />
              <div className="relative w-[320px] h-full p-3">
                <Inspector
                  deck={deck}
                  slide={activeSlide}
                  selectedTarget={selectedTarget}
                  closePopoversSignal={closePopoversSignal}
                  validation={validation}
                  autoContrastGuard={autoContrastGuard}
                  onToggleAutoContrast={setAutoContrastGuard}
                  showHoverTips={showHoverTips}
                  onToggleHoverTips={setShowHoverTips}
                  showSafeGrid={showSafeGrid}
                  onToggleSafeGrid={setShowSafeGrid}
                  onChangeThemeStyle={handleChangeThemeStyle}
                  onChangeAccent={handleChangeAccent}
                  onChangeMargin={value => changeDeckSpacing('margin', value)}
                  onChangeGlobalScale={value => changeDeckSpacing('globalScale', value)}
                  onChangeSlideLayout={handleChangeSlideLayout}
                  onChangeSlideMotion={(motion) =>
                    commitDeck((prev) => ({
                      ...prev,
                      slides: prev.slides.map((s, i) => (i === safeActiveIndex ? { ...s, motion } : s)),
                    }))
                  }
                  onPreviewMotion={handlePreviewMotion}
                  onAddComposeBlock={handleAddComposeBlock}
                  onDeleteComposeBlock={handleDeleteComposeBlock}
                  onUpdateChartBlock={handleUpdateChartBlock}
                  onClearOverrides={() => {}}
                  onOpenJsonGate={() => {
                    setRightDrawerOpen(false)
                    setView('json')
                  }}
                  harnessSteps={harnessSteps}
                />
              </div>
            </div>
          )}
        </main>
      )}

      {view === 'json' && (
        <JsonGateView
          deck={deck}
          activeSlideIndex={safeActiveIndex}
          validation={validation}
          onExportJson={() => void handleRunExport('json', true).catch(reportError)}
          onImportJson={(parsed) => {
            if (dirty && !window.confirm('导入将切换文稿。继续？')) return
            void workbench.replace(parsed).then(() => {
              setActiveIndex(0)
              toast.success(`已导入 ${parsed.slides.length} 页 ppt-deck.1 源稿`)
            }).catch(reportError)
          }}
          onLocateIssue={handleLocateIssue}
          onAutoFixContrast={handleAutoFixContrast}
          onAutoFixNotes={handleAutoFixNotes}
        />
      )}

      {view === 'presenter' && (
        <PresenterView
          deck={deck}
          saveLabel={saveLabel}
          activeIndex={safeActiveIndex}
          onSelectSlide={handleSelectSlide}
          onUpdateSpeakerNotes={(slideIdx, nextNotes: SpeakerNotes) => {
            applyBatchedDeck((prev) => ({
              ...prev,
              slides: prev.slides.map((s, i) => (i === slideIdx ? { ...s, speakerNotes: nextNotes } : s)),
            }))
          }}
          onUpdatePresenterConfig={(patch: Partial<PresenterConfig>) => {
            setDeck((prev) => ({
              ...prev,
              presenter: { ...prev.presenter, ...patch },
            }))
          }}
        />
      )}
      </div>

      {/* Launchpad Modal */}
      <LaunchpadDialog
        open={launchpadOpen}
        onOpenChange={setLaunchpadOpen}
        initialTab={launchpadTab}
        currentDeck={deck}
        dirty={dirty}
        boundMaster={boundMaster}
        onUploadMaster={uploadMaster}
        gallery={workbench.boot?.gallery?.starterTemplates ?? []}
        onBindMaster={(master, applyTheme) => {
          void bindMaster(master).then(() => {
          if (applyTheme) {
            commitDeck((prev) => ({
              ...prev,
              theme: {
                style: 'custom',
                family: 'custom',
                accent: master.tokens.accent,
                paper: master.tokens.paper,
                aspectRatio: '16:9',
                customTokens: master.tokens,
              },
            }))
          }
          toast.success(`已绑定企业母版：${master.filename}`)
          }).catch(reportError)
        }}
        onApplyStyleOnly={(style, accent, customTokens?: CustomThemeTokens) => {
          const paper =
            style === 'custom' && customTokens
              ? customTokens.paper
              : BUILTIN_THEMES[(style as BuiltinStyleId) in BUILTIN_THEMES ? (style as BuiltinStyleId) : 'swiss'].paper
          commitDeck((prev) => ({
            ...prev,
            theme: {
              style,
              family: style,
              accent,
              paper,
              aspectRatio: '16:9',
              ...(customTokens ? { customTokens } : {}),
            },
          }))
          toast.success(`已套用视觉风格（保留现有 ${deck.slides.length} 页内容）`)
        }}
        onReplaceDeck={async (nextDeck, originEl) => {
          const previous = deck
          await workbench.replace(nextDeck)
          const isDark = resolveThemeTokens(nextDeck.theme).isDark
          const colors = isDark
            ? ['#0b1220', '#1e3a8a', '#38bdf8', '#e0f2fe']
            : ['#1d4ed8', '#3b82f6', '#93c5fd', '#f8fafc']
          runWithSweep(originEl, colors, () => {
            setPast(items => [...items.slice(-39), previous])
            setFuture([])
            setDirty(false)
            setActiveIndex(0)
            setSelectedTarget(null)
            setView('canvas')
          })
          toast.success(`已载入「${nextDeck.deckTitle}」（${nextDeck.slides.length} 页）`, {
            action: { label: '撤销', onAction: handleUndo },
          })
        }}
        onExportJsonFirst={() => handleRunExport('json', true)}
        externalMarkdownSeed={externalMdSeed}
        externalHtmlSeed={externalHtmlSeed}
      />

      {/* Export Delivery Modal (Soft Gate + 1-click Fix + Standard Primary Button) */}
      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        deck={deck}
        validation={validation}
        boundMaster={boundMaster}
        hasBoundMaster={Boolean(record?.masterId || boundMaster)}
        onBindMasterInline={async (file) => {
          const master = await uploadMaster(file)
          await bindMaster(master)
          toast.success(`已就地绑定企业母版：${master.filename}`)
        }}
        onJumpToPptxLaunchpad={() => {
          setLaunchpadTab('pptx')
          setLaunchpadOpen(true)
        }}
        onJumpToJsonGate={() => setView('json')}
        onLocateIssue={handleLocateIssue}
        onAutoFixContrast={handleAutoFixContrast}
        onAutoFixNotes={handleAutoFixNotes}
        onRunExport={handleRunExport}
      />

      {/* Fullscreen Present Overlay (F) & 1280x720 Overview Grid (Esc) & File Drop Curtain */}
      <FullscreenPresentOverlay
        open={presentOpen}
        deck={deck}
        activeIndex={safeActiveIndex}
        onSelectSlide={setActiveIndex}
        onClose={() => setPresentOpen(false)}
        showHoverTips={showHoverTips}
      />
      <OverviewGridOverlay
        open={overviewOpen}
        deck={deck}
        activeIndex={safeActiveIndex}
        validation={validation}
        onSelectAndClose={(idx) => {
          handleSelectSlide(idx)
          setOverviewOpen(false)
        }}
        onClose={() => setOverviewOpen(false)}
      />
      <FileDropOverlay active={fileDropActive} />

      {/* Liquid Glass Toaster (top-right below 64px topbar avoids overlapping bottom AgentHud input and bottom-right JsonGate buttons; gather={false} prevents frozen snapshot ghosting) */}
      <GlassToaster
        gather={false}
        title="工作台通知"
        labels={{ less: '收起', clear: '清空' }}
        side="bottom"
        align="center"
        offset={24}
      />
    </div>
  )
}
