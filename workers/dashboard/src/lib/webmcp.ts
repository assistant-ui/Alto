import type { ToolDef } from "./tool-defs";
import type { ToolImpl } from "./tools";

// Registers the appOS tools with WebMCP so an agent in the browser (the
// ChatGPT desktop app's built-in browser, Chrome with WebMCP enabled, or the
// MCP-B extension) can call them.
//
// Spec: https://webmachinelearning.github.io/webmcp/ — the API lives at
// `document.modelContext`; older builds and polyfills use
// `navigator.modelContext`. `registerTool(tool, { signal })` adds a tool and
// aborting the signal removes it. Builds from before 2026 only have
// `provideContext({ tools })`.

interface ModelContextTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: object;
  annotations?: Record<string, boolean>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

interface ModelContext {
  registerTool?: (tool: ModelContextTool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => void;
  provideContext?: (context: { tools: ModelContextTool[] }) => void;
  clearContext?: () => void;
}

function findModelContext(): ModelContext | undefined {
  const doc = (globalThis.document as unknown as { modelContext?: ModelContext }) ?? undefined;
  const nav = (globalThis.navigator as unknown as { modelContext?: ModelContext }) ?? undefined;
  return doc?.modelContext ?? nav?.modelContext;
}

type WebMcpMode = "registerTool" | "provideContext" | "none";

/** Registers `tools`; returns how, and a function that removes them. */
export function registerWebMcpTools(
  tools: (ToolDef & { execute: ToolImpl })[],
  mc: ModelContext | undefined = findModelContext(),
): { mode: WebMcpMode; dispose: () => void } {
  if (!mc) return { mode: "none", dispose: () => {} };
  const wrapped: ModelContextTool[] = tools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: t.annotations,
    // WebMCP serializes the return value; throwing reports a tool error.
    execute: (input) => t.execute(input ?? {}),
  }));

  if (typeof mc.registerTool === "function") {
    const controller = new AbortController();
    for (const tool of wrapped) {
      try {
        const r = mc.registerTool(tool, { signal: controller.signal });
        if (r instanceof Promise) r.catch((e) => console.warn(`[appos] WebMCP ${tool.name}:`, e));
      } catch (e) {
        console.warn(`[appos] WebMCP ${tool.name}:`, e);
      }
    }
    return {
      mode: "registerTool",
      dispose: () => {
        controller.abort();
        // Polyfills from before signals existed.
        if (typeof mc.unregisterTool === "function") {
          for (const t of wrapped) {
            try {
              mc.unregisterTool(t.name);
            } catch {
              // Already gone.
            }
          }
        }
      },
    };
  }
  if (typeof mc.provideContext === "function") {
    mc.provideContext({ tools: wrapped });
    return { mode: "provideContext", dispose: () => mc.clearContext?.() };
  }
  return { mode: "none", dispose: () => {} };
}
