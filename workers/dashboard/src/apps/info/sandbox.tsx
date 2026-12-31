import { lazy, useRef, useState } from "react";
import { LazyPart } from "../../components/error-boundary";
import { Tabs } from "../../components/tabs";
import { PageSkeleton, SkeletonReveal } from "../../components/skeleton-reveal";
import { type InstalledApp } from "../records/model";
import { useAppFrame } from "../../runtime/sandbox/use-app-frame";
import { sandboxed, sandboxFile } from "../../files/picker/picker";
import { aboutSandbox, aboutProblem, useSeen } from "./parts";

// Sandbox

type Side = "preview" | "code";

const SIDES: Record<Side, string> = { preview: "Preview", code: "Code" };

/** Developer's view of an app's code, loaded with Developer's page the first time it is asked for. */
const AppCode = lazy(() => import("../../developer/workspace/dev-workspace").then((m) => ({ default: m.AppCode })));

/**
 * An app's sandbox, after aiellie.apps' Sandbox (apps/apps/src/sandbox.tsx): the app to try, and its code, a side
 * each. An app that can't run in one (sandboxed) has its code alone. Only the side that shows is there, once this
 * part of the page has come into sight: an app that runs out of sight would run for nothing.
 */
export function Sandbox({ app }: { app: InstalledApp }) {
  const part = useRef<HTMLElement>(null);
  const seen = useSeen(part);
  // An app from a URL's server has no build here to read.
  const sides: Side[] = [...(sandboxed(app) ? ["preview" as const] : []), ...(app.remote ? [] : ["code" as const])];
  const [picked, setSide] = useState<Side>("preview");
  // The build whose files the code side has read: until then one skeleton stands for both Developer's page loading
  // and the files being read, so it shows once.
  const build = `${app.id}:${app.bundleHash ?? app.hash}`;
  const [read, setRead] = useState<string>();
  const side = sides.includes(picked) ? picked : sides[0];
  if (!side) return null;
  return (
    <section ref={part}>
      <h4>Sandbox</h4>
      {/* * An app's sandbox, after aiellie.apps' Sandbox tab: its sides, Preview and Code, then the one * that shows,
         the app in a frame or the tree of its files beside the one open, a page's shape in its place until it * is
         there; and under it a line that says what it is. */}
      <Tabs label="Sandbox" className="about-sides pt-3 [&_[role='tab']]:h-7.5 [&_[role='tab']]:py-0 [&_[role='tab']]:px-3.5" items={sides.map((value) => ({ value, label: SIDES[value] }))} value={side} onChange={setSide}>
        {side === "preview" ? (
          <Try app={app} seen={seen} />
        ) : (
          seen && (
            <>
              {/* Developer's view of an app's code (AppCode), to read; it comes the first time it is asked for. As Developer's page holds it (.dev), where its styles are. */}
              <div className={`${aboutSandbox} about-code [&&.about-code]:[&_.reveal-content]:flex`}>
                <div className="dev relative flex-1 min-w-0 min-h-0 flex text-ui leading-ui [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:h-auto [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:p-0 [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[border:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[background:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-inherit [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-family:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-[length:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-weight:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-style:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:leading-[inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-left [&_:is(.dev-card,_.dev-file)>.icon-button]:absolute [&_:is(.dev-card,_.dev-file)>.icon-button]:top-1/2 [&_:is(.dev-card,_.dev-file)>.icon-button]:right-[3px] [&_:is(.dev-card,_.dev-file)>.icon-button]:[transform:translateY(-50%)] [&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-0 [&_:is(.dev-card,_.dev-file):is(:hover,_:focus-within)>.icon-button]:opacity-100 [&&_:is(.dev-card,_.dev-file)>.icon-button[aria-expanded='true']]:opacity-100 no-hover:[&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-100 [&_.panel-header-title>.icon-tile]:[--icon:20px] [&_.panel-header-title>.icon-tile]:my-0 [&_.panel-header-title>.icon-tile]:mx-1 [&_.panel-header-title>.icon-tile]:rounded-sm [.about-code>&]:h-full [&>*]:flex-1 [&>*]:min-w-0">
                  <SkeletonReveal loading={read !== build} skeleton={<PageSkeleton />}>
                    <LazyPart name="app-code" title="The code" onFail={() => setRead(build)}>
                      <AppCode app={app} onRead={() => setRead(build)} />
                    </LazyPart>
                  </SkeletonReveal>
                </div>
              </div>
              <small>The files of the build {app.name} runs, as its publisher built them.</small>
            </>
          )
        )}
      </Tabs>
    </section>
  );
}

/**
 * The app, running on a file of its own that is nobody's: on this device only and in none of the person's lists
 * (launch never looks it up, so it moves to no host), so what is done there stays there.
 */
function Try({ app, seen }: { app: InstalledApp; seen: boolean }) {
  const { frame, loaded, problem } = useAppFrame(seen ? app : undefined, () => ({ liveFile: sandboxFile(app) }));
  return (
    <>
      {problem && (
        <p className={aboutProblem} role="alert">
          {problem}
        </p>
      )}
      <div className={aboutSandbox} hidden={!!problem}>
        <SkeletonReveal loading={!loaded} skeleton={<PageSkeleton />}>
          {/* The app's page never learns this page's address from its referrer (AUI-856). */}
          <iframe ref={frame} referrerPolicy="no-referrer" title={`${app.name}, in a sandbox`} />
        </SkeletonReveal>
      </div>
      <small>A copy of {app.name} to try. What you do in it stays on this device, in none of your files.</small>
    </>
  );
}
