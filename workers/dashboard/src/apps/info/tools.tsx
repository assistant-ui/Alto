import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../../components/icon";
import { Skeleton, SkeletonReveal } from "../../components/skeleton-reveal";
import type { InstalledApp } from "../records/model";
import { builtListing } from "../bundles/contents";
import { backendApp } from "../../runtime/backend/app";
import { mcpListing } from "../../runtime/live-workers/mcp";
import type { McpListing } from "../../../../../packages/app-bundle/src/swbn/mcp-listing";
import type { HomeFile } from "../../files/listing/entries";
import { InPanel, aboutTag, aboutLists, aboutList, aboutRow, aboutProblem, message, Pick, useSeen } from "./parts";

// Tools

/** A JSON Schema's top-level shape in a line: its properties, `?` on the optional ones; `none` when it has none. */
function schemaLine(schema: unknown, none: string): string {
  const s = schema as { type?: unknown; properties?: Record<string, { type?: unknown }>; required?: string[] } | undefined;
  const props = Object.entries(s?.properties ?? {});
  if (!props.length) return s?.type && s.type !== "object" ? [s.type].flat().join(" | ") : none;
  const required = new Set(s?.required ?? []);
  return props.map(([k, v]) => `${k}${required.has(k) ? "" : "?"}${v?.type ? `: ${[v.type].flat().join(" | ")}` : ""}`).join(", ");
}

/** A schema, folded: its shape in a line, and the whole JSON Schema when opened. */
function SchemaFold({ label, schema, none }: { label: string; schema: unknown; none: string }) {
  return (
    // A schema: its shape in a line, and the whole of it once opened.
    <details className="about-schema mt-1 text-[length:13px] [&_summary]:flex [&_summary]:gap-2 [&_summary]:min-w-0 [&_summary]:text-muted-foreground [&_summary]:cursor-pointer [&_summary::marker]:content-[none] [&_summary::-webkit-details-marker]:hidden [&_summary_svg]:flex-none [&_summary_svg]:self-center [&_summary_svg]:[transition:transform_220ms_cubic-bezier(0.22,1,0.36,1)] [&:not([open])_summary_svg]:[transform:rotate(-90deg)] [&&.about-schema]:[&_summary>span]:flex-none [&_summary_code]:min-w-0 [&_summary_code]:overflow-hidden [&_summary_code]:text-ellipsis [&_summary_code]:whitespace-nowrap [&_pre]:max-h-80 [&_pre]:mt-1.5 [&_pre]:mx-0 [&_pre]:mb-0 [&_pre]:py-2 [&_pre]:px-2.5 [&_pre]:overflow-auto [&_pre]:rounded-[10px] [&_pre]:bg-(color:--start-tile) [&_pre]:text-[length:12px] [&_pre]:leading-[16px] [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere [&_pre]:select-text">
      <summary>
        <Icon name="arrow-down-01" size={14} />
        <span>{label}</span>
        <code>{schemaLine(schema, none)}</code>
      </summary>
      <pre translate="no">{JSON.stringify(schema, null, 2)}</pre>
    </details>
  );
}

type Listing = McpListing | { error: string };

/**
 * What the app offers agents (alto.mcp): each file's MCP server's tools, with their input schemas, and the events it
 * emits, with their payloads, once this part of the page comes into sight. A file of the app on a host answers
 * (tools/list, events/list): the server itself is the truth. Only with no such file, or when it can't answer, is the
 * build's own listing shown (alto.mcpListing), which starts nothing. Read-only: nothing is called.
 */
export function Tools({ name, full, files }: { name: string; full: InstalledApp; files: HomeFile[] }) {
  const alone = useContext(InPanel);
  const part = useRef<HTMLDivElement>(null);
  const seen = useSeen(part);
  const live = files.filter((f) => f.liveWorker && !f.workspace);
  const [picked, pick] = useState<string>();
  const file = live.find((f) => f.key === picked) ?? live.find((f) => f.role === "owner") ?? live[0];
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const listing = file && listings[file.key];
  useEffect(() => {
    if (!seen || !file?.liveWorker || listing) return;
    const id = file.liveWorker;
    const key = file.key;
    let gone = false;
    void mcpListing(backendApp(full), id).then(
      (out) => !gone && setListings((l) => ({ ...l, [key]: out })),
      (e: unknown) => !gone && setListings((l) => ({ ...l, [key]: { error: message(e) } })),
    );
    return () => {
      gone = true;
    };
  }, [seen, full, file?.key, file?.liveWorker, listing]);
  // The build's listing: undefined until read, null when it has none. Read only when no file answers.
  const failed = !!listing && "error" in listing;
  const wantBuilt = !file || failed;
  const [built, setBuilt] = useState<McpListing | null>();
  useEffect(() => setBuilt(undefined), [full]);
  useEffect(() => {
    if (!seen || !wantBuilt || built !== undefined) return;
    let gone = false;
    void builtListing(full).then(
      (l) => !gone && setBuilt(l),
      () => !gone && setBuilt(null),
    );
    return () => {
      gone = true;
    };
  }, [seen, full, wantBuilt, built]);
  const answered = listing && !("error" in listing) ? listing : undefined;
  const reading = file && !failed ? !answered : built === undefined;
  const lists = answered ?? built ?? undefined;
  /** Which file answers, at the end of the tools' heading: to choose, where more than one can. */
  const from = !answered ? null : live.length > 1 ? (
    <Pick label="From" value={file!.key} choices={live.map((f) => ({ value: f.key, label: f.title }))} onPick={pick} />
  ) : (
    <small>From {file!.title}</small>
  );
  return (
    <div ref={part} className={aboutLists}>
      {failed && (
        <p className={aboutProblem} role="alert">
          Couldn't read {file!.title}'s tools: {listing.error}
          {built && ` What ${name}'s build lists:`}
        </p>
      )}
      {!file && built === null ? (
        <section>
          {!alone && <h4>Tools</h4>}
          <p className={aboutRow}>Each of {name}'s files serves tools and events to agents. Make a file to see them.</p>
        </section>
      ) : (
        <SkeletonReveal
          loading={reading}
          skeleton={
            // While the tools are read: the shape of a heading and its rows.
            <div className="about-wait grid gap-3">
              <Skeleton width={56} height={14} />
              <Skeleton width="60%" />
              <Skeleton width="80%" />
              <Skeleton width="45%" />
            </div>
          }
        >
          {lists && <ListingView listing={lists} from={from} />}
        </SkeletonReveal>
      )}
    </div>
  );
}

/** A server's tools and events, each with its words and its schemas folded. `from`: what stands at the end of the tools' heading. */
function ListingView({ listing, from }: { listing: McpListing; from: ReactNode }) {
  const alone = useContext(InPanel);
  return (
    <div className={aboutLists}>
      <section>
        <h4>
          {alone ? `${listing.tools.length} ${listing.tools.length === 1 ? "tool" : "tools"}` : <>Tools <span>{listing.tools.length}</span></>}
          {from}
        </h4>
        {listing.tools.length > 0 && (
          <ul className={aboutList} aria-label="Tools">
            {listing.tools.map((t) => (
              <li key={t.name}>
                <span>
                  <code>{t.name}</code>
                  {t.annotations?.readOnlyHint && <span className={aboutTag}>Read-only</span>}
                  {t.annotations?.destructiveHint && <span className={aboutTag}>Destructive</span>}
                </span>
                {t.description && <small>{t.description}</small>}
                <SchemaFold label="Input" schema={t.inputSchema ?? {}} none="No arguments" />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h4>
          {alone ? `${listing.events.length} ${listing.events.length === 1 ? "event" : "events"}` : <>Events <span>{listing.events.length}</span></>}
        </h4>
        {listing.events.length > 0 && (
          <ul className={aboutList} aria-label="Events">
            {listing.events.map((e) => (
              <li key={e.name}>
                <span>
                  <code>{e.name}</code>
                </span>
                {e.description && <small>{e.description}</small>}
                <SchemaFold label="Payload" schema={e.payloadSchema ?? {}} none="Nothing" />
                {Object.keys((e.inputSchema as { properties?: object } | undefined)?.properties ?? {}).length > 0 && (
                  <SchemaFold label="Subscribe with" schema={e.inputSchema} none="No arguments" />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
