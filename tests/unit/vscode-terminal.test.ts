// The integrated terminal's relay (apps/vscode/src/terminal.ts): the extension's terminals over the extension's port to
// shells on the page, here over a real MessageChannel with shells that stand in for unkernel's ptys.
import type { PtyEnd } from "unkernel";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Shell, serveTerminals, terminalsOverPort } from "../../apps/vscode/src/terminal";

/** A shell whose output the test writes and whose keys, sizes and close it reads. */
function fakeShell() {
  let print!: ReadableStreamDefaultController<Uint8Array>;
  let finish!: (end: PtyEnd) => void;
  const typed: string[] = [];
  const sizes: [number, number][] = [];
  let closed = false;
  const shell: Shell = {
    output: new ReadableStream({ start: (c) => void (print = c) }),
    write: async (data) => void typed.push(String(data)),
    resize: (cols, rows) => void sizes.push([cols, rows]),
    close: async () => {
      closed = true;
      print.close();
      finish({ type: "closed" });
    },
    ended: new Promise((resolve) => (finish = resolve)),
  };
  return {
    shell,
    typed,
    sizes,
    closed: () => closed,
    print: (data: string | Uint8Array) => print.enqueue(typeof data === "string" ? new TextEncoder().encode(data) : data),
    end(end: PtyEnd) {
      print.close();
      finish(end);
    },
  };
}

let channel: MessageChannel;
let terminals: ReturnType<typeof terminalsOverPort>;

/** Serves `spawn` on the page's end, and opens terminals from the extension's. */
function serve(spawn: Parameters<typeof serveTerminals>[1]) {
  serveTerminals(channel.port1, spawn);
  const port = channel.port2;
  terminals = terminalsOverPort({
    onDidReceiveMessage: (listener) => {
      const handler = (e: MessageEvent) => listener(e.data);
      port.addEventListener("message", handler);
      port.start();
      return { dispose: () => port.removeEventListener("message", handler) };
    },
    postMessage: (message) => port.postMessage(message),
  });
}

/** A terminal's output and how it ended, as the Pseudoterminal hears them. */
function open(cols = 80, rows = 24) {
  const heard = { output: "", exit: undefined as number | undefined | "not yet" };
  heard.exit = "not yet";
  const terminal = terminals.open(cols, rows, { output: (data) => (heard.output += data), exit: (code) => (heard.exit = code) });
  return { terminal, heard };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

beforeEach(() => {
  channel = new MessageChannel();
});
afterEach(() => {
  terminals.dispose();
  channel.port1.close();
  channel.port2.close();
});

describe("the terminal over the extension's port", () => {
  it("relays the shell's output, keys, size and exit", async () => {
    const fake = fakeShell();
    const asked: { cols: number; rows: number }[] = [];
    serve(async (size, status) => {
      asked.push(size);
      status("Starting Linux…\r\n");
      return fake.shell;
    });
    const { terminal, heard } = open(100, 30);
    terminal.input("ls\r");
    terminal.resize(120, 40);
    await until(() => fake.typed.length === 1 && fake.sizes.length === 1);
    expect(asked).toEqual([{ cols: 100, rows: 30 }]);
    expect(fake.typed).toEqual(["ls\r"]);
    expect(fake.sizes).toEqual([[120, 40]]);
    fake.print("a.txt\r\n");
    // A character split between two reads arrives whole.
    const euro = new TextEncoder().encode("€");
    fake.print(euro.slice(0, 1));
    fake.print(euro.slice(1));
    fake.end({ type: "exit", code: 3 });
    await until(() => heard.exit !== "not yet");
    expect(heard.output).toBe("Starting Linux…\r\na.txt\r\n€");
    expect(heard.exit).toBe(3);
  });

  it("delivers keys typed while the shell starts, in order, once it's there", async () => {
    const fake = fakeShell();
    let started!: () => void;
    serve(() => new Promise((resolve) => (started = () => resolve(fake.shell))));
    const { terminal } = open();
    terminal.input("e");
    terminal.input("cho");
    await until(() => started !== undefined);
    started();
    await until(() => fake.typed.length === 2);
    expect(fake.typed.join("")).toBe("echo");
  });

  it("ends with no exit status when a signal ended the shell", async () => {
    const fake = fakeShell();
    serve(async () => fake.shell);
    const { heard } = open();
    await new Promise((r) => setTimeout(r, 10));
    fake.end({ type: "signal", signal: 9, coreDumped: false });
    await until(() => heard.exit !== "not yet");
    expect(heard.exit).toBeUndefined();
  });

  it("says why when the shell doesn't start, and leaves the terminal open", async () => {
    serve(async () => {
      throw new Error("no JSPI");
    });
    const { heard } = open();
    await until(() => heard.output.length > 0);
    expect(heard.output).toBe("\r\nLinux didn't start: no JSPI\r\n");
    expect(heard.exit).toBe("not yet");
  });

  it("hangs the shell up when the terminal closes, and keeps each terminal's shell apart", async () => {
    const shells = [fakeShell(), fakeShell()];
    let next = 0;
    serve(async () => shells[next++].shell);
    const first = open();
    const second = open();
    first.terminal.input("1");
    second.terminal.input("2");
    await until(() => shells.every((s) => s.typed.length === 1));
    expect(shells.map((s) => s.typed)).toEqual([["1"], ["2"]]);
    first.terminal.close();
    await until(() => shells[0].closed());
    expect(shells[1].closed()).toBe(false);
    shells[1].print("still here");
    await until(() => second.heard.output === "still here");
    expect(first.heard.output).toBe("");
  });
});
