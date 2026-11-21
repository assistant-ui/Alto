import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
// packages/appos-host/src/next/adapter.ts
var fromSource = import.meta.url.endsWith(".ts");
var sibling = (name) => fileURLToPath(new URL(fromSource ? `./${name}.ts` : `./next-${name}.js`, import.meta.url));
var SCRIPT = `<script src="/_appos/next.js"><\/script>`;
/** Where a built file is served in the bundle. HTML pages become `<path>/index.html`. */
function bundlePath(pathname, file) {
	if (!file.endsWith(".html")) return pathname;
	if (pathname === "/") return "/index.html";
	if (pathname === "/_not-found" || pathname === "/404") return "/404.html";
	return `${pathname}/index.html`;
}
function routeSource(projectDir, sourcePage, extensions) {
	for (const dir of ["app", "src/app"]) for (const ext of extensions) {
		const file = join(projectDir, dir, `${sourcePage}.${ext}`);
		if (existsSync(file)) return file;
	}
}
function htmlFiles(dir) {
	return readdirSync(dir, {
		recursive: true,
		withFileTypes: true
	}).filter((e) => e.isFile() && e.name.endsWith(".html")).map((e) => join(e.parentPath, e.name));
}
/** Resolves next/server to appOS's shim and server-only to nothing. */
var nextShims = {
	name: "appos-next-shims",
	setup(b) {
		b.onResolve({ filter: /^next\/server(\.js)?$/ }, () => ({ path: sibling("server") }));
		b.onResolve({ filter: /^(server-only|client-only)$/ }, () => ({
			path: "empty",
			namespace: "appos-empty"
		}));
		b.onLoad({
			filter: /.*/,
			namespace: "appos-empty"
		}, () => ({
			contents: "",
			loader: "js"
		}));
	}
};
var ENV_FILES = [
	".env.production.local",
	".env.local",
	".env.production",
	".env"
];
/** Names in the project's .env files that aren't NEXT_PUBLIC_: server secrets. */
function serverEnvNames(projectDir) {
	const names = /* @__PURE__ */ new Set();
	for (const f of ENV_FILES) {
		const file = join(projectDir, f);
		if (!existsSync(file)) continue;
		for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
			const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
			if (m && !m[1].startsWith("NEXT_PUBLIC_")) names.add(m[1]);
		}
	}
	return [...names];
}
/** Adds appos.server to the app's manifest, keeping what it declares. */
function declareServer(out, routes) {
	const file = ["manifest.webmanifest", "manifest.json"].map((f) => join(out, f)).find(existsSync);
	const manifest = JSON.parse(readFileSync(file, "utf8"));
	manifest.appos = {
		...manifest.appos,
		server: {
			main: "_appos/server.js",
			routes
		}
	};
	writeFileSync(file, JSON.stringify(manifest));
}
async function writeApp(ctx) {
	const { outputs, projectDir } = ctx;
	const out = join(ctx.distDir, "appos");
	rmSync(out, {
		recursive: true,
		force: true
	});
	mkdirSync(out, { recursive: true });
	const put = (path, from) => {
		const target = join(out, path);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(from, target);
	};
	const served = /* @__PURE__ */ new Set();
	for (const f of outputs.staticFiles) {
		if (!f.filePath || f.pathname === "/500") continue;
		put(bundlePath(f.pathname, f.filePath), f.filePath);
		served.add(f.pathname);
	}
	for (const p of outputs.prerenders) {
		const file = p.fallback?.filePath;
		if (!file || p.pathname.startsWith("/_global-error")) continue;
		put(bundlePath(p.pathname, file), file);
		served.add(p.pathname);
		if (p.parentOutputId) served.add(p.parentOutputId);
	}
	const isServed = (o) => served.has(o.pathname) || served.has(o.id);
	const extensions = ctx.config.pageExtensions ?? [
		"tsx",
		"ts",
		"jsx",
		"js"
	];
	const warnings = [];
	const routes = [];
	for (const r of outputs.appRoutes) {
		if (r.pathname.endsWith(".rsc") || isServed(r) || routes.some((x) => x.pathname === r.pathname)) continue;
		const file = r.sourcePage && routeSource(projectDir, r.sourcePage, extensions);
		if (file) routes.push({
			pathname: r.pathname,
			file
		});
		else warnings.push(`${r.pathname}: no source for this route handler (metadata routes must be static).`);
	}
	for (const p of outputs.appPages) {
		if (p.pathname.endsWith(".rsc") || p.pathname.startsWith("/_") || isServed(p)) continue;
		warnings.push(`${p.pathname}: a dynamic page. appOS serves prerendered pages only; make it static.`);
	}
	for (const p of [...outputs.pages, ...outputs.pagesApi]) if (!isServed(p) && !p.pathname.startsWith("/_")) warnings.push(`${p.pathname}: pages/ routes that run on a server aren't supported.`);
	if (outputs.middleware) warnings.push("middleware (proxy) doesn't run in appOS yet; it is skipped.");
	if (routes.length) {
		const secrets = serverEnvNames(projectDir);
		if (secrets.length) warnings.push(`server env ${secrets.join(", ")} is not in the bundle. Set it for the app's cloud server with \`appos secrets <dir> --key <keyfile>\`; without the cloud, route handlers run in the page without it.`);
		const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("NEXT_PUBLIC_")));
		const entry = [
			`import { serve } from ${JSON.stringify(sibling("runtime"))};`,
			...routes.map((r, i) => `import * as r${i} from ${JSON.stringify(r.file)};`),
			`export default serve([${routes.map((r, i) => `{ pathname: ${JSON.stringify(r.pathname)}, mod: r${i} }`).join(", ")}], ${JSON.stringify(env)});`
		].join("\n");
		const tsconfig = join(projectDir, "tsconfig.json");
		await build({
			stdin: {
				contents: entry,
				resolveDir: projectDir,
				sourcefile: "appos-server.js",
				loader: "js"
			},
			bundle: true,
			format: "esm",
			platform: "browser",
			target: "es2022",
			minify: true,
			legalComments: "none",
			jsx: "automatic",
			outfile: join(out, "_appos/server.js"),
			tsconfig: existsSync(tsconfig) ? tsconfig : void 0,
			banner: { js: `globalThis.process??={env:{NODE_ENV:"production"}};` },
			define: { "process.env.NODE_ENV": "\"production\"" },
			plugins: [nextShims],
			logLevel: "warning"
		});
	}
	await build({
		stdin: {
			contents: `import { install } from ${JSON.stringify(sibling("page"))};\ninstall();`,
			resolveDir: projectDir,
			sourcefile: "appos-page.js",
			loader: "js"
		},
		bundle: true,
		format: "iife",
		target: "es2022",
		minify: true,
		outfile: join(out, "_appos/next.js"),
		logLevel: "warning"
	});
	for (const file of htmlFiles(out)) {
		const html = readFileSync(file, "utf8");
		const head = /<head[^>]*>/i.exec(html);
		writeFileSync(file, head ? html.replace(head[0], head[0] + SCRIPT) : SCRIPT + html);
	}
	if (!existsSync(join(out, "manifest.webmanifest")) && !existsSync(join(out, "manifest.json"))) {
		const index = existsSync(join(out, "index.html")) ? readFileSync(join(out, "index.html"), "utf8") : "";
		const title = /<title>([^<]*)<\/title>/i.exec(index)?.[1];
		const pkg = join(projectDir, "package.json");
		const name = title || (existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")).name : void 0) || "Next.js app";
		writeFileSync(join(out, "manifest.webmanifest"), JSON.stringify({
			name,
			start_url: "/"
		}, null, 2) + "\n");
	}
	if (routes.length) declareServer(out, routes.map((r) => r.pathname));
	return {
		out,
		routes: routes.map((r) => r.pathname),
		warnings
	};
}
var adapter = {
	name: "appOS",
	modifyConfig(config, { phase }) {
		if (phase !== "phase-production-build") return config;
		return {
			...config,
			images: {
				...config.images,
				unoptimized: true
			}
		};
	},
	async onBuildComplete(ctx) {
		const { out, routes, warnings } = await writeApp(ctx);
		for (const w of warnings) console.warn(`appOS: ${w}`);
		const where = relative(process.cwd(), out) || out;
		console.log(`appOS: wrote ${where}${routes.length ? ` with route handlers ${routes.join(", ")}` : ""}`);
	}
};
export { adapter as default, serverEnvNames, writeApp };
