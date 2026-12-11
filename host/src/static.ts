import { readFile, realpath, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join, sep } from "node:path";
import { notFound } from "./faults.js";

const media: Record<string, string> = {
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	svg: "image/svg+xml",
	png: "image/png",
	webp: "image/webp",
	woff2: "font/woff2",
};

export async function serveWorkbench(
	path: string,
	root: string,
	response: ServerResponse,
) {
	if (path === "/ppt-studio") {
		response.writeHead(308, { location: "/ppt-studio/" });
		response.end();
		return;
	}
	const relative =
		path === "/ppt-studio/" ? "index.html" : path.slice("/ppt-studio/".length);
	const asset = /^assets\/[A-Za-z0-9_-]+\.(js|css|svg|png|webp|woff2)$/.exec(
		relative,
	);
	if (relative !== "index.html" && relative !== "icon.svg" && !asset)
		throw notFound();

	const file = await readAsset(root, relative);
	const contentType = media[relative.split(".").at(-1) ?? ""];
	if (!contentType) throw notFound();
	response.writeHead(200, {
		"Content-Type": contentType,
		"Content-Length": file.length,
		"Content-Security-Policy":
			"frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
		"Cache-Control": asset
			? "private, max-age=31536000, immutable"
			: "no-store",
	});
	response.end(file);
}

async function readAsset(root: string, relative: string) {
	try {
		const dir = await realpath(root);
		const file = await realpath(join(dir, relative));
		if (!file.startsWith(dir + sep) || !(await stat(file)).isFile())
			throw notFound();
		return await readFile(file);
	} catch {
		throw notFound();
	}
}
