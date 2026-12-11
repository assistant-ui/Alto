// @vitest-environment happy-dom
// Tracelake's session page (apps/tracelake/src/viewer.tsx) on a LiveWorker that serves a Claude Code session with two
// sub-agents: it draws from the session's own log, then again once the sub-agents' logs come. Leaving the page before
// they come aborts their downloads and converts nothing more, even when one answers anyway (h_m0bKNIr8dpE9).
import { zstdCompressSync } from "node:zlib";
import { converters } from "atif";
import type { LiveWorker } from "@assistant-ui/appos";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Part, Session } from "../../apps/tracelake/backend/src/store";
import { SessionPage } from "../../apps/tracelake/src/viewer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const S = "11111111-2222-3333-4444-555555555555";
const P = "-Users-test-proj";
const T = (s: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, s)).toISOString();
const jsonl = (lines: unknown[]) => `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;
const at = (uuid: string, parentUuid: string | null, s: number) => ({ uuid, parentUuid, timestamp: T(s), sessionId: S, cwd: "/Users/test/proj", version: "2.0.0" });
const usage = { input_tokens: 10, output_tokens: 5 };
const subAgent = (id: string) =>
  jsonl([
    { type: "user", ...at(`${id}-u`, null, 3), isSidechain: true, agentId: id, message: { role: "user", content: "Look around" } },
    { type: "assistant", ...at(`${id}-a`, `${id}-u`, 4), isSidechain: true, agentId: id, message: { id: `${id}-m`, role: "assistant", model: "claude-test-1", content: [{ type: "text", text: "Found it." }], usage, stop_reason: "end_turn" } },
  ]);

const FILES = new Map([
  [
    `${P}/${S}.jsonl`,
    jsonl([
      { type: "user", ...at("u1", null, 0), message: { role: "user", content: "Fix the bug" } },
      { type: "assistant", ...at("a1", "u1", 1), message: { id: "m1", role: "assistant", model: "claude-test-1", content: [{ type: "text", text: "Fixed." }], usage, stop_reason: "end_turn" } },
    ]),
  ],
  [`${P}/${S}/subagents/agent-one.jsonl`, subAgent("one")],
  [`${P}/${S}/subagents/agent-two.jsonl`, subAgent("two")],
]);
const PARTS: Part[] = [...FILES].map(([path, text], i) => ({ key: `k${i}`, path, size: text.length, stored: text.length }));
const SESSION = { machine: "laptop", agent: "claude-code", session: S, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, files: PARTS.length, bytes: 0 } as Session;

/** A raw file's download the test holds: answered when the test says, or failed when its signal aborts. */
interface Held {
  path: string;
  signal?: AbortSignal | null;
  answer: () => void;
}

/** A LiveWorker serving the session: its sub-agents' logs held until the test answers them, the rest at once. With
 * `deaf`, a held download ignores its signal, as one whose bytes were already on their way. */
function serve({ deaf = false } = {}) {
  const held: Held[] = [];
  const fetch = async (path: string, init: RequestInit = {}) => {
    init.signal?.throwIfAborted();
    if (path.startsWith("/api/session?")) return Response.json({ files: PARTS });
    const part = PARTS.find((p) => path === `/api/raw/${p.key}`)!;
    const bytes = new Uint8Array(zstdCompressSync(Buffer.from(FILES.get(part.path)!)));
    if (!part.path.includes("/subagents/")) return new Response(bytes);
    // A held answer's body is read in microtasks alone, so draining them (a macrotask) shows all that follows it.
    const answered = { ok: true, status: 200, arrayBuffer: async () => bytes.buffer } as Response;
    return new Promise<Response>((resolve, reject) => {
      held.push({ path: part.path, signal: init.signal, answer: () => resolve(answered) });
      if (!deaf) init.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    });
  };
  return { worker: { fetch } as unknown as LiveWorker, held };
}

let root: Root | undefined;
let host: HTMLElement;

async function open(worker: LiveWorker) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<SessionPage worker={worker} session={SESSION} />));
}

async function leave() {
  await act(async () => root!.unmount());
  root = undefined;
}

const drain = () => new Promise((r) => setImmediate(r));
const settle = (text: string) => vi.waitFor(() => expect(host.textContent).toContain(text), { timeout: 3000 });

afterEach(async () => {
  if (root) await leave();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("Tracelake's session page", () => {
  it("draws from the session's own log, then again with its sub-agents once their logs come", async () => {
    const convert = vi.spyOn(converters["claude-code"]!, "convert");
    const { worker, held } = serve();
    await open(worker);
    await settle("Reading 2 sub-agents' logs…");
    expect(convert).toHaveBeenCalledTimes(1);
    expect(held.map((h) => h.path).sort()).toEqual([`${P}/${S}/subagents/agent-one.jsonl`, `${P}/${S}/subagents/agent-two.jsonl`]);
    await act(async () => {
      held.forEach((h) => h.answer());
      await drain();
    });
    expect(convert).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain("sub-agents' logs");
  });

  it("aborts the sub-agents' downloads when you leave before they come", async () => {
    const { worker, held } = serve();
    await open(worker);
    await settle("Reading 2 sub-agents' logs…");
    expect(held).toHaveLength(2);
    expect(held.every((h) => h.signal && !h.signal.aborted)).toBe(true);
    await leave();
    expect(held.every((h) => h.signal?.aborted)).toBe(true);
  });

  it("converts nothing more once you've left, even when a sub-agent's log comes anyway", async () => {
    const convert = vi.spyOn(converters["claude-code"]!, "convert");
    const { worker, held } = serve({ deaf: true });
    await open(worker);
    await settle("Reading 2 sub-agents' logs…");
    expect(convert).toHaveBeenCalledTimes(1);
    await leave();
    held.forEach((h) => h.answer());
    await drain();
    expect(convert).toHaveBeenCalledTimes(1);
  });
});
