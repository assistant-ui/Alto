// The integrated terminal (README, "VS Code"). Its shells run in Linux on the page (linux.ts), apart from the
// extension host, and the built-in extension's terminal profile (extension.ts) relays each terminal's keys, output,
// size and close over the extension's port, beside the store calls (store-bridge.ts). The guest sees the window's
// folder only, so any extension that took the port could reach nothing more through it than through the store calls.
import type { Pty } from "unkernel";
import type { Protocol } from "./store-bridge";

/** A shell on its own pty. */
export type Shell = Pick<Pty, "output" | "write" | "resize" | "close" | "ended">;
/** Starts a shell `cols` by `rows`, telling the person what takes a while through `status`. */
export type Spawn = (size: { cols: number; rows: number }, status: (text: string) => void) => Promise<Shell>;

type RequestBody = { op: "open"; cols: number; rows: number } | { op: "input"; data: string } | { op: "resize"; cols: number; rows: number } | { op: "close" };
type ReplyBody = { op: "output"; data: string } | { op: "exit"; code?: number };
export type TerminalRequest = { type: "terminal"; id: string } & RequestBody;
export type TerminalReply = { type: "terminal"; id: string } & ReplyBody;

/** Answers the terminals the extension opens on `port` (the page's end), each a shell from `spawn`. */
export function serveTerminals(port: MessagePort, spawn: Spawn): void {
  const shells = new Map<string, Promise<Shell | undefined>>();
  const post = (id: string, reply: ReplyBody) => port.postMessage({ type: "terminal", id, ...reply } satisfies TerminalReply);

  const open = async (id: string, cols: number, rows: number) => {
    let shell: Shell;
    try {
      shell = await spawn({ cols, rows }, (data) => post(id, { op: "output", data }));
    } catch (error) {
      // Left open, so the person can read why; closing it is theirs.
      post(id, { op: "output", data: `\r\nLinux didn't start: ${error instanceof Error ? error.message : String(error)}\r\n` });
      return undefined;
    }
    void (async () => {
      // Read to the end, or the guest blocks once the pty's window is full.
      const reader = shell.output.getReader();
      const decoder = new TextDecoder();
      for (let r = await reader.read(); !r.done; r = await reader.read()) post(id, { op: "output", data: decoder.decode(r.value, { stream: true }) });
      const end = await shell.ended.catch(() => undefined);
      shells.delete(id);
      post(id, { op: "exit", code: end?.type === "exit" ? end.code : undefined });
    })();
    return shell;
  };

  port.addEventListener("message", ({ data }: MessageEvent<TerminalRequest | { type?: unknown }>) => {
    if (data.type !== "terminal") return;
    const m = data as TerminalRequest;
    // Each terminal's messages act in the order they came, once its shell is there.
    const shell = shells.get(m.id);
    if (m.op === "open") shells.set(m.id, open(m.id, m.cols, m.rows));
    else if (m.op === "input") void shell?.then((s) => s?.write(m.data));
    else if (m.op === "resize") void shell?.then((s) => s?.resize(m.cols, m.rows));
    else {
      shells.delete(m.id);
      void shell?.then((s) => s?.close());
    }
  });
  port.start();
}

/** What a terminal hears from its shell. */
export interface TerminalEvents {
  output(data: string): void;
  /** The shell ended, with its exit status if it exited. */
  exit(code: number | undefined): void;
}

/** The extension's end: opens terminals whose shells run on the page, over `port`. */
export function terminalsOverPort(port: Protocol) {
  const terminals = new Map<string, TerminalEvents>();
  let lastId = 0;
  const subscription = port.onDidReceiveMessage((message) => {
    const reply = message as TerminalReply;
    const terminal = reply?.type === "terminal" ? terminals.get(reply.id) : undefined;
    if (!terminal) return;
    if (reply.op === "output") return terminal.output(reply.data);
    terminals.delete(reply.id);
    terminal.exit(reply.code);
  });
  const open = (cols: number, rows: number, events: TerminalEvents) => {
    // Strings, apart from the store calls' ids on the same port.
    const id = `terminal-${++lastId}`;
    const send = (request: RequestBody) => port.postMessage({ type: "terminal", id, ...request } satisfies TerminalRequest);
    terminals.set(id, events);
    send({ op: "open", cols, rows });
    return {
      input: (data: string) => send({ op: "input", data }),
      resize: (cols: number, rows: number) => send({ op: "resize", cols, rows }),
      close() {
        terminals.delete(id);
        send({ op: "close" });
      },
    };
  };
  return { open, dispose: () => subscription.dispose() };
}
