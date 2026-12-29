// How long a call to a server is waited for: every one about the person's agents is limited here (their sessions,
// computers, commands, connections and sign-ins: sessions/session-client.ts, agent-commands.ts, device-key.ts tellHosts,
// connections-account.ts, saved-hosts.ts), and every one of a file's Share sheet and of those by its app's DID alone
// (runtime/live-workers/calls.ts limitedCall). A new one is too, and one that may take longer says so. Who is signed in and the person's
// files, which the same pages read, have ends of their own (platform/cloud/request.ts, live-workers/host-client.ts).

/** How long a server may say nothing: longer than it gives an app to list its files (BESIDE_MS). */
const SILENT_MS = 15_000;
/** How long one may take in all, however its answer trickles. */
const WHOLE_MS = 60_000;

/**
 * `read`: given up after SILENT_MS without a word, or WHOLE_MS in all. `log`: a big read (an agent's log, up to 2 MiB a
 * page), waited for as long as it comes. `change`: the server may work before it says a word, so WHOLE_MS alone.
 * `closing`: a change that takes access away, which the person waits to know of, or one that Alto only passes on:
 * limited as a read.
 */
export type Asked = "read" | "log" | "change" | "closing";

/**
 * What `ask` answers, or `late()` once the limit is reached. `heard`: as the answer begins, and with each piece of it.
 * Given up on, a read is stopped. A change isn't until its answer begins, since a server may drop one midway when its
 * asker is gone: it may be done all the same.
 */
export function limited<T>(asked: Asked, late: () => Error, ask: (signal: AbortSignal, heard: () => void) => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = new AbortController();
    let begun = asked === "read" || asked === "log";
    let over = false;
    const giveUp = () => {
      over = true;
      clear();
      reject(late());
      if (begun) stop.abort();
    };
    let silent: ReturnType<typeof setTimeout> | undefined;
    const whole = asked === "log" ? undefined : setTimeout(giveUp, WHOLE_MS);
    const clear = () => (clearTimeout(silent), clearTimeout(whole));
    const wait = () => {
      clearTimeout(silent);
      if (asked !== "change") silent = setTimeout(giveUp, SILENT_MS);
    };
    wait();
    const heard = () => {
      begun = true;
      if (over) stop.abort();
      else wait();
    };
    ask(stop.signal, heard).then(resolve, reject).finally(clear);
  });
}

/** What is said when taking something away got no answer from `from`: it isn't known to be gone, so what may `still` be so. */
export const maybeStill = (from: string, still = "this may still have its access"): string => `${from} didn't answer, so ${still}. Try again.`;

/**
 * A press on the Accounts page that takes somebody's way in away (`from`: where): limited as `closing`, and out of reach
 * is no answer either. It is then not known whether they are out, which is what is said.
 */
export function takenBack(from: string, ask: () => Promise<void>): Promise<void> {
  const unsure = () => new Error(maybeStill(from));
  return limited("closing", unsure, () =>
    ask().catch((e: unknown) => {
      throw e instanceof TypeError ? unsure() : e;
    }),
  );
}
