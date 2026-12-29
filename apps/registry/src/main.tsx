// Registry: components to install with shadcn's command. A file is a team's registry (team.tsx): what they added, over
// Alto's own. The page that lists the registries is the shell's, as for any app with files.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { Skeleton, SkeletonReveal } from "alto-ui/kit";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Team } from "./team";

/** The registry Alto opened the app on, or one the person picks. */
async function find(): Promise<LiveWorker> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Registry" }))?.ids[0];
  } catch (e) {
    throw e instanceof CloudError && e.code === "no-shell" ? new Error("Open Registry from Alto.") : e;
  }
  if (!id) throw new Error("Pick a registry, or make one with New on Registry's page in Alto.");
  return alto.liveWorkers.open(id);
}

function App() {
  const [worker, setWorker] = useState<LiveWorker>();
  const [problem, setProblem] = useState<string>();
  const load = useCallback(() => {
    setProblem(undefined);
    find().then(setWorker, (e: unknown) => setProblem(errorText(e)));
  }, []);
  useEffect(load, [load]);
  if (problem)
    return (
      <div className="alone" role="alert">
        <p>{problem}</p>
        <button type="button" className="outline-btn" onClick={load}>
          Try again
        </button>
      </div>
    );
  return (
    <SkeletonReveal loading={!worker} skeleton={<div className="page"><div className="column"><Skeleton width="100%" height={240} radius={16} /></div></div>}>
      {worker && <Team worker={worker} />}
    </SkeletonReveal>
  );
}

// Its widgets keep nothing. What build 42 kept under these names is taken out.
try {
  for (const name of ["brain-dump-widget", "stickies-widget", "favorite-apps"]) localStorage.removeItem(name);
} catch {
  // Storage is blocked, so there is nothing.
}

createRoot(document.getElementById("root")!).render(<App />);
