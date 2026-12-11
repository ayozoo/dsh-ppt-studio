import type React from 'react'
import { withItemKeys } from '@/lib/item-keys'
import { useEffect, useMemo, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Add01Icon,
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  CheckmarkCircle01Icon,
  Delete02Icon,
  Download01Icon,
  SparklesIcon,
  Upload01Icon,
} from '@hugeicons/core-free-icons'
import {
  GlassButton,
  GlassCard,
} from '@/components/liquid-glass'
import { StatusTag } from '@/components/ui/StatusTag'
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { evaluateContrast } from '@/lib/contrast'
import {
  materializeDeckFromOutline,
  nextUniqueId,
} from '@/lib/launchpadEngine'
import {
  HTML_STYLE_PRESETS,
  LAUNCHPAD_WISH_PRESETS,
  LAYOUT_CATALOG,
  MOTION_CATALOG,
  SAMPLE_MARKDOWN,
} from '@/lib/templates'
import { BUILTIN_THEMES, THEME_LIST } from '@/lib/themes'
import { studio } from '@/api/studio'
import { toEditor } from '@/store/workbench'
import type { BootstrapResponseSchema } from '@dsh-ppt-studio/contracts'
import type {
  BuiltinStyleId,
  CustomThemeTokens,
  DeckDocument,
  LayoutType,
  MotionPreset,
  OutlineDraftItem,
  PptxMasterBinding,
  ThemeStyleId,
} from '@/types/deck'

export type LaunchpadTab = 'wish' | 'markdown' | 'pptx' | 'html' | 'gallery'

interface LaunchpadDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialTab?: LaunchpadTab
  currentDeck: DeckDocument
  dirty: boolean
  boundMaster: PptxMasterBinding | null
  onBindMaster: (master: PptxMasterBinding, applyTheme?: boolean) => void
  onUploadMaster: (file: File) => Promise<PptxMasterBinding>
  gallery: NonNullable<ReturnType<typeof BootstrapResponseSchema.parse>['gallery']>['starterTemplates']
  onApplyStyleOnly: (style: ThemeStyleId, accent: string, customTokens?: CustomThemeTokens) => void
  onReplaceDeck: (nextDeck: DeckDocument, originEl?: HTMLElement | null) => Promise<void>
  onExportJsonFirst: () => Promise<void>
  externalMarkdownSeed?: string | null
  externalHtmlSeed?: string | null
}

function outlineFrom(deck: DeckDocument): OutlineDraftItem[] {
  return deck.slides.map(slide => ({
    id: slide.id, title: slide.title, layout: slide.layout, motion: slide.motion ?? 'none',
    kicker: slide.kicker ?? '', summary: slide.subtitle ?? slide.speakerNotes.purpose,
    bullets: slide.speakerNotes.talk, speakerNoteSeed: slide.speakerNotes.purpose,
    estimatedChars: slide.title.length + (slide.subtitle?.length ?? 0),
  }))
}

function applyOutline(source: DeckDocument, outline: OutlineDraftItem[]): DeckDocument {
  const generated = materializeDeckFromOutline(source.deckTitle, outline, source.theme.style, source.theme.accent, source.theme.customTokens)
  return {
    ...source,
    slides: outline.map((item, index) => {
      const original = source.slides.find(slide => slide.id === item.id)
      const slide = original?.layout === item.layout ? original : generated.slides[index]
      const additions = item.gapData?.map(gap => `${gap.label}：${gap.value.trim() || '[待补充]'}`) ?? []
      return {
        ...slide, id: item.id, title: item.title, motion: item.motion,
        speakerNotes: { ...slide.speakerNotes, talk: [...slide.speakerNotes.talk, ...additions] },
      }
    }),
  }
}

export function LaunchpadDialog({
  open,
  onOpenChange,
  initialTab = 'wish',
  currentDeck,
  dirty,
  boundMaster,
  onBindMaster,
  onUploadMaster,
  gallery,
  onApplyStyleOnly,
  onReplaceDeck,
  onExportJsonFirst,
  externalMarkdownSeed,
  externalHtmlSeed,
}: LaunchpadDialogProps) {
  const [tab, setTab] = useState<LaunchpadTab>(initialTab)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [pendingDeck, setPendingDeck] = useState<DeckDocument | null>(null)
  const triggerOriginRef = useRef<HTMLDivElement>(null)

  // Sync initial tab when reopened
  const prevOpenRef = useRef(open)
  if (open && !prevOpenRef.current) {
    if (tab !== initialTab) setTab(initialTab)
    setInlineError(null)
    setPendingDeck(null)
  }
  prevOpenRef.current = open

  // Tab 1: Wish state
  const [wishPrompt, setWishPrompt] = useState(LAUNCHPAD_WISH_PRESETS[0].prompt)
  const [wishAudience, setWishAudience] = useState('高管决策')
  const [wishPages, setWishPages] = useState(4)
  const [wishTheme, setWishTheme] = useState<ThemeStyleId>('swiss')
  const [wishOutline, setWishOutline] = useState<OutlineDraftItem[]>([])
  const [wishSource, setWishSource] = useState<DeckDocument | null>(null)
  const [mdText, setMdText] = useState(externalMarkdownSeed || SAMPLE_MARKDOWN)
  const [mdSplit, setMdSplit] = useState<'h2' | 'hr'>('h2')
  const [sinkLongBody, setSinkLongBody] = useState(true)
  const [mdOutline, setMdOutline] = useState<OutlineDraftItem[]>([])
  const [mdSource, setMdSource] = useState<DeckDocument | null>(null)
  const [selectedPptxId, setSelectedPptxId] = useState<string>(boundMaster?.id || '')
  const [uploadedPptx, setUploadedPptx] = useState<PptxMasterBinding | null>(boundMaster)
  const [htmlCode, setHtmlCode] = useState(externalHtmlSeed || HTML_STYLE_PRESETS[0].code)
  const [htmlName, setHtmlName] = useState(HTML_STYLE_PRESETS[0].label)
  const [extractedHtmlTokens, setExtractedHtmlTokens] = useState<CustomThemeTokens>({...BUILTIN_THEMES.swiss, accent:BUILTIN_THEMES.swiss.defaultAccent})
  const [htmlReady,setHtmlReady] = useState(false)
  const [busy,setBusy] = useState(false)
  const activeOutline = tab === 'markdown' ? mdOutline : wishOutline
  const setActiveOutline = tab === 'markdown' ? setMdOutline : setWishOutline
  const activePptxMaster = uploadedPptx?.id === selectedPptxId ? uploadedPptx : boundMaster
  const htmlContrast = useMemo(() => evaluateContrast(extractedHtmlTokens.accent, extractedHtmlTokens.paper), [extractedHtmlTokens])
  const showError = (error: unknown) => setInlineError(error instanceof Error ? error.message : '工作台请求失败')

  useEffect(() => {
    if (externalMarkdownSeed) setMdText(externalMarkdownSeed)
  }, [externalMarkdownSeed])
  useEffect(() => {
    if (externalHtmlSeed) setHtmlCode(externalHtmlSeed)
  }, [externalHtmlSeed])
  useEffect(() => {
    setHtmlReady(false)
    if (!open || tab !== 'html' || !htmlCode.trim()) return
    let active = true
    const debounce = window.setTimeout(() => {
      void studio.analyzeHtml(htmlCode, /\.css$/i.test(htmlName) ? 'css' : 'html').then(result => {
        if (!active) return
        const theme = result.theme
        setExtractedHtmlTokens({
          ...BUILTIN_THEMES[theme.recommended_style], name: htmlName,
          paper: theme.detected_paper, accent: theme.recommended_accent_safe,
        })
        setHtmlReady(true)
      }).catch((error: unknown) => { if (active) setInlineError(error instanceof Error ? error.message : '无法解析 HTML') })
    }, 240)
    return () => { active = false; clearTimeout(debounce) }
  }, [htmlCode, htmlName, open, tab])

  const refreshWishOutline = async (promptVal = wishPrompt, aud = wishAudience, pages = wishPages) => {
    setInlineError(null)
    if (!promptVal.trim()) { setInlineError('请先输入需求，再生成大纲。'); return }
    setBusy(true)
    try {
      const result = await studio.wish({ prompt: promptVal, audience: aud, targetSlides: pages,
        style: wishTheme === 'custom' ? undefined : wishTheme })
      const draft = toEditor(result.deck)
      const outline = outlineFrom(draft)
      const gapSlide = outline.find(item => item.title.includes('待补')) ?? outline.at(-1)
      if (gapSlide) gapSlide.gapData = result.gapData.map((item, index) => ({
        id: `${item.field}-${index}`, label: item.question, placeholder: '补充真实数据', value: '', usePlaceholder: false,
      }))
      setWishSource(draft)
      setWishOutline(outline)
    } catch (error) { showError(error) }
    finally { setBusy(false) }
  }

  const refreshMdOutline = async (text = mdText, split = mdSplit, sink = sinkLongBody) => {
    setInlineError(null)
    if (!text.trim()) { setMdOutline([]); setInlineError('Markdown 源稿为空。'); return }
    setBusy(true)
    try {
      const draft = toEditor((await studio.markdown(text, split, sink)).deck)
      setMdSource(draft)
      setMdOutline(outlineFrom(draft))
    } catch (error) { showError(error) }
    finally { setBusy(false) }
  }

  const requestDeckLoad = (nextDeck: DeckDocument) => {
    setInlineError(null)
    if (dirty) {
      setPendingDeck(nextDeck)
    } else {
      void onReplaceDeck(nextDeck, triggerOriginRef.current).then(() => onOpenChange(false)).catch(showError)
    }
  }

  const handleConfirmOutlineLoad = () => {
    setInlineError(null)
    if (tab === 'wish') {
      if (!wishPrompt.trim()) {
        setInlineError('需求描述不能为空，请填写汇报主题后再载入画布。')
        return
      }
      if (!wishOutline.length) {
        setInlineError('大纲至少需要保留 1 页。')
        return
      }
      // Check unresolved mandatory gap data!
      const unresolvedGap = wishOutline.find((item) =>
        (item.gapData || []).some((g) => !g.value.trim() && !g.usePlaceholder),
      )
      if (unresolvedGap) {
        setInlineError(
          `「${unresolvedGap.title}」存在待补真实数据：请内联填写真实口径，或勾选「暂以 [待补充] 占位载入」（绝不静默编造数字）。`,
        )
        return
      }
      if (wishSource) requestDeckLoad(applyOutline(wishSource, wishOutline))
    } else if (tab === 'markdown') {
      if (!mdText.trim()) { setInlineError('Markdown 源稿不能为空。'); return }
      if (mdSource && mdOutline.length) requestDeckLoad(applyOutline(mdSource, mdOutline))
      else void refreshMdOutline()
    }
  }

  const updateOutlineItem = (id: string, patch: Partial<OutlineDraftItem>) => {
    setActiveOutline((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }

  const moveOutlineItem = (idx: number, dir: -1 | 1) => {
    setActiveOutline((prev) => {
      const target = idx + dir
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(idx, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  const addOutlineItem = () => {
    setActiveOutline((prev) => [
      ...prev,
      {
        id: nextUniqueId('outline'),
        title: `新增第 ${prev.length + 1} 页核心结论`,
        layout: 'cards-grid',
        motion: 'stagger',
        kicker: `${String(prev.length + 1).padStart(2, '0')} · NEW SLIDE`,
        summary: '结构化要点拆解',
        bullets: ['核心要点 1', '核心要点 2', '核心要点 3'],
        speakerNoteSeed: '补充本页核心论据与决策依据。',
        estimatedChars: 48,
      },
    ])
  }

  const deleteOutlineItem = (id: string) => {
    setActiveOutline((prev) => (prev.length > 1 ? prev.filter((it) => it.id !== id) : prev))
  }

  const handlePptxUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    void onUploadMaster(file).then((master) => {
      setUploadedPptx(master)
      setSelectedPptxId(master.id)
      setInlineError(null)
    }).catch(showError)
  }

  const handleMdUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      setMdText(text)
      refreshMdOutline(text, mdSplit, sinkLongBody)
    }
    reader.readAsText(file)
  }

  const handleHtmlUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '')
      setHtmlCode(text)
      setHtmlName(file.name)
      setInlineError(null)
    }
    reader.readAsText(file)
  }

  const renderEditableOutlinePane = () => (
    <div className="flex flex-col min-h-0 h-full rounded-2xl border border-slate-200/90 bg-white p-3.5 gap-2.5 shadow-xs">
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div>
          <div className="text-[13px] font-bold text-slate-900">
            强制大纲审批闸门 ({activeOutline.length} 页)
          </div>
          <div className="text-[11px] text-slate-500">
            可就地改标题、切 12 套骨架与动效、补全缺口数据后再载入画布
          </div>
        </div>
        <GlassButton
          size="sm"
          material="tinted"
          className="bg-slate-100 text-slate-800 shrink-0"
          icon={<HugeiconsIcon icon={Add01Icon} />}
          iconPosition="start"
          onClick={addOutlineItem}
        >
          加页
        </GlassButton>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 pr-1 max-h-[410px]">
        {activeOutline.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-[12px] text-slate-500">
            暂无解析大纲，请在左侧输入内容后点击刷新大纲。
          </div>
        ) : (
          activeOutline.map((item, idx) => {
            const charColor =
              item.estimatedChars > 160
                ? 'bg-rose-100 text-rose-700 border-rose-200'
                : item.estimatedChars > 110
                  ? 'bg-amber-100 text-amber-800 border-amber-200'
                  : 'bg-emerald-100 text-emerald-700 border-emerald-200'
            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 flex flex-col gap-2"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 shrink-0">
                    P{idx + 1}
                  </span>
                  <input
                    type="text"
                    aria-label={`第 ${idx + 1} 页大纲标题`}
                    value={item.title}
                    onChange={(e) => updateOutlineItem(item.id, { title: e.target.value })}
                    className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[13px] font-semibold text-slate-900"
                  />
                  <span
                    className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold shrink-0 ${charColor}`}
                    title="预计屏幕可见字数（≤110 绿 / 111–160 橙 / >160 红）"
                  >
                    {item.estimatedChars}字
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      aria-label="上移大纲页"
                      disabled={idx === 0}
                      onClick={() => moveOutlineItem(idx, -1)}
                      className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                    >
                      <HugeiconsIcon icon={ArrowUp01Icon} size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label="下移大纲页"
                      disabled={idx === activeOutline.length - 1}
                      onClick={() => moveOutlineItem(idx, 1)}
                      className="p-1 rounded hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                    >
                      <HugeiconsIcon icon={ArrowDown01Icon} size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label="删除大纲页"
                      disabled={activeOutline.length <= 1}
                      onClick={() => deleteOutlineItem(item.id)}
                      className="p-1 rounded text-rose-600 hover:bg-rose-100 disabled:opacity-30 cursor-pointer"
                    >
                      <HugeiconsIcon icon={Delete02Icon} size={14} />
                    </button>
                  </div>
                </div>

                {/* Layout + Motion selectors */}
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label={`第 ${idx + 1} 页版式骨架`}
                    value={item.layout}
                    onChange={(e) => updateOutlineItem(item.id, { layout: e.target.value as LayoutType })}
                    className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11.5px] text-slate-700"
                  >
                    {LAYOUT_CATALOG.map((l) => (
                      <option key={l.id} value={l.id}>
                        骨架: {l.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`第 ${idx + 1} 页声明式动效`}
                    value={item.motion}
                    onChange={(e) => updateOutlineItem(item.id, { motion: e.target.value as MotionPreset })}
                    className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11.5px] text-slate-700"
                  >
                    {MOTION_CATALOG.map((m) => (
                      <option key={m.id} value={m.id}>
                        动效: {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Mandatory Gap Data Highlight */}
                {item.gapData && item.gapData.length > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-2.5 flex flex-col gap-2">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-900">
                      <HugeiconsIcon icon={Alert02Icon} size={14} />
                      <span>待补真实业务数据（绝不静默编造数字）</span>
                    </div>
                    {item.gapData.map((gap) => (
                      <div key={gap.id} className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-amber-900 shrink-0">
                            {gap.label}:
                          </span>
                          <input
                            type="text"
                            placeholder={gap.placeholder}
                            value={gap.value}
                            disabled={gap.usePlaceholder}
                            onChange={(e) => {
                              const val = e.target.value
                              updateOutlineItem(item.id, {
                                gapData: (item.gapData || []).map((g) =>
                                  g.id === gap.id ? { ...g, value: val } : g,
                                ),
                              })
                            }}
                            className="flex-1 min-w-0 px-2 py-1 rounded-md border border-amber-300 bg-white text-[11.5px] disabled:opacity-50"
                          />
                        </div>
                        <Checkbox
                          theme="light"
                          size="sm"
                          label="暂以 [待补充] 占位载入"
                          checked={gap.usePlaceholder}
                          color="#d97706"
                          onChange={(checked) => {
                            updateOutlineItem(item.id, {
                              gapData: (item.gapData || []).map((g) =>
                                g.id === gap.id ? { ...g, usePlaceholder: checked } : g,
                              ),
                            })
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent
        aria-hidden={!open}
        dim={0.35}
        tint={0.96}
        blur={24}
        className="studio-dialog-solid !max-w-[1040px] !w-[94vw] max-h-[90vh] overflow-y-auto p-6 bg-white/95"
      >
        <div ref={triggerOriginRef} className="studio-dialog-body flex flex-col gap-4">
          {/* Dialog Header */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <GlassDialogTitle className="text-[20px] font-bold">
                新建 / 导入启动台（Launchpad）
              </GlassDialogTitle>
              <GlassDialogDescription className="text-[13px] opacity-75 mt-0.5">
                四合一输入引擎 + 行业样板画廊 · 对齐 html-ppt-studio v1 双层契约与强制大纲审批闸门
              </GlassDialogDescription>
            </div>
            <GlassButton
              size="md"
              material="tinted"
              className="w-10 !px-0 bg-slate-100 text-slate-700"
              icon={<HugeiconsIcon icon={Cancel01Icon} />}
              aria-label="关闭启动台"
              onClick={() => onOpenChange(false)}
            />
          </div>

          {/* 5-Tab Solid Pill Switcher (opaque inside modal so underlying workbench never bleeds through) */}
          <div className="overflow-x-auto pb-0.5">
            <div
              role="tablist"
              aria-label="启动台输入入口"
              className="inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-slate-100/95 p-1 shadow-2xs"
            >
              {(
                [
                  { value: 'wish', label: '✦ 许愿式生成' },
                  { value: 'markdown', label: 'Markdown 转 PPT' },
                  { value: 'pptx', label: 'PPTX 母版拆解' },
                  { value: 'html', label: 'HTML 风格提取' },
                  { value: 'gallery', label: '行业样板画廊' },
                ] as const
              ).map((item) => {
                const active = tab === item.value
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTab(item.value)
                      setInlineError(null)
                      setPendingDeck(null)
                    }}
                    className={`h-9 px-4 rounded-full text-[13px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Inline Error Banner (Validate-before-close!) */}
          {inlineError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-800"
            >
              <HugeiconsIcon icon={Alert02Icon} />
              <span>{inlineError}</span>
            </div>
          )}

          {/* Overwrite Protection Confirmation Banner (AC-06) */}
          {pendingDeck && (
            <div
              role="alertdialog"
              aria-label="覆盖画布防丢确认"
              className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 flex flex-col gap-3 shadow-sm"
            >
              <div className="flex items-center gap-2 text-[14px] font-bold text-amber-950">
                <HugeiconsIcon icon={Alert02Icon} />
                <span>
                  当前画布有未导出修改，载入「{pendingDeck.deckTitle}」将替换现有{' '}
                  {currentDeck.slides.length} 页内容
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-blue-600 text-white"
                  icon={<HugeiconsIcon icon={Download01Icon} />}
                  iconPosition="start"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true)
                    void onExportJsonFirst().then(() => onReplaceDeck(pendingDeck, triggerOriginRef.current)).then(() => {
                      setPendingDeck(null)
                      onOpenChange(false)
                    }).catch(showError).finally(() => setBusy(false))
                  }}
                >
                  先导出当前 JSON 再替换
                </GlassButton>
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-amber-600 text-white"
                  disabled={busy}
                  onClick={() => {
                    void onReplaceDeck(pendingDeck, triggerOriginRef.current).then(() => {
                      setPendingDeck(null)
                      onOpenChange(false)
                    }).catch(showError)
                  }}
                >
                  直接替换（可 ⌘Z 撤销）
                </GlassButton>
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-white text-slate-800"
                  disabled={busy}
                  onClick={() => setPendingDeck(null)}
                >
                  取消
                </GlassButton>
              </div>
            </div>
          )}

          {/* Tab 1: Natural Language Wish */}
          {tab === 'wish' && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-4 min-h-0">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                <div className="flex flex-wrap gap-1.5">
                  {LAUNCHPAD_WISH_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setWishPrompt(p.prompt)
                        setWishAudience(p.audience)
                        setWishPages(p.pages)
                        void refreshWishOutline(p.prompt, p.audience, p.pages)
                        setInlineError(null)
                      }}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 border border-slate-200 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-slate-700">
                  <span>自然语言汇报需求</span>
                  <textarea
                    rows={4}
                    value={wishPrompt}
                    onChange={(e) => setWishPrompt(e.target.value)}
                    placeholder="描述主题、核心结论、目标受众与关键指标…"
                    className="w-full rounded-xl border border-slate-200 bg-white p-3 text-[13px] text-slate-900 resize-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-slate-700">
                    <span>汇报受众</span>
                    <select
                      aria-label="汇报受众"
                      value={wishAudience}
                      onChange={(e) => setWishAudience(e.target.value)}
                      className="h-11 w-full rounded-full border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-900 shadow-2xs transition-colors hover:border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                    >
                      <option value="高管决策">高管决策</option>
                      <option value="技术评审">技术评审</option>
                      <option value="客户宣讲">客户宣讲</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1.5 text-[12px] font-semibold text-slate-700">
                    <span>目标视觉体系</span>
                    <select
                      aria-label="目标视觉体系"
                      value={wishTheme}
                      onChange={(e) => setWishTheme(e.target.value as ThemeStyleId)}
                      className="h-11 w-full rounded-full border border-slate-200 bg-white px-4 text-[13px] font-medium text-slate-900 shadow-2xs transition-colors hover:border-slate-300 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                    >
                      {THEME_LIST.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-[12px] font-semibold text-slate-700">
                    目标页数 (4–12)
                    <input
                      type="number"
                      min={4}
                      max={12}
                      value={wishPages}
                      onChange={(e) => setWishPages(Math.max(4, Math.min(12, Number(e.target.value) || 4)))}
                      className="w-16 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-center"
                    />
                  </label>
                  <GlassButton
                    size="md"
                    material="tinted"
                    className="bg-indigo-600/90 text-white"
                    icon={<HugeiconsIcon icon={SparklesIcon} />}
                    iconPosition="start"
                    onClick={() => refreshWishOutline()}
                  >
                    刷新大纲预览
                  </GlassButton>
                </div>
              </div>

              {renderEditableOutlinePane()}
            </div>
          )}

          {/* Tab 2: Markdown to PPT */}
          {tab === 'markdown' && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-4 min-h-0">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[12px] font-bold text-slate-800">
                    Markdown 源稿（支持表格 & KPI 识别）
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11.5px] font-semibold text-slate-700 cursor-pointer">
                      <HugeiconsIcon icon={Upload01Icon} size={14} />
                      上传 .md
                      <input type="file" accept=".md,.markdown,.txt" className="hidden" onChange={handleMdUpload} />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setMdText('')
                        setMdOutline([])
                      }}
                      className="text-[11.5px] text-rose-600 hover:underline cursor-pointer"
                    >
                      清空
                    </button>
                  </div>
                </div>

                <textarea
                  rows={8}
                  aria-label="Markdown 源稿输入"
                  value={mdText}
                  onChange={(e) => {
                    setMdText(e.target.value)
                    setInlineError(null)
                  }}
                  placeholder="粘贴 Markdown 源码，支持 ## 二级标题分页、| 表格 | 与 KPI 指标行…"
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-[12px] font-mono text-slate-900 resize-none"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-slate-600 font-medium">拆页规则：</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMdSplit('h2')
                        if (mdText.trim()) refreshMdOutline(mdText, 'h2', sinkLongBody)
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold cursor-pointer ${
                        mdSplit === 'h2' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      按 ## 标题
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMdSplit('hr')
                        if (mdText.trim()) refreshMdOutline(mdText, 'hr', sinkLongBody)
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11.5px] font-semibold cursor-pointer ${
                        mdSplit === 'hr' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      按 --- 分隔
                    </button>
                  </div>

                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-slate-100 text-slate-800"
                    onClick={() => refreshMdOutline(mdText, mdSplit, sinkLongBody)}
                  >
                    解析大纲
                  </GlassButton>
                </div>

                <div className="pt-1 border-t border-slate-200/70">
                  <Switch
                    theme="light"
                    size="sm"
                    label="超长正文自动下沉至 speakerNotes.talk[]"
                    description={
                      sinkLongBody
                        ? '已开启：自动精简屏幕文案至 ≤110 字，全文保留在口播备注'
                        : '已关闭：保留全文上屏并实时按字数红线标橙/标红告警'
                    }
                    checked={sinkLongBody}
                    color="#2563eb"
                    onChange={(checked) => {
                      setSinkLongBody(checked)
                      if (mdText.trim()) refreshMdOutline(mdText, mdSplit, checked)
                    }}
                  />
                </div>
              </div>

              {renderEditableOutlinePane()}
            </div>
          )}

          {/* Tab 3: PPTX Corporate Master */}
          {tab === 'pptx' && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-4">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-bold text-slate-900">企业 PPTX / POTX 母版拆解</div>
                    <div className="text-[11px] font-mono text-blue-700 mt-0.5">
                      脚本口径：analyze_reference_pptx.py + inspect_pptx_layouts.py
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-[12px] font-semibold cursor-pointer hover:bg-blue-700">
                    <HugeiconsIcon icon={Upload01Icon} size={15} />
                    上传母版
                    <input type="file" accept=".pptx,.potx" className="hidden" onChange={handlePptxUpload} />
                  </label>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="text-[11.5px] font-semibold text-slate-500">或体验内置企业母版样例：</div>
                  {(uploadedPptx ? [uploadedPptx] : []).map(
                    (tpl) => {
                      const selected = selectedPptxId === tpl.id
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setSelectedPptxId(tpl.id)
                            setInlineError(null)
                          }}
                          className={`text-left rounded-xl p-3 border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                            selected
                              ? 'border-blue-600 bg-blue-50/80 ring-2 ring-blue-500/20'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[13px] font-bold text-slate-900 truncate">{tpl.filename}</div>
                            <div className="text-[11px] text-slate-500">
                              {tpl.masterName} · {tpl.size} · {tpl.layouts.length} 套 SlideLayout
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ background: tpl.tokens.paper }}
                            />
                            <span
                              className="w-4 h-4 rounded-full border border-black/15"
                              style={{ background: tpl.tokens.accent }}
                            />
                          </div>
                        </button>
                      )
                    },
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                {activePptxMaster ? (
                  <>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-[14px] font-bold text-slate-900">
                          {activePptxMaster.filename}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {activePptxMaster.scripts.join(' · ')}
                        </div>
                      </div>
                      <StatusTag label="PASS" />
                    </div>

                    {(() => {
                      const ev = evaluateContrast(
                        activePptxMaster.tokens.accent,
                        activePptxMaster.tokens.paper,
                      )
                      return (
                        <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100/80 p-3 text-[11.5px] font-mono">
                          <div>
                            <div className="text-slate-500 text-[10px]">纸底 / 主色</div>
                            <div className="font-bold">
                              {activePptxMaster.tokens.paper} / {activePptxMaster.tokens.accent}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 text-[10px]">WCAG + APCA</div>
                            <div className="font-bold text-emerald-700">
                              {ev.wcag.toFixed(1)}:1 · Lc {ev.apca.toFixed(0)}
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-500 text-[10px]">字体栈</div>
                            <div className="font-bold">
                              {activePptxMaster.tokens.fontDisplay === 'serif' ? 'Songti Serif' : 'PingFang Sans'}
                            </div>
                          </div>
                        </div>
                      )
                    })()}

                    <div className="text-[12px] font-semibold text-slate-700">SlideLayout 槽位映射表</div>
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <table className="w-full text-[11.5px]">
                        <thead className="bg-slate-100 text-slate-600">
                          <tr>
                            <th className="py-2 px-3 text-left">母版版式名</th>
                            <th className="py-2 px-3 text-left">v1 骨架</th>
                            <th className="py-2 px-3 text-center">槽位</th>
                            <th className="py-2 px-3 text-right">状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {withItemKeys(activePptxMaster.layouts, row => row.pptxName).map(({ value: row, key }) => (
                            <tr key={key} className="border-t border-slate-100">
                              <td className="py-2 px-3 font-medium text-slate-800">{row.pptxName}</td>
                              <td className="py-2 px-3 font-mono text-blue-700">{row.target}</td>
                              <td className="py-2 px-3 text-center font-mono">{row.slots}</td>
                              <td className="py-2 px-3 text-right text-emerald-700 font-semibold">{row.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500 gap-2">
                    <div className="text-[14px] font-semibold text-slate-700">尚未选择企业母版</div>
                    <div className="text-[12px]">请在左侧上传 .pptx/.potx 或选择内置母版以查看槽位映射</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 4: HTML Style Extraction */}
          {tab === 'html' && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_1fr] gap-4">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-bold text-slate-900">HTML / CSS 视觉基因提取</div>
                    <div className="text-[11px] font-mono text-blue-700">
                      脚本口径：analyze_reference_html.py
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11.5px] font-semibold text-slate-700 cursor-pointer">
                    <HugeiconsIcon icon={Upload01Icon} size={14} />
                    上传 .html/.css
                    <input type="file" accept=".html,.htm,.css" className="hidden" onChange={handleHtmlUpload} />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {HTML_STYLE_PRESETS.map((p) => (
                    <button
                      key={p.filename}
                      type="button"
                      onClick={() => {
                        setHtmlCode(p.code)
                        setHtmlName(p.label)
                      }}
                      className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <textarea
                  rows={8}
                  aria-label="HTML 或 CSS 源码"
                  value={htmlCode}
                  onChange={(e) => setHtmlCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-[12px] font-mono text-slate-900 resize-none"
                />
              </div>

              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold text-slate-900">提取 CSS Token 与 16:9 风格预览</span>
                  <StatusTag label={htmlContrast.grade} />
                </div>

                {/* Live 16:9 Style Preview Card */}
                <div
                  className="w-full aspect-video rounded-xl p-5 flex flex-col justify-between border shadow-inner"
                  style={{
                    background: extractedHtmlTokens.paper,
                    color: extractedHtmlTokens.textPrimary,
                    borderColor: extractedHtmlTokens.line,
                  }}
                >
                  <div className="flex justify-between font-mono text-[11px]" style={{ color: extractedHtmlTokens.textSecondary }}>
                    <span>{extractedHtmlTokens.name}</span>
                    <span>16:9 PREVIEW</span>
                  </div>
                  <div>
                    <div
                      className="text-[11px] font-mono font-bold mb-1"
                      style={{ color: extractedHtmlTokens.accent }}
                    >
                      EXTRACTED STYLE TOKENS
                    </div>
                    <div className="text-[20px] font-bold leading-snug">
                      视觉基因实时映射至现有幻灯片内容
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {['--paper', '--accent', '--text'].map((lbl, i) => {
                      const col =
                        i === 0
                          ? extractedHtmlTokens.paper
                          : i === 1
                            ? extractedHtmlTokens.accent
                            : extractedHtmlTokens.textPrimary
                      return (
                        <div
                          key={lbl}
                          className="rounded-lg px-2.5 py-1.5 text-[10.5px] font-mono flex items-center gap-1.5"
                          style={{ background: extractedHtmlTokens.grey1, border: `1px solid ${extractedHtmlTokens.line}` }}
                        >
                          <span className="w-3 h-3 rounded-full border border-black/20" style={{ background: col }} />
                          <span>{col}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="text-[12px] font-mono bg-slate-100 rounded-xl p-3 flex justify-between">
                  <span>WCAG 2.1: {htmlContrast.wcag.toFixed(2)}:1</span>
                  <span>APCA Lc: {htmlContrast.apca.toFixed(1)}</span>
                  <span className={htmlContrast.pass ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}>
                    {htmlContrast.pass ? '门禁通过' : '建议自动校准'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Tab 5: Industry Starter Gallery — GlassCard over rich gradient backdrops! */}
          {tab === 'gallery' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {gallery.map((tpl) => (
                <div
                  key={tpl.id}
                  className="rounded-[26px] p-3 flex flex-col"
                  style={{ background: `linear-gradient(135deg,${BUILTIN_THEMES[tpl.style].paper},${tpl.accent})` }}
                >
                  <GlassCard
                    material="tinted"
                    className="flex-1 p-4 flex flex-col justify-between gap-3.5 bg-white/95 text-slate-900"
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {tpl.domain}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">{tpl.style}</span>
                      </div>
                      <h3 className="text-[16px] font-bold leading-snug text-slate-900">{tpl.title}</h3>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {tpl.highlights.map((h) => (
                          <span
                            key={h}
                            className="text-[10.5px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/80"
                          >
                            {h}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 pt-2">
                      <GlassButton
                        size="md"
                        material="tinted"
                        className="w-full bg-blue-600 text-white font-semibold"
                        onClick={() => void studio.template(tpl.id).then(deck => requestDeckLoad(toEditor(deck))).catch(showError)}
                      >
                        载入整套样板
                      </GlassButton>
                      <GlassButton
                        size="md"
                        material="tinted"
                        className="w-full bg-slate-100 text-slate-800"
                        onClick={() => {
                          onApplyStyleOnly(
                            tpl.style as BuiltinStyleId,
                            tpl.accent,
                          )
                          onOpenChange(false)
                        }}
                      >
                        仅套用此风格（保留当前内容）
                      </GlassButton>
                    </div>
                  </GlassCard>
                </div>
              ))}
            </div>
          )}

          {/* Footer CTA Row — 40px md buttons */}
          <GlassDialogFooter className="pt-2 border-t border-black/10 flex items-center justify-between gap-2">
            <div className="text-[11.5px] text-slate-500 hidden sm:block">
              支持拖入 .md / .pptx / .potx / .html / .json 至工作台任意区域快速路由
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <GlassButton
                size="md"
                material="tinted"
                className="bg-slate-200/90 text-slate-800"
                onClick={() => onOpenChange(false)}
              >
                取消
              </GlassButton>

              {(tab === 'wish' || tab === 'markdown') && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-blue-600 text-white"
                  icon={<HugeiconsIcon icon={CheckmarkCircle01Icon} />}
                  iconPosition="start"
                  disabled={busy}
                  onClick={handleConfirmOutlineLoad}
                >
                  生成完整幻灯片并载入画布
                </GlassButton>
              )}

              {tab === 'pptx' && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-blue-600 text-white"
                  onClick={() => {
                    if (!activePptxMaster) {
                      setInlineError('请先上传或选择一套企业 .pptx/.potx 母版。')
                      return
                    }
                    onBindMaster(activePptxMaster, true)
                    onOpenChange(false)
                  }}
                >
                  绑定母版并套用风格
                </GlassButton>
              )}

              {tab === 'html' && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-blue-600 text-white"
                  onClick={() => {
                    if (!htmlReady || !htmlCode.trim()) {
                      setInlineError('请先粘贴或上传 HTML/CSS 代码。')
                      return
                    }
                    onApplyStyleOnly('custom', extractedHtmlTokens.accent, extractedHtmlTokens)
                    onOpenChange(false)
                  }}
                >
                  仅套用此提取风格至当前文稿
                </GlassButton>
              )}
            </div>
          </GlassDialogFooter>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  )
}
