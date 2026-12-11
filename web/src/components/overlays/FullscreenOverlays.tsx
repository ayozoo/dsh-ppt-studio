import { useEffect, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import { ArrowLeft02Icon, ArrowRight02Icon, Cancel01Icon, Upload01Icon } from '@hugeicons/core-free-icons'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass'
import { ScaledSlideBox } from '@/components/stage/SlideRenderer'
import type { DeckDocument, DeckValidationSummary } from '@/types/deck'

interface FullscreenPresentProps {
  open: boolean
  deck: DeckDocument
  activeIndex: number
  onSelectSlide: (idx: number) => void
  onClose: () => void
  showHoverTips: boolean
}

export function FullscreenPresentOverlay({
  open,
  deck,
  activeIndex,
  onSelectSlide,
  onClose,
  showHoverTips,
}: FullscreenPresentProps) {
  const [motionTick, setMotionTick] = useState(1)

  useEffect(() => {
    if (!open) return
    setMotionTick((t) => t + 1)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, activeIndex, deck.slides.length, onClose, onSelectSlide])

  if (!open) return null
  const slide = deck.slides[activeIndex] || deck.slides[0]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="纯净放映预览模式"
      className="fixed inset-0 z-[120] bg-slate-950 flex flex-col items-center justify-center p-4"
    >
      <div className="w-full h-full flex items-center justify-center">
        <ScaledSlideBox
          deck={deck}
          slide={slide}
          slideIndex={activeIndex}
          interactive={false}
          showHoverTips={showHoverTips}
          playMotion
          motionPlayTick={motionTick}
        />
      </div>

      {/* Subtle corner HUD */}
      <div className="fixed bottom-4 right-5 flex items-center gap-2 opacity-65 hover:opacity-100 transition-opacity">
        <span className="px-3 py-1.5 rounded-full bg-black/70 text-white font-mono text-[12px]">
          {activeIndex + 1} / {deck.slides.length} · Esc 退出
        </span>
        <GlassButtonGroup size="md" aria-label="放映翻页控制">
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
        <GlassButton
          size="md"
          material="tinted"
          className="w-10 !px-0 bg-slate-800 text-white"
          icon={<HugeiconsIcon icon={Cancel01Icon} />}
          aria-label="退出放映预览"
          onClick={onClose}
        />
      </div>
    </div>
  )
}

interface OverviewGridOverlayProps {
  open: boolean
  deck: DeckDocument
  activeIndex: number
  validation: DeckValidationSummary
  onSelectAndClose: (idx: number) => void
  onClose: () => void
}

export function OverviewGridOverlay({
  open,
  deck,
  activeIndex,
  validation,
  onSelectAndClose,
  onClose,
}: OverviewGridOverlayProps) {
  const [focusedIdx, setFocusedIdx] = useState(activeIndex)

  useEffect(() => {
    if (open) setFocusedIdx(activeIndex)
  }, [open, activeIndex])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        setFocusedIdx((i) => Math.min(deck.slides.length - 1, i + 1))
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        setFocusedIdx((i) => Math.max(0, i - 1))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        onSelectAndClose(focusedIdx)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, deck.slides.length, focusedIdx, onClose, onSelectAndClose])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="1280×720 页面总览网格"
      className="fixed inset-0 z-[110] bg-slate-900/75 backdrop-blur-xl overflow-y-auto p-6 sm:p-8"
    >
      <button type="button" aria-label="关闭页面总览" className="absolute inset-0" onClick={onClose} />
      <div className="relative max-w-[1280px] mx-auto flex flex-col gap-5">
        <div className="flex items-center justify-between gap-4">
          <div className="text-white">
            <h2 className="text-[18px] font-bold">页面总览网格（1280×720 等比隔离）</h2>
            <p className="text-[12px] text-slate-300 mt-0.5">
              点击任意缩略图或按方向键 + Enter 直达目标页 · 共 {deck.slides.length} 页
            </p>
          </div>
          <GlassButton
            size="md"
            material="tinted"
            className="bg-white/90 text-slate-900"
            icon={<HugeiconsIcon icon={Cancel01Icon} />}
            iconPosition="start"
            onClick={onClose}
          >
            关闭总览 (Esc)
          </GlassButton>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {deck.slides.map((slide, idx) => {
            const isSelected = idx === focusedIdx
            const v = validation.perSlide[idx]
            return (
              <button
                key={slide.id}
                type="button"
                onClick={() => onSelectAndClose(idx)}
                className={`text-left rounded-2xl overflow-hidden border-2 bg-white transition-all cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 ring-4 ring-blue-500/30 -translate-y-0.5'
                    : 'border-slate-200/80 hover:border-blue-400'
                }`}
              >
                <div className="w-full aspect-video bg-slate-100 pointer-events-none">
                  <ScaledSlideBox deck={deck} slide={slide} slideIndex={idx} interactive={false} />
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white border-t border-slate-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[12px] font-bold text-blue-600 shrink-0">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="text-[13px] font-semibold text-slate-800 truncate">{slide.title}</span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-bold shrink-0 ${
                      v?.badge === 'ERR'
                        ? 'bg-rose-100 text-rose-700'
                        : v?.badge === 'WARN'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {v?.badge || 'AA'} · {v?.visibleChars ?? 0}字
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function FileDropOverlay({ active }: { active: boolean }) {
  if (!active) return null
  return (
    <output
      aria-label="松手即可路由导入文件"
      className="fixed inset-0 z-[130] bg-blue-950/60 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none"
    >
      <div className="rounded-3xl border-2 border-dashed border-sky-300 bg-white/90 px-10 py-8 text-center shadow-2xl max-w-md flex flex-col items-center gap-3">
        <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center">
          <HugeiconsIcon icon={Upload01Icon} />
        </div>
        <div className="text-[17px] font-bold text-slate-900">松开即可智能路由导入</div>
        <div className="text-[12.5px] text-slate-600">
          支持 <code className="font-mono">.md / .markdown / .txt</code> ·{' '}
          <code className="font-mono">.pptx / .potx</code> ·{' '}
          <code className="font-mono">.html / .css</code> ·{' '}
          <code className="font-mono">.json</code>
        </div>
      </div>
    </output>
  )
}
