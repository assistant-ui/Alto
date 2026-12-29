import { useEffect, useState } from "react";
import { Skeleton, SkeletonWait } from "./skeleton-reveal";
import type { TabFile } from "../agents/sessions/file-agents";
import { backendApp } from "../runtime/backend/app";
import { mcpListing, mcpToolsChanged } from "../runtime/live-workers/mcp";
import type { McpTool } from "../../../../packages/app-bundle/src/swbn/mcp-listing";
import { errorLine } from "./looks";
import { Name } from "./file-name";

type Listing = McpTool[] | { error: string };

/**
 * The tools a file serves agents (its MCP server's tools/list), each with its first sentence, for More's panel (more-panel.tsx). Nothing is called.
 * Read as it shows; while it does, a change the server announces (tools/list_changed) reads it again.
 */
export function FileTools({ file }: { file: TabFile }) {
  const [tools, setTools] = useState<Listing>();
  useEffect(() => {
    const stop = new AbortController();
    const backend = backendApp(file.app);
    const list = () =>
      void mcpListing(backend, file.lw).then(
        (l) => !stop.signal.aborted && setTools(l.tools),
        (e: unknown) => !stop.signal.aborted && setTools({ error: e instanceof Error ? e.message : String(e) }),
      );
    list();
    // Listens while it shows. A stream that ends (the file restarted, a new build) is read again and heard again, a
    // few seconds on; a server that won't listen is read only as the list opens.
    const listen = (): void =>
      void mcpToolsChanged(backend, file.lw, list, stop.signal).then(
        () => {
          if (stop.signal.aborted) return;
          setTimeout(() => {
            if (stop.signal.aborted) return;
            list();
            listen();
          }, 3000);
        },
        () => {},
      );
    listen();
    return () => stop.abort();
  }, [file]);
  return (
    <div className="text-ui leading-ui [&_p]:m-0 [&_p]:py-1.5 [&_p]:px-2">
      <p className="text-muted-foreground">What agents can do in <Name>{file.name}</Name></p>
      {!tools ? (
        // The list's own lines, on their way.
        <SkeletonWait label="Reading the tools" className="py-1.5 px-2 [&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-2">
          <Skeleton width={96} />
          <Skeleton width={148} />
          <Skeleton width={72} />
        </SkeletonWait>
      ) : "error" in tools ? (
        <p className={`${errorLine} m-1! rounded-sm text-danger bg-danger-soft`} role="alert">
          Couldn't read them: {tools.error}
        </p>
      ) : tools.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul className="m-0 p-0 list-none" aria-label="Tools">
          {tools.map((t) => (
            <li key={t.name} className="flex flex-col gap-0.5 py-1.5 px-2" title={t.description}>
              <code className="text-ink">{t.name}</code>
              {t.description && <span className="text-muted-foreground wrap-anywhere">{firstLine(t.description)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A description's first sentence or line: the rest is on hover (title). */
function firstLine(text: string): string {
  const line = text.split("\n")[0]!.trim();
  const sentence = /^.+?[.!?](?=\s|$)/.exec(line)?.[0];
  return sentence ?? line;
}
