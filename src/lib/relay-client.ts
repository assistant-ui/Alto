import { installOrUpdate, notifyAppsChanged } from "./apps";
import { callTool, type ToolImpl } from "./tools";

// Connects the open dashboard to the dev relay on the appOS dev server, so
// `appos push` uploads get installed here and MCP clients (Codex, the
// ChatGPT desktop app) can call the same tools the page offers over WebMCP.
// The relay exists only on the dev server; a production build never connects.

const BASE = "/__appos/relay";

export type RelayStatus = "off" | "connecting" | "connected";

interface PushEvent {
  id: string;
  slot: string;
}

interface CallEvent {
  id: string;
  name: string;
  args: unknown;
}

export function connectRelay(
  tools: Record<string, ToolImpl>,
  {
    onStatus,
    onInstalled,
  }: {
    onStatus?: (s: RelayStatus) => void;
    onInstalled?: (name: string, updated: boolean) => void;
  } = {},
): () => void {
  let closed = false;
  let source: EventSource | undefined;
  let token: string | undefined;

  const reply = (body: unknown) =>
    fetch(`${BASE}/reply?token=${encodeURIComponent(token!)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => {});

  const onPush = async (e: MessageEvent) => {
    const push = JSON.parse(e.data) as PushEvent;
    try {
      const res = await fetch(`${BASE}/bundles/${encodeURIComponent(push.id)}?token=${encodeURIComponent(token!)}`);
      if (!res.ok) throw new Error(`Relay: ${res.status}`);
      const bundle = await res.arrayBuffer();
      const { app, updated } = await installOrUpdate(bundle, { kind: "push", value: push.slot });
      onInstalled?.(app.name, updated);
      await reply({
        id: push.id,
        ok: true,
        result: { status: updated ? "updated" : "installed", appId: app.id, name: app.name },
      });
    } catch (error) {
      await reply({ id: push.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  const onCall = async (e: MessageEvent) => {
    const call = JSON.parse(e.data) as CallEvent;
    const out = await callTool(tools, call.name, call.args);
    await reply({ id: call.id, ...out });
  };

  // Production builds have no relay: don't ask for a token at all.
  if (!import.meta.env.DEV) {
    onStatus?.("off");
    return () => {};
  }

  (async () => {
    onStatus?.("connecting");
    const res = await fetch(`${BASE}/token`).catch(() => undefined);
    if (!res?.ok || closed) {
      onStatus?.("off");
      return;
    }
    token = ((await res.json()) as { token: string }).token;
    if (closed) return;
    source = new EventSource(`${BASE}/events?token=${encodeURIComponent(token)}`);
    source.addEventListener("open", () => onStatus?.("connected"));
    source.addEventListener("error", () => onStatus?.("connecting"));
    source.addEventListener("push", (e) => void onPush(e as MessageEvent));
    source.addEventListener("call", (e) => void onCall(e as MessageEvent));
    // `appos dev` pushed a new build (installed by the newest tab): open
    // views of that app in this tab reload.
    source.addEventListener("changed", () => notifyAppsChanged());
  })();

  return () => {
    closed = true;
    source?.close();
  };
}
