import type { BuiltinStyleId, CustomThemeTokens, DeckTheme, ThemeStyleId } from '@/types/deck'
import { hexToRgb255, isDarkBackground, pickBestInkOnSurface, shadeHex, tintHex } from '@/lib/contrast'

export interface ThemeSpec {
  id: BuiltinStyleId
  name: string
  shortName: string
  englishName: string
  description: string
  bestFor: string[]
  paper: string
  grey1: string
  line: string
  lineSubtle: string
  textPrimary: string
  textSecondary: string
  textHelper: string
  defaultAccent: string
  accentInk: string
  fontDisplay: 'sans' | 'serif'
  radiusCard: number
  isDark: boolean
  topBarHeight: number
  chromeBorder: string
}

export const BUILTIN_THEMES: Record<BuiltinStyleId, ThemeSpec> = {
  swiss: {
    id: 'swiss',
    name: '瑞士国际主义',
    shortName: 'Swiss',
    englishName: 'Swiss Editorial',
    description: '克制网格、无衬线高清晰层级、理性客观，适合商务与技术汇报。',
    bestFor: ['经营复盘', '季度汇报', '架构方案'],
    paper: '#fafaf8',
    grey1: '#f3f4f6',
    line: '#d8dce2',
    lineSubtle: '#e6e9ee',
    textPrimary: '#111418',
    textSecondary: '#4a515c',
    textHelper: '#757d88',
    defaultAccent: '#1d4ed8',
    accentInk: '#ffffff',
    fontDisplay: 'sans',
    radiusCard: 8,
    isDark: false,
    topBarHeight: 5,
    chromeBorder: '1px solid var(--line)',
  },
  magazine: {
    id: 'magazine',
    name: '电子杂志风',
    shortName: 'Magazine',
    englishName: 'Magazine Editorial',
    description: '暖纸底色搭配衬线标题与高辨识度细分割线，具有刊物叙事质感。',
    bestFor: ['品牌故事', '年度趋势', '设计提案'],
    paper: '#f6f2ea',
    grey1: '#efe9dc',
    line: '#d4cab8',
    lineSubtle: '#e5dece',
    textPrimary: '#1a1815',
    textSecondary: '#524c43',
    textHelper: '#7c7468',
    defaultAccent: '#9f1239',
    accentInk: '#ffffff',
    fontDisplay: 'serif',
    radiusCard: 2,
    isDark: false,
    topBarHeight: 4,
    chromeBorder: '1.5px solid var(--text-primary)',
  },
  minimal: {
    id: 'minimal',
    name: '极简强对比',
    shortName: 'Minimal',
    englishName: 'Bold Minimal',
    description: '纯白底色、0px 锐利直角与加粗标题，把注意力锁定在结论本身。',
    bestFor: ['董事会决策', '投资路演', '战略拍板'],
    paper: '#ffffff',
    grey1: '#ffffff',
    line: '#111111',
    lineSubtle: '#d4d4d4',
    textPrimary: '#0a0a0a',
    textSecondary: '#333333',
    textHelper: '#666666',
    defaultAccent: '#1d4ed8',
    accentInk: '#ffffff',
    fontDisplay: 'sans',
    radiusCard: 0,
    isDark: false,
    topBarHeight: 6,
    chromeBorder: '2px solid #0a0a0a',
  },
  'pitch-dark': {
    id: 'pitch-dark',
    name: '暗夜发布会',
    shortName: 'Pitch Dark',
    englishName: 'Pitch Dark Keynote',
    description: '深海夜蓝底色搭配冰蓝高亮与反白字，大屏投影沉浸感强。',
    bestFor: ['新品发布会', '科技 Keynote', 'AI/硬件路演'],
    paper: '#0b1220',
    grey1: '#131c2e',
    line: '#27344c',
    lineSubtle: '#1e293b',
    textPrimary: '#f8fafc',
    textSecondary: '#cbd5e1',
    textHelper: '#94a3b8',
    defaultAccent: '#38bdf8',
    accentInk: '#0b1220',
    fontDisplay: 'sans',
    radiusCard: 10,
    isDark: true,
    topBarHeight: 4,
    chromeBorder: '1px solid var(--line)',
  },
  academic: {
    id: 'academic',
    name: '学术研究报告',
    shortName: 'Academic',
    englishName: 'Academic & Policy',
    description: '象牙纸面、双线眉脚与森林绿强调色，突出论据链与图表严谨度。',
    bestFor: ['行业白皮书', '科研答辩', '政策研究'],
    paper: '#fcfbf7',
    grey1: '#f3f1ea',
    line: '#cfc9bc',
    lineSubtle: '#e5e0d4',
    textPrimary: '#1c1917',
    textSecondary: '#44403c',
    textHelper: '#78716c',
    defaultAccent: '#166534',
    accentInk: '#ffffff',
    fontDisplay: 'serif',
    radiusCard: 4,
    isDark: false,
    topBarHeight: 3,
    chromeBorder: '1.5px double var(--line)',
  },
  'bento-warm': {
    id: 'bento-warm',
    name: '暖灰便当卡片',
    shortName: 'Bento Warm',
    englishName: 'Warm Bento SaaS',
    description: '柔和暖灰画布承托 14px 圆角纯白 Bento 卡片与柔光阴影，轻盈现代。',
    bestFor: ['SaaS 增长复盘', '产品路线图', '团队 OKR'],
    paper: '#f7f4ef',
    grey1: '#ffffff',
    line: '#e4ddd3',
    lineSubtle: '#eee8df',
    textPrimary: '#1c1917',
    textSecondary: '#57534e',
    textHelper: '#78716c',
    defaultAccent: '#c2410c',
    accentInk: '#ffffff',
    fontDisplay: 'sans',
    radiusCard: 14,
    isDark: false,
    topBarHeight: 5,
    chromeBorder: '1px solid var(--line)',
  },
}

export const THEME_LIST: ThemeSpec[] = [
  BUILTIN_THEMES.swiss,
  BUILTIN_THEMES.magazine,
  BUILTIN_THEMES.minimal,
  BUILTIN_THEMES['pitch-dark'],
  BUILTIN_THEMES.academic,
  BUILTIN_THEMES['bento-warm'],
]

export const LIGHT_ACCENT_SWATCHES = [
  { hex: '#1d4ed8', label: '瑞士蓝' },
  { hex: '#9f1239', label: '酒红刊' },
  { hex: '#166534', label: '森林绿' },
  { hex: '#c2410c', label: '暖陶橙' },
  { hex: '#4338ca', label: '深靛紫' },
  { hex: '#0f766e', label: '冷松青' },
]

export const DARK_ACCENT_SWATCHES = [
  { hex: '#38bdf8', label: '冰川蓝' },
  { hex: '#34d399', label: '极光绿' },
  { hex: '#fb923c', label: '琥珀橙' },
  { hex: '#a78bfa', label: '星云紫' },
  { hex: '#f472b6', label: '霓虹粉' },
  { hex: '#facc15', label: '高能黄' },
]

export const LIGHT_TEXT_SWATCHES = [
  { hex: '#0f172a', label: '深墨黑' },
  { hex: '#1e293b', label: '石板灰' },
  { hex: '#1d4ed8', label: '品牌蓝' },
  { hex: '#9f1239', label: '刊物红' },
  { hex: '#166534', label: '学术绿' },
  { hex: '#9a3412', label: '深陶橙' },
  { hex: '#94a3b8', label: '低对比测试灰 (FAIL)' },
]

export const DARK_TEXT_SWATCHES = [
  { hex: '#f8fafc', label: '纯净白' },
  { hex: '#e2e8f0', label: '柔霜白' },
  { hex: '#38bdf8', label: '冰川蓝' },
  { hex: '#34d399', label: '极光绿' },
  { hex: '#fbbf24', label: '琥珀黄' },
  { hex: '#f472b6', label: '星光粉' },
  { hex: '#334155', label: '暗灰测试 (FAIL)' },
]

export interface ResolvedThemeTokens {
  styleId: ThemeStyleId
  name: string
  paper: string
  grey1: string
  line: string
  lineSubtle: string
  textPrimary: string
  textSecondary: string
  textHelper: string
  accent: string
  accentInk: string
  accentDeep: string
  accentBright: string
  accentSoft: string
  fontSans: string
  fontDisplay: string
  radiusCard: number
  isDark: boolean
  topBarHeight: number
  chromeBorder: string
}

export function resolveThemeTokens(theme: DeckTheme): ResolvedThemeTokens {
  const fontSans =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Hiragino Sans", sans-serif'
  const fontSerif = '"Songti SC", "Noto Serif SC", "STSong", Georgia, serif'

  let base: CustomThemeTokens & { topBarHeight?: number; chromeBorder?: string }
  if (theme.style === 'custom' && theme.customTokens) {
    base = theme.customTokens
  } else {
    const spec = BUILTIN_THEMES[(theme.style as BuiltinStyleId) in BUILTIN_THEMES ? (theme.style as BuiltinStyleId) : 'swiss']
    base = {
      name: spec.name,
      paper: theme.paper || spec.paper,
      grey1: spec.grey1,
      line: spec.line,
      lineSubtle: spec.lineSubtle,
      textPrimary: spec.textPrimary,
      textSecondary: spec.textSecondary,
      textHelper: spec.textHelper,
      accent: theme.accent || spec.defaultAccent,
      accentInk: spec.accentInk,
      fontDisplay: spec.fontDisplay,
      radiusCard: spec.radiusCard,
      isDark: spec.isDark,
      topBarHeight: spec.topBarHeight,
      chromeBorder: spec.chromeBorder,
    }
  }

  const accent = theme.accent || base.accent
  const paper = theme.paper || base.paper
  const isDark = isDarkBackground(paper)
  const accentInk = pickBestInkOnSurface(accent)
  const [r, g, b] = hexToRgb255(accent)
  const accentSoft = isDark ? `rgba(${r}, ${g}, ${b}, 0.16)` : tintHex(accent, 0.09)

  return {
    styleId: theme.style,
    name: base.name,
    paper,
    grey1: base.grey1,
    line: base.line,
    lineSubtle: base.lineSubtle,
    textPrimary: base.textPrimary,
    textSecondary: base.textSecondary,
    textHelper: base.textHelper,
    accent,
    accentInk,
    accentDeep: isDark ? shadeHex(accent, 0.72) : shadeHex(accent, 0.62),
    accentBright: shadeHex(accent, 1.24),
    accentSoft,
    fontSans,
    fontDisplay: base.fontDisplay === 'serif' ? fontSerif : fontSans,
    radiusCard: base.radiusCard,
    isDark,
    topBarHeight: base.topBarHeight ?? 4,
    chromeBorder: base.chromeBorder ?? '1px solid var(--line)',
  }
}

export function themeTokensToCssVars(tokens: ResolvedThemeTokens, margin = 44, globalScale = 100): Record<string, string> {
  return {
    '--paper': tokens.paper,
    '--grey-1': tokens.grey1,
    '--line': tokens.line,
    '--line-subtle': tokens.lineSubtle,
    '--text-primary': tokens.textPrimary,
    '--text-secondary': tokens.textSecondary,
    '--text-helper': tokens.textHelper,
    '--accent': tokens.accent,
    '--accent-ink': tokens.accentInk,
    '--accent-deep': tokens.accentDeep,
    '--accent-bright': tokens.accentBright,
    '--accent-soft': tokens.accentSoft,
    '--font-sans': tokens.fontSans,
    '--font-display': tokens.fontDisplay,
    '--radius-card': `${tokens.radiusCard}px`,
    '--slide-pad-x': `${margin}px`,
    '--slide-pad-y': `${Math.round(margin * 0.78)}px`,
    '--slide-scale-font': `${globalScale / 100}`,
  }
}
