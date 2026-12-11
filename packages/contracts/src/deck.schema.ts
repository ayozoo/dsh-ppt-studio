import { z } from 'zod';
import { DeckContentIdSchema } from './identifiers.schema.js';

const EditableTextSchema = z
  .string()
  .refine((text) => text.trim().length > 0, 'Expected nonblank text');
const RasterImageSourceSchema = z
  .string()
  .regex(
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/,
    'Expected an embedded PNG, JPEG or WebP image',
  );

function reportDuplicateIds(
  items: readonly { id: string }[],
  field: 'slides' | 'blocks' | 'rightBlocks',
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  items.forEach(({ id }, index) => {
    if (seen.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [field, index, 'id'],
        message: 'ID must be unique in this list',
      });
    }
    seen.add(id);
  });
}

export const BuiltinStyleIdSchema = z.enum([
  'swiss',
  'magazine',
  'minimal',
  'pitch-dark',
  'academic',
  'bento-warm',
]);
export const ThemeStyleIdSchema = z.union([BuiltinStyleIdSchema, z.literal('custom')]);
export const MotionPresetSchema = z.enum([
  'none',
  'fade-up',
  'stagger',
  'zoom-in',
  'slide-left',
  'pop-kpi',
]);
export const MotionConfigSchema = z.union([
  MotionPresetSchema,
  z.object({
    preset: MotionPresetSchema,
    durationMs: z.number().int().min(120).max(2000).optional(),
    staggerMs: z.number().int().min(0).max(400).optional(),
    engine: z.enum(['css', 'animejs']).default('css'),
  }),
]);
export const HexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

// 严格对齐 validate_deck.py _validate_style_overrides
export const StyleOverridesSchema = z
  .object({
    fontFamily: z.enum(['sans', 'serif', 'mono']).optional(),
    fontSize: z.number().min(10).max(96).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    color: HexColorSchema.optional(),
    lineHeight: z.number().min(1.0).max(2.5).optional(),
    letterSpacing: z.number().min(-4).max(20).optional(),
    padding: z.number().min(0).max(64).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    offsetX: z.number().min(-480).max(480).optional(),
    offsetY: z.number().min(-480).max(480).optional(),
    zIndex: z.number().int().min(0).max(50).optional(),
  })
  .strict();

export const SpeakerNotesSchema = z.object({
  purpose: z.string().trim().min(1),
  talk: z.array(z.string().trim().min(1)).min(1),
  transition: z.string().trim().default(''),
});

export const ChartTypeSchema = z.enum(['bar', 'horizontal-bar', 'line', 'donut']);
export const ChartSeriesSchema = z.object({
  name: z.string().min(1),
  data: z.array(z.number().finite()).min(1), // 对齐 build_deck.py render_chart_block
});

const BaseBlock = z.object({
  id: DeckContentIdSchema,
  span: z.union([z.literal(1), z.literal(2)]).default(1),
  title: EditableTextSchema,
  motion: MotionConfigSchema.optional(),
  styleOverrides: StyleOverridesSchema.optional(),
});

export const ComposeBlockSchema = z
  .discriminatedUnion('type', [
    BaseBlock.extend({ type: z.literal('text'), text: EditableTextSchema }),
    BaseBlock.extend({
      type: z.literal('chart'),
      chartType: ChartTypeSchema,
      engine: z.enum(['svg', 'chartjs']).default('svg'),
      unit: z.string().default(''),
      showValues: z.boolean().default(true),
      labels: z.array(z.string().min(1)).min(1),
      series: z.array(ChartSeriesSchema).min(1),
    }),
    BaseBlock.extend({
      type: z.literal('image'),
      src: RasterImageSourceSchema,
      alt: z.string(),
      caption: z.string().optional(),
    }),
    BaseBlock.extend({
      type: z.literal('swimlane'),
      lanes: z.array(z.object({ role: EditableTextSchema, task: EditableTextSchema })).min(1),
      return: z
        .object({
          from: z.number().int().min(0),
          to: z.number().int().min(0),
          label: EditableTextSchema,
        })
        .optional(),
    }),
  ])
  .superRefine((block, ctx) => {
    if (block.type === 'swimlane' && block.return) {
      const { from, to } = block.return;
      if (to >= from || from >= block.lanes.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['return'],
          message: 'Expected 0 <= to < from < lanes.length',
        });
      }
    }
  });

const BaseSlide = z.object({
  id: DeckContentIdSchema,
  motion: MotionConfigSchema.optional(),
  kicker: z.string().default(''),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  styleOverrides: z
    .record(z.enum(['title', 'subtitle', 'kicker', 'body']), StyleOverridesSchema)
    .optional(),
  speakerNotes: SpeakerNotesSchema,
});

const SlideLayoutUnionSchema = z.discriminatedUnion('layout', [
  BaseSlide.extend({
    layout: z.literal('cover'),
    pillars: z
      .array(z.object({ code: z.string(), label: z.string() }))
      .max(4)
      .optional(),
    footerLeft: z.string().optional(),
    footerRight: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('cards-grid'),
    cards: z
      .array(
        z.object({
          badge: z.string(),
          icon: z.string().optional(),
          title: z.string(),
          desc: z.string(),
          highlight: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  BaseSlide.extend({
    layout: z.literal('process-flow'),
    steps: z
      .array(
        z.object({
          icon: z.string().optional(),
          code: z.string(),
          desc: z.string(),
          highlight: z.boolean().optional(),
          tip: z.string().optional(),
        }),
      )
      .min(2)
      .max(6),
    badges: z.array(z.object({ text: z.string(), primary: z.boolean().optional() })).optional(),
    hoverTips: z.boolean().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('kpi-stepper'),
    leftTitle: z.string().optional(),
    rightTitle: z.string().optional(),
    kpis: z
      .array(z.object({ icon: z.string().optional(), value: z.string(), label: z.string() }))
      .min(1)
      .max(4),
    boundaryNote: z.string().optional(),
    stepper: z
      .array(
        z.object({
          step: z.string(),
          title: z.string(),
          status: z.string(),
          highlight: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  BaseSlide.extend({
    layout: z.literal('layered-arch'),
    layers: z
      .array(
        z.object({
          badge: z.string(),
          icon: z.string().optional(),
          title: z.string(),
          desc: z.string(),
          tags: z.array(z.string()),
          highlight: z.boolean().optional(),
        }),
      )
      .min(2)
      .max(5),
    flowBar: z.array(z.string()).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('contrast-split'),
    leftPanel: z.object({
      title: z.string(),
      colALabel: z.string(),
      colBLabel: z.string(),
      colA: z.array(z.string()),
      colB: z.array(z.string()),
    }),
    rightItems: z
      .array(
        z.object({
          rank: z.string(),
          title: z.string(),
          desc: z.string(),
          highlight: z.boolean().optional(),
        }),
      )
      .optional(),
    rightBlocks: z.array(ComposeBlockSchema).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('cycle-ring'),
    centerDiagram: z.enum(['four-step', 'three-arrow']).optional(),
    centerImage: z.object({ src: RasterImageSourceSchema, alt: z.string() }).optional(),
    centerMotion: z.literal('float-in').optional(),
    centerHoverTips: z.boolean().optional(),
    roles: z.array(z.string()).optional(),
    coreTitle: z.string().optional(),
    coreSubtitle: z.string().optional(),
    stages: z
      .array(
        z.object({
          n: z.string(),
          icon: z.string().optional(),
          title: z.string(),
          scope: z.string(),
          active: z.boolean().optional(),
          tip: z.string().optional(),
        }),
      )
      .min(2)
      .max(8),
    banner: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('matrix-2x2'),
    xAxis: z.string().optional(),
    yAxis: z.string().optional(),
    hoverTips: z.boolean().optional(),
    quadrants: z
      .array(
        z.object({
          tag: z.string(),
          title: z.string(),
          items: z.array(z.string()),
          highlight: z.boolean().optional(),
          tip: z.string().optional(),
        }),
      )
      .length(4),
    takeaway: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('funnel'),
    // 对齐 build_deck.py: s.get("stages")；normalizeDeckInput 自动兼容旧 stagesFunnel
    stages: z
      .array(
        z.object({
          label: z.string(),
          value: z.string(),
          rate: z.string(),
          pct: z.number().min(10).max(100),
          highlight: z.boolean().optional(),
        }),
      )
      .min(2)
      .max(6),
    insightsTitle: z.string().optional(),
    insights: z.array(z.object({ title: z.string(), desc: z.string() })).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('scorecard'),
    options: z
      .array(z.object({ name: z.string(), recommended: z.boolean().optional() }))
      .min(1)
      .max(4),
    rows: z
      .array(z.object({ metric: z.string(), values: z.array(z.string()) }))
      .min(1)
      .max(5),
    verdict: z.string().optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('timeline-action'),
    phases: z
      .array(
        z.object({
          num: z.string(),
          name: z.string(),
          tags: z.array(z.string()),
          current: z.boolean().optional(),
        }),
      )
      .min(2)
      .max(5),
    askTitle: z.string().optional(),
    asks: z.array(z.object({ num: z.string(), label: z.string(), detail: z.string() })).optional(),
  }),
  BaseSlide.extend({
    layout: z.literal('compose'),
    blocks: z.array(ComposeBlockSchema).min(1),
  }),
]);

const [firstLayout, ...otherLayouts] = SlideLayoutUnionSchema.options;
export const SlideLayoutSchema = z.enum([
  firstLayout.shape.layout.value,
  ...otherLayouts.map((schema) => schema.shape.layout.value),
]);

export const SlideSchema = SlideLayoutUnionSchema.superRefine((slide, ctx) => {
  if (slide.layout === 'compose') {
    reportDuplicateIds(slide.blocks, 'blocks', ctx);
  }
  if (slide.layout === 'contrast-split' && slide.rightBlocks) {
    reportDuplicateIds(slide.rightBlocks, 'rightBlocks', ctx);
  }
  if (slide.layout === 'cycle-ring' && slide.centerDiagram === 'four-step') {
    if (slide.centerImage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['centerImage'],
        message: 'Four-step rings cannot have a center image',
      });
    }
    const stages = new Set(slide.stages.map(({ n }) => n));
    if (!['01', '02', '03', '04'].every((number) => stages.has(number))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['stages'],
        message: 'Four-step rings require stages 01, 02, 03 and 04',
      });
    }
  }
});

export const CustomThemeTokensSchema = z.object({
  name: z.string(),
  paper: HexColorSchema,
  grey1: HexColorSchema,
  line: HexColorSchema,
  lineSubtle: HexColorSchema,
  textPrimary: HexColorSchema,
  textSecondary: HexColorSchema,
  textHelper: HexColorSchema,
  accent: HexColorSchema,
  accentInk: HexColorSchema,
  fontDisplay: z.enum(['sans', 'serif']),
  radiusCard: z.number().min(0).max(24),
  isDark: z.boolean(),
});

export const DeckThemeSchema = z
  .object({
    style: ThemeStyleIdSchema,
    family: ThemeStyleIdSchema,
    accent: HexColorSchema,
    paper: HexColorSchema,
    aspectRatio: z.literal('16:9').default('16:9'),
    customTokens: CustomThemeTokensSchema.optional(),
  })
  .superRefine((theme, ctx) => {
    if (theme.style !== theme.family) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['family'],
        message: 'Theme family must match style',
      });
    }
  });

export const DeckDocumentSchema = z
  .object({
    schemaVersion: z.literal('ppt-deck.1'),
    sourceMaster: z.string().optional(),
    deckTitle: z.string().min(1).max(200),
    headerTag: z.string().max(80).default(''),
    theme: DeckThemeSchema,
    charBudget: z
      .object({
        targetVisibleCharsPerSlide: z.string().default('60-110'),
        policy: z.string().default('屏幕仅保留核心结论与指标，明细下沉 speakerNotes。'),
      })
      .optional(),
    presenter: z
      .object({
        timerMode: z.enum(['off', 'stopwatch', 'countdown']).default('off'),
        countdownMinutes: z.number().int().min(1).max(180).default(15),
        rehearsal: z.boolean().default(false),
        showNextSlide: z.boolean().default(true),
      })
      .default({ timerMode: 'off', countdownMinutes: 15, rehearsal: false, showNextSlide: true }),
    margin: z.number().min(28).max(64).default(44),
    globalScale: z.number().min(88).max(115).default(100),
    motion: MotionConfigSchema.optional(),
    slides: z.array(SlideSchema).min(1).max(60),
  })
  .superRefine((deck, ctx) => {
    reportDuplicateIds(deck.slides, 'slides', ctx);
  });

export type DeckDocument = z.infer<typeof DeckDocumentSchema>;
export type Slide = z.infer<typeof SlideSchema>;
export type SlideLayout = z.infer<typeof SlideLayoutSchema>;
export type ComposeBlock = z.infer<typeof ComposeBlockSchema>;
