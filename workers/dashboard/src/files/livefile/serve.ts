// The shell's side of a live file (protocol.ts): the dashboard page holds the
// WebSocket to the cloud, with the link's key, and relays the file's messages
// to the app's frame over a MessagePort. The frame gets the file's link to
// share (without the key if it is read-only), but syncing needs nothing from
// it. The socket reconnects by itself; every new connection starts with a
// welcome that carries the file as it is, so the SDK can resend a write that
// was lost.
import { CloudError } from "../../platform/cloud/request";
import { FILE_KEY_PROTOCOL, FILE_PROTOCOL, MAX_FILE_BYTES, WATCH, byteLength, type FileMessage } from "./protocol";
import { liveFileInfo } from "./cloud";

/** `readOnly`: the frame hears the file and changes nothing: what it writes stops here, and is never sent. */
export function serveLiveFile(port: MessagePort, file: { id: string; key: string }, readOnly: boolean): () => void {
  let ws: WebSocket | undefined;
  let closed = false;
  let delay = 500;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let told = false;
  const toFrame = (m: FileMessage) => port.postMessage(m);

  const open = () => {
    if (closed) return;
    const url = `${location.origin.replace(/^http/, "ws")}/api/cloud/files/${file.id}/connect${readOnly ? `?${WATCH}` : ""}`;
    const sock = new WebSocket(url, [FILE_PROTOCOL, FILE_KEY_PROTOCOL + file.key]);
    ws = sock;
    let opened = false;
    sock.onopen = () => {
      opened = true;
      told = false;
      delay = 500;
    };
    sock.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      try {
        toFrame(JSON.parse(e.data) as FileMessage);
      } catch {
        /* not JSON */
      }
    };
    const gone = () => toFrame({ t: "error", code: "gone", message: "This file no longer exists." });
    const again = () => {
      retry = setTimeout(open, delay);
      delay = Math.min(delay * 2, 30_000);
    };
    sock.onclose = (e) => {
      if (ws === sock) ws = undefined;
      if (closed) return;
      if (e.code === 4000) return gone();
      if (opened) return again();
      // Refused or offline: a WebSocket can't see which. The file's own route can, after every dial that fails before
      // opening: one it doesn't know (deleted, say after 90 days unopened, or a wrong key) answers not-found, and
      // dialling stops. Offline: say so once, keep trying.
      liveFileInfo(file.id, file.key).then(
        () => true,
        (err) => !(err instanceof CloudError && err.code === "not-found"),
      ).then((reachable) => {
        if (closed) return;
        if (!reachable) return gone();
        if (!told) toFrame({ t: "error", code: "offline", message: "Can't reach this file right now. Retrying…" });
        told = true;
        again();
      });
    };
  };

  port.onmessage = (e: MessageEvent) => {
    const m = e.data as { t?: string; data?: unknown; over?: unknown } | null;
    if (m?.t === "put" && readOnly) {
      // Let go quietly, as a shown file's set-title is (sandbox.ts): no press reaches the page, so this is an app's own
      // tidying (Canvas writes back what it merged). A refusal would have it say its changes aren't saved, and a write
      // left unanswered would keep the SDK from showing what others write.
      toFrame({ t: "ack", rev: 0, at: Date.now() });
    } else if (m?.t === "put" && typeof m.data === "string" && byteLength(m.data) > MAX_FILE_BYTES) {
      // The cloud would refuse it the same way: answered here, before it is sent.
      toFrame({ t: "error", code: "too-big", message: `Files are capped at ${MAX_FILE_BYTES / 1024} KB.` });
    } else if (m?.t === "put" && typeof m.data === "string" && ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: "put", data: m.data, over: m.over }));
    } else if (m?.t === "close") {
      dispose();
    }
  };
  port.start();
  open();

  function dispose() {
    closed = true;
    clearTimeout(retry);
    ws?.close(1000, "closed");
    port.close();
  }
  return dispose;
}
