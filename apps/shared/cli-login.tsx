// The one line that installs an app's CLI (manifest alto.cli, published beside its DID document) and signs it in to
// the file the page runs, by the file's address: what Tracelake's Import, Harvest's footer, and TraceHub's setup show,
// each with CliLoginLine.
// An agent can run the line too: the CLI prints a link for the file's owner to approve, and waits.
import { alto, type LiveWorker } from "@alto-os/sdk";
import { CommandLine } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { Notice } from "alto-ui/kit/notice";
import { isRetryable } from "alto-ui/retry";
import { useEffect, useState, type ReactNode } from "react";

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

/** What useCliLogin answered. `before` and `children` go around the line, only where there is one. */
export function CliLoginLine({ login, muted, before, children }: { login: CliLogin | null; muted?: string; before?: ReactNode; children?: ReactNode }) {
  if (login?.failed !== undefined) return <Notice tone="problem" title="Couldn't read this file's address" action={login.retry && { label: "Try again", run: login.retry }}>{login.failed}</Notice>;
  if (!login) return <p className={muted}>This file has no address on its host yet, so the command can't name it.</p>;
  return <>{before}<CommandLine line={login.line} />{children}</>;
}
