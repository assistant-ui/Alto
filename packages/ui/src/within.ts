// Work a page can't foresee the length of (Markdown somebody else wrote, say), done in a worker that is stopped when it
// takes too long: the page goes on meanwhile. The worker is a file of the app's bundle, as an app page's policy asks:
//
//   within<Tree>(() => new Worker(new URL("./x-worker.ts", import.meta.url), { type: "module" }), text, (tree) => …)
//   x-worker.ts:  answers((text: string) => parse(text));

const WITHIN_MS = 2000;
/** Its file may have to come over a slow connection. One that never does gives its place to the next. */
const START_MS = 10_000;
/** A page of many long texts has this many read at once; the others wait their turn. */
const AT_ONCE = 4;
let running = 0;
const waiting: (() => void)[] = [];

/**
 * Hands `ask` to the worker `start` makes, and `done` what it answers: undefined when it fails, or isn't done in time (2 s, and
 * 10 for its file to come). `started`: whether the worker ever ran. Returns what stops it, which an effect can return:
 * `done` isn't called after that.
 */
export function within<Answer>(start: () => Worker, ask: unknown, done: (answer: Answer | undefined, started: boolean) => void): () => void {
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  let state: "waiting" | "running" | "over" = "waiting";
  const stop = () => {
    if (state === "waiting") waiting.splice(waiting.indexOf(begin), 1);
    if (state === "running") {
      clearTimeout(timer);
      worker?.terminate();
      running--;
      waiting.shift()?.();
    }
    state = "over";
  };
  const end = (answer?: Answer) => {
    if (state === "over") return;
    stop();
    done(answer, started);
  };
  function begin() {
    state = "running";
    running++;
    try {
      worker = start();
    } catch {
      return queueMicrotask(end);
    }
    timer = setTimeout(end, START_MS);
    worker.onerror = (e) => {
      e.preventDefault();
      end();
    };
    worker.onmessage = () => {
      started = true;
      worker!.onmessage = (e: MessageEvent<{ answer?: Answer }>) => end(e.data.answer);
      worker!.postMessage(ask);
      clearTimeout(timer);
      timer = setTimeout(end, WITHIN_MS);
    };
  }
  if (running < AT_ONCE) begin();
  else waiting.push(begin);
  return stop;
}

/** The worker's side: `work` makes the answer. */
export function answers<Ask>(work: (ask: Ask) => unknown): void {
  onmessage = (e: MessageEvent<Ask>) => {
    let answer: unknown;
    try {
      answer = work(e.data);
    } catch {
      // It has none, then.
    }
    postMessage({ answer });
  };
  postMessage("started");
}
