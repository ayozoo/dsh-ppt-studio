import { z } from "zod";
import { DeckDocumentSchema, SlideSchema } from "./deck.schema.js";

export const DraftSpeakerNotesSchema = z
	.object({
		purpose: z.string().default(""),
		talk: z.array(z.string()).default([]),
		transition: z.string().default(""),
	})
	.strict()
	.default({});

const [
	cover,
	cards,
	process,
	kpi,
	layer,
	contrast,
	cycle,
	matrix,
	funnel,
	scorecard,
	timeline,
	compose,
] = SlideSchema.innerType().options;

function withDraftNotes<T extends z.ZodRawShape>(shape: z.ZodObject<T>) {
	return shape.extend({ speakerNotes: DraftSpeakerNotesSchema }).strict();
}

const NormativeNotes = {
	purpose: "draft validation",
	talk: ["draft validation"],
	transition: "",
};
export const DraftSlideSchema = z
	.discriminatedUnion("layout", [
		withDraftNotes(cover),
		withDraftNotes(cards),
		withDraftNotes(process),
		withDraftNotes(kpi),
		withDraftNotes(layer),
		withDraftNotes(contrast),
		withDraftNotes(cycle),
		withDraftNotes(matrix),
		withDraftNotes(funnel),
		withDraftNotes(scorecard).extend({
			options: scorecard.shape.options.element.array().min(1).max(12),
			rows: scorecard.shape.rows.element.array().min(1).max(20),
		}),
		withDraftNotes(timeline),
		withDraftNotes(compose),
	])
	.superRefine((slide, ctx) => {
		// Reuse the existing invariant checks with only the two draft exceptions projected out.
		const check = SlideSchema.safeParse(
			slide.layout === "scorecard"
				? {
						...slide,
						speakerNotes: NormativeNotes,
						options: slide.options.slice(0, 4),
						rows: slide.rows.slice(0, 5),
					}
				: { ...slide, speakerNotes: NormativeNotes },
		);
		if (!check.success)
			for (const issue of check.error.issues) ctx.addIssue(issue);
	});

export const DraftDeckDocumentSchema = DeckDocumentSchema.innerType()
	.extend({
		slides: z.array(DraftSlideSchema).min(1).max(60),
	})
	.strict()
	.superRefine((deck, ctx) => {
		const ids = new Set<string>();
		for (const [index, slide] of deck.slides.entries()) {
			if (ids.has(slide.id))
				ctx.addIssue({
					code: "custom",
					path: ["slides", index, "id"],
					message: "Slide IDs must be unique.",
				});
			ids.add(slide.id);
		}
	});
export type DraftSlide = z.infer<typeof DraftSlideSchema>;
export type DraftDeckDocument = z.infer<typeof DraftDeckDocumentSchema>;
