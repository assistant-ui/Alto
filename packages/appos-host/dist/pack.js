import { BundleBuilder } from "wbn";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
// src/lib/pack.ts
var MIME = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".map": "application/json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".wasm": "application/wasm",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".xml": "application/xml",
	".webmanifest": "application/manifest+json",
	".rsc": "text/x-component"
};
function mimeFor(path) {
	const dot = path.lastIndexOf(".");
	return MIME[dot > path.lastIndexOf("/") ? path.slice(dot).toLowerCase() : ""] ?? "application/octet-stream";
}
/**
* Normalizes a file path to "/a/b.js". Rejects empty paths, `..`, and
* paths reserved by the sandbox.
*/
function normalizePath(input) {
	const parts = input.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
	if (parts.length === 0) throw new Error(`Invalid path: "${input}"`);
	if (parts.some((p) => p === "..")) throw new Error(`Path may not contain "..": ${input}`);
	const path = "/" + parts.join("/");
	if (path.startsWith("/__appos/") || path === "/__appos") throw new Error("Paths under /__appos/ are reserved");
	return path;
}
/**
* TypeScript declarations and their maps, which a library build (aui-build)
* writes beside its JavaScript. An app has no use for them, so a pack skips them.
*/
var DECLARATION = /\.d\.[cm]?ts(\.map)?$/;
/**
* Builds a .wbn. `/index.html` is also served at `/`, the primary URL, and
* `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out.
*/
function packFiles(files) {
	const sorted = files.map((f) => ({
		...f,
		path: normalizePath(f.path)
	})).filter((f) => !DECLARATION.test(f.path)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	if (!sorted.find((f) => f.path === "/index.html")) throw new Error("An app needs an index.html at its root");
	const builder = new BundleBuilder("b2");
	for (const file of sorted) {
		const headers = { "content-type": mimeFor(file.path) };
		builder.addExchange(file.path, 200, headers, file.body);
		if (file.path.endsWith("/index.html")) {
			const dir = file.path.slice(0, -10);
			const alias = dir === "/" ? "/" : dir.slice(0, -1);
			if (!sorted.some((f) => f.path === alias)) builder.addExchange(alias, 200, headers, file.body);
		}
	}
	builder.setPrimaryURL("/");
	return builder.createBundle();
}
// packages/appos-host/src/pack.ts
var SKIP = /* @__PURE__ */ new Set([
	".DS_Store",
	".git",
	"node_modules"
]);
function walk(dir) {
	return readdirSync(dir).flatMap((name) => {
		if (SKIP.has(name)) return [];
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}
/** Packs `dir` into a .wbn at `out`. `/index.html` is also served at `/`, the primary URL. */
async function pack({ dir, out }) {
	const root = resolve(dir);
	const files = walk(root).map((f) => ({
		path: "/" + relative(root, f).split(sep).join("/"),
		body: new Uint8Array(readFileSync(f))
	}));
	const wbn = packFiles(files);
	const hash = createHash("sha256").update(wbn).digest("hex");
	const target = resolve(out.replaceAll("[hash]", hash.slice(0, 12)));
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, wbn);
	return {
		out: target,
		hash,
		size: wbn.length,
		files: files.length
	};
}
export { pack };
