// The shell's end of an app's port (@alto-os/sdk). An app's own data never comes here: backend.fetch's data
// calls and backend.connect go straight from the app's origin to the host they reach, with the app's own token
// (DBAT: @alto-os/sdk's ownCall, and the dashboard worker on the cloud's side). What the port carries:
//
//   - Alto's controls (controlCall): /actors and /trash, a file's _info, _members, _profiles,
//     _upgrade, _invite and _join, and what only the shell does (shellOnlyCall). They go to
//     /api/cloud/app/v1/<path> on this origin with the app's token and its running build, which the shell adds
//     itself, or to the host a file is on (the LiveWorker router, which also picks a
//     new file's host). The frame never sees that token.
//   - "seen": what one of the app's own calls answered (its status, the role it says, an AI call refused), for the
//     shell's notices; an AI refusal is checked with the cloud (aiRefusedSince), never taken on the app's word.
//   - Data calls too on a host whose own page is the shell (the SDK's shellIsHome).
//
// The direct calls get only the build they name from the shell (uploadedBuild, the SDK handler's alto:dbat-build).

import { AI_REFUSED_HEADER, AI_SINCE_HEADER } from "../../../../../packages/protocol/src/cloud-headers";
import type { ScreenFrame } from "../../../../../packages/protocol/src/screen-calls";
import type { BackendApp } from "./app";
import { CloudError } from "../../platform/cloud/request";
import { aiRefusedSince, type Access, accessOf, seen, type Seen } from "./access";
import { frameRequest, type FrameRequest } from "./requests";

type Message =
  | FrameRequest
  | { op: "abort"; id: number }
  | Seen;

export interface BackendFrame {
  /** An update may replace the bundle while the frame runs. */
  current(): Promise<BackendApp>;
  onAiRefused?(refused: string): void;
  onAccess?(access: Access): void;
  /** For the app's first read of its own file (liveWorkers.open): waits for the next try, and called with nothing, is over. */
  takeOpening?(path: string): ((again?: () => void) => void) | undefined;
  onShareCall?(liveWorker: string): void;
  /** The file's host refused a screen's call: the file runs another build than the screen (screenRefusal). */
  onBuildChanged?(): void;
  /** Embedded files run as a viewer at most. */
  cap?: "viewer";
  /** A copy of the app to try: it makes no file. */
  tried?: boolean;
  screen?: Promise<ScreenFrame>;
  /** A link's first press must precede creating a file or using a server with network access. */
  started(making: boolean): Promise<void>;
  /** Creates the frame's own file on its first change, if it began in the page. */
  begun?(): Promise<string | undefined>;
}

/**
 * The app's first read of its file, asked again after the pause `wait` keeps, for as long as nothing answers. The app's
 * own call stays open meanwhile: started again, the app could repeat a change it has made. What the file or its host
 * answers, an error too, is the app's. No other call is ever repeated.
 */
async function firstInfo(m: FrameRequest, frame: BackendFrame, signal: AbortSignal, wait: (again?: () => void) => void) {
  let waiting = false;
  const ask = async () => {
    const { path, res } = await frameRequest(m, frame, signal);
    if (!res.ok) {
      // Made here, so it has no address: nothing came back from the file's host.
      const unheard = !res.url && ["unreachable", "no-answer"].includes((await accessOf(res, path))?.state ?? "");
      return unheard ? undefined : { path, res };
    }
    // Its body can be cut short as well.
    const bytes = await res.arrayBuffer().catch(() => undefined);
    return bytes && { path, res: new Response(bytes, res) };
  };
  try {
    for (;;) {
      const answer = await ask().catch((e: unknown) => {
        if (!(e instanceof CloudError) || e.answered || e.lost) throw e;
      });
      signal.throwIfAborted();
      if (answer) return answer;
      waiting = true;
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
        wait(resolve);
      });
      signal.throwIfAborted();
    }
  } finally {
    if (waiting) wait();
  }
}

export function serveBackend(port: MessagePort, frame: BackendFrame): () => void {
  const { current, onAiRefused, onAccess } = frame;
  const aborts = new Map<number, AbortController>();
  const send = (m: unknown, transfer: Transferable[] = []) => port.postMessage(m, transfer);

  async function doFetch(m: FrameRequest) {
    const abort = new AbortController();
    aborts.set(m.id, abort);
    try {
      const { signal } = abort;
      const wait = m.method === "GET" && frame.takeOpening?.(m.path);
      const { path, res: answer } = await (wait ? firstInfo(m, frame, signal, wait) : frameRequest(m, frame, signal));
      if (signal.aborted) {
        void answer.body?.cancel().catch(() => {});
        return;
      }
      // Access checks clone error bodies. Stop both branches even when a host ignores cancellation.
      const res = !answer.ok && answer.body ? new Response(answer.body.pipeThrough(new TransformStream(), { signal }), answer) : answer;
      const refused = res.headers.get(AI_REFUSED_HEADER);
      const since = res.headers.get(AI_SINCE_HEADER);
      if (refused) onAiRefused?.(refused);
      const access = await accessOf(res, path);
      if (signal.aborted) {
        void res.body?.cancel().catch(() => {});
        return;
      }
      if (access) onAccess?.(access);
      // For the shell, not the app: the page hears its role through alto.onAccess.
      const headers = [...res.headers].filter(([k]) => !/^x-alto-(ai-|role$)/i.test(k));
      send({ op: "head", id: m.id, status: res.status, statusText: res.statusText, headers });
      if (res.body) {
        const chunks = new WritableStream<Uint8Array>({
          write: (data) => send({ op: "chunk", id: m.id, data }, [data.buffer]),
        });
        await res.body.pipeTo(chunks, { signal });
      }
      if (signal.aborted) return;
      send({ op: "end", id: m.id });
      // A streamed server response makes its model calls as it streams: once it ends, was one refused?
      if (onAiRefused && !refused && since && !res.headers.get("content-length")) {
        const app = await current();
        void aiRefusedSince(app.did, since).then((r) => r && onAiRefused(r));
      }
    } catch (e) {
      if (!abort.signal.aborted) send({ op: "error", id: m.id, code: e instanceof CloudError && e.code === "read-only" ? e.code : "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(m.id);
    }
  }

  port.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if (m && typeof m === "object" && m.op === "seen") return void seen(m, frame);
    if (!m || typeof m !== "object" || typeof m.id !== "number") return;
    switch (m.op) {
      case "fetch":
        void doFetch(m);
        break;
      case "abort":
        aborts.get(m.id)?.abort();
        aborts.delete(m.id);
        break;
    }
  };
  port.start();
  return () => {
    for (const a of aborts.values()) a.abort();
    aborts.clear();
    port.close();
  };
}
