import { useEffect, useReducer } from "react";
import chapters from "virtual:doc-articles";

type Download<T> = { promise: Promise<T>; result?: { value: T } | { error: unknown } };

// The next article in the same chapter can read it on the first render, without a loading screen.
export function download<T>(promise: Promise<T>) {
  const item: Download<T> = { promise };
  void promise.then(
    (value) => { item.result = { value }; },
    (error) => { item.result = { error }; },
  );
  return item;
}

// Nested Suspense boundaries in the shell can delay a ready article by 300 ms.
// Wake the reader when the download finishes, unless it has moved on.
export function useDownload<T>({ promise, result }: Download<T>) {
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (result) return;
    let current = true;
    const ready = () => { if (current) redraw(); };
    void promise.then(ready, ready);
    return () => { current = false; };
  }, [promise, result]);
  if (result && "error" in result) throw result.error;
  return result?.value;
}

// Search and the reader share downloads. After a failure the reader keeps its error until
// the next attempt, but a new visit or a new search asks for the chapter again.
const loaded = new Map<string, Download<Record<string, string>>>();

export function readChapter(name: string) {
  let body = loaded.get(name);
  if (!body) {
    body = download(chapters[name]().then((m) => m.default));
    loaded.set(name, body);
    body.promise.catch(() => loaded.delete(name));
  }
  return body;
}

export const readChapters = () => Promise.allSettled(Object.keys(chapters).map((name) => readChapter(name).promise));
