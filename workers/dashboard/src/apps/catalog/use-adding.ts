import { useState } from "react";
import { failed, say } from "../../lib/say";

/** Adding apps from a list of them: each once, however often it is pressed, and said as it starts, is there or fails. */
export function useAdding() {
  /** The apps being added now, by their DIDs. */
  const [dids, setDids] = useState<string[]>([]);
  return {
    /** It is being added now: its button waits. */
    adding: ({ did }: { did: string }) => dids.includes(did),
    /** Does `work`, which adds the app. Whether it is there now. */
    add: async ({ did, name }: { did: string; name: string }, work: () => Promise<unknown>): Promise<boolean> => {
      if (dids.includes(did)) return false;
      setDids((now) => [...now, did]);
      say(`Adding ${name}…`);
      try {
        await work();
        say(`${name} added`);
        return true;
      } catch (e) {
        failed(e);
        return false;
      } finally {
        setDids((now) => now.filter((d) => d !== did));
      }
    },
  };
}
