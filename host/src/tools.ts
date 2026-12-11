import {
	closeSync,
	constants,
	fstatSync,
	openSync,
	readSync,
	readFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	DeckContentIdSchema,
	ExportResponseSchema,
	ExportRequestSchema,
	HostResourceIdSchema,
	MAX_TEXT_UPLOAD_BYTES,
	normalizeDeckInput,
	PatchSpecSchema,
} from "#contracts";
import { z } from "zod";
import type { Workbench } from "./application.js";
import { badInput, HostFault } from "./faults.js";
import { containedDocument, type Workspaces } from "./workspace.js";

type Parameter = {
	type: "string" | "boolean";
	required?: true;
	description: string;
};
interface Tool {
	name: string;
	description: string;
	parameters: Record<string, Parameter>;
	output: {
		schema: { type: "json" };
		render: (
			args: unknown,
			output: unknown,
		) => Array<{ type: "text"; text: string }>;
	};
	execute(args: unknown, exec: unknown): Promise<unknown>;
}
function readDocument(path: string) {
	const fd = openSync(
		path,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const info = fstatSync(fd);
		if (!info.isFile())
			throw badInput("Only regular JSON files can be registered.");
		if (info.size > MAX_TEXT_UPLOAD_BYTES)
			throw new HostFault("FILE_TOO_LARGE", "Deck input exceeds 2 MiB.");
		const bytes = Buffer.alloc(info.size + 1);
		// Read through the checked descriptor and reject changes to the recorded length.
		let length = 0;
		for (; length < bytes.length; ) {
			const count = readSync(fd, bytes, length, bytes.length - length, null);
			if (!count) break;
			length += count;
		}
		const data = bytes.subarray(0, length);
		if (length !== info.size)
			throw badInput("The file changed while being registered.");
		try {
			return normalizeDeckInput(
				JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)),
			);
		} catch {
			throw badInput("The file does not contain a valid ppt-deck.1 document.");
		}
	} finally {
		closeSync(fd);
	}
}
const deckKey = z.object({ deckId: HostResourceIdSchema });
const deckId = {
	type: "string",
	required: true,
	description: "Workbench deck ID.",
} as const;
const slideId = {
	type: "string",
	required: true,
	description: "Slide ID in the deck.",
} as const;
export function createTools(
	workspaces: Workspaces,
	core: () => Promise<Workbench>,
): Tool[] {
	function tool<T>(
		name: string,
		description: string,
		parameters: Tool["parameters"],
		schema: z.ZodType<T, z.ZodTypeDef, unknown>,
		operate: (
			app: Workbench,
			cwd: string,
			input: T,
			exec: unknown,
		) => unknown | Promise<unknown>,
	): Tool {
		return {
			name,
			description,
			parameters,
			output: {
				schema: { type: "json" },
				render: (_args, result) => [
					{ type: "text", text: JSON.stringify(result, null, 2) },
				],
			},
			async execute(args, exec) {
				const cwd = workspaces.tool(exec);
				const result = schema.safeParse(args);
				if (!result.success) throw badInput();
				return operate(await core(), cwd, result.data, exec);
			},
		};
	}
	return [
		tool(
			"ppt_deck_list",
			"List PPT Workbench decks in the current DSH session workspace.",
			{},
			z.object({}).strict(),
			(app, cwd) => app.store.decks(cwd),
		),
		tool(
			"ppt_deck_get",
			"Read a deck or one slide and its authoritative validation diagnostics.",
			{ deckId, slideId: { ...slideId, required: undefined } },
			deckKey.extend({ slideId: DeckContentIdSchema.optional() }).strict(),
			(app, cwd, input) => {
				const value = app.store.deck(cwd, input.deckId);
				const validationSummary = app.store.gate(input.deckId);
				if (!input.slideId) return { ...value, validationSummary };
				const slide = value.deck.slides.find(
					(slide) => slide.id === input.slideId,
				);
				if (!slide) throw badInput("The target slide was not found.");
				return {
					id: value.id,
					version: value.version,
					slide,
					validationSummary,
				};
			},
		),
		tool(
			"ppt_slide_patch",
			"Apply a deterministic local slide patch and broadcast the resulting revision.",
			{
				deckId,
				slideId,
				patch: {
					type: "string",
					required: true,
					description:
						"JSON patch with region or blockId and edits such as setTitle or setStyle.",
				},
			},
			deckKey
				.extend({
					slideId: DeckContentIdSchema,
					patch: z.string().max(MAX_TEXT_UPLOAD_BYTES),
				})
				.strict(),
			async (app, cwd, input) => {
				let patchInput: unknown;
				try {
					patchInput = JSON.parse(input.patch);
				} catch {
					throw badInput("The patch must be JSON.");
				}
				const patch = PatchSpecSchema.safeParse(patchInput);
				if (!patch.success)
					throw badInput("The patch does not match the v1 contract.");
				const commit = await app.patch(
					cwd,
					input.deckId,
					input.slideId,
					patch.data,
				);
				return commit();
			},
		),
		tool(
			"ppt_deck_register",
			"Register an existing, valid slides.json file within the current DSH workspace.",
			{
				path: {
					type: "string",
					required: true,
					description: "Absolute JSON file path within the session workspace.",
				},
			},
			z.object({ path: z.string().min(1) }).strict(),
			async (app, cwd, input, exec) => {
				const session = z
					.object({
						agent: z.object({
							session: z.object({ id: z.string().min(1).max(200) }),
						}),
					})
					.safeParse(exec);
				if (!session.success)
					throw badInput("The active DSH session ID is required.");
				const deck = readDocument(containedDocument(cwd, input.path));
				const commit = await app.create(
					cwd,
					deck,
					undefined,
					session.data.agent.session.id,
				);
				return app.store.atomic(commit);
			},
		),
		tool(
			"ppt_deck_export",
			"Build and validate a deck export in the current DSH workspace.",
			{
				deckId,
				format: {
					type: "string",
					required: true,
					description:
						"html-clean, html-editable, pptx, json, or pdf (browser printing).",
				},
				acknowledgeWarnings: {
					type: "boolean",
					description: "Explicit approval of waivable quality diagnostics.",
				},
			},
			ExportRequestSchema.extend({ deckId: HostResourceIdSchema }),
			async (app, cwd, input) => {
				const commit = await app.exportDeck(
					cwd,
					input.deckId,
					input.format,
					input.acknowledgeWarnings,
				);
				return app.store.atomic(() => {
					const info = ExportResponseSchema.parse(commit());
					return { ...info, filePath: app.exportPath(cwd, info.id) };
				});
			},
		),
	];
}

export function createSkillProvider(skillDir: string) {
	const path = join(skillDir, "SKILL.md");
	const candidate = {
		name: "html-ppt-studio",
		description:
			"Create, validate and deliver HTML or PowerPoint slides using the HTML PPT Studio skill.",
		path,
		invocation: { modelInvocable: true, userInvocable: true },
		source: "bundled",
		provider: "dsh-ppt-studio",
		rank: 600,
		locator: skillDir,
		resourceBase: { kind: "directory", path: skillDir },
	};
	return {
		name: "dsh-ppt-studio",
		async list() {
			try {
				readFileSync(path, "utf8");
				return [candidate];
			} catch {
				return [];
			}
		},
		async get(request: unknown) {
			const match = z
				.object({
					name: z.literal(candidate.name),
					locator: z.literal(skillDir),
				})
				.safeParse(request);
			if (!match.success) return undefined;
			try {
				const { rank: _rank, locator: _locator, ...summary } = candidate;
				const content =
					readFileSync(path, "utf8") +
					"\n\n## DSH Workbench\nUse ppt_deck_register with the absolute path to the slides.json file in the current workspace.\n";
				return { ...summary, content };
			} catch {
				return undefined;
			}
		},
	};
}
