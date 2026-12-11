import { z } from "zod";
import {
	DeckContentIdSchema,
	HostResourceIdSchema,
	TurnIdSchema,
} from "./identifiers.schema.js";
import {
	AgentSessionSnapshotSchema,
	AgentTurnSchema,
	ModelSelectionSchema,
	SseEventSchema,
} from "./session.schema.js";
import {
	BuiltinStyleIdSchema,
	ComposeBlockSchema,
	DeckDocumentSchema,
	HexColorSchema,
	MotionConfigSchema,
	SlideLayoutSchema,
	StyleOverridesSchema,
} from "./deck.schema.js";
import { DraftDeckDocumentSchema, DraftSlideSchema } from "./draft.schema.js";

export const API_BASE_PATH = "/ppt-studio/api/v1";
export const ENGINE_API_BASE_PATH = "/internal/v1";
export const MAX_TEXT_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_PPTX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const DeckVersionSchema = z.number().int().safe().positive();
export const IdempotencyKeySchema = z
	.string()
	.regex(
		/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
	);
export const DeckETagSchema = z.string().regex(/^"[1-9][0-9]*"$/);
export const IfMatchSchema = DeckETagSchema.transform((tag) =>
	Number(tag.slice(1, -1)),
).pipe(DeckVersionSchema);

export const WriteHeadersSchema = z.object({
	"sec-fetch-site": z.enum(["same-origin", "none"]),
	"idempotency-key": IdempotencyKeySchema.optional(),
});

export const RequiredIdempotencyWriteHeadersSchema =
	WriteHeadersSchema.required({
		"idempotency-key": true,
	});

export const SaveHeadersSchema = WriteHeadersSchema.extend({
	"if-match": IfMatchSchema,
});
export const SseHeadersSchema = z.object({
	"last-event-id": z.string().min(1).optional(),
});

export const REQUIRED_IDEMPOTENCY_ROUTES = [
	"POST /decks",
	"POST /masters/pptx",
	"POST /decks/{id}/agent/turns",
	"POST /decks/{id}/exports",
	"POST /decks/{id}/autofix",
	"POST /launchpad/wish-outline",
] as const;

const RequiredIdempotencyRouteSchema = z.enum(REQUIRED_IDEMPOTENCY_ROUTES);

/** Use the route template relative to the API base, without the query string. */
export function writeHeadersSchemaForRoute(
	method: string,
	routeTemplate: string,
) {
	return RequiredIdempotencyRouteSchema.safeParse(`${method} ${routeTemplate}`)
		.success
		? RequiredIdempotencyWriteHeadersSchema
		: WriteHeadersSchema;
}

export const CreateAgentTurnRequestSchema = z.object({
	slideId: DeckContentIdSchema,
	targetKey: z.string().min(1),
	instruction: z.string().min(1).max(2000),
	preempt: z.boolean().default(false),
});

export const CreateAgentTurnResponseSchema = z.object({
	sessionId: HostResourceIdSchema,
	turnId: TurnIdSchema,
	status: z.literal("running"),
	streamUrl: z.string().min(1),
});

export const CancelAgentTurnResponseSchema = z.object({
	status: z.literal("cancelled"),
});
export const AgentSessionResponseSchema = AgentSessionSnapshotSchema;
export const AgentTurnEventsSchema = SseEventSchema;

export const ApiErrorCodeSchema = z.enum([
	"UNAUTHORIZED",
	"ORIGIN_FORBIDDEN",
	"RATE_LIMITED",
	"INVALID_PAYLOAD",
	"DECK_NOT_FOUND",
	"DECK_VERSION_CONFLICT",
	"AGENT_SESSION_BUSY",
	"VALIDATION_GATE_BLOCKED",
	"PPTX_MASTER_UNBOUND",
	"UNSUPPORTED_FILE_TYPE",
	"FILE_TOO_LARGE",
	"INVALID_ARCHIVE_ZIPBOMB",
	"AGENT_JOB_CANCELLED",
	"LLM_UNAVAILABLE",
	"AGENT_UPSTREAM_TIMEOUT",
	"ENGINE_SIDECAR_UNAVAILABLE",
	"STUDIO_SCRIPT_FAILED",
	"PDF_ENGINE_UNAVAILABLE",
	"INTERNAL_ERROR",
]);
export const ApiErrorDetailsSchema = z.record(z.string(), z.unknown());
export const ApiErrorEnvelopeSchema = z.object({
	error: z.object({
		code: ApiErrorCodeSchema,
		message: z.string().min(1),
		retryable: z.boolean(),
		requestId: z.string().min(1),
		details: ApiErrorDetailsSchema.optional(),
	}),
});

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelopeSchema>;
export type CreateAgentTurnRequest = z.infer<
	typeof CreateAgentTurnRequestSchema
>;
export type CreateAgentTurnResponse = z.infer<
	typeof CreateAgentTurnResponseSchema
>;

// Only statuses whose mappings have already been locked in v1.1.1.
export const API_ERROR_RULES = {
	UNAUTHORIZED: { status: 401, retryable: false },
	ORIGIN_FORBIDDEN: { status: 403, retryable: false },
	INVALID_PAYLOAD: { status: 400, retryable: false },
	DECK_VERSION_CONFLICT: { status: 409, retryable: true },
	AGENT_SESSION_BUSY: { status: 409, retryable: true },
	VALIDATION_GATE_BLOCKED: { status: 422, retryable: false },
	PPTX_MASTER_UNBOUND: { status: 422, retryable: false },
	UNSUPPORTED_FILE_TYPE: { status: 415, retryable: false },
	FILE_TOO_LARGE: { status: 413, retryable: false },
	INVALID_ARCHIVE_ZIPBOMB: { status: 400, retryable: false },
	AGENT_JOB_CANCELLED: { status: 200, retryable: false },
	LLM_UNAVAILABLE: { status: 502, retryable: true },
	AGENT_UPSTREAM_TIMEOUT: { status: 504, retryable: true },
	ENGINE_SIDECAR_UNAVAILABLE: { status: 503, retryable: true },
} as const satisfies Partial<
	Record<ApiErrorCode, { status: number; retryable: boolean }>
>;

// v1 Host request and response models shared with the Workbench client.
export { DraftDeckDocumentSchema, DraftSlideSchema } from "./draft.schema.js";

const iso = z.string().datetime();
const count = z.number().int().nonnegative();
export const GateStatusSchema = z.enum(["PASS", "WARN", "FAIL"]);
export const ValidationSummarySchema = z.object({
	status: GateStatusSchema,
	errorCount: count,
	warningCount: count,
	rawLogs: z.array(z.string()),
	issues: z.array(
		z.object({
			ruleId: z.enum([
				"contrast",
				"charBudget",
				"tableBudget",
				"speakerNotes",
				"structure",
			]),
			severity: z.enum(["warning", "error"]),
			source: z.enum(["validate_deck.py", "engine"]),
			message: z.string(),
			slideIndex: count.optional(),
			slideId: DeckContentIdSchema.optional(),
			targetKey: z.string().optional(),
		}),
	),
});
export const ValidateDeckRequestSchema = z
	.object({
		deck: DraftDeckDocumentSchema.optional(),
		mode: z.enum(["editor", "exported"]).default("editor"),
	})
	.strict();
export const CreateDeckRequestSchema = z
	.object({
		deck: DraftDeckDocumentSchema,
		deckId: HostResourceIdSchema.optional(),
	})
	.strict();
export const SaveDeckRequestSchema = z
	.object({ deck: DraftDeckDocumentSchema })
	.strict();
export const AutofixRequestSchema = z
	.object({
		scopes: z
			.array(z.enum(["contrast", "notes"]))
			.min(1)
			.max(2)
			.refine((scopes) => new Set(scopes).size === scopes.length),
	})
	.strict();
export const EngineAutofixResponseSchema = z.object({
	deck: DraftDeckDocumentSchema,
	fixedCount: count,
	validationSummary: ValidationSummarySchema,
});
export const AutofixResponseSchema = EngineAutofixResponseSchema.extend({
	version: DeckVersionSchema,
});
export const DeckSummarySchema = z.object({
	id: HostResourceIdSchema,
	title: z.string(),
	slideCount: count,
	version: DeckVersionSchema,
	gateStatus: GateStatusSchema,
	errorCount: count,
	updatedAt: iso,
	masterId: HostResourceIdSchema.nullable(),
	boundDshSessionId: z.string().nullable(),
});
export const DeckPayloadSchema = DeckSummarySchema.extend({
	deck: DraftDeckDocumentSchema,
});
export const RevisionListSchema = z.array(
	z.object({
		version: DeckVersionSchema,
		reason: z.string(),
		source: z.enum(["ui", "agent-inline", "dsh-tool", "autofix", "import"]),
		createdAt: iso,
	}),
);
export const BindMasterRequestSchema = z
	.object({ masterId: HostResourceIdSchema.nullable() })
	.strict();
export const BindSessionRequestSchema = z
	.object({ boundDshSessionId: z.string().min(1).max(200).nullable() })
	.strict();
export const DeleteResultSchema = z.object({ ok: z.literal(true) });
export const ExportFormatSchema = z.enum([
	"html-clean",
	"html-editable",
	"pptx",
	"json",
	"pdf",
]);
export const ExportRequestSchema = z
	.object({
		format: ExportFormatSchema,
		acknowledgeWarnings: z.boolean().default(false),
	})
	.strict();
export const OoxmlReportSchema = z.object({
	engine: z.literal("ooxml"),
	slideCount: count,
	notesSlideCount: count,
});
export const ExportResponseSchema = z.object({
	id: HostResourceIdSchema,
	deckId: HostResourceIdSchema,
	deckVersion: DeckVersionSchema,
	format: ExportFormatSchema,
	filename: z.string(),
	contentType: z.string(),
	sizeBytes: count,
	sha256: z.string().regex(/^[a-f0-9]{64}$/),
	acknowledgeWarnings: z.boolean(),
	validationSummary: ValidationSummarySchema,
	downloadUrl: z.string(),
	expiresAt: iso,
	pdfEngine: z.literal("client-print").optional(),
	ooxmlReport: OoxmlReportSchema.optional(),
});
export const MarkdownRequestSchema = z
	.object({
		markdown: z.string().min(1),
		splitBy: z.enum(["h2", "hr"]).default("h2"),
		sinkLongTextToNotes: z.boolean().default(true),
		style: BuiltinStyleIdSchema.default("swiss"),
		accent: HexColorSchema.optional(),
	})
	.strict();
export const MarkdownResponseSchema = z.object({
	deck: DeckDocumentSchema,
	outlineMarkdown: z.string(),
});
export const AnalyzeHtmlRequestSchema = z
	.object({
		source: z.string().min(1),
		format: z.enum(["html", "css"]).default("html"),
	})
	.strict();
export const HtmlAnalysisSchema = z.object({
	sourceType: z.literal("html"),
	sourceFile: z.string(),
	slide_count: count,
	theme: z.object({
		detected_accent: HexColorSchema,
		detected_paper: HexColorSchema,
		detected_font: z.string(),
		recommended_style: BuiltinStyleIdSchema,
		recommended_accent: HexColorSchema,
		accent_contrast_ok: z.boolean(),
		recommended_accent_safe: HexColorSchema,
		contrast_metrics: z.object({
			wcag_on_paper: z.number(),
			apca_on_paper: z.number(),
			wcag_white_on_accent: z.number(),
			apca_white_on_accent: z.number(),
		}),
	}),
	slides: z.array(
		z.object({
			index: count,
			title: z.string(),
			visible_chars: count,
			has_table: z.boolean(),
			has_svg: z.boolean(),
			recommended_layout: SlideLayoutSchema,
		}),
	),
});
export const GallerySchema = z.object({
	version: z.string(),
	license: z.string(),
	description: z.string(),
	styles: z.array(
		z.object({
			id: BuiltinStyleIdSchema,
			name: z.string(),
			defaultAccent: HexColorSchema,
			paper: HexColorSchema,
			bestFor: z.array(z.string()),
			description: z.string(),
		}),
	),
	starterTemplates: z.array(
		z.object({
			id: HostResourceIdSchema,
			title: z.string(),
			domain: z.string(),
			style: BuiltinStyleIdSchema,
			accent: HexColorSchema,
			path: z.string(),
			highlights: z.array(z.string()),
		}),
	),
	externalMitEcosystems: z.array(
		z.object({
			name: z.string(),
			license: z.string(),
			url: z.string(),
			usage: z.string(),
		}),
	),
});
const dimension = z.number().nullable();
const size = z.object({ width_in: dimension, height_in: dimension });
const nullableText = z.string().nullable();
const slot = z.object({ idx: count, type: z.string(), name: z.string() });
const layoutInfo = z.object({
	layout_index: count,
	name: z.string(),
	file: z.string(),
});
const slotLayout = z.object({
	layout_index: count,
	title_idx: count,
	body_idx: count.nullable(),
	subtitle_idx: count.nullable(),
	left_body_idx: count.nullable(),
	right_body_idx: count.nullable(),
});
const SlotMappingSchema = z.object({
	template: nullableText,
	slide_size: size.nullable(),
	default_layout: slotLayout,
	by_layout: z.record(SlideLayoutSchema, slotLayout),
	available_layouts: z.array(
		layoutInfo.extend({ placeholders: z.array(slot) }),
	),
});
export const AnalyzePptxResponseSchema = z.object({
	filename: z.string(),
	blueprint: z.object({
		schemaVersion: z.literal("reference-blueprint.1"),
		source_pptx: z.string(),
		slide_size: size.extend({ aspect_ratio: nullableText }),
		slide_count: count,
		avg_visible_chars: count,
		theme: z.object({
			colors: z.record(HexColorSchema),
			fonts: z.object({
				major_latin: nullableText,
				minor_latin: nullableText,
				major_ea: nullableText,
				minor_ea: nullableText,
			}),
			recommended_style: BuiltinStyleIdSchema,
			recommended_accent: HexColorSchema,
			recommended_accent_safe: HexColorSchema,
			accent_contrast_ok: z.boolean(),
			accent_wcag_on_paper: dimension,
			accent_apca_on_paper: dimension,
		}),
		slides: z.array(
			z.object({
				index: z.number().int(),
				source_layout: nullableText,
				title: z.string(),
				visible_chars: count,
				text_boxes: count,
				bullet_count: count,
				tables: z.array(z.object({ rows: count, cols: count })),
				images: count,
				charts: count,
				has_speaker_notes: z.boolean(),
				speaker_notes_chars: count,
				recommended_layout: SlideLayoutSchema,
				sample_points: z.array(z.string()),
			}),
		),
	}),
	layouts: z.object({
		template: z.string(),
		slide_size: size,
		layout_count: count,
		layouts: z.array(
			layoutInfo.extend({
				placeholders: z.array(
					slot.extend({
						left_in: dimension,
						top_in: dimension,
						width_in: dimension,
						height_in: dimension,
					}),
				),
			}),
		),
	}),
	slotMapping: SlotMappingSchema,
});
export const MasterResponseSchema = AnalyzePptxResponseSchema.extend({
	id: HostResourceIdSchema,
	sizeBytes: count,
	sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const UploadMasterRequestSchema = z.object({
	master: z.string().describe("Raw .pptx or .potx multipart file"),
});
export const SetModelRequestSchema = z
	.object({ selection: ModelSelectionSchema.nullable() })
	.strict();
export const ModelsResponseSchema = z.object({
	activeModel: ModelSelectionSchema.nullable(),
	assistantOverride: ModelSelectionSchema.nullable(),
	modelOk: z.boolean(),
	availableModels: z.array(
		z.object({ provider: z.string(), model: z.string(), label: z.string() }),
	),
});
export const BootstrapResponseSchema = ModelsResponseSchema.extend({
	decks: z.array(DeckSummarySchema),
	gallery: GallerySchema.nullable(),
	workspaceCwd: z.string(),
	capabilities: z.object({
		engineOk: z.boolean(),
		pdfEngine: z.literal("client-print"),
		nativeBinding: z.boolean(),
	}),
});
export const WishRequestSchema = z
	.object({
		deckId: HostResourceIdSchema.optional(),
		prompt: z.string().min(1).max(8000),
		audience: z.string().trim().min(1).max(120).optional(),
		targetSlides: z.number().int().min(4).max(12).optional(),
		style: BuiltinStyleIdSchema.optional(),
	})
	.strict();
export type WishRequest = z.infer<typeof WishRequestSchema>;
export const WishResponseSchema = z.object({
	deck: DeckDocumentSchema,
	outlineMarkdown: z.string(),
	gapData: z.array(z.object({ field: z.string(), question: z.string() })),
	engine: z.string(),
});
export const PatchSpecSchema = z
	.object({
		blockId: DeckContentIdSchema.optional(),
		region: z.enum(["title", "subtitle", "kicker", "body"]).optional(),
		setTitle: z.string().min(1).optional(),
		setSubtitle: z.string().optional(),
		setKicker: z.string().optional(),
		setStyle: StyleOverridesSchema.optional(),
		clearStyle: z.boolean().optional(),
		setMotion: MotionConfigSchema.optional(),
		addBlock: ComposeBlockSchema.optional(),
		blockList: z.enum(["blocks", "rightBlocks"]).optional(),
		removeBlock: DeckContentIdSchema.optional(),
	})
	.strict();
export const PatchResponseSchema = z.object({
	afterSlide: DraftSlideSchema,
	validationSummary: ValidationSummarySchema,
	wcagReport: z.string(),
});
export const AgentDecisionRequestSchema = z
	.object({ action: z.enum(["apply", "reject"]) })
	.strict();
export const AgentDecisionResponseSchema = z.object({
	status: z.enum(["applied", "rejected"]),
	version: DeckVersionSchema.optional(),
});
export const DraftAgentTurnSchema = AgentTurnSchema.extend({
	beforeSlide: DraftSlideSchema.optional(),
	afterSlide: DraftSlideSchema.optional(),
});
export const DraftAgentSessionSchema = AgentSessionSnapshotSchema.extend({
	activeTurn: DraftAgentTurnSchema.nullable(),
	recentTurns: z.array(DraftAgentTurnSchema),
});
const [progressEvent, deltaEvent, , cancelEvent, failedEvent, externalEvent] =
	SseEventSchema.options;
export const DeckExternalUpdateEventSchema = externalEvent;
export type DeckExternalUpdateEvent = z.infer<
	typeof DeckExternalUpdateEventSchema
>;
export const DeckEventCursorSchema = z
	.string()
	.regex(/^[1-9][0-9]{0,15}$/)
	.transform(Number)
	.pipe(z.number().int().safe().positive());

export const DraftTurnEventSchema = z.discriminatedUnion("event", [
	progressEvent,
	deltaEvent,
	z.object({
		event: z.literal("completed"),
		id: z.string(),
		data: z.object({ turn: DraftAgentTurnSchema }),
	}),
	cancelEvent,
	failedEvent,
	externalEvent,
]);
export type AgentPatch = z.infer<typeof PatchSpecSchema>;
export type DraftAgentTurn = z.infer<typeof DraftAgentTurnSchema>;
export type DraftTurnEvent = z.infer<typeof DraftTurnEventSchema>;
export type GateSummary = z.infer<typeof ValidationSummarySchema>;
export type DeckPayload = z.infer<typeof DeckPayloadSchema>;
export type DeckSummary = z.infer<typeof DeckSummarySchema>;
export type ExportFormat = z.infer<typeof ExportFormatSchema>;
export type ExportInfo = z.infer<typeof ExportResponseSchema>;
export type MasterInfo = z.infer<typeof MasterResponseSchema>;
export type ModelCatalog = z.infer<typeof ModelsResponseSchema>;
