// Says once per file and visit that its page dialed DIALS times in a row and never got the file's state, so a file that
// doesn't open on a slow line, say, is seen. A dial the host refused isn't one of them: it said why, and the page shows it.
// Nor is one while the browser is offline or the page isn't looked at.
import { hiddenByBrowser } from "../page/hidden-by-browser.ts";
import { reportError } from "../page/report-error.ts";

const DIALS = 3;
/** Statewire gives no dial up sooner than this: one it cancels before was cancelled for another reason. */
const GIVEN_UP_MS = 5_000;
/** By file, how its dials ended since the page was last away; null once it had its state or the report is out. */
const files = new Map<string, string[] | null>();
/** Counts up when the page goes away or offline: a dial from before says nothing. */
let away = 0;
if (typeof document !== "undefined") {
  const left = () => {
    away++;
    for (const [file, ended] of files) if (ended) files.delete(file);
  };
  addEventListener("pagehide", left);
  addEventListener("offline", left);
  document.addEventListener("visibilitychange", () => hiddenByBrowser() && left());
}

/** What a transport for `worker` tells of its dials. */
export function firstState(worker: { readonly id: string }) {
  let dial: { file: string; at: number; away: number; signal: AbortSignal | null | undefined; over: "ws" | "http"; bytes?: number } | undefined;
  const failed = () => {
    if (!dial) return;
    const { file, at, signal, over, bytes } = dial;
    const ms = Math.round(performance.now() - at);
    const counts = dial.away === away && !(signal?.aborted && ms < GIVEN_UP_MS);
    dial = undefined;
    const before = files.get(file);
    if (!counts || before === null) return;
    const ended = [...(before ?? []), `${over} ${ms} ms, ${bytes ?? "no"} bytes announced`];
    files.set(file, ended.length < DIALS ? ended : null);
    if (ended.length >= DIALS) reportError("stream-no-state", ended.join("; "));
  };
  return {
    /** Statewire dials. Where the one before had no end of its own (it tries a second time at once, and says nothing), it ends here. */
    dial(signal?: AbortSignal | null) {
      failed();
      if (files.get(worker.id) !== null && globalThis.navigator?.onLine !== false && !hiddenByBrowser()) dial = { file: worker.id, at: performance.now(), away, signal, over: "ws" };
    },
    /** This one goes over HTTP. */
    http() {
      if (dial) dial.over = "http";
    },
    announced(bytes: number) {
      if (dial) dial.bytes = bytes;
    },
    /** The host answered, and not with the state. */
    refused() {
      dial = undefined;
      if (files.get(worker.id)) files.delete(worker.id);
    },
    /** Statewire's word on the connection. */
    change(status: string) {
      if (status === "connected") {
        dial = undefined;
        files.set(worker.id, null);
      } else if (status === "retrying" || status === "stopped") failed();
    },
  };
}

export type FirstState = ReturnType<typeof firstState>;
