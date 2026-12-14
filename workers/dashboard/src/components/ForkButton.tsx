import { useState } from "react";
import { Link } from "react-router";
import { ConfirmDialog } from "./HomeSheets";
import type { InstalledApp } from "../lib/apps";
import { forkApp, forkConfirm, forkRefusal } from "../lib/fork";

/**
 * Fork, on a screen for an app that won't open (it can no longer open, it is too old, its publisher can't be reached):
 * one confirm, then the build this device has becomes the person's own app (src/lib/fork.ts). The app that won't open
 * stays as it is, with its data.
 */
export function ForkButton({ app }: { app: InstalledApp }) {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<{ busy?: true; done?: string; error?: string }>({});
  if (forkRefusal(app)) return null;
  const fork = async () => {
    setAsking(false);
    setState({ busy: true });
    try {
      setState({ done: (await forkApp(app.id)).name });
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  if (state.done) {
    return (
      <p role="status" data-forked>
        Your fork of {state.done} is on <Link to="/">Home</Link>.
      </p>
    );
  }
  const ask = forkConfirm(app);
  return (
    <>
      {state.error && <p role="alert">{state.error}</p>}
      <button type="button" className="ghost" data-fork disabled={state.busy} aria-busy={state.busy} onClick={() => setAsking(true)}>
        {state.busy ? `Forking ${app.name}…` : `Fork ${app.name}`}
      </button>
      {asking && <ConfirmDialog title={ask.title} text={ask.text} action={ask.action} onClose={() => setAsking(false)} onConfirm={() => void fork()} />}
    </>
  );
}
