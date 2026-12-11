import { createHash, randomUUID } from "node:crypto";
import {
	mkdirSync,
	realpathSync,
	openSync,
	closeSync,
	fsyncSync,
	writeFileSync,
	renameSync,
	unlinkSync,
	readFileSync,
	fstatSync,
	constants,
} from "node:fs";
import { join, dirname, sep } from "node:path";
import { HostResourceIdSchema } from "#contracts";
import { HostFault } from "./faults.js";

export const sha256 = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
export class BlobStore {
	private readonly root: string;
	constructor(base: string) {
		mkdirSync(base, { recursive: true, mode: 0o700 });
		this.root = realpathSync(base);
		for (const path of ["tmp", "blobs", "blobs/masters", "blobs/exports"]) {
			mkdirSync(join(this.root, path), { recursive: true, mode: 0o700 });
			this.directory(join(this.root, path));
		}
	}
	private directory(path: string) {
		const real = realpathSync(path);
		if (real !== path || !real.startsWith(this.root + sep))
			throw new Error("Unsafe Workbench storage directory.");
		return real;
	}
	private file(relative: string) {
		if (
			!/^(masters|exports)\/[A-Za-z0-9_-]{8,64}\.(pptx|potx|html|json)$/.test(
				relative,
			)
		)
			throw new Error("Invalid Blob path.");
		const file = join(this.root, "blobs", relative);
		this.directory(dirname(file));
		return file;
	}
	write(
		kind: "masters" | "exports",
		id: string,
		extension: "pptx" | "potx" | "html" | "json",
		bytes: Buffer,
	) {
		const relative = `${kind}/${HostResourceIdSchema.parse(id)}.${extension}`;
		const target = this.file(relative);
		const tmp = join(
			this.directory(join(this.root, "tmp")),
			`${randomUUID()}.tmp`,
		);
		const fd = openSync(tmp, "wx", 0o600);
		try {
			try {
				writeFileSync(fd, bytes);
				fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
			renameSync(tmp, target);
			const dir = openSync(dirname(target), "r");
			try {
				fsyncSync(dir);
			} finally {
				closeSync(dir);
			}
			return relative;
		} catch (error) {
			try {
				unlinkSync(tmp);
			} catch {
				/* failed before materialization */
			}
			throw error;
		}
	}
	existingPath(relative: string) {
		const target = this.file(relative);
		if (realpathSync(target) !== target)
			throw new Error("Symlink in Blob store.");
		return target;
	}
	read(relative: string, size: number, digest: string) {
		try {
			const target = this.existingPath(relative);
			const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
			try {
				const info = fstatSync(fd);
				if (!info.isFile() || info.size !== size || size > 110 * 1024 * 1024)
					throw new Error("Bad Blob metadata.");
				const bytes = readFileSync(fd);
				if (bytes.length !== size || sha256(bytes) !== digest)
					throw new Error("Bad Blob digest.");
				return bytes;
			} finally {
				closeSync(fd);
			}
		} catch {
			throw new HostFault(
				"STUDIO_SCRIPT_FAILED",
				"The stored artifact failed integrity validation.",
				undefined,
				422,
			);
		}
	}
	remove(relative: string) {
		try {
			unlinkSync(this.file(relative));
		} catch {
			/* Cleanup is best-effort after metadata expires or rolls back. */
		}
	}
}
