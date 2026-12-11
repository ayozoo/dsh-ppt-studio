import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  ColorsIcon,
  Layers01Icon,
  SlidersHorizontalIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  TextBoldIcon,
  TextItalicIcon,
} from '@hugeicons/core-free-icons'
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
} from '@/components/liquid-glass'
import { StatusTag } from '@/components/ui/StatusTag'
import {
  GlassPopover,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { evaluateContrast, findSafeTextColor } from '@/lib/contrast'
import { DARK_TEXT_SWATCHES, LIGHT_TEXT_SWATCHES, resolveThemeTokens } from '@/lib/themes'
import type { DeckDocument, FontFamilyKey, Slide, StyleOverrides } from '@/types/deck'

interface FormatHudProps {
  deck: DeckDocument
  slide: Slide
  selectedTarget: string | null
  closePopoversSignal: number
  onPatchOverride: (patch: Partial<StyleOverrides>, commit?: boolean) => void
  onResetOffset: () => void
  onOneClickSafeColor: (safeHex: string) => void
}

export function FormatHud({
  deck,
  slide,
  selectedTarget,
  closePopoversSignal,
  onPatchOverride,
  onResetOffset,
  onOneClickSafeColor,
}: FormatHudProps) {
  type Popover = 'color' | 'spacing' | 'position'
  const [popover, setPopover] = useState<{ name: Popover, signal: number } | null>(null)
  const openPopover = popover?.signal === closePopoversSignal ? popover.name : null
  const setOpenPopover = (name: Popover | null) => setPopover(name ? { name, signal: closePopoversSignal } : null)
  const tokens = resolveThemeTokens(deck.theme)
  const blockObj = selectedTarget
    ? [...(slide.blocks || []), ...(slide.rightBlocks || [])].find((b) => b.id === selectedTarget)
    : undefined

  const ovr: StyleOverrides = selectedTarget
    ? (blockObj ? blockObj.styleOverrides : slide.styleOverrides?.[selectedTarget]) || {}
    : {}

  const effectiveBg = blockObj ? tokens.grey1 : tokens.paper
  const activeColor = ovr.color || tokens.textPrimary
  const contrast = evaluateContrast(activeColor, effectiveBg)
  const swatches = tokens.isDark ? DARK_TEXT_SWATCHES : LIGHT_TEXT_SWATCHES
  const safeCandidate = findSafeTextColor(activeColor, effectiveBg)

  const currentFontSize = ovr.fontSize ?? (selectedTarget === 'title' ? 34 : 18)
  const currentLineHeight = ovr.lineHeight ?? 1.35
  const currentLetterSpacing = ovr.letterSpacing ?? 0
  const currentPadding = ovr.padding ?? 0
  const currentZIndex = ovr.zIndex ?? 1

  if (!selectedTarget) {
    return (
      <section
        className="flex items-center justify-between gap-3 px-4 h-12 rounded-2xl border border-slate-200/80 bg-white/75 backdrop-blur-md text-[12px] text-slate-500 shrink-0"
        aria-label="快捷排版栏空闲态"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
          <span className="truncate">点击画布任意标题、副标题或区块调出快捷排版条 · 双击直接改字 · 拖拽微调位移</span>
        </div>
        <div className="hidden xl:flex items-center gap-2 font-mono text-[11px] text-slate-400 shrink-0">
          <span>Esc 总览</span>
          <span>·</span>
          <span>F 放映</span>
          <span>·</span>
          <span>⌘Z 撤销</span>
        </div>
      </section>
    )
  }

  // Row contains GlassPopoverTrigger (48px h-12) -> ALL glass controls in this row use size="lg" (48px)
  return (
    <section
      className="no-scrollbar flex items-center justify-between gap-2 px-2.5 py-1 rounded-2xl border border-blue-200/80 bg-white/85 backdrop-blur-md shrink-0 overflow-x-auto shadow-xs"
      aria-label="快捷排版工具栏"
    >
      <div className="flex items-center gap-2 shrink-0">
        <span className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 font-mono text-[11px] font-bold border border-blue-200/80 shrink-0">
          {selectedTarget}
        </span>

        {/* Font Family — 48px lg */}
        <GlassButtonGroup size="lg" aria-label="字体族">
          {(['sans', 'serif', 'mono'] as FontFamilyKey[]).map((ff) => (
            <GlassButtonGroupItem
              key={ff}
              aria-label={`字体 ${ff}`}
              aria-pressed={(ovr.fontFamily || 'sans') === ff}
              className={`!px-2.5 ${(ovr.fontFamily || 'sans') === ff ? 'bg-blue-600/15 text-blue-700 font-bold' : ''}`}
              onClick={() => onPatchOverride({ fontFamily: ff }, true)}
            >
              <span className="text-[12px] whitespace-nowrap">{ff === 'sans' ? '无衬' : ff === 'serif' ? '衬线' : '等宽'}</span>
            </GlassButtonGroupItem>
          ))}
        </GlassButtonGroup>

        {/* Font Size Stepper [10, 96] — 48px lg */}
        <GlassButtonGroup size="lg" aria-label="字号步进">
          <GlassButtonGroupItem
            aria-label="减小字号"
            disabled={currentFontSize <= 10}
            className="!px-2.5"
            onClick={() => onPatchOverride({ fontSize: Math.max(10, currentFontSize - 2) }, true)}
          >
            <span className="font-mono font-bold">−</span>
          </GlassButtonGroupItem>
          <GlassButtonGroupText className="font-mono text-[12px] min-w-[38px] !px-1 justify-center">
            {currentFontSize}px
          </GlassButtonGroupText>
          <GlassButtonGroupItem
            aria-label="增大字号"
            disabled={currentFontSize >= 96}
            className="!px-2.5"
            onClick={() => onPatchOverride({ fontSize: Math.min(96, currentFontSize + 2) }, true)}
          >
            <span className="font-mono font-bold">+</span>
          </GlassButtonGroupItem>
        </GlassButtonGroup>

        {/* Bold (700) / Italic / Alignment — 48px lg */}
        <GlassButtonGroup size="lg" aria-label="粗斜体与对齐">
          <GlassButtonGroupItem
            aria-label="加粗 (700)"
            aria-pressed={Boolean(ovr.bold)}
            className={ovr.bold ? 'bg-blue-600/15 text-blue-700' : ''}
            onClick={() => onPatchOverride({ bold: !ovr.bold }, true)}
          >
            <HugeiconsIcon icon={TextBoldIcon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="斜体"
            aria-pressed={Boolean(ovr.italic)}
            className={ovr.italic ? 'bg-blue-600/15 text-blue-700' : ''}
            onClick={() => onPatchOverride({ italic: !ovr.italic }, true)}
          >
            <HugeiconsIcon icon={TextItalicIcon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem
            aria-label="左对齐"
            aria-pressed={(ovr.align || 'left') === 'left'}
            onClick={() => onPatchOverride({ align: 'left' }, true)}
          >
            <HugeiconsIcon icon={TextAlignLeftIcon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="居中对齐"
            aria-pressed={ovr.align === 'center'}
            onClick={() => onPatchOverride({ align: 'center' }, true)}
          >
            <HugeiconsIcon icon={TextAlignCenterIcon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="右对齐"
            aria-pressed={ovr.align === 'right'}
            onClick={() => onPatchOverride({ align: 'right' }, true)}
          >
            <HugeiconsIcon icon={TextAlignRightIcon} />
          </GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>

      {/* Right side: Adaptive Color & WCAG/APCA Popover + Spacing Popover + Position/ZIndex Popover */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Color + WCAG & APCA Contrast Popover */}
        <GlassPopover
          from="top"
          open={openPopover === 'color'}
          onOpenChange={(isOpen) => setOpenPopover(isOpen ? 'color' : null)}
        >
          <GlassPopoverTrigger
            className={
              contrast.pass
                ? '!px-3.5 bg-emerald-50/90 text-emerald-900 border-emerald-200'
                : '!px-3.5 bg-rose-600/90 text-white border-rose-500'
            }
            aria-label={`文字颜色与对比度门禁 (${contrast.grade})`}
          >
            <HugeiconsIcon icon={ColorsIcon} />
            <span
              className="w-3 h-3 rounded-full border border-black/25 inline-block shrink-0"
              style={{ background: activeColor }}
            />
            <span className="font-mono text-[12px] font-bold">{contrast.grade}</span>
          </GlassPopoverTrigger>
          <GlassPopoverContent side="bottom" over="edge" className="w-80 z-50">
            <div className="flex items-center justify-between gap-2">
              <GlassPopoverTitle className="text-[14px] font-bold">字色与 WCAG + APCA</GlassPopoverTitle>
              <StatusTag label={contrast.grade} />
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl bg-black/5 p-2.5 text-[12px] font-mono">
              <div>
                <div className="text-[10px] opacity-65">WCAG 2.1 (≥4.5)</div>
                <div className={`font-bold ${contrast.wcag >= 4.5 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {contrast.wcag.toFixed(2)}:1
                </div>
              </div>
              <div>
                <div className="text-[10px] opacity-65">APCA Lc (≥60)</div>
                <div className={`font-bold ${contrast.apca >= 60 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  Lc {contrast.apca.toFixed(1)}
                </div>
              </div>
            </div>

            <div className="text-[11px] opacity-75">
              当前背景：{tokens.isDark ? '暗夜深底' : '浅色纸底'} ({effectiveBg})
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {swatches.map((sw) => (
                <button
                  key={sw.hex}
                  type="button"
                  title={`${sw.label} (${sw.hex})`}
                  aria-label={`设置字色为 ${sw.label}`}
                  onClick={() => onPatchOverride({ color: sw.hex }, true)}
                  className="w-7 h-7 rounded-full border-2 border-white shadow-sm cursor-pointer transition-transform hover:scale-110"
                  style={{ background: sw.hex }}
                />
              ))}
              <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer px-2 py-1 rounded-lg bg-black/5">
                自定义
                <input
                  type="color"
                  value={activeColor}
                  onChange={(e) => onPatchOverride({ color: e.target.value }, true)}
                  className="w-5 h-5 border-0 bg-transparent cursor-pointer"
                />
              </label>
            </div>

            <GlassButton
              size="md"
              material="tinted"
              className="w-full bg-blue-600 text-white"
              onClick={() => onOneClickSafeColor(safeCandidate)}
            >
              一键安全色 ({safeCandidate})
            </GlassButton>
          </GlassPopoverContent>
        </GlassPopover>

        {/* Spacing Popover: lineHeight [1.0,2.5], letterSpacing [-4,20], padding [0,64] */}
        <GlassPopover
          from="top"
          open={openPopover === 'spacing'}
          onOpenChange={(isOpen) => setOpenPopover(isOpen ? 'spacing' : null)}
        >
          <GlassPopoverTrigger className="w-12 !px-0" aria-label="行高、字距与内边距设置">
            <HugeiconsIcon icon={SlidersHorizontalIcon} />
          </GlassPopoverTrigger>
          <GlassPopoverContent side="bottom" over="edge" className="w-72 z-50">
            <GlassPopoverTitle className="text-[14px] font-bold">间距微调 (validate_deck)</GlassPopoverTitle>
            <RangeSlider
              theme="light"
              label="行高 (1.0–2.5)"
              min={1.0}
              max={2.5}
              step={0.05}
              value={currentLineHeight}
              color="#2563eb"
              size="sm"
              onChange={(v) => onPatchOverride({ lineHeight: Number(v.toFixed(2)) }, false)}
            />
            <RangeSlider
              theme="light"
              label="字距 (-4–20px)"
              min={-4}
              max={20}
              step={0.5}
              value={currentLetterSpacing}
              color="#2563eb"
              size="sm"
              onChange={(v) => onPatchOverride({ letterSpacing: Number(v.toFixed(1)) }, false)}
            />
            <RangeSlider
              theme="light"
              label="内边距 (0–64px)"
              min={0}
              max={64}
              step={2}
              value={currentPadding}
              color="#2563eb"
              size="sm"
              onChange={(v) => onPatchOverride({ padding: Math.round(v) }, false)}
            />
          </GlassPopoverContent>
        </GlassPopover>

        {/* Position & Z-Index Popover */}
        <GlassPopover
          from="top"
          open={openPopover === 'position'}
          onOpenChange={(isOpen) => setOpenPopover(isOpen ? 'position' : null)}
        >
          <GlassPopoverTrigger className="w-12 !px-0" aria-label="位移与层级设置">
            <HugeiconsIcon icon={Layers01Icon} />
          </GlassPopoverTrigger>
          <GlassPopoverContent side="bottom" over="edge" className="w-72 z-50">
            <GlassPopoverTitle className="text-[14px] font-bold">位移与层级</GlassPopoverTitle>
            <div className="flex items-center justify-between text-[12px] font-mono bg-black/5 rounded-xl px-3 py-2">
              <span>X: {ovr.offsetX ?? 0}px</span>
              <span>Y: {ovr.offsetY ?? 0}px</span>
              <GlassButton size="sm" material="tinted" className="bg-slate-200 text-slate-900" onClick={onResetOffset}>
                归零
              </GlassButton>
            </div>
            <RangeSlider
              theme="light"
              label="层级 zIndex (0–50)"
              min={0}
              max={50}
              step={1}
              value={currentZIndex}
              color="#2563eb"
              size="sm"
              onChange={(v) => onPatchOverride({ zIndex: Math.round(v) }, false)}
            />
          </GlassPopoverContent>
        </GlassPopover>
      </div>
    </section>
  )
}
