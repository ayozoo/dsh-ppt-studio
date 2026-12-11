import { useLayoutEffect, useRef } from 'react'
import { Field } from '@ui-sdk/react/field'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle01Icon,
  MagicWand01Icon,
  RefreshIcon,
  SparklesIcon,
} from '@hugeicons/core-free-icons'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput, GlassInputError } from '@/components/liquid-glass/glass-input'
import type { AgentDiffState } from '@/types/deck'

interface AgentHudProps {
  selectedTarget: string | null
  agentState: AgentDiffState
  inputValue: string
  onInputChange: (val: string) => void
  onSubmit: (instruction?: string) => void
  onCancelRunning: () => void
  onToggleCompare: () => void
  onAcceptDiff: () => void
  onRejectDiff: () => void
  onRetry: () => void
  inputError: string | null
  prefillSeq?: number
  prefillBadge?: string | null
}

const QUICK_CHIPS = [
  '精简字数',
  '高管口径',
  '修复对比度',
  '补全悬浮提示',
  '切换动效建议',
]

export function AgentHud({
  selectedTarget,
  agentState,
  inputValue,
  onInputChange,
  onSubmit,
  onCancelRunning,
  onToggleCompare,
  onAcceptDiff,
  onRejectDiff,
  onRetry,
  inputError,
  prefillSeq = 0,
  prefillBadge = null,
}: AgentHudProps) {
  const formRef = useRef<HTMLFormElement>(null)
  const scopeLabel = selectedTarget ? `锁定: ${selectedTarget}` : '锁定: 当前页 (title)'

  useLayoutEffect(() => {
    if (!prefillSeq) return
    const input = formRef.current?.querySelector('input')
    input?.focus()
    input?.setSelectionRange(0, 0)
  }, [prefillSeq])

  if (agentState.status === 'review') {
    return (
      <section
        aria-label="Agent 修订对比审查"
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border border-emerald-300/90 bg-emerald-50/90 backdrop-blur-md shrink-0 shadow-xs"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-emerald-700 shrink-0">
            <HugeiconsIcon icon={CheckmarkCircle01Icon} />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-emerald-950 truncate">
              {agentState.summary}
            </div>
            <div className="text-[11px] font-mono text-emerald-700">
              {agentState.wcagReport || 'WCAG AAA · APCA Lc 92'} ·{' '}
              {agentState.showingBefore ? '当前预览：修改前原稿' : '当前预览：Agent 修正后'}
            </div>
          </div>
        </div>

        {/* All buttons in this row are 40px md */}
        <div className="flex items-center gap-2 shrink-0">
          <GlassButton
            size="md"
            material="tinted"
            className="bg-white/90 text-slate-800"
            onClick={onToggleCompare}
          >
            {agentState.showingBefore ? '查看修正后' : '对比原稿'}
          </GlassButton>
          <GlassButton
            size="md"
            material="tinted"
            className="bg-slate-200/90 text-slate-800"
            onClick={onRejectDiff}
          >
            撤回
          </GlassButton>
          <GlassButton
            size="md"
            material="tinted"
            className="bg-emerald-600 text-white"
            onClick={onAcceptDiff}
          >
            采纳修改
          </GlassButton>
        </div>
      </section>
    )
  }

  return (
    <section
      aria-label="Agent 局部修正栏"
      className="flex flex-col gap-2 px-3.5 py-2.5 rounded-2xl border border-slate-200/80 bg-white/82 backdrop-blur-md shrink-0 shadow-xs"
    >
      {/* Top Row: Scope badge + Quick instruction chips */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono text-[11px] font-bold shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
            {scopeLabel}
          </span>
          {prefillBadge ? (
            <span
              data-agent-prefill-badge=""
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold shrink-0"
            >
              ✦ {prefillBadge}
            </span>
          ) : (
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              patch_slide.py 局部修订 · 其余区块零漂移
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={agentState.status === 'running'}
              onClick={() => onSubmit(chip)}
              className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 border border-slate-200/80 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ✦ {chip}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Row: 40px (md) GlassInput + action buttons */}
      <form
        ref={formRef}
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <div className="flex-1 min-w-0">
          <Field invalid={Boolean(inputError)}>
            <GlassInput
              size="md"
              material="clear"
              className="w-full"
              start={<HugeiconsIcon icon={SparklesIcon} />}
              clearable
              clearLabel="清空指令"
              disabled={agentState.status === 'running'}
              placeholder={
                agentState.status === 'running'
                  ? `Agent 正在局部修订 ${selectedTarget || 'title'}（保持整页版式锁定）…`
                  : `对 ${selectedTarget || '当前页主标题'} 下达局部修订指令，例如「精简至 18 字以内并提升对比度」…`
              }
              value={inputValue}
              onValueChange={onInputChange}
            />
            {inputError && <GlassInputError match={true}>{inputError}</GlassInputError>}
          </Field>
        </div>

        {agentState.status === 'running' ? (
          <GlassButton
            size="md"
            material="tinted"
            className="bg-rose-600 text-white shrink-0"
            icon={<HugeiconsIcon icon={Cancel01Icon} />}
            iconPosition="start"
            onClick={onCancelRunning}
          >
            取消
          </GlassButton>
        ) : agentState.status === 'error' ? (
          <GlassButton
            size="md"
            material="tinted"
            className="bg-amber-600 text-white shrink-0"
            icon={<HugeiconsIcon icon={RefreshIcon} />}
            iconPosition="start"
            onClick={onRetry}
          >
            重试
          </GlassButton>
        ) : (
          <GlassButton
            size="md"
            type="submit"
            material="tinted"
            className="bg-indigo-600/90 text-white shrink-0"
            icon={<HugeiconsIcon icon={MagicWand01Icon} />}
            iconPosition="start"
          >
            局部修订
          </GlassButton>
        )}
      </form>

      {agentState.status === 'error' && agentState.errorMessage && (
        <div
          role="alert"
          className="flex items-center gap-2 text-[12px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5"
        >
          <HugeiconsIcon icon={Alert02Icon} />
          <span>{agentState.errorMessage}（已保留输入内容，可直接点击重试）</span>
        </div>
      )}
    </section>
  )
}
