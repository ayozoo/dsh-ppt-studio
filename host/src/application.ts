import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import {
	API_BASE_PATH,
	AnalyzePptxResponseSchema,
	EngineAutofixResponseSchema,
	DraftDeckDocumentSchema,
	ExportResponseSchema,
	MAX_PPTX_UPLOAD_BYTES,
	MAX_TEXT_UPLOAD_BYTES,
	MasterResponseSchema,
	PatchResponseSchema,
	ValidationSummarySchema,
	type AgentPatch,
	type DraftDeckDocument,
	type ExportFormat,
} from "#contracts";
import { z } from "zod";
import { AgentManager } from "./agent.js";
import { type BlobStore, sha256 } from "./blob.js";
import type { Engine } from "./engine.js";
import { badInput, HostFault } from "./faults.js";
import { SseHub } from "./sse.js";
import type { Store } from "./store.js";
import { NativeBinding, type Lookup } from "./workspace.js";

export type EngineTransport = Pick<Engine, "json" | "artifact">;
export type Commit = () => unknown;
const media =
	"application/vnd.openxmlformats-officedocument.presentationml.presentation";
const health = z.object({
	status: z.literal("ok"),
	protocol: z.literal("dsh-ppt-engine.1"),
});
export function limitedText(text: string) {
	if (Buffer.byteLength(text) > MAX_TEXT_UPLOAD_BYTES)
		throw new HostFault("FILE_TOO_LARGE", "Text input exceeds 2 MiB.");
	return text;
}
function masterForm(filename: string, bytes: Buffer, options?: unknown) {
	const form = new FormData();
	form.append(
		"master",
		new Blob([new Uint8Array(bytes)], { type: media }),
		filename,
	);
	if (options !== undefined) form.append("options", JSON.stringify(options));
	return form;
}

export class Workbench {
	readonly hub: SseHub;
	readonly agent: AgentManager;
	readonly native: NativeBinding;
	private readonly calls = new Map<string, number[]>();
	private exporting = 0;
	private readonly cleanup: NodeJS.Timeout;

	constructor(
		readonly store: Store,
		readonly blobs: BlobStore,
		readonly engine: EngineTransport,
		lookup: Lookup,
	) {
		this.hub = new SseHub(store);
		this.agent = new AgentManager(store, engine, this.hub, lookup);
		this.native = new NativeBinding(lookup);
		const purge = () => {
			for (const path of store.clearExpiredExports()) blobs.remove(path);
		};
		purge();
		this.cleanup = setInterval(purge, 60 * 60 * 1000);
		this.cleanup.unref();
	}
	rate(workspace: string, kind: "agent" | "export" | "validate") {
		const key = `${workspace}\0${kind}`;
		const cut = Date.now() - 60000;
		const recent = (this.calls.get(key) ?? []).filter((time) => time > cut);
		if (recent.length >= { agent: 10, export: 20, validate: 120 }[kind]) {
			throw new HostFault(
				"RATE_LIMITED",
				"Too many requests. Try again shortly.",
				undefined,
				429,
				true,
			);
		}
		this.calls.set(key, [...recent, Date.now()]);
	}
	async ready() {
		try {
			return health.safeParse(await this.engine.json("/health")).success;
		} catch {
			return false;
		}
	}
	async gate(
		deck: DraftDeckDocument,
		mode: "editor" | "exported" = "editor",
		enforceGate = false,
		acknowledgeWarnings = false,
	) {
		const report = await this.engine.json(
			"/validate",
			{ deck, mode, enforceGate, acknowledgeWarnings },
			AbortSignal.timeout(10000),
		);
		return ValidationSummarySchema.parse(report);
	}
	async create(
		workspace: string,
		deck: DraftDeckDocument,
		id?: string,
		session?: string,
	) {
		limitedText(JSON.stringify(deck));
		const gate = await this.gate(deck);
		return () => {
			const result = this.store.create(
				workspace,
				deck,
				gate,
				id,
				session ? "dsh-tool" : "import",
				session,
			);
			if (session)
				this.hub.publish(result.id, null, {
					event: "deck.external-updated",
					data: {
						deckId: result.id,
						version: result.version,
						source: "dsh-chat",
					},
				});
			return result;
		};
	}
	async save(
		workspace: string,
		id: string,
		version: number,
		deck: DraftDeckDocument,
	) {
		limitedText(JSON.stringify(deck));
		this.store.assertVersion(workspace, id, version);
		const gate = await this.gate(deck);
		return () =>
			this.store.save(workspace, id, version, deck, gate, "ui", "Editor save");
	}
	async readDeck(workspace: string, id: string) {
		const deck = this.store.deck(workspace, id);
		if (deck.boundDshSessionId && this.native.available()) {
			try {
				await this.native.resume(deck.boundDshSessionId, workspace);
			} catch (error) {
				if (error instanceof HostFault && error.status === 404)
					return { ...deck, boundDshSessionId: null };
				throw error;
			}
		}
		return deck;
	}
	async bindSession(workspace: string, id: string, bound: string | null) {
		this.store.deckRow(workspace, id);
		if (bound) await this.native.resume(bound, workspace);
		return () => this.store.bindSession(workspace, id, bound);
	}
	async repair(
		workspace: string,
		id: string,
		scopes: ("contrast" | "notes")[],
		expectedVersion?: number,
	) {
		const current = this.store.deck(workspace, id);
		if (expectedVersion !== undefined && expectedVersion !== current.version) {
			this.store.assertVersion(workspace, id, expectedVersion);
		}
		const result = EngineAutofixResponseSchema.parse(
			await this.engine.json("/autofix", { deck: current.deck, scopes }),
		);
		return () => {
			if (result.fixedCount === 0) {
				const { version } = this.store.assertVersion(
					workspace,
					id,
					current.version,
				);
				return { ...result, version };
			}
			const { version } = this.store.save(
				workspace,
				id,
				current.version,
				result.deck,
				result.validationSummary,
				"autofix",
				"Deterministic repair",
			);
			return { ...result, version };
		};
	}
	async patch(
		workspace: string,
		id: string,
		slideId: string,
		patch: AgentPatch,
	) {
		const current = this.store.deck(workspace, id);
		if (!current.deck.slides.some((slide) => slide.id === slideId))
			throw badInput("The target slide was not found.");
		const result = PatchResponseSchema.parse(
			await this.engine.json("/patch-and-validate", {
				deck: current.deck,
				slideId,
				patch,
			}),
		);
		const deck = DraftDeckDocumentSchema.parse({
			...current.deck,
			slides: current.deck.slides.map((slide) =>
				slide.id === slideId ? result.afterSlide : slide,
			),
		});
		return () =>
			this.store.atomic(() => {
				const updated = this.store.save(
					workspace,
					id,
					current.version,
					deck,
					result.validationSummary,
					"dsh-tool",
					"DSH main-session patch",
				);
				this.hub.publish(id, null, {
					event: "deck.external-updated",
					data: { deckId: id, version: updated.version, source: "tool" },
				});
				return { ...result, version: updated.version };
			});
	}
	async upload(workspace: string, input: File) {
		const extension = extname(input.name).toLowerCase();
		if (extension !== ".pptx" && extension !== ".potx")
			throw new HostFault(
				"UNSUPPORTED_FILE_TYPE",
				"Select a .pptx or .potx master.",
			);
		if (input.size > MAX_PPTX_UPLOAD_BYTES)
			throw new HostFault("FILE_TOO_LARGE", "PPTX input exceeds 25 MiB.");
		if (!input.size) throw badInput("The master is empty.");
		const bytes = Buffer.from(await input.arrayBuffer());
		const safeName = `master${extension}`;
		const analysis = AnalyzePptxResponseSchema.parse(
			await this.engine.json("/pptx/analyze", masterForm(safeName, bytes)),
		);
		const id = randomUUID();
		const info = MasterResponseSchema.parse({
			...analysis,
			id,
			filename: safeName,
			sizeBytes: bytes.length,
			sha256: sha256(bytes),
		});
		return () => {
			const blobPath = this.blobs.write(
				"masters",
				id,
				extension === ".pptx" ? "pptx" : "potx",
				bytes,
			);
			this.store.afterRollback(() => this.blobs.remove(blobPath));
			return this.store.registerMaster(workspace, { ...info, info, blobPath });
		};
	}
	async exportDeck(
		workspace: string,
		id: string,
		format: ExportFormat,
		acknowledgeWarnings: boolean,
	) {
		let result: Awaited<ReturnType<Workbench["buildExport"]>>;
		this.rate(workspace, "export");
		if (this.exporting >= 2)
			throw new HostFault(
				"RATE_LIMITED",
				"Both export slots are busy. Try again shortly.",
				undefined,
				429,
				true,
			);
		this.exporting++;
		try {
			result = await this.buildExport(
				workspace,
				id,
				format,
				acknowledgeWarnings,
			);
		} finally {
			this.exporting--;
		}
		const exportId = randomUUID();
		const info = ExportResponseSchema.parse({
			id: exportId,
			deckId: id,
			deckVersion: result.version,
			format,
			filename: `deck-${id}.${result.extension}`,
			contentType: result.contentType,
			sizeBytes: result.bytes.length,
			sha256: sha256(result.bytes),
			acknowledgeWarnings,
			validationSummary: result.summary,
			ooxmlReport: "ooxmlReport" in result ? result.ooxmlReport : undefined,
			downloadUrl: `${API_BASE_PATH}/exports/${exportId}/download`,
			expiresAt: new Date(Date.now() + 86400000).toISOString(),
			...(format === "pdf" && { pdfEngine: "client-print" }),
		});
		return () => {
			this.store.assertVersion(workspace, id, result.version);
			const blobPath = this.blobs.write(
				"exports",
				exportId,
				result.extension,
				result.bytes,
			);
			this.store.afterRollback(() => this.blobs.remove(blobPath));
			return this.store.addExport(workspace, info, blobPath);
		};
	}
	private async buildExport(
		workspace: string,
		id: string,
		format: ExportFormat,
		acknowledgeWarnings: boolean,
	) {
		const { deck, masterId, version } = this.store.deck(workspace, id);
		if (format === "json") {
			const summary = await this.gate(
				deck,
				"editor",
				true,
				acknowledgeWarnings,
			);
			return {
				version,
				bytes: Buffer.from(`${JSON.stringify(deck, null, 2)}\n`),
				contentType: "application/json",
				summary,
				extension: "json" as const,
			};
		}
		if (format === "pptx" && !masterId)
			throw new HostFault(
				"PPTX_MASTER_UNBOUND",
				"Bind a PowerPoint master before exporting.",
			);
		let artifact: Awaited<ReturnType<Engine["artifact"]>>;
		if (format === "pptx" && masterId) {
			const { blobPath, info } = this.store.master(workspace, masterId);
			const bytes = this.blobs.read(blobPath, info.sizeBytes, info.sha256);
			artifact = await this.engine.artifact(
				"/pptx/fill",
				masterForm(info.filename, bytes, {
					deck,
					acknowledgeWarnings,
					slotMapping: info.slotMapping,
				}),
			);
		} else {
			artifact = await this.engine.artifact("/build", {
				deck,
				acknowledgeWarnings,
				format: format === "html-editable" ? "html-editable" : "html-final",
			});
		}
		const contentType = format === "pptx" ? media : "text/html; charset=utf-8";
		if (
			(format === "pptx") !== Boolean(artifact.metadata.ooxmlReport) ||
			artifact.metadata.contentType !== contentType ||
			artifact.metadata.acknowledgedWarnings !== acknowledgeWarnings
		) {
			throw new HostFault(
				"STUDIO_SCRIPT_FAILED",
				"The Engine artifact does not match the export request.",
				undefined,
				422,
			);
		}
		return {
			version,
			bytes: artifact.bytes,
			contentType,
			summary: ValidationSummarySchema.parse(
				artifact.metadata.validationSummary,
			),
			ooxmlReport: artifact.metadata.ooxmlReport,
			extension: format === "pptx" ? ("pptx" as const) : ("html" as const),
		};
	}
	exportPath(workspace: string, id: string) {
		return this.blobs.existingPath(
			this.store.exportFile(workspace, id).blob_rel_path,
		);
	}
	download(workspace: string, id: string) {
		const record = this.store.exportFile(workspace, id);
		return {
			bytes: this.blobs.read(
				record.blob_rel_path,
				record.size_bytes,
				record.sha256,
			),
			filename: record.filename,
			contentType: record.content_type,
		};
	}
	close() {
		clearInterval(this.cleanup);
		this.hub.close();
		this.agent.close();
		this.store.close();
	}
}
