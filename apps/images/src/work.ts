// The page's side of pixels-worker.ts: one worker, kept while the page is open, that does one thing after another. It is a
// file of the app's bundle, as an app page's policy asks.
import type { Cut, Points } from "../shared/picture";
import type { Pixels } from "./pixels";
import type { Answer, Ask } from "./pixels-worker";

type Done = Extract<Answer, { data: unknown }>;
const TOO_LONG = 60_000;

let worker: Worker | undefined;
let last = 0;
const asked = new Map<number, { done: (answer: Done) => void; fail: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

/** The worker stopped, or never came: whoever waits hears so, and the next one starts another. */
function over(why: string) {
  worker?.terminate();
  worker = undefined;
  for (const { fail, timer } of asked.values()) (clearTimeout(timer), fail(new Error(why)));
  asked.clear();
}
function started(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./pixels-worker.ts", import.meta.url), { type: "module" });
  worker.onerror = (e) => (e.preventDefault(), over("This picture was too much for the browser."));
  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    const one = asked.get(data.id);
    if (!one) return;
    asked.delete(data.id);
    clearTimeout(one.timer);
    if ("problem" in data) one.fail(new Error("This picture was too much for the browser."));
    else one.done(data);
  };
  return worker;
}
/** The pixels are handed over: they are gone here after that. */
export function work(pixels: Pixels, what: { cut: Cut } | { fill: { points: Points; size: number } }): Promise<Done> {
  return new Promise((done, fail) => {
    const id = ++last;
    asked.set(id, { done, fail, timer: setTimeout(() => over("That took too long, so it was stopped."), TOO_LONG) });
    started().postMessage({ id, pixels, ...what } satisfies Ask, [pixels.data.buffer]);
  });
}
