import { useMemo } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  ChartColumnIcon,
  Download01Icon,
  File01Icon,
  FullScreenIcon,
  LayoutGridIcon,
  Note01Icon,
  Redo02Icon,
  SidebarLeft01Icon,
  SidebarRight01Icon,
  SparklesIcon,
  Undo02Icon,
} from '@hugeicons/core-free-icons'
import {
  GlassActionButton,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassTabs,
} from '@/components/liquid-glass'
import { GlassSearch, type GlassSearchLayer } from '@/components/liquid-glass/glass-search'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { StatusTag } from '@/components/ui/StatusTag'
import type { DeckDocument, DeckValidationSummary, WorkspaceView } from '@/types/deck'

interface TopbarProps {
  deck: DeckDocument
  view: WorkspaceView
  onViewChange: (v: WorkspaceView) => void
  dirty: boolean
  saveLabel: string
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onOpenLaunchpad: () => void
  onOpenExport: () => void
  onOpenOverview: () => void
  onOpenPresent: () => void
  validation: DeckValidationSummary
  onSearchQueryChange: (q: string) => void
  onJumpToSlide: (slideIndex: number, targetKey?: string | null) => void
  onToggleLeftDrawer: () => void
  onToggleRightDrawer: () => void
  exportResetKey: number
}

export function Topbar({
  deck,
  view,
  onViewChange,
  dirty,
  saveLabel,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenLaunchpad,
  onOpenExport,
  onOpenOverview,
  onOpenPresent,
  validation,
  onSearchQueryChange,
  onJumpToSlide,
  onToggleLeftDrawer,
  onToggleRightDrawer,
  exportResetKey,
}: TopbarProps) {
  // Multi-layer search: Titles / Body / Speaker Notes / Charts
  const searchLayers: GlassSearchLayer[] = useMemo(() => {
    const titleItems = deck.slides.map((s, idx) => ({
      value: `title:${idx}`,
      label: `P${idx + 1} · ${s.title}`,
      description: `${s.layout} · ${s.kicker}`,
      keywords: [s.kicker, s.layout, s.subtitle || ''],
    }))

    const bodyItems = deck.slides.map((s, idx) => {
      const bodySnippet =
        s.subtitle ||
        (s.cards || []).map((c) => `${c.title} ${c.desc}`).join(' ') ||
        (s.blocks || []).map((b) => `${b.title} ${b.text || ''}`).join(' ') ||
        (s.quadrants || []).map((q) => `${q.title} ${q.items.join(' ')}`).join(' ') ||
        (s.steps || []).map((st) => `${st.code} ${st.desc}`).join(' ') ||
        (s.rows || []).map((r) => `${r.metric} ${r.values.join(' ')}`).join(' ') ||
        (s.phases || []).map((p) => `${p.name} ${p.tags.join(' ')}`).join(' ') ||
        s.verdict ||
        s.banner ||
        ''
      return {
        value: `body:${idx}`,
        label: `P${idx + 1} 正文 · ${s.title}`,
        description: bodySnippet.slice(0, 60) || '页面正文内容',
        keywords: [bodySnippet, s.title],
      }
    })

    const noteItems = deck.slides.map((s, idx) => {
      const talkText = (s.speakerNotes?.talk || []).join(' ')
      return {
        value: `notes:${idx}`,
        label: `P${idx + 1} 备注 · ${s.speakerNotes?.purpose || s.title}`,
        description: `${talkText} ${s.speakerNotes?.transition || ''}`.slice(0, 64),
        keywords: [s.speakerNotes?.purpose || '', talkText, s.speakerNotes?.transition || ''],
      }
    })

    const chartItems = deck.slides.flatMap((s, idx) =>
      (s.blocks || [])
        .filter((b) => b.type === 'chart')
        .map((b) => ({
          value: `chart:${idx}:${b.id}`,
          label: `P${idx + 1} 图表 · ${b.title}`,
          description: `${b.chartType || 'bar'} · ${(b.labels || []).join(' / ')}`,
          keywords: [b.chartType || '', ...(b.labels || []), b.title],
        })),
    )

    return [
      { value: 'titles', label: '标题', icon: <HugeiconsIcon icon={SparklesIcon} />, items: titleItems },
      { value: 'body', label: '正文', icon: <HugeiconsIcon icon={File01Icon} />, items: bodyItems },
      { value: 'notes', label: '备注', icon: <HugeiconsIcon icon={Note01Icon} />, items: noteItems },
      { value: 'charts', label: '图表', icon: <HugeiconsIcon icon={ChartColumnIcon} />, items: chartItems },
    ]
  }, [deck.slides])

  const hasIssues = validation.errorCount > 0 || validation.warningCount > 0

  return (
    <header
      className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 bg-white/75 backdrop-blur-md shrink-0 z-30 min-w-0"
      data-workbench-toolbar=""
    >
      {/* Left: Brand + v1 Badge + Save Status + Launchpad Trigger (NO fake macOS traffic dots!) */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <div className="flex lg:hidden">
          <GlassButton
            size="lg"
            material="tinted"
            className="w-12 !px-0 bg-slate-100/90 text-slate-800"
            icon={<HugeiconsIcon icon={SidebarLeft01Icon} />}
            aria-label="切换页面胶片栏"
            onClick={onToggleLeftDrawer}
          />
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo className="w-9 h-9" />
          <div className="hidden xl:flex flex-col min-w-0 leading-tight">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="text-[13px] font-bold text-slate-900 truncate max-w-[168px]"
                title={deck.deckTitle}
              >
                {deck.deckTitle}
              </span>
              <StatusTag label="v1" tone="version" />
            </div>
            <span className="text-[11px] font-medium text-slate-500 truncate">
              {saveLabel}
            </span>
          </div>
          <div className="hidden lg:flex xl:hidden items-center gap-1.5 min-w-0">
            <span
              className="text-[13px] font-bold text-slate-900 truncate max-w-[116px]"
              title={`${deck.deckTitle} (${dirty ? '有未导出修改' : '已本地暂存'})`}
            >
              {deck.deckTitle}
            </span>
            <StatusTag label="v1" tone="version" className="hidden sm:inline-flex" />
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${dirty ? 'bg-amber-500' : 'bg-emerald-500'}`}
              title={saveLabel}
            />
          </div>
        </div>

        {/* All controls in a GlassSearch row use size="lg" (48px) per docs/layout.md */}
        <GlassButton
          size="lg"
          material="clear"
          className="text-slate-800 shrink-0 whitespace-nowrap"
          icon={<HugeiconsIcon icon={Add01Icon} />}
          iconPosition="start"
          onClick={onOpenLaunchpad}
        >
          <span className="hidden sm:inline">新建 / 导入</span>
        </GlassButton>
      </div>

      {/* Center: Primary View Lens Tabs (48px lg) */}
      <div className="shrink-0">
        <GlassTabs
          size="lg"
          aria-label="主视图切换"
          value={view}
          onValueChange={onViewChange}
          options={[
            { value: 'canvas', label: '画布' },
            { value: 'json', label: '双层 JSON' },
            { value: 'presenter', label: '演讲者' },
          ]}
        />
      </div>

      {/* Right: Multi-layer GlassSearch + Edit/Preview GlassButtonGroup + Single GlassActionButton CTA */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden lg:block">
          <GlassSearch
            layers={searchLayers}
            label="全局检索页面与备注"
            placeholder="搜索页面 / 备注…"
            material="clear"
            layersAfter={500}
            className="w-36 xl:w-40"
            empty="未找到匹配的页面、备注或图表"
            onQueryChange={onSearchQueryChange}
            onAction={(item) => {
              const parts = item.value.split(':')
              const slideIdx = Number(parts[1])
              const targetKey = parts[2] || null
              if (!Number.isNaN(slideIdx)) {
                onJumpToSlide(slideIdx, targetKey)
                if (parts[0] === 'notes') onViewChange('presenter')
                else if (view !== 'canvas') onViewChange('canvas')
              }
            }}
          />
        </div>

        <GlassButtonGroup size="lg" aria-label="撤销重做与放映预览">
          <GlassButtonGroupItem
            aria-label="撤销 (Cmd+Z)"
            disabled={!canUndo}
            onClick={onUndo}
          >
            <HugeiconsIcon icon={Undo02Icon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            aria-label="重做 (Cmd+Shift+Z)"
            disabled={!canRedo}
            onClick={onRedo}
          >
            <HugeiconsIcon icon={Redo02Icon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem aria-label="页面总览网格 (Esc)" onClick={onOpenOverview}>
            <HugeiconsIcon icon={LayoutGridIcon} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem aria-label="全屏放映预览 (F)" onClick={onOpenPresent}>
            <HugeiconsIcon icon={FullScreenIcon} />
          </GlassButtonGroupItem>
        </GlassButtonGroup>

        {/* ONLY GlassActionButton on the entire screen: primary CTA Export Delivery */}
        <div className="relative flex items-center">
          <GlassActionButton
            size="lg"
            material="tinted"
            className="bg-blue-600 text-white whitespace-nowrap"
            aria-label="导出交付"
            icon={<HugeiconsIcon icon={Download01Icon} />}
            pendingLabel="检查门禁…"
            successLabel="交付面板"
            resetAfter={900}
            resetKey={exportResetKey}
            onAction={async () => {
              onOpenExport()
            }}
          >
            导出交付
          </GlassActionButton>
          {hasIssues && (
            <span
              className={`pointer-events-none absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center shadow-sm ${
                validation.errorCount > 0 ? 'bg-rose-600' : 'bg-amber-500'
              }`}
              title={`${validation.errorCount} 个错误 · ${validation.warningCount} 个提醒`}
            >
              {validation.errorCount > 0 ? validation.errorCount : validation.warningCount}
            </span>
          )}
        </div>

        <div className="flex lg:hidden">
          <GlassButton
            size="lg"
            material="tinted"
            className="w-12 !px-0 bg-slate-100/90 text-slate-800"
            icon={<HugeiconsIcon icon={SidebarRight01Icon} />}
            aria-label="切换右侧检查器"
            onClick={onToggleRightDrawer}
          />
        </div>
      </div>
    </header>
  )
}
