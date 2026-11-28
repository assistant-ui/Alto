// A test app's LiveWorker that serves MCP (tests/cloud/mcp.spec.ts): its manifest says appos.mcp, so the platform
// hands each file's /mcp to onMcp(request), here the MCP TypeScript SDK's server, as an app would write it, bundled by
// the test into one module. It trusts the platform for who calls: env.appos.caller().
import { DurableObject } from "cloudflare:workers";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";

interface Appos {
  caller(): { user?: string; roles: string[]; via?: string } | undefined;
}

export class Probe extends DurableObject<{ appos: Appos }> {
  async onMcp(request: Request): Promise<Response> {
    const caller = this.env.appos.caller();
    const kv = this.ctx.storage.kv;
    // tests/cloud/workspace-mcp.spec.ts: with setFlood(true), a call to `flood` answers an event stream of
    // notifications that never ends, as a file that answers too much would.
    if (kv.get("flood") === true && request.method === "POST") {
      const body = (await request.clone().json().catch(() => null)) as { method?: string; params?: { name?: string } } | null;
      if (body?.method === "tools/call" && body.params?.name === "flood") {
        const line = new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "z".repeat(4000) } })}\n\n`);
        return new Response(new ReadableStream<Uint8Array>({ pull: (ctrl) => ctrl.enqueue(line) }, { highWaterMark: 0 }), { headers: { "content-type": "text/event-stream" } });
      }
    }
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: "appos-test-notes", version: "1.0.0" });
      server.registerTool("whoami", { description: "Who the platform says is calling, and the note this file holds" }, async () => ({
        content: [{ type: "text", text: JSON.stringify({ caller: caller ?? null, note: kv.get("note") ?? null }) }],
      }));
      if (kv.get("flood") === true) server.registerTool("flood", { description: "Answers more than anyone reads" }, async () => ({ content: [{ type: "text", text: "never" }] }));
      return server;
    });
    return handler.fetch(request);
  }
  fetch(request: Request): Response {
    return Response.json({ path: new URL(request.url).pathname });
  }
  setNote(text: string) {
    this.ctx.storage.kv.put("note", text);
  }
  setFlood(on: boolean) {
    this.ctx.storage.kv.put("flood", on);
  }
}
