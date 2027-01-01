// The one line that installs an app's CLI (manifest alto.cli, published beside its DID document) and signs it in to
// the file the page runs, by the file's address: what Tracelake's Import, Harvest's footer, and TraceHub's setup show.
// An agent can run the line too: the CLI prints a link for the file's owner to approve, and waits.
import { alto, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { isRetryable } from "alto-ui/retry";
import { useEffect, useState } from "react";

const DEFAULT_ARGS = ["login"] as const;

type CliLogin = { line: string; address: string; failed?: undefined } | { line?: undefined; address?: undefined; failed: string; retry?: () => void };

/**
 * `<command> <...args> <address>` (defaulting to `login`) as alto.cliLine's install line, with the file's address:
 * undefined while it's read, null when the file has no address on its host yet. A read that failed is `failed`, why,
 * with `retry` when it may work the next time.
 */
export function useCliLogin(worker: LiveWorker, command: string, args: readonly string[] = DEFAULT_ARGS): CliLogin | null | undefined {
  const [login, setLogin] = useState<CliLogin | null>();
  const [tries, setTries] = useState(0);
  const argsKey = JSON.stringify(args);
  useEffect(() => {
    let live = true;
    const prefix = JSON.parse(argsKey) as string[];
    worker
      .info()
      .then(async ({ address }) => {
        if (!address) {
          if (live) setLogin(null);
          return;
        }
        const full = [...prefix, address];
        // A build signed with its own did:key (dev, tests) publishes no CLI: the command alone, for one at hand.
        const line = (await alto.cliLine(command, full).catch(() => undefined)) ?? [command, ...full].join(" ");
        if (live) setLogin({ address, line });
      })
      .catch((e: unknown) => {
        if (live) setLogin({ failed: errorText(e), retry: isRetryable(e) ? () => setTries((n) => n + 1) : undefined });
      });
    return () => {
      live = false;
    };
  }, [worker, command, argsKey, tries]);
  return login;
}
