import { readFileSync, writeFileSync } from "node:fs";
import { ignoreOverride, zodToJsonSchema } from "zod-to-json-schema";
import * as contracts from "@dsh-ppt-studio/contracts";
import { routes } from "../dist/host/routes.js";

const artifact = new URL("../docs/openapi-v1.yaml", import.meta.url);
const title = (name) => name.replace(/Schema$/, "");
const pathRef = (name) => ({ $ref: `#/components/schemas/${name}` });
const responseRef = (name) => ({ $ref: `#/components/responses/${name}` });
const schemaNames = new Map(
	Object.entries(contracts)
		.filter(
			([name, value]) =>
				name.endsWith("Schema") && typeof value?.safeParse === "function",
		)
		.map(([name, schema]) => [schema, title(name)]),
);
const definitions = new Map(
	[...schemaNames].map(([schema, name]) => [schema._def, { schema, name }]),
);
const schemas = {};
function register(name, schema) {
	if (!schemas[name]) {
		schemas[name] = {};
		const { $schema: _dialect, ...converted } = zodToJsonSchema(schema, {
			$refStrategy: "none",
			effectStrategy: "input",
			override: (definition) => {
				const nested = definitions.get(definition);
				return nested && definition !== schema._def
					? register(nested.name, nested.schema)
					: ignoreOverride;
			},
		});
		schemas[name] = converted;
	}
	return pathRef(name);
}
const errors = Object.fromEntries(
	Object.entries({
		400: "Invalid input or rejected ZIP structure",
		401: "DSH session missing or expired",
		403: "Origin or workspace authorization failed",
		404: "Resource unavailable in the current workspace",
		409: "Deck optimistic lock or agent single-flight conflict",
		413: "Upload exceeds the byte budget",
		415: "Unsupported content type",
		422: "Quality gate blocked, PowerPoint master missing, or renderer rejected output",
		429: "Request or concurrent export limit reached",
		500: "Host operation failed",
		502: "Model unavailable",
		503: "Engine unavailable",
		504: "Agent upstream timeout",
	}).map(([code, description]) => [
		`Error${code}`,
		{
			description,
			headers: { "X-Request-Id": { schema: { type: "string" } } },
			content: {
				"application/json": {
					schema: register(
						"ApiErrorEnvelope",
						contracts.ApiErrorEnvelopeSchema,
					),
				},
			},
		},
	]),
);
const paths = {};
const currentWorkspace = {
	in: "query",
	name: "workspace",
	description:
		"Canonical path selected from the host-authorized workspace set.",
	schema: { type: "string" },
};
for (const route of routes) {
	const operationId = [
		route.method.toLowerCase(),
		...route.path.split("/").slice(1),
	]
		.map((part) => part.replace(/[{}]/g, "").replaceAll("-", "_"))
		.join("_");
	const parameters = [currentWorkspace];
	for (const [, parameter] of route.path.matchAll(/\{(\w+)\}/g)) {
		parameters.push({
			in: "path",
			name: parameter,
			required: true,
			schema:
				parameter === "turnId"
					? register("TurnId", contracts.TurnIdSchema)
					: register("HostResourceId", contracts.HostResourceIdSchema),
		});
	}
	if (route.method !== "GET") {
		parameters.push(
			{
				in: "header",
				name: "Sec-Fetch-Site",
				required: true,
				schema: { enum: ["same-origin", "none"] },
			},
			{
				in: "header",
				name: "Idempotency-Key",
				required: contracts.REQUIRED_IDEMPOTENCY_ROUTES.includes(
					`${route.method} ${route.path}`,
				),
				schema: register("IdempotencyKey", contracts.IdempotencyKeySchema),
			},
		);
	}
	if (route.ifMatch) {
		parameters.push({
			in: "header",
			name: "If-Match",
			required: route.ifMatch === "required",
			description:
				route.ifMatch === "on-apply"
					? "Quoted deck version. Required when applying an agent candidate."
					: "Quoted deck version used for optimistic concurrency.",
			schema: register("DeckETag", contracts.DeckETagSchema),
		});
	}
	if (route.kind === "sse" || route.kind === "deck-sse") {
		parameters.push({
			in: "header",
			name: "Last-Event-ID",
			...(route.kind === "deck-sse"
				? {
						schema: { type: "string" },
						description:
							"Resume from an emitted ID owned by this deck. Missing, malformed or foreign cursors start at the live tail.",
					}
				: { schema: { type: "string", pattern: "^\\d{1,16}$" } }),
		});
	}
	const requestBody = route.multipart
		? {
				required: true,
				content: {
					"multipart/form-data": {
						schema: {
							type: "object",
							additionalProperties: false,
							required: ["master"],
							properties: { master: { type: "string", format: "binary" } },
						},
					},
				},
			}
		: route.input
			? {
					required: route.path !== "/decks/{id}/validate",
					content: {
						"application/json": {
							schema: register(
								schemaNames.get(route.input) ?? `${operationId}_request`,
								route.input,
							),
						},
					},
				}
			: undefined;

	let content;
	if (route.kind === "sse" || route.kind === "deck-sse") {
		const name =
			route.kind === "sse" ? "DraftTurnEvent" : "DeckExternalUpdateEvent";
		content = {
			"text/event-stream": {
				schema: { type: "string" },
				"x-event-payload-schema": register(name, route.output),
				...(route.kind === "deck-sse" && {
					"x-sse-keepalive-comment": "keepalive",
					"x-sse-replay":
						"Live-only unless Last-Event-ID belongs to this deck. An evicted cursor receives only the latest external update before the live stream resumes.",
				}),
			},
		};
	} else if (route.kind === "download") {
		const stream = { schema: { type: "string", format: "binary" } };
		content = Object.fromEntries(
			[
				"application/json",
				"text/html",
				"application/vnd.openxmlformats-officedocument.presentationml.presentation",
			].map((mediaType) => [mediaType, stream]),
		);
	} else {
		content = {
			"application/json": {
				schema: register(
					schemaNames.get(route.output) ?? `${operationId}_response`,
					route.output,
				),
			},
		};
	}
	const responses = {
		[route.status]: {
			description:
				route.status === 202
					? "Turn admitted"
					: route.status === 201
						? "Resource created"
						: "Success",
			headers: {
				"X-Request-Id": { schema: { type: "string" } },
				...(route.versionETag && {
					ETag: {
						required: true,
						description: "Quoted version from the persisted Autofix response.",
						schema: register("DeckETag", contracts.DeckETagSchema),
					},
				}),
			},
			content,
		},
		400: responseRef("Error400"),
		401: responseRef("Error401"),
		403: responseRef("Error403"),
		404: responseRef("Error404"),
		500: responseRef("Error500"),
	};
	for (const code of {
		"/bootstrap": [],
		"/models": [],
		"/settings/model": [],
		"/decks": route.method === "POST" ? [409, 413, 415, 422, 503] : [],
		"/decks/{id}": route.method === "PUT" ? [409, 413, 415, 422, 503] : [],
		"/decks/{id}/validate": [413, 415, 422, 429, 503],
		"/decks/{id}/autofix": [409, 413, 415, 422, 503],
		"/decks/{id}/agent/turns": [409, 413, 415, 429],
		"/agent/turns/{turnId}/decision": [409, 413, 415, 422, 503],
		"/agent/turns/{turnId}/cancel": [409],
		"/decks/{id}/exports": [409, 413, 415, 422, 429, 503],
		"/exports/{eid}/download": [422],
		"/masters/pptx": [413, 415, 422, 503],
		"/launchpad/wish-outline": [413, 415, 422, 502, 503, 504],
		"/launchpad/parse-markdown": [413, 415, 422, 503],
		"/launchpad/analyze-html": [413, 415, 422, 503],
		"/gallery": [503],
		"/gallery/{id}": [503],
	}[route.path] ?? []) {
		responses[code] = responseRef(`Error${code}`);
	}
	paths[route.path] ??= {};
	const path = paths[route.path];
	path[route.method.toLowerCase()] = {
		operationId,
		parameters,
		...(requestBody && { requestBody }),
		responses,
	};
}
const document = {
	openapi: "3.1.0",
	info: {
		title: "DSH PPT Workbench Host API",
		version: "1.0.0",
		description:
			"Same-origin API. Every request is authorized by the DSH connection service. Deck structure is checked before quality diagnostics. PDF uses browser printing.",
	},
	servers: [{ url: contracts.API_BASE_PATH }],
	paths,
	components: { schemas, responses: errors },
};
const yaml = `${JSON.stringify(document, null, 2)}\n`;
if (process.argv.includes("--check")) {
	if (readFileSync(artifact, "utf8") !== yaml) {
		console.error("Host OpenAPI differs from the registered routes and DTOs.");
		process.exitCode = 1;
	} else {
		console.log(`OpenAPI matches ${routes.length} Host operations.`);
	}
} else {
	writeFileSync(artifact, yaml);
	console.log(
		`Wrote ${routes.length} Host operations to docs/openapi-v1.yaml.`,
	);
}
