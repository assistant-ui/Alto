#!/usr/bin/env node
// A release gate: an app's built page (its dist/) loaded in a stand-in for the shell's frame, headless, before anything
// is signed or uploaded (`pnpm app publish` runs it; the board repo's Docs and Board run their own copies of the
// idea: apps/docs/scripts/dev.mjs calls this one, apps/board/scripts/host-frame-check.mjs is the Board's). It fails
// when the page throws (an uncaught error or rejection in its frame), shows one of the SDK's sheets, renders nothing,
// or, for an app with a LiveWorker (dist/backend.js), never asks for its backend; when it doesn't finish in time; or when that LiveWorker, started as
// the cloud starts it, fails as the backend check says. It is a load check, not a test: a
// build can call something the SDK or shell no longer has and still build (Alto 35970478 removed alto.setName; the
// Board's and Docs' builds passed and threw at load, and only the Board's host-frame-check caught it).
//
// The stand-in frames the page as a personal host's shell does (nomOS's for Life Board): two origins, as a shell and an
// app's sandbox are; alto:hello names a file of the app (a cloud file of its LiveWorker, else a local one);
// alto:backend takes a port, records each call and answers it 503; every other ask is refused "unsupported", which the
// SDK takes for a home host's shell (no broker, no sign-in sheet).
//
//   node scripts/check-app-load.mjs <app>|<dist dir>     exit 1 when the page fails, with why; a page that loaded
//                                                        prints "app load check: <name> loaded …", which a caller
//                                                        running it requires (a check that never ran is no pass)
//   import { checkAppLoad } from "./check-app-load.mjs"  → string[] of problems, empty when it loaded
import http from "node:http";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { asPeopleHaveIt, drew } from "../infra/health/browser.mjs";
import { checkAppBackend, within } from "./checks/check-app-backend.mjs";

const FILE = "Check-load";
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/json", ".wasm": "application/wasm", ".woff2": "font/woff2", ".png": "image/png" };

const shell = (app, hello) => `<!doctype html><iframe src="${app}/" style="width:1200px;height:800px"></iframe><script>
window.calls = [];
addEventListener("message", (e) => {
  const d = e.data;
  if (!d || typeof d.type !== "string" || d.id === undefined || d.type.endsWith(":reply")) return;
  const reply = (b) => e.source.postMessage({ type: d.type + ":reply", id: d.id, ...b }, e.origin);
  if (d.type === "alto:hello") return reply(${JSON.stringify(hello)});
  if (d.type === "alto:backend") {
    const port = e.ports[0];
    port.onmessage = (m) => {
      const r = m.data;
      if (r.op === "abort") return;
      calls.push(r.path ?? "");
      if (r.op !== "fetch") return port.postMessage({ op: "error", id: r.id, code: "unsupported", message: "No WebSockets here." });
      port.postMessage({ op: "head", id: r.id, status: 503, statusText: "Check", headers: [["content-type", "application/json"]] });
      port.postMessage({ op: "chunk", id: r.id, data: new TextEncoder().encode('{"error":"unavailable"}') });
      port.postMessage({ op: "end", id: r.id });
    };
    return reply({});
  }
  reply({ error: "unsupported", message: "Not in this check." });
});
</script>`;

const listen = (handler) =>
  new Promise((ok) => {
    const server = http.createServer(handler).listen(0, "127.0.0.1", () => ok(server));
  });

/** The problems with `dist`'s page in the shell's frame, and with its LiveWorker in workerd; empty when both loaded. `timeoutMs`: how long a step of either may take. */
export async function checkAppLoad(dist, { timeoutMs }) {
  dist = resolve(dist);
  const manifest = JSON.parse(readFileSync(join(dist, "manifest.webmanifest"), "utf8"));
  const backendFile = join(dist, "backend.js");
  const backend = existsSync(backendFile);
  const hello = {
    did: manifest.alto?.did ?? "did:web:example.com:apps:check",
    name: manifest.short_name ?? manifest.name,
    version: String(manifest.version ?? "0"),
    ...(Number.isInteger(manifest.alto?.build) ? { build: manifest.alto.build } : {}),
    grain: backend ? { id: FILE, kind: "cloud", primary: true, actor: FILE, title: "Check" } : { id: FILE, kind: "local", primary: true, title: "Check" },
  };
  // The page on localhost, the shell on 127.0.0.1. A path with no file is the page (a client-side route).
  const page = await listen((req, res) => {
    let f = join(dist, decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!f.startsWith(dist + sep) || !existsSync(f) || !statSync(f).isFile()) f = join(dist, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
  });
  const app = `http://localhost:${page.address().port}`;
  const top = await listen((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(shell(app, hello)));
  const problems = backend ? await checkAppBackend(backendFile, { alto: manifest.alto, timeoutMs }) : [];
  const browser = await chromium.launch(await asPeopleHaveIt(chromium));
  const load = async () => {
    const tab = await browser.newPage();
    const thrown = [];
    tab.on("pageerror", (e) => thrown.push(String(e?.message ?? e).split("\n")[0].slice(0, 200)));
    await tab.goto(`http://127.0.0.1:${top.address().port}/`, { waitUntil: "load", timeout: timeoutMs });
    const asked = `window.calls.some((p) => p.startsWith(${JSON.stringify(`/actor/${FILE}/`)}))`;
    if (backend) await tab.waitForFunction(asked, null, { timeout: timeoutMs }).catch(() => {});
    // What throws a moment after the first render (an effect, a rejected boot call).
    await tab.waitForTimeout(1_500);
    const frame = tab.frames().find((f) => f.url().startsWith(app));
    const seen = frame && { sheets: await frame.evaluate(() => [...document.querySelectorAll("[data-alto-sheet]")].map((h) => h.shadowRoot?.querySelector("h2")?.textContent ?? "a sheet")), drawn: await frame.evaluate(drew) };
    const calls = await tab.evaluate(() => window.calls);
    for (const t of new Set(thrown)) problems.push(`it threw: ${t}`);
    if (!seen) problems.push("its frame never loaded");
    else {
      if (seen.sheets.length) problems.push(`it showed the SDK's sheet: ${seen.sheets.join(", ")}`);
      if (!seen.drawn) problems.push("it rendered nothing");
    }
    if (backend && !(await tab.evaluate(asked))) problems.push(`it never asked for its backend in ${timeoutMs / 1000} s (${calls.length} calls on the port)`);
  };
  try {
    // Its steps wait on their own, but one that asks a page that loops something would wait for good.
    await within(3 * timeoutMs, "loading its page", load);
  } catch (e) {
    problems.push(e instanceof Error ? e.message.split("\n")[0] : String(e));
  } finally {
    await browser.close();
    page.close();
    top.close();
  }
  return problems;
}

// Run as a command, by any path to this file (a symlinked one too).
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
  const arg = process.argv[2];
  if (!arg) {
    console.error("check-app-load: name the app (apps/<app>/dist) or its dist folder.");
    process.exit(1);
  }
  const dist = existsSync(join(arg, "manifest.webmanifest")) ? arg : resolve(import.meta.dirname, "../apps", arg, "dist");
  const problems = await checkAppLoad(dist, { timeoutMs: 15_000 });
  const name = arg.replace(/\/dist\/?$/, "").split("/").pop();
  if (problems.length) {
    console.error(`app load check: ${name} failed: ${problems.join("; ")}.`);
    process.exit(1);
  }
  console.log(`app load check: ${name} loaded in the shell's frame${existsSync(join(dist, "backend.js")) ? ", and its LiveWorker started in workerd" : ""}.`);
}
