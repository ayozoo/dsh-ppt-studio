import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowLeft02Icon,
  ArrowRight02Icon,
  Cancel01Icon,
  CircleIcon,
  Clock01Icon,
  ComputerIcon,
  Cursor01Icon,
  Eraser01Icon,
  Moon01Icon,
  RefreshIcon,
  SnowIcon,
  Sun01Icon,
} from '@hugeicons/core-free-icons'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
} from '@/components/liquid-glass'
import {
  GlassPopover,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { ScaledSlideBox } from '@/components/stage/SlideRenderer'
import type { DeckDocument, PresenterConfig, SpeakerNotes } from '@/types/deck'

export interface InkCircle {
  cx: number
  cy: number
  r: number
}

export interface SyncMessage {
  __dshPptSync: 1
  session: string
  role: 'presenter' | 'audience'
  type: 'ready' | 'ack' | 'state' | 'laser' | 'circle' | 'clear' | 'bye'
  index?: number
  deck?: DeckDocument
  screenMode?: 'normal' | 'black' | 'white' | 'frozen'
  point?: { x: number; y: number } | null
  circle?: InkCircle
  circles?: InkCircle[]
}

function formatClock(ms: number): string {
  const neg = ms < 0
  const sec = Math.floor(Math.abs(ms) / 1000)
  return `${neg ? '-' : ''}${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
}

interface PresenterViewProps {
  deck: DeckDocument
  activeIndex: number
  saveLabel: string
  onSelectSlide: (idx: number) => void
  onUpdateSpeakerNotes: (slideIndex: number, nextNotes: SpeakerNotes) => void
  onUpdatePresenterConfig: (patch: Partial<PresenterConfig>) => void
}

export function PresenterView({
  deck,
  activeIndex,
  saveLabel,
  onSelectSlide,
  onUpdateSpeakerNotes,
  onUpdatePresenterConfig,
}: PresenterViewProps) {
  const sessionRef = useRef(`dsh-${Math.random().toString(36).slice(2, 8)}`)
  const channelName = `dsh-ppt-sync:${sessionRef.current}`
  const storageKey = `dsh-ppt-sync-msg:${sessionRef.current}`

  const [syncState, setSyncState] = useState<'disconnected' | 'synced' | 'blocked'>('disconnected')
  const [screenMode, setScreenMode] = useState<'normal' | 'black' | 'white' | 'frozen'>('normal')
  const [inkTool, setInkTool] = useState<'none' | 'laser' | 'circle'>('none')
  const [circles, setCircles] = useState<InkCircle[]>([])
  const [laserPt, setLaserPt] = useState<{ x: number; y: number } | null>(null)
  const [draftCircle, setDraftCircle] = useState<InkCircle | null>(null)

  const [noteSize, setNoteSize] = useState(15)

  // Timer & Rehearsal (default hidden per ui-spec-v1.md M6!)
  const timerMode = deck.presenter.timerMode
  const countdownMinutes = deck.presenter.countdownMinutes
  const rehearsal = deck.presenter.rehearsal
  const showNextSlide = deck.presenter.showNextSlide
  const showTimerBar = timerMode !== 'off' || rehearsal

  const [timerRunning, setTimerRunning] = useState(false)
  const [totalMs, setTotalMs] = useState(0)
  const [slideMsMap, setSlideMsMap] = useState<Record<string, number>>({})

  const bcRef = useRef<BroadcastChannel | null>(null)
  const audienceWinRef = useRef<Window | null>(null)
  const inkCanvasRef = useRef<HTMLCanvasElement>(null)
  const circleStartRef = useRef<{ x: number; y: number } | null>(null)

  const activeSlide = deck.slides[activeIndex] || deck.slides[0]
  const nextSlide = deck.slides[activeIndex + 1] || null

  const broadcast = useCallback(
    (payload: Omit<SyncMessage, '__dshPptSync' | 'session' | 'role'>) => {
      const msg: SyncMessage = {
        __dshPptSync: 1,
        session: sessionRef.current,
        role: 'presenter',
        ...payload,
      }
      try {
        bcRef.current?.postMessage(msg)
      } catch {
        // ignore
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify(msg))
      } catch {
        // ignore
      }
      try {
        if (audienceWinRef.current && !audienceWinRef.current.closed) {
          audienceWinRef.current.postMessage(msg, window.location.origin)
        }
      } catch {
        // ignore
      }
    },
    [storageKey],
  )

  // Transport setup
  useEffect(() => {
    const handleIncoming = (msg: SyncMessage | null) => {
      if (!msg || msg.__dshPptSync !== 1 || msg.session !== sessionRef.current || msg.role === 'presenter') return
      if (msg.type === 'ready' || msg.type === 'ack') {
        setSyncState('synced')
        if (msg.type === 'ready') {
          broadcast({ type: 'state', index: activeIndex, deck, screenMode, circles })
        }
      }
    }

    if ('BroadcastChannel' in window) {
      try {
        bcRef.current = new BroadcastChannel(channelName)
        bcRef.current.onmessage = (e) => handleIncoming(e.data)
      } catch {
        // fallback to storage + postMessage
      }
    }
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === audienceWinRef.current) handleIncoming(e.data)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue) {
        try {
          handleIncoming(JSON.parse(e.newValue))
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('message', onMsg)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('message', onMsg)
      window.removeEventListener('storage', onStorage)
      bcRef.current?.close()
    }
  }, [activeIndex, broadcast, channelName, circles, deck, screenMode, storageKey])

  // Sync slide changes (unless frozen)
  useEffect(() => {
    if (screenMode !== 'frozen') {
      broadcast({ type: 'state', index: activeIndex, deck, screenMode, circles })
    }
  }, [activeIndex, broadcast, circles, deck, screenMode])

  // Timer tick
  useEffect(() => {
    if (!timerRunning) return
    const id = window.setInterval(() => {
      setTotalMs((v) => v + 1000)
      setSlideMsMap((prev) => ({
        ...prev,
        [activeSlide.id]: (prev[activeSlide.id] || 0) + 1000,
      }))
    }, 1000)
    return () => window.clearInterval(id)
  }, [timerRunning, activeSlide.id])

  // Keyboard shortcuts for Presenter View (ignored while typing in input/textarea)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        onSelectSlide(Math.min(deck.slides.length - 1, activeIndex + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        onSelectSlide(Math.max(0, activeIndex - 1))
      } else if (e.key === 'Home') {
        e.preventDefault()
        onSelectSlide(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        onSelectSlide(deck.slides.length - 1)
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        setScreenMode((m) => (m === 'black' ? 'normal' : 'black'))
      } else if (e.key === 'w' || e.key === 'W') {
        e.preventDefault()
        setScreenMode((m) => (m === 'white' ? 'normal' : 'white'))
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        setScreenMode((m) => (m === 'frozen' ? 'normal' : 'frozen'))
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault()
        setInkTool((t) => (t === 'laser' ? 'none' : 'laser'))
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault()
        setInkTool((t) => (t === 'circle' ? 'none' : 'circle'))
      } else if (e.key === 'x' || e.key === 'X') {
        e.preventDefault()
        setCircles([])
        setLaserPt(null)
        broadcast({ type: 'clear', index: activeIndex })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeIndex, broadcast, deck.slides.length, onSelectSlide])

  // Draw ink overlay canvas
  useEffect(() => {
    const canvas = inkCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { width, height } = canvas
    ctx.clearRect(0, 0, width, height)

    const drawCircle = (c: InkCircle, dashed = false) => {
      ctx.save()
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 4
      if (dashed) ctx.setLineDash([8, 6])
      ctx.beginPath()
      ctx.arc(c.cx * width, c.cy * height, c.r * Math.min(width, height), 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }

    for (const circle of circles) drawCircle(circle)
    if (draftCircle) drawCircle(draftCircle, true)
    if (laserPt) {
      ctx.save()
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)'
      ctx.beginPath()
      ctx.arc(laserPt.x * width, laserPt.y * height, 18, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      ctx.arc(laserPt.x * width, laserPt.y * height, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }, [circles, draftCircle, laserPt])

  const openAudienceScreen = () => {
    try {
      localStorage.setItem(`dsh-ppt-deck:${sessionRef.current}`, JSON.stringify(deck))
    } catch {
      // ignore
    }
    const url = `${window.location.origin}${window.location.pathname}?mode=audience&session=${encodeURIComponent(
      sessionRef.current,
    )}&slide=${activeIndex}`
    const win = window.open(url, `dsh-audience-${sessionRef.current}`, 'width=1280,height=720')
    if (!win) {
      setSyncState('blocked')
      return
    }
    audienceWinRef.current = win
    setSyncState('synced')
    setTimeout(() => {
      broadcast({ type: 'state', index: activeIndex, deck, screenMode, circles })
    }, 350)
  }

  const getNormPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    }
  }

  const handleNoteChange = (patch: Partial<SpeakerNotes>) => {
    onUpdateSpeakerNotes(activeIndex, {
      ...activeSlide.speakerNotes,
      ...patch,
    })
  }

  const controlBannerText =
    screenMode === 'black'
      ? '观众屏已黑屏 · 按 B 恢复画面'
      : screenMode === 'white'
        ? '观众屏已白屏 · 按 W 恢复画面'
        : screenMode === 'frozen'
          ? '观众屏已冻结当前画面 · 翻页暂不同步，按 F 解除'
          : inkTool === 'laser'
            ? '激光笔已激活 · 在当前页预览移动光标实时投射至观众屏 (L 关闭)'
            : inkTool === 'circle'
              ? '红圈标注已激活 · 在当前页拖拽画圈实时同步 (X 清除)'
              : null

  const countdownRemaining = countdownMinutes * 60 * 1000 - totalMs
  const isOvertime = timerMode === 'countdown' && countdownRemaining < 0

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-slate-950 text-slate-100">
      {/* Presenter Top Control Bar — 48px (lg) row since it holds GlassPopoverTrigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800 bg-slate-900/90 shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-[14px] font-bold tracking-wide text-white">演讲者视图</span>
          <span
            className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11.5px] font-medium border ${
              syncState === 'synced'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : syncState === 'blocked'
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                syncState === 'synced'
                  ? 'bg-emerald-400'
                  : syncState === 'blocked'
                    ? 'bg-amber-400'
                    : 'bg-rose-400'
              }`}
            />
            {syncState === 'synced'
              ? '观众屏已同步'
              : syncState === 'blocked'
                ? '弹窗被拦截，请允许弹窗'
                : '观众屏未打开'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            size="lg"
            material="tinted"
            className="bg-blue-600 text-white"
            icon={<HugeiconsIcon icon={ComputerIcon} />}
            iconPosition="start"
            onClick={openAudienceScreen}
          >
            打开独立观众屏
          </GlassButton>

          {/* Audience Screen + Ink Controls in GlassButtonGroup (48px lg) */}
          <GlassButtonGroup size="lg" aria-label="控场与标注工具">
            <GlassButtonGroupItem
              aria-label="观众屏黑屏 (B)"
              aria-pressed={screenMode === 'black'}
              className={screenMode === 'black' ? 'bg-blue-600 text-white' : ''}
              onClick={() => setScreenMode((m) => (m === 'black' ? 'normal' : 'black'))}
            >
              <HugeiconsIcon icon={Moon01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="观众屏白屏 (W)"
              aria-pressed={screenMode === 'white'}
              className={screenMode === 'white' ? 'bg-blue-600 text-white' : ''}
              onClick={() => setScreenMode((m) => (m === 'white' ? 'normal' : 'white'))}
            >
              <HugeiconsIcon icon={Sun01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="冻结观众屏 (F)"
              aria-pressed={screenMode === 'frozen'}
              className={screenMode === 'frozen' ? 'bg-amber-500 text-slate-950' : ''}
              onClick={() => setScreenMode((m) => (m === 'frozen' ? 'normal' : 'frozen'))}
            >
              <HugeiconsIcon icon={SnowIcon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupSeparator />
            <GlassButtonGroupItem
              aria-label="同步激光笔 (L)"
              aria-pressed={inkTool === 'laser'}
              className={inkTool === 'laser' ? 'bg-rose-600 text-white' : ''}
              onClick={() => setInkTool((t) => (t === 'laser' ? 'none' : 'laser'))}
            >
              <HugeiconsIcon icon={Cursor01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="红圈标注 (C)"
              aria-pressed={inkTool === 'circle'}
              className={inkTool === 'circle' ? 'bg-rose-600 text-white' : ''}
              onClick={() => setInkTool((t) => (t === 'circle' ? 'none' : 'circle'))}
            >
              <HugeiconsIcon icon={CircleIcon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="清除标注 (X)"
              onClick={() => {
                setCircles([])
                setLaserPt(null)
                broadcast({ type: 'clear', index: activeIndex })
              }}
            >
              <HugeiconsIcon icon={Eraser01Icon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>

          {/* Timer & Rehearsal Settings Popover (48px trigger) */}
          <GlassPopover from="top">
            <GlassPopoverTrigger className="bg-slate-800/90 text-white border-slate-700 !px-4">
              <HugeiconsIcon icon={Clock01Icon} />
              <span>计时 / 排练</span>
            </GlassPopoverTrigger>
            <GlassPopoverContent side="bottom" over="edge" className="w-80 z-50">
              <GlassPopoverTitle className="text-[14px] font-bold">可选计时与排练设置</GlassPopoverTitle>
              <label className="flex items-center justify-between gap-2 text-[12.5px]">
                <span>计时方式</span>
                <select
                  value={timerMode}
                  onChange={(e) =>
                    onUpdatePresenterConfig({
                      timerMode: e.target.value as PresenterConfig['timerMode'],
                    })
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-900 text-[12px]"
                >
                  <option value="off">关闭（默认极简）</option>
                  <option value="stopwatch">正计时（总时长+本页）</option>
                  <option value="countdown">倒计时（超时红字）</option>
                </select>
              </label>

              {timerMode === 'countdown' && (
                <label className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span>倒计时（分钟）</span>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={countdownMinutes}
                    onChange={(e) =>
                      onUpdatePresenterConfig({
                        countdownMinutes: Math.max(1, Math.min(180, Number(e.target.value) || 15)),
                      })
                    }
                    className="w-20 px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-900 text-center font-mono"
                  />
                </label>
              )}

              <Switch
                theme="light"
                size="sm"
                label="排练模式（分每页耗时记录）"
                checked={rehearsal}
                color="#2563eb"
                onChange={(checked) => onUpdatePresenterConfig({ rehearsal: checked })}
              />
              <Switch
                theme="light"
                size="sm"
                label="显示下一页缩略图预览"
                checked={showNextSlide}
                color="#2563eb"
                onChange={(checked) => onUpdatePresenterConfig({ showNextSlide: checked })}
              />
            </GlassPopoverContent>
          </GlassPopover>

          <GlassButtonGroup size="lg" aria-label="演讲翻页">
            <GlassButtonGroupItem
              aria-label="上一页"
              disabled={activeIndex <= 0}
              onClick={() => onSelectSlide(activeIndex - 1)}
            >
              <HugeiconsIcon icon={ArrowLeft02Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="下一页"
              disabled={activeIndex >= deck.slides.length - 1}
              onClick={() => onSelectSlide(activeIndex + 1)}
            >
              <HugeiconsIcon icon={ArrowRight02Icon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
      </div>

      {/* Main Split: Left Current & Next Preview | Right 3-Part SpeakerNotes */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_0.9fr] gap-3.5 p-3.5 flex-1 min-h-0 overflow-hidden">
        <div
          className={`grid gap-3 min-h-0 ${
            showNextSlide ? 'grid-rows-[minmax(0,1.6fr)_minmax(140px,0.8fr)]' : 'grid-rows-[minmax(0,1fr)]'
          }`}
        >
          {/* Current Slide Card + Ink Layer */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden flex flex-col min-h-0">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800 text-[12px] text-slate-400 shrink-0">
              <span>
                当前页 <strong className="text-white font-mono">{activeIndex + 1} / {deck.slides.length}</strong> · {activeSlide.title}
              </span>
              <span className="font-mono text-[11px]">{activeSlide.layout}</span>
            </div>

            {controlBannerText && (
              <div
                className="px-3.5 py-1.5 bg-amber-500/20 border-b border-amber-500/40 text-amber-200 text-[12px] font-semibold flex items-center justify-between shrink-0"
              >
                <output>{controlBannerText}</output>
                <button
                  type="button"
                  onClick={() => {
                    setScreenMode('normal')
                    setInkTool('none')
                  }}
                  className="text-[11px] underline cursor-pointer"
                >
                  恢复正常
                </button>
              </div>
            )}

            <div className="relative flex-1 min-h-0 bg-black p-3">
              <ScaledSlideBox deck={deck} slide={activeSlide} slideIndex={activeIndex} interactive={false} />
              <canvas
                ref={inkCanvasRef}
                width={1280}
                height={720}
                aria-label="演讲标注画布"
                className={`absolute inset-0 w-full h-full ${
                  inkTool === 'none' ? 'pointer-events-none' : 'pointer-events-auto cursor-crosshair'
                }`}
                onPointerMove={(e) => {
                  const pt = getNormPos(e)
                  if (inkTool === 'laser') {
                    setLaserPt(pt)
                    broadcast({ type: 'laser', index: activeIndex, point: pt })
                  } else if (inkTool === 'circle' && circleStartRef.current) {
                    const s = circleStartRef.current
                    const r = Math.hypot(pt.x - s.x, pt.y - s.y)
                    setDraftCircle({ cx: s.x, cy: s.y, r })
                  }
                }}
                onPointerLeave={() => {
                  if (inkTool === 'laser') {
                    setLaserPt(null)
                    broadcast({ type: 'laser', index: activeIndex, point: null })
                  }
                }}
                onPointerDown={(e) => {
                  if (inkTool === 'circle') {
                    circleStartRef.current = getNormPos(e)
                  }
                }}
                onPointerUp={() => {
                  if (inkTool === 'circle' && draftCircle && draftCircle.r > 0.015) {
                    setCircles((prev) => [...prev, draftCircle])
                    broadcast({ type: 'circle', index: activeIndex, circle: draftCircle })
                  }
                  circleStartRef.current = null
                  setDraftCircle(null)
                }}
              />
            </div>
          </div>

          {/* Next Slide Preview */}
          {showNextSlide && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden flex flex-col min-h-0">
              <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-slate-800 text-[12px] text-slate-400 shrink-0">
                <span>下一页预览</span>
                <span className="font-mono text-[11px]">
                  {nextSlide ? `${activeIndex + 2} / ${deck.slides.length}` : '演示结束'}
                </span>
              </div>
              <div className="relative flex-1 min-h-0 bg-black p-2 flex items-center justify-center">
                {nextSlide ? (
                  <ScaledSlideBox deck={deck} slide={nextSlide} slideIndex={activeIndex + 1} interactive={false} />
                ) : (
                  <span className="text-[13px] font-semibold text-slate-500 tracking-widest">演示结束 · Q&A</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Strict 3-Section speakerNotes (purpose / talk[] / transition) */}
        <aside className="rounded-2xl border border-slate-800 bg-slate-900 flex flex-col min-h-0 overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex flex-col gap-3 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-400">
                双层备注 · {activeSlide.id}
              </span>
              <span className="text-[11.5px] text-slate-300 font-medium">{saveLabel}</span>
            </div>

            {/* Section 1: Purpose */}
            <div className="rounded-xl border-l-4 border-blue-500 bg-slate-950/80 p-2.5 flex flex-col gap-1">
              <label htmlFor="studio-note-purpose" className="text-[10.5px] font-mono font-bold text-blue-400 uppercase">
                本页目的 (speakerNotes.purpose)
              </label>
              <input
                type="text"
                id="studio-note-purpose"
                value={activeSlide.speakerNotes?.purpose || ''}
                onChange={(e) => handleNoteChange({ purpose: e.target.value })}
                placeholder="输入本页 1 句话演讲目的…"
                className="w-full bg-transparent text-[13px] text-slate-100 outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11.5px] font-semibold text-slate-300">
                口播要点 (speakerNotes.talk[]，按行分段)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="缩小备注字号"
                  onClick={() => setNoteSize((s) => Math.max(12, s - 2))}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[12px] font-mono cursor-pointer"
                >
                  A−
                </button>
                <button
                  type="button"
                  aria-label="放大备注字号"
                  onClick={() => setNoteSize((s) => Math.min(26, s + 2))}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[12px] font-mono cursor-pointer"
                >
                  A+
                </button>
              </div>
            </div>
          </div>

          {/* Section 2: Talk[] */}
          <textarea
            aria-label="本页口播要点"
            value={(activeSlide.speakerNotes?.talk || []).join('\n')}
            onChange={(e) =>
              handleNoteChange({
                talk: e.target.value.split('\n'),
              })
            }
            placeholder="每行一条口播要点，屏幕精简文案之外的细节统一写在这里…"
            className="flex-1 min-h-0 w-full resize-none bg-slate-900 text-slate-100 p-4 outline-none leading-relaxed"
            style={{ fontSize: `${noteSize}px` }}
          />

          {/* Section 3: Transition */}
          <div className="p-3.5 border-t border-slate-800 bg-slate-950/70 flex flex-col gap-1 shrink-0">
            <label htmlFor="studio-note-transition" className="text-[10.5px] font-mono font-bold text-slate-400 uppercase">
              {activeIndex === deck.slides.length - 1
                ? '结语 / Q&A 收尾 (speakerNotes.transition)'
                : '衔接下一页过渡语 (speakerNotes.transition)'}
            </label>
            <input
              type="text"
              id="studio-note-transition"
              value={activeSlide.speakerNotes?.transition || ''}
              onChange={(e) => handleNoteChange({ transition: e.target.value })}
              placeholder="输入衔接下一页的过渡语…"
              className="w-full bg-transparent text-[13px] text-slate-200 outline-none"
            />
          </div>
        </aside>
      </div>

      {/* Optional Bottom Timer & Rehearsal Bar (Hidden by Default per M6!) */}
      {showTimerBar && (
        <footer className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-slate-800 bg-slate-900 shrink-0">
          <div className="flex items-center gap-5">
            <div className="flex flex-col">
              <span className="text-[10.5px] text-slate-400">
                {timerMode === 'countdown' ? '剩余倒计时' : '总时长'}
              </span>
              <strong
                className={`font-mono text-[20px] tabular-nums ${
                  isOvertime ? 'text-rose-400' : 'text-white'
                }`}
              >
                {timerMode === 'countdown' ? formatClock(countdownRemaining) : formatClock(totalMs)}
              </strong>
            </div>

            <div className="flex flex-col">
              <span className="text-[10.5px] text-slate-400">本页耗时</span>
              <strong className="font-mono text-[20px] tabular-nums text-sky-300">
                {formatClock(slideMsMap[activeSlide.id] || 0)}
              </strong>
            </div>

            {rehearsal && (
              <GlassPopover from="bottom">
                <GlassPopoverTrigger className="bg-slate-800 text-white border-slate-700 !px-3.5">
                  排练分页耗时 ({Object.keys(slideMsMap).length})
                </GlassPopoverTrigger>
                <GlassPopoverContent side="top" over="edge" className="w-72 z-50">
                  <GlassPopoverTitle className="text-[14px] font-bold">排练分页耗时汇总</GlassPopoverTitle>
                  <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto text-[12px] font-mono">
                    {deck.slides.map((s, idx) => (
                      <div key={s.id} className="flex justify-between gap-2 py-1 border-b border-black/10">
                        <span className="truncate">
                          P{idx + 1} · {s.title}
                        </span>
                        <span className="font-bold shrink-0">{formatClock(slideMsMap[s.id] || 0)}</span>
                      </div>
                    ))}
                  </div>
                </GlassPopoverContent>
              </GlassPopover>
            )}
          </div>

          <div className="flex items-center gap-2">
            <GlassButton
              size="lg"
              material="tinted"
              className="bg-blue-600 text-white"
              onClick={() => setTimerRunning((r) => !r)}
            >
              {timerRunning ? '暂停' : '开始'}
            </GlassButton>
            <GlassButton
              size="lg"
              material="tinted"
              className="w-12 !px-0 bg-slate-800 text-white"
              icon={<HugeiconsIcon icon={RefreshIcon} />}
              aria-label="重置计时与排练记录"
              onClick={() => {
                setTimerRunning(false)
                setTotalMs(0)
                setSlideMsMap({})
              }}
            />
            <GlassButton
              size="lg"
              material="tinted"
              className="bg-slate-800 text-slate-200"
              icon={<HugeiconsIcon icon={Cancel01Icon} />}
              iconPosition="start"
              onClick={() => {
                setTimerRunning(false)
                onUpdatePresenterConfig({ timerMode: 'off', rehearsal: false })
              }}
            >
              × 关闭
            </GlassButton>
          </div>
        </footer>
      )}
    </div>
  )
}

/**
 * Standalone Audience Window (?mode=audience&session=...)
 * Receives real-time BroadcastChannel + localStorage + postMessage updates from PresenterView.
 */
export function AudienceScreen({ initialDeck, sessionId, initialSlideIndex }: { initialDeck: DeckDocument; sessionId: string; initialSlideIndex: number }) {
  const [deck, setDeck] = useState<DeckDocument>(initialDeck)
  const [slideIndex, setSlideIndex] = useState(initialSlideIndex)
  const [screenMode, setScreenMode] = useState<'normal' | 'black' | 'white' | 'frozen'>('normal')
  const [circles, setCircles] = useState<InkCircle[]>([])
  const [laserPt, setLaserPt] = useState<{ x: number; y: number } | null>(null)
  const inkRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const channelName = `dsh-ppt-sync:${sessionId}`
    const storageKey = `dsh-ppt-sync-msg:${sessionId}`
    let bc: BroadcastChannel | null = null

    const sendBack = (type: 'ready' | 'ack') => {
      const msg: SyncMessage = { __dshPptSync: 1, session: sessionId, role: 'audience', type }
      try {
        bc?.postMessage(msg)
      } catch {
        // ignore
      }
      try {
        localStorage.setItem(storageKey, JSON.stringify(msg))
      } catch {
        // ignore
      }
      try {
        window.opener?.postMessage(msg, window.location.origin)
      } catch {
        // ignore
      }
    }

    const handleMsg = (msg: SyncMessage | null) => {
      if (!msg || msg.__dshPptSync !== 1 || msg.session !== sessionId || msg.role === 'audience') return
      if (msg.type === 'state') {
        if (msg.deck) setDeck(msg.deck)
        if (typeof msg.index === 'number') setSlideIndex(msg.index)
        if (msg.screenMode) setScreenMode(msg.screenMode)
        if (Array.isArray(msg.circles)) setCircles(msg.circles)
        sendBack('ack')
      } else if (msg.type === 'laser') {
        setLaserPt(msg.point || null)
      } else if (msg.type === 'circle' && msg.circle) {
        const { circle } = msg
        setCircles((prev) => [...prev, circle])
      } else if (msg.type === 'clear') {
        setCircles([])
        setLaserPt(null)
      }
    }

    if ('BroadcastChannel' in window) {
      try {
        bc = new BroadcastChannel(channelName)
        bc.onmessage = (e) => handleMsg(e.data)
      } catch {
        // ignore
      }
    }
    const onMsg = (e: MessageEvent) => {
      if (e.origin === window.location.origin && e.source === window.opener) handleMsg(e.data)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue) {
        try {
          handleMsg(JSON.parse(e.newValue))
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('message', onMsg)
    window.addEventListener('storage', onStorage)
    sendBack('ready')
    return () => {
      window.removeEventListener('message', onMsg)
      window.removeEventListener('storage', onStorage)
      bc?.close()
    }
  }, [sessionId])

  useEffect(() => {
    const c = inkRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    circles.forEach((cir) => {
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cir.cx * c.width, cir.cy * c.height, cir.r * Math.min(c.width, c.height), 0, Math.PI * 2)
      ctx.stroke()
    })
    if (laserPt) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)'
      ctx.beginPath()
      ctx.arc(laserPt.x * c.width, laserPt.y * c.height, 22, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      ctx.arc(laserPt.x * c.width, laserPt.y * c.height, 8, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [circles, laserPt])

  const slide = deck.slides[slideIndex] || deck.slides[0]
  return (
    <div className="fixed inset-0 bg-black flex items-center justify-center overflow-hidden">
      <ScaledSlideBox deck={deck} slide={slide} slideIndex={slideIndex} interactive={false} playMotion />
      <canvas ref={inkRef} width={1280} height={720} className="fixed inset-0 w-full h-full pointer-events-none" />
      {(screenMode === 'black' || screenMode === 'white') && (
        <div
          className="fixed inset-0 z-50"
          style={{ background: screenMode === 'black' ? '#000000' : '#ffffff' }}
        />
      )}
    </div>
  )
}
