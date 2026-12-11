import { useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  ColorsIcon,
  Delete02Icon,
  PlayIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { StatusTag } from '@/components/ui/StatusTag'
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
} from '@/components/liquid-glass/glass-accordion'
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import {
  GlassPopover,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { findSafeAccentColor } from '@/lib/contrast'
import { LAYOUT_CATALOG, MOTION_CATALOG } from '@/lib/templates'
import {
  DARK_ACCENT_SWATCHES,
  LIGHT_ACCENT_SWATCHES,
  THEME_LIST,
  resolveThemeTokens,
} from '@/lib/themes'
import type {
  ChartType,
  ComposeBlock,
  DeckDocument,
  DeckValidationSummary,
  HarnessStepState,
  LayoutType,
  MotionPreset,
  Slide,
  ThemeStyleId,
} from '@/types/deck'

interface InspectorProps {
  deck: DeckDocument
  slide: Slide
  selectedTarget: string | null
  closePopoversSignal: number
  validation: DeckValidationSummary
  autoContrastGuard: boolean
  onToggleAutoContrast: (val: boolean) => void
  showHoverTips: boolean
  onToggleHoverTips: (val: boolean) => void
  showSafeGrid: boolean
  onToggleSafeGrid: (val: boolean) => void
  onChangeThemeStyle: (style: ThemeStyleId, originEl?: HTMLElement | null) => void
  onChangeAccent: (hex: string) => void
  onChangeMargin: (val: number) => void
  onChangeGlobalScale: (val: number) => void
  onChangeSlideLayout: (layout: LayoutType) => void
  onChangeSlideMotion: (motion: MotionPreset) => void
  onPreviewMotion: () => void
  onAddComposeBlock: (kind: ComposeBlock['type']) => void
  onDeleteComposeBlock: (blockId: string) => void
  onUpdateChartBlock: (blockId: string, updater: (blk: ComposeBlock) => ComposeBlock) => void
  onClearOverrides: () => void
  onOpenJsonGate: () => void
  harnessSteps: HarnessStepState[]
}

export function Inspector({
  deck,
  slide,
  selectedTarget,
  closePopoversSignal,
  validation,
  autoContrastGuard,
  onToggleAutoContrast,
  showHoverTips,
  onToggleHoverTips,
  showSafeGrid,
  onToggleSafeGrid,
  onChangeThemeStyle,
  onChangeAccent,
  onChangeMargin,
  onChangeGlobalScale,
  onChangeSlideLayout,
  onChangeSlideMotion,
  onPreviewMotion,
  onAddComposeBlock,
  onDeleteComposeBlock,
  onUpdateChartBlock,
  onClearOverrides,
  onOpenJsonGate,
  harnessSteps,
}: InspectorProps) {
  const themeAnchorRef = useRef<HTMLDivElement>(null)
  const [accentOpenAt, setAccentOpenAt] = useState<number | null>(null)
  const accentPopOpen = accentOpenAt === closePopoversSignal

  const tokens = resolveThemeTokens(deck.theme)
  const accentSwatches = tokens.isDark ? DARK_ACCENT_SWATCHES : LIGHT_ACCENT_SWATCHES

  const selectedBlock = selectedTarget
    ? [...(slide.blocks || []), ...(slide.rightBlocks || [])].find((b) => b.id === selectedTarget)
    : undefined

  const activeOverrides = selectedTarget
    ? selectedBlock
      ? selectedBlock.styleOverrides
      : slide.styleOverrides?.[selectedTarget]
    : undefined

  const themeOptions = [
    ...THEME_LIST.map((t) => ({
      value: t.id,
      label: <span className="truncate whitespace-nowrap">{t.name}</span>,
    })),
    ...(deck.theme.customTokens
      ? [{ value: 'custom', label: <span className="truncate whitespace-nowrap">自定义 · {deck.theme.customTokens.name}</span> }]
      : []),
  ]

  const layoutOptions = LAYOUT_CATALOG.map((l) => ({
    value: l.id,
    label: <span className="truncate whitespace-nowrap">{l.name.replace(/\s*\([^)]+\)/, '')}</span>,
  }))
  const motionOptions = MOTION_CATALOG.map((m) => ({
    value: m.id,
    label: <span className="truncate whitespace-nowrap">{m.name.replace(/\s*\([^)]+\)/, '')}</span>,
  }))
  const chartTypeOptions = [
    { value: 'bar', label: <span className="whitespace-nowrap">柱状图 (bar)</span> },
    { value: 'horizontal-bar', label: <span className="whitespace-nowrap">横向条形图</span> },
    { value: 'line', label: <span className="whitespace-nowrap">折线图 (line)</span> },
    { value: 'donut', label: <span className="whitespace-nowrap">环形占比图 (donut)</span> },
  ]

  const safeAccent = findSafeAccentColor(tokens.accent, tokens.paper)

  return (
    <aside
      aria-label="右侧检查器与 Harness"
      className="flex flex-col min-h-0 h-full rounded-2xl border border-slate-200/80 bg-white/80 backdrop-blur-md p-3.5 gap-3 shadow-xs overflow-y-auto"
    >
      {/* Inspector Header + Live Gate Badge */}
      <div className="flex items-center justify-between gap-2 shrink-0 pb-2 border-b border-slate-200/70">
        <div className="flex flex-col leading-tight">
          <span className="text-[13px] font-bold text-slate-900">Inspector & Harness</span>
          <span className="text-[11px] text-slate-500 font-mono">
            {validation.errorCount} ERR · {validation.warningCount} WARN
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenJsonGate}
          className="cursor-pointer rounded-full transition-transform hover:scale-[1.03] focus-visible:outline-2"
          title="点击跳转至双层 JSON 与确定性质量门禁"
          aria-label={`全局质量门禁状态 ${validation.status}，点击查看明细`}
        >
          <StatusTag label={validation.status} />
        </button>
      </div>

      {/* Liquid Glass Accordion — 4 structured sections */}
      <GlassAccordion variant="tiles" multiple defaultValue={['theme', 'slide', 'guards']} className="w-full">
        {/* Section A: Deck Theme & Global Accent */}
        <GlassAccordionItem value="theme">
          <GlassAccordionTrigger>视觉体系与全局主色</GlassAccordionTrigger>
          <GlassAccordionContent>
            <div ref={themeAnchorRef} className="flex flex-col gap-3.5 pt-1">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px] text-slate-600 font-medium">
                  <span>视觉体系 (6 套内置)</span>
                  <span className="font-mono text-[11px] text-slate-400">{deck.theme.style}</span>
                </div>
                <GlassSelect
                  label="选择视觉主题"
                  className="w-full"
                  options={themeOptions}
                  value={deck.theme.style}
                  onValueChange={(v) => {
                    if (v) onChangeThemeStyle(v as ThemeStyleId, themeAnchorRef.current)
                  }}
                />
              </div>

              {/* Global Accent Popover (48px trigger) */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px] text-slate-600 font-medium">
                  <span>全局主色 --accent</span>
                  <span
                    className={`font-mono text-[11px] font-bold ${
                      validation.accentOnPaper.pass && validation.inkOnAccent.pass
                        ? 'text-emerald-700'
                        : 'text-rose-600'
                    }`}
                  >
                    WCAG {validation.accentOnPaper.wcag.toFixed(1)}:1 · Lc {validation.accentOnPaper.apca.toFixed(0)}
                  </span>
                </div>

                <GlassPopover
                  from="bottom"
                  open={accentPopOpen}
                  onOpenChange={isOpen => setAccentOpenAt(isOpen ? closePopoversSignal : null)}
                >
                  <GlassPopoverTrigger className="w-full justify-between !px-3.5">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="w-4 h-4 rounded-full border border-black/20 inline-block"
                        style={{ background: tokens.accent }}
                      />
                      <span className="font-mono text-[13px]">{tokens.accent}</span>
                    </span>
                    <HugeiconsIcon icon={ColorsIcon} />
                  </GlassPopoverTrigger>
                  <GlassPopoverContent side="top" over="edge" className="w-76 z-50">
                    <GlassPopoverTitle className="text-[14px] font-bold">
                      全局主色 ({tokens.isDark ? '暗色适配色板' : '浅色适配色板'})
                    </GlassPopoverTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      {accentSwatches.map((sw) => (
                        <button
                          key={sw.hex}
                          type="button"
                          title={`${sw.label} (${sw.hex})`}
                          aria-label={`主色 ${sw.label}`}
                          onClick={() => onChangeAccent(sw.hex)}
                          className="w-7 h-7 rounded-full border-2 border-white shadow-sm cursor-pointer hover:scale-110 transition-transform"
                          style={{ background: sw.hex }}
                        />
                      ))}
                      <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer px-2 py-1 rounded-lg bg-black/5">
                        自选
                        <input
                          type="color"
                          value={tokens.accent}
                          onChange={(e) => onChangeAccent(e.target.value)}
                          className="w-5 h-5 border-0 bg-transparent cursor-pointer"
                        />
                      </label>
                    </div>
                    <div className="text-[11px] font-mono bg-black/5 rounded-xl p-2.5 flex flex-col gap-1">
                      <div>
                        主色/纸底：{validation.accentOnPaper.wcag.toFixed(2)}:1 · Lc{' '}
                        {validation.accentOnPaper.apca.toFixed(1)}
                      </div>
                      <div>
                        反白/主色：{validation.inkOnAccent.wcag.toFixed(2)}:1 · Lc{' '}
                        {validation.inkOnAccent.apca.toFixed(1)}
                      </div>
                    </div>
                    <GlassButton
                      size="md"
                      material="tinted"
                      className="w-full bg-blue-600 text-white"
                      onClick={() => onChangeAccent(safeAccent)}
                    >
                      一键安全主色 ({safeAccent})
                    </GlassButton>
                  </GlassPopoverContent>
                </GlassPopover>
              </div>

              {/* Margin & Global Scale RangeSliders (debounced single Undo transaction!) */}
              <RangeSlider
                theme="light"
                label="画布留白 (px)"
                min={28}
                max={64}
                step={2}
                value={deck.margin}
                color={tokens.accent}
                size="sm"
                onChange={onChangeMargin}
              />
              <RangeSlider
                theme="light"
                label="全局字号缩放 (%)"
                min={88}
                max={115}
                step={1}
                value={deck.globalScale}
                color={tokens.accent}
                size="sm"
                onChange={onChangeGlobalScale}
              />
            </div>
          </GlassAccordionContent>
        </GlassAccordionItem>

        {/* Section B: Current Slide Layout, Motion & Chart / Compose Controls */}
        <GlassAccordionItem value="slide">
          <GlassAccordionTrigger>当前页骨架、动效与图表</GlassAccordionTrigger>
          <GlassAccordionContent>
            <div className="flex flex-col gap-3.5 pt-1">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px] text-slate-600 font-medium">
                  <span>版式骨架 (12 套 v1)</span>
                  <span className="font-mono text-[11px] text-slate-400">{slide.layout}</span>
                </div>
                <GlassSelect
                  label="切换当前页骨架"
                  className="w-full"
                  options={layoutOptions}
                  value={slide.layout}
                  onValueChange={(v) => {
                    if (v) onChangeSlideLayout(v as LayoutType)
                  }}
                />
              </div>

              {/* Motion Select (48px) + Preview Button (48px lg flush-aligned with trigger via items-end!) */}
              <div className="flex items-end gap-2">
                <GlassSelect
                  label="声明式动效 (motion)"
                  className="flex-1 min-w-0"
                  options={motionOptions}
                  value={slide.motion || 'none'}
                  onValueChange={(v) => {
                    if (v) onChangeSlideMotion(v as MotionPreset)
                  }}
                />
                <GlassButton
                  size="lg"
                  material="tinted"
                  className="w-12 !px-0 bg-blue-600 text-white shrink-0"
                  icon={<HugeiconsIcon icon={PlayIcon} />}
                  aria-label="试播本页动效"
                  onClick={onPreviewMotion}
                />
              </div>

              {/* Compose Block Manager */}
              {slide.layout === 'compose' && (
                <div className="flex flex-col gap-2 pt-2 border-t border-slate-200/70">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-slate-700">
                    <span>自由组合页区块 ({(slide.blocks || []).length})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <GlassDropdownMenu>
                      <GlassDropdownMenuTrigger asChild>
                        <GlassButton
                          size="md"
                          material="clear"
                          className="flex-1 text-slate-800"
                          icon={<HugeiconsIcon icon={Add01Icon} />}
                          iconPosition="start"
                        >
                          添加组合块
                        </GlassButton>
                      </GlassDropdownMenuTrigger>
                      <GlassDropdownMenuContent className="z-50">
                        <GlassDropdownMenuItem onSelect={() => onAddComposeBlock('text')}>
                          文字结论块 (text)
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => onAddComposeBlock('chart')}>
                          SVG 数据图表块 (chart)
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => onAddComposeBlock('image')}>
                          视觉图像块 (image)
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => onAddComposeBlock('swimlane')}>
                          协作泳道图块 (swimlane)
                        </GlassDropdownMenuItem>
                      </GlassDropdownMenuContent>
                    </GlassDropdownMenu>

                    <GlassButton
                      size="md"
                      material="tinted"
                      className="w-10 !px-0 bg-rose-50 text-rose-700"
                      icon={<HugeiconsIcon icon={Delete02Icon} />}
                      aria-label="删除当前选中组合块"
                      disabled={!selectedBlock || (slide.blocks || []).length <= 1}
                      onClick={() => selectedBlock && onDeleteComposeBlock(selectedBlock.id)}
                    />
                  </div>
                </div>
              )}

              {/* Chart Block Inspector */}
              {selectedBlock?.type === 'chart' && (
                <div className="flex flex-col gap-3 pt-2 border-t border-slate-200/70">
                  <div className="text-[12px] font-bold text-blue-700">
                    图表块属性 · {selectedBlock.id}
                  </div>
                  <GlassSelect
                    label="图表类型"
                    className="w-full"
                    options={chartTypeOptions}
                    value={selectedBlock.chartType || 'bar'}
                    onValueChange={(v) => {
                      if (v) {
                        onUpdateChartBlock(selectedBlock.id, (b) => ({
                          ...b,
                          chartType: v as ChartType,
                        }))
                      }
                    }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <Switch
                      theme="light"
                      size="sm"
                      label="显示数值标签"
                      checked={selectedBlock.showValues !== false}
                      color={tokens.accent}
                      onChange={(checked) =>
                        onUpdateChartBlock(selectedBlock.id, (b) => ({ ...b, showValues: checked }))
                      }
                    />
                    <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-600">
                      单位
                      <input
                        type="text"
                        value={selectedBlock.unit || ''}
                        onChange={(e) =>
                          onUpdateChartBlock(selectedBlock.id, (b) => ({ ...b, unit: e.target.value }))
                        }
                        className="w-14 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[12px] font-mono"
                      />
                    </label>
                  </div>

                  {/* Lightweight editable data rows */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                      <span>类目与数值（实时重绘 SVG）</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateChartBlock(selectedBlock.id, (b) => {
                            const labels = [...(b.labels || []), `项 ${(b.labels?.length || 0) + 1}`]
                            const series = (b.series || [{ name: '数值', data: [] }]).map((s) => ({
                              ...s,
                              data: [...s.data, 25],
                            }))
                            return { ...b, labels, series }
                          })
                        }
                        className="text-blue-600 hover:underline cursor-pointer"
                      >
                        + 添加行
                      </button>
                    </div>
                    {selectedBlock.labels?.map((label, rowIndex) => ({
                      label, rowIndex, fieldId: `${selectedBlock.id}-category-${rowIndex}`,
                    })).map(({ label: lbl, rowIndex: rowIdx, fieldId }) => (
                      <div key={fieldId} className="grid grid-cols-[1fr_72px] gap-1.5">
                        <input
                          type="text"
                          aria-label={`图表类目 ${rowIdx + 1}`}
                          value={lbl}
                          onChange={(e) =>
                            onUpdateChartBlock(selectedBlock.id, (b) => {
                              const nextLabels = [...(b.labels || [])]
                              nextLabels[rowIdx] = e.target.value
                              return { ...b, labels: nextLabels }
                            })
                          }
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[12px]"
                        />
                        <input
                          type="number"
                          aria-label={`图表数值 ${rowIdx + 1}`}
                          value={selectedBlock.series?.[0]?.data?.[rowIdx] ?? 0}
                          onChange={(e) => {
                            const val = Number(e.target.value)
                            onUpdateChartBlock(selectedBlock.id, (b) => {
                              const series = (b.series || [{ name: '数值', data: [] }]).map((s, si) => {
                                if (si !== 0) return s
                                const data = [...s.data]
                                data[rowIdx] = Number.isNaN(val) ? 0 : val
                                return { ...s, data }
                              })
                              return { ...b, series }
                            })
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[12px] font-mono text-right"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </GlassAccordionContent>
        </GlassAccordionItem>

        {/* Section C: Real Guardrail & Helper Switches */}
        <GlassAccordionItem value="guards">
          <GlassAccordionTrigger>护栏与画布辅助开关</GlassAccordionTrigger>
          <GlassAccordionContent>
            <div className="flex flex-col gap-3 pt-1">
              <Switch
                theme="light"
                size="sm"
                label="自动对比度保护"
                description="低于 WCAG 4.5 / APCA 60 自动校准"
                checked={autoContrastGuard}
                color="#2563eb"
                onChange={onToggleAutoContrast}
              />
              <Switch
                theme="light"
                size="sm"
                label="悬浮提示预览"
                description="在流程/矩阵/环形页显示 hoverTips"
                checked={showHoverTips}
                color="#2563eb"
                onChange={onToggleHoverTips}
              />
              <Switch
                theme="light"
                size="sm"
                label="安全网格辅助线"
                description="在 16:9 舞台叠加 64px 对齐参考线"
                checked={showSafeGrid}
                color="#2563eb"
                onChange={onToggleSafeGrid}
              />
            </div>
          </GlassAccordionContent>
        </GlassAccordionItem>

        {/* Section D: DSH Harness Pipeline & styleOverrides JSON */}
        <GlassAccordionItem value="harness">
          <GlassAccordionTrigger>Harness 流水线与局部覆盖</GlassAccordionTrigger>
          <GlassAccordionContent>
            <div className="flex flex-col gap-3 pt-1">
              <div className="flex flex-col gap-1.5">
                {harnessSteps.map((st) => (
                  <div
                    key={st.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-100/80 px-2.5 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800">{st.label}</div>
                      <div className="font-mono text-[10px] text-slate-500 truncate">{st.script}</div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
                        st.status === 'error'
                          ? 'bg-rose-100 text-rose-700'
                          : st.status === 'warn'
                            ? 'bg-amber-100 text-amber-800'
                            : st.status === 'running'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {st.status.toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-200/70">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">
                    styleOverrides ({selectedTarget || '未选中'})
                  </span>
                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-slate-200 text-slate-800"
                    icon={<HugeiconsIcon icon={RefreshIcon} />}
                    disabled={!activeOverrides || Object.keys(activeOverrides).length === 0}
                    onClick={onClearOverrides}
                  >
                    清除覆盖
                  </GlassButton>
                </div>
                <pre className="rounded-xl bg-slate-900 text-slate-100 p-2.5 text-[10.5px] font-mono overflow-x-auto max-h-36">
                  {JSON.stringify(activeOverrides || {}, null, 2)}
                </pre>
              </div>
            </div>
          </GlassAccordionContent>
        </GlassAccordionItem>
      </GlassAccordion>
    </aside>
  )
}
