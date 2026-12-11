import type {
  BuiltinStyleId,
  CustomThemeTokens,
  DeckDocument,
  OutlineDraftItem,
  Slide,
  ThemeStyleId,
} from '@/types/deck'
import { createSlideForLayout } from '@/lib/templates'
import { BUILTIN_THEMES } from '@/lib/themes'

let uidCounter = 100
export function nextUniqueId(prefix = 'slide'): string {
  uidCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`
}

export function materializeDeckFromOutline(
  deckTitle: string,
  outline: OutlineDraftItem[],
  themeStyle: ThemeStyleId,
  customAccent?: string,
  customTokens?: CustomThemeTokens,
): DeckDocument {
  const builtin = BUILTIN_THEMES[(themeStyle as BuiltinStyleId) in BUILTIN_THEMES ? (themeStyle as BuiltinStyleId) : 'swiss']
  const paper = themeStyle === 'custom' && customTokens ? customTokens.paper : builtin.paper
  const accent = customAccent || (themeStyle === 'custom' && customTokens ? customTokens.accent : builtin.defaultAccent)

  const slides: Slide[] = outline.map((item, idx) => {
    const base = createSlideForLayout(item.layout, nextUniqueId('slide'), idx + 1)
    base.kicker = item.kicker
    base.title = item.title
    base.motion = item.motion

    // Resolve gap data values honestly: user value or explicit [待补充] placeholder
    const resolvedGaps = (item.gapData || []).map((g) => ({
      label: g.label,
      text: g.value.trim() ? g.value.trim() : '[待补充]',
    }))

    if (base.layout === 'cover') {
      base.subtitle = item.summary
      if (item.bullets.length >= 2) {
        base.pillars = item.bullets.slice(0, 3).map((b, i) => ({
          code: `P${i + 1}`,
          label: b,
        }))
      }
    } else if (base.layout === 'cards-grid' && item.bullets.length) {
      base.cards = item.bullets.slice(0, 4).map((b, i) => {
        const parts = b.split(/[:：]/)
        return {
          badge: `0${i + 1}`,
          icon: i === 0 ? 'layers' : i === 1 ? 'bolt' : 'box',
          title: parts[0]?.trim().slice(0, 14) || `要点 ${i + 1}`,
          desc: parts.slice(1).join('：').trim() || b,
          highlight: i === 0,
        }
      })
    } else if (base.layout === 'kpi-stepper' && item.kpiItems?.length) {
      base.kpis = item.kpiItems.map((k, i) => ({
        icon: i === 0 ? 'bolt' : i === 1 ? 'shield' : 'check',
        value: k.value,
        label: k.sub ? `${k.label}（${k.sub}）` : k.label,
      }))
    } else if (base.layout === 'scorecard' && item.tableRows && item.tableRows.length >= 2) {
      const header = item.tableRows[0]
      const dataRows = item.tableRows.slice(1)
      base.options = header.slice(1).map((name, i) => ({
        name,
        recommended: i === 1 || /推荐/.test(name),
      }))
      base.rows = dataRows.map((r) => ({
        metric: r[0] || '维度',
        values: r.slice(1),
      }))
      base.verdict = resolvedGaps.length
        ? `核心口径补充：${resolvedGaps.map((g) => `${g.label} ${g.text}`).join(' · ')}`
        : item.summary
    } else if (base.layout === 'compose' && resolvedGaps.length && base.blocks) {
      const textBlk = base.blocks.find((b) => b.type === 'text')
      if (textBlk) {
        textBlk.title = '待确认核心业务口径'
        textBlk.text = resolvedGaps.map((g) => `${g.label}：${g.text}`).join('；')
      }
    } else if (base.layout === 'matrix-2x2' && item.bullets.length >= 4) {
      base.quadrants = item.bullets.slice(0, 4).map((b, i) => {
        const parts = b.split(/[:：]/)
        return {
          tag: `P${i} · 象限`,
          title: parts[0]?.trim().slice(0, 14) || `优先级 ${i + 1}`,
          items: [(parts.slice(1).join('：').trim() || b).slice(0, 26)],
          highlight: i === 0,
          tip: b,
        }
      })
    }

    base.speakerNotes = {
      purpose: `围绕「${item.title}」输出核心结论，支撑现场对齐。`,
      talk: [
        item.speakerNoteSeed || item.summary,
        ...(resolvedGaps.length
          ? [`数据口径备忘：${resolvedGaps.map((g) => `${g.label}=${g.text}`).join('，')}`]
          : []),
      ],
      transition:
        idx === outline.length - 1
          ? '以上是全部汇报内容，欢迎各位提问与决策。'
          : `接下来进入第 ${idx + 2} 页：${outline[idx + 1]?.title || '下一章节'}。`,
    }

    return base
  })

  return {
    schemaVersion: 'ppt-deck.1',
    deckTitle: deckTitle.trim() || outline[0]?.title || '未命名演示文稿',
    headerTag: 'DSH PPT WORKBENCH · V1',
    theme: {
      style: themeStyle,
      family: themeStyle,
      accent,
      paper,
      aspectRatio: '16:9',
      ...(themeStyle === 'custom' && customTokens ? { customTokens } : {}),
    },
    charBudget: {
      targetVisibleCharsPerSlide: '60-110',
      policy: '屏幕仅保留核心结论、关键指标、视觉节点与行动项；详细说明统一下沉至 speakerNotes。',
    },
    presenter: {
      timerMode: 'off',
      countdownMinutes: 15,
      rehearsal: false,
      showNextSlide: true,
    },
    margin: 44,
    globalScale: 100,
    slides,
  }
}

