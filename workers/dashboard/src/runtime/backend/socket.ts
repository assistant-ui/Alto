import { CloudError } from "../../platform/cloud/request";
import { parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { SCREEN_ONLY } from "../../../../../packages/protocol/src/screen-calls";
import { ROLE_CAP_PARAM } from "../../../../../packages/protocol/src/cloud-headers";
import { ensureUploaded } from "../../apps/install/cloud-bundles";
import { buildOf, uploadOf } from "./app";
import { backendUrl, pathOf, checkSignedIn, token, signed } from "./cloud";
import { liveWorkerOf } from "./access";
import type { BackendFrame } from "./port";

export type SocketMessage =
  | { op: "ws"; id: number; path: string; protocols: string[] }
  | { op: "ws-send"; id: number; data: string | ArrayBuffer }
  | { op: "ws-close"; id: number; code?: number; reason?: string };

/** @deprecated Relay for @assistant-ui/appos 0.0.34 and older until Jan 14, 2027. New clients connect directly. */
export function socketRelay(frame: BackendFrame, aborts: Map<number, AbortController>, send: (m: unknown) => void) {
  const { current, cap, onAccess } = frame;
  const sockets = new Map<number, WebSocket>();

  async function doSocket(m: Extract<SocketMessage, { op: "ws" }>) {
    const url = backendUrl(m.path);
    const path = url ? pathOf(url) : "";
    // A dial the app closes (or the frame leaving) aborts: its awaits cross tasks, and no socket is made after them.
    const abort = new AbortController();
    aborts.set(m.id, abort);
    try {
      if (frame.screen) throw new CloudError("screen-call", SCREEN_ONLY);
      if (!url) throw new CloudError("bad-path", "Not a backend path.");
      const liveWorker = /^\/actor\/([^/?]+)/.exec(path);
      if (liveWorker && parseLiveWorkerId(liveWorker[1])?.host !== "cloud") {
        throw new CloudError("unsupported", "Live connections reach only live files in the cloud for now.");
      }
      const app = await current();
      await checkSignedIn();
      const [, hash] = await Promise.all([
        token(app.did),
        buildOf(app),
        ensureUploaded(app.did, uploadOf(app)),
      ]);
      // The proof names the dial as an https request (its htu), so it is signed for the URL as it is here.
      const dialed = new URL(url);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("alto_v", encodeURIComponent(app.version ?? "0"));
      if (app.build !== undefined) url.searchParams.set("alto_b", String(app.build));
      url.searchParams.set("alto_h", hash);
      if (cap) url.searchParams.set(ROLE_CAP_PARAM, cap);
      const own = (Array.isArray(m.protocols) ? m.protocols : []).filter(
        (p) => typeof p === "string" && /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(p) && !p.startsWith("alto"),
      );
      // Signed last, after the upload: a proof lives a minute, and a big bundle on a slow link takes longer.
      const { bearer, proof } = await signed(app.did, "GET", dialed);
      if (abort.signal.aborted) return send({ op: "ws-close", id: m.id, code: 1000, reason: "", clean: true });
      const ws = new WebSocket(url, ["alto", `alto.bearer.${bearer}`, `alto.dpop.${proof}`, ...own]);
      ws.binaryType = "arraybuffer";
      sockets.set(m.id, ws);
      ws.onopen = () => {
        const liveWorker = liveWorkerOf(path);
        onAccess?.({ state: "ok", ...(liveWorker && { liveWorker }) });
        send({ op: "ws-open", id: m.id, protocol: ws.protocol === "alto" ? "" : ws.protocol });
      };
      ws.onmessage = (e) => send({ op: "ws-message", id: m.id, data: e.data });
      ws.onclose = (e) => {
        sockets.delete(m.id);
        send({ op: "ws-close", id: m.id, code: e.code, reason: e.reason, clean: e.wasClean });
      };
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const liveWorker = liveWorkerOf(path);
      if (code === "signed-out" || code === "unreachable") onAccess?.({ state: code, ...(liveWorker && { liveWorker }) });
      send({ op: "error", id: m.id, code: code ?? "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(m.id);
    }
  }

  function handle(m: SocketMessage) {
    switch (m.op) {
      case "ws":
        void doSocket(m);
        break;
      case "ws-send": {
        const ws = sockets.get(m.id);
        if (ws?.readyState === WebSocket.OPEN && (typeof m.data === "string" || m.data instanceof ArrayBuffer)) ws.send(m.data);
        break;
      }
      case "ws-close":
        if (!sockets.has(m.id)) aborts.get(m.id)?.abort();
        try {
          sockets.get(m.id)?.close(typeof m.code === "number" ? m.code : undefined, typeof m.reason === "string" ? m.reason : undefined);
        } catch {
          sockets.get(m.id)?.close();
        }
        break;
    }
  }

  return {
    handle,
    close() {
      for (const ws of sockets.values()) ws.close();
      sockets.clear();
    },
  };
}
