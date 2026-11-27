// A test app's LiveWorker that serves MCP at /mcp (tests/cloud/mcp.spec.ts): the MCP TypeScript SDK's server, as an
// app would write it, bundled by the test into one module. It trusts the platform for who calls: env.appos.caller().
import { DurableObject } from "cloudflare:workers";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";

interface Appos {
  caller(): { user?: string; roles: string[]; via?: string } | undefined;
}

export class Probe extends DurableObject<{ appos: Appos }> {
  fetch(request: Request): Promise<Response> | Response {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
    const caller = this.env.appos.caller();
    const kv = this.ctx.storage.kv;
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: "appos-test-notes", version: "1.0.0" });
      server.registerTool("whoami", { description: "Who the platform says is calling, and the note this file holds" }, async () => ({
        content: [{ type: "text", text: JSON.stringify({ caller: caller ?? null, note: kv.get("note") ?? null }) }],
      }));
      return server;
    });
    return handler.fetch(request);
  }
  setNote(text: string) {
    this.ctx.storage.kv.put("note", text);
  }
}
