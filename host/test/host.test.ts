import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
	ApiErrorEnvelopeSchema,
	HtmlAnalysisSchema,
	MarkdownResponseSchema,
	WishResponseSchema,
	AutofixResponseSchema,
	BootstrapResponseSchema,
	CreateAgentTurnResponseSchema,
	DeckPayloadSchema,
	DeckExternalUpdateEventSchema,
	DeckEventCursorSchema,
	DraftAgentSessionSchema,
	DraftDeckDocumentSchema,
	ExportResponseSchema,
	MasterResponseSchema,
	ValidationSummarySchema,
	type DraftDeckDocument,
} from "@dsh-ppt-studio/contracts";
import { sha256 } from "../src/blob.js";
import { Engine } from "../src/engine.js";
import { apply, HostLifetime } from "../src/index.js";
import { createHttpHandler } from "../src/routes.js";
import { EXTERNAL_REPLAY_LIMIT } from "../src/store.js";
import { createSkillProvider, createTools } from "../src/tools.js";
import type { TrustedWorkspace } from "../src/workspace.js";

const skillDir =
	process.env.HTML_PPT_STUDIO_DIR ??
	join(homedir(), "ZENK/project/Skills/html-ppt-studio");
const engine = {
	cwd: resolve("engine"),
	python: resolve(
		process.env.DSH_PPT_ENGINE_PYTHON ?? "engine/.venv/bin/python",
	),
	skillDir,
};
function deck(): DraftDeckDocument {
	return DraftDeckDocumentSchema.parse({
		schemaVersion: "ppt-deck.1",
		deckTitle: "Host verification",
		theme: {
			style: "swiss",
			family: "swiss",
			accent: "#1d4ed8",
			paper: "#fafaf8",
		},
		slides: [
			{
				id: "cover",
				layout: "cover",
				title: "Delivery review",
				speakerNotes: {
					purpose: "Introduce results",
					talk: ["Opening"],
					transition: "End",
				},
			},
		],
	});
}
function draft() {
	const value = deck();
	const slide = value.slides[0];
	if (!slide) throw new Error("Fixture slide missing");
	return DraftDeckDocumentSchema.parse({
		...value,
		slides: [{ ...slide, speakerNotes: undefined }],
	});
}
async function listen(handler: ReturnType<typeof createHttpHandler>) {
	const server = createServer((request, response) => {
		void handler(request, response);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("Expected local TCP listener");
	return {
		origin: `http://127.0.0.1:${address.port}`,
		close: async () => {
			server.closeAllConnections();
			await new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			);
		},
	};
}
const connection = {
	requestRejection({ headers }: Pick<IncomingMessage, "headers">) {
		if (headers.authorization === "Fixture good") return undefined;
		return headers.authorization === "Fixture forbidden" ? 403 : 401;
	},
};
const assertError = async (
	response: Response,
	status: number,
	code: string,
) => {
	const error = ApiErrorEnvelopeSchema.parse(await response.json()).error;
	expect({
		status: response.status,
		code: error.code,
		requestId: error.requestId,
	}).toEqual({ status, code, requestId: response.headers.get("x-request-id") });
	return error;
};
function payload(response: Response) {
	return response.json().then((value) => DeckPayloadSchema.parse(value));
}
function deckStream(response: Response) {
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("text/event-stream");
	const reader = response.body?.getReader();
	if (!reader) throw new Error("SSE body missing");
	const decoder = new TextDecoder();
	let buffer = "";
	const frame = async () => {
		for (;;) {
			const end = buffer.indexOf("\n\n");
			if (end !== -1) {
				const value = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				return value;
			}
			const chunk = await reader.read();
			if (chunk.done) return undefined;
			buffer += decoder.decode(chunk.value, { stream: true });
		}
	};
	return {
		frame,
		async next() {
			let text = await frame();
			while (text?.startsWith(":")) text = await frame();
			if (text === undefined)
				throw new Error("SSE ended before delivering an external update");
			const lines = text.split("\n");
			expect(lines).toHaveLength(3);
			return DeckExternalUpdateEventSchema.parse({
				id: lines[0]?.slice(4),
				event: lines[1]?.slice(7),
				data: JSON.parse(lines[2]?.slice(6) ?? ""),
			});
		},
		close: () => reader.cancel(),
	};
}
describe("Host HTTP with the real Python sidecar and SQLite", () => {
	let area: string, first: string, second: string;
	let lifetime: HostLifetime, server: Awaited<ReturnType<typeof listen>>;
	let services: Map<string, unknown>;
	let trusted: TrustedWorkspace | undefined;
	let unexpected: unknown[];
	beforeEach(async () => {
		area = await realpath(await mkdtemp(join(tmpdir(), "ppt-host-test-")));
		first = join(area, "first");
		second = join(area, "second");
		await Promise.all([mkdir(first), mkdir(second)]);
		services = new Map([["connection", connection]]);
		trusted = undefined;
		unexpected = [];
		lifetime = new HostLifetime(
			join(area, "state"),
			engine,
			(name) => services.get(name),
			first,
		);
		server = await listen(
			createHttpHandler({
				lookup: lifetime.lookup,
				workspaces: lifetime.workspaces,
				core: lifetime.core,
				trustedWorkspace: () => trusted,
				onUnexpected: (error) => unexpected.push(error),
			}),
		);
	});
	afterEach(async () => {
		await lifetime.close();
		await server.close();
		await rm(area, { recursive: true, force: true });
		expect(unexpected).toEqual([]);
	});
	function call(path: string, options: RequestInit = {}) {
		const headers = new Headers(options.headers);
		if (!headers.has("authorization"))
			headers.set("authorization", "Fixture good");
		if (
			options.method &&
			options.method !== "GET" &&
			!headers.has("sec-fetch-site")
		)
			headers.set("sec-fetch-site", "same-origin");
		if (typeof options.body === "string")
			headers.set("content-type", "application/json");
		return fetch(`${server.origin}/ppt-studio/api/v1${path}`, {
			...options,
			headers,
			signal: options.signal ?? AbortSignal.timeout(15000),
		});
	}
	function write(
		path: string,
		body: unknown,
		overrides: RequestInit = {},
		key = randomUUID(),
	) {
		return call(path, {
			method: "POST",
			body: JSON.stringify(body),
			...overrides,
			headers: { "idempotency-key": key, ...overrides.headers },
		});
	}
	async function create(value = deck()) {
		const response = await write("/decks", { deck: value });
		expect(response.status).toBe(201);
		return payload(response);
	}
	async function localUpdate(deckId: string) {
		const app = await lifetime.core();
		return app.store.atomic(() => {
			const latest = app.store.deck(first, deckId);
			const summary = app.store.gate(deckId);
			if (!summary) throw new Error("Expected a stored validation summary");
			const revision = app.store.save(
				first,
				deckId,
				latest.version,
				latest.deck,
				summary,
				"dsh-tool",
				"Ext update fixture",
			);
			app.hub.publish(deckId, null, {
				event: "deck.external-updated",
				data: { deckId, version: revision.version, source: "tool" },
			});
			return String(
				app.store.get(
					"SELECT MAX(id) AS tail FROM sse_events WHERE deck_id=?",
					deckId,
				)?.tail,
			);
		});
	}
	it("streams native tool updates on a fresh deck without a Turn, and omits history on a new connection", async () => {
		const { id } = await create();
		const root = `/decks/${id}`;
		expect((await payload(await call(root))).version).toBe(1);
		const edit = createTools(lifetime.workspaces, lifetime.core).find(
			(tool) => tool.name === "ppt_slide_patch",
		);
		if (!edit) throw new Error("Patch tool missing");
		const patch = (setTitle: string) =>
			edit.execute(
				{ deckId: id, slideId: "cover", patch: JSON.stringify({ setTitle }) },
				{ agent: { session: { header: { cwd: first } } } },
			);
		await patch("Edit between GET and stream connection");
		const stream = deckStream(await call(`${root}/events`));
		try {
			const refreshed = await payload(await call(root));
			expect(refreshed.version).toBe(2);
			expect((await lifetime.core()).store.recent(id)).toEqual([]);
			await patch("Edit after stream connection");
			expect(await stream.next()).toMatchObject({
				event: "deck.external-updated",
				data: { deckId: id, version: 3, source: "tool" },
			});
			expect((await payload(await call(root))).deck.slides[0]?.title).toBe(
				"Edit after stream connection",
			);
		} finally {
			await stream.close();
		}
	});
	it("replays a valid deck cursor, catches up an evicted cursor and ignores malformed or foreign IDs", async () => {
		const { id } = await create();
		const foreign = await create();
		const foreignId = await localUpdate(foreign.id);
		const oldest = await localUpdate(id);
		const nextId = await localUpdate(id);
		const path = `/decks/${id}/events`;
		const resume = (cursor: string) =>
			call(path, { headers: { "last-event-id": cursor } }).then(deckStream);

		const ordered = await resume(oldest);
		try {
			expect(await ordered.next()).toMatchObject({
				id: nextId,
				data: { version: 3 },
			});
		} finally {
			await ordered.close();
		}

		for (let index = 0; index < EXTERNAL_REPLAY_LIMIT; index++)
			await localUpdate(id);
		const tail = await localUpdate(id);
		const latest = (await payload(await call(`/decks/${id}`))).version;
		const catchup = await resume(oldest);
		try {
			expect(await catchup.next()).toMatchObject({
				id: tail,
				data: { version: latest },
			});
			const liveId = await localUpdate(id);
			expect(await catchup.next()).toMatchObject({
				id: liveId,
				data: { version: latest + 1 },
			});
		} finally {
			await catchup.close();
		}

		const ignored = await Promise.all(
			["malformed", "9007199254740992", "999999", foreignId].map(resume),
		);
		try {
			const idAfter = await localUpdate(id);
			await Promise.all(
				ignored.map(async (stream) => {
					expect(await stream.next()).toMatchObject({
						id: idAfter,
						data: { deckId: id, version: latest + 2 },
					});
				}),
			);
		} finally {
			await Promise.all(ignored.map((stream) => stream.close()));
		}
	});
	it("preserves an event committed immediately after the deck tail was captured", async () => {
		const { id } = await create();
		const app = await lifetime.core();
		await localUpdate(id);
		const pending = await app.patch(first, id, "cover", {
			setTitle: "Commit during subscription setup",
		});
		const initialize = app.store.externalResume.bind(app.store);
		const hook = vi
			.spyOn(app.store, "externalResume")
			.mockImplementationOnce((deckId, cursor) => {
				const position = initialize(deckId, cursor);
				pending();
				return position;
			});
		const stream = deckStream(await call(`/decks/${id}/events`));
		try {
			expect(await stream.next()).toMatchObject({
				data: { deckId: id, version: 3 },
			});
			expect(hook).toHaveBeenCalledOnce();
		} finally {
			hook.mockRestore();
			await stream.close();
		}
	});
	it("applies deck SSE authorization and closes subscriptions when the deck is soft-deleted", async () => {
		const { id } = await create();
		const root = `/decks/${id}`;
		const path = `${root}/events`;
		await assertError(await call("/decks/bad!/events"), 400, "INVALID_PAYLOAD");
		await assertError(
			await call(`/decks/${randomUUID()}/events`),
			404,
			"DECK_NOT_FOUND",
		);
		await assertError(
			await call(path, { headers: { authorization: "Fixture denied" } }),
			401,
			"UNAUTHORIZED",
		);
		await assertError(
			await call(path, { headers: { authorization: "Fixture forbidden" } }),
			403,
			"ORIGIN_FORBIDDEN",
		);
		services.delete("connection");
		await assertError(await call(path), 403, "ORIGIN_FORBIDDEN");
		services.set("connection", connection);
		trusted = { cwd: second };
		await assertError(await call(path), 404, "DECK_NOT_FOUND");
		trusted = undefined;
		const stream = deckStream(await call(path));
		try {
			expect((await call(root, { method: "DELETE" })).status).toBe(200);
			expect(await stream.frame()).toBeUndefined();
			await assertError(await call(path), 404, "DECK_NOT_FOUND");
		} finally {
			await stream.close();
		}
	});
	it("uses the locked keepalive comment on the deck stream", async () => {
		const { id } = await create();
		const stream = deckStream(
			await call(`/decks/${id}/events`, { signal: AbortSignal.timeout(22000) }),
		);
		try {
			expect(await stream.frame()).toBe(": keepalive");
		} finally {
			await stream.close();
		}
	}, 24000);

	it("uses dynamic DSH authentication, the configured default, and denies forged workspace selectors", async () => {
		const boot = await call("/bootstrap");
		expect(boot.status).toBe(200);
		const bootstrap = BootstrapResponseSchema.parse(await boot.json());
		expect(bootstrap.workspaceCwd).toBe(first);
		expect(bootstrap.capabilities.engineOk).toBe(true);
		expect(bootstrap.modelOk).toBe(false);
		expect(bootstrap.gallery?.starterTemplates).toHaveLength(3);
		services.delete("connection");
		await assertError(await call("/decks"), 403, "ORIGIN_FORBIDDEN");
		services.set("connection", connection);
		await assertError(
			await call("/decks", { headers: { authorization: "Fixture denied" } }),
			401,
			"UNAUTHORIZED",
		);
		await assertError(
			await call("/decks", { headers: { authorization: "Fixture forbidden" } }),
			403,
			"ORIGIN_FORBIDDEN",
		);
		await assertError(
			await write(
				"/decks",
				{ deck: deck() },
				{ headers: { "sec-fetch-site": "cross-site" } },
			),
			403,
			"ORIGIN_FORBIDDEN",
		);
		services.set("workspaceRegistry", { list: () => [{ path: second }] });
		await assertError(
			await call(`/decks?workspace=${encodeURIComponent(second)}`),
			403,
			"ORIGIN_FORBIDDEN",
		);
		trusted = { cwd: first, accessible: [second] };
		const other = BootstrapResponseSchema.parse(
			await (
				await call(`/bootstrap?workspace=${encodeURIComponent(second)}`)
			).json(),
		);
		expect(other.workspaceCwd).toBe(second);
		const entry = await create();
		trusted = { cwd: second };
		await assertError(
			await call(`/decks/${entry.id}`, { headers: { "x-workspace": first } }),
			404,
			"DECK_NOT_FOUND",
		);
	});
	it("commits concurrent identical writes once, keeps revisions and checks the optimistic lock", async () => {
		const key = randomUUID();
		const [left, right] = await Promise.all([
			write("/decks", { deck: deck() }, {}, key),
			write("/decks", { deck: deck() }, {}, key),
		]);
		expect([left.status, right.status]).toEqual([201, 201]);
		const created = await payload(left);
		expect(await payload(right)).toEqual(created);
		expect(
			(await lifetime.core()).store.all("SELECT * FROM idempotency_keys"),
		).toHaveLength(1);
		await assertError(
			await write("/decks", { deck: draft() }, {}, key),
			400,
			"INVALID_PAYLOAD",
		);
		await assertError(
			await call("/decks", {
				method: "POST",
				body: JSON.stringify({ deck: deck() }),
			}),
			400,
			"INVALID_PAYLOAD",
		);
		await assertError(
			await write(`/decks/${created.id}`, { deck: deck() }, { method: "PUT" }),
			400,
			"INVALID_PAYLOAD",
		);
		const updated = await write(
			`/decks/${created.id}`,
			{ deck: deck() },
			{ method: "PUT", headers: { "if-match": '"1"' } },
		);
		expect((await payload(updated)).version).toBe(2);
		const conflict = await write(
			`/decks/${created.id}`,
			{ deck: deck() },
			{ method: "PUT", headers: { "if-match": '"1"' } },
		);
		expect(
			(await assertError(conflict, 409, "DECK_VERSION_CONFLICT")).details,
		).toEqual({ currentVersion: 2 });
		expect(
			await (await call(`/decks/${created.id}/revisions`)).json(),
		).toMatchObject([{ version: 2 }, { version: 1 }]);
	});
	it("imports a six-row scorecard and an empty transition as persisted FAIL drafts", async () => {
		const original = deck();
		const notes = original.slides[0]?.speakerNotes;
		if (!notes) throw new Error("Fixture notes missing");
		const table = {
			id: "table",
			layout: "scorecard",
			title: "Comparison",
			options: [{ name: "One" }, { name: "Two" }],
			rows: Array.from({ length: 6 }, (_, idx) => ({
				metric: `Metric ${idx}`,
				values: ["A", "B"],
			})),
			speakerNotes: notes,
		};
		const transition = {
			...original.slides[0],
			speakerNotes: { ...notes, transition: "" },
		};
		for (const [slide, rule] of [
			[table, "tableBudget"],
			[transition, "speakerNotes"],
		] as const) {
			const checked = await write("/decks", {
				deck: { ...original, slides: [slide] },
			});
			expect(checked.status).toBe(201);
			const created = await payload(checked);
			expect(created).toMatchObject({ gateStatus: "FAIL", version: 1 });
			expect(created.errorCount).toBeGreaterThan(0);
			expect(created.deck.slides[0]).toMatchObject(slide);
			const root = `/decks/${created.id}`;
			const stored = await payload(await call(root));
			expect(stored).toEqual(created);
			const validation = ValidationSummarySchema.parse(
				await (await write(`${root}/validate`, {})).json(),
			);
			expect(validation.errorCount).toBe(created.errorCount);
			expect(validation.issues).toContainEqual(
				expect.objectContaining({ ruleId: rule, severity: "error" }),
			);

			const exported = ExportResponseSchema.parse(
				await (
					await write(`${root}/exports`, {
						format: "json",
						acknowledgeWarnings: true,
					})
				).json(),
			);
			const bytes = await fetch(server.origin + exported.downloadUrl, {
				headers: { authorization: "Fixture good" },
			});
			const reimport = await write("/decks", { deck: await bytes.json() });
			expect(reimport.status).toBe(201);
			expect(await payload(reimport)).toMatchObject({
				gateStatus: "FAIL",
				errorCount: created.errorCount,
				deck: created.deck,
			});
		}
		const oversized = {
			...table,
			rows: Array.from({ length: 21 }, () => ({
				metric: "Metric",
				values: ["A", "B"],
			})),
		};
		await assertError(
			await write("/decks", { deck: { ...original, slides: [oversized] } }),
			400,
			"INVALID_PAYLOAD",
		);
		await assertError(
			await write("/decks", {
				deck: { ...original, slides: [transition, transition] },
			}),
			400,
			"INVALID_PAYLOAD",
		);
	});
	it("returns the Autofix committed version and ETag, preserves no-op versions and admits the next PUT", async () => {
		const entry = await create(draft());
		const root = `/decks/${entry.id}`;
		const path = `${root}/autofix`;
		const request = { scopes: ["notes"] };
		const key = randomUUID();
		const match = { "if-match": '"1"' };
		const first = await write(path, request, { headers: match }, key);
		expect(first.status).toBe(200);
		const fix = AutofixResponseSchema.parse(await first.json());
		expect(fix).toMatchObject({ version: 2 });
		expect(fix.fixedCount).toBeGreaterThan(0);
		expect(first.headers.get("etag")).toBe('"2"');
		expect((await payload(await call(root))).deck).toEqual(fix.deck);

		const stale = await write(path, request, { headers: match });
		expect(
			(await assertError(stale, 409, "DECK_VERSION_CONFLICT")).details,
		).toEqual({ currentVersion: 2 });
		const noop = await write(path, request);
		expect(noop.status).toBe(200);
		expect(AutofixResponseSchema.parse(await noop.json())).toMatchObject({
			fixedCount: 0,
			version: 2,
		});
		expect(noop.headers.get("etag")).toBe('"2"');
		expect(await (await call(`${root}/revisions`)).json()).toMatchObject([
			{ version: 2 },
			{ version: 1 },
		]);

		const updated = await write(
			root,
			{ deck: fix.deck },
			{
				method: "PUT",
				headers: { "if-match": noop.headers.get("etag") ?? "" },
			},
		);
		expect(updated.status).toBe(200);
		expect((await payload(updated)).version).toBe(3);
		const replay = await write(path, request, { headers: match }, key);
		expect(replay.headers.get("etag")).toBe('"2"');
		expect(AutofixResponseSchema.parse(await replay.json())).toEqual(fix);
		expect((await payload(await call(root))).version).toBe(3);
	});
	it("rejects Autofix when a competing PUT commits after the real sidecar computes the repair", async () => {
		const entry = await create(draft());
		const root = `/decks/${entry.id}`;
		const app = await lifetime.core();
		let resume = () => {};
		let finished = () => {};
		const pause = new Promise<void>((resolve) => {
			resume = resolve;
		});
		const ready = new Promise<void>((resolve) => {
			finished = resolve;
		});
		const original = app.engine.json.bind(app.engine);
		const hook = vi
			.spyOn(app.engine, "json")
			.mockImplementation(async (...args) => {
				const result = await original(...args);
				if (args[0] === "/autofix") {
					finished();
					await pause;
				}
				return result;
			});
		const pending = write(`${root}/autofix`, { scopes: ["notes"] });
		try {
			await ready;
			const changed = { ...entry.deck, deckTitle: "Concurrent editor change" };
			const saved = await write(
				root,
				{ deck: changed },
				{ method: "PUT", headers: { "if-match": '"1"' } },
			);
			expect(saved.status).toBe(200);
			resume();
			const rejected = await pending;
			expect(rejected.headers.has("etag")).toBe(false);
			expect(
				(await assertError(rejected, 409, "DECK_VERSION_CONFLICT")).details,
			).toEqual({ currentVersion: 2 });
			expect(await payload(await call(root))).toMatchObject({
				version: 2,
				deck: changed,
				gateStatus: "FAIL",
			});
			const revisions = await (await call(`${root}/revisions`)).json();
			expect(revisions).toMatchObject([
				{ version: 2, source: "ui" },
				{ version: 1, source: "import" },
			]);
			expect(revisions).toHaveLength(2);
		} finally {
			resume();
			await pending;
			hook.mockRestore();
		}
	});

	it("returns editor diagnostics, confirms soft-only exports, and maps PDF to real printable HTML", async () => {
		const original = await create();
		const root = `/decks/${original.id}`;
		const saved = await write(
			root,
			{ deck: draft() },
			{ method: "PUT", headers: { "if-match": '"1"' } },
		);
		expect(saved.status).toBe(200);
		const created = await payload(saved);
		const diagnosed = await call(`${root}/validate`, {
			method: "POST",
			body: "{}",
		});
		expect(diagnosed.status).toBe(200);
		const summary = ValidationSummarySchema.parse(await diagnosed.json());
		expect(summary.status).toBe("FAIL");
		expect(
			summary.issues.some((issue) => issue.ruleId === "speakerNotes"),
		).toBe(true);
		const failed = await write(`${root}/exports`, { format: "json" });
		expect(
			(await assertError(failed, 422, "VALIDATION_GATE_BLOCKED")).details
				?.validationSummary,
		).toEqual(summary);
		const approved = await write(`${root}/exports`, {
			format: "json",
			acknowledgeWarnings: true,
		});
		expect(approved.status).toBe(201);
		const json = ExportResponseSchema.parse(await approved.json());
		expect(json.validationSummary).toEqual(summary);
		const retained = await fetch(server.origin + json.downloadUrl, {
			headers: { authorization: "Fixture good" },
		});
		expect(await retained.json()).toEqual(created.deck);
		await assertError(
			await write(`${root}/exports`, { format: "pptx" }),
			422,
			"PPTX_MASTER_UNBOUND",
		);
		for (const format of ["pdf", "html-clean", "html-editable"] as const) {
			const entry = await write(`${root}/exports`, {
				format,
				acknowledgeWarnings: true,
			});
			expect(entry.status).toBe(201);
			const info = ExportResponseSchema.parse(await entry.json());
			if (format === "pdf") expect(info.pdfEngine).toBe("client-print");
			expect(info.filename.endsWith(".html")).toBe(true);
			const download = await fetch(server.origin + info.downloadUrl, {
				headers: { authorization: "Fixture good" },
			});
			const bytes = Buffer.from(await download.arrayBuffer());
			expect(bytes.toString()).toContain("Delivery review");
			expect({ size: bytes.length, sha: sha256(bytes) }).toEqual({
				size: info.sizeBytes,
				sha: info.sha256,
			});
		}
		const repaired = await write(`${root}/autofix`, { scopes: ["notes"] });
		expect(repaired.status).toBe(200);
		const repair = AutofixResponseSchema.parse(await repaired.json());
		expect(repair.fixedCount).toBeGreaterThan(0);
		expect(
			repair.validationSummary.issues.some(
				(issue) => issue.ruleId === "speakerNotes",
			),
		).toBe(false);
		expect((await payload(await call(root))).version).toBe(3);
		const hard = { ...deck(), schemaVersion: "ppt-deck.2" };
		await assertError(
			await write("/decks", { deck: hard }),
			400,
			"INVALID_PAYLOAD",
		);
	});
	it("analyzes and fills the read-only enterprise master, verifies bytes and rejects cross-workspace binding", async () => {
		const bytes = await readFile(
			join(skillDir, "demo/test-template/enterprise-master.pptx"),
		);
		const form = new FormData();
		form.append(
			"master",
			new Blob([new Uint8Array(bytes)]),
			"enterprise-master.pptx",
		);
		const response = await call("/masters/pptx", {
			method: "POST",
			body: form,
			headers: { "idempotency-key": randomUUID() },
		});
		const raw: unknown = await response.json();
		expect(response.status, JSON.stringify(raw)).toBe(201);
		const master = MasterResponseSchema.parse(raw);
		expect(master.sha256).toBe(sha256(bytes));
		const created = await create();
		const root = `/decks/${created.id}`;
		expect(
			(
				await write(
					`${root}/master`,
					{ masterId: master.id },
					{ method: "PUT" },
				)
			).status,
		).toBe(200);
		const exported = await write(`${root}/exports`, { format: "pptx" });
		expect(exported.status).toBe(201);
		const meta = ExportResponseSchema.parse(await exported.json());
		expect(meta.ooxmlReport).toEqual({
			engine: "ooxml",
			slideCount: 1,
			notesSlideCount: 1,
		});
		const downloaded = await fetch(server.origin + meta.downloadUrl, {
			headers: { authorization: "Fixture good" },
		});
		const result = Buffer.from(await downloaded.arrayBuffer());
		expect(result.subarray(0, 2).toString()).toBe("PK");
		expect(sha256(result)).toBe(meta.sha256);
		trusted = { cwd: second };
		const elsewhere = await create();
		await assertError(
			await write(
				`/decks/${elsewhere.id}/master`,
				{ masterId: master.id },
				{ method: "PUT" },
			),
			404,
			"DECK_NOT_FOUND",
		);
		await assertError(
			await fetch(server.origin + meta.downloadUrl, {
				headers: { authorization: "Fixture good" },
			}),
			404,
			"DECK_NOT_FOUND",
		);
		const broken = new FormData();
		broken.append("master", new Blob(["ordinary non-archive"]), "sample.pptx");
		await assertError(
			await call("/masters/pptx", {
				method: "POST",
				body: broken,
				headers: { "idempotency-key": randomUUID() },
			}),
			400,
			"INVALID_ARCHIVE_ZIPBOMB",
		);
	});
	it("binds and recovers only a main session in the same workspace, with external tool writes replayed via SSE", async () => {
		const recovered: string[] = [];
		services.set("workspaceRegistry", {
			unarchiveSession: (id: string) => {
				recovered.push(id);
			},
		});
		services.set("sessionPersistence", {
			listSnapshots: async () => [
				{ header: { id: "native-0001", cwd: first } },
				{ header: { id: "foreign-0001", cwd: second } },
				{ header: { id: "subagent-0001", cwd: first, origin: "subagent" } },
			],
		});
		const sample = join(first, "slides.json");
		await writeFile(sample, JSON.stringify(deck()));
		await writeFile(join(second, "elsewhere.json"), JSON.stringify(deck()));
		await symlink(
			join(second, "elsewhere.json"),
			join(first, "outside-workspace.json"),
		);
		const tools = createTools(lifetime.workspaces, lifetime.core);
		const registered = tools.find((tool) => tool.name === "ppt_deck_register");
		const patch = tools.find((tool) => tool.name === "ppt_slide_patch");
		if (!registered || !patch) throw new Error("Tools missing");
		for (const tool of tools)
			await expect(tool.execute({}, {})).rejects.toMatchObject({
				code: "E_WORKSPACE_UNAVAILABLE",
			});
		const exec = {
			agent: { session: { id: "native-0001", header: { cwd: first } } },
		};
		await expect(
			registered.execute({ path: join(first, "outside-workspace.json") }, exec),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			registered.execute({ path: "slides.json" }, exec),
		).rejects.toMatchObject({ status: 403 });
		const registeredDeck = DeckPayloadSchema.parse(
			await registered.execute({ path: sample }, exec),
		);
		expect(registeredDeck.boundDshSessionId).toBe("native-0001");
		const root = `/decks/${registeredDeck.id}`;
		expect((await payload(await call(root))).boundDshSessionId).toBe(
			"native-0001",
		);
		expect(recovered).toEqual(["native-0001"]);
		await assertError(
			await write(
				`${root}/session-binding`,
				{ boundDshSessionId: "foreign-0001" },
				{ method: "PUT" },
			),
			404,
			"DECK_NOT_FOUND",
		);
		await assertError(
			await write(
				`${root}/session-binding`,
				{ boundDshSessionId: "subagent-0001" },
				{ method: "PUT" },
			),
			404,
			"DECK_NOT_FOUND",
		);
		expect(
			(
				await write(
					`${root}/session-binding`,
					{ boundDshSessionId: "native-0001" },
					{ method: "PUT" },
				)
			).status,
		).toBe(200);
		const state = (await lifetime.core()).store;
		expect(state.recent(registeredDeck.id)).toEqual([]);
		expect(
			state.get(
				"SELECT COUNT(*) AS events FROM sse_events WHERE deck_id=?",
				registeredDeck.id,
			)?.events,
		).toBe(1);
		await assertError(
			await call(`/agent/turns/${randomUUID()}/events`),
			404,
			"DECK_NOT_FOUND",
		);
		const task = CreateAgentTurnResponseSchema.parse(
			await (
				await write(`${root}/agent/turns`, {
					slideId: "cover",
					targetKey: "title",
					instruction: "manual update",
				})
			).json(),
		);
		const initial = (await lifetime.core()).store.events(
			registeredDeck.id,
			task.turnId,
			0,
		);
		await patch.execute(
			{
				deckId: registeredDeck.id,
				slideId: "cover",
				patch: JSON.stringify({ setTitle: "Written by main chat" }),
			},
			exec,
		);
		const headers = {
			authorization: "Fixture good",
			"last-event-id": initial[0]?.id ?? "0",
		};
		const sse = await fetch(server.origin + task.streamUrl, {
			headers,
			signal: AbortSignal.timeout(4000),
		});
		expect(sse.headers.get("content-type")).toBe("text/event-stream");
		const reader = sse.body?.getReader();
		if (!reader) throw new Error("No event stream");
		const receive = async (marker: string) => {
			let text = "";
			while (!text.includes(marker)) {
				const chunk = await reader.read();
				if (chunk.done) break;
				text += Buffer.from(chunk.value).toString();
			}
			return text;
		};
		const replay = await receive('"version":2');
		expect(replay).toContain("event: deck.external-updated");
		expect(replay).toContain('"source":"tool"');
		expect(replay).not.toContain(`id: ${initial[0]?.id}\n`);
		const deckEvents = deckStream(await call(`${root}/events`));
		let priorId = Number(
			/^id: ([0-9]+)\nevent: deck.external-updated$/m.exec(replay)?.[1],
		);
		try {
			for (const [version, title] of [
				[3, "Live main chat edit"],
				[4, "Second main chat edit"],
			] as const) {
				await patch.execute(
					{
						deckId: registeredDeck.id,
						slideId: "cover",
						patch: JSON.stringify({ setTitle: title }),
					},
					exec,
				);
				const live = await receive(`"version":${version}`);
				const deckEvent = await deckEvents.next();
				expect(live).toContain(
					`id: ${deckEvent.id}\nevent: deck.external-updated`,
				);
				expect(deckEvent.data).toEqual({
					deckId: registeredDeck.id,
					version,
					source: "tool",
				});
				const next = DeckEventCursorSchema.parse(deckEvent.id);
				expect(next).toBeGreaterThan(priorId);
				priorId = next;
			}
		} finally {
			await deckEvents.close();
			await reader.cancel();
		}
		expect((await payload(await call(root))).deck.slides[0]?.title).toBe(
			"Second main chat edit",
		);
		expect(
			DraftAgentSessionSchema.parse(
				await (await call(`${root}/agent/session`)).json(),
			).boundDshSessionId,
		).toBe("native-0001");
	});
	it("returns a verified workbench file path from the native export tool", async () => {
		const sample = await create();
		const tool = createTools(lifetime.workspaces, lifetime.core).find(
			(item) => item.name === "ppt_deck_export",
		);
		if (!tool) throw new Error("Missing export tool");
		const result = ExportResponseSchema.extend({ filePath: z.string() }).parse(
			await tool.execute(
				{ deckId: sample.id, format: "json" },
				{ agent: { session: { header: { cwd: first } } } },
			),
		);
		expect(
			result.filePath.startsWith(`${join(area, "state", "blobs", "exports")}/`),
		).toBe(true);
		expect(sha256(await readFile(result.filePath))).toBe(result.sha256);
		expect(result.validationSummary.status).toBe("PASS");
	});
	it("runs the launchpad adapters and wish fallback through the real engine", async () => {
		const markdown =
			"# Overview\n\n## First\nA concise point.\n\n## Second\nA follow-up.";
		const outline = await call("/launchpad/parse-markdown", {
			method: "POST",
			body: JSON.stringify({ markdown }),
		});
		expect(outline.status).toBe(200);
		expect(
			MarkdownResponseSchema.parse(await outline.json()).deck.slides.length,
		).toBeGreaterThanOrEqual(2);
		const example = await readFile(
			join(
				skillDir,
				"tests/scenarios/s08_styles_and_exported/deck-magazine.html",
			),
			"utf8",
		);
		const analyzed = await call("/launchpad/analyze-html", {
			method: "POST",
			body: JSON.stringify({ source: example }),
		});
		expect(analyzed.status).toBe(200);
		expect(
			HtmlAnalysisSchema.parse(await analyzed.json()).theme.recommended_style,
		).toBe("magazine");
		const entry = await create();
		const wish = await write("/launchpad/wish-outline", {
			deckId: entry.id,
			prompt: "Plan a launch review without invented metrics.",
		});
		expect(wish.status).toBe(200);
		expect(WishResponseSchema.parse(await wish.json())).toMatchObject({
			engine: "fallback-rules",
			gapData: [{ field: "evidence" }],
		});
	});
	it("generates a real Wish fallback from an empty workspace with audience, slide count and style", async () => {
		const response = await write("/launchpad/wish-outline", {
			prompt: "准备一份交付评审草案。\n## 用户输入的原始小节",
			audience: "技术评审委员会",
			targetSlides: 12,
			style: "academic",
		});
		expect(response.status).toBe(200);
		const wish = WishResponseSchema.parse(await response.json());
		expect(wish).toMatchObject({
			engine: "fallback-rules",
			deck: { theme: { style: "academic" } },
			gapData: [
				{
					field: "evidence",
					question: expect.stringContaining("技术评审委员会"),
				},
			],
		});
		expect(wish.deck.slides).toHaveLength(12);
		const workspaceStore = (await lifetime.core()).store;
		expect(workspaceStore.decks(first)).toEqual([]);
		expect(
			workspaceStore.get("SELECT COUNT(*) AS sessions FROM agent_sessions")
				?.sessions,
		).toBe(0);
		for (const targetSlides of [3, 13, 4.5]) {
			await assertError(
				await write("/launchpad/wish-outline", {
					prompt: "Draft",
					targetSlides,
				}),
				400,
				"INVALID_PAYLOAD",
			);
		}
	});
	it("passes Wish options and a temporary UUID session to the stub, then uses the real renderer", async () => {
		const calls: Array<{
			sessionId: string;
			messages: Array<{ content: Array<{ text: string }> }>;
		}> = [];
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		services.set("llm", {
			prepareCall: async () => ({
				config: {},
				async *stream(input: (typeof calls)[number]) {
					calls.push(input);
					yield {
						type: "text-delta",
						text: JSON.stringify({
							title: "Summary",
							subtitle: "Customer briefing",
							sections: [
								{ heading: "Status", bullets: ["Open points."] },
								{ heading: "Options", bullets: ["Review alternatives."] },
								{ heading: "Risks", bullets: ["Check assumptions."] },
								{ heading: "Gaps", bullets: ["Confirm sources."] },
							],
							gapData: [{ field: "source", question: "Verify the source." }],
						}),
					};
				},
			}),
		});
		const request = {
			prompt: "Plan the review",
			audience: "Customer briefing",
			targetSlides: 5,
			style: "pitch-dark",
		};
		const key = randomUUID();
		const result = await write("/launchpad/wish-outline", request, {}, key);
		expect(result.status).toBe(200);
		const wish = WishResponseSchema.parse(await result.json());
		expect(wish).toMatchObject({
			engine: "stub/local",
			deck: { theme: { style: "pitch-dark" } },
			gapData: [{ field: "source" }],
		});
		expect(wish.deck.slides).toHaveLength(5);
		expect(wish.deck.slides[0]).toMatchObject({
			title: "Summary",
			subtitle: "Customer briefing",
		});
		expect(
			WishResponseSchema.parse(
				await (await write("/launchpad/wish-outline", request, {}, key)).json(),
			),
		).toEqual(wish);
		expect(calls).toHaveLength(1);
		const invocation = calls[0];
		expect(invocation?.sessionId).toMatch(
			/^dsh-ppt-wish-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		const data = invocation?.messages[0]?.content[0]?.text;
		expect(data).toBe(
			`<deck_data>${JSON.stringify({ prompt: request.prompt, audience: request.audience, targetSlides: 5, sectionCount: 4, style: "pitch-dark" })}</deck_data>`,
		);

		const existing = await create();
		const resultForDeck = await write("/launchpad/wish-outline", {
			deckId: existing.id,
			prompt: request.prompt,
			targetSlides: 5,
		});
		expect(WishResponseSchema.parse(await resultForDeck.json())).toMatchObject({
			engine: "stub/local",
			deck: { theme: { style: existing.deck.theme.style } },
		});
		expect(calls[1]?.sessionId).toBe(
			(await lifetime.core()).store.session(existing.id).sessionId,
		);
		expect(calls[1]?.messages[0]?.content[0]?.text).toBe(
			`<deck_data>${JSON.stringify({ prompt: request.prompt, title: existing.deck.deckTitle, targetSlides: 5, sectionCount: 4, style: existing.deck.theme.style })}</deck_data>`,
		);
		expect(await payload(await call(`/decks/${existing.id}`))).toEqual(
			existing,
		);
	});

	it("keeps Wish section ordinals out of evidence while retaining business numbers", async () => {
		const sections = [
			{ heading: "01. Context", bullets: ["Intro."] },
			{ heading: "02 · Results", bullets: ["Review data."] },
			{ heading: "03. Follow-up", bullets: ["Collect notes."] },
		];
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		services.set("llm", {
			prepareCall: async () => ({
				async *stream(input: { system: string }) {
					expect(input.system).toContain("at least one gapData entry");
					expect(input.system).toContain("non-empty field and question");
					yield {
						type: "text-delta",
						text: JSON.stringify({
							title: "Review",
							sections,
							gapData: [{ field: "source", question: "Verify the source." }],
						}),
					};
					yield { type: "finish", reason: { kind: "stop" } };
				},
			}),
		});
		const wish = (prompt: string) =>
			write("/launchpad/wish-outline", { prompt });
		const numbered = WishResponseSchema.parse(
			await (await wish("Verify our results.")).json(),
		);
		expect(numbered.engine).toBe("stub/local");
		expect(numbered.deck.slides.map((slide) => slide.title)).toEqual([
			"Review",
			"01. Context",
			"02 · Results",
			"03. Follow-up",
		]);

		sections[1] = { heading: "02 · Results", bullets: ["The rate was 80%."] };
		const missing = WishResponseSchema.parse(
			await (await wish("Verify our results.")).json(),
		);
		expect(missing.engine).toBe("fallback-rules");
		const supplied = WishResponseSchema.parse(
			await (await wish("The confirmed rate is 80%.")).json(),
		);
		expect(supplied.engine).toBe("stub/local");
	});

	function useWishFixture(currentText: () => string) {
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		services.set("llm", {
			prepareCall: async () => ({
				async *stream() {
					yield { type: "text-delta", text: currentText() };
					yield { type: "finish", reason: { kind: "stop" } };
				},
			}),
		});
	}

	it.each([
		{ targetSlides: 4, modelSectionCount: 2, afterPython: false },
		{ targetSlides: 12, modelSectionCount: 12, afterPython: false },
		{ targetSlides: 4, modelSectionCount: 3, afterPython: true },
	])("checks Wish page counts for $targetSlides pages (engine called: $afterPython)", async ({
		targetSlides,
		modelSectionCount,
		afterPython,
	}) => {
		const privateTitle = "PRIVATE_MODEL_TITLE_CANARY";
		const privateBullet = "PRIVATE_MODEL_BULLET_CANARY";
		const privatePrompt = "PRIVATE_USER_PROMPT_CANARY";
		const plan = {
			title: privateTitle,
			sections: Array.from({ length: modelSectionCount }, () => ({
				heading: "Context",
				bullets: [privateBullet],
			})),
			gapData: [{ field: "source", question: "Check the original records." }],
		};
		const text = JSON.stringify(plan);
		useWishFixture(() => text);
		const app = await lifetime.core();
		const real = app.engine.json.bind(app.engine);
		const modelInputs: string[] = [];
		const hook = vi
			.spyOn(app.engine, "json")
			.mockImplementation(async (...args) => {
				const markdown = (args[1] as { markdown?: string })?.markdown;
				if (
					args[0] !== "/parse-markdown" ||
					!markdown?.startsWith(`# ${privateTitle}`)
				)
					return real(...args);
				modelInputs.push(markdown);
				const realResult = MarkdownResponseSchema.parse(await real(...args));
				expect(realResult.deck.slides).toHaveLength(4);
				return {
					...realResult,
					deck: {
						...realResult.deck,
						slides: realResult.deck.slides.slice(0, -1),
					},
				};
			});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const response = await write("/launchpad/wish-outline", {
				prompt: privatePrompt,
				targetSlides,
			});
			const wish = WishResponseSchema.parse(await response.json());
			expect(wish.engine).toBe("fallback-rules");
			expect(wish.deck.slides).toHaveLength(targetSlides);
			expect(modelInputs).toEqual(
				afterPython
					? [
							[
								`# ${privateTitle}`,
								...Array.from(
									{ length: modelSectionCount },
									() => `## Context\n- ${privateBullet}`,
								),
							].join("\n\n"),
						]
					: [],
			);
			expect(warn.mock.calls).toEqual([
				[
					JSON.stringify({
						requestId: response.headers.get("X-Request-Id"),
						finishKind: "stop",
						errorCode: null,
						visibleTextBytes: Buffer.byteLength(text),
						rejectStage: "slide_count_mismatch",
						gapDataLength: 1,
						targetSlides,
						modelSectionCount,
						parsedSlideCount: afterPython ? 3 : null,
						fallback: true,
					}),
				],
			]);
		} finally {
			warn.mockRestore();
			hook.mockRestore();
		}
	});

	it("validates single-line Wish fields and renders the largest valid plan", async () => {
		const section = { heading: "Context", bullets: ["A concise point."] };
		const sections = Array.from({ length: 11 }, () => section);
		const plan = {
			title: "Structured outline",
			sections,
			gapData: [{ field: "source", question: "Check the original records." }],
		};
		let text = JSON.stringify(plan);
		useWishFixture(() => text);
		const wish = () =>
			write("/launchpad/wish-outline", {
				prompt: "Prepare an outline.",
				targetSlides: 12,
			});
		const candidate = WishResponseSchema.parse(await (await wish()).json());
		expect(candidate.engine).toBe("stub/local");
		expect(candidate.deck.slides).toHaveLength(12);
		expect(candidate.deck.slides[0]?.title).toBe(plan.title);
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			for (const invalid of [
				{ ...plan, title: "Cover ### injection" },
				{ ...plan, subtitle: "Subtitle\r\n## Another slide" },
				{
					...plan,
					sections: [
						{ ...section, heading: "Heading\u2028## Another slide" },
						...sections.slice(1),
					],
				},
				{
					...plan,
					sections: [
						{ ...section, bullets: ["\x60\x60\x60bad fence"] },
						...sections.slice(1),
					],
				},
				{
					...plan,
					sections: [{ ...section, bullets: [] }, ...sections.slice(1)],
				},
				{
					...plan,
					sections: [
						{ ...section, bullets: Array.from({ length: 7 }, () => "Point") },
						...sections.slice(1),
					],
				},
				{ ...plan, gapData: [{ ...plan.gapData[0], unexpected: true }] },
				{ ...plan, markdown: "# Old contract" },
			]) {
				warn.mockClear();
				text = JSON.stringify(invalid);
				const response = await wish();
				const fallback = WishResponseSchema.parse(await response.json());
				expect(fallback.engine).toBe("fallback-rules");
				expect(fallback.deck.slides).toHaveLength(12);
				expect(warn.mock.calls).toEqual([
					[
						JSON.stringify({
							requestId: response.headers.get("X-Request-Id"),
							finishKind: "stop",
							errorCode: null,
							visibleTextBytes: Buffer.byteLength(text),
							rejectStage: "plan_schema",
							gapDataLength: 1,
							targetSlides: 12,
							modelSectionCount: 11,
							parsedSlideCount: null,
							fallback: true,
						}),
					],
				]);
			}
		} finally {
			warn.mockRestore();
		}
	});

	it("logs only allowlisted Wish diagnostic metadata and uses the server request ID", async () => {
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		const canaryText = "PRIVATE_MODEL_TEXT_CANARY";
		const canaryCode = "CREDENTIAL_CODE_CANARY";
		services.set("llm", {
			prepareCall: async () => ({
				async *stream() {
					yield { type: "text-delta", text: canaryText };
					yield {
						type: "finish",
						reason: {
							kind: "error",
							failure: { code: canaryCode, message: canaryText },
						},
					};
				},
			}),
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const response = await write(
				"/launchpad/wish-outline",
				{ prompt: "PRIVATE_USER_PROMPT_CANARY" },
				{ headers: { "X-Request-Id": canaryCode } },
			);
			expect(response.status).toBe(200);
			expect(WishResponseSchema.parse(await response.json()).engine).toBe(
				"fallback-rules",
			);
			const requestId = response.headers.get("X-Request-Id");
			expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
			expect(warn.mock.calls).toEqual([
				[
					JSON.stringify({
						requestId,
						finishKind: "error",
						errorCode: null,
						visibleTextBytes: Buffer.byteLength(canaryText),
						rejectStage: "sse_error",
						gapDataLength: null,
						targetSlides: 4,
						modelSectionCount: null,
						parsedSlideCount: null,
						fallback: true,
					}),
				],
			]);
		} finally {
			warn.mockRestore();
		}
	});
	it("limits Wish parse diagnostics to structural metadata", async () => {
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		const text = '说明 {"secret":"PRIVATE_MODEL_CREDENTIAL_CANARY",} 完成';
		services.set("llm", {
			async prepareCall(config: Record<string, unknown>) {
				expect(config).toStrictEqual({
					provider: "stub",
					model: "local",
					maxTokens: 1600,
				});
				return {
					async *stream(input: { system: string }) {
						expect(input.system).toContain(
							"Output exactly one valid JSON object",
						);
						expect(input.system).toContain("escape line breaks as \\n");
						expect(input.system).toContain('"gapData":');
						expect(input).not.toHaveProperty("responseFormat");
						yield { type: "text-delta", text };
						yield { type: "finish", reason: { kind: "stop" } };
					},
				};
			},
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const response = await write("/launchpad/wish-outline", {
				prompt: "PRIVATE_PROMPT_CANARY",
			});
			expect(WishResponseSchema.parse(await response.json()).engine).toBe(
				"fallback-rules",
			);
			expect(warn.mock.calls).toEqual([
				[
					JSON.stringify({
						requestId: response.headers.get("X-Request-Id"),
						finishKind: "stop",
						errorCode: null,
						visibleTextBytes: Buffer.byteLength(text),
						rejectStage: "json_parse",
						gapDataLength: null,
						targetSlides: 4,
						modelSectionCount: null,
						parsedSlideCount: null,
						fallback: true,
						parseErrorKind: "invalid_json_syntax",
						parseErrorOffset: null,
						hadFence: false,
						leadingNonWsChars: 2,
						trailingNonWsChars: 2,
					}),
				],
			]);
		} finally {
			warn.mockRestore();
		}
	});

	it("uses a local model stub with the stable gateway ID, restores review and applies a versioned diff", async () => {
		const seen: string[] = [];
		services.set("agentDefaultModel", {
			currentSelection: () => ({ provider: "stub", model: "local" }),
		});
		services.set("llm", {
			listProviders: () => [{ id: "stub" }],
			listModels: () => [{ id: "local", name: "Local only" }],
			prepareCall: async (options: Record<string, unknown>) => {
				expect(options).toStrictEqual({
					provider: "stub",
					model: "local",
					maxTokens: 1100,
				});
				return {
					config: {},
					async *stream(input: { sessionId: string; system: string }) {
						expect(input.system).toContain(
							"Output exactly one valid JSON object",
						);
						expect(input.system).toContain("escape line breaks as \\n");
						expect(input.system).toContain('"patch":');
						expect(input).not.toHaveProperty("responseFormat");
						seen.push(input.sessionId);
						yield {
							type: "text-delta",
							text:
								"Plan:\n" +
								JSON.stringify({
									patch: { setTitle: "Reviewed title" },
									summary: "Changed only the title",
								}) +
								"\nDone.",
						};
					},
				};
			},
		});
		const created = await create();
		const root = `/decks/${created.id}`;
		const turn = CreateAgentTurnResponseSchema.parse(
			await (
				await write(`${root}/agent/turns`, {
					slideId: "cover",
					targetKey: "title",
					instruction: "revise this title",
				})
			).json(),
		);
		await expect
			.poll(async () => {
				const snapshot = DraftAgentSessionSchema.parse(
					await (await call(`${root}/agent/session`)).json(),
				);
				return snapshot.activeTurn?.status;
			})
			.toBe("review");
		expect(seen).toEqual([`dsh-ppt-deck-${created.id}`]);
		expect((await payload(await call(root))).deck.slides[0]?.title).toBe(
			"Delivery review",
		);
		const action = `/agent/turns/${turn.turnId}/decision`;
		await assertError(
			await write(action, { action: "apply" }),
			400,
			"INVALID_PAYLOAD",
		);
		expect(
			await (
				await write(
					action,
					{ action: "apply" },
					{ headers: { "if-match": '"1"' } },
				)
			).json(),
		).toEqual({ status: "applied", version: 2 });
		expect((await payload(await call(root))).deck.slides[0]?.title).toBe(
			"Reviewed title",
		);
	});
});

it("registers and revokes Cordis domains independently", async () => {
	type Context = Parameters<typeof apply>[0];
	const bus = new Map<string, unknown>();
	const installations = new Map<
		string,
		{ setup: (child: Context) => unknown; remove: () => void }
	>();
	const records = new Set<string>();
	const context = (cleanup: Array<() => void>): Context => ({
		get: (name) => bus.get(name),
		effect(setup) {
			const dispose = setup();
			if (dispose) cleanup.push(dispose);
		},
		inject([name], setup) {
			if (!name) throw new Error("Missing injection service");
			installations.set(name, { setup, remove: () => {} });
		},
	});
	const root: Array<() => void> = [];
	apply(context(root), { skillDir });
	function set(name: string, service: unknown) {
		bus.set(name, service);
		const entry = installations.get(name);
		if (!entry) throw new Error("Capability not registered");
		const cleanup: Array<() => void> = [];
		entry.setup(context(cleanup));
		entry.remove = () => {
			for (const dispose of cleanup) dispose();
			bus.delete(name);
		};
	}
	const record = (name: string) => {
		records.add(name);
		return () => {
			records.delete(name);
		};
	};
	expect(records.size).toBe(0);
	set("skills", { registerProvider: () => record("skill") });
	set("tools", { register: (tool: { name: string }) => record(tool.name) });
	expect(records.size).toBe(6);
	set("webServer", {
		register: (route: { path: string }) => record(route.path),
	});
	expect(records.has("/ppt-studio")).toBe(true);
	installations.get("skills")?.remove();
	expect(records.has("skill")).toBe(false);
	expect(records.size).toBe(6);
	installations.get("webServer")?.remove();
	expect(records.size).toBe(5);
	installations.get("tools")?.remove();
	expect(records.size).toBe(0);
	for (const close of root) close();
	const provider = createSkillProvider(skillDir);
	const [candidate] = await provider.list();
	expect((await provider.get(candidate))?.content).toContain(
		"ppt_deck_register",
	);
});

it("authenticates the real sidecar handshake, restarts after process exit, and reaps on dispose", async () => {
	const dir = await mkdtemp(join(tmpdir(), "ppt-engine-lifetime-"));
	const marker = join(dir, "pid");
	const launcher = join(dir, "launcher");
	const quoted = (word: string) => `'${word.replaceAll("'", "'\"'\"'")}'`;
	await writeFile(
		launcher,
		`#!/bin/sh\nprintf '%s\n' "$$" > ${quoted(marker)}\nexec ${quoted(engine.python)} "$@"\n`,
		{ mode: 0o700 },
	);
	const transport = new Engine({ ...engine, python: launcher });
	const pid = async () => Number(await readFile(marker, "utf8"));
	try {
		expect(await transport.json("/health")).toMatchObject({
			status: "ok",
			protocol: "dsh-ppt-engine.1",
		});
		const first = await pid();
		process.kill(first, "SIGTERM");
		await expect
			.poll(() => {
				try {
					process.kill(first, 0);
					return false;
				} catch {
					return true;
				}
			})
			.toBe(true);
		expect(await transport.json("/health")).toMatchObject({ status: "ok" });
		const second = await pid();
		expect(second).not.toBe(first);
		await transport.dispose();
		expect(() => process.kill(second, 0)).toThrow(/ESRCH/);
	} finally {
		await transport.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});
