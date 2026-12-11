import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { ApiErrorEnvelopeSchema, OoxmlReportSchema } from "#contracts";
import { z } from "zod";
import { HostFault } from "./faults.js";

const protocol = "dsh-ppt-engine.1";
const Ready = z
	.object({
		event: z.literal("ready"),
		host: z.literal("127.0.0.1"),
		port: z.number().int().min(1).max(65535),
		pid: z.number().int().positive(),
		protocol: z.literal(protocol),
	})
	.strict();
const Health = z.object({
	status: z.literal("ok"),
	protocol: z.literal(protocol),
	pdfEngine: z.literal("client-print"),
});
export const EngineMetadata = z
	.object({
		filename: z.string().min(1),
		contentType: z.enum([
			"text/html; charset=utf-8",
			"application/vnd.openxmlformats-officedocument.presentationml.presentation",
		]),
		sizeBytes: z.number().int().nonnegative(),
		sha256: z.string().regex(/^[a-f0-9]{64}$/),
		acknowledgedWarnings: z.boolean(),
		validationSummary: z.unknown(),
		ooxmlReport: OoxmlReportSchema.optional(),
	})
	.strict();

export type EngineMetadataValue = z.infer<typeof EngineMetadata>;
export type EngineArtifact = { metadata: EngineMetadataValue; bytes: Buffer };

const failure = () =>
	new HostFault(
		"ENGINE_SIDECAR_UNAVAILABLE",
		"The internal engine is unavailable.",
	);
const corrupt = () =>
	new HostFault(
		"STUDIO_SCRIPT_FAILED",
		"The engine returned an invalid artifact.",
		undefined,
		422,
	);

function parseJson(data: Buffer): unknown {
	try {
		return JSON.parse(data.toString("utf8")) as unknown;
	} catch {
		throw corrupt();
	}
}

export async function cappedResponse(
	response: Response,
	limit: number,
): Promise<Buffer> {
	const length = response.headers.get("content-length");
	if (length !== null && Number(length) > limit) {
		await response.body?.cancel();
		throw corrupt();
	}
	if (!response.body) return Buffer.alloc(0);
	const reader = response.body.getReader();
	const chunks: Buffer[] = [];
	let size = 0;
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			size += chunk.value.byteLength;
			if (size > limit) {
				await reader.cancel();
				throw corrupt();
			}
			chunks.push(Buffer.from(chunk.value));
		}
		return Buffer.concat(chunks, size);
	} finally {
		reader.releaseLock();
	}
}

export function decodeMixed(contentType: string, body: Buffer): EngineArtifact {
	const boundary = /^multipart\/mixed;\s*boundary="([a-zA-Z0-9]{1,70})"$/.exec(
		contentType,
	)?.[1];
	if (!boundary) throw corrupt();
	const line = `--${boundary}`;
	const opening = Buffer.from(`${line}\r\n`);
	const middle = Buffer.from(`\r\n${line}\r\n`);
	const end = Buffer.from(`\r\n${line}--\r\n`);
	const gap = Buffer.from("\r\n\r\n");
	if (
		!body.subarray(0, opening.length).equals(opening) ||
		!body.subarray(-end.length).equals(end)
	)
		throw corrupt();
	const divider = body.indexOf(middle, opening.length);
	if (divider < 0) throw corrupt();
	const first = body.indexOf(gap, opening.length);
	const second = body.indexOf(gap, divider + middle.length);
	const finish = body.length - end.length;
	if (
		first < 0 ||
		first > divider ||
		second < 0 ||
		second > finish ||
		first - opening.length > 1024 ||
		second - divider - middle.length > 4096
	)
		throw corrupt();
	const metaHeaders = body
		.toString("ascii", opening.length, first)
		.split("\r\n");
	if (
		!metaHeaders.includes("Content-Type: application/json; charset=utf-8") ||
		!metaHeaders.includes('Content-Disposition: inline; name="metadata"')
	)
		throw corrupt();
	const result = EngineMetadata.safeParse(
		parseJson(body.subarray(first + gap.length, divider)),
	);
	if (!result.success || result.data.validationSummary === undefined)
		throw corrupt();
	const metadata = result.data;
	const artifactHeaders = body
		.toString("ascii", divider + middle.length, second)
		.split("\r\n");
	if (
		!artifactHeaders.includes(`Content-Type: ${metadata.contentType}`) ||
		!artifactHeaders.some((header) =>
			/^Content-Disposition: attachment; name="artifact"; filename="[a-zA-Z0-9._-]+"; filename\*=UTF-8''[\x21-\x7e]+$/.test(
				header,
			),
		)
	)
		throw corrupt();
	const bytes = body.subarray(second + gap.length, finish);
	if (
		bytes.length !== metadata.sizeBytes ||
		createHash("sha256").update(bytes).digest("hex") !== metadata.sha256
	)
		throw corrupt();
	return { metadata, bytes };
}

type Sidecar = {
	process: ChildProcessWithoutNullStreams;
	base: string;
	secret: string;
};
export interface EngineOptions {
	python: string;
	cwd: string;
	skillDir: string;
	timeoutMs?: number;
}

export class Engine {
	private active: Sidecar | undefined;
	private starting: Promise<Sidecar> | undefined;
	private child: ChildProcessWithoutNullStreams | undefined;
	private disposed = false;
	constructor(private readonly options: EngineOptions) {}

	private async stop(process: ChildProcessWithoutNullStreams): Promise<void> {
		if (
			process.exitCode !== null ||
			process.signalCode !== null ||
			process.pid === undefined
		)
			return;
		const exited = once(process, "exit").then(
			() => {},
			() => {},
		);
		process.kill("SIGTERM");
		const done = new AbortController();
		try {
			await Promise.race([
				exited,
				delay(3000, undefined, { signal: done.signal, ref: false }).then(() => {
					process.kill("SIGKILL");
					return exited;
				}),
			]);
		} finally {
			done.abort();
		}
	}

	private async start(): Promise<Sidecar> {
		if (this.disposed) throw failure();
		const secret = randomBytes(32).toString("hex");
		const child = spawn(this.options.python, ["-m", "app.main"], {
			cwd: this.options.cwd,
			stdio: "pipe",
			env: {
				...process.env,
				HTML_PPT_STUDIO_DIR: this.options.skillDir,
				DSH_INTERNAL_SECRET: secret,
			},
		});
		this.child = child;
		child.stdin.end();
		child.stderr.resume();
		child.stdout.resume();
		child.once("exit", () => {
			if (this.active?.process === child) this.active = undefined;
			if (this.child === child) this.child = undefined;
		});
		const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 10000);
		const lines = createInterface({ input: child.stdout });
		try {
			const ready = await new Promise<z.infer<typeof Ready>>(
				(resolve, reject) => {
					const cleanup = () => {
						child.off("error", failed);
						child.off("exit", failed);
						timeout.removeEventListener("abort", failed);
						lines.off("line", line);
					};
					const failed = () => {
						cleanup();
						reject(failure());
					};
					const line = (text: string) => {
						cleanup();
						try {
							if (text.length > 1024) throw failure();
							const value = Ready.parse(JSON.parse(text));
							if (value.pid !== child.pid) throw failure();
							resolve(value);
						} catch {
							reject(failure());
						}
					};
					child.once("error", failed);
					child.once("exit", failed);
					timeout.addEventListener("abort", failed, { once: true });
					lines.once("line", line);
				},
			);
			const instance = {
				base: `http://127.0.0.1:${ready.port}`,
				secret,
				process: child,
			};
			const health = await this.fetch(instance, "/health", undefined, timeout);
			if (
				!health.ok ||
				!Health.safeParse(parseJson(await cappedResponse(health, 4096)))
					.success ||
				this.disposed
			)
				throw failure();
			this.active = instance;
			return instance;
		} catch {
			await this.stop(child);
			throw failure();
		} finally {
			lines.close();
		}
	}

	private get(): Promise<Sidecar> {
		if (this.disposed) return Promise.reject(failure());
		if (this.active) return Promise.resolve(this.active);
		if (!this.starting)
			this.starting = this.start().finally(() => {
				this.starting = undefined;
			});
		return this.starting;
	}

	private fetch(
		instance: Sidecar,
		path: string,
		body: unknown,
		signal: AbortSignal,
	): Promise<Response> {
		const headers = new Headers({ "X-DSH-Internal-Secret": instance.secret });
		if (body !== undefined && !(body instanceof FormData))
			headers.set("content-type", "application/json");
		return fetch(`${instance.base}/internal/v1${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers,
			signal,
			redirect: "error",
			body:
				body instanceof FormData
					? body
					: body === undefined
						? undefined
						: JSON.stringify(body),
		});
	}

	private async request(
		path: string,
		body: unknown,
		signal?: AbortSignal,
	): Promise<Response> {
		const timeout = AbortSignal.timeout(
			path === "/build" || path === "/pptx/fill" ? 30000 : 10000,
		);
		const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
		for (let attempt = 0; attempt < 2; attempt++) {
			const instance = await this.get();
			try {
				return await this.fetch(instance, path, body, combined);
			} catch {
				if (combined.aborted || attempt === 1) throw failure();
				if (this.active === instance) this.active = undefined;
				await this.stop(instance.process);
			}
		}
		throw failure();
	}

	private async unwrap(result: Response): Promise<Response> {
		if (result.ok) return result;
		const parsed = ApiErrorEnvelopeSchema.safeParse(
			parseJson(await cappedResponse(result, 8 * 1024 * 1024)),
		);
		if (!parsed.success) throw failure();
		const error = parsed.data.error;
		throw new HostFault(
			error.code,
			error.message,
			error.details,
			result.status,
			error.retryable,
		);
	}

	async json(
		path: string,
		body?: unknown,
		signal?: AbortSignal,
	): Promise<unknown> {
		return parseJson(
			await cappedResponse(
				await this.unwrap(await this.request(path, body, signal)),
				16 * 1024 * 1024,
			),
		);
	}

	async artifact(path: string, body: unknown): Promise<EngineArtifact> {
		const response = await this.unwrap(await this.request(path, body));
		return decodeMixed(
			response.headers.get("content-type") ?? "",
			await cappedResponse(response, 110 * 1024 * 1024),
		);
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		this.active = undefined;
		if (this.child) await this.stop(this.child);
		await this.starting?.catch(() => {});
	}
}
