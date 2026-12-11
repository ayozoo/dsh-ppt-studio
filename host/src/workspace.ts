import { realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { z } from "zod";
import { HostFault, notFound } from "./faults.js";

export type Lookup = (service: string) => unknown;
const Entry = z.object({ path: z.string() });
export function canonicalWorkspace(path: unknown): string | undefined {
	try {
		if (typeof path !== "string" || !isAbsolute(path)) return undefined;
		const normalized = realpathSync(path);
		return statSync(normalized).isDirectory() ? normalized : undefined;
	} catch {
		return undefined;
	}
}
const forbidden = () =>
	new HostFault("ORIGIN_FORBIDDEN", "The requested workspace is unavailable.");
export interface TrustedWorkspace {
	cwd?: string;
	accessible?: readonly string[];
}
export class Workspaces {
	constructor(
		private readonly service: Lookup,
		private readonly configured?: string,
		private readonly fallback = process.cwd(),
		private readonly policy?: (cwd: string) => boolean,
	) {}
	async web(filter: string | null, context?: TrustedWorkspace) {
		const active = canonicalWorkspace(context?.cwd);
		const access = new Set(
			(context?.accessible ?? [])
				.map(canonicalWorkspace)
				.filter((cwd) => cwd !== undefined),
		);
		if (active) access.add(active);
		if (filter !== null) {
			const requested = canonicalWorkspace(filter);
			if (
				!requested ||
				!access.has(requested) ||
				this.policy?.(requested) === false
			)
				throw forbidden();
			return requested;
		}
		if (active && this.policy?.(active) !== false) return active;
		if (this.configured !== undefined) {
			const configured = canonicalWorkspace(this.configured);
			if (!configured || this.policy?.(configured) === false) throw forbidden();
			return configured;
		}
		const fallback = canonicalWorkspace(this.fallback);
		if (!fallback || this.policy?.(fallback) === false) throw forbidden();
		// The real registry can resolve host cwd, but its historical list does not authorize alternatives.
		const registry = this.service("workspaceRegistry") as
			| { resolveByPath?(cwd: string): unknown }
			| undefined;
		if (registry?.resolveByPath) {
			const known = Entry.safeParse(await registry.resolveByPath(fallback));
			if (known.success && canonicalWorkspace(known.data.path) === fallback)
				return fallback;
		}
		return fallback;
	}
	tool(exec: unknown) {
		const parsed = z
			.object({
				agent: z.object({
					session: z.object({
						header: z.object({
							cwd: z.string(),
							origin: z.string().optional(),
							delegationDepth: z.number().optional(),
						}),
					}),
				}),
			})
			.safeParse(exec);
		const cwd = canonicalWorkspace(
			parsed.success ? parsed.data.agent.session.header.cwd : undefined,
		);
		const header = parsed.success
			? parsed.data.agent.session.header
			: undefined;
		if (
			!cwd ||
			this.policy?.(cwd) === false ||
			header?.origin === "subagent" ||
			(header?.delegationDepth ?? 0) > 0
		) {
			throw Object.assign(
				new Error(
					"E_WORKSPACE_UNAVAILABLE: A trusted DSH agent workspace is required.",
				),
				{ code: "E_WORKSPACE_UNAVAILABLE" },
			);
		}
		return cwd;
	}
}
export function containedDocument(workspace: string, path: string) {
	if (!isAbsolute(path)) throw forbidden();
	try {
		const real = realpathSync(path);
		if (
			!real.startsWith(workspace === sep ? sep : workspace + sep) ||
			real === workspace ||
			!statSync(real).isFile()
		)
			throw forbidden();
		return real;
	} catch (error) {
		if (error instanceof HostFault) throw error;
		throw forbidden();
	}
}
const Header = z.object({
	id: z.string().optional(),
	cwd: z.string(),
	origin: z.string().optional(),
	delegationDepth: z.number().optional(),
});
export class NativeBinding {
	constructor(private readonly lookup: Lookup) {}
	available() {
		const registry = this.lookup("workspaceRegistry") as
			| { unarchiveSession?: unknown }
			| undefined;
		return (
			typeof registry?.unarchiveSession === "function" &&
			Boolean(this.lookup("sessions") || this.lookup("sessionPersistence"))
		);
	}
	async resume(id: string, workspace: string) {
		const sessions = this.lookup("sessions") as
			| { get?(id: string): { header?: unknown } | undefined }
			| undefined;
		const direct = sessions?.get?.(id)?.header;
		const persistence = this.lookup("sessionPersistence") as
			| {
					listSnapshots?(): Promise<readonly unknown[]>;
					list?(): Promise<readonly unknown[]>;
			  }
			| undefined;
		let header = Header.safeParse(direct);
		if (!header.success && persistence) {
			const entries = await (persistence.listSnapshots?.() ??
				persistence.list?.() ??
				[]);
			for (const entry of entries) {
				const value = z.object({ header: z.unknown() }).safeParse(entry);
				const found = Header.safeParse(
					value.success && value.data.header !== undefined
						? value.data.header
						: entry,
				);
				if (found.success && found.data.id === id) {
					header = found;
					break;
				}
			}
		}
		if (
			!header.success ||
			canonicalWorkspace(header.data.cwd) !== workspace ||
			header.data.origin === "subagent" ||
			(header.data.delegationDepth ?? 0) > 0
		)
			throw notFound();
		const registry = this.lookup("workspaceRegistry") as
			| { unarchiveSession?(id: string): unknown }
			| undefined;
		if (!registry?.unarchiveSession)
			throw new HostFault(
				"INVALID_PAYLOAD",
				"Native session recovery is unavailable.",
			);
		await registry.unarchiveSession(id);
	}
}
