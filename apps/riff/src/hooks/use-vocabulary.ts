import { useEffect, useState } from "react";
import { DEFAULT_VOCABULARY, VocabularySchema } from "@shared/protocol";

const KEY = "riff.vocabulary";

function load(): string[] {
  try {
    const parsed = VocabularySchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? "null"));
    return parsed.success ? parsed.data : DEFAULT_VOCABULARY;
  } catch {
    return DEFAULT_VOCABULARY;
  }
}

/** Words the transcriber listens for, kept on this device for every recording; `save` returns the list as stored. */
export function useVocabulary() {
  const [terms, setTerms] = useState<string[]>(load);
  // Saved in another recording's window: the next transcription and the dialog here start from that list.
  useEffect(() => {
    const changed = (event: StorageEvent) => (event.key === KEY || event.key === null) && setTerms(load());
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  const save = async (next: string[]) => {
    const parsed = VocabularySchema.safeParse([...new Set(next)]);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "That list can't be saved.");
    localStorage.setItem(KEY, JSON.stringify(parsed.data));
    setTerms(parsed.data);
    return parsed.data;
  };
  return { terms, save };
}
