import { useEffect, useState } from "react";
import { canWrite } from "@assistant-ui/appos";
import { DEFAULT_VOCABULARY, VocabularySchema } from "@shared/protocol";
import { openFile } from "@/engine/store";

const KEY = "riff.vocabulary";

/** The list this browser keeps: a copy only (Safari wipes it at every quit), which a new recording starts from. */
function load(): string[] {
  try {
    const parsed = VocabularySchema.safeParse(JSON.parse(localStorage.getItem(KEY) ?? "null"));
    return parsed.success ? parsed.data : DEFAULT_VOCABULARY;
  } catch {
    return DEFAULT_VOCABULARY;
  }
}

const keep = (terms: string[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(terms));
  } catch {
    // Only a copy.
  }
};

/**
 * Words the transcriber listens for. A recording on a host keeps its own list in its file; one without a list yet
 * takes the one this browser last used (what older builds kept here moves in that way). A recording on this device
 * (signed out) uses this browser's list. `save` returns the list as stored.
 */
export function useVocabulary() {
  const [terms, setTerms] = useState<string[]>(load);
  useEffect(() => {
    let live = true;
    void openFile()
      .then(async ({ worker }) => {
        if (!worker) return;
        const own = VocabularySchema.safeParse(await worker.call("vocabulary"));
        if (own.success) {
          keep(own.data);
          if (live) setTerms(own.data);
        } else if (canWrite(worker.roles)) await worker.call("setVocabulary", load());
      })
      .catch((e: unknown) => console.error("[riff] couldn't read the recording's words:", e));
    // Saved in another recording's window: the dialog here starts from that list.
    const changed = (event: StorageEvent) => (event.key === KEY || event.key === null) && void openFile().then(({ worker }) => !worker && live && setTerms(load()));
    addEventListener("storage", changed);
    return () => {
      live = false;
      removeEventListener("storage", changed);
    };
  }, []);
  const save = async (next: string[]) => {
    const parsed = VocabularySchema.safeParse([...new Set(next)]);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "That list can't be saved.");
    const { worker } = await openFile();
    if (worker) await worker.call("setVocabulary", parsed.data);
    keep(parsed.data);
    setTerms(parsed.data);
    return parsed.data;
  };
  return { terms, save };
}
