import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as c from "#contracts";
import { z } from "zod";
import { limitedText, type Commit, type Workbench } from "./application.js";
import { badInput, HostFault, notFound } from "./faults.js";
import { serveWorkbench } from "./static.js";
import type { CachedReply } from "./store.js";
import type { Lookup, TrustedWorkspace, Workspaces } from "./workspace.js";

type RequestData = {
	app: Workbench;
	requestId: string;
	workspace: string;
	id: string;
	match?: number;
	response: ServerResponse;
	lastEventId: string | undefined;
};
type Special = "sse" | "deck-sse" | "download";
export interface Route {
	method: "GET" | "POST" | "PUT" | "DELETE";
	path: string;
	status: number;
	input?: z.ZodType<unknown, z.ZodTypeDef, unknown>;
	output?: z.ZodType<unknown, z.ZodTypeDef, unknown>;
	kind?: Special;
	multipart?: true;
	ifMatch?: "required" | "on-apply" | "optional";
	versionETag?: true;
	limit?: number;
	run(ctx: RequestData, input: unknown): Commit | Promise<Commit>;
}
const constant = (value: unknown) => () => value;
const deleted = () => ({ ok: true });
const versionedReply = z.object({ version: c.DeckVersionSchema });
const parse = <T>(
	schema: z.ZodType<T, z.ZodTypeDef, unknown>,
	input: unknown,
): T => {
	const result = schema.safeParse(input);
	if (!result.success)
		throw badInput(
			`${result.error.issues
				.map((issue) => issue.path.join(".") || "body")
				.slice(0, 5)
				.join(", ")} does not match the v1 contract.`,
		);
	return result.data;
};
function json<I>(
	route: Omit<Route, "input" | "run">,
	input: z.ZodType<I, z.ZodTypeDef, unknown>,
	run: (ctx: RequestData, value: I) => Commit | Promise<Commit>,
): Route {
	return {
		...route,
		input,
		run: (ctx, value) => run(ctx, parse(input, value)),
	};
}
function read(
	path: string,
	output: Route["output"],
	run: (ctx: RequestData) => unknown | Promise<unknown>,
): Route {
	return {
		method: "GET",
		path,
		status: 200,
		output,
		run: async (ctx) => constant(await run(ctx)),
	};
}
function remove(path: string, operation: (ctx: RequestData) => void): Route {
	return {
		method: "DELETE",
		path,
		status: 200,
		output: c.DeleteResultSchema,
		run: (ctx) => () => {
			operation(ctx);
			return deleted();
		},
	};
}
function textLimit(bodyLimit: number) {
	// JSON string escaping can expand each input byte into six envelope bytes.
	return Math.max(128 * 1024, 6 * bodyLimit + 1024);
}
export const routes: readonly Route[] = [
	read("/bootstrap", c.BootstrapResponseSchema, async ({ app, workspace }) => {
		const [models, engineOk, gallery] = await Promise.all([
			app.agent.catalog(workspace),
			app.ready(),
			app.engine
				.json("/gallery")
				.then((value) => c.GallerySchema.parse(value))
				.catch(() => null),
		]);
		return {
			...models,
			decks: app.store.decks(workspace),
			gallery,
			workspaceCwd: workspace,
			capabilities: {
				engineOk,
				pdfEngine: "client-print",
				nativeBinding: app.native.available(),
			},
		};
	}),
	read("/models", c.ModelsResponseSchema, ({ app, workspace }) =>
		app.agent.catalog(workspace),
	),
	json(
		{
			method: "PUT",
			path: "/settings/model",
			status: 200,
			output: c.ModelsResponseSchema,
		},
		c.SetModelRequestSchema,
		async ({ app, workspace }, value) => {
			const models = await app.agent.catalog(workspace);
			if (
				value.selection &&
				!models.availableModels.some(
					(model) =>
						model.provider === value.selection?.provider &&
						model.model === value.selection.model,
				)
			) {
				throw badInput("Select an available DSH model.");
			}
			return () => {
				app.agent.setModel(workspace, value.selection);
				const activeModel = app.agent.model(workspace);
				return {
					...models,
					assistantOverride: value.selection,
					activeModel,
					modelOk: models.modelOk && Boolean(activeModel),
				};
			};
		},
	),
	read("/gallery", c.GallerySchema, ({ app }) => app.engine.json("/gallery")),
	read("/gallery/{id}", c.DeckDocumentSchema, ({ app, id }) =>
		app.engine.json(`/gallery/${id}`),
	),
	read("/decks", z.array(c.DeckSummarySchema), ({ app, workspace }) =>
		app.store.decks(workspace),
	),
	json(
		{
			method: "POST",
			path: "/decks",
			status: 201,
			output: c.DeckPayloadSchema,
		},
		c.CreateDeckRequestSchema,
		({ app, workspace }, value) =>
			app.create(workspace, value.deck, value.deckId),
	),
	read("/decks/{id}", c.DeckPayloadSchema, ({ app, workspace, id }) =>
		app.readDeck(workspace, id),
	),
	json(
		{
			method: "PUT",
			path: "/decks/{id}",
			status: 200,
			output: c.DeckPayloadSchema,
			ifMatch: "required",
		},
		c.SaveDeckRequestSchema,
		({ app, workspace, id, match }, value) => {
			if (match === undefined) throw badInput("If-Match is required.");
			return app.save(workspace, id, match, value.deck);
		},
	),
	remove("/decks/{id}", ({ app, workspace, id }) => {
		app.agent.clear(workspace, id);
		app.store.delete(workspace, id);
		app.store.afterCommit(() => app.hub.closeDeck(id));
	}),
	{
		method: "GET",
		path: "/decks/{id}/events",
		status: 200,
		kind: "deck-sse",
		output: c.DeckExternalUpdateEventSchema,
		run: ({ app, workspace, id, response, lastEventId }) => {
			const cursor = c.DeckEventCursorSchema.safeParse(lastEventId);
			return () => {
				app.store.deckRow(workspace, id);
				app.hub.openDeck(
					response,
					id,
					cursor.success ? cursor.data : undefined,
				);
			};
		},
	},
	read(
		"/decks/{id}/revisions",
		c.RevisionListSchema,
		({ app, workspace, id }) => app.store.revisions(workspace, id),
	),
	json(
		{
			method: "POST",
			path: "/decks/{id}/validate",
			status: 200,
			output: c.ValidationSummarySchema,
		},
		c.ValidateDeckRequestSchema,
		async ({ app, workspace, id }, value) => {
			app.rate(workspace, "validate");
			const current = app.store.deck(workspace, id);
			const deck = value.deck ?? current.deck;
			limitedText(JSON.stringify(deck));
			return constant(await app.gate(deck, value.mode));
		},
	),
	json(
		{
			method: "POST",
			path: "/decks/{id}/autofix",
			status: 200,
			output: c.AutofixResponseSchema,
			ifMatch: "optional",
			versionETag: true,
		},
		c.AutofixRequestSchema,
		({ app, workspace, id, match }, value) =>
			app.repair(workspace, id, value.scopes, match),
	),
	json(
		{
			method: "POST",
			path: "/launchpad/parse-markdown",
			status: 200,
			output: c.MarkdownResponseSchema,
		},
		c.MarkdownRequestSchema,
		async ({ app }, value) =>
			constant(
				await app.engine.json("/parse-markdown", {
					...value,
					markdown: limitedText(value.markdown),
				}),
			),
	),
	json(
		{
			method: "POST",
			path: "/launchpad/analyze-html",
			status: 200,
			output: c.HtmlAnalysisSchema,
		},
		c.AnalyzeHtmlRequestSchema,
		async ({ app }, value) =>
			constant(
				await app.engine.json("/analyze-html", {
					...value,
					source: limitedText(value.source),
				}),
			),
	),
	json(
		{
			method: "POST",
			path: "/launchpad/wish-outline",
			status: 200,
			output: c.WishResponseSchema,
		},
		c.WishRequestSchema,
		async ({ app, workspace, requestId }, value) =>
			constant(await app.agent.wish(workspace, value, requestId)),
	),
	{
		method: "POST",
		path: "/masters/pptx",
		status: 201,
		output: c.MasterResponseSchema,
		input: c.UploadMasterRequestSchema,
		multipart: true,
		run: ({ app, workspace }, input) => {
			if (!(input instanceof File))
				throw badInput("The multipart master field is required.");
			return app.upload(workspace, input);
		},
	},
	json(
		{
			method: "PUT",
			path: "/decks/{id}/master",
			status: 200,
			output: c.DeckPayloadSchema,
		},
		c.BindMasterRequestSchema,
		({ app, workspace, id }, value) =>
			() =>
				app.store.bindMaster(workspace, id, value.masterId),
	),
	json(
		{
			method: "PUT",
			path: "/decks/{id}/session-binding",
			status: 200,
			output: c.DeckPayloadSchema,
		},
		c.BindSessionRequestSchema,
		({ app, workspace, id }, value) =>
			app.bindSession(workspace, id, value.boundDshSessionId),
	),
	read(
		"/decks/{id}/agent/session",
		c.DraftAgentSessionSchema,
		({ app, workspace, id }) => app.agent.snapshot(workspace, id),
	),
	remove("/decks/{id}/agent/session", ({ app, workspace, id }) =>
		app.agent.clear(workspace, id),
	),
	json(
		{
			method: "POST",
			path: "/decks/{id}/agent/turns",
			status: 202,
			output: c.CreateAgentTurnResponseSchema,
		},
		c.CreateAgentTurnRequestSchema,
		({ app, workspace, id }, value) =>
			() => {
				app.rate(workspace, "agent");
				return app.agent.start(workspace, id, value);
			},
	),
	{
		method: "GET",
		path: "/agent/turns/{turnId}/events",
		status: 200,
		kind: "sse",
		output: c.DraftTurnEventSchema,
		run: ({ app, workspace, id, response, lastEventId }) => {
			const after = lastEvent(lastEventId);
			const turn = app.store.turn(id, workspace);
			return () => app.hub.open(response, turn.deckId, id, after);
		},
	},
	{
		method: "POST",
		path: "/agent/turns/{turnId}/cancel",
		status: 200,
		output: c.CancelAgentTurnResponseSchema,
		run:
			({ app, workspace, id }) =>
			() =>
				app.agent.cancel(workspace, id),
	},
	json(
		{
			method: "POST",
			path: "/agent/turns/{turnId}/decision",
			status: 200,
			output: c.AgentDecisionResponseSchema,
			ifMatch: "on-apply",
		},
		c.AgentDecisionRequestSchema,
		({ app, workspace, id, match }, value) =>
			app.agent.planDecision(workspace, id, value.action, match),
	),
	json(
		{
			method: "POST",
			path: "/decks/{id}/exports",
			status: 201,
			output: c.ExportResponseSchema,
		},
		c.ExportRequestSchema,
		({ app, workspace, id }, value) =>
			app.exportDeck(workspace, id, value.format, value.acknowledgeWarnings),
	),
	{
		method: "GET",
		path: "/exports/{eid}/download",
		status: 200,
		kind: "download",
		run: ({ app, workspace, id, response }) => {
			const file = app.download(workspace, id);
			return () => {
				response.writeHead(200, {
					"content-type": file.contentType,
					"content-length": file.bytes.length,
					"content-disposition": `attachment; filename="${file.filename}"`,
					"content-security-policy": "sandbox; default-src 'none'",
				});
				response.end(file.bytes);
			};
		},
	},
];
function matchRoute(method: string, path: string) {
	const values = path.split("/");
	for (const route of routes) {
		if (route.method !== method) continue;
		const parts = route.path.split("/");
		if (parts.length !== values.length) continue;
		const param = parts.findIndex((part) => part.startsWith("{"));
		if (
			!parts.every((part, index) => part === values[index] || index === param)
		)
			continue;
		const schema =
			parts[param] === "{turnId}" ? c.TurnIdSchema : c.HostResourceIdSchema;
		return { route, id: param < 0 ? "" : parse(schema, values[param]) };
	}
	throw notFound();
}

type Connection = {
	requestRejection(input: { headers: IncomingMessage["headers"] }): unknown;
};
const forbidden = () =>
	new HostFault(
		"ORIGIN_FORBIDDEN",
		"This request is not authorized by the DSH host.",
	);
async function authorize(req: IncomingMessage, lookup: Lookup) {
	const conn = lookup("connection") as Connection | undefined;
	let outcome: unknown;
	if (typeof conn?.requestRejection !== "function") throw forbidden();
	try {
		outcome = await conn.requestRejection({ headers: req.headers });
	} catch {
		throw forbidden();
	}
	if (outcome === undefined) return;
	const denial = z
		.union([
			z.number(),
			z.object({ status: z.number() }).transform((value) => value.status),
		])
		.safeParse(outcome);
	if (denial.success && denial.data === 401)
		throw new HostFault(
			"UNAUTHORIZED",
			"The DSH session is not authenticated.",
		);
	throw forbidden();
}
function send(response: ServerResponse, status: number, body: unknown) {
	const bytes = JSON.stringify(body);
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": Buffer.byteLength(bytes),
	});
	response.end(bytes);
}
function responseFault(error: unknown) {
	if (error instanceof HostFault) return error;
	return new HostFault(
		"INTERNAL_ERROR",
		"The Workbench could not complete the request.",
	);
}
async function readBody(request: IncomingMessage, limit: number) {
	if (Number(request.headers["content-length"]) > limit)
		throw new HostFault(
			"FILE_TOO_LARGE",
			"The upload exceeds the allowed size.",
		);
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of request.iterator({
		destroyOnReturn: false,
	}) as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > limit)
			throw new HostFault(
				"FILE_TOO_LARGE",
				"The upload exceeds the allowed size.",
			);
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, size);
}
async function inputFor(req: IncomingMessage, route: Route, raw: Buffer) {
	if (route.multipart) {
		const contentType = req.headers["content-type"];
		if (!contentType?.startsWith("multipart/form-data;"))
			throw new HostFault(
				"UNSUPPORTED_FILE_TYPE",
				"A multipart master is required.",
			);
		let form: FormData;
		try {
			form = await new Request("http://127.0.0.1/", {
				method: "POST",
				headers: { "content-type": contentType },
				body: new Uint8Array(raw),
			}).formData();
		} catch {
			throw badInput("The multipart upload is malformed.");
		}
		const master = form.get("master");
		let parts = 0;
		form.forEach(() => {
			parts++;
		});
		if (parts !== 1 || !(master instanceof File))
			throw badInput("The multipart upload needs one master file.");
		return master;
	}
	if (!raw.length) return {};
	if (
		!req.headers["content-type"]?.toLowerCase().startsWith("application/json")
	) {
		throw new HostFault("UNSUPPORTED_FILE_TYPE", "Use application/json.");
	}
	try {
		return JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(raw),
		) as unknown;
	} catch {
		throw badInput("The request body is not valid UTF-8 JSON.");
	}
}
function lastEvent(raw: unknown) {
	if (raw === undefined) return 0;
	if (
		typeof raw !== "string" ||
		!/^\d{1,16}$/.test(raw) ||
		!Number.isSafeInteger(Number(raw))
	)
		throw badInput("Last-Event-ID is invalid.");
	return Number(raw);
}

export interface HttpOptions {
	lookup: Lookup;
	workspaces: Workspaces;
	core(): Promise<Workbench>;
	signal?: AbortSignal;
	staticRoot?: string;
	trustedWorkspace?(request: IncomingMessage): TrustedWorkspace | undefined;
	onUnexpected?(error: unknown): void;
}
export function createHttpHandler(options: HttpOptions) {
	const live = new Map<
		string,
		{ hash: string; result: Promise<CachedReply> }
	>();
	return async function handle(
		request: IncomingMessage,
		response: ServerResponse,
	) {
		const requestId = randomUUID();
		response.setHeader("X-Request-Id", requestId);
		response.setHeader("Cache-Control", "no-store");
		response.setHeader("X-Content-Type-Options", "nosniff");
		try {
			await authorize(request, options.lookup);
			options.signal?.throwIfAborted();
			const method = request.method ?? "GET";
			const rawPath = request.url ?? "";
			if (!rawPath.startsWith("/") || rawPath.startsWith("//"))
				throw badInput();
			const url = new URL(rawPath, "http://127.0.0.1");
			if (!url.pathname.startsWith(`${c.API_BASE_PATH}/`)) {
				const appPath =
					url.pathname === "/ppt-studio" ||
					url.pathname.startsWith("/ppt-studio/");
				if (method !== "GET" || !options.staticRoot || !appPath)
					throw notFound();
				return await serveWorkbench(url.pathname, options.staticRoot, response);
			}
			const path = url.pathname.slice(c.API_BASE_PATH.length);
			const { route, id } = matchRoute(method, path);
			const writing = method !== "GET";
			if (
				writing &&
				request.headers["sec-fetch-site"] !== "same-origin" &&
				request.headers["sec-fetch-site"] !== "none"
			)
				throw forbidden();
			const key = writing
				? parse(
						c.writeHeadersSchemaForRoute(method, route.path),
						request.headers,
					)["idempotency-key"]?.toLowerCase()
				: undefined;
			const match =
				route.ifMatch === "required" ||
				(route.ifMatch && request.headers["if-match"] !== undefined)
					? parse(c.IfMatchSchema, request.headers["if-match"])
					: undefined;
			const workspace = await options.workspaces.web(
				url.searchParams.get("workspace"),
				options.trustedWorkspace?.(request),
			);
			options.signal?.throwIfAborted();
			const app = await options.core();
			const limit = route.multipart
				? c.MAX_PPTX_UPLOAD_BYTES + 64 * 1024
				: textLimit(c.MAX_TEXT_UPLOAD_BYTES);
			const raw = writing ? await readBody(request, limit) : Buffer.alloc(0);
			const rawEventId = request.headers["last-event-id"];
			const lastEventId = Array.isArray(rawEventId)
				? rawEventId.join(", ")
				: rawEventId;
			const context = {
				app,
				workspace,
				requestId,
				id,
				match,
				response,
				lastEventId,
			};
			if (!writing) {
				options.signal?.throwIfAborted();
				const commit = await route.run(context, undefined);
				options.signal?.throwIfAborted();
				const value = commit();
				if (!route.kind)
					send(response, route.status, route.output?.parse(value));
				return;
			}
			const input = route.input
				? await inputFor(request, route, raw)
				: undefined;
			if (!route.input && raw.length)
				throw badInput("This operation has no request body.");
			let hash = "";
			if (key) {
				const content =
					input instanceof File ? Buffer.from(await input.arrayBuffer()) : raw;
				const media =
					input instanceof File ? input.name : request.headers["content-type"];
				hash = createHash("sha256")
					.update(JSON.stringify([method, workspace, path, match, media]))
					.update(content)
					.digest("hex");
			}
			const process = async () => {
				options.signal?.throwIfAborted();
				const commit = await route.run(context, input);
				options.signal?.throwIfAborted();
				return app.store.atomic(() => {
					const previous = key
						? app.store.replay(key, method, path, hash)
						: undefined;
					if (previous) return previous;
					const body = route.output?.parse(commit());
					const result = { status: route.status, body };
					if (key) app.store.remember(key, method, path, hash, result);
					return result;
				});
			};
			let reply = key ? app.store.replay(key, method, path, hash) : undefined;
			if (!reply) {
				const pending = key ? live.get(key) : undefined;
				if (pending && pending.hash !== hash)
					throw badInput(
						"The idempotency key was already used for a different request.",
					);
				if (pending) {
					reply = await pending.result;
				} else if (key) {
					const result = process();
					live.set(key, { hash, result });
					try {
						reply = await result;
					} finally {
						live.delete(key);
					}
				} else {
					reply = await process();
				}
			}
			if (route.versionETag) {
				const { version } = versionedReply.parse(reply.body);
				response.setHeader("ETag", `"${version}"`);
			}
			send(response, reply.status, reply.body);
		} catch (error) {
			if (options.signal?.aborted) {
				response.destroy();
				return;
			}
			if (!(error instanceof HostFault)) options.onUnexpected?.(error);
			if (response.headersSent) {
				response.destroy();
				return;
			}
			request.resume();
			const fault = responseFault(error);
			send(
				response,
				fault.status,
				c.ApiErrorEnvelopeSchema.parse({
					error: {
						code: fault.code,
						message: fault.message,
						retryable: fault.retryable,
						requestId,
						details: fault.details,
					},
				}),
			);
		}
	};
}
