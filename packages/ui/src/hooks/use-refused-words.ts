import { useRef, useState } from "react";
import { carriedOut, errorText } from "../text/error-text";

/** What was written and refused, the latest text under each key, until dismissed. Not of a change that may be saved, or still goes. */
export function useRefusedWords() {
  const kept = useRef(new Map<string, string>());
  const [refused, setRefused] = useState<{ why: string; text: string }>();

  function add(error: unknown, words: Record<string, string>) {
    if (carriedOut(error) !== undefined) return;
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
