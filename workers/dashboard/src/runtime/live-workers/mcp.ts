import { CloudError } from "../../platform/cloud/request";
import type { McpEvent, McpListing, McpTool } from "../../../../../packages/app-bundle/src/swbn/mcp-listing";
import type { BackendApp } from "../backend/app";
import { actorCall } from "./calls";

/** One JSON-RPC list call on a file's MCP server (alto.mcp, its /mcp): its result, from a JSON or an SSE answer. */
async function mcpList<T>(app: BackendApp, id: string, method: "tools/list" | "events/list", signal: AbortSignal): Promise<T> {
  const res = await actorCall(app, id, "mcp", "POST", { jsonrpc: "2.0", id: 1, method, params: {} }, signal, "application/json, text/event-stream");
  const text = await res.text();
  // A Streamable HTTP server may answer one message as an SSE stream: its first data line is the answer.
  const data = res.headers.get("content-type")?.includes("text/event-stream") ? /^data: ?(.*)$/m.exec(text)?.[1] ?? "" : text;
  type Answer = { result?: T; error?: { message?: string }; message?: string };
  let out: Answer | null = null;
  try {
    out = JSON.parse(data) as Answer;
  } catch {
    /* not JSON: refused below */
  }
  if (!res.ok || !out?.result) throw new CloudError("mcp", out?.error?.message ?? out?.message ?? `The host answered ${res.status}.`);
  return out.result;
}

/**
 * What a file's MCP server offers agents, for App info: its tools and the events it emits. Read-only: it lists and
 * calls nothing. Listing starts the file on its host. A server with no events (an older statewire) lists none.
 */
export async function mcpListing(app: BackendApp, id: string): Promise<McpListing> {
  const signal = AbortSignal.timeout(15_000);
  const [tools, events] = await Promise.all([
    mcpList<{ tools?: McpTool[] }>(app, id, "tools/list", signal),
    mcpList<{ events?: McpEvent[] }>(app, id, "events/list", signal).catch(() => ({ events: [] })),
  ]);
  return { tools: tools.tools ?? [], events: events.events ?? [] };
}

/** The MCP revision whose subscriptions/listen tells a client its server's tools changed. */
const LISTEN_REVISION = "2026-07-28";

/**
 * Calls `changed` each time a file's MCP server says its tools changed (subscriptions/listen, notifications/tools/
 * list_changed), until `signal` aborts or the server ends the stream (a restart, a new build). Throws when it won't
 * listen: a server from before the 2026-07-28 revision, or a host that refuses.
 */
export async function mcpToolsChanged(app: BackendApp, id: string, changed: () => void, signal: AbortSignal): Promise<void> {
  const res = await actorCall(
    app,
    id,
    "mcp",
    "POST",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: {
        notifications: { toolsListChanged: true },
        _meta: { "io.modelcontextprotocol/protocolVersion": LISTEN_REVISION, "io.modelcontextprotocol/clientCapabilities": {} },
      },
    },
    signal,
    "application/json, text/event-stream",
    { "mcp-method": "subscriptions/listen", "mcp-protocol-version": LISTEN_REVISION },
  );
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
    await res.body?.cancel().catch(() => {});
    throw new CloudError("mcp", `The file's server won't say when its tools change (${res.status}).`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const messages = buffer.split(/\r?\n\r?\n/);
      buffer = messages.pop() ?? "";
      for (const message of messages) {
        const data = message.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        try {
          if ((JSON.parse(data) as { method?: unknown }).method === "notifications/tools/list_changed") changed();
        } catch {
          // A keepalive, or not JSON: nothing changed.
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
