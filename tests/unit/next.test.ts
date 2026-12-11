// @assistant-ui/appos/next: route matching and the server module for Next.js route
// handlers (docs/nextjs.md). "next build with appOS's adapter" runs a real
// `next build`; the packed app runs in tests/e2e/next.spec.ts.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeApp } from "../../packages/appos-client/src/next/adapter";
import { definedValues, skippedTransforms } from "../../packages/appos-client/src/next/config";
import { compile } from "../../packages/appos-client/src/next/routes";
import { serve } from "../../packages/appos-client/src/next/runtime";

describe("compile", () => {
  it("matches static, dynamic and catch-all segments", () => {
    expect(compile("/api/chat")("/api/chat")).toEqual({});
    expect(compile("/api/chat")("/api/chat/")).toEqual({});
    expect(compile("/api/chat")("/api/chats")).toBeUndefined();
    expect(compile("/items/[id]")("/items/a%20b")).toEqual({ id: "a b" });
    expect(compile("/docs/[...slug]")("/docs/a/b")).toEqual({ slug: ["a", "b"] });
    expect(compile("/docs/[...slug]")("/docs")).toBeUndefined();
    expect(compile("/x/[[...all]]")("/x")).toEqual({});
    expect(compile("/x/[[...all]]")("/x/1/2")).toEqual({ all: ["1", "2"] });
  });
});

describe("serve", () => {
  const server = () => serve([
    {
      pathname: "/items/[id]",
      load: async () => ({
        async GET(req: Request & { nextUrl: URL }, { params }: { params: Promise<{ id: string }> }) {
          return Response.json({ id: (await params).id, q: req.nextUrl.searchParams.get("q") });
        },
        POST() {
          throw new Error("boom");
        },
      }),
    },
  ]);

  it("calls the method's handler with params and a NextRequest", async () => {
    const res = await server().fetch(new Request("https://app.test/items/7?q=hi"));
    expect(await res.json()).toEqual({ id: "7", q: "hi" });
  });

  it("answers 405 with Allow, 500 on a throw, 404 off the table", async () => {
    const put = await server().fetch(new Request("https://app.test/items/7", { method: "PUT" }));
    expect([put.status, put.headers.get("allow")]).toEqual([405, "GET, POST"]);
    const post = await server().fetch(new Request("https://app.test/items/7", { method: "POST" }));
    expect(post.status).toBe(500);
    expect((await server().fetch(new Request("https://app.test/nope"))).status).toBe(404);
  });

  it("sends the AI SDK's gateway provider to appOS, and takes the cloud's secrets as env", async () => {
    const g = globalThis as { process?: { env?: Record<string, string> } };
    const echo = serve([{ pathname: "/env", load: async () => ({ GET: () => Response.json({ key: g.process?.env?.AI_GATEWAY_API_KEY, secret: g.process?.env?.MY_SECRET ?? null }) }) }]);
    expect(await (await echo.fetch(new Request("https://app.test/env"))).json()).toEqual({ key: "appos", secret: null });
    expect(await (await echo.fetch(new Request("https://app.test/env"), { MY_SECRET: "s", AI_GATEWAY_API_KEY: "appos" })).json()).toEqual({ key: "appos", secret: "s" });
    expect((globalThis as { AI_SDK_DEFAULT_PROVIDER?: unknown }).AI_SDK_DEFAULT_PROVIDER).toBeUndefined();
  });

  it("sets env in the host's own process.env, so vi.unstubAllEnvs() still restores it", () => {
    const env = process.env;
    vi.stubEnv("APPOS_STUBBED", "1");
    try {
      serve([]);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(process.env).toBe(env);
    expect(process.env.APPOS_STUBBED).toBeUndefined();
  });

  it("answers 500 on each request to a route whose module fails to load, and still serves the others", async () => {
    const dir = mkdtempSync(join(tmpdir(), "appos-next-load-"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const file = join(dir, "route.mjs");
      writeFileSync(file, `throw new Error("no database at load");\nexport function GET() { return new Response("unreachable"); }\n`);
      const app = serve([
        { pathname: "/broken", load: () => import(pathToFileURL(file).href) },
        { pathname: "/ok", load: async () => ({ GET: () => new Response("ok") }) },
      ]);
      for (let i = 0; i < 2; i++) expect((await app.fetch(new Request("https://app.test/broken"))).status).toBe(500);
      expect(error).toHaveBeenCalledTimes(2);
      expect(error).toHaveBeenLastCalledWith(expect.objectContaining({ message: "no database at load" }));
      expect(await (await app.fetch(new Request("https://app.test/ok"))).text()).toBe("ok");
    } finally {
      error.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** examples/next-hello's installed packages, which a test app links as its own. */
const nextHello = (name: string) => realpathSync(join(import.meta.dirname, "../../examples/next-hello/node_modules", name));

describe("writeApp", () => {
  // tests/fixtures/next-generative: a route handler imports a toolkit whose
  // humanTool() runs at module scope and throws uncompiled, as
  // @assistant-ui/react's does on a server. The fixture has its own
  // @assistant-ui/next, as an app with withAui does.
  const fixture = join(import.meta.dirname, "../fixtures/next-generative");
  const none: never[] = [];
  const outputs = {
    pages: none,
    pagesApi: none,
    appPages: none,
    prerenders: none,
    staticFiles: none,
    appRoutes: [{ id: "/api/tools", pathname: "/api/tools", sourcePage: "/api/tools/route" }],
  };

  it("compiles a \"use generative\" toolkit for the server with the app's compiler, so a route importing it loads, and warns of loaders it skips", async () => {
    const distDir = mkdtempSync(join(tmpdir(), "appos-next-generative-"));
    try {
      // A Turbopack build, with a rule the server bundle doesn't run.
      vi.stubEnv("TURBOPACK", "1");
      const { out, routes, warnings } = await writeApp({
        projectDir: fixture,
        distDir,
        config: { turbopack: { rules: { "*.svg": { loaders: ["@svgr/webpack"], as: "*.js" } } } },
        outputs,
      });
      expect(routes).toEqual(["/api/tools"]);
      expect(warnings).toContainEqual(expect.stringMatching(/^next\.config's turbopack\.rules "\*\.svg" \(@svgr\/webpack\) doesn't apply to route handlers/));
      const server = (await import(pathToFileURL(join(out, "_appos/server.js")).href)).default;
      const res = await server.fetch(new Request("https://app.test/api/tools"));
      // The server build keeps the schema and drops the client half.
      expect(await res.json()).toEqual({
        select_date: { description: "Ask the user to pick a date.", parameters: { type: "object", properties: {} }, type: "human" },
      });
    } finally {
      vi.unstubAllEnvs();
      rmSync(distDir, { recursive: true, force: true });
    }
  });

  /**
   * Writes an app's files to a folder outside this repo (`links`: symlinks,
   * as a workspace links a package; next is always linked, as the adapter
   * reads .env files with it), builds its /api/route route handler
   * with no @assistant-ui/next and the given next.config (`env`: the build's
   * process env on top of this one's, as Next loads .env files into it), and
   * answers what the route returns with the build's warnings and the server
   * module's source, or the build's error. The adapter runs in its own node
   * without pnpm's NODE_PATH, which reaches every package in this repo's
   * store. The server module loads in another node with an empty env, as in a
   * Worker or the page, and gets `secrets` as the cloud passes them.
   */
  function buildRoute(
    files: Record<string, string>,
    { config = {}, links = {}, env = {}, secrets }: { config?: object; links?: Record<string, string>; env?: Record<string, string>; secrets?: Record<string, string> } = {},
  ): { body: unknown; warnings: string[]; server: string } | string {
    const projectDir = mkdtempSync(join(tmpdir(), "appos-next-app-"));
    try {
      for (const [file, contents] of Object.entries(files)) {
        mkdirSync(dirname(join(projectDir, file)), { recursive: true });
        writeFileSync(join(projectDir, file), contents);
      }
      for (const [link, target] of Object.entries({ ...links, "node_modules/next": nextHello("next") })) {
        mkdirSync(dirname(join(projectDir, link)), { recursive: true });
        symlinkSync(resolve(projectDir, target), join(projectDir, link), "dir");
      }
      const adapter = pathToFileURL(join(import.meta.dirname, "../../packages/appos-client/src/next/adapter.ts")).href;
      const routeOutputs = { ...outputs, appRoutes: [{ id: "/api", pathname: "/api", sourcePage: "/api/route" }] };
      const build = `import { writeApp } from ${JSON.stringify(adapter)};
        try {
          const { warnings } = await writeApp({ projectDir: process.argv[1], distDir: process.argv[1] + "/.next", config: ${JSON.stringify(config)}, outputs: ${JSON.stringify(routeOutputs)} });
          console.log(JSON.stringify(warnings));
        } catch (e) { console.log(e.message); }`;
      const built = spawnSync(process.execPath, ["--input-type=module", "-e", build, projectDir], { encoding: "utf8", env: { ...process.env, NODE_PATH: "", ...env } });
      let warnings: string[];
      try {
        warnings = JSON.parse(built.stdout);
      } catch {
        return built.stdout + built.stderr;
      }
      const serverFile = join(projectDir, ".next/appos/_appos/server.js");
      const load = `const server = (await import(${JSON.stringify(pathToFileURL(serverFile).href)})).default;
        console.log(JSON.stringify(await (await server.fetch(new Request("https://app.test/api"), ${JSON.stringify(secrets)})).json()));`;
      const loaded = spawnSync(process.execPath, ["--input-type=module", "-e", load], { encoding: "utf8", env: {} });
      try {
        return { body: JSON.parse(loaded.stdout), warnings, server: readFileSync(serverFile, "utf8") };
      } catch {
        return loaded.stdout + loaded.stderr;
      }
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  }

  it("builds an app with no @assistant-ui/next whose source mentions \"use generative\" in a comment", () => {
    const route = `// Toolkits that say "use generative" need withAui.
      export function GET() { return Response.json({ ok: true }); }`;
    expect(buildRoute({ "app/api/route.ts": route })).toMatchObject({ body: { ok: true }, warnings: [] });
  });

  it("builds an app with no @assistant-ui/next whose workspace-linked dependency mentions \"use generative\"", () => {
    // packages/tools is linked into node_modules, as pnpm links a workspace:*
    // dependency: its real path has no node_modules segment.
    const app = {
      "app/api/route.ts": `import { tools } from "tools";\nexport function GET() { return Response.json(tools); }`,
      "packages/tools/package.json": JSON.stringify({ name: "tools", type: "module", main: "index.js" }),
      "packages/tools/index.js": `// Compiled from a module that said "use generative".\nexport const tools = { ok: true };`,
    };
    expect(buildRoute(app, { links: { "node_modules/tools": "packages/tools" } })).toMatchObject({ body: { ok: true }, warnings: [] });
  });

  it("inlines next.config env and NEXT_PUBLIC_ variables where a route or a dependency reads them, at top level too, and ships no value the code doesn't read", () => {
    const app = {
      "app/api/route.ts": `import { site } from "dep";
        const api = process.env.API_URL;
        export function GET() { return Response.json({ api, site, inGet: process.env.API_URL, missing: process.env.NEXT_PUBLIC_MISSING ?? null }); }`,
      "node_modules/dep/package.json": JSON.stringify({ name: "dep", type: "module", main: "index.js" }),
      "node_modules/dep/index.js": "export const site = process.env.NEXT_PUBLIC_SITE;",
    };
    const config = { env: { API_URL: "https://api.test", UNREAD: "unread-config-value", NULLED: null } };
    const built = buildRoute(app, { config, env: { NEXT_PUBLIC_SITE: "https://site.test", NEXT_PUBLIC_UNREAD: "unread-public-value" } });
    expect(built).toMatchObject({
      body: { api: "https://api.test", site: "https://site.test", inGet: "https://api.test", missing: null },
      warnings: [
        "API_URL is public: its value is in /_appos/server.js, which anyone who can open the app can download. If it is secret, have a route handler read its .env name and build the value from it there, not in next.config.",
      ],
    });
    const { server } = built as { server: string };
    expect(server).not.toContain("unread-config-value");
    expect(server).not.toContain("unread-public-value");
  });

  // A route that reads a server secret at its top level, in a dependency and inside GET.
  const secret = "sk-test-not-a-secret";
  const secretApp = {
    "app/api/route.ts": `import { depKey } from "dep";
      const key = process.env.OPENAI_API_KEY;
      export function GET() { return Response.json({ key: key ?? null, depKey: depKey ?? null, inGet: process.env.OPENAI_API_KEY ?? null }); }`,
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", type: "module", main: "index.js" }),
    "node_modules/dep/index.js": "export const depKey = process.env.OPENAI_API_KEY;",
    ".env": `OPENAI_API_KEY=${secret}\n`,
  };

  it("keeps a .env secret that next.config env copies out of the public server module, and names it in the server env warning", () => {
    // The usual pattern: next.config.js has `env: { OPENAI_API_KEY: process.env.OPENAI_API_KEY }`.
    const built = buildRoute(secretApp, { config: { env: { OPENAI_API_KEY: secret } }, env: { OPENAI_API_KEY: secret } });
    expect(built).toMatchObject({
      body: { key: null, depKey: null, inGet: null },
      warnings: [
        "server env OPENAI_API_KEY: route handlers read it at request time. Set it for the app's cloud server with `appos secrets <dir> --key <keyfile>`; without the cloud, route handlers run in the page without it.",
      ],
    });
    expect((built as { server: string }).server).not.toContain(secret);
  });

  it("reads .env in a process that inherited a Next's __NEXT_PROCESSED_ENV, where a new @next/env would read nothing", () => {
    const built = buildRoute(secretApp, { config: { env: { OPENAI_API_KEY: secret } }, env: { OPENAI_API_KEY: secret, __NEXT_PROCESSED_ENV: "true" } });
    expect(built).toMatchObject({ warnings: [expect.stringMatching(/^server env OPENAI_API_KEY:/)] });
    expect((built as { server: string }).server).not.toContain(secret);
  });

  it("keeps out a next.config env copy of the shell's value for a .env name, which Next reads in place of the file's", () => {
    const shell = "sk-test-shell-over-env";
    const app = { "app/api/route.ts": `export function GET() { return Response.json({ key: process.env.AI_KEY ?? null }); }`, ".env": `OPENAI_API_KEY=${secret}\n` };
    const built = buildRoute(app, { config: { env: { AI_KEY: shell } }, env: { OPENAI_API_KEY: shell } });
    expect(built).toMatchObject({ body: { key: null }, warnings: [expect.stringMatching(/^server env OPENAI_API_KEY:/), expect.stringMatching(/^next\.config env AI_KEY \(the value of \.env's OPENAI_API_KEY\) holds a value from \.env/)] });
    expect((built as { server: string }).server).not.toContain(shell);
  });

  it("names the .env key whose value a withheld next.config env key holds, a short shared value too", () => {
    const app = { "app/api/route.ts": `export function GET() { return Response.json({ feature: process.env.FEATURE ?? null }); }`, ".env": "FLAG_ON=true\n" };
    const built = buildRoute(app, { config: { env: { FEATURE: "true" } } });
    expect(built).toMatchObject({
      body: { feature: null },
      warnings: [
        expect.stringMatching(/^server env FLAG_ON:/),
        "next.config env FEATURE (the value of .env's FLAG_ON) holds a value from .env, so it is server env too: route handlers read it at request time. Add it to .env for `appos secrets` to set it, or give it a value of its own.",
      ],
    });
  });

  it("names each .env key a withheld value matches, with plural wording for several keys", () => {
    const app = { "app/api/route.ts": `export function GET() { return Response.json({}); }`, ".env": "A_KEY=sk-test-shared-1\nB_KEY=sk-test-shared-1\nC_KEY=sk-test-c-2\n" };
    const built = buildRoute(app, { config: { env: { ONE: "sk-test-shared-1", TWO: "sk-test-c-2" } } });
    expect(built).toMatchObject({
      warnings: [
        "server env A_KEY, B_KEY, C_KEY: route handlers read them at request time. Set them for the app's cloud server with `appos secrets <dir> --key <keyfile>`; without the cloud, route handlers run in the page without them.",
        "next.config env ONE (the value of .env's A_KEY and B_KEY), TWO (the value of .env's C_KEY) hold values from .env, so they are server env too: route handlers read them at request time. Add them to .env for `appos secrets` to set them, or give each a value of its own.",
      ],
    });
  });

  it("names a next.config env value built from a .env secret as public however esbuild escapes it: </script, quotes, a backslash and non-ASCII text", () => {
    // esbuild prints <\/script, \" and \\, and \u escapes for non-ASCII; the check reads them back.
    const values = { script: "sk-test-a</script>b", quoted: `sk-test-"q"-'s'-\\-x`, accents: "sk-test-pässwörd-日本-😀" };
    const app = {
      "app/api/route.ts": `export function GET() { return Response.json({ script: process.env.SCRIPT_URL, quoted: process.env.QUOTED_URL, accents: process.env.ACCENTS_URL }); }`,
      ".env": `SCRIPT_PASS=${values.script}\nQUOTED_PASS='${values.quoted}'\nACCENTS_PASS=${values.accents}\n`,
    };
    const url = (pass: string) => `postgres://app:${pass}@db.example.test/app`;
    const config = { env: { SCRIPT_URL: url(values.script), QUOTED_URL: url(values.quoted), ACCENTS_URL: url(values.accents) } };
    const built = buildRoute(app, { config });
    expect(built).toMatchObject({ body: { script: url(values.script), quoted: url(values.quoted), accents: url(values.accents) } });
    const { server, warnings } = built as { server: string; warnings: string[] };
    // Each value is in the module, but not as written.
    for (const v of Object.values(config.env)) expect(server).not.toContain(v);
    expect(warnings).toContainEqual(
      "SCRIPT_URL, QUOTED_URL, ACCENTS_URL are public: their values are in files anyone who can open the app can download (SCRIPT_URL in /_appos/server.js; QUOTED_URL in /_appos/server.js; ACCENTS_URL in /_appos/server.js). If one is secret, have a route handler read its .env name and build the value from it there, not in next.config.",
    );
  });

  it("names a next.config env value in a client chunk of an app with no route handlers, as the chunk escapes it", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "appos-next-static-"));
    try {
      mkdirSync(join(projectDir, "node_modules"));
      symlinkSync(nextHello("next"), join(projectDir, "node_modules/next"), "dir");
      mkdirSync(join(projectDir, "chunks"));
      writeFileSync(join(projectDir, "chunks/page.js"), `console.log("sk-test-chunk-\\u003c/script>-p\\u00e4ss");`);
      const chunk = { id: "/_next/static/chunks/page.js", pathname: "/_next/static/chunks/page.js", filePath: join(projectDir, "chunks/page.js") };
      const { warnings } = await writeApp({ projectDir, distDir: join(projectDir, ".next"), config: { env: { CHUNK_KEY: "sk-test-chunk-</script>-päss" } }, outputs: { ...outputs, appRoutes: none, staticFiles: [chunk] } });
      expect(warnings).toEqual([expect.stringMatching(/^CHUNK_KEY is public: its value is in \/_next\/static\/chunks\/page\.js, which anyone/)]);
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("says when webpack() can't be read for its defines, in an app with no route handlers", async () => {
    const projectDir = mkdtempSync(join(tmpdir(), "appos-next-unread-"));
    try {
      vi.stubEnv("TURBOPACK", "");
      mkdirSync(join(projectDir, "node_modules"));
      symlinkSync(nextHello("next"), join(projectDir, "node_modules/next"), "dir");
      const config = { webpack: () => { throw new Error("no oneOf rule"); } };
      const { warnings } = await writeApp({ projectDir, distDir: join(projectDir, ".next"), config, outputs: { ...outputs, appRoutes: none } });
      expect(warnings).toEqual(["next.config's webpack() couldn't be read here (no oneOf rule): a value a DefinePlugin or EnvironmentPlugin in it writes into client code isn't named if it is public."]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it("gives the cloud's secrets to reads at the top of a route and of its dependencies", () => {
    expect(buildRoute(secretApp, { secrets: { OPENAI_API_KEY: secret } })).toMatchObject({ body: { key: secret, depKey: secret, inGet: secret } });
  });
});

describe.each(["--webpack", "--turbopack"])("next build %s with appOS's adapter", (bundler) => {
  // An app in a monorepo whose next.config loads the root's .env, built with
  // made-up values. Its route reads every next.config env key but UNREAD,
  // RENAMED_KEY's client copy and HTML_KEY; a client component reads
  // RENAMED_KEY and NEXT_PUBLIC_MAPS_URL, and the page renders HTML_KEY.
  // Static pages: /secret renders .env's PAGE_SECRET and its 4-character
  // PIN, /dburl renders DB_USER, which next.config's DATABASE_URL holds.
  // /api/static, a force-static route handler, answers STATIC_SECRET. Next
  // renders more at build time: pages/legacy (Pages Router) renders
  // PAGES_SECRET, app/sitemap.js lists META_SECRET, and app/not-found.js
  // renders NOT_FOUND_SECRET. public/ holds hello.txt, robots.txt (which
  // app/robots.js also builds), status.json and feed.xml (a force-static and
  // a force-dynamic route handler's URLs), legacy/index.html (the page's own file),
  // _Appos/mine.js (appOS's folder on a disk that ignores case), config.json
  // with PUBLIC_FILE_SECRET's value, env.js with ENVJS_SECRET's (the
  // runtime-config script next-runtime-env writes), old-logo.png (a link to
  // a file that doesn't exist), a made-up vendored library in vendor/ whose
  // script, stylesheet and source map hold the words production and
  // localhost, as .env's APP_ENV and DB_HOST do, and robots.txt and
  // site.webmanifest, which name the site's URL and the app's name, as .env's
  // SITE_URL and APP_NAME do. /canonical renders SITE_URL, and /urls renders
  // .env's URLs: bare origins, and URLs with a path, userinfo, a query or a
  // made-up secret in the host.
  // next.config copies .env values into code through compiler.define (read
  // by the client component), compiler.defineServer (rendered by /defines),
  // and webpack()'s DefinePlugins, as JSON, as plain code and as a
  // runtimeValue, and EnvironmentPlugin (read by the client component), which
  // a Turbopack build doesn't run.
  // .env sets NEXT_PUBLIC_STRIPE_KEY to STRIPE_SECRET_KEY's value, written
  // out, which the client component reads and /stripe renders; it also sets
  // NEXT_PUBLIC_FROM_SECRET, which next.config replaces with PUBLIC_SOURCE's
  // value.
  const values = {
    dbPassword: "sk-test-dbpass-111", // .env; next.config copies it as RENAMED_KEY
    colon: "sk-test-colon-222", // .env, on a `KEY: value` line
    shell: "sk-test-shell-333", // the build's shell or CI
    root: "sk-test-root-444", // the monorepo root's .env, loaded by next.config
    dbUser: "sk-test-user-555", // .env; next.config builds DATABASE_URL with it
    token: "sk-test-token-666-decrypted", // .env's API_TOKEN as next.config changes it; next.config copies it as TOKEN_COPY
    weird: "sk-test-</script>-pässwörd-☃-777", // .env; next.config builds DSN with it
    publicCopy: "sk-test-public-copy-888", // .env; next.config sets NEXT_PUBLIC_FROM_SECRET to it
    configPublic: "sk-test-config-public-999", // .env; next.config env NEXT_PUBLIC_CONFIG_COPY copies it
    html: `sk-test-html-<b>"q"&ü-000`, // next.config env HTML_KEY, which the page renders
    page: `sk-test-page-<i>"&"-ü-321`, // .env's PAGE_SECRET, which /secret renders
    pin: "4321", // .env's PIN, which /secret renders
    embed: "sk-test-embed-1212", // .env's EMBED_SECRET, which .env's NEXT_PUBLIC_MAPS_URL holds
    static: "sk-test-static-1313", // .env's STATIC_SECRET, which /api/static answers
    pages: "sk-test-pages-1414", // .env's PAGES_SECRET, which pages/legacy renders
    meta: "sk-test-meta-1515", // .env's META_SECRET, which app/sitemap.js lists
    notFound: "sk-test-not-found-1616", // .env's NOT_FOUND_SECRET, which app/not-found.js renders
    publicFile: "sk-test-public-file-1717", // .env's PUBLIC_FILE_SECRET, which public/config.json holds
    define: "sk-test-define-1818", // .env's DEFINE_SECRET; compiler.define copies it as process.env.DEFINE_COPY
    defineServer: "sk-test-define-server-1919", // .env's DEFINE_SERVER_SECRET; compiler.defineServer copies it, JSON-encoded, as process.env.DEFINE_SERVER_COPY
    definePlugin: "sk-test-define-plugin-2020", // .env's PLUGIN_SECRET; a DefinePlugin copies it as process.env.PLUGIN_COPY
    environmentPlugin: "sk-test-environment-plugin-2121", // .env's ENV_PLUGIN_SECRET, which an EnvironmentPlugin defines
    stripe: "sk_live_MADEUP0001abcd", // .env's STRIPE_SECRET_KEY, which .env also writes out as NEXT_PUBLIC_STRIPE_KEY
    envJs: "envjs_MADEUP0002", // .env's ENVJS_SECRET, which public/env.js holds
    defineCode: "sq_MADEUP0003", // .env's SQ_SECRET; a DefinePlugin copies it as process.env.SQ_COPY, in plain code
    runtimeValue: "rt_MADEUP0004", // .env's RT_SECRET; a DefinePlugin runtimeValue copies it as process.env.RT_COPY
  };
  /** .env's bare origins, which /urls renders and the build doesn't look for: the host is a name or a bracketed IPv6 address. */
  const origins = {
    SHOP_PORT_URL: "https://myshop.com:8080/",
    LOCAL_URL: "http://localhost:3000",
    IPV6_URL: "http://[::1]:3000",
    IDN_URL: "https://भारत.example",
  };
  /**
   * .env's URLs, which /urls renders: the bare origins, and URLs with more,
   * which the build looks for: the SQL Server connection strings, and a
   * made-up secret in the host next to each character a host name can't hold.
   */
  const urls = {
    ...origins,
    SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T000MADEUP/B000MADEUP/madeup0005",
    PG_URL: "postgres://u:p@h/db",
    TOKEN_URL: "https://h/?token=x",
    USER_URL: "https://user@h",
    MSSQL_URL: "sqlserver://localhost;database=shop;user=sa;password=MadeUp9Pass;encrypt=true",
    MSSQL_INSTANCE_URL: "sqlserver://db01\\SQLEXPRESS;user=sa;password=MadeUp8Pass",
    BACKSLASH_URL: "https://host\\path",
    IPV6_SECRET_URL: "http://[fe80::MadeUpPass9]",
    ...Object.fromEntries([...`!"$%&'()*+,;<=>[\\]^_\`{|}~☃«\u200b`].map((c) => [`HOST_${c.codePointAt(0)!.toString(16).toUpperCase()}_URL`, `https://db${c}MadeUpPass1`])),
  };
  const lookedFor = Object.keys(urls).filter((k) => !(k in origins));
  const configEnv: Record<string, string> = {
    API_URL: "https://api.example.test",
    UNREAD: "unread-config-value",
    RENAMED_KEY: values.dbPassword,
    COLON_KEY: values.colon,
    SHELL_SECRET: values.shell,
    ROOT_SECRET: values.root,
    DATABASE_URL: `postgres://${values.dbUser}@db.example.test/app`,
    TOKEN_COPY: values.token,
    DSN: `mysql://app:${values.weird}@db.example.test`,
    NEXT_PUBLIC_CONFIG_COPY: values.configPublic,
    HTML_KEY: values.html,
  };
  const files: Record<string, string> = {
    ".env": `ROOT_SECRET=${values.root}\n`,
    "web/package.json": JSON.stringify({ private: true, type: "module" }),
    "web/.env": `DB_PASSWORD=${values.dbPassword}\nCOLON_KEY: ${values.colon}\nDB_USER=${values.dbUser}\nAPI_TOKEN=sk-test-token-666-encrypted\nWEIRD_PASS=${values.weird}\nPUBLIC_SOURCE=${values.publicCopy}\nCONFIG_PUBLIC_SOURCE=${values.configPublic}\nPAGE_SECRET='${values.page}'\nPIN=${values.pin}\nEMBED_SECRET=${values.embed}\nNEXT_PUBLIC_MAPS_URL=https://maps.example.test/embed?key=$EMBED_SECRET\nSTATIC_SECRET=${values.static}\nAPP_ENV=production\nDB_HOST=localhost\nPAGES_SECRET=${values.pages}\nMETA_SECRET=${values.meta}\nNOT_FOUND_SECRET=${values.notFound}\nPUBLIC_FILE_SECRET=${values.publicFile}\nSITE_URL=https://myshop.com\n${Object.entries(urls).map(([k, v]) => `${k}=${v.replaceAll("$", "\\$")}\n`).join("")}APP_NAME=Acme Storefront\nDEFINE_SECRET=${values.define}\nDEFINE_SERVER_SECRET=${values.defineServer}\nPLUGIN_SECRET=${values.definePlugin}\nENV_PLUGIN_SECRET=${values.environmentPlugin}\nSTRIPE_SECRET_KEY=${values.stripe}\nNEXT_PUBLIC_STRIPE_KEY=${values.stripe}\nENVJS_SECRET=${values.envJs}\nSQ_SECRET=${values.defineCode}\nRT_SECRET=${values.runtimeValue}\nNEXT_PUBLIC_FROM_SECRET=replaced-by-next-config\n`,
    "web/next.config.mjs": `import { resolve } from "node:path";
      process.loadEnvFile(resolve(import.meta.dirname, "../.env"));
      process.env.API_TOKEN = process.env.API_TOKEN.replace("encrypted", "decrypted");
      process.env.NEXT_PUBLIC_FROM_SECRET = process.env.PUBLIC_SOURCE;
      export default { turbopack: { root: "/" },
      compiler: {
        define: { "process.env.DEFINE_COPY": process.env.DEFINE_SECRET },
        defineServer: { "process.env.DEFINE_SERVER_COPY": JSON.stringify(process.env.DEFINE_SERVER_SECRET) },
      },
      webpack(config, { webpack }) {
        config.plugins.push(
          new webpack.DefinePlugin({ "process.env.PLUGIN_COPY": JSON.stringify(process.env.PLUGIN_SECRET), "process.env.SQ_COPY": "'" + process.env.SQ_SECRET + "'" }),
          new webpack.DefinePlugin({ "process.env.RT_COPY": webpack.DefinePlugin.runtimeValue(() => JSON.stringify(process.env.RT_SECRET)) }),
          new webpack.EnvironmentPlugin(["ENV_PLUGIN_SECRET"]),
        );
        return config;
      },
      env: {
        API_URL: "https://api.example.test",
        UNREAD: "unread-config-value",
        RENAMED_KEY: process.env.DB_PASSWORD,
        COLON_KEY: process.env.COLON_KEY,
        SHELL_SECRET: process.env.SHELL_SECRET,
        ROOT_SECRET: process.env.ROOT_SECRET,
        DATABASE_URL: \`postgres://\${process.env.DB_USER}@db.example.test/app\`,
        TOKEN_COPY: process.env.API_TOKEN,
        DSN: "mysql://app:" + process.env.WEIRD_PASS + "@db.example.test",
        NEXT_PUBLIC_CONFIG_COPY: process.env.CONFIG_PUBLIC_SOURCE,
        HTML_KEY: ${JSON.stringify(values.html)},
      } };`,
    "web/app/layout.js": "export default function Layout({ children }) { return <html><body>{children}</body></html>; }",
    "web/app/page.js": `import { Button } from "./button";
      export default function Page() { return <main><h1>Env</h1><p>{process.env.HTML_KEY}</p><Button /></main>; }`,
    "web/app/stripe/page.js": "export default function Stripe() { return <p>{process.env.NEXT_PUBLIC_STRIPE_KEY}</p>; }",
    "web/app/secret/page.js": "export default function Secret() { return <p>{process.env.PAGE_SECRET} {process.env.PIN}</p>; }",
    "web/pages/legacy.js": "export default function Legacy() { return <p>{process.env.PAGES_SECRET}</p>; }",
    "web/app/sitemap.js": "export default function sitemap() { return [{ url: `https://example.test/${process.env.META_SECRET}` }]; }",
    "web/app/not-found.js": "export default function NotFound() { return <p>{process.env.NOT_FOUND_SECRET}</p>; }",
    "web/public/hello.txt": "Hello from public/\n",
    "web/public/robots.txt": "User-agent: * (from public/)\nSitemap: https://myshop.com/sitemap.xml\n",
    "web/public/site.webmanifest": `{ "name": "Acme Storefront", "start_url": "/" }\n`,
    "web/public/vendor/lib.min.js": `/* made-up vendored library */ var mode = "production", host = "localhost";\n//# sourceMappingURL=lib.min.js.map\n`,
    "web/public/vendor/lib.min.js.map": `{ "version": 3, "sources": ["lib.js"], "sourcesContent": ["const mode = 'production'; const host = 'localhost';"], "mappings": "" }\n`,
    "web/public/vendor/lib.css": `/* made-up vendored stylesheet */ .env::after { content: "production localhost"; }\n`,
    "web/app/robots.js": `export default function robots() { return { rules: { userAgent: "*", disallow: "/from-app" } }; }`,
    "web/public/legacy/index.html": "<p>public legacy</p>\n",
    "web/public/status.json": `{ "from": "public" }\n`,
    "web/app/status.json/route.js": `export const dynamic = "force-static";
      export function GET() { return Response.json({ from: "static route" }); }`,
    "web/public/feed.xml": "<feed>from public</feed>\n",
    "web/app/feed.xml/route.js": `export const dynamic = "force-dynamic";
      export function GET() { return new Response("<feed>from dynamic route</feed>"); }`,
    "web/public/_Appos/mine.js": "// public/_Appos\n",
    "web/public/config.json": `{ "key": "${values.publicFile}" }\n`,
    "web/public/env.js": `window.__ENV = { ENVJS_SECRET: "${values.envJs}" };\n`,
    "web/app/urls/page.js": `export default function Urls() { return <ul>${Object.keys(urls).map((k) => `<li>{process.env.${k}}</li>`).join("")}</ul>; }`,
    "web/app/canonical/page.js": "export default function Canonical() { return <a href={`${process.env.SITE_URL}/canonical`}>Canonical</a>; }",
    "web/app/defines/page.js": "export default function Defines() { return <p>{process.env.DEFINE_SERVER_COPY}</p>; }",
    "web/app/dburl/page.js": "export default function DbUrl() { return <p>{process.env.DB_USER}</p>; }",
    "web/app/api/static/route.js": `export const dynamic = "force-static";
      export function GET() { return Response.json({ secret: process.env.STATIC_SECRET }); }`,
    "web/app/button.js": `"use client";
      export function Button() { return <button onClick={() => console.log(process.env.RENAMED_KEY, process.env.NEXT_PUBLIC_MAPS_URL, process.env.DEFINE_COPY, process.env.PLUGIN_COPY, process.env.SQ_COPY, process.env.RT_COPY, process.env.ENV_PLUGIN_SECRET, process.env.NEXT_PUBLIC_STRIPE_KEY)}>Log</button>; }`,
    "web/app/api/route.js": `export const dynamic = "force-dynamic";
      export function GET() {
        return Response.json({ api: process.env.API_URL, renamed: process.env.RENAMED_KEY ?? null, colon: process.env.COLON_KEY ?? null,
          shell: process.env["SHELL_SECRET"], root: process.env.ROOT_SECRET, url: process.env.DATABASE_URL, token: process.env.TOKEN_COPY ?? null,
          dsn: process.env.DSN, fromSecret: process.env.NEXT_PUBLIC_FROM_SECRET, configCopy: process.env.NEXT_PUBLIC_CONFIG_COPY });
      }`,
  };
  let root: string;
  let server: string;
  let warnings: string[];
  /** What GET /api answers in a node with an empty env, given the cloud's `secrets`. */
  const get = (secrets?: Record<string, string>) => {
    const load = `const server = (await import(${JSON.stringify(pathToFileURL(join(root, "server.mjs")).href)})).default;
      console.log(JSON.stringify(await (await server.fetch(new Request("https://app.test/api"), ${JSON.stringify(secrets)})).json()));`;
    const loaded = spawnSync(process.execPath, ["--input-type=module", "-e", load], { encoding: "utf8", env: {} });
    return JSON.parse(loaded.stdout);
  };
  const named = (pattern: RegExp) => warnings.find((w) => pattern.test(w))?.match(pattern)?.[1]?.split(", ") ?? [];
  /** Each key the public warning names, with the files it says hold the value. */
  const publicFiles = () => {
    const listed = /^(.+) are public: their values are in files anyone who can open the app can download \((.+)\)\. If one is secret, have a route handler read its \.env name and build the value from it there, not in next\.config\.$/;
    const [, keys, where] = warnings.map((w) => listed.exec(w)).find(Boolean) ?? [];
    const files = Object.fromEntries((where ?? "").split("; ").map((e) => [e.slice(0, e.indexOf(" in ")), e.slice(e.indexOf(" in ") + 4).split(/, | and /)]));
    expect(Object.keys(files)).toEqual(keys?.split(", "));
    return files as Record<string, string[]>;
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "appos-next-build-"));
    for (const [file, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), contents);
    }
    symlinkSync("missing.png", join(root, "web/public/old-logo.png"));
    mkdirSync(join(root, "web/node_modules"));
    for (const name of ["next", "react", "react-dom"]) symlinkSync(nextHello(name), join(root, "web/node_modules", name), "dir");
    // next.config's turbopack.root is "/": Turbopack refuses packages linked from outside its root.
    const built = spawnSync(process.execPath, [join(root, "web/node_modules/next/dist/bin/next"), "build", bundler], {
      cwd: join(root, "web"),
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_PATH: "",
        NEXT_TELEMETRY_DISABLED: "1",
        SHELL_SECRET: values.shell,
        NEXT_ADAPTER_PATH: join(import.meta.dirname, "../../packages/appos-client/src/next/adapter.ts"),
        // Relative to the app's folder, root/web.
        APPOS_OUT: "../packed/app.[hash].wbn",
      },
    });
    expect(built.status, built.stdout + built.stderr).toBe(0);
    warnings = (built.stdout + built.stderr).split("\n").flatMap((l) => (l.startsWith("appOS: ") ? [l.slice(7)] : []));
    // .next/package.json says commonjs; the module is ESM.
    copyFileSync(join(root, "web/.next/appos/_appos/server.js"), join(root, "server.mjs"));
    server = readFileSync(join(root, "server.mjs"), "utf8");
  }, 180_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("packs .next/appos/ into the .wbn APPOS_OUT names, relative to the app's folder, with [hash] in the name", async () => {
    const { Bundle } = await import("wbn");
    const [name] = readdirSync(join(root, "packed"));
    expect(name).toMatch(/^app\.[0-9a-f]{12}\.wbn$/);
    expect(new Bundle(readFileSync(join(root, "packed", name))).urls).toEqual(expect.arrayContaining(["/index.html", "/_appos/server.js", "/hello.txt"]));
    expect(warnings).toContainEqual(expect.stringMatching(new RegExp(`^packed \\.next/appos into \\.\\./packed/${name.replace(/\./g, "\\.")} \\(`)));
    expect(existsSync(join(root, "web/dist/app.wbn"))).toBe(false);
  });

  it("keeps a .env value out of server.js when next.config env copies it under another name, and lists that name as server env", () => {
    expect(server).not.toContain(values.dbPassword);
    // A value next.config changed in process.env counts too.
    expect(server).not.toContain(values.token);
    expect(warnings).toContainEqual(
      "next.config env RENAMED_KEY (the value of .env's DB_PASSWORD), TOKEN_COPY (the value of .env's API_TOKEN) hold values from .env, so they are server env too: route handlers read them at request time. Add them to .env for `appos secrets` to set them, or give each a value of its own.",
    );
    expect(get()).toMatchObject({ renamed: null, token: null });
    expect(get({ RENAMED_KEY: "sk-test-from-cloud" })).toMatchObject({ renamed: "sk-test-from-cloud" });
  });

  it("reads a .env line written `KEY: value` as Next does: server env, out of server.js", () => {
    expect(server).not.toContain(values.colon);
    expect(named(/^server env (.+): route handlers read them at request time/)).toEqual(["DB_PASSWORD", "COLON_KEY", "DB_USER", "API_TOKEN", "WEIRD_PASS", "PUBLIC_SOURCE", "CONFIG_PUBLIC_SOURCE", "PAGE_SECRET", "PIN", "EMBED_SECRET", "STATIC_SECRET", "APP_ENV", "DB_HOST", "PAGES_SECRET", "META_SECRET", "NOT_FOUND_SECRET", "PUBLIC_FILE_SECRET", "SITE_URL", ...Object.keys(urls), "APP_NAME", "DEFINE_SECRET", "DEFINE_SERVER_SECRET", "PLUGIN_SECRET", "ENV_PLUGIN_SECRET", "STRIPE_SECRET_KEY", "ENVJS_SECRET", "SQ_SECRET", "RT_SECRET"]);
    expect(get()).toMatchObject({ colon: null });
  });

  it("names a next.config env value from the build's shell as public, and it is in server.js", () => {
    expect(server).toContain(values.shell);
    expect(publicFiles().SHELL_SECRET).toEqual(["/_appos/server.js"]);
    expect(get()).toMatchObject({ shell: values.shell });
  });

  it("names a next.config env value from a monorepo root's .env as public, and it is in server.js", () => {
    expect(server).toContain(values.root);
    expect(publicFiles().ROOT_SECRET).toEqual(["/_appos/server.js"]);
    expect(get()).toMatchObject({ root: values.root });
  });

  it("names exactly the keys whose value is in server.js, by what the route answers with no secrets, and never says a value is not in the bundle", () => {
    const answers = get();
    const read = { API_URL: "api", RENAMED_KEY: "renamed", COLON_KEY: "colon", SHELL_SECRET: "shell", ROOT_SECRET: "root", DATABASE_URL: "url", TOKEN_COPY: "token", DSN: "dsn", NEXT_PUBLIC_CONFIG_COPY: "configCopy" };
    const inServer = Object.entries(read).flatMap(([k, field]) => (answers[field] === configEnv[k] ? [k] : []));
    expect(inServer).toEqual(["API_URL", "SHELL_SECRET", "ROOT_SECRET", "DATABASE_URL", "DSN", "NEXT_PUBLIC_CONFIG_COPY"]);
    expect(answers.fromSecret).toBe(values.publicCopy);
    const named = Object.entries(publicFiles()).flatMap(([k, files]) => (files.includes("/_appos/server.js") ? [k] : []));
    expect(named.sort()).toEqual([...inServer, "NEXT_PUBLIC_FROM_SECRET"].sort());
    expect(warnings.join("\n")).not.toMatch(/not in the bundle/);
  });

  it("names a value next.config builds from a .env secret holding </script and non-ASCII text, which server.js escapes", () => {
    expect(server).not.toContain(configEnv.DSN);
    expect(server).toContain("<\\/script");
    expect(publicFiles().DSN).toEqual(["/_appos/server.js"]);
  });

  it("inlines a NEXT_PUBLIC_ name next.config sets from a .env secret, as Next does, and names it as public", () => {
    expect(get()).toMatchObject({ fromSecret: values.publicCopy, configCopy: values.configPublic });
    expect(publicFiles()).toMatchObject({ NEXT_PUBLIC_FROM_SECRET: ["/_appos/server.js"], NEXT_PUBLIC_CONFIG_COPY: ["/_appos/server.js"] });
  });

  it("names a value Next put in a client chunk, a server env copy included, and one in the prerendered page, with each file", () => {
    const files = publicFiles();
    // RENAMED_KEY stays out of server.js, but the client component's chunk holds it.
    expect(files.RENAMED_KEY).toEqual([expect.stringMatching(/^\/_next\/static\/chunks\/.+\.js$/)]);
    expect(readFileSync(join(root, "web/.next/appos", files.RENAMED_KEY[0]), "utf8")).toContain(values.dbPassword);
    // The page's HTML escapes HTML_KEY's <, " and &, and its RSC payload escapes it again.
    expect(files.HTML_KEY).toContain("/index.html");
    expect(readFileSync(join(root, "web/.next/appos/index.html"), "utf8")).not.toContain(values.html);
  });

  /** The warnings naming a .env key, by key. */
  const prerenderedEnv = () => {
    const byKey: Record<string, string[]> = {};
    for (const w of warnings.filter((w) => w.startsWith(".env "))) (byKey[w.slice(5, w.indexOf("'s value"))] ??= []).push(w);
    return byKey;
  };
  const page = / which anyone who can open the app can download \(a page rendered it at build time\)\. If it is secret, take it out of the page\.$/;

  it("names a .env value compiler.define or compiler.defineServer writes into code, and in a webpack build a DefinePlugin's, as JSON or as plain code, or an EnvironmentPlugin's, with its file, and a DefinePlugin runtimeValue as unread", () => {
    const files = publicFiles();
    const bundled = (path: string) => readFileSync(join(root, "web/.next/appos", path), "utf8");
    const chunk = [expect.stringMatching(/^\/_next\/static\/chunks\/.+\.js$/)];
    expect(files['compiler.define "process.env.DEFINE_COPY"']).toEqual(chunk);
    expect(bundled(files['compiler.define "process.env.DEFINE_COPY"'][0])).toContain(values.define);
    // Next JSON-encodes a define's value: this one is in the page with its quotes.
    expect(files['compiler.defineServer "process.env.DEFINE_SERVER_COPY"']?.[0]).toMatch(/^\/defines[./]/);
    expect(bundled("defines/index.html")).toContain(`&quot;${values.defineServer}&quot;`);
    const plugins = { 'webpack() DefinePlugin "process.env.PLUGIN_COPY"': values.definePlugin, 'webpack() DefinePlugin "process.env.SQ_COPY"': values.defineCode, 'webpack() EnvironmentPlugin "ENV_PLUGIN_SECRET"': values.environmentPlugin };
    const runtimeValue = `next.config's webpack() DefinePlugin "process.env.RT_COPY" is a runtimeValue, which can't be read here: the value it writes into client code isn't named if it is public.`;
    const all = readdirSync(join(root, "web/.next/appos"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
    const holding = (value: string) => all.filter((e) => readFileSync(join(e.parentPath, e.name), "utf8").includes(value));
    if (bundler === "--webpack") {
      for (const [key, value] of Object.entries(plugins)) {
        expect(files[key]).toEqual(chunk);
        expect(bundled(files[key][0])).toContain(value);
      }
      // A runtimeValue's value ships too, and the build says it couldn't read it.
      expect(holding(values.runtimeValue).map((e) => e.name)).toEqual([expect.stringMatching(/\.js$/)]);
      expect(warnings).toContainEqual(runtimeValue);
    } else {
      // Turbopack doesn't run webpack(): no file holds the values, and the build names none.
      for (const key of Object.keys(plugins)) expect(files[key]).toBeUndefined();
      for (const value of [...Object.values(plugins), values.runtimeValue]) expect(holding(value)).toEqual([]);
      expect(warnings).not.toContainEqual(runtimeValue);
    }
  });

  it("names a .env value of 8 characters or more that a prerendered page holds, and not a 4-character one", () => {
    const html = readFileSync(join(root, "web/.next/appos/secret/index.html"), "utf8");
    expect(html).not.toContain(values.page);
    expect(html).toContain(values.pin);
    // Its HTML, its RSC payload and the payload's segments, however each escapes it.
    expect(prerenderedEnv().PAGE_SECRET).toEqual([expect.stringMatching(/^\.env PAGE_SECRET's value is in \/secret\.rsc, \/secret\.segments\/.+ and \d more files?,/)]);
    expect(prerenderedEnv().PAGE_SECRET?.[0]).toMatch(page);
    expect(prerenderedEnv().PIN).toBeUndefined();
  });

  it("names a .env value a prerendered page shows on its own, though next.config's DATABASE_URL holds it", () => {
    expect(readFileSync(join(root, "web/.next/appos/dburl/index.html"), "utf8")).toContain(values.dbUser);
    expect(prerenderedEnv().DB_USER).toEqual([expect.stringMatching(/^\.env DB_USER's value is in \/dburl\.rsc, /)]);
    expect(prerenderedEnv().DB_USER?.[0]).toMatch(page);
  });

  it("names a .env value in what else Next renders at build time: a Pages Router page, a metadata route and the 404 page", () => {
    const files = (key: string) => {
      const [warning, ...rest] = prerenderedEnv()[key] ?? [];
      expect(rest).toEqual([]);
      expect(warning).toMatch(page);
      return warning?.slice(warning.indexOf(" is in ") + 7, warning.indexOf(", which anyone"));
    };
    expect(files("PAGES_SECRET")).toMatch(/(^|, )\/legacy\/index\.html(,| and|$)/);
    expect(files("META_SECRET")).toBe("/sitemap.xml");
    expect(files("NOT_FOUND_SECRET")).toMatch(/\/404\.html/);
  });

  it("ships public/ as is; a public file wins at a URL Next also builds, a page's own file wins at its path, /_appos/ stays appOS's, and a link to nothing is left out", () => {
    const bundled = (path: string) => readFileSync(join(root, "web/.next/appos", path), "utf8");
    expect(bundled("hello.txt")).toBe("Hello from public/\n");
    expect(bundled("robots.txt")).toBe(files["web/public/robots.txt"]);
    expect(bundled("legacy/index.html")).toContain(values.pages);
    // appOS's folder keeps its name and holds only appOS's files, on a disk that ignores case too.
    expect(readdirSync(join(root, "web/.next/appos")).filter((name) => name.toLowerCase() === "_appos")).toEqual(["_appos"]);
    expect(readdirSync(join(root, "web/.next/appos/_appos")).sort()).toEqual(["next.js", "server.js"]);
    expect(warnings.filter((w) => w.startsWith("public/") && w.includes(" is left out of the bundle: "))).toEqual([
      "public/old-logo.png is left out of the bundle: it links to a path that doesn't exist.",
      "public/_Appos/mine.js is left out of the bundle: /_appos/ holds appOS's own files.",
      "public/legacy/index.html is left out of the bundle: a page Next built is served from that file.",
    ]);
  });

  it("serves a public file at a URL Next also builds, a static, prerendered or dynamic one, as next start does on the same build, and names it", async () => {
    const urls = ["/robots.txt", "/status.json", "/feed.xml"];
    const bundled = (url: string) => readFileSync(join(root, "web/.next/appos", url), "utf8");
    expect(urls.map(bundled)).toEqual(["web/public/robots.txt", "web/public/status.json", "web/public/feed.xml"].map((f) => files[f]));
    expect(JSON.parse(bundled("manifest.webmanifest")).appos.server.routes).toEqual(["/api"]);
    // The app has no manifest: the adapter writes one and every page links it.
    expect(bundled("index.html")).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(server).not.toContain("from dynamic route");
    expect(warnings.filter((w) => w.startsWith("public/") && w.includes(" is served at "))).toEqual(
      ["/feed.xml", "/robots.txt", "/status.json"].map((url) => `public${url} is served at ${url}, not what Next builds there, as in \`next start\`.`),
    );
    const start = spawn(process.execPath, [join(root, "web/node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "0"], {
      cwd: join(root, "web"),
      env: { ...process.env, NODE_PATH: "", NEXT_TELEMETRY_DISABLED: "1" },
    });
    try {
      const origin = await new Promise<string>((resolve, reject) => {
        let output = "";
        start.stdout.on("data", (chunk) => {
          output += chunk;
          const url = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
          if (url) resolve(url);
        });
        start.on("exit", () => reject(new Error(`next start exited: ${output}`)));
      });
      for (const url of urls) expect(await (await fetch(origin + url)).text()).toBe(bundled(url));
    } finally {
      start.kill();
    }
  });

  it("names a .env value a public/ file holds, a script included, and says to take it out of public/ if it is secret", () => {
    const publicFile = (key: string, files: string) => `.env ${key}'s value is in ${files}, which anyone who can open the app can download (the app's public/ folder ships as is). If it is secret, take it out of public/.`;
    expect(prerenderedEnv()).toMatchObject({
      PUBLIC_FILE_SECRET: [publicFile("PUBLIC_FILE_SECRET", "/config.json")],
      ENVJS_SECRET: [publicFile("ENVJS_SECRET", "/env.js")],
    });
    // site.webmanifest holds APP_NAME's value, letters and a space only: it isn't looked for.
    expect(readFileSync(join(root, "web/.next/appos/site.webmanifest"), "utf8")).toContain("Acme Storefront");
    expect(prerenderedEnv().APP_NAME).toBeUndefined();
  });

  it("names a URL with a path, userinfo, a query or any other character in its host that a page renders, and not a bare origin", () => {
    const bundled = (path: string) => readFileSync(join(root, "web/.next/appos", path), "utf8");
    expect(bundled("canonical/index.html")).toContain("https://myshop.com/canonical");
    expect(bundled("robots.txt")).toContain("https://myshop.com/");
    for (const value of Object.values(origins)) expect(bundled("urls/index.html")).toContain(value);
    for (const key of ["SITE_URL", ...Object.keys(origins)]) expect(prerenderedEnv()[key]).toBeUndefined();
    for (const key of lookedFor) {
      expect(prerenderedEnv()[key]).toEqual([expect.stringMatching(new RegExp(`^\\.env ${key}'s value is in \\/urls[./]`))]);
      expect(prerenderedEnv()[key]?.[0]).toMatch(page);
    }
  });

  it("names a force-static route handler's prerendered body as a route", () => {
    expect(prerenderedEnv().STATIC_SECRET).toEqual([
      `.env STATIC_SECRET's value is in /api/static, which anyone who can open the app can download (a route handler answered with it at build time). If it is secret, remove the route's \`dynamic = "force-static"\` so it runs at request time.`,
    ]);
  });

  it("names a NEXT_PUBLIC_ value .env builds with a secret, in the client chunk that holds it", () => {
    expect(publicFiles().NEXT_PUBLIC_MAPS_URL).toEqual([expect.stringMatching(/^\/_next\/static\/chunks\/.+\.js$/)]);
  });

  it("names a NEXT_PUBLIC_ name .env writes out with another .env name's secret, in the client chunk and the page, and that .env name in the page", () => {
    const files = publicFiles().NEXT_PUBLIC_STRIPE_KEY ?? [];
    expect(files.filter((f) => f.startsWith("/_next/static/chunks/"))).toEqual([expect.stringMatching(/\.js$/)]);
    expect(readFileSync(join(root, "web/.next/appos", files[0]), "utf8")).toContain(values.stripe);
    expect(files).toContainEqual(expect.stringMatching(/^\/stripe[./]/));
    expect(prerenderedEnv().STRIPE_SECRET_KEY).toEqual([expect.stringMatching(/^\.env STRIPE_SECRET_KEY's value is in \/stripe/)]);
    expect(prerenderedEnv().STRIPE_SECRET_KEY?.[0]).toMatch(page);
    // .env sets NEXT_PUBLIC_FROM_SECRET too, but next.config replaces it with PUBLIC_SOURCE's value.
    expect(publicFiles().NEXT_PUBLIC_FROM_SECRET).toEqual(["/_appos/server.js"]);
  });

  it("names no common .env value that code holds, Next's, the server module's or a vendored script's in public/", () => {
    for (const file of ["lib.min.js", "lib.min.js.map", "lib.css"]) expect(readFileSync(join(root, "web/.next/appos/vendor", file), "utf8")).toMatch(/production.+localhost/);
    // /defines renders compiler.defineServer's copy of DEFINE_SERVER_SECRET, which is named as public too.
    expect(Object.keys(prerenderedEnv()).sort()).toEqual(["DB_USER", "DEFINE_SERVER_SECRET", "ENVJS_SECRET", "META_SECRET", "NOT_FOUND_SECRET", "PAGES_SECRET", "PAGE_SECRET", "PUBLIC_FILE_SECRET", "STATIC_SECRET", "STRIPE_SECRET_KEY", ...lookedFor].sort());
    expect(warnings.join("\n")).not.toMatch(/\/vendor\//);
  });
});

describe.each([
  ["--webpack", true],
  ["--turbopack", true],
  ["--webpack", false],
  ["--turbopack", false],
])("examples/next-hello with an ordinary .env, next build %s with appOS's adapter (a NEXT_PUBLIC_ twin of its name: %s)", (bundler, twin) => {
  // next-hello as it is, its TypeScript stripped to .js, with no tsconfig and
  // made-up ordinary values: the app's name, which its page writes itself,
  // with or without a NEXT_PUBLIC_ twin, plain words, its site's URL, a URL
  // with a port and a cloud region.
  const env = {
    APP_NAME: "Next Hello",
    ...(twin && { NEXT_PUBLIC_SITE_NAME: "Next Hello" }),
    APP_ENV: "production",
    DB_HOST: "localhost",
    SITE_URL: "https://example-shop.test",
    API_URL: "http://localhost:3000",
    AWS_REGION: "us-east-1",
  };
  const example = join(import.meta.dirname, "../../examples/next-hello");
  let root: string;
  let output: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "appos-next-hello-"));
    const { transformSync } = createRequire(join(import.meta.dirname, "../../packages/appos-client/package.json"))("esbuild") as { transformSync(code: string, options: object): { code: string } };
    for (const file of readdirSync(example, { recursive: true, encoding: "utf8" })) {
      if (!/^(app|public)\//.test(file) || !/\.\w+$/.test(file)) continue;
      const to = join(root, file.replace(/\.tsx?$/, ".js"));
      mkdirSync(dirname(to), { recursive: true });
      const source = readFileSync(join(example, file), "utf8");
      writeFileSync(to, /\.tsx?$/.test(file) ? transformSync(source, { loader: file.endsWith("x") ? "tsx" : "ts", jsx: "preserve", format: "esm" }).code : source);
    }
    writeFileSync(join(root, "package.json"), JSON.stringify({ private: true, type: "module" }));
    writeFileSync(join(root, ".env"), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""));
    // Turbopack refuses packages linked from outside its root.
    writeFileSync(join(root, "next.config.mjs"), `export default { turbopack: { root: "/" } };\n`);
    mkdirSync(join(root, "node_modules"));
    for (const name of ["next", "react", "react-dom", "ai"]) symlinkSync(nextHello(name), join(root, "node_modules", name), "dir");
    const built = spawnSync(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "build", bundler], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, NODE_PATH: "", NEXT_TELEMETRY_DISABLED: "1", NEXT_ADAPTER_PATH: join(import.meta.dirname, "../../packages/appos-client/src/next/adapter.ts") },
    });
    expect(built.status, built.stdout + built.stderr).toBe(0);
    output = built.stdout + built.stderr;
  }, 180_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("warns of nothing but its server env names", () => {
    expect(readFileSync(join(root, ".next/appos/index.html"), "utf8")).toContain("<h1>Next Hello</h1>");
    const warnings = output.split("\n").flatMap((l) => (l.startsWith("appOS: ") && !/^appOS: (wrote|packed) /.test(l) ? [l.slice(7)] : []));
    expect(warnings).toEqual([
      "server env APP_NAME, APP_ENV, DB_HOST, SITE_URL, API_URL, AWS_REGION: route handlers read them at request time. Set them for the app's cloud server with `appos secrets <dir> --key <keyfile>`; without the cloud, route handlers run in the page without them.",
    ]);
  });

  it("packs .next/appos/ into dist/app.wbn in the app's folder, as appos() packs a Vite build", async () => {
    const { Bundle } = await import("wbn");
    const urls = new Bundle(readFileSync(join(root, "dist/app.wbn"))).urls;
    expect(urls).toEqual(expect.arrayContaining(["/index.html", "/_appos/next.js", "/_appos/server.js", "/manifest.webmanifest"]));
    expect(output).toMatch(/^appOS: packed \.next\/appos into dist\/app\.wbn \(\d+ files, \d+ KB\)$/m);
  });
});

describe("definedValues", () => {
  it("reads compiler.define's and compiler.defineServer's string values in either bundler, as Next JSON-encodes them", () => {
    const config = { compiler: { define: { "process.env.A": "sk-a", "process.env.QUOTED": '"sk-q"', COUNT: 3, ON: true, EMPTY: "" }, defineServer: { "process.env.B": "sk-b" } } };
    const expected = [['compiler.define "process.env.A"', "sk-a"], ['compiler.define "process.env.QUOTED"', '"sk-q"'], ['compiler.defineServer "process.env.B"', "sk-b"]];
    expect(definedValues(config, "/app", true)).toEqual({ values: expected, code: [], unread: [] });
    expect(definedValues(config, "/app", false)).toEqual({ values: expected, code: [], unread: [] });
  });

  it("reads the code a webpack build's DefinePlugins write in, as written, and what its EnvironmentPlugins define, for the client and the server, a runtimeValue as unread, and nothing in a Turbopack build", () => {
    vi.stubEnv("FROM_SHELL", "sk-shell");
    vi.stubEnv("LISTED", "sk-listed");
    try {
      const config = {
        webpack(c: unknown, context: unknown) {
          type Plugin = new (...args: unknown[]) => object;
          const { isServer, webpack } = context as { isServer: boolean; webpack: Record<string, Plugin> & { DefinePlugin: Plugin & { runtimeValue(fn: () => string): unknown } } };
          (c as { plugins: object[] }).plugins.push(
            new webpack.DefinePlugin({
              "process.env.JSON": JSON.stringify("sk-json"),
              "process.env": { NESTED: JSON.stringify({ deep: ["sk-nested"] }), LIST: ["'sk-list'"] },
              CODE: "process.env.OTHER",
              SINGLE: "'sk-single-quoted'",
              NUMBER: 1,
              REGEX: /sk-regex/,
              RUNTIME: webpack.DefinePlugin.runtimeValue(() => JSON.stringify("sk-runtime")),
            }),
            isServer ? new webpack.EnvironmentPlugin("FROM_SHELL", "UNSET") : new webpack.EnvironmentPlugin({ LISTED: "default", MISSING: "sk-default" }),
          );
          return c;
        },
      };
      expect(definedValues(config, "/app", false)).toEqual({
        values: [
          ['webpack() EnvironmentPlugin "LISTED"', "sk-listed"],
          ['webpack() EnvironmentPlugin "MISSING"', "sk-default"],
          ['webpack() EnvironmentPlugin "FROM_SHELL"', "sk-shell"],
        ],
        code: [
          ['webpack() DefinePlugin "process.env.JSON"', '"sk-json"'],
          ['webpack() DefinePlugin "process.env.NESTED"', '{"deep":["sk-nested"]}'],
          ['webpack() DefinePlugin "process.env.LIST.0"', "'sk-list'"],
          ['webpack() DefinePlugin "CODE"', "process.env.OTHER"],
          ['webpack() DefinePlugin "SINGLE"', "'sk-single-quoted'"],
          ['webpack() DefinePlugin "NUMBER"', "1"],
          ['webpack() DefinePlugin "REGEX"', "/sk-regex/"],
        ],
        unread: [`next.config's webpack() DefinePlugin "RUNTIME" is a runtimeValue, which can't be read here: the value it writes into client code isn't named if it is public.`],
      });
      expect(definedValues(config, "/app", true)).toEqual({ values: [], code: [], unread: [] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reads plugins made with Next's own webpack the same way", () => {
    const next = createRequire(join(import.meta.dirname, "../../examples/next-hello/package.json"));
    const { DefinePlugin, EnvironmentPlugin } = (next("next/dist/compiled/webpack/webpack") as { webpack: Record<string, new (...args: unknown[]) => object> }).webpack;
    vi.stubEnv("REAL_ENV", "sk-real-env");
    try {
      const runtimeValue = (DefinePlugin as unknown as { runtimeValue(fn: () => string): unknown }).runtimeValue(() => JSON.stringify("sk-real-runtime"));
      const config = { webpack: (c: unknown) => ((c as { plugins: object[] }).plugins.push(new DefinePlugin({ X: JSON.stringify("sk-real-define"), R: runtimeValue }), new EnvironmentPlugin(["REAL_ENV"])), c) };
      expect(definedValues(config, "/app", false)).toEqual({
        values: [['webpack() EnvironmentPlugin "REAL_ENV"', "sk-real-env"]],
        code: [['webpack() DefinePlugin "X"', '"sk-real-define"']],
        unread: [`next.config's webpack() DefinePlugin "R" is a runtimeValue, which can't be read here: the value it writes into client code isn't named if it is public.`],
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps compiler.define's values and says why when webpack() throws here", () => {
    const config = { compiler: { define: { A: "sk-a" } }, webpack: () => { throw new Error("no oneOf rule"); } };
    expect(definedValues(config, "/app", false)).toEqual({
      values: [['compiler.define "A"', "sk-a"]],
      code: [],
      unread: ["next.config's webpack() couldn't be read here (no oneOf rule): a value a DefinePlugin or EnvironmentPlugin in it writes into client code isn't named if it is public."],
    });
  });
});

describe("skippedTransforms", () => {
  const generative = { loader: "@assistant-ui/next/loader", options: {} };

  it("names each Turbopack rule whose loaders the server bundle doesn't run, leaving out the ones it mirrors, and each resolveAlias", () => {
    const config = {
      turbopack: {
        rules: {
          "*.svg": { loaders: ["@svgr/webpack"], as: "*.js" },
          "*.md": ["raw-loader"],
          "*.tsx": [{ loaders: ["custom-loader"] }, { condition: {}, loaders: [generative] }],
          "*.ts": { condition: {}, loaders: [generative] },
        },
        resolveAlias: { underscore: "lodash", fs: { browser: "./empty.ts" } },
      },
    };
    expect(skippedTransforms(config, "/app", true)).toEqual([
      'turbopack.rules "*.svg" (@svgr/webpack)',
      'turbopack.rules "*.md" (raw-loader)',
      'turbopack.rules "*.tsx" (custom-loader)',
      'turbopack.resolveAlias "underscore"',
      'turbopack.resolveAlias "fs"',
    ]);
    expect(skippedTransforms({}, "/app", true)).toEqual([]);
  });

  it("names experimental.swcPlugins and compiler transforms in either bundler, and not env, which the bundle applies", () => {
    const config = {
      env: { API_URL: "https://api.test" },
      experimental: { swcPlugins: [["@swc/plugin-relay", {}]] as [string, unknown][] },
      compiler: { removeConsole: true, styledComponents: { ssr: true }, define: {}, emotion: false, runAfterProductionCompile: async () => {} },
    };
    const expected = ['experimental.swcPlugins "@swc/plugin-relay"', "compiler.removeConsole", "compiler.styledComponents"];
    expect(skippedTransforms(config, "/app", true)).toEqual(expected);
    expect(skippedTransforms(config, "/app", false)).toEqual(expected);
  });

  it("reads a webpack build's rules, aliases and plugins from webpack(), context.webpack included", () => {
    class SvgPlugin {}
    const config = {
      webpack(c: unknown, context: unknown) {
        type Plugin = new (options: object) => object;
        const { webpack } = context as { webpack: { DefinePlugin: Plugin; optimize: { LimitChunkCountPlugin: Plugin } } };
        const wc = c as { module: { rules: object[] }; resolve: { alias: Record<string, string> }; plugins: object[] };
        wc.module.rules.push({ test: /\.[jt]sx?$/, use: [generative] });
        wc.module.rules.push({ test: /\.svg$/, oneOf: [{ use: ["@svgr/webpack"] }, { loader: "url-loader" }] });
        wc.module.rules.push({ test: /\.mdx$/, use: () => ["mdx-loader"] });
        wc.resolve.alias = { ...wc.resolve.alias, underscore: "lodash" };
        wc.plugins.push(new webpack.DefinePlugin({ X: "1" }), new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }), new SvgPlugin());
        return c;
      },
    };
    expect(skippedTransforms(config, "/app", false)).toEqual([
      "webpack() rule /\\.svg$/ (@svgr/webpack)",
      "webpack() rule /\\.svg$/ (url-loader)",
      "webpack() rule /\\.mdx$/ (a use function)",
      'webpack() resolve.alias "underscore"',
      "webpack() plugin DefinePlugin",
      "webpack() plugin LimitChunkCountPlugin",
      "webpack() plugin SvgPlugin",
    ]);
    // A Turbopack build doesn't run webpack(): nothing to warn about.
    expect(skippedTransforms(config, "/app", true)).toEqual([]);
  });

  it("reports a webpack() that throws here as a whole", () => {
    const throws = { webpack: () => { throw new Error("no oneOf rule"); } };
    expect(skippedTransforms(throws, "/app", false)).toEqual(["webpack() (it couldn't be read here: no oneOf rule)"]);
  });

  it("says nothing for a plain app or a withAui-only app, in either bundler, on the config Next resolves", async () => {
    // Next's own loadConfig, which gives the adapter its ctx.config, from examples/next-hello's next.
    const next = createRequire(join(import.meta.dirname, "../../examples/next-hello/package.json"));
    const { default: loadConfig } = next("next/dist/server/config") as { default: (phase: string, dir: string, opts: object) => Promise<object> };
    const { PHASE_PRODUCTION_BUILD } = next("next/constants") as { PHASE_PRODUCTION_BUILD: string };
    const withAui = pathToFileURL(createRequire(join(import.meta.dirname, "../fixtures/next-generative/package.json")).resolve("@assistant-ui/next")).href;
    // Each app in its own folder: loadConfig keeps a folder's config once read.
    const dirs: string[] = [];
    const resolve = async (nextConfig?: string) => {
      const dir = mkdtempSync(join(tmpdir(), "appos-next-config-"));
      dirs.push(dir);
      writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "module" }));
      if (nextConfig) writeFileSync(join(dir, "next.config.mjs"), nextConfig);
      return { dir, config: await loadConfig(PHASE_PRODUCTION_BUILD, dir, { silent: true }) };
    };
    try {
      const plain = await resolve();
      const aui = await resolve(`import { withAui } from ${JSON.stringify(withAui)};\nexport default withAui({});\n`);
      expect(Object.keys((aui.config as { turbopack: { rules: object } }).turbopack.rules)).toContain("*.tsx");
      for (const { dir, config } of [plain, aui]) {
        expect(skippedTransforms(config, dir, true)).toEqual([]);
        expect(skippedTransforms(config, dir, false)).toEqual([]);
        expect(definedValues(config, dir, true)).toEqual({ values: [], code: [], unread: [] });
        expect(definedValues(config, dir, false)).toEqual({ values: [], code: [], unread: [] });
      }
    } finally {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    }
  });
});
