// A test app's LiveWorker that serves MCP (tests/cloud/mcp.spec.ts): its manifest says appos.mcp, so the platform
// hands each file's /mcp to onMcp(request), here the MCP TypeScript SDK's server, as an app would write it, bundled by
// the test into one module. It trusts the platform for who calls: env.appos.caller().
import { DurableObject } from "cloudflare:workers";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";

interface Appos {
  caller(): { user?: string; roles: string[]; via?: string } | undefined;
}

export class Probe extends DurableObject<{ appos: Appos }> {
  onMcp(request: Request): Promise<Response> | Response {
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
  fetch(request: Request): Response {
    return Response.json({ path: new URL(request.url).pathname });
  }
  setNote(text: string) {
    this.ctx.storage.kv.put("note", text);
  }
}
