// Frame's page: a design tool on an infinite canvas, one design per Alto file, which is its LiveWorker's, shared live with
// everyone on it (shared-file.tsx). The editor works on a pure document model (model/) whose every change is a batch of ops
// with its inverse, so undo is a batch and the file is sent the same batches.
import "./styles.css";
import { alto } from "@alto-os/sdk";
import "alto-ui/caret-in-sight";
import { errorText } from "alto-ui/error-text";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { currentFile } from "../../shared/open-file";
import { emptyDoc } from "../shared/model/nodes";
import { Problem, Workspace } from "./app";
import { LeftHere } from "./left-here";
import { SharedFile } from "./shared-file";
import { Editor } from "./state/editor";
import { load } from "./storage";

async function page(): Promise<ReactNode> {
  let file: Awaited<ReturnType<typeof currentFile>>;
  try {
    file = await currentFile();
  } catch (error) {
    // Not knowing which file this is, the page opens none (and so writes none) until it asks again.
    console.error("[frame] couldn't tell which file to open:", error);
    return (
      <Problem title="This design can't be opened" text="Alto didn't say which file this is. Nothing was changed.">
        <button type="button" onClick={() => location.reload()} className="h-7 rounded-md bg-mark px-3 text-[12px] font-medium text-mark-foreground hover:brightness-110">
          Try again
        </button>
      </Problem>
    );
  }
  const { id, actor } = file;
  try {
    // A share link's LiveWorker is joined with the link's key first (launched()); opening it before that is refused.
    const launched = await alto.liveWorkers.launched();
    const worker = launched ?? (actor ? await alto.liveWorkers.open(actor) : undefined);
    // Alto's Preview of the app runs on a file that is nobody's: what is drawn there is kept nowhere.
    if (!worker && id === "sandbox") return <Workspace editor={new Editor(emptyDoc())} />;
    if (!worker) return <LeftHere json={await load(id)} />;
    // A design this browser kept for the file goes into it (move.ts), then leaves here: only into the person's own.
    const kept = !launched && worker.roles.includes("owner") && (await load(id).catch(() => undefined)) !== undefined;
    return <SharedFile worker={worker} id={id} kept={kept} />;
  } catch (error) {
    console.error("[frame] couldn't open the shared file:", error);
    return <Problem title="This design can't be opened" text={errorText(error)} />;
  }
}

void page().then((shown) => createRoot(document.getElementById("root")!).render(<StrictMode>{shown}</StrictMode>));
