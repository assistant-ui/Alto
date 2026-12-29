// The file a repo app's alto.mcpListing names, written by its build (apps/static-app.vite.ts) from the app's own MCP
// server: the LiveWorker runs from source in app:stub's stand-in for the platform (scripts/app-stub.mjs), and its
// tools/list and events/list answers are the listing. Nobody writes it by hand, so it can't drift from the server.
// A stub's own page reads the same listing at that path (app-stub.mjs serves it from readMcpListing), as a build's does.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { startStub } from "./app-stub.mjs";

/** What the MCP server of the stub at `url` lists: its { tools, events }. */
export async function readMcpListing(url, app = url) {
  const list = async (method) => {
    const res = await fetch(`${url}/__alto/actor/stub/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
    });
    const text = await res.text();
    // A Streamable HTTP server may answer one message as an SSE stream: its first data line is the answer.
    const data = res.headers.get("content-type")?.includes("text/event-stream") ? (/^data: ?(.*)$/m.exec(text)?.[1] ?? "") : text;
    let answer;
    try {
      answer = JSON.parse(data);
    } catch {
      // Not JSON: refused below.
    }
    if (!res.ok || !answer?.result) throw new Error(`${app}: its MCP server answered ${method} with ${res.status}${answer?.error?.message ? `: ${answer.error.message}` : ""}, so its alto.mcpListing can't be written.`);
    return answer.result;
  };
  const { tools = [] } = await list("tools/list");
  // A server with no events (an older statewire) answers no events/list: it lists none, as App info's live read does.
  const { events = [] } = await list("events/list").catch(() => ({}));
  return { tools, events };
}

/** Runs apps/<app>'s LiveWorker and writes its MCP server's { tools, events } to `out`. */
export async function writeMcpListing(app, out) {
  const { url, close } = await startStub(app);
  try {
    const listing = await readMcpListing(url, `apps/${app}`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(listing, null, 2)}\n`);
  } finally {
    await close();
  }
}
