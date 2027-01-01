// The dev server's backend: the dashboard Worker (workers/dashboard/worker.ts) and Alto's cloud
// (workers/cloud/worker.ts), each in its own `cf dev` (workerd, local Durable Objects and R2 under .wrangler/),
// started with `pnpm dev`. Vite passes them what the deployed worker answers itself: /api/* (sign-in and the cloud),
// DBAT (/dbat/*) and host-owned sign-in (/dbcr/*).
//
// Sign-in goes through staging accounts (https://accounts.aui.dev) as the origin client http://localhost:10031
// (workers/dashboard/worker/aui.json, environment dev): accounts takes a localhost origin without registration, on its
// development issuer only, and asks the person to authorize it at each sign-in. Not the registered appos-dev client,
// which would skip that page: accounts gives a dev client only http://localhost:3000 to 3009, where accounts and the
// other dashboards run, and the relay, the CLI and the docs name :10031. Staging lets in only addresses in its
// `staff_access` table (shared test account: staging@assistant-ui.com, password `STAGING_TEST_PASSWORD` in Infisical
// `/accounts`). AUI_ISSUER=http://localhost:3000 signs in through a local accounts instead, and ALTO_DEV_STATE names a folder to keep the
// cloud's data in, in place of .wrangler/. The local cloud
// takes that issuer's tokens for http://localhost:10031; the deployed cloud refuses them (its issuer is production
// accounts), and the dev server never talks to it.
//
// Each Worker has its own variables and local state. The dashboard reaches
// the cloud's entrypoints through wrangler's dev registry, as two deployed Workers through service bindings.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import type { Plugin, ProxyOptions } from "vite";

const ROOT = join(import.meta.dirname, "../..");
const ORIGIN = "http://localhost:10031";
const DASHBOARD_PORT = 10033;
const CLOUD_PORT = 10034;
const STAGING_ISSUER = "https://accounts.aui.dev";

/** What the dev server hands the dashboard Worker. ws: the cloud's WebSockets (live files, app backends). */
// An agent session's MCP server (/agents/<id>/mcp, its /static), the OAuth metadata a CLI reads first (agentbase
// login) and the OAuth endpoints it names, as the dashboard Worker serves them: a page at /agents/<id>, and the
// consent pages /oauth/authorize and /oauth/device, stay the dev server's.
export const devBackendProxy: Record<string, ProxyOptions> = {
  ...Object.fromEntries(
    ["/api/", "/dbat/", "/dbcr/", "^/agents/as_[A-Za-z0-9_-]{22}/mcp", "^/\\.well-known/oauth-", "^/oauth/(?:register|token|revoke|device_authorization)$"].map((path) => [path, { target: `http://localhost:${DASHBOARD_PORT}`, ws: true }]),
  ),
  // The site's videos are only in the live site's bucket (the Worker's siteVideo). Without this browser's cookies.
  "/static/video/": { target: "https://alto-os.com", changeOrigin: true, headers: { cookie: "" } },
};

const CF = join(dirname(createRequire(import.meta.url).resolve("cf/package.json")), "bin/cf");

/** A line of the table wrangler prints as it starts and each time a Worker it is bound to connects, or of what it says under it. */
const BINDINGS = /^(Your Worker has access to the following bindings:|Binding\s+Resource\s+Mode|env\.\w+ .*|Service bindings, Durable Object bindings, and Tail consumers connect to .*)\s*$/;

function dev(dir: string, port: number, vars: Record<string, string>, more: string[] = []): ChildProcess {
  const persist = process.env.ALTO_DEV_STATE ? resolve(ROOT, process.env.ALTO_DEV_STATE) : ".wrangler/state";
  const args = [CF, "dev", "--", "--port", String(port), "--inspector-port", "0", "--show-interactive-dev-session=false", "--persist-to", persist, ...more];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  const child = spawn(process.execPath, args, { cwd: join(ROOT, dir), stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...(process.stdout.isTTY && !process.env.NO_COLOR && { FORCE_COLOR: "1" }) } });
  // Without its table of bindings: their names are Cloudflare's to know (many from before Alto had its name).
  createInterface({ input: child.stdout! }).on("line", (line) => BINDINGS.test(stripVTControlCharacters(line)) || console.log(line));
  return child;
}

export function devBackend(): Plugin {
  return {
    name: "alto-dev-backend",
    apply: "serve",
    configureServer(server) {
      const issuer = process.env.AUI_ISSUER || STAGING_ISSUER;
      // The dashboard Worker's static assets: the dev server serves the page, but wrangler wants the folder.
      mkdirSync(join(ROOT, "workers/dashboard/dist"), { recursive: true });
      const children = [
        dev("workers/cloud", CLOUD_PORT, {
          AUI_ISSUER: issuer,
          AUI_AUDIENCE: ORIGIN,
          ALTO_SHELL_ORIGINS: ORIGIN,
          ALTO_HOST_OWNERS: "*",
          // Alto's admins are production's accounts: name your own here to try what they do.
          ALTO_ADMINS: process.env.ALTO_ADMINS ?? "",
        }),
        dev("workers/dashboard", DASHBOARD_PORT, {
          AUI_ENV: "dev",
          // Accounts of one's own have nobody in Alto's Discord.
          ...(process.env.AUI_ISSUER ? { AUI_ISSUER: process.env.AUI_ISSUER, ALTO_DISCORD_GATE: "0" } : {}),
          ALTO_SANDBOXES: "http://{key}.localhost:10032",
          // Requests keep the dev server's origin: wrangler would hand the Worker its first route's (alto-os.com), and
          // sign-in would send the person back there.
        }, ["--local-upstream", new URL(ORIGIN).host, "--upstream-protocol", "http"]),
      ];
      const stop = () => children.forEach((c) => c.kill());
      server.httpServer?.on("close", stop);
      process.once("exit", stop);
      console.log(`  Alto signs in through ${issuer}`);
    },
  };
}
