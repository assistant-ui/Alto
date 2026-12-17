// The dev server's backend: the dashboard Worker (workers/dashboard/worker.ts) and appOS's cloud
// (workers/cloud/worker.ts), each in its own `wrangler dev` (workerd, local Durable Objects and R2 under .wrangler/),
// started with `pnpm dev`. Vite passes them what the deployed worker answers itself: /api/* (sign-in and the cloud),
// DBAT (/dbat/*) and host-owned sign-in (/dbcr/*).
//
// Sign-in goes through staging accounts (https://accounts.aui.dev) as the origin client http://localhost:10031
// (workers/dashboard/aui.json, environment dev): accounts takes a localhost origin without registration, on its
// development issuer only, and asks the person to authorize it at each sign-in. Not the registered appos-dev client,
// which would skip that page: accounts gives a dev client only http://localhost:3000 to 3009, where accounts and the
// other dashboards run, and the relay, the CLI and the docs name :10031. AUI_ISSUER=http://localhost:3000 signs in through a local accounts instead. The local cloud
// takes that issuer's tokens for http://localhost:10031; the deployed cloud refuses them (its issuer is production
// accounts), and the dev server never talks to it.
//
// Two processes, not one `wrangler dev -c … -c …`: --var reaches only the first config's Worker. The dashboard reaches
// the cloud's entrypoints through wrangler's dev registry, as two deployed Workers through service bindings.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin, ProxyOptions } from "vite";

const ROOT = join(import.meta.dirname, "..");
const ORIGIN = "http://localhost:10031";
const DASHBOARD_PORT = 10033;
const CLOUD_PORT = 10034;
const STAGING_ISSUER = "https://accounts.aui.dev";

/** What the dev server hands the dashboard Worker. ws: the cloud's WebSockets (live files, app backends). */
export const devBackendProxy: Record<string, ProxyOptions> = Object.fromEntries(
  ["/api/", "/dbat/", "/dbcr/"].map((path) => [path, { target: `http://localhost:${DASHBOARD_PORT}`, ws: true }]),
);

const WRANGLER = join(dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin/wrangler.js");

function wrangler(config: string, port: number, vars: Record<string, string>): ChildProcess {
  const args = [WRANGLER, "dev", "-c", config, "--port", String(port), "--inspector-port", "0", "--show-interactive-dev-session=false"];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  return spawn(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
}

export function devBackend(): Plugin {
  return {
    name: "appos-dev-backend",
    apply: "serve",
    configureServer(server) {
      const issuer = process.env.AUI_ISSUER || STAGING_ISSUER;
      // The dashboard Worker's static assets: the dev server serves the page, but wrangler wants the folder.
      mkdirSync(join(ROOT, "workers/dashboard/dist"), { recursive: true });
      const children = [
        wrangler("workers/cloud/wrangler.jsonc", CLOUD_PORT, {
          AUI_ISSUER: issuer,
          AUI_AUDIENCE: ORIGIN,
          APPOS_SHELL_ORIGINS: ORIGIN,
          APPOS_STORE_ORIGIN: ORIGIN,
        }),
        wrangler("workers/dashboard/wrangler.jsonc", DASHBOARD_PORT, {
          AUI_ENV: "dev",
          ...(process.env.AUI_ISSUER ? { AUI_ISSUER: process.env.AUI_ISSUER } : {}),
          APPOS_SANDBOXES: "http://{key}.localhost:10032",
        }),
      ];
      const stop = () => children.forEach((c) => c.kill());
      server.httpServer?.on("close", stop);
      process.once("exit", stop);
      console.log(`  appOS signs in through ${issuer}`);
    },
  };
}
