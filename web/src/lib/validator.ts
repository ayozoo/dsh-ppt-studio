import type {
  DeckDocument,
  DeckValidationSummary,
  MotionPreset,
  Slide,
  SlideValidationResult,
  StyleOverrides,
  ValidationIssue,
} from '@/types/deck'
import { evaluateContrast, findSafeAccentColor, findSafeTextColor, normalizeHex } from '@/lib/contrast'
import { resolveThemeTokens } from '@/lib/themes'

export const STYLE_OVERRIDE_BOUNDS = {
  fontSize: [10, 96] as const,
  lineHeight: [1.0, 2.5] as const,
  letterSpacing: [-4, 20] as const,
  padding: [0, 64] as const,
  offsetX: [-480, 480] as const,
  offsetY: [-480, 480] as const,
  zIndex: [0, 50] as const,
}

export const VALID_MOTIONS: MotionPreset[] = [
  'none',
  'fade-up',
  'stagger',
  'zoom-in',
  'slide-left',
  'pop-kpi',
]

export function clampStyleOverride(ovr: StyleOverrides): StyleOverrides {
  const next: StyleOverrides = { ...ovr }
  if (typeof next.fontSize === 'number') {
    next.fontSize = Math.round(Math.max(10, Math.min(96, next.fontSize)))
  }
  if (typeof next.lineHeight === 'number') {
    next.lineHeight = Number(Math.max(1.0, Math.min(2.5, next.lineHeight)).toFixed(2))
  }
  if (typeof next.letterSpacing === 'number') {
    next.letterSpacing = Number(Math.max(-4, Math.min(20, next.letterSpacing)).toFixed(1))
  }
  if (typeof next.padding === 'number') {
    next.padding = Math.round(Math.max(0, Math.min(64, next.padding)))
  }
  if (typeof next.offsetX === 'number') {
    next.offsetX = Math.round(Math.max(-480, Math.min(480, next.offsetX)))
  }
  if (typeof next.offsetY === 'number') {
    next.offsetY = Math.round(Math.max(-480, Math.min(480, next.offsetY)))
  }
  if (typeof next.zIndex === 'number') {
    next.zIndex = Math.round(Math.max(0, Math.min(50, next.zIndex)))
  }
  return next
}

/**
 * Count visible on-screen characters of a slide (excluding chrome header & speakerNotes & SVG),
 * mirroring scripts/validate_deck.py strip_visible_text().
 */
export function countSlideVisibleChars(slide: Slide): number {
  const chunks: string[] = []
  const push = (v?: string | null) => {
    if (typeof v === 'string' && v.trim()) chunks.push(v)
  }

  push(slide.title)
  push(slide.subtitle)

  switch (slide.layout) {
    case 'cover':
      push(slide.kicker)
      ;(slide.pillars || []).forEach((p) => {
        push(p.code)
        push(p.label)
      })
      push(slide.footerLeft)
      push(slide.footerRight)
      break
    case 'cards-grid':
      ;(slide.cards || []).forEach((c) => {
        push(c.badge)
        push(c.title)
        push(c.desc)
      })
      break
    case 'process-flow':
      ;(slide.steps || []).forEach((st) => {
        push(st.code)
        push(st.desc)
      })
      for (const badge of slide.badges ?? []) push(badge.text)
      break
    case 'kpi-stepper':
      push(slide.leftTitle)
      push(slide.rightTitle)
      push(slide.boundaryNote)
      ;(slide.kpis || []).forEach((k) => {
        push(k.value)
        push(k.label)
      })
      ;(slide.stepper || []).forEach((s) => {
        push(s.title)
        push(s.status)
      })
      break
    case 'layered-arch':
      ;(slide.layers || []).forEach((l) => {
        push(l.badge)
        push(l.title)
        push(l.desc)
        ;(l.tags || []).forEach(push)
      })
      ;(slide.flowBar || []).forEach(push)
      break
    case 'contrast-split':
      if (slide.leftPanel) {
        push(slide.leftPanel.title)
        push(slide.leftPanel.colALabel)
        push(slide.leftPanel.colBLabel)
        ;(slide.leftPanel.colA || []).forEach(push)
        ;(slide.leftPanel.colB || []).forEach(push)
      }
      ;(slide.rightItems || []).forEach((r) => {
        push(r.title)
        push(r.desc)
      })
      ;(slide.rightBlocks || []).forEach((b) => {
        push(b.title)
        push(b.text)
      })
      break
    case 'cycle-ring':
      ;(slide.stages || []).forEach((st) => {
        push(st.title)
        push(st.scope)
      })
      push(slide.banner)
      break
    case 'matrix-2x2':
      push(slide.xAxis)
      push(slide.yAxis)
      push(slide.takeaway)
      ;(slide.quadrants || []).forEach((q) => {
        push(q.tag)
        push(q.title)
        ;(q.items || []).forEach(push)
      })
      break
    case 'funnel':
      push(slide.insightsTitle)
      ;(slide.stagesFunnel || []).forEach((st) => {
        push(st.label)
        push(st.value)
        push(st.rate)
      })
      ;(slide.insights || []).forEach((ins) => {
        push(ins.title)
        push(ins.desc)
      })
      break
    case 'scorecard':
      for (const option of slide.options ?? []) push(option.name)
      ;(slide.rows || []).forEach((r) => {
        push(r.metric)
        ;(r.values || []).forEach(push)
      })
      push(slide.verdict)
      break
    case 'timeline-action':
      ;(slide.phases || []).forEach((p) => {
        push(p.num)
        push(p.name)
        ;(p.tags || []).forEach(push)
      })
      push(slide.askTitle)
      ;(slide.asks || []).forEach((a) => {
        push(a.label)
        push(a.detail)
      })
      break
    case 'compose':
      ;(slide.blocks || []).forEach((b) => {
        push(b.title)
        if (b.type === 'text') push(b.text)
        if (b.type === 'image') push(b.caption)
        if (b.type === 'swimlane') {
          ;(b.lanes || []).forEach((ln) => {
            push(ln.role)
            push(ln.task)
          })
          if (b.return) push(b.return.label)
        }
      })
      break
  }

  return chunks.join('').replace(/\s+/g, '').length
}

function validateOverridesObj(
  ovr: StyleOverrides | undefined,
  slideIdx: number,
  slideId: string,
  targetKey: string,
  bgHex: string,
  errors: ValidationIssue[],
) {
  if (!ovr) return
  const scope = `第 ${slideIdx + 1} 页 · ${targetKey}`

  if (ovr.fontFamily && !['sans', 'serif', 'mono'].includes(ovr.fontFamily)) {
    errors.push({
      id: `ovr-ff-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 字体族 "${ovr.fontFamily}" 不在合法范围 (sans/serif/mono)`,
      suggestion: '重置为系统安全字体族',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.fontSize === 'number' && (ovr.fontSize < 10 || ovr.fontSize > 96)) {
    errors.push({
      id: `ovr-fs-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 字号 ${ovr.fontSize}px 超出安全范围 [10, 96]`,
      suggestion: '自动收敛至 [10, 96]px',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.lineHeight === 'number' && (ovr.lineHeight < 1.0 || ovr.lineHeight > 2.5)) {
    errors.push({
      id: `ovr-lh-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 行高 ${ovr.lineHeight} 超出安全范围 [1.0, 2.5]`,
      suggestion: '自动收敛至 [1.0, 2.5]',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.letterSpacing === 'number' && (ovr.letterSpacing < -4 || ovr.letterSpacing > 20)) {
    errors.push({
      id: `ovr-ls-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 字距 ${ovr.letterSpacing}px 超出安全范围 [-4, 20]`,
      suggestion: '自动收敛至 [-4, 20]px',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.padding === 'number' && (ovr.padding < 0 || ovr.padding > 64)) {
    errors.push({
      id: `ovr-pad-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 内边距 ${ovr.padding}px 超出安全范围 [0, 64]`,
      suggestion: '自动收敛至 [0, 64]px',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.offsetX === 'number' && (ovr.offsetX < -480 || ovr.offsetX > 480)) {
    errors.push({
      id: `ovr-ox-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 水平位移 ${ovr.offsetX}px 超出 [-480, 480]`,
      suggestion: '收敛至画布安全边界内',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.offsetY === 'number' && (ovr.offsetY < -480 || ovr.offsetY > 480)) {
    errors.push({
      id: `ovr-oy-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 垂直位移 ${ovr.offsetY}px 超出 [-480, 480]`,
      suggestion: '收敛至画布安全边界内',
      fixable: 'overrides',
    })
  }
  if (typeof ovr.zIndex === 'number' && (ovr.zIndex < 0 || ovr.zIndex > 50 || !Number.isInteger(ovr.zIndex))) {
    errors.push({
      id: `ovr-zi-${slideId}-${targetKey}`,
      ruleId: 'overrides',
      severity: 'error',
      slideIndex: slideIdx,
      slideId,
      targetKey,
      message: `${scope} 层级 zIndex=${ovr.zIndex} 超出整数范围 [0, 50]`,
      suggestion: '收敛至 [0, 50]',
      fixable: 'overrides',
    })
  }

  if (ovr.color) {
    const norm = normalizeHex(ovr.color)
    if (!norm) {
      errors.push({
        id: `ovr-col-invalid-${slideId}-${targetKey}`,
        ruleId: 'contrast',
        severity: 'error',
        slideIndex: slideIdx,
        slideId,
        targetKey,
        message: `${scope} 颜色值 "${ovr.color}" 不是合法 HEX 色值`,
        suggestion: '使用一键安全色自动校准',
        fixable: 'contrast',
      })
    } else {
      const ev = evaluateContrast(norm, bgHex)
      if (!ev.pass) {
        errors.push({
          id: `ovr-col-${slideId}-${targetKey}`,
          ruleId: 'contrast',
          severity: 'error',
          slideIndex: slideIdx,
          slideId,
          targetKey,
          message: `${scope} 字色 ${norm} 在底色 ${bgHex} 上对比度不足 (WCAG ${ev.wcag.toFixed(2)}:1 / APCA Lc ${ev.apca.toFixed(1)})`,
          suggestion: `需满足 WCAG ≥ 4.5:1 且 APCA Lc ≥ 60，推荐校准为 ${findSafeTextColor(norm, bgHex)}`,
          fixable: 'contrast',
        })
      }
    }
  }
}

export function validateDeck(deck: DeckDocument): DeckValidationSummary {
  const tokens = resolveThemeTokens(deck.theme)
  const issues: ValidationIssue[] = []
  const perSlide: SlideValidationResult[] = []

  // Theme contrast checks (matching scripts/validate_deck.py section 6)
  const accentOnPaperEv = evaluateContrast(tokens.accent, tokens.paper)
  const inkOnAccentEv = evaluateContrast(tokens.accentInk, tokens.accent)

  if (!accentOnPaperEv.pass) {
    issues.push({
      id: 'theme-accent-paper',
      ruleId: 'contrast',
      severity: 'error',
      message: `全局主色 --accent (${tokens.accent}) 在纸底 --paper (${tokens.paper}) 上对比度不足：WCAG ${accentOnPaperEv.wcag.toFixed(2)}:1 / APCA Lc ${accentOnPaperEv.apca.toFixed(1)}`,
      suggestion: `建议点击「一键安全色」自动校准至 ${findSafeAccentColor(tokens.accent, tokens.paper)}`,
      fixable: 'contrast',
    })
  }
  if (!inkOnAccentEv.pass) {
    issues.push({
      id: 'theme-ink-accent',
      ruleId: 'contrast',
      severity: 'error',
      message: `高亮反白字 --accent-ink (${tokens.accentInk}) 在主色 --accent (${tokens.accent}) 上对比度不足：WCAG ${inkOnAccentEv.wcag.toFixed(2)}:1 / APCA Lc ${inkOnAccentEv.apca.toFixed(1)}`,
      suggestion: `建议将主色调深/调亮至 ${findSafeAccentColor(tokens.accent, tokens.paper)}`,
      fixable: 'contrast',
    })
  }

  deck.slides.forEach((slide, idx) => {
    const sErrors: ValidationIssue[] = []
    const sWarnings: ValidationIssue[] = []

    // 1. SpeakerNotes completeness
    const sn = slide.speakerNotes
    const hasPurpose = Boolean(sn?.purpose?.trim())
    const hasTalk = Array.isArray(sn?.talk) && sn.talk.some((t) => Boolean(t?.trim()))
    const hasTransition = Boolean(sn?.transition?.trim())
    if (!hasPurpose || !hasTalk || !hasTransition) {
      const missing: string[] = []
      if (!hasPurpose) missing.push('purpose')
      if (!hasTalk) missing.push('talk[]')
      if (!hasTransition) missing.push('transition')
      sErrors.push({
        id: `notes-${slide.id}`,
        ruleId: 'speakerNotes',
        severity: 'error',
        slideIndex: idx,
        slideId: slide.id,
        targetKey: 'speakerNotes',
        message: `第 ${idx + 1} 页 (${slide.id}) 缺少双层备注字段：${missing.join(' / ')}`,
        suggestion: '前往演讲者视图补全或点击一键补全默认口播备注',
        fixable: 'notes',
      })
    }

    // 2. Visible character budget (<=110 green, 111-160 warn, >160 error)
    const visibleChars = countSlideVisibleChars(slide)
    let charLevel: 'pass' | 'warn' | 'fail' = 'pass'
    if (visibleChars > 160) {
      charLevel = 'fail'
      sErrors.push({
        id: `chars-${slide.id}`,
        ruleId: 'charBudget',
        severity: 'error',
        slideIndex: idx,
        slideId: slide.id,
        targetKey: 'title',
        message: `第 ${idx + 1} 页可见字数 ${visibleChars} 字，超过硬限 160 字`,
        suggestion: '建议将明细解释下沉至 speakerNotes.talk[]，屏幕保留 60–110 字结论',
      })
    } else if (visibleChars > 110) {
      charLevel = 'warn'
      sWarnings.push({
        id: `chars-warn-${slide.id}`,
        ruleId: 'charBudget',
        severity: 'warning',
        slideIndex: idx,
        slideId: slide.id,
        targetKey: 'title',
        message: `第 ${idx + 1} 页可见字数 ${visibleChars} 字（推荐 ≤ 110 字）`,
        suggestion: '可使用下方 Agent「精简字数」将补充说明下沉至口播备注',
      })
    }

    // 3. Scorecard table budget <= 5 cols x 5 rows
    if (slide.layout === 'scorecard') {
      const nCols = 1 + (slide.options?.length || 0)
      const nRows = slide.rows?.length || 0
      if (nCols > 5 || nRows > 5) {
        sErrors.push({
          id: `table-${slide.id}`,
          ruleId: 'tableBudget',
          severity: 'error',
          slideIndex: idx,
          slideId: slide.id,
          targetKey: 'body',
          message: `第 ${idx + 1} 页对比计分卡超出 5×5 密度红线（当前 ${nCols} 列 × ${nRows} 行）`,
          suggestion: '精简至 ≤ 5 列 × 5 数据行，冗余指标放入演讲备注',
        })
      }
    }

    // 4. Motion preset validity
    if (slide.motion && !VALID_MOTIONS.includes(slide.motion)) {
      sErrors.push({
        id: `motion-${slide.id}`,
        ruleId: 'overrides',
        severity: 'error',
        slideIndex: idx,
        slideId: slide.id,
        targetKey: 'body',
        message: `第 ${idx + 1} 页声明式动效 "${slide.motion}" 不受支持`,
        suggestion: '仅支持 none / fade-up / stagger / zoom-in / slide-left / pop-kpi',
        fixable: 'overrides',
      })
    }

    // 5. Region styleOverrides validation
    if (slide.styleOverrides) {
      Object.entries(slide.styleOverrides).forEach(([region, ovr]) => {
        validateOverridesObj(ovr, idx, slide.id, region, tokens.paper, sErrors)
      })
    }

    // 6. Compose / rightBlocks validation (styleOverrides + chart contract)
    const allBlocks = [...(slide.blocks || []), ...(slide.rightBlocks || [])]
    allBlocks.forEach((blk) => {
      validateOverridesObj(blk.styleOverrides, idx, slide.id, blk.id, tokens.grey1, sErrors)
      if (blk.type === 'chart') {
        if (!blk.chartType || !['bar', 'horizontal-bar', 'line', 'donut'].includes(blk.chartType)) {
          sErrors.push({
            id: `chart-type-${slide.id}-${blk.id}`,
            ruleId: 'overrides',
            severity: 'error',
            slideIndex: idx,
            slideId: slide.id,
            targetKey: blk.id,
            message: `第 ${idx + 1} 页图表块 (${blk.id}) 类型无效`,
            suggestion: '请选择 bar / horizontal-bar / line / donut',
          })
        }
        if (!blk.labels?.length || !blk.series?.length || !blk.series[0]?.data?.length) {
          sErrors.push({
            id: `chart-data-${slide.id}-${blk.id}`,
            ruleId: 'overrides',
            severity: 'error',
            slideIndex: idx,
            slideId: slide.id,
            targetKey: blk.id,
            message: `第 ${idx + 1} 页图表块 (${blk.id}) 缺少 labels 或 series 数据`,
            suggestion: '请在右侧检查器补全图表数据行',
          })
        }
      }
    })

    issues.push(...sErrors, ...sWarnings)

    const baseContrast = evaluateContrast(tokens.textPrimary, tokens.paper)
    const badge: SlideValidationResult['badge'] =
      sErrors.length > 0 || !accentOnPaperEv.pass || !inkOnAccentEv.pass
        ? 'ERR'
        : sWarnings.length > 0
          ? 'WARN'
          : baseContrast.grade === 'AAA' && accentOnPaperEv.wcag >= 5.5
            ? 'AAA'
            : 'AA'

    perSlide.push({
      slideId: slide.id,
      slideIndex: idx,
      visibleChars,
      charLevel,
      badge,
      errors: sErrors,
      warnings: sWarnings,
    })
  })

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length
  const status: 'PASS' | 'WARN' | 'FAIL' =
    errorCount > 0 ? 'FAIL' : warningCount > 0 ? 'WARN' : 'PASS'

  const ruleStatus = (ruleId: ValidationIssue['ruleId']) => {
    if (issues.some((i) => i.ruleId === ruleId && i.severity === 'error')) return 'error' as const
    if (issues.some((i) => i.ruleId === ruleId && i.severity === 'warning')) return 'warning' as const
    return 'pass' as const
  }

  const maxChars = Math.max(0, ...perSlide.map((s) => s.visibleChars))

  const rules = [
    {
      id: 'viewport',
      title: '16:9 视口与 .slide 隔离契约',
      detail: `已锁定 1280×720 等比舞台，共 ${deck.slides.length} 页标准结构`,
      status: 'pass' as const,
    },
    {
      id: 'speakerNotes',
      title: '双层备注完整性 (purpose / talk[] / transition)',
      detail:
        ruleStatus('speakerNotes') === 'pass'
          ? `全部 ${deck.slides.length} 页三段式演讲备注齐全`
          : `${issues.filter((i) => i.ruleId === 'speakerNotes').length} 页存在必填备注缺失`,
      status: ruleStatus('speakerNotes'),
    },
    {
      id: 'charBudget',
      title: '单页可见字数密度红线 (≤110 绿 / ≤160 橙 / >160 红)',
      detail: `最高单页 ${maxChars} 字 · 策略：明细下沉 speakerNotes.talk[]`,
      status: ruleStatus('charBudget'),
    },
    {
      id: 'tableBudget',
      title: '表格密度红线 (≤ 5 列 × 5 数据行)',
      detail:
        ruleStatus('tableBudget') === 'pass'
          ? '所有对比计分卡均满足 5×5 可读上限'
          : '存在超限表格，请删减行列或拆页',
      status: ruleStatus('tableBudget'),
    },
    {
      id: 'contrast',
      title: 'WCAG 2.1 (≥ 4.5:1) + APCA Lc (≥ 60) 双对比度门禁',
      detail: `主色/纸底 ${accentOnPaperEv.wcag.toFixed(2)}:1 (Lc ${accentOnPaperEv.apca.toFixed(0)}) · 反白/主色 ${inkOnAccentEv.wcag.toFixed(2)}:1 (Lc ${inkOnAccentEv.apca.toFixed(0)})`,
      status: ruleStatus('contrast'),
    },
    {
      id: 'overrides',
      title: 'styleOverrides / 图表 / 动效边界校验',
      detail:
        ruleStatus('overrides') === 'pass'
          ? '所有局部排版覆盖、SVG 图表与声明式动效均在 validate_deck.py 安全区间内'
          : `${issues.filter((i) => i.ruleId === 'overrides').length} 项覆盖或图表配置越界`,
      status: ruleStatus('overrides'),
    },
  ]

  return {
    status,
    errorCount,
    warningCount,
    issues,
    perSlide,
    accentOnPaper: {
      wcag: accentOnPaperEv.wcag,
      apca: accentOnPaperEv.apca,
      pass: accentOnPaperEv.pass,
    },
    inkOnAccent: {
      wcag: inkOnAccentEv.wcag,
      apca: inkOnAccentEv.apca,
      pass: inkOnAccentEv.pass,
    },
    rules,
  }
}

/**
 * One-click auto-fix for all contrast errors (theme accent + every block/region styleOverrides.color)
 * adapting automatically to light paper vs pitch-dark paper.
 */
export function autoFixAllContrast(deck: DeckDocument): DeckDocument {
  const next: DeckDocument = JSON.parse(JSON.stringify(deck))
  const tokens = resolveThemeTokens(next.theme)

  const accentOk =
    evaluateContrast(tokens.accent, tokens.paper).pass &&
    evaluateContrast(tokens.accentInk, tokens.accent).pass

  if (!accentOk) {
    next.theme.accent = findSafeAccentColor(tokens.accent, tokens.paper)
  }

  const fixedTokens = resolveThemeTokens(next.theme)

  next.slides = next.slides.map((slide) => {
    const s = { ...slide }
    if (s.styleOverrides) {
      const nextMap: Record<string, StyleOverrides> = {}
      for (const [k, ovr] of Object.entries(s.styleOverrides)) {
        if (ovr?.color) {
          const safe = findSafeTextColor(ovr.color, fixedTokens.paper)
          nextMap[k] = { ...ovr, color: safe }
        } else {
          nextMap[k] = ovr
        }
      }
      s.styleOverrides = nextMap
    }
    if (s.blocks) {
      s.blocks = s.blocks.map((blk) => {
        if (blk.styleOverrides?.color) {
          return {
            ...blk,
            styleOverrides: {
              ...blk.styleOverrides,
              color: findSafeTextColor(blk.styleOverrides.color, fixedTokens.grey1),
            },
          }
        }
        return blk
      })
    }
    if (s.rightBlocks) {
      s.rightBlocks = s.rightBlocks.map((blk) => {
        if (blk.styleOverrides?.color) {
          return {
            ...blk,
            styleOverrides: {
              ...blk.styleOverrides,
              color: findSafeTextColor(blk.styleOverrides.color, fixedTokens.grey1),
            },
          }
        }
        return blk
      })
    }
    return s
  })

  return next
}

export function autoFixMissingNotes(deck: DeckDocument): DeckDocument {
  const next: DeckDocument = JSON.parse(JSON.stringify(deck))
  next.slides = next.slides.map((s, idx) => ({
    ...s,
    speakerNotes: {
      purpose: s.speakerNotes?.purpose?.trim() || `围绕「${s.title}」输出核心结论，支撑决策对齐。`,
      talk:
        Array.isArray(s.speakerNotes?.talk) && s.speakerNotes.talk.some((t) => t.trim())
          ? s.speakerNotes.talk
          : [`口播要点：围绕「${s.title}」展开关键数据、边界前提与行动归属。`],
      transition:
        s.speakerNotes?.transition?.trim() ||
        (idx === next.slides.length - 1
          ? '以上是本次全部汇报内容，欢迎各位交流与提问。'
          : '下面进入下一页，进一步展开关键支撑证据与落地路径。'),
    },
  }))
  return next
}

/**
 * Deterministically compact a slide's visible screen copy to <= targetChars (default 104)
 * while sinking full removed details into speakerNotes.talk[].
 */
export function compactSlideToCharBudget(slide: Slide, targetChars = 104): {
  slide: Slide
  beforeChars: number
  afterChars: number
} {
  const beforeChars = countSlideVisibleChars(slide)
  const next: Slide = JSON.parse(JSON.stringify(slide))
  const archived: string[] = []

  const trimStr = (s: string | undefined, limit: number): string | undefined => {
    if (!s) return s
    const clean = s.trim()
    if (clean.length <= limit) return clean
    archived.push(clean)
    return `${clean.slice(0, Math.max(4, limit - 1))}…`
  }

  // Pass 1: tighten verbose copy across layout-specific fields
  if (countSlideVisibleChars(next) > targetChars) {
    if (next.subtitle) next.subtitle = trimStr(next.subtitle, 22)
    if (next.takeaway) next.takeaway = trimStr(next.takeaway, 22)
    if (next.banner) next.banner = trimStr(next.banner, 22)
    if (next.verdict) next.verdict = trimStr(next.verdict, 22)
    if (next.boundaryNote) next.boundaryNote = trimStr(next.boundaryNote, 18)

    if (next.pillars) {
      next.pillars = next.pillars.map((p) => ({ ...p, label: trimStr(p.label, 10) || p.label }))
    }
    if (next.cards) {
      next.cards = next.cards.map((c) => ({
        ...c,
        title: trimStr(c.title, 8) || c.title,
        desc: trimStr(c.desc, 14) || c.desc,
      }))
    }
    if (next.quadrants) {
      next.quadrants = next.quadrants.map((q) => ({
        ...q,
        tag: trimStr(q.tag, 6) || q.tag,
        title: trimStr(q.title, 8) || q.title,
        items: (q.items || []).slice(0, 2).map((it) => trimStr(it, 6) || it),
      }))
    }
    if (next.blocks) {
      next.blocks = next.blocks.map((b) => ({
        ...b,
        title: trimStr(b.title, 14) || b.title,
        text: b.text ? trimStr(b.text, 34) : b.text,
      }))
    }
    if (next.steps) {
      next.steps = next.steps.map((st) => ({ ...st, desc: trimStr(st.desc, 10) || st.desc }))
    }
    if (next.layers) {
      next.layers = next.layers.map((l) => ({ ...l, desc: trimStr(l.desc, 14) || l.desc }))
    }
    if (next.phases) {
      next.phases = next.phases.map((p) => ({
        ...p,
        name: trimStr(p.name, 7) || p.name,
        tags: (p.tags || []).slice(0, 2).map((t) => trimStr(t, 5) || t),
      }))
    }
    if (next.asks) {
      next.asks = next.asks.map((a) => ({ ...a, detail: trimStr(a.detail, 14) || a.detail }))
    }
    if (next.insights) {
      next.insights = next.insights.map((ins) => ({ ...ins, desc: trimStr(ins.desc, 16) || ins.desc }))
    }
  }

  // Pass 2: if still above targetChars, tighten headline and secondary captions further
  if (countSlideVisibleChars(next) > targetChars) {
    next.title = trimStr(next.title, 18) || next.title
    if (next.quadrants) {
      next.quadrants = next.quadrants.map((q) => ({
        ...q,
        items: (q.items || []).slice(0, 1).map((it) => trimStr(it, 5) || it),
      }))
      if (next.takeaway && countSlideVisibleChars(next) > targetChars) {
        archived.push(next.takeaway)
        next.takeaway = '核心定位结论见口播。'
      }
    }
    if (next.blocks) {
      next.blocks = next.blocks.map((b) => ({
        ...b,
        text: b.text ? trimStr(b.text, 22) : b.text,
      }))
    }
    if (next.subtitle && countSlideVisibleChars(next) > targetChars) {
      next.subtitle = trimStr(next.subtitle, 14)
    }
  }

  if (archived.length > 0) {
    const dedup = Array.from(new Set(archived)).slice(0, 4)
    next.speakerNotes = {
      purpose: next.speakerNotes?.purpose || `围绕「${next.title}」输出核心结论。`,
      talk: [
        ...(next.speakerNotes?.talk || []),
        `已下沉上屏明细：${dedup.join('；')}`,
      ],
      transition: next.speakerNotes?.transition || '下面进入下一页展开关键证据。',
    }
  }

  return {
    slide: next,
    beforeChars,
    afterChars: countSlideVisibleChars(next),
  }
}
