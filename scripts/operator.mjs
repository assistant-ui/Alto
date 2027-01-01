// Reaches the cloud's Operator entrypoint, which has no address, for scripts/account.mjs and
// scripts/sealing.mjs: this starts a Worker on this machine (wrangler dev, at a random port, for this run's key only)
// bound to the deployed one, so CLOUDFLARE_API_TOKEN must be a token that may deploy to the account. It also lists every
// object the cloud has. `local`: to the cloud `pnpm dev` runs here instead.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { API } from "./deploy/promote.mjs";
import cloudConfig from "../workers/cloud/cloudflare.config.ts";

export async function operator({ local }) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!local && !token) {
    console.error("Set CLOUDFLARE_API_TOKEN to a Cloudflare token that may deploy Alto's Workers: nothing was done.");
    process.exit(2);
  }
  const root = join(import.meta.dirname, "..");
  const { accountId, worker: cloud } = cloudConfig;
  const port = await new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
  const key = randomBytes(24).toString("hex");
  const dir = mkdtempSync(join(tmpdir(), "alto-operator-"));
  writeFileSync(join(dir, "bridge.js"), `export default { fetch: (r, env) => (r.headers.get("x-key") === env.KEY ? env.OPERATOR.fetch(new Request("https://operator.internal/", { method: "POST", body: r.body, headers: { "content-type": "application/json" } })) : new Response(null, { status: 404 })) };\n`);
  writeFileSync(
    join(dir, "wrangler.json"),
    JSON.stringify({
      name: "alto-operator-bridge",
      main: "bridge.js",
      compatibility_date: cloud.compatibilityDate,
      account_id: accountId,
      vars: { KEY: key },
      services: [{ binding: "OPERATOR", service: cloud.name, entrypoint: "Operator", ...(local ? {} : { remote: true }) }],
    }),
    { mode: 0o600 },
  );
  const wrangler = join(dirname(createRequire(import.meta.url).resolve("wrangler/package.json")), "bin/wrangler.js");
  const child = spawn(process.execPath, [wrangler, "dev", "-c", join(dir, "wrangler.json"), "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--show-interactive-dev-session=false"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (said = (said + d).slice(-4000)));
  const stop = () => {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  };
  process.on("exit", stop);
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

  async function call(body) {
    const res = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers: { "x-key": key }, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => ({ message: `The cloud answered ${res.status}, and no JSON.` }));
    if (!res.ok) throw new Error(answer.message ?? `The cloud answered ${res.status}.`);
    return answer;
  }
  async function ready() {
    // The owner may have to approve the connection first: ten minutes for that.
    for (let i = 0; i < (local ? 120 : 1200); i++) {
      if (child.exitCode !== null) break;
      try {
        return await call({ op: "due" });
      } catch (e) {
        if (i === 60) console.error(`Still waiting for the cloud's operator: ${e.message}`);
        if (i > (local ? 60 : 1100) && !/ECONNREFUSED|fetch failed/.test(`${e.message} ${e.cause?.code}`)) throw e;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`Couldn't reach the cloud's operator.\n${said}`);
  }

  /** The id of every object there is of each class of `names`: as Cloudflare lists them, or, `local`, by their files. */
  async function everyObject(names) {
    const all = Object.fromEntries(names.map((of) => [of, []]));
    if (local) {
      for (const of of Object.keys(all)) {
        const at = resolve(root, process.env.ALTO_DEV_STATE || "workers/cloud/.wrangler/state", "v3/do", `${cloud.name}-${of}`);
        if (existsSync(at)) all[of] = readdirSync(at).flatMap((f) => /^([0-9a-f]{64})\.sqlite$/.exec(f)?.[1] ?? []);
      }
      return all;
    }
    const get = async (path) => {
      const res = await fetch(`${API}/accounts/${accountId}/workers/durable_objects/namespaces${path}`, { headers: { authorization: `Bearer ${token}` } });
      const answer = await res.json().catch(() => null);
      if (!answer?.success) throw new Error(`Cloudflare didn't list the cloud's objects (${res.status}): see what CLOUDFLARE_API_TOKEN may do.`);
      return answer;
    };
    const classes = [];
    for (let page = 1; ; page++) {
      const { result } = await get(`?per_page=100&page=${page}`);
      classes.push(...result);
      if (result.length < 100) break;
    }
    for (const of of Object.keys(all)) {
      const one = classes.find((c) => c.script === cloud.name && c.class === of);
      if (!one) throw new Error(`Cloudflare lists no ${of}.`);
      for (let cursor = ""; ; ) {
        const { result, result_info } = await get(`/${one.id}/objects?limit=1000${cursor && `&cursor=${encodeURIComponent(cursor)}`}`);
        if (result.some((o) => typeof o.hasStoredData !== "boolean" || !/^[0-9a-f]{64}$/.test(o.id))) throw new Error("Cloudflare lists the cloud's objects in another way than this script knows: nothing was done.");
        all[of].push(...result.filter((o) => o.hasStoredData).map((o) => o.id));
        if (!(cursor = result_info?.cursor)) break;
      }
    }
    return all;
  }
  return { call, ready, everyObject };
}
