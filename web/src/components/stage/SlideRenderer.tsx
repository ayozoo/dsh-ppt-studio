import React, { useEffect, useRef, useState } from 'react'
import type { ComposeBlock, DeckDocument, Slide, StyleOverrides } from '@/types/deck'
import { resolveThemeTokens, themeTokensToCssVars } from '@/lib/themes'
import { clampStyleOverride } from '@/lib/validator'
import { withItemKeys } from '@/lib/item-keys'
import { SvgChart } from '@/components/stage/SvgChart'

const INLINE_ICONS: Record<string, React.ReactNode> = {
  search: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  ),
  layers: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  ),
  check: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  refresh: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  ),
  bolt: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),
  shield: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  code: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  ),
  box: (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="w-full h-full">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
}

const FONT_MAP = {
  sans: 'var(--font-sans)',
  serif: '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, monospace',
}

export function overrideToReactStyle(ovr?: StyleOverrides): React.CSSProperties {
  if (!ovr) return {}
  const s: React.CSSProperties = {}
  if (ovr.fontFamily && FONT_MAP[ovr.fontFamily]) s.fontFamily = FONT_MAP[ovr.fontFamily]
  if (typeof ovr.fontSize === 'number') s.fontSize = `${ovr.fontSize}px`
  if (typeof ovr.bold === 'boolean') s.fontWeight = ovr.bold ? 700 : 400
  if (typeof ovr.italic === 'boolean') s.fontStyle = ovr.italic ? 'italic' : 'normal'
  if (ovr.color) s.color = ovr.color
  if (typeof ovr.lineHeight === 'number') s.lineHeight = ovr.lineHeight
  if (typeof ovr.letterSpacing === 'number') s.letterSpacing = `${ovr.letterSpacing}px`
  if (typeof ovr.padding === 'number') s.padding = `${ovr.padding}px`
  if (ovr.align) s.textAlign = ovr.align
  if ((ovr.offsetX ?? 0) !== 0 || (ovr.offsetY ?? 0) !== 0) {
    s.transform = `translate(${ovr.offsetX ?? 0}px, ${ovr.offsetY ?? 0}px)`
  }
  if (typeof ovr.zIndex === 'number') {
    s.position = 'relative'
    s.zIndex = ovr.zIndex
  }
  return s
}

export interface SlideRendererProps {
  deck: DeckDocument
  slide: Slide
  slideIndex: number
  interactive?: boolean
  selectedTarget?: string | null
  onSelectTarget?: (targetKey: string | null) => void
  onUpdateText?: (fieldPath: string, nextValue: string) => void
  onDragOffset?: (targetKey: string, ox: number, oy: number, commit: boolean) => void
  showSafeGrid?: boolean
  showHoverTips?: boolean
  playMotion?: boolean
  motionPlayTick?: number
  stageScale?: number
}

export function SlideRenderer({
  deck,
  slide,
  slideIndex,
  interactive = false,
  selectedTarget = null,
  onSelectTarget,
  onUpdateText,
  onDragOffset,
  showSafeGrid = false,
  showHoverTips = true,
  playMotion = false,
  motionPlayTick = 0,
  stageScale = 1,
}: SlideRendererProps) {
  const tokens = resolveThemeTokens(deck.theme)
  const cssVars = themeTokensToCssVars(tokens, deck.margin, deck.globalScale)
  const [editingField, setEditingField] = useState<string | null>(null)
  const [draggingKey, setDraggingKey] = useState<string | null>(null)
  const [hoverTip, setHoverTip] = useState<{ title: string; body: string } | null>(null)

  const dragRef = useRef<{
    targetKey: string
    startX: number
    startY: number
    initOx: number
    initOy: number
    moved: boolean
    lastOx: number
    lastOy: number
  } | null>(null)

  useEffect(() => {
    if (!interactive) return
    const handleMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const dx = (e.clientX - d.startX) / Math.max(0.15, stageScale)
      const dy = (e.clientY - d.startY) / Math.max(0.15, stageScale)
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      d.moved = true
      setDraggingKey(d.targetKey)
      setHoverTip(null)
      let nextOx = Math.round(d.initOx + dx)
      let nextOy = Math.round(d.initOy + dy)
      if (e.shiftKey) {
        nextOx = Math.round(nextOx / 8) * 8
        nextOy = Math.round(nextOy / 8) * 8
      }
      const clamped = clampStyleOverride({ offsetX: nextOx, offsetY: nextOy })
      d.lastOx = clamped.offsetX ?? 0
      d.lastOy = clamped.offsetY ?? 0
      onDragOffset?.(d.targetKey, d.lastOx, d.lastOy, false)
    }

    const handleUp = () => {
      const d = dragRef.current
      if (!d) return
      dragRef.current = null
      setDraggingKey(null)
      if (d.moved) {
        onDragOffset?.(d.targetKey, d.lastOx, d.lastOy, true)
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
  }, [interactive, stageScale, onDragOffset])

  const getOverride = (targetKey: string): StyleOverrides | undefined => {
    const blk = [...(slide.blocks || []), ...(slide.rightBlocks || [])].find((b) => b.id === targetKey)
    if (blk) return blk.styleOverrides
    return slide.styleOverrides?.[targetKey]
  }

  const startDrag = (e: React.PointerEvent, targetKey: string) => {
    if (!interactive || editingField) return
    if (e.button !== 0) return
    e.stopPropagation()
    onSelectTarget?.(targetKey)
    const cur = getOverride(targetKey)
    dragRef.current = {
      targetKey,
      startX: e.clientX,
      startY: e.clientY,
      initOx: cur?.offsetX ?? 0,
      initOy: cur?.offsetY ?? 0,
      moved: false,
      lastOx: cur?.offsetX ?? 0,
      lastOy: cur?.offsetY ?? 0,
    }
  }

  const renderEditableText = (
    fieldPath: string,
    value: string | undefined,
    as: 'h1' | 'h2' | 'h3' | 'p' | 'div' | 'span' = 'div',
    className = '',
    style?: React.CSSProperties,
    multiline = false,
  ) => {
    const isEditing = interactive && editingField === fieldPath
    const Tag = as
    return (
      <Tag
        className={className}
        style={style}
        contentEditable={isEditing}
        suppressContentEditableWarning
        onDoubleClick={(e: React.MouseEvent) => {
          if (!interactive) return
          e.stopPropagation()
          setHoverTip(null)
          setEditingField(fieldPath)
          const el = e.currentTarget as HTMLElement
          requestAnimationFrame(() => {
            el.focus()
            const range = document.createRange()
            range.selectNodeContents(el)
            const sel = window.getSelection()
            sel?.removeAllRanges()
            sel?.addRange(range)
          })
        }}
        onKeyDown={(e: React.KeyboardEvent) => {
          if (!isEditing) return
          e.stopPropagation()
          if (e.key === 'Escape') {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement).textContent = value || ''
            setEditingField(null)
          } else if (e.key === 'Enter' && !multiline) {
            e.preventDefault()
            const next = (e.currentTarget as HTMLElement).textContent?.trim() ?? ''
            setEditingField(null)
            if (next !== (value || '')) {
              onUpdateText?.(fieldPath, next)
            }
          }
        }}
        onBlur={(e: React.FocusEvent) => {
          if (!isEditing) return
          const next = (e.currentTarget as HTMLElement).textContent?.trim() ?? ''
          setEditingField(null)
          if (next !== (value || '')) {
            onUpdateText?.(fieldPath, next)
          }
        }}
      >
        {value || ''}
      </Tag>
    )
  }

  const wrapSelectable = (
    targetKey: string,
    label: string,
    children: React.ReactNode,
    extraClass = '',
    baseStyle?: React.CSSProperties,
  ) => {
    const selected = interactive && selectedTarget === targetKey
    const ovr = getOverride(targetKey)
    const combinedStyle: React.CSSProperties = {
      ...baseStyle,
      ...overrideToReactStyle(ovr),
    }
    return (
      <fieldset
        data-target={targetKey}
        aria-label={interactive ? label : undefined}
        tabIndex={interactive ? 0 : undefined}
        className={`min-w-0 stage-selectable ${interactive ? 'is-interactive' : ''} ${selected ? 'is-selected' : ''} ${
          editingField?.startsWith(targetKey) ? 'is-editing' : ''
        } ${extraClass}`}
        style={combinedStyle}
        onPointerDown={interactive ? (e) => startDrag(e, targetKey) : undefined}
        onClick={interactive ? (e) => {
          e.stopPropagation()
          onSelectTarget?.(targetKey)
        } : undefined}
        onKeyDown={interactive ? (event) => {
          if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
          event.preventDefault()
          onSelectTarget?.(targetKey)
        } : undefined}
      >
        {selected && (
          <div className="stage-select-tag" aria-hidden="true">
            <span>{targetKey}</span>
            <span className="opacity-85">
              {draggingKey === targetKey
                ? `· Δ ${ovr?.offsetX ?? 0}, ${ovr?.offsetY ?? 0}`
                : '· 拖拽位移 · 双击改字'}
            </span>
          </div>
        )}
        {children}
      </fieldset>
    )
  }

  const num = String(slideIndex + 1).padStart(2, '0')
  const total = String(deck.slides.length).padStart(2, '0')

  const renderComposeBlock = (blk: ComposeBlock) => {
    const spanClass = blk.span === 2 ? 'col-span-2' : 'col-span-1'
    const iconLabel =
      blk.type === 'chart'
        ? `SVG 图表 (${blk.chartType || 'bar'})`
        : blk.type === 'swimlane'
          ? '泳道图块'
          : blk.type === 'image'
            ? '图像块'
            : '文字块'

    return (
      <div
        key={blk.id}
        className={`${spanClass} s-stagger min-w-0`}
        data-block-motion={blk.motion && blk.motion !== 'none' ? blk.motion : undefined}
      >
        {wrapSelectable(
          blk.id,
          iconLabel,
          <article
            className="s-card h-full flex flex-col gap-3 p-5"
            style={{
              background: 'var(--grey-1)',
              borderTop: '3px solid var(--accent)',
              borderRadius: 'var(--radius-card)',
              border: '1px solid var(--line)',
            }}
          >
            {renderEditableText(
              `blocks.${blk.id}.title`,
              blk.title,
              'h3',
              'text-[19px] font-semibold leading-snug',
              { color: 'inherit' },
            )}
            {blk.type === 'text' &&
              renderEditableText(
                `blocks.${blk.id}.text`,
                blk.text,
                'p',
                'text-[16px] leading-relaxed',
                { color: blk.styleOverrides?.color ? 'inherit' : 'var(--text-secondary)' },
                true,
              )}
            {blk.type === 'chart' && (
              <div className="flex-1 min-h-0 flex items-center">
                <SvgChart
                  chartType={blk.chartType || 'bar'}
                  title={blk.title}
                  labels={blk.labels || []}
                  series={blk.series || []}
                  unit={blk.unit}
                  showValues={blk.showValues !== false}
                />
              </div>
            )}
            {blk.type === 'image' && (
              <div
                className="flex-1 rounded-md border border-dashed flex flex-col items-center justify-center p-4 text-center gap-2 min-h-[180px]"
                style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
              >
                {blk.src ? (
                  <img src={blk.src} alt={blk.alt || blk.title} className="max-h-[220px] object-contain rounded" />
                ) : (
                  <div className="text-[13px]" style={{ color: 'var(--text-helper)' }}>
                    <div className="font-semibold mb-1" style={{ color: 'var(--text-primary)' }}>
                      {blk.alt || '矢量视觉 / 截图占位槽'}
                    </div>
                    <div>支持拖入 PNG / JPEG / WebP 嵌入式图片</div>
                  </div>
                )}
                {blk.caption && (
                  <span className="text-[12px]" style={{ color: 'var(--text-helper)' }}>
                    {blk.caption}
                  </span>
                )}
              </div>
            )}
            {blk.type === 'swimlane' && (
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-stretch">
                <div className="flex flex-col">
                  {withItemKeys((blk.lanes || []), ln => ln.role).map(({ value: ln, key }) => (
                    <div
                      key={key}
                      className="grid grid-cols-[110px_1fr] gap-3 py-2.5 px-2 border-b text-[14px]"
                      style={{ borderColor: 'var(--line)' }}
                    >
                      <strong style={{ color: 'var(--accent)' }}>{ln.role}</strong>
                      <span style={{ color: 'var(--text-secondary)' }}>{ln.task}</span>
                    </div>
                  ))}
                </div>
                {blk.return && (
                  <div
                    className="flex items-center justify-center px-2 border-2 border-l-0 text-[12px] font-semibold"
                    style={{
                      borderColor: 'var(--accent)',
                      color: 'var(--accent)',
                      writingMode: 'vertical-rl',
                    }}
                  >
                    ↺ {blk.return.label}
                  </div>
                )}
              </div>
            )}
          </article>,
          'h-full',
        )}
      </div>
    )
  }

  const canHoverTip = showHoverTips && !draggingKey && !editingField

  const renderLayoutBody = () => {
    switch (slide.layout) {
      case 'cover':
        return (
          <div className="slide-body pt-4">
            <div className="flex flex-col gap-5 max-w-[90%]">
              {wrapSelectable(
                'kicker',
                '章节眉标',
                renderEditableText('kicker', slide.kicker, 'div', 'slide-kicker'),
              )}
              {wrapSelectable(
                'title',
                '主标题',
                renderEditableText(
                  'title',
                  slide.title,
                  'h1',
                  'hero-title font-bold leading-[1.15] tracking-tight',
                  { fontSize: 'calc(52px * var(--slide-scale-font, 1))', fontFamily: 'var(--font-display)' },
                ),
              )}
              {wrapSelectable(
                'subtitle',
                '副标题',
                renderEditableText(
                  'subtitle',
                  slide.subtitle,
                  'p',
                  'leading-relaxed pl-5',
                  {
                    fontSize: 'calc(21px * var(--slide-scale-font, 1))',
                    color: slide.styleOverrides?.subtitle?.color ? 'inherit' : 'var(--text-secondary)',
                    borderLeft: '4px solid var(--accent)',
                  },
                ),
              )}
            </div>
            {wrapSelectable(
              'body',
              '三大支柱',
              <div className="grid grid-cols-3 gap-5">
                {withItemKeys((slide.pillars || []), p => p.code).map(({ value: p, key }, i) => (
                  <div
                    key={key}
                    className={`s-card s-stagger p-5 flex flex-col gap-2 ${i === 0 ? 'is-accent' : ''}`}
                    style={{
                      background: i === 0 ? 'var(--accent-soft)' : 'var(--grey-1)',
                      borderTop: i === 0 ? '3px solid var(--accent)' : '2px solid var(--line)',
                      borderRadius: 'var(--radius-card)',
                    }}
                  >
                    <span className="font-mono text-[13px] font-bold" style={{ color: 'var(--accent)' }}>
                      {p.code}
                    </span>
                    {renderEditableText(`pillars.${i}.label`, p.label, 'span', 'text-[19px] font-semibold')}
                  </div>
                ))}
              </div>,
            )}
            <div
              className="flex justify-between items-center pt-3 font-mono text-[13px]"
              style={{ borderTop: '1px solid var(--line)', color: 'var(--text-helper)' }}
            >
              <span>{slide.footerLeft || deck.deckTitle}</span>
              <span>{slide.footerRight || '16:9 · ppt-deck.1'}</span>
            </div>
          </div>
        )

      case 'cards-grid': {
        const cards = slide.cards || []
        const colsClass = cards.length === 4 ? 'grid-cols-4' : cards.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '多列卡片',
              <div className={`grid ${colsClass} gap-5 flex-1`}>
                {withItemKeys(cards, c => c.badge || c.title).map(({ value: c, key }, i) => (
                  <article
                    key={key}
                    className={`s-card s-stagger p-6 flex flex-col gap-4 ${c.highlight ? 'is-accent' : ''}`}
                    style={{
                      background: c.highlight ? 'var(--accent-soft)' : 'var(--grey-1)',
                      borderTop: c.highlight ? '3px solid var(--accent)' : '2px solid var(--line)',
                      borderRadius: 'var(--radius-card)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[13px] font-bold" style={{ color: 'var(--accent)' }}>
                        {c.badge}
                      </span>
                      <span className="w-6 h-6" style={{ color: 'var(--accent)' }}>
                        {INLINE_ICONS[c.icon || 'layers'] || INLINE_ICONS.layers}
                      </span>
                    </div>
                    {renderEditableText(`cards.${i}.title`, c.title, 'h3', 'text-[22px] font-bold leading-snug')}
                    {renderEditableText(
                      `cards.${i}.desc`,
                      c.desc,
                      'p',
                      'text-[16px] leading-relaxed mt-auto',
                      { color: 'var(--text-secondary)' },
                      true,
                    )}
                  </article>
                ))}
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )
      }

      case 'process-flow':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '横向流程',
              <div className="flex flex-col gap-6 flex-1">
                <div className="flex items-stretch gap-3 flex-1">
                  {withItemKeys((slide.steps || []), st => st.code).map(({ value: st, key }, i, arr) => (
                    <React.Fragment key={key}>
                      <div
                        className={`s-card s-stagger flex-1 flex flex-col items-center justify-center text-center gap-4 p-5 transition-transform ${
                          st.highlight ? 'is-accent' : ''
                        }`}
                        style={{
                          background: st.highlight ? 'var(--accent-soft)' : 'var(--grey-1)',
                          border: st.highlight ? '1.5px solid var(--accent)' : '1px solid var(--line)',
                          borderRadius: 'var(--radius-card)',
                        }}
                        onPointerEnter={() =>
                          canHoverTip && (slide.hoverTips || st.tip) && setHoverTip({ title: st.code, body: st.tip || st.desc })
                        }
                        onPointerLeave={() => setHoverTip(null)}
                      >
                        <div className="w-11 h-11" style={{ color: 'var(--accent)' }}>
                          {INLINE_ICONS[st.icon || 'check'] || INLINE_ICONS.check}
                        </div>
                        {renderEditableText(`steps.${i}.code`, st.code, 'div', 'text-[20px] font-bold')}
                        {renderEditableText(
                          `steps.${i}.desc`,
                          st.desc,
                          'div',
                          'text-[15px]',
                          { color: 'var(--text-secondary)' },
                        )}
                      </div>
                      {i < arr.length - 1 && (
                        <div className="flex items-center text-[22px] font-bold" style={{ color: 'var(--text-helper)' }}>
                          →
                        </div>
                      )}
                    </React.Fragment>
                  ))}
                </div>
                <div className="flex gap-4 pt-4" style={{ borderTop: '1px solid var(--line)' }}>
                  {withItemKeys((slide.badges || []), b => b.text).map(({ value: b, key }) => (
                    <span
                      key={key}
                      className="flex-1 text-center py-2.5 px-4 rounded-full text-[14px] font-semibold"
                      style={{
                        background: b.primary ? 'var(--accent)' : 'var(--accent-soft)',
                        color: b.primary ? 'var(--accent-ink)' : 'var(--text-primary)',
                        border: '1px solid var(--line)',
                      }}
                    >
                      {b.text}
                    </span>
                  ))}
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'kpi-stepper':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '指标与进度双栏',
              <div className="grid grid-cols-[1fr_1px_1.1fr] gap-9 flex-1 min-h-0">
                <div className="flex flex-col gap-4">
                  <div className="text-[19px] font-semibold">{slide.leftTitle || '核心量化结果'}</div>
                  <div className="flex-1 flex flex-col justify-evenly gap-4">
                    {withItemKeys((slide.kpis || []), k => k.label).map(({ value: k, key }) => (
                      <div key={key} className="flex items-center gap-5 s-stagger">
                        <div className="w-9 h-9 shrink-0" style={{ color: 'var(--text-primary)' }}>
                          {INLINE_ICONS[k.icon || 'bolt'] || INLINE_ICONS.bolt}
                        </div>
                        <div>
                          <div className="kpi-val-anim text-[42px] font-bold leading-none" style={{ color: 'var(--accent)' }}>
                            {k.value}
                          </div>
                          <div className="text-[16px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                            {k.label}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {slide.boundaryNote && (
                    <div className="text-[13px]" style={{ color: 'var(--text-helper)' }}>
                      {slide.boundaryNote}
                    </div>
                  )}
                </div>
                <div style={{ background: 'var(--line)' }} />
                <div className="flex flex-col gap-4">
                  <div className="text-[19px] font-semibold">{slide.rightTitle || '阶段进度'}</div>
                  <div className="flex-1 flex flex-col justify-evenly gap-3 relative pl-5">
                    {withItemKeys((slide.stepper || []), st => st.step).map(({ value: st, key }) => (
                      <div
                        key={key}
                        className="s-stagger flex items-center gap-3 px-4 py-3 rounded-full"
                        style={{ background: st.highlight ? 'var(--accent-soft)' : 'transparent' }}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ background: st.highlight ? 'var(--accent)' : 'var(--line)' }}
                        />
                        <span className="flex-1 text-[17px] font-medium">
                          {st.step}. {st.title}
                        </span>
                        <span
                          className="text-[13px] px-2.5 py-1 rounded font-semibold"
                          style={{
                            border: `1px solid ${st.highlight ? 'var(--accent)' : 'var(--line)'}`,
                            color: st.highlight ? 'var(--accent)' : 'var(--text-secondary)',
                            background: 'var(--paper)',
                          }}
                        >
                          {st.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'layered-arch':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '分层架构',
              <div className="flex flex-col gap-5 flex-1">
                <div className="grid grid-cols-3 gap-5 flex-1">
                  {withItemKeys((slide.layers || []), l => l.title).map(({ value: l, key }) => (
                    <article
                      key={key}
                      className={`s-card s-stagger p-6 flex flex-col gap-3 ${l.highlight ? 'is-accent' : ''}`}
                      style={{
                        background: l.highlight ? 'var(--accent-soft)' : 'var(--grey-1)',
                        borderTop: l.highlight ? '3px solid var(--accent)' : '2px solid var(--line)',
                        borderRadius: 'var(--radius-card)',
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[13px] font-bold" style={{ color: 'var(--accent)' }}>
                          {l.badge}
                        </span>
                        <span className="w-6 h-6" style={{ color: 'var(--accent)' }}>
                          {INLINE_ICONS[l.icon || 'layers'] || INLINE_ICONS.layers}
                        </span>
                      </div>
                      <h3 className="text-[22px] font-bold">{l.title}</h3>
                      <p className="text-[15px] leading-relaxed flex-1" style={{ color: 'var(--text-secondary)' }}>
                        {l.desc}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {withItemKeys((l.tags || []), t => t).map(({ value: t, key }) => (
                          <span
                            key={key}
                            className="font-mono text-[12px] px-2.5 py-1 rounded"
                            style={{ background: 'var(--paper)', border: '1px solid var(--line)' }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
                {(slide.flowBar || []).length > 0 && (
                  <div
                    className="flex items-center justify-between px-5 py-3.5"
                    style={{ background: 'var(--grey-1)', borderLeft: '3px solid var(--accent)' }}
                  >
                    {withItemKeys((slide.flowBar || []), chip => chip).map(({ value: chip, key }, i, arr) => (
                      <React.Fragment key={key}>
                        <span
                          className="text-[15px] font-semibold"
                          style={{ color: i === arr.length - 1 ? 'var(--accent)' : 'var(--text-primary)' }}
                        >
                          {chip}
                        </span>
                        {i < arr.length - 1 && (
                          <span className="font-bold" style={{ color: 'var(--text-helper)' }}>
                            →
                          </span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'contrast-split':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '左右对照',
              <div className="grid grid-cols-[1.08fr_1fr] gap-7 flex-1 min-h-0">
                <div
                  className="s-card p-6 flex flex-col gap-4"
                  style={{
                    background: 'var(--grey-1)',
                    borderTop: '3px solid var(--accent)',
                    borderRadius: 'var(--radius-card)',
                  }}
                >
                  <div className="text-[20px] font-semibold">{slide.leftPanel?.title || '工作流边界对照'}</div>
                  <div className="grid grid-cols-2 gap-5 pt-4 flex-1" style={{ borderTop: '1px solid var(--line)' }}>
                    <div>
                      <div className="font-mono text-[13px] font-bold mb-3" style={{ color: 'var(--text-secondary)' }}>
                        {slide.leftPanel?.colALabel || '剥离 / 现状'}
                      </div>
                      <ul className="flex flex-col gap-3 text-[15px]">
                        {withItemKeys((slide.leftPanel?.colA || []), item => item).map(({ value: item, key }) => (
                          <li key={key} className="flex items-start gap-2.5">
                            <span className="w-1.5 h-1.5 mt-2 shrink-0" style={{ background: 'var(--text-helper)' }} />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="font-mono text-[13px] font-bold mb-3" style={{ color: 'var(--accent)' }}>
                        {slide.leftPanel?.colBLabel || '保留 / 目标'}
                      </div>
                      <ul className="flex flex-col gap-3 text-[15px]">
                        {withItemKeys((slide.leftPanel?.colB || []), item => item).map(({ value: item, key }) => (
                          <li key={key} className="flex items-start gap-2.5">
                            <span className="w-1.5 h-1.5 mt-2 shrink-0" style={{ background: 'var(--accent)' }} />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
                <div className="grid grid-rows-3 gap-4">
                  {withItemKeys((slide.rightItems || []), r => r.title).map(({ value: r, key }) => (
                    <article
                      key={key}
                      className={`s-card s-stagger p-5 flex items-center gap-5 ${r.highlight ? 'is-accent' : ''}`}
                      style={{
                        background: r.highlight ? 'var(--accent-soft)' : 'var(--grey-1)',
                        borderLeft: `3px solid ${r.highlight ? 'var(--accent)' : 'var(--line)'}`,
                        borderRadius: 'var(--radius-card)',
                      }}
                    >
                      <div className="text-[32px] font-light leading-none" style={{ color: 'var(--accent)' }}>
                        {r.rank}
                      </div>
                      <div>
                        <h3 className="text-[19px] font-semibold">{r.title}</h3>
                        <p className="text-[14px] mt-1" style={{ color: 'var(--text-secondary)' }}>
                          {r.desc}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'cycle-ring': {
        const stages = slide.stages || []
        const leftStages = stages.filter((_, i) => i === 0 || i === 3)
        const rightStages = stages.filter((_, i) => i === 1 || i === 2)
        const arrow = 'M28 155 A132 132 0 0 1 144 29 V17 L175 49 L144 81 V69 A92 92 0 0 0 68 155 Z'
        const tones = ['var(--accent)', 'var(--accent-bright)', 'var(--accent)', 'var(--accent-deep)']
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '环形闭环图',
              <div className="flex flex-col gap-4 flex-1 min-h-0">
                <div className="grid grid-cols-[1fr_290px_1fr] gap-6 items-center flex-1 min-h-0">
                  <div className="flex flex-col gap-5">
                    {leftStages.map((st) => (
                      <article
                        key={st.n}
                        className={`s-card s-stagger p-4 flex items-center gap-3.5 ${st.active ? 'is-accent' : ''}`}
                        style={{
                          background: st.active ? 'var(--accent-soft)' : 'var(--grey-1)',
                          border: `1.5px solid ${st.active ? 'var(--accent)' : 'var(--line)'}`,
                          borderRadius: 'var(--radius-card)',
                        }}
                        onPointerEnter={() =>
                          canHoverTip && setHoverTip({ title: `${st.n} · ${st.title}`, body: st.tip || st.scope })
                        }
                        onPointerLeave={() => setHoverTip(null)}
                      >
                        <div
                          className="w-9 h-9 rounded-full p-2 shrink-0"
                          style={{
                            background: st.active ? 'var(--accent)' : 'var(--paper)',
                            color: st.active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                          }}
                        >
                          {INLINE_ICONS[st.icon || 'check'] || INLINE_ICONS.check}
                        </div>
                        <div>
                          <div className="text-[17px] font-semibold">
                            <span className="font-mono mr-1.5" style={{ color: 'var(--accent)' }}>
                              {st.n}
                            </span>
                            {st.title}
                          </div>
                          <div className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                            {st.scope}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                  <div className="flex items-center justify-center relative">
                    <svg viewBox="0 0 320 320" className="w-[270px] h-[270px]" role="img"><title>四阶段循环</title>
                      {tones.map((tone, i) => ({ tone, angle: i * 90, stage: stages[i] })).map(({ tone, angle, stage }) => (
                        <path
                          key={angle}
                          d={arrow}
                          transform={`rotate(${angle} 160 160)`}
                          fill={tone}
                          className="cursor-pointer transition-opacity hover:opacity-85"
                          onPointerEnter={() => {
                            const st = stage
                            if (canHoverTip && st) {
                              setHoverTip({ title: `${st.n} · ${st.title}`, body: st.tip || st.scope })
                            }
                          }}
                          onPointerLeave={() => setHoverTip(null)}
                        />
                      ))}
                      <circle cx="160" cy="160" r="76" fill="var(--grey-1)" stroke="var(--line)" />
                      <text x="160" y="156" textAnchor="middle" fill="var(--text-primary)" fontSize="16" fontWeight="700">
                        {slide.coreTitle || '四步闭环'}
                      </text>
                      <text x="160" y="176" textAnchor="middle" fill="var(--text-helper)" fontSize="11">
                        {slide.coreSubtitle || '悬停查看明细'}
                      </text>
                    </svg>
                  </div>
                  <div className="flex flex-col gap-5">
                    {rightStages.map((st) => (
                      <article
                        key={st.n}
                        className={`s-card s-stagger p-4 flex items-center gap-3.5 ${st.active ? 'is-accent' : ''}`}
                        style={{
                          background: st.active ? 'var(--accent-soft)' : 'var(--grey-1)',
                          border: `1.5px solid ${st.active ? 'var(--accent)' : 'var(--line)'}`,
                          borderRadius: 'var(--radius-card)',
                        }}
                        onPointerEnter={() =>
                          canHoverTip && setHoverTip({ title: `${st.n} · ${st.title}`, body: st.tip || st.scope })
                        }
                        onPointerLeave={() => setHoverTip(null)}
                      >
                        <div
                          className="w-9 h-9 rounded-full p-2 shrink-0"
                          style={{
                            background: st.active ? 'var(--accent)' : 'var(--paper)',
                            color: st.active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                          }}
                        >
                          {INLINE_ICONS[st.icon || 'check'] || INLINE_ICONS.check}
                        </div>
                        <div>
                          <div className="text-[17px] font-semibold">
                            <span className="font-mono mr-1.5" style={{ color: 'var(--accent)' }}>
                              {st.n}
                            </span>
                            {st.title}
                          </div>
                          <div className="text-[13px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                            {st.scope}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
                {slide.banner && (
                  <div
                    className="px-5 py-3 text-[15px] font-medium"
                    style={{ background: 'var(--accent-soft)', borderLeft: '4px solid var(--accent)' }}
                  >
                    {slide.banner}
                  </div>
                )}
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )
      }

      case 'matrix-2x2':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '四象限矩阵',
              <div className="flex flex-col gap-3 flex-1 min-h-0">
                <div className="grid grid-cols-[auto_1fr] gap-4 flex-1 min-h-0">
                  <div
                    className="font-mono text-[13px] font-semibold text-center"
                    style={{
                      color: 'var(--text-secondary)',
                      writingMode: 'vertical-rl',
                      transform: 'rotate(180deg)',
                    }}
                  >
                    {slide.yAxis || '影响力 ↑'}
                  </div>
                  <div className="grid grid-cols-2 grid-rows-2 gap-4 min-h-0">
                    {withItemKeys((slide.quadrants || []), q => q.tag).map(({ value: q, key }, i) => (
                      <div
                        key={key}
                        className={`s-card s-stagger p-5 flex flex-col justify-between gap-2 ${q.highlight ? 'is-accent' : ''}`}
                        style={{
                          background: q.highlight ? 'var(--accent-soft)' : 'var(--grey-1)',
                          border: q.highlight ? '2px solid var(--accent)' : '1px solid var(--line)',
                          borderRadius: 'var(--radius-card)',
                        }}
                        onPointerEnter={() =>
                          canHoverTip &&
                          (slide.hoverTips || q.tip) &&
                          setHoverTip({ title: `${q.tag} · ${q.title}`, body: q.tip || q.items.join(' / ') })
                        }
                        onPointerLeave={() => setHoverTip(null)}
                      >
                        <div className="font-mono text-[12px] font-bold" style={{ color: 'var(--accent)' }}>
                          {q.tag}
                        </div>
                        {renderEditableText(`quadrants.${i}.title`, q.title, 'div', 'text-[21px] font-bold')}
                        <div className="flex flex-wrap gap-2">
                          {withItemKeys((q.items || []), it => it).map(({ value: it, key }) => (
                            <span
                              key={key}
                              className="px-2.5 py-1 rounded text-[14px]"
                              style={{
                                background: 'var(--paper)',
                                border: '1px solid var(--line)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {it}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="text-right font-mono text-[13px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {slide.xAxis || '落地速度 →'}
                  </div>
                  {slide.takeaway && (
                    <div
                      className="px-4 py-2.5 text-[14px] font-medium"
                      style={{ background: 'var(--accent-soft)', borderLeft: '4px solid var(--accent)' }}
                    >
                      {slide.takeaway}
                    </div>
                  )}
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'funnel':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '转化漏斗',
              <div className="grid grid-cols-[1.45fr_1px_1fr] gap-8 flex-1 min-h-0">
                <div className="flex flex-col justify-evenly gap-4">
                  {withItemKeys((slide.stagesFunnel || []), st => st.label).map(({ value: st, key }) => (
                    <div key={key} className="s-stagger flex items-center gap-4">
                      <div
                        className="s-card flex items-center justify-between px-5 py-4"
                        style={{
                          width: `${Math.max(36, Math.min(100, st.pct || 60))}%`,
                          background: st.highlight ? 'var(--accent)' : 'var(--grey-1)',
                          color: st.highlight ? 'var(--accent-ink)' : 'var(--text-primary)',
                          border: `1.5px solid ${st.highlight ? 'var(--accent)' : 'var(--line)'}`,
                          borderRadius: 'var(--radius-card)',
                        }}
                      >
                        <span className="text-[16px] font-semibold">{st.label}</span>
                        <span className="font-mono text-[17px] font-bold">{st.value}</span>
                      </div>
                      <span
                        className="font-mono text-[15px] font-bold whitespace-nowrap"
                        style={{ color: st.highlight ? 'var(--accent)' : 'var(--text-secondary)' }}
                      >
                        {st.rate}
                      </span>
                    </div>
                  ))}
                </div>
                <div style={{ background: 'var(--line)' }} />
                <div className="flex flex-col gap-4">
                  <div className="text-[19px] font-semibold">{slide.insightsTitle || '核心归因'}</div>
                  <div className="flex-1 flex flex-col justify-evenly gap-4">
                    {withItemKeys((slide.insights || []), ins => ins.title).map(({ value: ins, key }, i) => (
                      <div
                        key={key}
                        className={`s-card s-stagger p-5 flex flex-col gap-1.5 ${i === 0 ? 'is-accent' : ''}`}
                        style={{
                          background: i === 0 ? 'var(--accent-soft)' : 'var(--grey-1)',
                          borderLeft: `4px solid ${i === 0 ? 'var(--accent)' : 'var(--line)'}`,
                          borderRadius: 'var(--radius-card)',
                        }}
                      >
                        <div className="text-[17px] font-bold">{ins.title}</div>
                        <div className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {ins.desc}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )

      case 'scorecard': {
        const opts = slide.options || []
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '对比计分卡',
              <div className="flex flex-col gap-4 flex-1 min-h-0">
                <div className="flex-1 flex items-center min-h-0">
                  <table className="w-full h-full border-separate" style={{ borderSpacing: '8px 0' }}>
                    <thead>
                      <tr>
                        <th
                          className="p-3.5 text-left text-[15px] font-bold"
                          style={{ background: 'var(--grey-1)', borderTop: '2px solid var(--line)', color: 'var(--text-secondary)' }}
                        >
                          评估维度
                        </th>
                        {withItemKeys(opts, o => o.name).map(({ value: o, key }) => (
                          <th
                            key={key}
                            className="p-3.5 text-center text-[15px] font-bold"
                            style={{
                              background: o.recommended ? 'var(--accent)' : 'var(--grey-1)',
                              color: o.recommended ? 'var(--accent-ink)' : 'var(--text-primary)',
                              borderTop: o.recommended ? '3px solid var(--accent)' : '2px solid var(--line)',
                            }}
                          >
                            {o.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {withItemKeys((slide.rows || []), row => row.metric).map(({ value: row, key }) => (
                        <tr key={key}>
                          <td
                            className="p-3.5 text-left text-[15px] font-semibold"
                            style={{ borderBottom: '1px solid var(--line)', color: 'var(--text-secondary)' }}
                          >
                            {row.metric}
                          </td>
                          {withItemKeys(row.values || [], String).map(({value: val, key}, ci) => {
                            const isRec = opts[ci]?.recommended
                            return (
                              <td
                                key={key}
                                className="p-3.5 text-center text-[15px]"
                                style={{
                                  background: isRec ? 'var(--accent-soft)' : 'transparent',
                                  fontWeight: isRec ? 700 : 400,
                                  borderBottom: '1px solid var(--line)',
                                  borderLeft: isRec ? '1.5px solid var(--accent)' : undefined,
                                  borderRight: isRec ? '1.5px solid var(--accent)' : undefined,
                                }}
                              >
                                {val}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {slide.verdict && (
                  <div
                    className="px-5 py-3 text-[15px] font-medium"
                    style={{ background: 'var(--accent-soft)', borderLeft: '4px solid var(--accent)' }}
                  >
                    {slide.verdict}
                  </div>
                )}
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )
      }

      case 'timeline-action':
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            {wrapSelectable(
              'body',
              '时间轴与行动框',
              <div className="flex flex-col gap-7 flex-1 min-h-0">
                <div className="grid grid-cols-3 gap-7 pt-2">
                  {withItemKeys((slide.phases || []), p => p.num).map(({ value: p, key }) => (
                    <div key={key} className="s-stagger flex flex-col gap-3">
                      <div className="flex items-center gap-3">
                        <span
                          className="text-[26px] font-semibold"
                          style={{ color: p.current ? 'var(--accent)' : 'var(--text-helper)' }}
                        >
                          {p.num}
                        </span>
                        <span
                          className="flex-1 h-0.5 flex items-center justify-center"
                          style={{ background: p.current ? 'var(--accent)' : 'var(--line)' }}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ background: p.current ? 'var(--accent)' : 'var(--line)' }}
                          />
                        </span>
                      </div>
                      <div
                        className="text-[20px] font-semibold"
                        style={{ color: p.current ? 'var(--accent)' : 'var(--text-primary)' }}
                      >
                        {p.name}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {withItemKeys((p.tags || []), t => t).map(({ value: t, key }) => (
                          <span
                            key={key}
                            className="font-mono text-[12px] px-2.5 py-1 rounded"
                            style={{ background: 'var(--grey-1)', border: '1px solid var(--line)' }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <div
                  className="s-card flex-1 p-6 flex flex-col justify-between gap-4"
                  style={{
                    background: 'var(--grey-1)',
                    border: '1.5px solid var(--accent)',
                    borderTop: '4px solid var(--accent)',
                    borderRadius: 'var(--radius-card)',
                  }}
                >
                  <div className="text-[20px] font-bold">{slide.askTitle || '需本次会议拍板'}</div>
                  <div className="flex flex-col gap-3">
                    {withItemKeys((slide.asks || []), a => a.num).map(({ value: a, key }) => (
                      <div key={key} className="flex items-center gap-3.5">
                        <span
                          className="w-11 h-10 rounded flex items-center justify-center font-bold text-[17px] shrink-0"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            border: '1px solid var(--line)',
                          }}
                        >
                          {a.num}
                        </span>
                        <div className="flex-1 px-4 py-2.5 rounded text-[17px]" style={{ background: 'var(--accent-soft)' }}>
                          <strong>{a.label}：</strong>
                          {a.detail}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>,
              'flex-1 flex flex-col',
            )}
          </div>
        )
      default:
        return (
          <div className="slide-body">
            {wrapSelectable('title', '主标题', renderEditableText('title', slide.title, 'h2', 'slide-title'))}
            <div className="grid grid-cols-2 gap-5 flex-1 min-h-0 content-stretch">
              {(slide.blocks || []).map(renderComposeBlock)}
            </div>
          </div>
        )
    }
  }

  return (
    <fieldset
      key={playMotion ? `motion-${motionPlayTick}` : 'static'}
      className={`min-w-0 slide-canvas-root ${playMotion ? 'is-motion-play' : ''}`}
      data-style={deck.theme.style}
      aria-label={interactive ? '幻灯片画布' : undefined}
      data-motion={slide.motion && slide.motion !== 'none' ? slide.motion : undefined}
      style={cssVars as React.CSSProperties}
      onPointerDown={interactive ? () => onSelectTarget?.(null) : undefined}
    >
      <div className="slide-card">
        <div className="slide-top-bar" />
        <div className="slide-chrome">
          <span>{slide.layout === 'cover' ? deck.headerTag : slide.kicker}</span>
          <span>
            {num} / {total}
          </span>
        </div>
        {renderLayoutBody()}
        {showSafeGrid && <div className="slide-safe-grid" aria-hidden="true" />}
        {hoverTip && (
          <div
            role="tooltip"
            className="absolute right-10 bottom-9 z-50 max-w-[340px] rounded-lg px-4 py-3 shadow-xl pointer-events-none"
            style={{
              background: 'rgba(15, 23, 42, 0.94)',
              color: '#f8fafc',
              borderTop: '3px solid var(--accent)',
            }}
          >
            <div className="text-[13px] font-bold mb-1">{hoverTip.title}</div>
            <div className="text-[12px] text-slate-200 leading-relaxed">{hoverTip.body}</div>
          </div>
        )}
      </div>
    </fieldset>
  )
}

interface ScaledSlideBoxProps extends Omit<SlideRendererProps, 'stageScale'> {
  className?: string
}

export function ScaledSlideBox({ className = '', ...props }: ScaledSlideBoxProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const s = Math.min(rect.width / 1280, rect.height / 720)
      setScale(s)
    }
    update()
    const obs = new ResizeObserver(update)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  return (
    <div ref={hostRef} className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`}>
      <div
        className="relative shrink-0 shadow-[0_14px_40px_rgba(15,23,42,0.16)] rounded-[6px] overflow-hidden"
        style={{
          width: 1280 * scale,
          height: 720 * scale,
        }}
      >
        <div
          style={{
            width: 1280,
            height: 720,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          <SlideRenderer {...props} stageScale={scale} />
        </div>
      </div>
    </div>
  )
}
