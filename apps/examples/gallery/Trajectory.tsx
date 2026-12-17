// The Trajectory tab: the agent run that built the example (its trajectory.atif.json, scripts/trajectory.ts), drawn
// with atif-ui (packages/atif-ui, assistant-ui's blocks as its shadcn registry ships them): the run at a glance, its
// calls on one time axis, then turn by turn. Loaded on the first visit to the tab, with the Tailwind atif-ui is styled
// with (trajectory.css), so no other tab pays for either.
import type { AtifTrajectoriesDocument } from "atif-ui/atif";
import { AtifTrace } from "atif-ui/trace";
import { AtifTraceHeader } from "atif-ui/trace-header";
import { AtifWaterfall } from "atif-ui/waterfall";
import { useEffect, useState } from "react";
import { markdownHtml } from "./markdown.ts";
import "./trajectory.css";

const text = (t: string) => <div className="doc" dangerouslySetInnerHTML={{ __html: markdownHtml(t) }} />;

export default function Trajectory({ load }: { load: () => Promise<AtifTrajectoriesDocument> }) {
  const [document, setDocument] = useState<AtifTrajectoriesDocument>();
  useEffect(() => {
    let live = true;
    load().then((d) => live && setDocument(d));
    return () => {
      live = false;
    };
  }, [load]);
  if (!document) return <p className="muted pad">Loading…</p>;
  return (
    <div className="trajectory">
      <AtifTraceHeader document={document} />
      <AtifWaterfall document={document} />
      <AtifTrace document={document} renderText={text} />
    </div>
  );
}
