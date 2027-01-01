// Artifacts' page. Every artifact is a file of its own (alto.extension), and the app draws its own start page
// (alto.startPage). Both in the kit's Panels:
//
//   With no file, the start page: the person's artifacts, which are their files of this app (alto.files.list). The
//     folders they are in and the newest ones in the sidebar; in the middle a search, Create (a menu of the kinds, and
//     a file from this device), the kinds, and each artifact as a picture of itself or a row. One opens in its own tab.
//   On a file: the artifact, running, with its code in the right panel. A new file holds none, and says how to make it.
//
// An artifact's state and commands are its file's Statewire host's (backend/src/host.ts), over cloudTransport, and its
// HTML is asked for when it is shown: an agent's write is here the moment it is made. Nothing is kept here. Drawn with
// the kit (alto-ui/kit, .claude/skills/alto-app/design.md).
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { CopyButton } from "alto-ui/kit/copy-button";
import { Panels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { CreateMenu, fromFile, NewArtifact, type Draft, type Making } from "./create";
import { Running, useHtml } from "./frame";
import { Start } from "./start-page";

/** Past this many characters the code shows in ink alone: coloring that much holds the page up. */
const MAX_COLORED = 100_000;

/** The toast for a newer version that couldn't be read. The others are numbered by the time. */
const OLDER = 0;

// --- A file: one artifact

function OneArtifact({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, outbox } = useStatewire<State | undefined, Commands>({ transport });
  const once = useOnce(outbox);
  const canEdit = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  const [making, setMaking] = useState<Making>();
  const sending = useRef(false);
  const artifact = state?.artifact ?? undefined;
  const page = useHtml(worker, artifact?.version, !!artifact);
  // The one before stays up when a newer one can't be read: said, so it isn't taken for the newest.
  const older = page.html !== undefined && page.failedAt === artifact?.version && page.version !== artifact?.version ? page.failedAt : undefined;
  const [dismissed, setDismissed] = useState<string>();
  // The file is named as its artifact is titled, also when an agent gives it another title. Alto takes that as the app's
  // word: a name the person gave the file stands, wherever they gave it and whatever the artifact is titled since.
  const title = artifact?.title;
  useEffect(() => {
    if (title) void alto.setTitle(title).catch(() => {});
  }, [title]);

  if (!state) return <Waiting connection={connection} worker={worker} what="artifact" />;
  // The file runs a build that keeps it another way than this page knows: a tab left open over an update.
  if (state.artifact === undefined)
    return (
      <div className="alone" role="alert">
        <p>Artifacts was updated. Reload to go on.</p>
        <button type="button" className="outline-btn" onClick={() => void alto.restart().catch(() => location.reload())}>
          Reload
        </button>
      </div>
    );

  /** One at a time: a second press while the file answers would send it twice. */
  const make = async (draft: Draft): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    setToasts([]);
    try {
      await once("make", (id, n) => commands.make(draft.title, draft.kind, draft.html, id, n), { lastWins: true });
      setMaking((now) => (now === making ? undefined : now));
      return true;
    } catch (e) {
      say(e);
      return false;
    } finally {
      sending.current = false;
    }
  };

  const detail = page.busy ? "Trying again…" : page.failed;
  const olderToast: Toast = {
    id: OLDER,
    text: "Couldn't read the newest version: this is an earlier one.",
    detail,
    // A busy toast with an action can't be dismissed if the read never answers.
    ...(page.busy ? { busy: true } : { problem: true, action: { label: "Try again", run: page.retry, stays: true } }),
  };

  return (
    <>
      <Panels
        headers={{
          main: (
            <>
              <span className="fills" role="heading" aria-level={1}>
                {artifact?.title ?? <AppName />}
              </span>
              {!canEdit && <small className="view-only">View only</small>}
            </>
          ),
          right: (
            <>
              <span className="fills">Code</span>
              {page.html !== undefined && <CopyButton text={page.html} label="Copy code" />}
            </>
          ),
        }}
        right={
          // Always there, so the panel keeps its place and its size while the artifact is made.
          artifact && page.html !== undefined ? (
            <Code bare title={`${artifact.title}: HTML`} code={page.html} language={page.html.length <= MAX_COLORED ? "html" : ""} />
          ) : (
            <div className="alone">
              <p>{artifact ? "" : "Its code shows here once it is made."}</p>
            </div>
          )
        }
      >
        {!artifact ? (
          <div className="alone">
            <p>{canEdit ? "Nothing here yet. Make it with Create, or bring your agent in from Alto's top bar and ask it for something: what it makes shows up here." : "Nothing here yet."}</p>
            {canEdit && <CreateMenu onKind={(kind) => setMaking({ kind })} onFile={(file) => void fromFile(file).then(make, say)} />}
          </div>
        ) : page.html === undefined && page.failed ? (
          <div className="alone" role={page.busy ? "status" : "alert"}>
            {page.busy && <span className="spin" />}
            <p>{detail}</p>
            {!page.busy && (
              <button type="button" className="outline-btn" onClick={page.retry}>
                Try again
              </button>
            )}
          </div>
        ) : (
          <SkeletonReveal loading={page.html === undefined} skeleton={<Skeleton width="100%" height="100%" radius={0} />}>
            <Running html={page.html} version={page.version ?? artifact.version} title={artifact.title} />
          </SkeletonReveal>
        )}
      </Panels>
      <NewArtifact making={making} onClose={() => setMaking(undefined)} onMake={make} />
      <Toasts connection={connection} canEdit={canEdit} toasts={older && older !== dismissed ? [...toasts, olderToast] : toasts} onClose={(id) => (id === OLDER ? setDismissed(older) : setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
  );
}

/** What Alto opened the app on: a file's LiveWorker, nothing (the start page), or why it can't be shown. */
type At = { worker?: LiveWorker; problem?: string };

async function find(): Promise<At> {
  try {
    const file = await alto.liveFile();
    // No file is the start page. A file on this device has no host to keep an artifact: Alto asks for one, or says over the page to sign in.
    if (!file) return {};
    const id = file.actor ?? (await alto.files.open({ kind: "Artifacts" }))?.ids[0];
    return id ? { worker: await alto.liveWorkers.open(id) } : { problem: "Open an artifact from Artifacts' own page." };
  } catch (e) {
    return { problem: e instanceof CloudError && e.code === "no-shell" ? "Open Artifacts from Alto." : errorText(e) };
  }
}

function Page({ worker, problem }: At) {
  if (worker) return <OneArtifact worker={worker} />;
  if (!problem) return <Start />;
  return (
    <div className="alone" role="alert">
      <p>{problem}</p>
    </div>
  );
}

void find().then((at) => createRoot(document.getElementById("root")!).render(<Page {...at} />));
