import { z } from 'zod';
import { BuiltinStyleIdSchema, DeckDocumentSchema } from './deck.schema.js';

const builtinThemeDefaults = {
  swiss: { paper: '#fafaf8', accent: '#1d4ed8' },
  magazine: { paper: '#f6f2ea', accent: '#9f1239' },
  minimal: { paper: '#ffffff', accent: '#1d4ed8' },
  'pitch-dark': { paper: '#0b1220', accent: '#38bdf8' },
  academic: { paper: '#fcfbf7', accent: '#166534' },
  'bento-warm': { paper: '#f7f4ef', accent: '#c2410c' },
} satisfies Record<z.infer<typeof BuiltinStyleIdSchema>, { paper: string; accent: string }>;

type Path = (string | number)[];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function renameAlias(
  object: Record<string, unknown>,
  canonical: string,
  alias: string,
  path: Path,
  ctx: z.RefinementCtx,
): void {
  if (!Object.hasOwn(object, alias)) return;
  if (Object.hasOwn(object, canonical)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [...path, alias],
      message: `Cannot combine ${canonical} and ${alias}`,
    });
    return;
  }
  object[canonical] = object[alias];
  delete object[alias];
}

function normalizeTheme(input: unknown): unknown {
  if (!isObject(input)) return input;
  const { customTokens } = input;
  const style = input.style === undefined ? input.family : input.style;
  const family = input.family === undefined ? input.style : input.family;
  const tokens = isObject(customTokens) ? customTokens : undefined;
  const builtin = BuiltinStyleIdSchema.safeParse(style);
  const defaults = builtin.success ? builtinThemeDefaults[builtin.data] : undefined;

  const defaultPaper = style === 'custom' ? tokens?.paper : defaults?.paper;
  const customAccent = tokens?.accent;
  const defaultAccent = customAccent === undefined ? defaults?.accent : customAccent;

  return {
    ...input,
    style,
    family,
    paper: input.paper === undefined ? defaultPaper : input.paper,
    accent: input.accent === undefined ? defaultAccent : input.accent,
  };
}

function normalizeBlock(input: unknown, path: Path, ctx: z.RefinementCtx): unknown {
  if (!isObject(input) || input.type !== 'chart') return input;
  const block = { ...input };
  if (Object.hasOwn(block, 'values')) {
    if (Object.hasOwn(block, 'series')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [...path, 'values'],
        message: 'Cannot combine series and values',
      });
    } else {
      const name = typeof block.seriesName === 'string' ? block.seriesName.trim() : '';
      // The canonical series schema validates the length and every numeric value.
      block.series = [{ name: name || '数值', data: block.values }];
      delete block.values;
      delete block.seriesName;
    }
  }
  if (Array.isArray(block.series)) {
    block.series = block.series.map((input: unknown, index) => {
      if (!isObject(input)) return input;
      const series = { ...input };
      renameAlias(series, 'data', 'values', [...path, 'series', index], ctx);
      return series;
    });
  }
  return block;
}

function normalizeSlide(input: unknown, index: number, ctx: z.RefinementCtx): unknown {
  if (!isObject(input)) return input;
  const slide = { ...input };
  const path = ['slides', index];
  if (slide.layout === 'funnel') {
    renameAlias(slide, 'stages', 'stagesFunnel', path, ctx);
  }

  const notes = slide.speakerNotes;
  if (isObject(notes) && typeof notes.talk === 'string') {
    slide.speakerNotes = { ...notes, talk: [notes.talk] };
  }

  const blockField =
    slide.layout === 'compose'
      ? 'blocks'
      : slide.layout === 'contrast-split'
        ? 'rightBlocks'
        : undefined;
  if (blockField !== undefined) {
    const blocks = slide[blockField];
    if (Array.isArray(blocks)) {
      slide[blockField] = blocks.map((block: unknown, index) =>
        normalizeBlock(block, [...path, blockField, index], ctx),
      );
    }
  }
  return slide;
}

export const DeckImportSchema = z.preprocess((input, ctx) => {
  if (!isObject(input)) return input;
  return {
    ...input,
    schemaVersion: input.schemaVersion === undefined ? 'ppt-deck.1' : input.schemaVersion,
    theme: normalizeTheme(input.theme),
    slides: Array.isArray(input.slides)
      ? input.slides.map((slide: unknown, index) => normalizeSlide(slide, index, ctx))
      : input.slides,
  };
}, DeckDocumentSchema);

/** Convert supported legacy JSON fields and validate the resulting ppt-deck.1 document. */
export function normalizeDeckInput(input: unknown): z.infer<typeof DeckDocumentSchema> {
  return DeckImportSchema.parse(input);
}
