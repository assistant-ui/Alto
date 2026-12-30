import { type AskHosts, type FromHosts } from "../experimental-hosts.ts";
import { type AssistantLine } from "../experimental-assistant.ts";
import { NO_CHECKED_PARENT, parentOrigin } from "./parent-origin.ts";
import { CloudError } from "./cloud-error.ts";
import { fromShell } from "./shell-ask.ts";
import { postToShell } from "../../../protocol/src/shell-requests.ts";

// --- Shell capabilities: permissions, AI, voice (workers/dashboard/src/runtime/capabilities)
//
// The app asks for a capability type; the shell picks the provider the user
// set up (their own key, a device model, later a gateway), holds the keys
// and the microphone, and asks the user once per app.

/**
 * "clipboard" is reading the clipboard, for an app whose manifest declares "clipboard-read" (alto.permissions): once
 * granted, the app's frame may read it from its next launch, which alto.restart() brings on.
 */
export type Capability = "ai" | "microphone" | "github" | "atproto" | "clipboard" | "local-network";
export type PermissionState = "granted" | "denied" | "prompt";

/** @internal One ask of alto.experimental.hosts: `line` names it on the messages both ways. */
export const hostsLine: AskHosts = (hear) => {
  const type = "alto:experimental-hosts";
  const line = crypto.randomUUID();
  const origin = parentOrigin();
  const sure = window.parent !== window && origin !== NO_CHECKED_PARENT;
  const onMessage = (e: MessageEvent) => {
    if (fromShell(e, origin) && e.data?.type === type && e.data.line === line) hear(e.data as FromHosts);
  };
  const stop = () => removeEventListener("message", onMessage);
  if (sure) addEventListener("message", onMessage);
  else queueMicrotask(() => hear({ closed: { code: "no-shell", message: "Open this app from Alto." }, ended: true }));
  return {
    say: (m) => {
      if (sure) postToShell({ type, line, ...m }, origin ?? "*");
    },
    stop,
  };
};

/** alto.experimental.assistant's messages, both ways. */
export const assistantLine: AssistantLine = {
  say(m) {
    const origin = parentOrigin();
    if (window.parent === window || origin === NO_CHECKED_PARENT) return;
    postToShell({ type: "alto:experimental-assistant", ...m }, origin ?? "*");
  },
  hear: (fn) => addEventListener("message", (e: MessageEvent) => void (fromShell(e) && e.data?.type === "alto:experimental-assistant" && fn(e.data))),
};

/** A port to the shell for one AI call or voice session. */
function shellPort(type: string): MessagePort {
  if (window.parent === window) throw new CloudError("no-shell", "Open this app from Alto.");
  const ch = new MessageChannel();
  postToShell({ type }, parentOrigin() ?? "*", [ch.port2]);
  ch.port1.start();
  return ch.port1;
}

function postPlain(port: MessagePort, msg: unknown) {
  try {
    port.postMessage(msg);
  } catch {
    // Functions or class instances in the options: send their JSON form.
    port.postMessage(JSON.parse(JSON.stringify(msg)));
  }
}

export const capError = (e: { code?: string; message?: string }) => new CloudError(e.code ?? "error", e.message ?? "The call failed.");

export type StreamPart = { type: string; [k: string]: unknown };

/**
 * One AI call to the shell (the "alto:ai" port): AI SDK LanguageModelV4
 * call options in (prompt, tools, maxOutputTokens…; no headers or signal),
 * its stream parts out. `model` is a hint: the provider the user set up
 * decides. Errors with code "not-configured" mean no AI is set up; offer
 * alto.openSettings().
 */
export function aiCall(options: Record<string, unknown>, model?: string, signal?: AbortSignal): ReadableStream<StreamPart> {
  const port = shellPort("alto:ai");
  let ended = false;
  const stop = () => {
    if (ended) return;
    ended = true;
    signal?.removeEventListener("abort", onAbort);
    postPlain(port, { op: "abort" });
    port.close();
  };
  let onAbort = () => {};
  return new ReadableStream<StreamPart>({
    start(controller) {
      // An abort ends the stream with the signal's reason, so a reader that doesn't cancel itself isn't left waiting.
      onAbort = () => {
        if (ended) return;
        stop();
        controller.error(signal?.reason);
      };
      if (signal?.aborted) {
        ended = true;
        port.close();
        controller.error(signal.reason);
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      const finish = () => {
        ended = true;
        signal?.removeEventListener("abort", onAbort);
        port.close();
      };
      port.onmessage = (e: MessageEvent) => {
        if (ended) return;
        const d = e.data as { part?: StreamPart; done?: boolean; error?: { code?: string; message?: string } };
        if (d.part) {
          const p = d.part;
          controller.enqueue(p.type === "error" ? { type: "error", error: capError(p.error as { code?: string; message?: string }) } : p);
        } else if (d.done) {
          finish();
          controller.close();
        } else if (d.error) {
          finish();
          controller.error(capError(d.error));
        }
      };
      postPlain(port, { op: "stream", model, options });
    },
    cancel: stop,
  });
}


export type VoiceEvent =
  | { event: "listening"; provider: string; onDevice: boolean; downloading?: boolean }
  | { event: "level"; level: number }
  | { event: "partial"; text: string; start: number }
  | { event: "final"; text: string; start: number; end: number; speaker?: number }
  | { event: "error"; code: string; message: string }
  | { event: "end" };

/**
 * Live transcription. The shell holds the mic and the provider; the app gets
 * text. Times are seconds since listening started. Ends with an "end" event
 * (after an "error" one when it failed).
 */
export function transcribe(
  options: { language?: string; keyterms?: string[] },
  onEvent: (e: VoiceEvent) => void,
): { stop(): void; ended: Promise<void> } {
  let port: MessagePort;
  try {
    port = shellPort("alto:voice");
  } catch (e) {
    const err = e as CloudError;
    queueMicrotask(() => {
      onEvent({ event: "error", code: err.code, message: err.message });
      onEvent({ event: "end" });
    });
    return { stop() {}, ended: Promise.resolve() };
  }
  const ended = new Promise<void>((resolve) => {
    port.onmessage = (e: MessageEvent) => {
      const ev = e.data as VoiceEvent;
      onEvent(ev);
      if (ev.event === "end") {
        port.close();
        resolve();
      }
    };
  });
  postPlain(port, { op: "start", options });
  return { stop: () => postPlain(port, { op: "stop" }), ended };
}
