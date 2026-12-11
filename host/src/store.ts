import { mkdirSync, readFileSync, realpathSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
	DraftDeckDocumentSchema,
	DraftAgentTurnSchema,
	MasterResponseSchema,
	HostResourceIdSchema,
	ModelSelectionSchema,
	ValidationSummarySchema,
	DraftTurnEventSchema,
	DeckExternalUpdateEventSchema,
	RevisionListSchema,
	DeckVersionSchema,
	type DraftDeckDocument,
	type DraftAgentTurn,
	type DraftTurnEvent,
	type GateSummary,
	type ExportInfo,
	type MasterInfo,
	type ModelSelection,
} from "#contracts";
import { z } from "zod";
import { HostFault, notFound } from "./faults.js";
import { deriveLlmSessionId } from "./session-id.js";

type Bind = string | number | bigint | null | Uint8Array;
type Row = Record<string, unknown>;
interface Statement {
	get(...values: Bind[]): Row | undefined;
	all(...values: Bind[]): Row[];
	run(...values: Bind[]): {
		changes: number | bigint;
		lastInsertRowid: number | bigint;
	};
}
interface Database {
	exec(sql: string): void;
	prepare(sql: string): Statement;
	close(): void;
}
export const EXTERNAL_REPLAY_LIMIT = 256;
export const SSE_BATCH_SIZE = 256;
const runtime = "^22.22.2 || ^24.15.0 || >=26.0.0";
export const now = () => new Date().toISOString();
const timestamp = z.string();
const json = (value: unknown) => JSON.stringify(value);
const read = (value: unknown): unknown =>
	JSON.parse(z.string().parse(value)) as unknown;
const storedEvent = (row: Row) => ({
	...z.record(z.unknown()).parse(read(row.event_json)),
	id: String(row.id),
});
const source = z.enum(["ui", "agent-inline", "dsh-tool", "autofix", "import"]);
export type RevisionSource = z.infer<typeof source>;
const DeckRow = z.object({
	id: HostResourceIdSchema,
	workspace_cwd: z.string(),
	title: z.string(),
	version: DeckVersionSchema,
	deck_json: z.string(),
	master_id: HostResourceIdSchema.nullable(),
	bound_dsh_session_id: z.string().nullable(),
	gate_status: z.enum(["PASS", "WARN", "FAIL"]),
	error_count: z.number().int().nonnegative(),
	updated_at: timestamp,
});
type DeckRowValue = z.infer<typeof DeckRow>;
type NewMaster = {
	id: string;
	filename: string;
	sha256: string;
	sizeBytes: number;
	blobPath: string;
	info: MasterInfo;
};
export interface CachedReply {
	status: number;
	body: unknown;
}
export type EventPayload = DraftTurnEvent extends infer Event
	? Event extends { id: string }
		? Omit<Event, "id">
		: never
	: never;

export async function openStore(root: string): Promise<Store> {
	const sqliteModule: string = "node:sqlite";
	let sqlite: { DatabaseSync: new (path: string) => Database };
	try {
		// Dynamic import lets older DSH runtimes receive our own startup diagnostic.
		sqlite = (await import(sqliteModule)) as {
			DatabaseSync: new (path: string) => Database;
		};
	} catch (error) {
		if ((error as { code?: string }).code === "ERR_UNKNOWN_BUILTIN_MODULE")
			throw new Error(
				`PPT Workbench requires Node ${runtime} with node:sqlite.`,
				{ cause: error },
			);
		throw error;
	}
	const [family, minor, patch] = process.versions.node.split(".").map(Number);
	const supported =
		(family === 22 &&
			((minor ?? 0) > 22 || (minor === 22 && (patch ?? 0) >= 2))) ||
		(family === 24 && (minor ?? 0) >= 15) ||
		(family ?? 0) >= 26;
	if (!supported)
		throw new Error(
			`PPT Workbench requires Node ${runtime} (running ${process.versions.node}).`,
		);
	mkdirSync(root, { recursive: true, mode: 0o700 });
	const base = realpathSync(root);
	const path = join(base, "workbench.db");
	const existing = existsSync(path);
	if (existing && realpathSync(path) !== path)
		throw new Error("Unsupported symlink for the Workbench database.");
	const db = new sqlite.DatabaseSync(path);
	try {
		db.exec(
			"PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA journal_mode=WAL;",
		);
		const version = z
			.number()
			.int()
			.parse(db.prepare("PRAGMA user_version").get()?.user_version);
		if (version > 2)
			throw new Error("This Workbench database requires a newer Host.");
		if (existing && version < 2)
			db.prepare("VACUUM INTO ?").run(
				join(base, `workbench.db.bak.${Date.now()}`),
			);
		const store = new Store(db);
		store.atomic(() => {
			if (version < 1) {
				const ddl = readFileSync(
					new URL("../../host/storage/schema_v1.sql", import.meta.url),
					"utf8",
				);
				// WAL and foreign keys are configured before the migration transaction.
				db.exec(ddl.replace(/^PRAGMA .*;$/gm, ""));
				db.prepare("INSERT OR IGNORE INTO schema_migrations VALUES (1,?)").run(
					now(),
				);
			}
			if (version < 2) {
				db.exec(
					readFileSync(
						new URL("../../host/storage/schema_v2.sql", import.meta.url),
						"utf8",
					),
				);
				db.exec(`INSERT OR IGNORE INTO turn_bases
          SELECT t.turn_id,(SELECT r.version FROM deck_revisions r WHERE r.deck_id=t.deck_id AND r.created_at<=t.created_at
            ORDER BY r.created_at DESC,r.version LIMIT 1) FROM agent_turns t
          WHERE EXISTS(SELECT 1 FROM deck_revisions r WHERE r.deck_id=t.deck_id AND r.created_at<=t.created_at)`);
				db.prepare("INSERT OR IGNORE INTO schema_migrations VALUES (2,?)").run(
					now(),
				);
				db.exec("PRAGMA user_version=2;");
			}
			db.exec(
				"CREATE INDEX IF NOT EXISTS sse_external_deck_id ON sse_events (deck_id,id) WHERE turn_id IS NULL",
			);
			for (const row of store.all(
				"SELECT deck_id,session_id FROM agent_sessions",
			)) {
				if (!HostResourceIdSchema.safeParse(row.session_id).success)
					store.session(HostResourceIdSchema.parse(row.deck_id));
			}
		});
		return store;
	} catch (error) {
		db.close();
		throw error;
	}
}

export class Store {
	private transaction?: {
		commit: Array<() => void>;
		rollback: Array<() => void>;
	};
	constructor(private readonly db: Database) {}
	close() {
		this.db.close();
	}
	run(sql: string, ...args: Bind[]) {
		return this.db.prepare(sql).run(...args);
	}
	get(sql: string, ...args: Bind[]) {
		return this.db.prepare(sql).get(...args);
	}
	all(sql: string, ...args: Bind[]) {
		return this.db.prepare(sql).all(...args);
	}
	afterCommit(effect: () => void) {
		if (this.transaction) this.transaction.commit.push(effect);
		else effect();
	}
	afterRollback(effect: () => void) {
		this.transaction?.rollback.push(effect);
	}
	atomic<T>(operation: () => T): T {
		if (this.transaction) return operation();
		this.db.exec("BEGIN IMMEDIATE");
		const effects = { commit: [], rollback: [] } as NonNullable<
			Store["transaction"]
		>;
		this.transaction = effects;
		let result: T;
		try {
			result = operation();
			this.db.exec("COMMIT");
		} catch (error) {
			try {
				this.db.exec("ROLLBACK");
			} finally {
				for (const effect of effects.rollback) effect();
			}
			throw error;
		} finally {
			this.transaction = undefined;
		}
		for (const effect of effects.commit) effect();
		return result;
	}

	deckRow(workspace: string, id: string): DeckRowValue {
		const row = this.get(
			"SELECT * FROM decks WHERE id=? AND workspace_cwd=? AND deleted_at IS NULL",
			id,
			workspace,
		);
		if (!row) throw notFound();
		return DeckRow.parse(row);
	}
	private payload(row: DeckRowValue) {
		const deck = DraftDeckDocumentSchema.parse(read(row.deck_json));
		return {
			id: row.id,
			title: row.title,
			slideCount: deck.slides.length,
			version: row.version,
			gateStatus: row.gate_status,
			errorCount: row.error_count,
			updatedAt: row.updated_at,
			masterId: row.master_id,
			boundDshSessionId: row.bound_dsh_session_id,
			deck,
		};
	}
	deck(workspace: string, id: string) {
		return this.payload(this.deckRow(workspace, id));
	}
	decks(workspace: string) {
		return this.all(
			"SELECT * FROM decks WHERE workspace_cwd=? AND deleted_at IS NULL ORDER BY updated_at DESC",
			workspace,
		).map((row) => {
			const { deck: _deck, ...summary } = this.payload(DeckRow.parse(row));
			return summary;
		});
	}
	gate(id: string) {
		const row = this.get(
			"SELECT summary_json FROM deck_gates WHERE deck_id=?",
			id,
		);
		return row ? ValidationSummarySchema.parse(read(row.summary_json)) : null;
	}
	revisions(workspace: string, id: string) {
		this.deckRow(workspace, id);
		return RevisionListSchema.parse(
			this.all(
				"SELECT version,reason,source,created_at AS createdAt FROM deck_revisions WHERE deck_id=? ORDER BY version DESC",
				id,
			),
		);
	}
	private setGate(id: string, gate: GateSummary | null) {
		if (gate)
			this.run(
				"INSERT INTO deck_gates VALUES (?,?) ON CONFLICT(deck_id) DO UPDATE SET summary_json=excluded.summary_json",
				id,
				json(gate),
			);
		else this.run("DELETE FROM deck_gates WHERE deck_id=?", id);
	}
	create(
		workspace: string,
		deck: DraftDeckDocument,
		gate: GateSummary,
		id: string = randomUUID(),
		via: RevisionSource = "import",
		bound: string | null = null,
	) {
		return this.atomic(() => {
			if (this.get("SELECT id FROM decks WHERE id=?", id))
				throw new HostFault(
					"DECK_VERSION_CONFLICT",
					"The deck ID is already in use.",
				);
			const date = now();
			this.run(
				"INSERT INTO decks (id,workspace_cwd,title,deck_json,gate_status,error_count,created_at,updated_at,bound_dsh_session_id) VALUES (?,?,?,?,?,?,?,?,?)",
				id,
				workspace,
				deck.deckTitle,
				json(deck),
				gate.status,
				gate.errorCount,
				date,
				date,
				bound,
			);
			this.run(
				"INSERT INTO deck_revisions VALUES (?,?,?,?,?,?,?)",
				randomUUID(),
				id,
				1,
				"initial",
				via,
				json(deck),
				date,
			);
			this.setGate(id, gate);
			this.session(id);
			return this.deck(workspace, id);
		});
	}
	assertVersion(workspace: string, id: string, expected: number) {
		const row = this.deckRow(workspace, id);
		if (row.version !== expected)
			throw new HostFault("DECK_VERSION_CONFLICT", "The deck has changed.", {
				currentVersion: row.version,
			});
		return row;
	}
	save(
		workspace: string,
		id: string,
		expected: number,
		deck: DraftDeckDocument,
		gate: GateSummary,
		via: RevisionSource,
		reason: string,
	) {
		return this.atomic(() => {
			const row = this.assertVersion(workspace, id, expected);
			const date = now();
			const version = row.version + 1;
			this.run(
				"UPDATE decks SET title=?,deck_json=?,version=?,gate_status=?,error_count=?,updated_at=? WHERE id=?",
				deck.deckTitle,
				json(deck),
				version,
				gate.status,
				gate.errorCount,
				date,
				id,
			);
			this.run(
				"INSERT INTO deck_revisions VALUES (?,?,?,?,?,?,?)",
				randomUUID(),
				id,
				version,
				reason,
				via,
				json(deck),
				date,
			);
			this.setGate(id, gate);
			return this.deck(workspace, id);
		});
	}
	delete(workspace: string, id: string) {
		this.deckRow(workspace, id);
		this.run("UPDATE decks SET deleted_at=? WHERE id=?", now(), id);
	}
	registerMaster(workspace: string, master: NewMaster) {
		this.run(
			"INSERT INTO pptx_masters VALUES (?,?,?,?,?,?,?,?,?,?,?)",
			master.id,
			workspace,
			master.filename,
			master.sha256,
			master.sizeBytes,
			master.blobPath,
			master.filename,
			json(master.info.blueprint),
			json(master.info.layouts),
			json(master.info.slotMapping),
			now(),
		);
		return master.info;
	}
	master(workspace: string, id: string) {
		const row = this.get(
			"SELECT * FROM pptx_masters WHERE id=? AND workspace_cwd=?",
			id,
			workspace,
		);
		if (!row) throw notFound();
		return {
			blobPath: z.string().parse(row.blob_rel_path),
			info: MasterResponseSchema.parse({
				id,
				filename: row.filename,
				sha256: row.sha256,
				sizeBytes: row.size_bytes,
				blueprint: read(row.tokens_json),
				layouts: read(row.layouts_json),
				slotMapping: read(row.slot_mapping_json),
			}),
		};
	}
	bindMaster(workspace: string, id: string, masterId: string | null) {
		this.deckRow(workspace, id);
		if (masterId) this.master(workspace, masterId);
		this.run(
			"UPDATE decks SET master_id=?,updated_at=? WHERE id=?",
			masterId,
			now(),
			id,
		);
		return this.deck(workspace, id);
	}
	bindSession(workspace: string, id: string, session: string | null) {
		this.deckRow(workspace, id);
		this.run(
			"UPDATE decks SET bound_dsh_session_id=?,updated_at=? WHERE id=?",
			session,
			now(),
			id,
		);
		return this.deck(workspace, id);
	}
	addExport(workspace: string, info: ExportInfo, blobPath: string) {
		this.deckRow(workspace, info.deckId);
		this.run(
			"INSERT INTO exports VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
			info.id,
			info.deckId,
			info.deckVersion,
			info.format,
			info.filename,
			info.contentType,
			info.sizeBytes,
			info.sha256,
			blobPath,
			Number(info.acknowledgeWarnings),
			now(),
			info.expiresAt,
		);
		return info;
	}
	exportFile(workspace: string, id: string) {
		const row = this.get(
			"SELECT e.* FROM exports e JOIN decks d ON d.id=e.deck_id WHERE e.id=? AND d.workspace_cwd=? AND d.deleted_at IS NULL AND e.expires_at>?",
			id,
			workspace,
			now(),
		);
		if (!row) throw notFound();
		return z
			.object({
				filename: z.string(),
				content_type: z.string(),
				size_bytes: z.number().int(),
				sha256: z.string(),
				blob_rel_path: z.string(),
			})
			.parse(row);
	}

	clearExpiredExports() {
		return this.atomic(() => {
			const deadline = now();
			const rows = this.all(
				"SELECT blob_rel_path FROM exports WHERE expires_at<=? ORDER BY expires_at LIMIT 100",
				deadline,
			);
			for (const row of rows)
				this.run(
					"DELETE FROM exports WHERE blob_rel_path=?",
					z.string().parse(row.blob_rel_path),
				);
			return rows.map((row) => z.string().parse(row.blob_rel_path));
		});
	}

	session(deckId: string) {
		return this.atomic(() => {
			let row = this.get(
				"SELECT * FROM agent_sessions WHERE deck_id=?",
				deckId,
			);
			const parsed = HostResourceIdSchema.safeParse(row?.session_id);
			if (!parsed.success) {
				const id = deriveLlmSessionId(deckId);
				if (row) {
					const previous = z.string().parse(row.session_id);
					this.db.exec("PRAGMA defer_foreign_keys=ON");
					this.run(
						"UPDATE agent_sessions SET session_id=? WHERE deck_id=?",
						id,
						deckId,
					);
					// Also supports pre-9.4 development schemas without ON UPDATE CASCADE.
					this.run(
						"UPDATE agent_turns SET session_id=? WHERE session_id=? AND deck_id=?",
						id,
						previous,
						deckId,
					);
					this.run(
						`UPDATE sse_events SET event_json=json_set(event_json,'$.data.turn.sessionId',?)
             WHERE deck_id=? AND json_extract(event_json,'$.data.turn.sessionId')=?`,
						id,
						deckId,
						previous,
					);
				} else
					this.run(
						"INSERT INTO agent_sessions (session_id,deck_id,updated_at) VALUES (?,?,?)",
						id,
						deckId,
						now(),
					);
				row = this.get("SELECT * FROM agent_sessions WHERE deck_id=?", deckId);
			}
			return {
				sessionId: HostResourceIdSchema.parse(row?.session_id),
				rollingSummary: z.string().parse(row?.rolling_summary),
				modelSelection:
					row?.model_selection_json == null
						? null
						: ModelSelectionSchema.parse(read(row.model_selection_json)),
				turnCount: z.number().int().parse(row?.turn_count),
			};
		});
	}
	setSessionModel(deckId: string, model: ModelSelection | null) {
		this.run(
			"UPDATE agent_sessions SET model_selection_json=?,updated_at=? WHERE deck_id=?",
			model ? json(model) : null,
			now(),
			deckId,
		);
	}
	setRolling(deckId: string, text: string, turnCount: number) {
		this.run(
			"UPDATE agent_sessions SET rolling_summary=? WHERE deck_id=? AND turn_count=?",
			text,
			deckId,
			turnCount,
		);
	}
	clearSession(deckId: string) {
		this.atomic(() => {
			this.run(
				"DELETE FROM sse_events WHERE deck_id=? AND turn_id IS NOT NULL",
				deckId,
			);
			this.run("DELETE FROM agent_turns WHERE deck_id=?", deckId);
			this.run(
				"UPDATE agent_sessions SET turn_count=0,rolling_summary='',model_selection_json=NULL,updated_at=? WHERE deck_id=?",
				now(),
				deckId,
			);
		});
	}
	getModel(workspace: string): ModelSelection | null {
		const row = this.get(
			"SELECT selection_json FROM workspace_model_settings WHERE workspace_cwd=?",
			workspace,
		);
		return row?.selection_json == null
			? null
			: ModelSelectionSchema.parse(read(row.selection_json));
	}
	setModel(workspace: string, value: ModelSelection | null) {
		this.run(
			"INSERT INTO workspace_model_settings VALUES (?,?) ON CONFLICT(workspace_cwd) DO UPDATE SET selection_json=excluded.selection_json",
			workspace,
			value ? json(value) : null,
		);
	}

	private rowTurn(row: Row): DraftAgentTurn {
		return DraftAgentTurnSchema.parse({
			turnId: row.turn_id,
			sessionId: row.session_id,
			deckId: row.deck_id,
			slideId: row.slide_id,
			targetKey: row.target_key,
			instruction: row.instruction,
			status: row.status,
			engine: row.engine,
			summary: row.summary,
			beforeSlide:
				row.before_slide_json == null ? undefined : read(row.before_slide_json),
			afterSlide:
				row.after_slide_json == null ? undefined : read(row.after_slide_json),
			wcagReport: row.wcag_report ?? undefined,
			tokenUsage:
				row.token_usage_json == null ? undefined : read(row.token_usage_json),
			errorCode: row.error_code ?? undefined,
			errorMessage: row.error_message ?? undefined,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		});
	}
	createTurn(turn: DraftAgentTurn, version: number) {
		this.run(
			"INSERT INTO agent_turns (turn_id,session_id,deck_id,slide_id,target_key,instruction,status,engine,before_slide_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
			turn.turnId,
			turn.sessionId,
			turn.deckId,
			turn.slideId,
			turn.targetKey,
			turn.instruction,
			turn.status,
			turn.engine,
			turn.beforeSlide ? json(turn.beforeSlide) : null,
			turn.createdAt,
			turn.updatedAt,
		);
		this.run("INSERT INTO turn_bases VALUES (?,?)", turn.turnId, version);
		this.run(
			"UPDATE agent_sessions SET turn_count=turn_count+1,updated_at=? WHERE session_id=?",
			now(),
			turn.sessionId,
		);
	}
	updateTurn(turn: DraftAgentTurn, previous: DraftAgentTurn["status"]) {
		const result = this.run(
			"UPDATE agent_turns SET status=?,engine=?,summary=?,after_slide_json=?,wcag_report=?,token_usage_json=?,error_code=?,error_message=?,updated_at=? WHERE turn_id=? AND status=?",
			turn.status,
			turn.engine,
			turn.summary,
			turn.afterSlide ? json(turn.afterSlide) : null,
			turn.wcagReport ?? null,
			turn.tokenUsage ? json(turn.tokenUsage) : null,
			turn.errorCode ?? null,
			turn.errorMessage ?? null,
			turn.updatedAt,
			turn.turnId,
			previous,
		);
		return Number(result.changes) === 1;
	}
	turn(id: string, workspace?: string) {
		const row = this.get(
			"SELECT t.* FROM agent_turns t JOIN decks d ON d.id=t.deck_id WHERE t.turn_id=? AND d.deleted_at IS NULL",
			id,
		);
		if (!row) throw notFound();
		const turn = this.rowTurn(row);
		if (workspace !== undefined) this.deckRow(workspace, turn.deckId);
		return turn;
	}
	turnVersion(id: string) {
		return DeckVersionSchema.optional().parse(
			this.get("SELECT version FROM turn_bases WHERE turn_id=?", id)?.version,
		);
	}
	recent(deckId: string, slideId?: string) {
		const rows =
			slideId === undefined
				? this.all(
						"SELECT * FROM agent_turns WHERE deck_id=? ORDER BY created_at DESC,rowid DESC LIMIT 20",
						deckId,
					)
				: this.all(
						"SELECT * FROM agent_turns WHERE deck_id=? AND slide_id=? AND status IN ('review','applied','rejected') ORDER BY created_at DESC,rowid DESC LIMIT 8",
						deckId,
						slideId,
					);
		return rows.map((row) => this.rowTurn(row));
	}
	pending(deckId: string, slideId?: string) {
		const rows =
			slideId === undefined
				? this.all(
						"SELECT * FROM agent_turns WHERE deck_id=? AND status IN ('running','review') ORDER BY status,created_at DESC,rowid DESC",
						deckId,
					)
				: this.all(
						"SELECT * FROM agent_turns WHERE deck_id=? AND slide_id=? AND status='running'",
						deckId,
						slideId,
					);
		return rows.map((row) => this.rowTurn(row));
	}
	interrupted() {
		return this.all("SELECT * FROM agent_turns WHERE status='running'").map(
			(row) => this.rowTurn(row),
		);
	}
	putEvent(deckId: string, turnId: string | null, event: EventPayload) {
		const row = this.run(
			"INSERT INTO sse_events (deck_id,turn_id,event_json,created_at) VALUES (?,?,?,?)",
			deckId,
			turnId,
			json(event),
			now(),
		);
		return DraftTurnEventSchema.parse({
			...event,
			id: String(row.lastInsertRowid),
		});
	}
	events(deckId: string, turnId: string, after: number) {
		return this.all(
			"SELECT id,event_json FROM sse_events WHERE deck_id=? AND (turn_id=? OR turn_id IS NULL) AND id>? ORDER BY id LIMIT ?",
			deckId,
			turnId,
			after,
			SSE_BATCH_SIZE,
		).map((row) => DraftTurnEventSchema.parse(storedEvent(row)));
	}
	externalResume(deckId: string, after?: number) {
		const latest = this.get(
			"SELECT id,event_json FROM sse_events WHERE deck_id=? AND turn_id IS NULL ORDER BY id DESC LIMIT 1",
			deckId,
		);
		const tail = z
			.number()
			.int()
			.safe()
			.parse(latest?.id ?? 0);
		if (
			after === undefined ||
			!this.get(
				"SELECT id FROM sse_events WHERE id=? AND deck_id=?",
				after,
				deckId,
			)
		) {
			return { after: tail };
		}
		// Keep the full ledger for existing Turn streams and cursor ownership.
		// The deck stream replays only the newest external events in that ledger.
		const evicted = this.get(
			"SELECT id FROM sse_events WHERE deck_id=? AND turn_id IS NULL ORDER BY id DESC LIMIT 1 OFFSET ?",
			deckId,
			EXTERNAL_REPLAY_LIMIT,
		);
		if (
			latest &&
			evicted &&
			after <= z.number().int().safe().parse(evicted.id)
		) {
			return {
				after: tail,
				catchup: DeckExternalUpdateEventSchema.parse(storedEvent(latest)),
			};
		}
		return { after };
	}
	externalEvents(deckId: string, after: number) {
		return this.all(
			"SELECT id,event_json FROM sse_events WHERE deck_id=? AND turn_id IS NULL AND id>? ORDER BY id LIMIT ?",
			deckId,
			after,
			SSE_BATCH_SIZE,
		).map((row) => DeckExternalUpdateEventSchema.parse(storedEvent(row)));
	}
	replay(
		key: string,
		method: string,
		path: string,
		hash: string,
	): CachedReply | undefined {
		const row = this.get(
			"SELECT * FROM idempotency_keys WHERE key=? AND expires_at>?",
			key,
			now(),
		);
		if (!row) return undefined;
		if (row.method !== method || row.path !== path || row.request_hash !== hash)
			throw badIdempotency();
		return {
			status: z.number().int().parse(row.status_code),
			body: read(row.response_json),
		};
	}
	remember(
		key: string,
		method: string,
		path: string,
		hash: string,
		reply: CachedReply,
	) {
		this.run(
			"DELETE FROM idempotency_keys WHERE key=? AND expires_at<=?",
			key,
			now(),
		);
		this.run(
			"INSERT INTO idempotency_keys VALUES (?,?,?,?,?,?,?,?)",
			key,
			method,
			path,
			hash,
			reply.status,
			json(reply.body),
			now(),
			new Date(Date.now() + 86400000).toISOString(),
		);
	}
}

function badIdempotency() {
	return new HostFault(
		"INVALID_PAYLOAD",
		"The idempotency key was already used for a different request.",
	);
}
