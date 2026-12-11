import { importDeck, toWire } from '@/store/workbench'
import type React from 'react'
import { useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Alert02Icon,
  CheckmarkCircle01Icon,
  Copy01Icon,
  Download01Icon,
  Shield01Icon,
  Target01Icon,
  Upload01Icon,
} from '@hugeicons/core-free-icons'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { StatusTag } from '@/components/ui/StatusTag'
import { toast } from '@/components/liquid-glass/glass-toast'
import type { DeckDocument, DeckValidationSummary, ValidationIssue } from '@/types/deck'

interface JsonGateViewProps {
  deck: DeckDocument
  activeSlideIndex: number
  validation: DeckValidationSummary
  onExportJson: () => void
  onImportJson: (parsed: DeckDocument) => void
  onLocateIssue: (issue: ValidationIssue) => void
  onAutoFixContrast: () => void
  onAutoFixNotes: () => void
}

export function JsonGateView({
  deck,
  activeSlideIndex,
  validation,
  onExportJson,
  onImportJson,
  onLocateIssue,
  onAutoFixContrast,
  onAutoFixNotes,
}: JsonGateViewProps) {
  const [scope, setScope] = useState<'slide' | 'deck'>('deck')
  let wire: unknown = deck
  let activeSlide: unknown = deck.slides[activeSlideIndex] || deck.slides[0]
  try {
    const parsed=toWire(deck)
    wire=parsed
    activeSlide=parsed.slides[activeSlideIndex] ?? parsed.slides[0]
  } catch {
    // Show the active draft for inspection even before its hard validation succeeds.
  }

  const jsonPayload =
    scope === 'deck'
      ? JSON.stringify(wire, null, 2)
      : JSON.stringify(
          {
            schemaVersion: deck.schemaVersion,
            slideIndex: activeSlideIndex + 1,
            slide: activeSlide,
          },
          null,
          2,
        )

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonPayload)
      toast.success('已复制双层 JSON 至剪贴板')
    } catch {
      toast.error('剪贴板写入受限，请直接导出 slides.json')
    }
  }

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try {
        onImportJson(importDeck(JSON.parse(String(reader.result ?? ''))))
      } catch {
        toast.error('无法解析 JSON 文件，请检查语法格式')
      }
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const hasContrastError = validation.issues.some((i) => i.ruleId === 'contrast' && i.severity === 'error')
  const hasNotesError = validation.issues.some((i) => i.ruleId === 'speakerNotes' && i.severity === 'error')

  return (
    <div className="grid grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:grid-rows-1 gap-3 p-3 min-h-0 flex-1 overflow-hidden">
      {/* Left Column: Dual-Layer ppt-deck.1 JSON Viewer */}
      <section
        aria-label="双层 JSON 源稿面板"
        className="flex flex-col min-h-0 min-w-0 rounded-2xl border border-slate-200/80 bg-white/85 backdrop-blur-md p-4 gap-3 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <GlassTabs
              size="md"
              aria-label="JSON 作用域切换"
              value={scope}
              onValueChange={setScope}
              options={[
                { value: 'slide', label: `当前页 (P${activeSlideIndex + 1})` },
                { value: 'deck', label: '整稿 slides.json' },
              ]}
            />
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
              ppt-deck.1
            </span>
          </div>

          {/* 40px md action buttons separated by gap-2 */}
          <div className="flex items-center gap-2">
            <GlassButton
              size="md"
              material="tinted"
              className="bg-slate-100 text-slate-800"
              icon={<HugeiconsIcon icon={Copy01Icon} />}
              iconPosition="start"
              onClick={() => void handleCopy()}
            >
              复制 JSON
            </GlassButton>
            <label className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 text-[13px] font-medium cursor-pointer transition-colors">
              <HugeiconsIcon icon={Upload01Icon} size={16} />
              导入 .json
              <input type="file" accept=".json" className="hidden" onChange={handleImportFile} />
            </label>
            <GlassButton
              size="md"
              material="tinted"
              className="bg-blue-600 text-white"
              icon={<HugeiconsIcon icon={Download01Icon} />}
              iconPosition="start"
              onClick={onExportJson}
            >
              导出 slides.json
            </GlassButton>
          </div>
        </div>

        <pre className="flex-1 min-h-0 overflow-auto rounded-xl bg-slate-950 text-slate-100 p-4 text-[12px] leading-relaxed font-mono select-text">
          {jsonPayload}
        </pre>
      </section>

      {/* Right Column: Real-Time Deterministic Quality Gate (validate_deck.py parity) */}
      <section
        aria-label="确定性质量门禁面板"
        className="flex flex-col min-h-0 min-w-0 rounded-2xl border border-slate-200/80 bg-white/85 backdrop-blur-md p-4 pb-24 gap-3 shadow-xs overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-3 shrink-0 pb-3 border-b border-slate-200/80">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">确定性质量门禁（validate_deck.py）</h2>
            <p className="text-[12px] text-slate-500 mt-0.5 font-mono">
              {validation.errorCount} Errors · {validation.warningCount} Warnings · 实时计算
            </p>
          </div>
          <StatusTag label={validation.status} />
        </div>

        {/* One-Click Auto-Fix Actions */}
        {(hasContrastError || hasNotesError) && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasContrastError && (
              <GlassButton
                size="md"
                material="tinted"
                className="bg-blue-600 text-white"
                icon={<HugeiconsIcon icon={Shield01Icon} />}
                iconPosition="start"
                onClick={onAutoFixContrast}
              >
                一键修复全部对比度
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
        )}

        {/* 6 Core Rules Matrix */}
        <div className="grid grid-cols-1 gap-2 shrink-0">
          {validation.rules.map((r) => (
            <div
              key={r.id}
              className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${
                r.status === 'error'
                  ? 'border-rose-200 bg-rose-50/80'
                  : r.status === 'warning'
                    ? 'border-amber-200 bg-amber-50/80'
                    : 'border-emerald-200/80 bg-emerald-50/60'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-slate-900">{r.title}</div>
                <div className="text-[11.5px] text-slate-600 mt-0.5">{r.detail}</div>
              </div>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10.5px] font-bold shrink-0 ${
                  r.status === 'error'
                    ? 'bg-rose-600 text-white'
                    : r.status === 'warning'
                      ? 'bg-amber-500 text-white'
                      : 'bg-emerald-600 text-white'
                }`}
              >
                {r.status === 'error' ? 'FAIL' : r.status === 'warning' ? 'WARN' : 'PASS'}
              </span>
            </div>
          ))}
        </div>

        {/* Actionable Issues List with Click-to-Locate */}
        <div className="flex shrink-0 flex-col gap-2 pt-2 border-t border-slate-200/80">
          <div className="text-[12.5px] font-bold text-slate-800">
            异常明细与定位修复 ({validation.issues.length})
          </div>
          {validation.issues.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-center gap-2.5 text-[13px] text-emerald-900 font-medium">
              <HugeiconsIcon icon={CheckmarkCircle01Icon} />
              <span>当前全部 {deck.slides.length} 页零错误、零密度告警，随时可交付导出。</span>
            </div>
          ) : (
            validation.issues.map((issue) => (
              <div
                key={issue.id}
                className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${
                  issue.severity === 'error'
                    ? 'border-rose-300 bg-white'
                    : 'border-amber-300 bg-white'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <span
                    className={`mt-0.5 shrink-0 ${
                      issue.severity === 'error' ? 'text-rose-600' : 'text-amber-600'
                    }`}
                  >
                    <HugeiconsIcon icon={Alert02Icon} size={16} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold text-slate-900">{issue.message}</div>
                    <div className="text-[11.5px] text-slate-500 mt-0.5">{issue.suggestion}</div>
                  </div>
                </div>

                {typeof issue.slideIndex === 'number' && (
                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-blue-600/90 text-white shrink-0"
                    icon={<HugeiconsIcon icon={Target01Icon} />}
                    iconPosition="start"
                    onClick={() => onLocateIssue(issue)}
                  >
                    定位修复
                  </GlassButton>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  )
}
