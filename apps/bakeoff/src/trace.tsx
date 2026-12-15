// A run's trace, drawn with atif-ui: the agent's own session files (the run's Detail.trace) read as ATIF by
// packages/atif's converter for its agent, as Tracelake reads them, and the document handed straight to atif-ui's
// blocks (packages/atif writes it in atif-ui's own types). Its header, its waterfall (a row for each thing the agent
// did, sub-agents nested under the call that started them) and every turn: what the agent said as Markdown, and each
// tool call with its shell command laid out by cmdfold.
import { converters } from "atif";
import { fold } from "cmdfold";
import { AtifTrace } from "atif-ui/trace";
import { AtifTraceHeader } from "atif-ui/trace-header";
import { AtifWaterfall } from "atif-ui/waterfall";
import { Markdown } from "appos-ui/markdown";
import { useMemo } from "react";
import { TRACE_CONVERTER, type Run, type TraceChunk } from "../backend/src/store";

/** The trace as ATIF, as atif-ui reads it, or why it can't be read. */
function traceDocument(agent: Run["agent"], trace: TraceChunk[]) {
  const files = new Map<string, string>();
  for (const c of trace) files.set(c.path, (files.get(c.path) ?? "") + c.text);
  try {
    const converter = converters[TRACE_CONVERTER[agent]];
    if (!converter) throw new Error(`Bakeoff can't read ${agent}'s trace.`);
    return { document: converter.convert(files) };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : String(e) };
  }
}

const markdown = (text: string) => <Markdown text={text} />;

export function Trace({ run, trace }: { run: Run; trace: TraceChunk[] }) {
  const { document, problem } = useMemo(() => traceDocument(run.agent, trace), [run.agent, trace]);
  if (!document) return <p className="py-10 text-center text-destructive">{`The trace couldn't be read: ${problem}`}</p>;
  return (
    <article aria-label="Trace" className="flex max-w-3xl min-w-0 flex-col gap-6 py-5">
      <AtifTraceHeader document={document} />
      <AtifWaterfall document={document} />
      <AtifTrace document={document} formatCommand={fold} renderText={markdown} />
    </article>
  );
}
