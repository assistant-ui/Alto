import { useEffect, useState } from "react";
import { Skeleton, SkeletonWait } from "./SkeletonReveal";
import { Icon } from "./Icon";
import { HoverPreview } from "alto-ui/hover-preview";
import type { TabFile } from "../lib/file-agents";
import { backendApp, mcpListing, mcpToolsChanged } from "../lib/backend";
import type { McpTool } from "../lib/swbn/mcp-listing";
import { errorLine, previewPanel } from "./looks";

type Listing = McpTool[] | { error: string };

/**
 * The tools a tab's file serves agents (its MCP server's tools/list), on a quiet button that shows with the tab's close
 * button, for a file whose app declares alto.mcp. Hovering or pressing it lists them, each with its one-line
 * description. Nothing is called. Code of its own, which comes with the first such tab (Layout.tsx).
 */
export function TabTools({ file, name }: { file: TabFile; name: string }) {
  return (
    // Over the end of the tab, so it takes no room of its own: it shows while the tab is hovered or it is focused from
    // the keyboard, and the name fades out under it. A touch screen has no hover: there the tab that is shown has it.
    // A tab with it keeps some of its name while both show. A little more to hit than it shows. It stays while its list
    // does (aria-describedby).
    <HoverPreview label={`${name}'s tools`} pressShows className={`${previewPanel} w-90 max-w-[calc(100vw_-_32px)] p-1 [&_p]:m-0 [&_p]:py-1.5 [&_p]:px-2`} content={<Tools file={file} />}>
      <button
        type="button"
        className="app-tab-tools focus-visible:opacity-100 focus-visible:pointer-events-auto [&:is(:hover,_[aria-describedby])]:bg-hover [&:is(:hover,_[aria-describedby])]:text-ink absolute top-1.5 w-5 h-5 opacity-0 pointer-events-none p-0 inline-flex items-center justify-center border-none rounded-[50%] bg-transparent text-muted-foreground text-[length:15px] leading-none font-normal [transition:background-color_150ms_cubic-bezier(0.215,0.61,0.355,1),color_150ms_cubic-bezier(0.215,0.61,0.355,1),opacity_150ms_cubic-bezier(0.215,0.61,0.355,1)] right-[calc(28px+var(--agent-w,0px))] after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-6 after:h-6 after:[translate:-50%_-50%] [&[aria-describedby]]:opacity-100 [&[aria-describedby]]:pointer-events-auto"
        aria-label={`${name}'s tools`}
        title=""
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Icon name="wrench-01" size={14} />
      </button>
    </HoverPreview>
  );
}

/** The list, read as it shows; while it does, a change the server announces (tools/list_changed) reads it again. */
function Tools({ file }: { file: TabFile }) {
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
    // In the tab's <li>: its name's tooltip and its press (drag, open) stay out of the list.
    <div title="" onPointerDown={(e) => e.stopPropagation()}>
      <p className="tab-tools-head pt-1.5! pb-1! text-muted-foreground text-caption leading-caption">Tools for agents</p>
      {!tools ? (
        // The list's own lines, on their way.
        <SkeletonWait label="Reading the tools" className="tab-tools-wait [&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-2">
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
              {t.description && <span className="overflow-hidden text-ellipsis whitespace-nowrap text-muted-foreground">{firstLine(t.description)}</span>}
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
