import type React from 'react'
import { useEffect, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle01Icon,
  Download01Icon,
  Shield01Icon,
  Upload01Icon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { StatusTag } from '@/components/ui/StatusTag'
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { slugifyFilename } from '@/lib/exporters'
import type { DeckDocument, DeckValidationSummary, PptxMasterBinding, ValidationIssue } from '@/types/deck'

export type ExportFormat = 'html-final' | 'html-editable' | 'pptx' | 'pdf' | 'json'

interface ExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  deck: DeckDocument
  validation: DeckValidationSummary
  boundMaster: PptxMasterBinding | null
  hasBoundMaster: boolean
  onBindMasterInline: (file: File) => Promise<void>
  onJumpToPptxLaunchpad: () => void
  onJumpToJsonGate: () => void
  onLocateIssue?: (issue: ValidationIssue) => void
  onAutoFixContrast: () => void
  onAutoFixNotes: () => void
  onRunExport: (format: ExportFormat, acknowledgeWarnings: boolean) => Promise<void>
}

const FORMAT_CARDS: Array<{
  id: ExportFormat
  title: string
  badge: string
  desc: string
  ext: string
}> = [
  {
    id: 'html-final',
    title: '纯净交互 HTML (--exported)',
    badge: '推荐展示',
    desc: '移除所有编辑条与停靠栏，保留双屏演讲者视图、SVG 图表、6 种动效与悬浮提示。',
    ext: 'html',
  },
  {
    id: 'html-editable',
    title: '可编辑 HTML',
    badge: '二次微调',
    desc: '内置 E 键就地改字、主题切换与撤销能力，适合会前快速临场微调。',
    ext: 'html',
  },
  {
    id: 'pptx',
    title: '企业母版回填 PPTX',
    badge: 'OOXML',
    desc: '基于 fill_pptx_from_layouts.py 原生回填企业 .pptx/.potx 槽位，保留二次可编辑性。',
    ext: 'pptx',
  },
  {
    id: 'pdf',
    title: '16:9 矢量 PDF',
    badge: '1280×720',
    desc: '锁定 16:9 比例打印输出，自动静止入场动效并隐藏悬浮气泡。',
    ext: 'pdf',
  },
  {
    id: 'json',
    title: '同步源稿 JSON (slides.json)',
    badge: 'ppt-deck.1',
    desc: '包含最新文案、主题、motion、speakerNotes 与 styleOverrides，用于下轮迭代。',
    ext: 'json',
  },
]

export function ExportDialog({
  open,
  onOpenChange,
  deck,
  validation,
  boundMaster,
  hasBoundMaster,
  onBindMasterInline,
  onJumpToPptxLaunchpad,
  onJumpToJsonGate,
  onLocateIssue,
  onAutoFixContrast,
  onAutoFixNotes,
  onRunExport,
}: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>('html-final')
  const [ackRisk, setAckRisk] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setAckRisk(false)
      setExporting(false)
      setExportError(null)
    }
  }, [open])

  const hasErrors = validation.errorCount > 0
  const hasContrastError = validation.issues.some((i) => i.ruleId === 'contrast' && i.severity === 'error')
  const hasNotesError = validation.issues.some((i) => i.ruleId === 'speakerNotes' && i.severity === 'error')
  const pptxMissingMaster = format === 'pptx' && !hasBoundMaster
  const blockedByRisk = hasErrors && !ackRisk
  const canConfirm = !exporting && !pptxMissingMaster && !blockedByRisk

  const selectedCard = FORMAT_CARDS.find((card) => card.id === format)
  if (!selectedCard) throw new Error(`Unknown export format: ${format}`)
  const outputFilename = slugifyFilename(deck.deckTitle, selectedCard.ext)

  const handleConfirm = async () => {
    if (!canConfirm) return
    setExportError(null)
    setExporting(true)
    try {
      await onRunExport(format, ackRisk)
      onOpenChange(false)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出失败，请重试。')
    } finally {
      setExporting(false)
    }
  }

  const handleInlinePptxUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    void onBindMasterInline(file).catch((error: unknown) => {
      setExportError(error instanceof Error ? error.message : '母版解析失败')
    })
  }

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent
        aria-hidden={!open}
        dim={0.35}
        tint={0.96}
        blur={24}
        className="studio-dialog-solid !max-w-[780px] !w-[92vw] max-h-[90vh] overflow-y-auto p-6 bg-white/95"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && canConfirm && (e.target as HTMLElement).tagName !== 'BUTTON') {
            e.preventDefault()
            void handleConfirm()
          }
        }}
      >
        <div className="studio-dialog-body flex flex-col gap-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <GlassDialogTitle className="text-[19px] font-bold">导出交付中心</GlassDialogTitle>
                <StatusTag label={validation.status} />
              </div>
              <GlassDialogDescription className="text-[12.5px] opacity-75 mt-0.5">
                软拦截质量门禁 + 一键修复 · 标准主按钮确认（支持键盘 Enter）
              </GlassDialogDescription>
            </div>
            <GlassButton
              size="md"
              material="tinted"
              className="w-10 !px-0 bg-slate-100 text-slate-700"
              icon={<HugeiconsIcon icon={Cancel01Icon} />}
              aria-label="关闭导出弹窗"
              onClick={() => onOpenChange(false)}
            />
          </div>

          {/* Quality Gate Summary Banner (Soft Gate + 1-click Auto-Fix) */}
          {validation.errorCount === 0 && validation.warningCount === 0 ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-3.5 flex items-center gap-3 text-emerald-900">
              <HugeiconsIcon icon={CheckmarkCircle01Icon} />
              <div className="text-[13px] font-semibold">
                所有 {deck.slides.length} 页已通过 WCAG 2.1 + APCA、字数密度与双层备注校验，可直接交付。
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-rose-300 bg-rose-50/90 p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-[13.5px] font-bold text-rose-900">
                  <HugeiconsIcon icon={Alert02Icon} />
                  <span>
                    检测到 {validation.errorCount} 项质量错误 · {validation.warningCount} 项密度提醒
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false)
                    onJumpToJsonGate()
                  }}
                  className="text-[12px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  查看全部门禁明细 →
                </button>
              </div>

              <ul className="flex flex-col gap-1.5 text-[12px] text-rose-900/90">
                {validation.issues.slice(0, 3).map((iss) => (
                  <li key={iss.id} className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-rose-200/80 text-rose-900 font-bold shrink-0 mt-0.5">
                        {iss.severity.toUpperCase()}
                      </span>
                      <span className="min-w-0">{iss.message}</span>
                    </div>
                    {onLocateIssue && typeof iss.slideIndex === 'number' && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenChange(false)
                          onLocateIssue(iss)
                        }}
                        className="shrink-0 text-[11.5px] font-semibold text-blue-700 hover:text-blue-800 hover:underline cursor-pointer mt-0.5"
                      >
                        定位修复 →
                      </button>
                    )}
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {hasContrastError && (
                  <GlassButton
                    size="md"
                    material="tinted"
                    className="bg-blue-600 text-white"
                    icon={<HugeiconsIcon icon={Shield01Icon} />}
                    iconPosition="start"
                    onClick={onAutoFixContrast}
                  >
                    一键自动修复对比度
                  </GlassButton>
                )}
                {hasNotesError && (
                  <GlassButton
                    size="md"
                    material="tinted"
                    className="bg-indigo-600 text-white"
                    onClick={onAutoFixNotes}
                  >
                    一键补全缺失备注
                  </GlassButton>
                )}
              </div>

              {hasErrors && (
                <div className="pt-2 border-t border-rose-200/80">
                  <Checkbox
                    theme="light"
                    size="sm"
                    label={`我已知晓上述 ${validation.errorCount} 项质量告警，仍需立即导出`}
                    checked={ackRisk}
                    color="#e11d48"
                    onChange={setAckRisk}
                  />
                </div>
              )}
            </div>
          )}

          {/* 5 Format Selection Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" role="radiogroup" aria-label="选择导出交付格式">
            {FORMAT_CARDS.map((card) => {
              const selected = format === card.id
              return (
                <label
                  key={card.id}
                  className={`text-left rounded-2xl p-3.5 border transition-all cursor-pointer focus-within:ring-2 focus-within:ring-blue-600 flex flex-col gap-1.5 ${
                    selected
                      ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-500/25'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  } ${card.id === 'json' ? 'sm:col-span-2' : ''}`}
                >
                  <input className="sr-only" type="radio" name="export-format" checked={selected} onChange={() => setFormat(card.id)} />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-bold text-slate-900">{card.title}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono text-[10.5px] font-semibold">
                      {card.badge}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-600 leading-relaxed">{card.desc}</p>
                </label>
              )
            })}
          </div>

          {/* PPTX Master Binding Status & Fidelity Boundary */}
          {format === 'pptx' && (
            <div
              className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 ${
                boundMaster
                  ? 'border-blue-200 bg-blue-50/75 text-slate-800'
                  : 'border-amber-300 bg-amber-50/90 text-amber-950'
              }`}
            >
              {boundMaster ? (
                <>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[13px] font-bold">
                      已绑定母版：{boundMaster.filename}（已映射 {boundMaster.layouts.length} 套 SlideLayout 槽位）
                    </div>
                    <span className="font-mono text-[11px] text-blue-700">fill_pptx_from_layouts.py</span>
                  </div>
                  <div className="text-[11.5px] text-slate-600 leading-relaxed">
                    <strong>保真边界说明：</strong>字体、字号、粗斜体、字色、行高、对齐与位移（EMU）将原生回填至 OOXML；
                    <code className="mx-1 px-1 rounded bg-white">letterSpacing / padding / zIndex</code>
                    仅保留于同步源稿 JSON 中。
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-[13px] font-bold">
                    <HugeiconsIcon icon={Alert02Icon} />
                    <span>尚未绑定企业 .pptx / .potx 母版，无法空母版直接导出</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-blue-600 text-white text-[12.5px] font-semibold cursor-pointer hover:bg-blue-700">
                      <HugeiconsIcon icon={Upload01Icon} size={15} />
                      就地上传企业母版
                      <input type="file" accept=".pptx,.potx" className="hidden" onChange={handleInlinePptxUpload} />
                    </label>
                    <GlassButton
                      size="md"
                      material="tinted"
                      className="bg-white text-slate-900"
                      onClick={() => {
                        onOpenChange(false)
                        onJumpToPptxLaunchpad()
                      }}
                    >
                      前往启动台选择样例母版
                    </GlassButton>
                  </div>
                </>
              )}
            </div>
          )}

          {exportError && (
            <div role="alert" className="rounded-xl bg-rose-50 border border-rose-300 p-3 text-[12px] text-rose-800">
              {exportError}
            </div>
          )}

          {/* Standard Primary Button Footer (NO Slide to Confirm!) */}
          <GlassDialogFooter className="pt-2 border-t border-black/10 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11.5px] text-slate-500">
              {pptxMissingMaster
                ? '请先绑定企业 .pptx/.potx 母版'
                : blockedByRisk
                  ? '请先修复告警或勾选上方风险确认'
                  : `按 Enter 即可确认导出 ${outputFilename}`}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <GlassButton
                size="md"
                material="tinted"
                className="bg-slate-200/90 text-slate-800"
                disabled={exporting}
                onClick={() => onOpenChange(false)}
              >
                取消
              </GlassButton>
              <GlassButton
                size="md"
                material="tinted"
                className="bg-blue-600 text-white"
                icon={<HugeiconsIcon icon={Download01Icon} />}
                iconPosition="start"
                disabled={!canConfirm}
                onClick={() => void handleConfirm()}
              >
                {exporting
                  ? '正在校验并打包…'
                  : pptxMissingMaster
                    ? '请先绑定母版'
                    : `确认导出 ${outputFilename}`}
              </GlassButton>
            </div>
          </GlassDialogFooter>
        </div>
      </GlassDialogContent>
    </GlassDialog>
  )
}
