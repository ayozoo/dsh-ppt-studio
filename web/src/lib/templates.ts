import type {
  BuiltinStyleId,
  DeckDocument,
  LayoutType,
  MotionPreset,
  Slide,
} from '@/types/deck'
import { BUILTIN_THEMES } from '@/lib/themes'

export interface LayoutCatalogItem {
  id: LayoutType
  name: string
  group: 'narrative' | 'data' | 'compose'
  groupLabel: string
  description: string
}

export const LAYOUT_CATALOG: LayoutCatalogItem[] = [
  // Narrative & Structure
  { id: 'cover', name: '封面页 (cover)', group: 'narrative', groupLabel: '叙事与结构', description: '主副标题 + 三大亮点支柱' },
  { id: 'cards-grid', name: '多列卡片 (cards-grid)', group: 'narrative', groupLabel: '叙事与结构', description: '3–4 列并列论点与标签卡片' },
  { id: 'process-flow', name: '横向流程 (process-flow)', group: 'narrative', groupLabel: '叙事与结构', description: '4 步端到端串联与状态条' },
  { id: 'layered-arch', name: '分层架构 (layered-arch)', group: 'narrative', groupLabel: '叙事与结构', description: '三层架构卡片与底部流向条' },
  { id: 'contrast-split', name: '左右对照 (contrast-split)', group: 'narrative', groupLabel: '叙事与结构', description: '现状 vs 目标对比 + 优先级条' },
  { id: 'timeline-action', name: '时间轴与行动 (timeline-action)', group: 'narrative', groupLabel: '叙事与结构', description: '三阶段里程碑 + 决策请求框' },
  // Data & Analysis
  { id: 'kpi-stepper', name: '指标与进度 (kpi-stepper)', group: 'data', groupLabel: '分析与数据', description: '大号 KPI 指标 + 阶段推进条' },
  { id: 'cycle-ring', name: '环形闭环图 (cycle-ring)', group: 'data', groupLabel: '分析与数据', description: '中心四步循环矢量环 + 悬浮提示' },
  { id: 'matrix-2x2', name: '2×2 矩阵 (matrix-2x2)', group: 'data', groupLabel: '分析与数据', description: '战略四象限 + 悬浮深度提示' },
  { id: 'funnel', name: '转化漏斗 (funnel)', group: 'data', groupLabel: '分析与数据', description: '65/35 漏斗阶梯 + 归因洞察卡' },
  { id: 'scorecard', name: '对比计分卡 (scorecard)', group: 'data', groupLabel: '分析与数据', description: '≤ 5×5 多方案评估对比表' },
  // Free Composition
  { id: 'compose', name: '自由组合页 (compose)', group: 'compose', groupLabel: '自由编排', description: '文字 / 4 种 SVG 图表 / 图片 / 泳道' },
]

export const MOTION_CATALOG: Array<{ id: MotionPreset; name: string; desc: string }> = [
  { id: 'none', name: '静止 (none)', desc: '无入场动效，保持静态' },
  { id: 'fade-up', name: '上浮淡入 (fade-up)', desc: '内容自下而上克制浮现' },
  { id: 'stagger', name: '错峰依次 (stagger)', desc: '卡片/节点按 80ms 节奏依次出现' },
  { id: 'zoom-in', name: '聚焦缩放 (zoom-in)', desc: '轻微放大聚焦核心视觉区' },
  { id: 'slide-left', name: '横向切入 (slide-left)', desc: '自右向左滑入，适合数据对照' },
  { id: 'pop-kpi', name: '指标跃出 (pop-kpi)', desc: '大号 KPI 数字弹性凸显' },
]

export function createSlideForLayout(layout: LayoutType, id: string, indexHint = 1): Slide {
  const numTag = String(indexHint).padStart(2, '0')
  switch (layout) {
    case 'cover':
      return {
        id,
        layout: 'cover',
        motion: 'fade-up',
        kicker: `${numTag} · EXECUTIVE BRIEFING`,
        title: '以确定性工程门禁加速核心业务交付',
        subtitle: '2026 年度战略复盘、核心经营指标与下一阶段资源拍板',
        pillars: [
          { code: 'P1', label: '双层契约驱动' },
          { code: 'P2', label: 'WCAG + APCA 零妥协' },
          { code: 'P3', label: '多端一次成稿' },
        ],
        footerLeft: 'DSH PPT Workbench',
        footerRight: '2026 Q4',
        speakerNotes: {
          purpose: '开场 30 秒建立核心叙事与三项战略锚点。',
          talk: ['欢迎各位，今天聚焦三个关键主题：契约化工程交付、视觉可读性门禁与多格式一键落盘。'],
          transition: '接下来进入核心现状与增长驱动拆解。',
        },
      }
    case 'cards-grid':
      return {
        id,
        layout: 'cards-grid',
        motion: 'stagger',
        kicker: `${numTag} · CORE DRIVERS`,
        title: '三引擎协同驱动企业级工作区持续扩张',
        cards: [
          { badge: '主力 · 68%', icon: 'layers', title: '大客户席位扩容', desc: '活跃工作区均值从 14 增至 23 个，净留存达 128%。', highlight: true },
          { badge: '效率 · 21%', icon: 'bolt', title: 'Harness 自动编排', desc: '标准审核流程自动化生成，人工返工减少 62%。' },
          { badge: '生态 · 11%', icon: 'box', title: '母版资产沉淀', desc: '企业自定义母版沉淀 140+ 套，跨团队复用翻倍。' },
        ],
        speakerNotes: {
          purpose: '用三张结构化卡片拆解核心增长动因。',
          talk: ['本季度 68% 的增量来自头部企业工作区扩容，自动化编排与母版沉淀共同构成第二曲线。'],
          transition: '下面看端到端自动化交付流水线的运转方式。',
        },
      }
    case 'process-flow':
      return {
        id,
        layout: 'process-flow',
        motion: 'stagger',
        hoverTips: true,
        kicker: `${numTag} · DELIVERY PIPELINE`,
        title: '四段式确定性流水线保障内容与版式零漂移',
        steps: [
          { icon: 'search', code: '01 需求解析', desc: '抽取大纲与缺口数据', tip: '自动识别未确认财务指标并强制人工补全，杜绝幻觉数字。' },
          { icon: 'layers', code: '02 双层成稿', desc: '生成 ppt-deck.1', highlight: true, tip: '严格区分屏幕 60-110 字结论与 speakerNotes 详细口播。' },
          { icon: 'shield', code: '03 门禁校验', desc: 'WCAG + APCA 实测', tip: 'validate_deck.py 逐页拦截低对比度与超长文本。' },
          { icon: 'check', code: '04 多端交付', desc: 'HTML / PDF / PPTX', tip: '支持纯净展示版 HTML 与企业母版原生 OOXML 回填。' },
        ],
        badges: [
          { text: '确定性校验 100% 覆盖', primary: true },
          { text: '单页局部修正零漂移' },
          { text: '支持双屏演讲同步' },
        ],
        speakerNotes: {
          purpose: '说明从输入到交付的四步工程闭环。',
          talk: ['每一步都有清晰输入输出与机器可验证的门禁，确保最终成品不出现字体崩坏或对比度失效。'],
          transition: '下面通过核心 KPI 与阶段推进表展示实际收益。',
        },
      }
    case 'kpi-stepper':
      return {
        id,
        layout: 'kpi-stepper',
        motion: 'pop-kpi',
        kicker: `${numTag} · KPI & MILESTONES`,
        title: '核心效率指标全面超预期，四阶段稳步收口',
        leftTitle: '核心量化结果',
        rightTitle: '季度里程碑进度',
        kpis: [
          { icon: 'bolt', value: '$14.8M', label: '季度 ARR（同比 +24.1%）' },
          { icon: 'shield', value: '99.98%', label: '平台核心可用性 SLA' },
          { icon: 'check', value: '2.4×', label: '汇报交付提效倍数' },
        ],
        boundaryNote: '口径：截至 Q4 末全量生产工作区审计数据',
        stepper: [
          { step: '01', title: '双层契约与 6 主题基线', status: '已完成' },
          { step: '02', title: 'WCAG + APCA 实时门禁', status: '已完成' },
          { step: '03', title: '企业母版 OOXML 回填', status: '进行中', highlight: true },
          { step: '04', title: '全员工作台灰度推广', status: 'Q1 规划' },
        ],
        speakerNotes: {
          purpose: '左侧锚定经营数字，右侧对齐当前落地所处阶段。',
          talk: ['截至本季度末 ARR 达 1480 万美元，系统可用性 99.98%，母版回填引擎已进入收尾联调。'],
          transition: '接下来从系统架构视角说明三层职责划分。',
        },
      }
    case 'layered-arch':
      return {
        id,
        layout: 'layered-arch',
        motion: 'stagger',
        kicker: `${numTag} · ARCHITECTURE`,
        title: '三层解耦架构兼顾高自由度编排与企业合规',
        layers: [
          { badge: 'L1 · 交互层', icon: 'layers', title: 'DSH 工作台插件', desc: '16:9 光学纯净画布与选区 Agent 局部修正。', tags: ['Liquid Glass', '双屏同步'] },
          { badge: 'L2 · 契约层', icon: 'code', title: 'ppt-deck.1 源稿', desc: '单页骨架、矢量图表与三段式口播结构分离。', tags: ['JSON Schema', 'Undo 栈'], highlight: true },
          { badge: 'L3 · 治理层', icon: 'shield', title: '确定性校验与导出', desc: 'WCAG+APCA、字数红线与母版回填自动验收。', tags: ['validate_deck', 'OOXML'] },
        ],
        flowBar: ['自然语言 / MD / 母版', '大纲审批闸门', 'ppt-deck.1', '多端交付成品'],
        speakerNotes: {
          purpose: '阐述三层解耦设计如何保证长期可演进。',
          talk: ['交互、契约与治理三层彻底解耦，任何主题或导出目标变化都不影响底层源稿数据。'],
          transition: '再对比新旧工作流在投入与质量上的本质差异。',
        },
      }
    case 'contrast-split':
      return {
        id,
        layout: 'contrast-split',
        motion: 'fade-up',
        kicker: `${numTag} · BEFORE VS AFTER`,
        title: '剥离手工排版返工，保留结构化资产沉淀',
        leftPanel: {
          title: '工作流重构边界',
          colALabel: '剥离 / 现状痛点',
          colBLabel: '保留 / 目标机制',
          colA: ['手工对齐文本框与字号', '无对比度检查导致投影发灰', '演示稿与讲稿分散维护'],
          colB: ['12 套结构化骨架自动排版', 'WCAG+APCA 实时门禁护航', '双层 JSON 一份源稿多端同步'],
        },
        rightItems: [
          { rank: '01', title: '零排版漂移', desc: '选区局部改写仅影响目标块，锁定其余布局稳定。', highlight: true },
          { rank: '02', title: '合规母版直出', desc: '保留企业 .potx 槽位与字体资产，原生可编辑。' },
          { rank: '03', title: '演讲即兴可控', desc: '独立观众屏支持黑屏、激光笔与红圈标注实时同步。' },
        ],
        speakerNotes: {
          purpose: '用左右对照清晰界定淘汰做法与保留资产。',
          talk: ['我们不是再造一个重型画图工具，而是把手工调对齐的耗时剥离，把精力留给结论与决策。'],
          transition: '下面看四步闭环如何在项目周期中持续运转。',
        },
      }
    case 'cycle-ring':
      return {
        id,
        layout: 'cycle-ring',
        motion: 'zoom-in',
        kicker: `${numTag} · CLOSED LOOP`,
        title: '四步闭环持续沉淀组织级演示知识资产',
        centerDiagram: 'four-step',
        centerHoverTips: true,
        stages: [
          { n: '01', icon: 'search', title: '输入收敛', scope: 'MD / 需求 / 母版统一入库', active: true, tip: '自动提取企业色板、字体栈并标注缺口业务指标。' },
          { n: '02', icon: 'layers', title: '画布精修', scope: '选区排版与 Agent 局部改写', tip: '支持 4 种矢量 SVG 图表与 6 种声明式入场动效。' },
          { n: '03', icon: 'shield', title: '门禁验收', scope: 'WCAG+APCA 与字数密度校验', active: true, tip: '低于 4.5:1 或 Lc 60 自动告警并提供一键安全色修复。' },
          { n: '04', icon: 'refresh', title: '复盘沉淀', scope: '排练耗时与源稿 JSON 回流', tip: '导出同步源稿 slides.json 供下季度直接复用迭代。' },
        ],
        banner: '每一份汇报均同步留存结构化源稿，避免资产沉睡在不可检索的静态文件中。',
        speakerNotes: {
          purpose: '展示从起稿、精修、验收到复盘沉淀的完整闭环。',
          talk: ['鼠标悬浮中心环各象限可展开细粒度说明，展示团队如何把单次汇报变成持续复用的资产。'],
          transition: '接下来进入四象限优先级与资源排期。',
        },
      }
    case 'matrix-2x2':
      return {
        id,
        layout: 'matrix-2x2',
        motion: 'stagger',
        hoverTips: true,
        kicker: `${numTag} · PRIORITY MATRIX`,
        title: '聚焦高价值自动化工作流，收口长尾定制',
        xAxis: '落地速度与确定性 →',
        yAxis: '业务杠杆与影响力 ↑',
        quadrants: [
          { tag: 'P1 · 战略布局', title: '高影响 × 长周期', items: ['企业母版库', '多模态图表校验'], tip: '跨部门统一视觉基线与合规检查，Q1 持续推进。' },
          { tag: 'P0 · 立即投入', title: '高影响 × 快落地', items: ['DSH 液态玻璃工作台', 'Agent 局部修正'], highlight: true, tip: '集中 60% 研发资源，本季度完成全链路交付上线。' },
          { tag: 'P3 · 暂缓收口', title: '低影响 × 高维护', items: ['手工静态模板', '零散离线脚本'], tip: '统一迁移至 ppt-deck.1 契约，停止增量维护。' },
          { tag: 'P2 · 顺手优化', title: '中影响 × 快落地', items: ['演讲者偏好同步', '快捷指令集'], tip: '随日常迭代增量交付，不占用核心排期。' },
        ],
        takeaway: '决策结论：P0 两项能力占据 60% 核心研发投入，其余项按象限节奏排期。',
        speakerNotes: {
          purpose: '通过四象限帮助管理层迅速对齐资源投向。',
          talk: ['右上象限是本季度绝对重心：工作台上线与选区 Agent 闭环；左下手工模板正式收口。'],
          transition: '下面看转化漏斗中的关键损耗节点。',
        },
      }
    case 'funnel':
      return {
        id,
        layout: 'funnel',
        motion: 'stagger',
        kicker: `${numTag} · CONVERSION FUNNEL`,
        title: '标准化模板接入可将汇报定稿转化率提升至 72%',
        stagesFunnel: [
          { label: '发起汇报草稿会话', value: '1,280 次', rate: '100%', pct: 100 },
          { label: '通过大纲与缺口数据审批', value: '1,040 次', rate: '81%', pct: 76 },
          { label: '通过 WCAG + APCA 质量门禁', value: '920 次', rate: '72%', pct: 54, highlight: true },
        ],
        insightsTitle: '关键归因洞察',
        insights: [
          { title: '大纲闸门前置纠偏', desc: '先定结构与缺口数据，减少 58% 中途推倒重来。' },
          { title: '一键安全色消除卡点', desc: '暗色主题自动反白修复，门禁通过率提升 31%。' },
        ],
        speakerNotes: {
          purpose: '用 65/35 漏斗与归因卡展示工作台对交付转化率的拉动。',
          talk: ['1280 次起稿中有 920 次一次通过全部质量门禁并交付，核心杠杆在于大纲前置与自动安全色。'],
          transition: '再通过对比计分卡对三种落地策略做横向打分。',
        },
      }
    case 'scorecard':
      return {
        id,
        layout: 'scorecard',
        motion: 'fade-up',
        kicker: `${numTag} · OPTION SCORECARD`,
        title: '推荐采用「双层 JSON + 企业母版回填」混合交付模式',
        options: [
          { name: '纯手工 PPT' },
          { name: '双层 JSON + 母版回填（推荐）', recommended: true },
          { name: '纯截图导出' },
        ],
        rows: [
          { metric: '单份成稿耗时', values: ['6.5 小时', '45 分钟', '30 分钟'] },
          { metric: 'PPTX 二次可编辑', values: ['原生可改', '原生回填可改', '不可编辑'] },
          { metric: '对比度合规保障', values: ['人工目检', 'WCAG+APCA 自动', '无校验'] },
          { metric: '演讲双屏与动效', values: ['基础', '独立观众屏+标注', '不支持'] },
        ],
        verdict: '混合模式同时兼顾 45 分钟高效成稿与企业原生 PPTX 二次编辑能力。',
        speakerNotes: {
          purpose: '严格在 5×5 密度红线内横向比较三种方案，促成拍板。',
          talk: ['中间推荐方案把成稿时间从 6.5 小时压缩到 45 分钟，同时保持 PPTX 原生可编辑与自动对比度门禁。'],
          transition: '最后用时间轴明确实施节奏与本次决策请求。',
        },
      }
    case 'timeline-action':
      return {
        id,
        layout: 'timeline-action',
        motion: 'stagger',
        kicker: `${numTag} · ROADMAP & ASKS`,
        title: '三阶段推进工作台落地与本次会议拍板事项',
        phases: [
          { num: 'M1', name: '插件灰度试运行', tags: ['DSH 工作台', '6 视觉体系'], current: true },
          { num: 'M2', name: '企业母版全量接入', tags: ['12 版式回填', '门禁拦截'] },
          { num: 'M3', name: '组织资产沉淀闭环', tags: ['样板画廊', '排练度量'] },
        ],
        askTitle: '需本次会议明确拍板',
        asks: [
          { num: '01', label: '发布准出', detail: '批准 DSH PPT Workbench v1 进入团队灰度试用' },
          { num: '02', label: '母版共建', detail: '由品牌团队提供 3 套标准 .potx 母版纳入内置库' },
        ],
        speakerNotes: {
          purpose: '清晰收口推进时间表并拿到明确资源与审批拍板。',
          talk: ['未来三个月分灰度、母版接入和资产沉淀三步推进，今天需要确认灰度准出与品牌母版共建两项事项。'],
          transition: '以上是全部汇报内容，欢迎各位提问与拍板。',
        },
      }
    default:
      return {
        id,
        layout: 'compose',
        motion: 'stagger',
        kicker: `${numTag} · DATA COMPOSITION`,
        title: '近四个季度效率跃升与核心贡献结构拆解',
        blocks: [
          {
            id: `chart-${id}`,
            type: 'chart',
            span: 1,
            motion: 'zoom-in',
            chartType: 'bar',
            title: '季度自动化交付占比（%）',
            unit: '%',
            showValues: true,
            labels: ["Q1'26", "Q2'26", "Q3'26", "Q4'26"],
            series: [{ name: '自动化占比', data: [48, 61, 74, 86] }],
          },
          {
            id: `text-${id}`,
            type: 'text',
            span: 1,
            motion: 'slide-left',
            title: '核心归因：双层契约与选区局部修订',
            text: '自动化交付占比四个季度连续抬升至 86%，选区 Agent 局部修正让返工耗时下降 62%，全稿一次通过 WCAG + APCA 校验。',
          },
        ],
        speakerNotes: {
          purpose: '通过矢量 SVG 图表与核心结论块并排呈现关键趋势。',
          talk: ['左侧柱状图清晰展示了四个季度的爬坡曲线，右侧提炼了背后的两个核心工程抓手。可在右侧检查器自由切换 4 种图表类型。'],
          transition: '接下来进入下一章节分析。',
        },
      }
  }
}

export function createInitialDeck(): DeckDocument {
  return {
    schemaVersion: 'ppt-deck.1',
    deckTitle: 'Q4 平台规模化与运营效率汇报',
    headerTag: 'DSH PPT WORKBENCH · Q4',
    theme: {
      style: 'swiss',
      family: 'swiss',
      accent: BUILTIN_THEMES.swiss.defaultAccent,
      paper: BUILTIN_THEMES.swiss.paper,
      aspectRatio: '16:9',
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
    slides: [
      {
        id: 'slide-01',
        layout: 'cover',
        motion: 'fade-up',
        kicker: '01 · EXECUTIVE BRIEFING',
        title: '加速平台规模化与运营效率跃升',
        subtitle: '2026 Q4 架构演进、核心指标与下季路线图',
        pillars: [
          { code: 'P1', label: '算力底座 · 延迟 -38%' },
          { code: 'P2', label: '质量门禁 · 覆盖 96%' },
          { code: 'P3', label: 'AI 编排 · 提效 2.4×' },
        ],
        footerLeft: 'DSH 工程团队',
        footerRight: '2026 Q4',
        speakerNotes: {
          purpose: '30 秒建立汇报基调：用核心增长数字和三大战略支柱拉开序幕。',
          talk: [
            '各位好，今天用 10 分钟汇报 Q4 平台在规模化扩张与工程效率上的关键进展。',
            '核心结论是：ARR 突破 1480 万美元，同时系统可用性保持在 99.98%。',
          ],
          transition: '下面先看本季度业务扩张的三大增长引擎。',
        },
      },
      {
        id: 'slide-02',
        layout: 'cards-grid',
        motion: 'stagger',
        kicker: '02 · MARKET DYNAMICS',
        title: '三引擎协同驱动企业工作区扩张',
        cards: [
          { badge: '主力 68%', icon: 'layers', title: '大客席位扩容', desc: '单客活跃增至 23 个，净留存 128%。', highlight: true },
          { badge: '杠杆 21%', icon: 'bolt', title: 'AI 自动编排', desc: 'Harness 自动出稿，返工降 62%。' },
          { badge: '增量 11%', icon: 'box', title: '模板市场复利', desc: '沉淀母版 140+ 套，复用翻倍。' },
        ],
        speakerNotes: {
          purpose: '用三张结构化卡片拆解增长来源，避免堆砌大段文字。',
          talk: [
            '从增长归因来看，本季度 68% 的增量来自企业级工作区扩容。',
            '自助转化与模板生态共同构成了高复利的第二增长曲线。',
          ],
          transition: '接着用动态矢量图表拆解四个季度的效率爬坡与构成。',
        },
      },
      {
        id: 'slide-03',
        layout: 'compose',
        motion: 'stagger',
        kicker: '03 · PERFORMANCE METRICS',
        title: '平台运营效率跃升至 84.2%，核心指标全面达标',
        blocks: [
          {
            id: 'eff-chart',
            type: 'chart',
            span: 1,
            motion: 'zoom-in',
            chartType: 'donut',
            title: '运营效率提升贡献结构（%）',
            unit: '%',
            showValues: true,
            labels: ['自动化编排', '弹性调度', '母版复用', '人工兜底'],
            series: [{ name: '贡献占比', data: [42, 28, 18, 12] }],
          },
          {
            id: 'eff-summary',
            type: 'text',
            span: 1,
            motion: 'slide-left',
            title: '核心成果：ARR $14.8M · 可用性 99.98%',
            text: '自动化编排与弹性调度合计贡献 70% 效率增量；活跃工作区突破 420 万，季度零 P0 级服务降级。',
          },
        ],
        speakerNotes: {
          purpose: '用矢量环形图与核心经营锚点直观展示效率结构与硬核成绩单。',
          talk: [
            '左侧环形图展示了效率提升的构成：自动化编排占 42%，弹性调度占 28%。',
            '右侧汇总了本季度硬核成绩单：ARR 达 1480 万美元，可用性 99.98%，活跃工作区超 420 万。',
          ],
          transition: '最后看 Q1 的资源优先级四象限与关键拍板。',
        },
      },
      {
        id: 'slide-04',
        layout: 'matrix-2x2',
        motion: 'stagger',
        hoverTips: true,
        kicker: '04 · Q1 PRIORITY',
        title: '聚焦高价值自动化流，收口长尾定制',
        xAxis: '落地速度 →',
        yAxis: '影响力 ↑',
        quadrants: [
          { tag: 'P1 布局', title: '高影响·长周期', items: ['母版库', '图表校验'], tip: '统一跨部门品牌视觉与合规检查标准。' },
          { tag: 'P0 投入', title: '高影响·快落地', items: ['工作台', '局部修正'], highlight: true, tip: '占 60% 核心研发资源，本季度正式发布。' },
          { tag: 'P3 收口', title: '低影响·高维护', items: ['旧模板', '离散脚本'], tip: '全面迁移至 ppt-deck.1 契约并收口维护。' },
          { tag: 'P2 优化', title: '中影响·快落地', items: ['演讲同步', '快捷键'], tip: '随双周版本迭代增量交付。' },
        ],
        takeaway: 'P0 锁定 60% 投入，其余按象限排期。',
        speakerNotes: {
          purpose: '收尾决策页：用四象限明确 Q1 必须立即投入的高杠杆事项。',
          talk: [
            '最后是下一季度的资源排期。右上象限两项——DSH PPT 工作台上线与企业母版自动化回填——将占用 60% 的核心研发资源。',
          ],
          transition: '以上是本次 Q4 汇报的全部内容，欢迎各位拍板与交流。',
        },
      },
    ],
  }
}

export interface GalleryStarterTemplate {
  id: string
  title: string
  domain: string
  style: BuiltinStyleId
  accent: string
  gradient: string
  highlights: string[]
  deck: DeckDocument
}

export const LAUNCHPAD_WISH_PRESETS = [
  {
    label: '缺少财务口径（测试缺口数据闸门）',
    audience: '高管决策',
    pages: 4,
    prompt: '帮我准备一份面向董事会的 Q4 业务增长与降本增效汇报，重点讲战略进展、组织提效和明年资源规划。',
  },
  {
    label: '全球 SaaS 季度增长复盘',
    audience: '高管决策',
    pages: 4,
    prompt: '面向管理层汇报全球 SaaS 业务 Q3 增长与留存复盘，突出 ARR 破 $48M、企业客户净留存率 124%、亚太双轮扩张对比与 Q4 预算审批。',
  },
  {
    label: '智能穿戴新品发布会',
    audience: '客户宣讲',
    pages: 4,
    prompt: '面向媒体与消费者发布 Aether Ring 2 智能戒指：暗夜发布会风格，突出 2.4g 钛合金机身、10 天续航曲线、穿戴四象限卡位与 $299 零月费定价。',
  },
]

export const SAMPLE_MARKDOWN = `# CloudPulse Q3 全球 SaaS 增长复盘
> 目标：拆解大客扩张与留存动能，明确 Q4 亚太加速预算与行动节奏

## 为什么 Q3 净增 ARR 能实现连续四季度提速？
> 口播：本季度净增 ARR 达到 590 万美元，核心驱动力来自中大型企业多模块加购与自助转化提效。
- 大客结构优化：十万美金以上企业客户贡献 56% 新增收入，续约率稳定在 97% 以上，同时在金融、制造与高科技三大行业实现标杆灯塔案例批量复制，极大缩短了跨区域评估周期。
- 交叉销售提效：新发布的自动化工作流插件在 90 天内被 38% 存量客户增购，客单价提升 18%，客户成功团队将标准部署工期从 6 周压缩到 11 个工作日。
- 获客周期缩短：PLG 产品自助试用将中腰部客户平均成交周期从 74 天压缩至 48 天，营销线索转化率同步提升 9.4 个百分点。

## Q3 核心经营指标达成
- $48.2M | 期末 ARR | 同比增长 41%
- 124% | 企业客户 NDR | 连续三季超 120%
- 11.4月 | CAC 回收周期 | 缩短 2.6 个月

## Q4 亚太扩张方案对比评估
| 评估维度 | 纯直销团队 | PLG + 区域伙伴 | 纯代理分销 |
| --- | --- | --- | --- |
| 首年启动成本 | $2.4M | $0.9M | $0.5M |
| 大客签约周期 | 90 天 | 55 天 | 110 天 |
| 体验一致性 | 高 | 高 | 中 |
| Q4 预期净增 | $1.8M | $2.9M | $1.2M |`

export const HTML_STYLE_PRESETS = [
  {
    label: '深海蓝科技发布 HTML',
    filename: 'deep-ocean-keynote.html',
    code: `<style>
:root {
  --paper: #f2f7fb;
  --grey-1: #ffffff;
  --line: #c7d9ec;
  --text-primary: #0b2545;
  --text-secondary: #3e5c76;
  --accent: #0369a1;
  --font-display: "PingFang SC", sans-serif;
}
</style>`,
  },
  {
    label: '森系翡翠研报 HTML',
    filename: 'emerald-research.html',
    code: `<style>
:root {
  --paper: #f4f8f5;
  --grey-1: #ffffff;
  --line: #cde0d3;
  --text-primary: #102a1d;
  --text-secondary: #3f5d4e;
  --accent: #047857;
  --font-display: "Songti SC", Georgia, serif;
}
</style>`,
  },
  {
    label: '暗夜霓虹工程 HTML',
    filename: 'midnight-eng.html',
    code: `<style>
:root {
  --paper: #0f172a;
  --grey-1: #1e293b;
  --line: #334155;
  --text-primary: #f8fafc;
  --text-secondary: #cbd5e1;
  --accent: #38bdf8;
  --font-display: "PingFang SC", sans-serif;
}
</style>`,
  },
]
