import { useRef, useState } from "react";
import { errorText, isRefused } from "../text/error-text";

/** The words the file refused. Each keystroke sends the whole block again. */
export function useRefusedWords() {
  const kept = useRef(new Map<string, string>());
  const [refused, setRefused] = useState<{ why: string; text: string }>();

  function add(error: unknown, words: Record<string, string>) {
    if (!isRefused(error)) return;
    const entries = Object.entries(words).filter(([, text]) => text.trim());
    if (!entries.length) return;
    for (const [key, text] of entries) kept.current.set(key, text);
    setRefused({ why: errorText(error), text: [...kept.current.values()].join("\n") });
  }

  function dismiss() {
    kept.current.clear();
    setRefused(undefined);
  }

  return { refused, add, dismiss };
}
