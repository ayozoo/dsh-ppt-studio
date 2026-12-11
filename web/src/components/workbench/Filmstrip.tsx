import type React from 'react'
import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  Copy01Icon,
  Delete02Icon,
} from '@hugeicons/core-free-icons'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
} from '@/components/liquid-glass'
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuSeparator,
  GlassMenuTrigger,
} from '@/components/liquid-glass/glass-menu'
import { ScaledSlideBox } from '@/components/stage/SlideRenderer'
import { LAYOUT_CATALOG } from '@/lib/templates'
import type { DeckDocument, DeckValidationSummary, LayoutType } from '@/types/deck'

interface FilmstripProps {
  deck: DeckDocument
  activeIndex: number
  onSelectSlide: (idx: number) => void
  onAddSlide: (layout: LayoutType) => void
  onDuplicateSlide: () => void
  onDeleteSlide: () => void
  onMoveSlide: (fromIdx: number, toIdx: number) => void
  validation: DeckValidationSummary
  searchQuery: string
  onClearSearch: () => void
}

export function Filmstrip({
  deck,
  activeIndex,
  onSelectSlide,
  onAddSlide,
  onDuplicateSlide,
  onDeleteSlide,
  onMoveSlide,
  validation,
  searchQuery,
  onClearSearch,
}: FilmstripProps) {
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dropTargetIdx, setDropTargetIdx] = useState<number | null>(null)

  const q = searchQuery.trim().toLowerCase()
  const matchSet = new Set<number>()
  deck.slides.forEach((s, idx) => {
    if (!q) {
      matchSet.add(idx)
      return
    }
    const blob = JSON.stringify({
      title: s.title,
      subtitle: s.subtitle,
      kicker: s.kicker,
      layout: s.layout,
      cards: s.cards,
      steps: s.steps,
      kpis: s.kpis,
      quadrants: s.quadrants,
      blocks: s.blocks,
      rows: s.rows,
      phases: s.phases,
      asks: s.asks,
      speakerNotes: s.speakerNotes,
    }).toLowerCase()
    if (blob.includes(q)) matchSet.add(idx)
  })

  const narrativeLayouts = LAYOUT_CATALOG.filter((l) => l.group === 'narrative')
  const dataLayouts = LAYOUT_CATALOG.filter((l) => l.group === 'data')
  const composeLayouts = LAYOUT_CATALOG.filter((l) => l.group === 'compose')

  const badgeStyle = (badge: string) => {
    if (badge === 'ERR') return 'bg-rose-100 text-rose-700 border-rose-200'
    if (badge === 'WARN') return 'bg-amber-100 text-amber-800 border-amber-200'
    return 'bg-emerald-100 text-emerald-700 border-emerald-200'
  }

  return (
    <aside
      aria-label="左侧页面胶片栏"
      className="flex flex-col min-h-0 h-full rounded-2xl border border-slate-200/80 bg-white/80 backdrop-blur-md p-3 gap-3 shadow-xs"
    >
      {/* Header — clean 2-row layout so Slides title never collides with 40px action controls */}
      <div className="flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[12px] font-bold uppercase tracking-wider text-slate-500">Slides</span>
            <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-semibold">
              {deck.slides.length}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            P{activeIndex + 1}/{deck.slides.length}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          {/* Grouped 12-Layout Picker using GlassMenu (compact 32px sm row so 224px narrow column never overflows) */}
          <GlassMenu>
            <GlassMenuTrigger asChild>
              <GlassButton
                size="sm"
                material="tinted"
                className="w-8 !px-0 bg-blue-600 text-white shrink-0"
                icon={<HugeiconsIcon icon={Add01Icon} />}
                aria-label="新增幻灯片并选择版式骨架"
              />
            </GlassMenuTrigger>
            <GlassMenuContent side="right" align="start" className="max-h-[75vh] overflow-y-auto w-64 z-50">
              <GlassMenuGroup>
                <GlassMenuLabel>叙事与结构 (6)</GlassMenuLabel>
                {narrativeLayouts.map((item) => (
                  <GlassMenuItem key={item.id} onSelect={() => onAddSlide(item.id)}>
                    <div className="flex flex-col leading-tight py-0.5">
                      <span className="text-[13px] font-semibold">{item.name}</span>
                      <span className="text-[11px] opacity-65">{item.description}</span>
                    </div>
                  </GlassMenuItem>
                ))}
              </GlassMenuGroup>
              <GlassMenuSeparator />
              <GlassMenuGroup>
                <GlassMenuLabel>分析与数据 (5)</GlassMenuLabel>
                {dataLayouts.map((item) => (
                  <GlassMenuItem key={item.id} onSelect={() => onAddSlide(item.id)}>
                    <div className="flex flex-col leading-tight py-0.5">
                      <span className="text-[13px] font-semibold">{item.name}</span>
                      <span className="text-[11px] opacity-65">{item.description}</span>
                    </div>
                  </GlassMenuItem>
                ))}
              </GlassMenuGroup>
              <GlassMenuSeparator />
              <GlassMenuGroup>
                <GlassMenuLabel>自由编排 (1)</GlassMenuLabel>
                {composeLayouts.map((item) => (
                  <GlassMenuItem key={item.id} onSelect={() => onAddSlide(item.id)}>
                    <div className="flex flex-col leading-tight py-0.5">
                      <span className="text-[13px] font-semibold">{item.name}</span>
                      <span className="text-[11px] opacity-65">{item.description}</span>
                    </div>
                  </GlassMenuItem>
                ))}
              </GlassMenuGroup>
            </GlassMenuContent>
          </GlassMenu>

          <GlassButtonGroup size="sm" aria-label="页面顺序与操作">
            <GlassButtonGroupItem
              aria-label="上移当前页"
              disabled={activeIndex <= 0}
              onClick={() => onMoveSlide(activeIndex, activeIndex - 1)}
            >
              <HugeiconsIcon icon={ArrowUp01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="下移当前页"
              disabled={activeIndex >= deck.slides.length - 1}
              onClick={() => onMoveSlide(activeIndex, activeIndex + 1)}
            >
              <HugeiconsIcon icon={ArrowDown01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupSeparator />
            <GlassButtonGroupItem aria-label="复制当前页" onClick={onDuplicateSlide}>
              <HugeiconsIcon icon={Copy01Icon} />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              aria-label="删除当前页"
              disabled={deck.slides.length <= 1}
              onClick={onDeleteSlide}
            >
              <HugeiconsIcon icon={Delete02Icon} />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
      </div>

      {/* Search Empty State Banner */}
      {q && matchSet.size === 0 && (
        <div
          className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-[12px] text-amber-900 flex flex-col gap-2 shrink-0"
        >
          <output className="font-medium">未找到包含「{searchQuery}」的页面或备注</output>
          <GlassButton
            size="sm"
            material="tinted"
            className="bg-amber-600 text-white self-start"
            onClick={onClearSearch}
          >
            清空搜索
          </GlassButton>
        </div>
      )}

      {/* Draggable Slide List */}
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 pr-0.5">
        {deck.slides.map((slide, idx) => {
          const isActive = idx === activeIndex
          const matched = matchSet.has(idx)
          const v = validation.perSlide[idx]
          const isDropAbove = dropTargetIdx === idx && dragIdx !== null && dragIdx !== idx

          return (
            <button
              key={slide.id}
              type="button"
              draggable
              aria-pressed={isActive}
              aria-label={`第 ${idx + 1} 页 ${slide.title}，状态 ${v?.badge || 'AA'}`}
              onClick={() => onSelectSlide(idx)}
              onDragStart={(e: React.DragEvent) => {
                setDragIdx(idx)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', String(idx))
              }}
              onDragOver={(e: React.DragEvent) => {
                e.preventDefault()
                if (dragIdx !== null && dragIdx !== idx) {
                  setDropTargetIdx(idx)
                }
              }}
              onDragLeave={() => {
                if (dropTargetIdx === idx) setDropTargetIdx(null)
              }}
              onDrop={(e: React.DragEvent) => {
                e.preventDefault()
                if (dragIdx !== null && dragIdx !== idx) {
                  onMoveSlide(dragIdx, idx)
                }
                setDragIdx(null)
                setDropTargetIdx(null)
              }}
              onDragEnd={() => {
                setDragIdx(null)
                setDropTargetIdx(null)
              }}
              className={`group relative rounded-xl p-2 text-left border transition-all cursor-pointer select-none ${
                isActive
                  ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/20'
                  : 'border-slate-200/80 bg-slate-50/60 hover:border-slate-300 hover:bg-white'
              } ${!matched && q ? 'opacity-35' : ''}`}
            >
              {isDropAbove && (
                <div className="absolute -top-1.5 left-1 right-1 h-1 rounded-full bg-blue-600 z-20 pointer-events-none" />
              )}

              {/* Live 16:9 Mini Preview */}
              <div className="w-full aspect-video rounded-lg overflow-hidden border border-slate-200/80 bg-white pointer-events-none">
                <ScaledSlideBox deck={deck} slide={slide} slideIndex={idx} interactive={false} />
              </div>

              {/* Meta Footer */}
              <div className="mt-2 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[11px] font-bold text-slate-500 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="text-[12px] font-medium text-slate-800 truncate" title={slide.title}>
                    {slide.title}
                  </span>
                </div>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${badgeStyle(
                    v?.badge || 'AA',
                  )}`}
                  title={`可见字数 ${v?.visibleChars ?? 0} 字 · 布局 ${slide.layout}`}
                >
                  {v?.badge || 'AA'}
                </span>
              </div>
            </button>
          )
        })}
      </div>

      <div className="text-[11px] text-slate-400 text-center shrink-0 pt-1 border-t border-slate-100">
        拖拽缩略图可调页序 · 支持 ⌘Z 撤销
      </div>
    </aside>
  )
}
