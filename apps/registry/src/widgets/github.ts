// What anybody may read of a public repository, from GitHub itself: no key, sixty looks an hour for each person.
import { useEffect, useState } from "react";

/** What `read` gave, `null` while it is on its way, "failed" when GitHub didn't answer. With no `repo` nothing is asked. */
export function useGitHub<T>(repo: string | undefined, read: (ask: <A>(path: string) => Promise<A>) => Promise<T>) {
  const [made, setMade] = useState<T | "failed" | null>(null);
  useEffect(() => {
    if (!repo) return;
    const gone = new AbortController();
    const ask = async <A,>(path: string): Promise<A> => {
      for (let tries = 0; ; tries++) {
        const answer = await fetch(`https://api.github.com/repos/${repo}${path}`, { signal: gone.signal });
        // It is still counting, and has it in a moment.
        if (answer.status === 202 && tries < 4) await new Promise((go) => setTimeout(go, 1500));
        else if (answer.status === 200) return (await answer.json()) as A;
        else throw new Error(`GitHub: ${answer.status}`);
      }
    };
    setMade(null);
    read(ask).then((one) => !gone.signal.aborted && setMade(one as T), () => !gone.signal.aborted && setMade("failed"));
    return () => gone.abort();
  }, [repo]);
  return made;
}
