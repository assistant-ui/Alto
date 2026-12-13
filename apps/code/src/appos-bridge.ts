// appOS's AI for a workbench this page starts in a frame (the runner's Extension Development Host, devhost.ts). That
// frame's appos-client would post to this page rather than the shell, so this page makes its calls: the frame's
// language model (language-model.ts) sends each over a MessagePort this page hands it, and the call's stream parts come
// back on it. One port carries any number of calls, by id. The port goes from page to page and never into an extension
// host.
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { CloudError } from "@assistant-ui/appos";
import type { CallOptions } from "./chat-request";
import { type Call, shellCall } from "./language-model";

export type BridgeRequest = { type: "chat"; id: number; options: CallOptions; model?: string } | { type: "cancel"; id: number };
export interface BridgeError {
  code: string;
  message: string;
}
export type BridgeReply = { id: number; part: LanguageModelV4StreamPart } | { id: number; done: true } | { id: number; error: BridgeError };

const bridgeError = (error: unknown): BridgeError =>
  error instanceof CloudError ? { code: error.code, message: error.message } : { code: "error", message: error instanceof Error ? error.message : String(error) };

/** Answers the requests that come in on `port` with appOS AI calls (shellCall), until the port closes. */
export function serveAppOSBridge(port: MessagePort): () => void {
  const calls = new Map<number, AbortController>();
  const reply = (message: BridgeReply) => port.postMessage(message);
  port.onmessage = async ({ data }: MessageEvent<BridgeRequest>) => {
    if (data.type === "cancel") return void calls.get(data.id)?.abort();
    const controller = new AbortController();
    calls.set(data.id, controller);
    try {
      for await (const part of shellCall(data.options, controller.signal, data.model)) reply({ id: data.id, part });
      reply({ id: data.id, done: true });
    } catch (error) {
      console.warn("[code] AI call failed", error);
      reply({ id: data.id, error: bridgeError(error) });
    } finally {
      calls.delete(data.id);
    }
  };
  // Stops serving: every call still running is aborted, so nobody's AI is spent for a frame that went away.
  return () => {
    for (const c of calls.values()) c.abort();
    calls.clear();
    port.close();
  };
}

/** A new port to appOS's AI, served by this page, for a workbench it starts in a frame, and how to stop serving it. */
export function createAppOSBridgePort(): { port: MessagePort; stop: () => void } {
  const { port1, port2 } = new MessageChannel();
  return { port: port2, stop: serveAppOSBridge(port1) };
}

/** appOS's AI over a port the page around this frame serves (serveAppOSBridge). */
export function bridgeCall(port: MessagePort): Call {
  const calls = new Map<number, (reply: BridgeReply) => void>();
  let lastId = 0;
  port.onmessage = ({ data }: MessageEvent<BridgeReply>) => calls.get(data.id)?.(data);
  return async function* (options, signal, model) {
    if (signal.aborted) return;
    const id = ++lastId;
    const queue: BridgeReply[] = [];
    let wake: (() => void) | undefined;
    let finished = false;
    calls.set(id, (reply) => {
      queue.push(reply);
      wake?.();
    });
    const cancel = () => port.postMessage({ type: "cancel", id } satisfies BridgeRequest);
    signal.addEventListener("abort", cancel, { once: true });
    port.postMessage({ type: "chat", id, options, model } satisfies BridgeRequest);
    try {
      for (;;) {
        while (!queue.length) await new Promise<void>((resolve) => (wake = resolve));
        const reply = queue.shift()!;
        if ("part" in reply) yield reply.part;
        else {
          finished = true;
          if ("done" in reply) return;
          throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
        }
      }
    } finally {
      calls.delete(id);
      signal.removeEventListener("abort", cancel);
      // Left early (a reply the workbench couldn't take): the page ends the call.
      if (!finished) cancel();
    }
  };
}
