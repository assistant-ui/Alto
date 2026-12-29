import { useState } from "react";
import type { InstalledApp } from "../records/model";
import { forkRefusal } from "./fork";
import { useAddMenu } from "../new-app";
import { ghostButton } from "../../components/button";
import { Marked } from "../../components/file-name";

/**
 * Fork, on a screen for an app that won't open (it can no longer open, it is too old, its publisher can't be reached):
 * the shell's one fork flow (fork-flow.tsx), which makes the build this device has the person's own app
 * (src/apps/fork/fork.ts) and opens it. The app that won't open stays as it is, with its data.
 */
export function ForkButton({ app }: { app: InstalledApp }) {
  const { fork } = useAddMenu();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (forkRefusal(app)) return null;
  const start = () => {
    setBusy(true);
    setError(undefined);
    fork(app)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <button type="button" className={ghostButton} data-fork disabled={busy} aria-busy={busy} onClick={start}>
        <Marked names={[app.name]}>{busy ? `Forking ${app.name}…` : `Fork ${app.name}`}</Marked>
      </button>
    </>
  );
}
