// The one line that installs an app's CLI (manifest appos.cli, published beside its DID document) and signs it in to
// the file the page runs, by the file's address: what Tracelake's Import and Harvest's footer show. An agent can run
// the line too: the CLI prints a link for the file's owner to approve, and waits.
import { appos, type LiveWorker } from "@assistant-ui/appos";
import { useEffect, useState } from "react";

/**
 * `<command> login <address>` as appos.cliLine's install line, with the file's address: undefined while it's read,
 * null when the file has no address on its host yet (or its info can't be read).
 */
export function useCliLogin(worker: LiveWorker, command: string): { line: string; address: string } | null | undefined {
  const [login, setLogin] = useState<{ line: string; address: string } | null>();
  useEffect(() => {
    let live = true;
    worker
      .info()
      .then(async ({ address }) => {
        // A build signed with its own did:key (dev, tests) publishes no CLI: the command alone, for one at hand.
        const found = address ? { address, line: (await appos.cliLine(command, ["login", address])) ?? `${command} login ${address}` } : null;
        if (live) setLogin(found);
      })
      .catch(() => live && setLogin(null));
    return () => {
      live = false;
    };
  }, [worker, command]);
  return login;
}
