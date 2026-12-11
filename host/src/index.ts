import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Workbench, type EngineTransport } from "./application.js";
import { BlobStore } from "./blob.js";
import { Engine, type EngineOptions } from "./engine.js";
import { createHttpHandler } from "./routes.js";
import { openStore } from "./store.js";
import { createSkillProvider, createTools } from "./tools.js";
import { Workspaces, type Lookup } from "./workspace.js";

type Dispose = () => void;
interface Context {
	get(service: string): unknown;
	effect(setup: () => undefined | Dispose, label?: string): unknown;
	inject(services: string[], setup: (ctx: Context) => unknown): unknown;
}
interface PluginConfig {
	defaultWorkspace?: string;
	enginePython?: string;
	skillDir?: string;
}
export const inject: string[] = [];
export const name = "dsh-ppt-studio";

export class HostLifetime {
	private coreValue: Promise<Workbench> | undefined;
	private process: Engine | undefined;
	private closed = false;
	readonly workspaces: Workspaces;

	constructor(
		private readonly root: string,
		private readonly settings: EngineOptions,
		readonly lookup: Lookup,
		workspace?: string,
	) {
		this.workspaces = new Workspaces(lookup, workspace);
	}
	private engine() {
		if (this.closed) throw new Error("The Workbench has been unloaded.");
		this.process ??= new Engine(this.settings);
		return this.process;
	}
	core = () => {
		if (this.closed)
			return Promise.reject(new Error("The Workbench has been unloaded."));
		this.coreValue ??= openStore(this.root)
			.then((store) => {
				const transport: EngineTransport = {
					json: (path, value, signal) =>
						this.engine().json(path, value, signal),
					artifact: (path, value) => this.engine().artifact(path, value),
				};
				try {
					return new Workbench(
						store,
						new BlobStore(this.root),
						transport,
						this.lookup,
					);
				} catch (error) {
					store.close();
					throw error;
				}
			})
			.catch((error) => {
				this.coreValue = undefined;
				throw error;
			});
		return this.coreValue;
	};
	async stopWeb() {
		const process = this.process;
		this.process = undefined;
		const core = this.coreValue;
		if (core)
			await core.then(
				(value) => value.hub.close(),
				() => {},
			);
		await process?.dispose();
	}
	async close() {
		if (this.closed) return;
		this.closed = true;
		await this.stopWeb();
		await this.coreValue?.then(
			(core) => core.close(),
			() => {},
		);
	}
}
type WebServer = {
	register(route: {
		kind: "prefix";
		path: string;
		handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
	}): Dispose;
};
type Skills = {
	registerProvider(
		provider: () => ReturnType<typeof createSkillProvider>,
	): Dispose;
};
type Tools = {
	register(tool: ReturnType<typeof createTools>[number]): Dispose;
};
const logUnexpected = (error: unknown) => {
	if (
		error instanceof Error &&
		error.message.startsWith("PPT Workbench requires Node ")
	)
		console.error(error.message);
	else
		console.error(
			"dsh-ppt-studio: unexpected host error",
			error instanceof Error ? error.name : "unknown",
		);
};
export function apply(ctx: Context, config: PluginConfig = {}) {
	const project = fileURLToPath(new URL("../..", import.meta.url));
	const cwd = join(project, "engine");
	const skillDir = resolve(
		config.skillDir ??
			process.env.HTML_PPT_STUDIO_DIR ??
			join(homedir(), "ZENK/project/Skills/html-ppt-studio"),
	);
	const python = resolve(config.enginePython ?? join(cwd, ".venv/bin/python"));
	const workbench = new HostLifetime(
		join(process.env.DSH_HOME ?? join(homedir(), ".dsh"), "ppt-studio"),
		{ cwd, skillDir, python },
		(service) => ctx.get(service),
		config.defaultWorkspace,
	);
	ctx.effect(
		() => () => {
			void workbench.close().catch(logUnexpected);
		},
		"ppt-studio lifetime",
	);
	ctx.inject(["webServer"], (web) =>
		web.effect(() => {
			const service = web.get("webServer") as WebServer;
			const scope = new AbortController();
			const handler = createHttpHandler({
				signal: scope.signal,
				lookup: workbench.lookup,
				workspaces: workbench.workspaces,
				core: workbench.core,
				staticRoot: join(project, "dist/web"),
				onUnexpected: logUnexpected,
			});
			const unregister = service.register({
				kind: "prefix",
				path: "/ppt-studio",
				handler,
			});
			return () => {
				scope.abort();
				unregister();
				void workbench.stopWeb().catch(logUnexpected);
			};
		}, "ppt-studio web prefix"),
	);
	ctx.inject(["skills"], (scope) =>
		scope.effect(() => {
			const service = scope.get("skills") as Skills;
			return service.registerProvider(() => createSkillProvider(skillDir));
		}, "ppt-studio skill provider"),
	);
	ctx.inject(["tools"], (scope) => {
		const service = scope.get("tools") as Tools;
		for (const tool of createTools(workbench.workspaces, workbench.core)) {
			scope.effect(
				() => service.register(tool),
				`ppt-studio tool ${tool.name}`,
			);
		}
	});
}
