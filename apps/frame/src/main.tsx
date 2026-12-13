// Frame's page: a design tool on an infinite canvas, one design per appOS file. A local file's design is kept in this
// origin's IndexedDB (App.tsx, storage.ts); a cloud file's is its LiveWorker's, shared live with everyone on it
// (SharedFile.tsx). The editor works on a pure document model (model/) whose every change is a batch of ops with its
// inverse, so undo is a batch and a shared file sends the same batches.
import "./styles.css";
import { appos, CloudError } from "@assistant-ui/appos";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App, Problem } from "./App";
import { SharedFile } from "./SharedFile";
import { currentFile, fileStorage, keepUnreadable } from "./storage";

async function page(): Promise<ReactNode> {
  let file: Awaited<ReturnType<typeof currentFile>>;
  try {
    file = await currentFile();
  } catch (error) {
    // Not knowing which file this is, the page opens none (and so writes none) until it asks again.
    console.error("[frame] couldn't tell which file to open:", error);
    return (
      <Problem title="This design can't be opened" text="appOS didn't say which file this is. Nothing was changed.">
        <button type="button" onClick={() => location.reload()} className="h-7 rounded-md bg-mark px-3 text-[12px] font-medium text-mark-foreground hover:brightness-110">
          Try again
        </button>
      </Problem>
    );
  }
  const { id, actor } = file;
  try {
    // A share link's LiveWorker is joined with the link's key first (launched()); opening it before that is refused.
    const worker = (await appos.liveWorkers.launched()) ?? (actor ? await appos.liveWorkers.open(actor) : undefined);
    if (!worker) return <App storage={fileStorage(id)} backup={(json) => keepUnreadable(id, json)} />;
    // The viewport is this device's, kept beside the file's id so it goes when the file does.
    return <SharedFile worker={worker} viewport={fileStorage(`${id}:viewport`)} />;
  } catch (error) {
    console.error("[frame] couldn't open the shared file:", error);
    return <Problem title="This design can't be opened" text={error instanceof CloudError || error instanceof Error ? error.message : String(error)} />;
  }
}

void page().then((shown) => createRoot(document.getElementById("root")!).render(<StrictMode>{shown}</StrictMode>));
