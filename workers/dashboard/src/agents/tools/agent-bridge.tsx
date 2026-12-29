import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { runningApps } from "../../lib/logs";
import { connectRelay } from "./relay-client";
import { createTools, toolList } from "./tools";
import { registerWebMcpTools } from "./webmcp";

/**
 * Offers the Alto tools to agents: over WebMCP when the browser has it, and
 * through the dev relay (for `alto push` and MCP clients) when the dev
 * server runs one. Shows a toast when a pushed app arrives.
 */
export function AgentBridge() {
  const navigate = useNavigate();
  const nav = useRef(navigate);
  nav.current = navigate;
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const host = { navigate: (p: string) => nav.current(p), runningApps };
    const impls = createTools(host);
    const removeWebMcp = registerWebMcpTools(toolList(impls));
    const disconnect = connectRelay(impls, {
      onInstalled: (name, updated) => setToast(`${updated ? "Updated" : "Installed"} ${name}`),
    });
    return () => {
      removeWebMcp();
      disconnect();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  return toast ? (
    // What the agent bridge says for a moment, at the bottom.
    <div className="agent-bridge-toast fixed left-1/2 bottom-[calc(24px_+_var(--safe-bottom))] z-25 [transform:translateX(-50%)] py-2 px-3.5 border border-border rounded-full bg-background [box-shadow:0_4px_16px_rgb(0_0_0_/_0.1)] text-ui whitespace-nowrap" role="status">
      {toast}
    </div>
  ) : null;
}
