import { build } from "esbuild";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const clientBuildOptions = {
	entryPoints: ["client/index.js"],
	outfile: "dist/client.js",
	bundle: true,
	format: "iife",
	platform: "browser",
	target: "es2022",
	minify: true,
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await build(clientBuildOptions);
}
