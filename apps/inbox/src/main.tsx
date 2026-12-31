// The last build of the old Inbox: its page says that it is closed. The file keeps its threads; opening it here moves it to
// this build, whose backend offers nothing to pages or agents.
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { createRoot } from "react-dom/client";

createRoot(document.getElementById("root")!).render(
  <div className="alone">
    <p>This old Inbox is closed, and your threads stay saved in this file.</p>
  </div>,
);

// The file takes this build when its page asks for it.
void alto
  .liveFile()
  .then((file) => file?.actor && alto.liveWorkers.open(file.actor))
  .then((worker) => worker && worker.fetch("/"))
  .catch(() => {});
