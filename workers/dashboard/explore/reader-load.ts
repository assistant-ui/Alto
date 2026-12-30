// Shared with the shell's docs route so it can start both imports before rendering Explore.
// Leave chapter imports in doc-content so the rest of the shell need not know their URLs.
import { useEffect, useReducer } from "react";

export type Download<T> = { promise: Promise<T>; result?: { value: T } | { error: unknown } };

// The next article in the same chapter can read it on the first render, without a loading screen.
export function download<T>(promise: Promise<T>) {
  const item: Download<T> = { promise };
  void promise.then(
    (value) => {
      item.result = { value };
    },
    (error) => {
      item.result = { error };
    },
  );
  return item;
}

// Nested Suspense boundaries in the shell can delay a ready article by 300 ms.
// Wake the reader when the download finishes, unless it has moved on.
export function useDownload<T>(item: Download<T> | undefined) {
  const { promise, result } = item ?? {};
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!promise || result) return;
    let current = true;
    const ready = () => {
      if (current) redraw();
    };
    void promise.then(ready, ready);
    return () => {
      current = false;
    };
  }, [promise, result]);
  if (result && "error" in result) throw result.error;
  return result?.value;
}

let reader: ReturnType<typeof download<typeof import("./docs")>> | undefined;
export function loadReader() {
  if (!reader || (reader.result && "error" in reader.result)) reader = download(import("./docs"));
  return reader;
}
