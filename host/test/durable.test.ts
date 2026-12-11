import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	DraftDeckDocumentSchema,
	type DraftAgentTurn,
	type GateSummary,
} from "@dsh-ppt-studio/contracts";
import { AgentManager } from "../src/agent.js";
import { BlobStore, sha256 } from "../src/blob.js";
import { decodeMixed } from "../src/engine.js";
import { deriveLlmSessionId } from "../src/session-id.js";
import { SseHub } from "../src/sse.js";
import { now, openStore, type Store } from "../src/store.js";

const draft = DraftDeckDocumentSchema.parse({
	schemaVersion: "ppt-deck.1",
	deckTitle: "Draft",
	theme: {
		style: "swiss",
		family: "swiss",
		accent: "#0038a8",
		paper: "#fafaf8",
	},
	slides: [{ id: "overview", title: "Slide title", layout: "cover" }],
});
const summary: GateSummary = {
	status: "PASS",
	errorCount: 0,
	warningCount: 0,
	issues: [],
	rawLogs: [],
};
const firstDraft = draft.slides[0];
if (!firstDraft) throw new Error("Slide fixture missing");
const firstSlide = firstDraft;
describe("WAL, persistent agent context and integrity", () => {
	let area: string;
	let store: Store;
	beforeEach(async () => {
		area = await mkdtemp(join(tmpdir(), "ppt-host-store-"));
		store = await openStore(area);
	});
	afterEach(async () => {
		store.close();
		await rm(area, { recursive: true, force: true });
	});
	it("uses bounded deterministic IDs at 51, 52 and 64 characters and preserves a valid DB route", () => {
		const prefix = "A".repeat(51);
		const ids = [prefix, `${prefix}b`, `${prefix}z`, prefix + "X".repeat(13)];
		const expected = ids.map((id) => deriveLlmSessionId(id));
		expect(expected[0]).toBe(`dsh-ppt-deck-${prefix}`);
		expect(expected[0]).toHaveLength(64);
		expect(
			expected
				.slice(1)
				.every((value) => /^dsh-ppt-dkh-[0-9a-f]{32}$/.test(value)),
		).toBe(true);
		expect(new Set(expected).size).toBe(4);
		for (const [index, id] of ids.entries()) {
			expect(store.create(area, draft, summary, id).id).toBe(id);
			expect(store.session(id).sessionId).toBe(expected[index]);
			expect(deriveLlmSessionId(id)).toBe(expected[index]);
		}
		store.run(
			"UPDATE agent_sessions SET session_id=? WHERE deck_id=?",
			"valid-historical-id",
			prefix,
		);
		expect(store.session(prefix).sessionId).toBe("valid-historical-id");
		expect(() => deriveLlmSessionId("a".repeat(65))).toThrow();
		expect(store.get("PRAGMA journal_mode")?.journal_mode).toBe("wal");
		expect(store.get("PRAGMA foreign_keys")?.foreign_keys).toBe(1);
	});
	it("backs up v1 and migrates dirty historical session IDs and turn context inside the upgrade", async () => {
		const deckId = "A".repeat(64);
		store.create(area, draft, summary, deckId);
		const old = `dsh-ppt-deck-${deckId}`;
		const basis = store.session(deckId).sessionId;
		const turnId = randomUUID();
		const started = now();
		store.createTurn(
			{
				turnId,
				sessionId: basis,
				deckId,
				slideId: firstSlide.id,
				targetKey: "title",
				instruction: "Preserve this",
				status: "running",
				engine: "fixture",
				summary: "",
				beforeSlide: firstSlide,
				createdAt: started,
				updatedAt: started,
			},
			1,
		);
		store.run(
			"UPDATE agent_turns SET status='review',summary='prior candidate',after_slide_json=? WHERE turn_id=?",
			JSON.stringify(firstSlide),
			turnId,
		);
		store.setRolling(deckId, "retained running summary", 1);
		store.run(
			"UPDATE agent_sessions SET session_id=? WHERE deck_id=?",
			old,
			deckId,
		);
		store.atomic(() => {
			for (const table of [
				"deck_gates",
				"turn_bases",
				"sse_events",
				"workspace_model_settings",
			]) {
				store.run(`DROP TABLE ${table}`);
			}
			store.run("DELETE FROM schema_migrations WHERE version=2");
			store.run("PRAGMA user_version=1");
		});
		const integrityBefore = store.get(
			"PRAGMA integrity_check",
		)?.integrity_check;
		expect(integrityBefore).toBe("ok");
		store.close();
		store = await openStore(area);
		expect(
			(await readdir(area)).some((file) =>
				file.startsWith("workbench.db.bak."),
			),
		).toBe(true);
		expect(store.session(deckId)).toMatchObject({
			sessionId: deriveLlmSessionId(deckId),
			rollingSummary: "retained running summary",
			turnCount: 1,
		});
		expect(store.turn(turnId)).toMatchObject({
			sessionId: deriveLlmSessionId(deckId),
			summary: "prior candidate",
			afterSlide: firstSlide,
		});
		expect(store.turnVersion(turnId)).toBe(1);
		expect(store.all("PRAGMA foreign_key_check")).toEqual([]);
	});
	it("keeps side effects at transaction boundaries", () => {
		const changes: string[] = [];
		const id = "rollback-deck";
		expect(() =>
			store.atomic(() => {
				store.create(area, draft, summary, id);
				store.afterCommit(() => changes.push("committed"));
				store.afterRollback(() => changes.push("rolled back"));
				throw new Error("intentional");
			}),
		).toThrow("intentional");
		expect(changes).toEqual(["rolled back"]);
		expect(store.decks(area)).toEqual([]);
		store.atomic(() => {
			store.create(area, draft, summary, id);
			store.afterCommit(() => changes.push("committed"));
		});
		expect(changes).toEqual(["rolled back", "committed"]);
		expect(store.decks(area)).toHaveLength(1);
	});
	it("keeps temporary blob contents bounded and rejects tampered artifacts and MIME metadata", async () => {
		const blobs = new BlobStore(area);
		const bytes = Buffer.from("valid HTML");
		const id = randomUUID();
		const file = blobs.write("exports", id, "html", bytes);
		expect(blobs.read(file, bytes.length, sha256(bytes))).toEqual(bytes);
		expect(await readdir(join(area, "tmp"))).toEqual([]);
		const target = join(area, "blobs", file);
		expect(await readFile(target)).toEqual(bytes);
		await writeFile(target, "wrong HTML");
		expect(() => blobs.read(file, bytes.length, sha256(bytes))).toThrow(
			/integrity/,
		);
		expect(() =>
			blobs.read("../outside.html", bytes.length, sha256(bytes)),
		).toThrow();
		const bound = "Boundary1234";
		const metadata = {
			filename: "deck.html",
			contentType: "text/html; charset=utf-8",
			sizeBytes: bytes.length,
			sha256: sha256(bytes),
			acknowledgedWarnings: false,
			validationSummary: summary,
		};
		const envelope = Buffer.concat([
			Buffer.from(
				`${[
					`--${bound}`,
					"Content-Type: application/json; charset=utf-8",
					'Content-Disposition: inline; name="metadata"',
					"",
					JSON.stringify(metadata),
					`--${bound}`,
					"Content-Type: text/html; charset=utf-8",
					'Content-Disposition: attachment; name="artifact"; filename="deck.html"; filename*=UTF-8\'\'deck.html',
					"",
				].join("\r\n")}\r\n`,
			),
			bytes,
			Buffer.from(`\r\n--${bound}--\r\n`),
		]);
		const contentType = `multipart/mixed; boundary="${bound}"`;
		expect(decodeMixed(contentType, envelope).bytes).toEqual(bytes);
		envelope[envelope.indexOf(bytes)] = 0;
		expect(() => decodeMixed(contentType, envelope)).toThrow(/artifact/);
	});
	it("cancels a non-cooperative model, permits preemption, and exits single-flight on timeout", async () => {
		const id = store.create(area, draft, summary).id;
		const hub = new SseHub(store);
		const service = (name: string) => {
			if (name === "agentDefaultModel")
				return {
					currentSelection: () => ({ provider: "stub", model: "local" }),
				};
			if (name === "llm") return { prepareCall: () => new Promise(() => {}) };
			return undefined;
		};
		const manager = new AgentManager(
			store,
			{ json: async () => summary },
			hub,
			service,
			100,
		);
		const request = {
			slideId: firstSlide.id,
			targetKey: "title",
			instruction: "Change headline",
			preempt: false,
		};
		const original = manager.start(area, id, request);
		expect(() => manager.start(area, id, request)).toThrow(/already/);
		const latter = manager.start(area, id, { ...request, preempt: true });
		expect(manager.cancel(area, original.turnId)).toEqual({
			status: "cancelled",
		});
		expect(store.turn(original.turnId)).toMatchObject({
			status: "cancelled",
			afterSlide: undefined,
		});
		expect(
			store
				.events(id, original.turnId, 0)
				.some((event) => event.event === "cancelled"),
		).toBe(true);
		await expect.poll(() => store.turn(latter.turnId).status).toBe("failed");
		expect(store.turn(latter.turnId).errorCode).toBe("AGENT_UPSTREAM_TIMEOUT");
		manager.close();
	});
	it("passes only eight same-slide turns to the local model and persists an asynchronous rolling summary", async () => {
		const id = store.create(area, draft, summary).id;
		const sessionId = store.session(id).sessionId;
		const hub = new SseHub(store);
		const calls: string[] = [];
		const service = (name: string) => {
			if (name === "agentDefaultModel")
				return {
					currentSelection: () => ({ provider: "stub", model: "local" }),
				};
			if (name === "llm")
				return {
					prepareCall: async () => ({
						config: {},
						async *stream(input: {
							messages: [{ content: [{ text: string }] }];
						}) {
							calls.push(input.messages[0].content[0].text);
							yield {
								type: "text-delta",
								text: '{"patch":{"setTitle":"Current candidate"},"summary":"Updated title"}',
							};
						},
					}),
				};
			return undefined;
		};
		for (let index = 1; index <= 13; index++) {
			const createdAt = new Date(Date.now() - 20000 + index).toISOString();
			const turn: DraftAgentTurn = {
				turnId: randomUUID(),
				sessionId,
				deckId: id,
				slideId: index === 13 ? "another-slide" : firstSlide.id,
				targetKey: "title",
				instruction: `history-${index}`,
				status: "running",
				summary: "",
				engine: "stub/local",
				createdAt,
				updatedAt: createdAt,
				beforeSlide: firstSlide,
			};
			store.createTurn(turn, 1);
			expect(
				store.updateTurn(
					{
						...turn,
						status: "applied",
						afterSlide: firstSlide,
						summary: "Earlier change",
					},
					"running",
				),
			).toBe(true);
		}
		const manager = new AgentManager(
			store,
			{
				json: async () => ({
					afterSlide: firstSlide,
					validationSummary: summary,
					wcagReport: "",
				}),
			},
			hub,
			service,
		);
		const current = manager.start(area, id, {
			slideId: firstSlide.id,
			targetKey: "title",
			instruction: "Current request",
			preempt: false,
		});
		await expect.poll(() => store.turn(current.turnId).status).toBe("review");
		const message = calls[0];
		if (!message) throw new Error("Model stub not called");
		const history = message.split("<history>")[1]?.split("</history>")[0] ?? "";
		expect(history).toContain("history-5");
		expect(history).toContain("history-12");
		expect(history).not.toContain("history-4");
		expect(history).not.toContain("history-13");
		expect(store.session(id).rollingSummary).toContain("Earlier change");
		manager.close();
	});
});
