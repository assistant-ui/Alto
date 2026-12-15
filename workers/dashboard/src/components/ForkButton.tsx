import { useState } from "react";
import { Link } from "react-router";
import { ConfirmDialog } from "./HomeSheets";
import type { InstalledApp } from "../lib/apps";
import { filesForkConfirm, forkApp, forkConfirm, forkFiles, forkRefusal, ownedFiles } from "../lib/fork";

/**
 * Fork, on a screen for an app that won't open (it can no longer open, it is too old, its publisher can't be reached):
 * one confirm, then the build this device has becomes the person's own app (src/lib/fork.ts). The app that won't open
 * stays as it is, with its data.
 */
export function ForkButton({ app }: { app: InstalledApp }) {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<{ busy?: true; done?: string; error?: string }>({});
  // After the fork: the original's files the person owns, which the fork can get copies of.
  const [files, setFiles] = useState<{ fork: string; list: { id: string }[]; asking?: true; state?: "busy" | "done" }>();
  if (forkRefusal(app)) return null;
  const fork = async () => {
    setAsking(false);
    setState({ busy: true });
    try {
      const fork = await forkApp(app.id);
      setState({ done: fork.name });
      const list = await ownedFiles(app);
      if (list.length) setFiles({ fork: fork.id, list });
    } catch (e) {
      setState({ error: e instanceof Error ? e.message : String(e) });
    }
  };
  if (state.done) {
    const also = files && filesForkConfirm(files.list.length, { name: state.done });
    const copy = async () => {
      if (!files) return;
      setFiles({ ...files, asking: undefined, state: "busy" });
      try {
        await forkFiles(app.id, files.list, files.fork);
        setFiles({ ...files, asking: undefined, state: "done" });
      } catch (e) {
        setFiles({ ...files, asking: undefined });
        setState({ done: state.done, error: e instanceof Error ? e.message : String(e) });
      }
    };
    return (
      <>
        <p role="status" data-forked>
          Your fork of {state.done} is on <Link to="/home">Home</Link>
          {files?.state === "done" ? `, with ${files.list.length === 1 ? "a copy of your file" : `copies of your ${files.list.length} files`}.` : "."}
        </p>
        {state.error && <p role="alert">{state.error}</p>}
        {files && also && files.state !== "done" && (
          <button type="button" className="ghost" data-fork-files disabled={files.state === "busy"} aria-busy={files.state === "busy"} onClick={() => setFiles({ ...files, asking: true })}>
            {files.state === "busy" ? "Forking your files…" : also.title.replace(/\?$/, "")}
          </button>
        )}
        {files?.asking && also && <ConfirmDialog title={also.title} text={also.text} action={also.action} onClose={() => setFiles((f) => f && { ...f, asking: undefined })} onConfirm={() => void copy()} />}
      </>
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
