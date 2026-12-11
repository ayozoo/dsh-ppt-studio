export type BuiltinStyleId =
  | 'swiss'
  | 'magazine'
  | 'minimal'
  | 'pitch-dark'
  | 'academic'
  | 'bento-warm'

export type ThemeStyleId = BuiltinStyleId | 'custom'

export type LayoutType =
  | 'cover'
  | 'cards-grid'
  | 'process-flow'
  | 'kpi-stepper'
  | 'layered-arch'
  | 'contrast-split'
  | 'cycle-ring'
  | 'matrix-2x2'
  | 'funnel'
  | 'scorecard'
  | 'timeline-action'
  | 'compose'

export type MotionPreset =
  | 'none'
  | 'fade-up'
  | 'stagger'
  | 'zoom-in'
  | 'slide-left'
  | 'pop-kpi'

export type ChartType = 'bar' | 'horizontal-bar' | 'line' | 'donut'

export type FontFamilyKey = 'sans' | 'serif' | 'mono'

export interface StyleOverrides {
  fontFamily?: FontFamilyKey
  fontSize?: number // [10, 96]
  bold?: boolean // 700 when true
  italic?: boolean
  color?: string // #RRGGBB
  lineHeight?: number // [1.0, 2.5]
  letterSpacing?: number // [-4, 20]
  padding?: number // [0, 64]
  align?: 'left' | 'center' | 'right'
  offsetX?: number // [-480, 480]
  offsetY?: number // [-480, 480]
  zIndex?: number // [0, 50]
}

export interface SpeakerNotes {
  purpose: string
  talk: string[]
  transition: string
}

export interface ChartSeries {
  name: string
  data: number[]
}

export interface SwimlaneRow {
  role: string
  task: string
}

export interface ComposeBlock {
  id: string
  type: 'text' | 'chart' | 'image' | 'swimlane'
  span?: 1 | 2
  title: string
  motion?: MotionPreset
  motionSpec?: { preset: MotionPreset; engine: "css" | "animejs"; durationMs?: number; staggerMs?: number }
  styleOverrides?: StyleOverrides
  // text
  text?: string
  // chart
  chartType?: ChartType
  unit?: string
  showValues?: boolean
  labels?: string[]
  series?: ChartSeries[]
  // image
  src?: string
  alt?: string
  caption?: string
  // swimlane
  lanes?: SwimlaneRow[]
  return?: { from: number; to: number; label: string }
}

export interface Slide {
  id: string
  layout: LayoutType
  motion?: MotionPreset
  motionSpec?: { preset: MotionPreset; engine: "css" | "animejs"; durationMs?: number; staggerMs?: number }
  kicker: string
  title: string
  subtitle?: string
  // cover
  pillars?: Array<{ code: string; label: string }>
  footerLeft?: string
  footerRight?: string
  // cards-grid
  cards?: Array<{ badge: string; icon?: string; title: string; desc: string; highlight?: boolean }>
  // process-flow
  steps?: Array<{ icon?: string; code: string; desc: string; highlight?: boolean; tip?: string }>
  badges?: Array<{ text: string; primary?: boolean }>
  hoverTips?: boolean
  // kpi-stepper
  leftTitle?: string
  rightTitle?: string
  kpis?: Array<{ icon?: string; value: string; label: string }>
  boundaryNote?: string
  stepper?: Array<{ step: string; title: string; status: string; highlight?: boolean }>
  // layered-arch
  layers?: Array<{ badge: string; icon?: string; title: string; desc: string; tags: string[]; highlight?: boolean }>
  flowBar?: string[]
  // contrast-split
  leftPanel?: { title: string; colALabel: string; colBLabel: string; colA: string[]; colB: string[] }
  rightItems?: Array<{ rank: string; title: string; desc: string; highlight?: boolean }>
  rightBlocks?: ComposeBlock[]
  // cycle-ring
  centerDiagram?: 'four-step' | 'three-arrow'
  centerHoverTips?: boolean
  roles?: string[]
  coreTitle?: string
  coreSubtitle?: string
  stages?: Array<{ n: string; icon?: string; title: string; scope: string; active?: boolean; tip?: string }>
  banner?: string
  // matrix-2x2
  xAxis?: string
  yAxis?: string
  quadrants?: Array<{ tag: string; title: string; items: string[]; highlight?: boolean; tip?: string }>
  takeaway?: string
  // funnel
  stagesFunnel?: Array<{ label: string; value: string; rate: string; pct: number; highlight?: boolean }>
  insightsTitle?: string
  insights?: Array<{ title: string; desc: string }>
  // scorecard
  options?: Array<{ name: string; recommended?: boolean }>
  rows?: Array<{ metric: string; values: string[] }>
  verdict?: string
  // timeline-action
  phases?: Array<{ num: string; name: string; tags: string[]; current?: boolean }>
  askTitle?: string
  asks?: Array<{ num: string; label: string; detail: string }>
  // compose
  blocks?: ComposeBlock[]
  // region-level styleOverrides (ppt-deck.1)
  styleOverrides?: Record<string, StyleOverrides>
  // dual-layer speaker notes
  speakerNotes: SpeakerNotes
}

export interface CustomThemeTokens {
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
  fontDisplay: 'sans' | 'serif'
  radiusCard: number
  isDark: boolean
}

export interface PresenterConfig {
  timerMode: 'off' | 'stopwatch' | 'countdown'
  countdownMinutes: number
  rehearsal: boolean
  showNextSlide: boolean
}

export interface DeckTheme {
  style: ThemeStyleId
  family: ThemeStyleId
  accent: string
  paper: string
  aspectRatio: '16:9'
  customTokens?: CustomThemeTokens
}

export interface DeckDocument {
  schemaVersion: 'ppt-deck.1'
  deckTitle: string
  headerTag: string
  theme: DeckTheme
  charBudget: {
    targetVisibleCharsPerSlide: string
    policy: string
  }
  presenter: PresenterConfig
  margin: number // 28..64
  globalScale: number // 88..115
  slides: Slide[]
}

export interface PptxLayoutMapping {
  pptxName: string
  target: LayoutType
  slots: number
  status: '精确映射' | '兼容映射'
}

export interface PptxMasterBinding {
  id: string
  filename: string
  size: string
  masterName: string
  scripts: [string, string]
  tokens: CustomThemeTokens
  layouts: PptxLayoutMapping[]
}

export type ValidationSeverity = 'error' | 'warning' | 'pass'

export interface ValidationIssue {
  id: string
  ruleId: 'structure' | 'viewport' | 'speakerNotes' | 'charBudget' | 'tableBudget' | 'contrast' | 'overrides'
  severity: 'error' | 'warning'
  slideIndex?: number
  slideId?: string
  targetKey?: string // region or block id
  message: string
  suggestion: string
  fixable?: 'contrast' | 'notes' | 'overrides'
}

export interface SlideValidationResult {
  slideId: string
  slideIndex: number
  visibleChars: number
  charLevel: 'pass' | 'warn' | 'fail'
  badge: 'AAA' | 'AA' | 'WARN' | 'ERR'
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
}

export interface DeckValidationSummary {
  status: 'PASS' | 'WARN' | 'FAIL'
  errorCount: number
  warningCount: number
  issues: ValidationIssue[]
  perSlide: SlideValidationResult[]
  accentOnPaper: { wcag: number; apca: number; pass: boolean }
  inkOnAccent: { wcag: number; apca: number; pass: boolean }
  rules: Array<{
    id: string
    title: string
    detail: string
    status: ValidationSeverity
  }>
}

export interface GapDataItem {
  id: string
  label: string
  placeholder: string
  value: string
  usePlaceholder: boolean
}

export interface OutlineDraftItem {
  id: string
  title: string
  layout: LayoutType
  motion: MotionPreset
  kicker: string
  summary: string
  bullets: string[]
  tableRows?: string[][]
  kpiItems?: Array<{ value: string; label: string; sub?: string }>
  speakerNoteSeed: string
  estimatedChars: number
  gapData?: GapDataItem[]
}

export type WorkspaceView = 'canvas' | 'json' | 'presenter'

export interface AgentDiffState {
  status: 'idle' | 'running' | 'review' | 'error'
  instruction: string
  targetSlideId: string
  targetKey: string
  summary: string
  beforeSnapshot?: Slide
  afterSnapshot?: Slide
  showingBefore: boolean
  errorMessage?: string
  wcagReport?: string
}

export interface HarnessStepState {
  id: 'analyze' | 'build' | 'validate' | 'pptx'
  label: string
  script: string
  status: 'idle' | 'running' | 'done' | 'warn' | 'error'
  detail: string
}
