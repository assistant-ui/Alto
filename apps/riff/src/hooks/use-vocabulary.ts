import { useEffect, useRef, useState } from "react";
import { canWrite } from "alto-ui/live";
import { DEFAULT_VOCABULARY, MAX_VOCABULARY_TERMS, VocabularySchema } from "../../shared/protocol";
import { openFile } from "../engine/move-in";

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
 * (signed out) uses this browser's list. `save` puts what `lines` changed of `base` into the list as it is
 * by then, and returns that as stored.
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
  /** The list last sent, which the host may have though its answer never came. */
  const sent = useRef<string>(undefined);
  const save = async (lines: string[], base: readonly string[]) => {
    const { worker } = await openFile();
    // The edits made here onto the list as it is now, so what was saved elsewhere since `base` stays.
    const now = (worker && VocabularySchema.safeParse(await worker.call("vocabulary")).data) ?? terms;
    const next = [base.join("\n"), sent.current].includes(now.join("\n")) ? lines : [...now.filter((t) => !base.includes(t) || lines.includes(t)), ...lines.filter((l) => !base.includes(l) && !now.includes(l))];
    const parsed = VocabularySchema.safeParse([...new Set(next)]);
    if (!parsed.success) throw new Error(`Words were added elsewhere too, and together that's more than ${MAX_VOCABULARY_TERMS}. Take some out here.`);
    sent.current = parsed.data.join("\n");
    if (worker) await worker.call("setVocabulary", parsed.data);
    keep(parsed.data);
    setTerms(parsed.data);
    return parsed.data;
  };
  return { terms, save };
}
