// /dev/run#<port>.<key>: an app `alto dev` serves on this computer, in dev mode (src/developer/dev-run.ts). The link it
// prints is the only way in, but for the repository's own apps, which the dev server runs from here. It connects as it opens; where the browser blocks that, its fallback asks for a click.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/icon";
import { connect, devRunState, onDevRun, openLink, parseDevLink, type DevRunState } from "../developer/dev-run";
import { frameAllowFor, grantsOf } from "../runtime/permissions/permissions";
import { listRepoApps, runRepoApp, type RepoApp } from "../lib/repo-apps";
import { launch } from "../runtime/sandbox/sandbox";
import { failed, say } from "../lib/say";
import { ghostButton } from "../components/button";
import { appMessage, appStage, appFrame } from "../components/looks";
import { Name } from "../components/file-name";

const devRun = "dev-run fills relative flex-1 min-w-0 min-h-0 flex flex-col";

export function DevRun() {
  // The link's key leaves the address bar at once (history, a shared screen); the tab keeps it for a reload.
  useLayoutEffect(() => {
    const given = parseDevLink(window.location.hash);
    if (window.location.hash) history.replaceState(history.state, "", window.location.pathname);
    openLink(given);
  }, []);
  const state = useSyncExternalStore(onDevRun, devRunState);
  if (!state.link) {
    return (
      // An app alto dev serves: the bar that says it is dev mode, over its frame.
      <div className={devRun}>
        <div className={appMessage}>
          <h2>Open the link alto dev printed</h2>
          <p>
            Run <code>alto dev &lt;folder&gt;</code> in the app&apos;s folder. It prints a link that opens the app here in dev
            mode, while it runs.
          </p>
          {import.meta.env.DEV && <Repository />}
        </div>
      </div>
    );
  }
  return (
    <div className={devRun}>
      {state.app && <DevBar state={state} />}
      {state.app ? <DevFrame key={state.app.bundleId} state={state} /> : <Connect state={state} />}
    </div>
  );
}

/** On the dev server, the repository's apps (lib/repo-apps.ts): a press runs one from its source with `alto dev`, built again on every change to its folder, and opens its link here. */
function Repository() {
  const [apps, setApps] = useState<RepoApp[]>([]);
  useEffect(() => void listRepoApps().then((list) => setApps(list.sort((a, b) => a.name.localeCompare(b.name))), failed), []);
  const run = (app: RepoApp) => {
    say(`Building ${app.name} from the repository…`);
    void runRepoApp(app.dir).then((link) => openLink(parseDevLink(link.slice(link.indexOf("#")))), failed);
  };
  return (
    <div className="flex flex-wrap justify-center gap-2 mt-3" role="group" aria-label="The repository's apps">
      {apps.map((app) => (
        <button key={app.dir} type="button" className={ghostButton} onClick={() => run(app)}>
          <Name>{app.name}</Name>
        </button>
      ))}
    </div>
  );
}

/** Before a build runs: what stands in the way, and the click that connects again (or the fallback's click). */
function Connect({ state }: { state: DevRunState }) {
  const port = state.link!.port;
  const [heading, text] =
    state.status === "click" && state.ask
      ? [state.ask.heading, state.ask.text]
      : state.status === "unreachable"
        ? ["alto dev isn't running for this link", `Nothing answered on port ${port}. Run alto dev <folder> again and open the link it prints. If the browser asked to let Alto reach this computer, allow it.`]
        : state.status === "refused"
          ? ["This isn't alto dev's link", `alto dev on port ${port} runs with another link. Open the link it printed.`]
          : state.status === "stopped"
            ? ["alto dev stopped", state.said ?? "This picks up again when it runs."]
            : ["Connecting to alto dev…", "alto dev serves this app from this computer."];
  return (
    <div className={appMessage}>
      <h2>{heading}</h2>
      <p>{text}</p>
      {state.problem && <p role="alert">{state.problem}</p>}
      {(state.status === "click" || state.again) && (
        <button type="button" onClick={connect}>
          {state.status === "click" && state.ask ? state.ask.button : "Try again"}
        </button>
      )}
    </div>
  );
}

/** Over the running build: that it is dev mode, and whether alto dev still serves it. */
function DevBar({ state }: { state: DevRunState }) {
  const port = state.link!.port;
  const said =
    state.status === "stopped"
      ? (state.said ?? "alto dev stopped. This picks up again when it runs.")
      : state.status === "connecting"
        ? "Connecting to alto dev…"
        : state.status === "connected"
          ? `alto dev on this computer, port ${port}`
          : "alto dev doesn't answer, so new builds don't come here.";
  return (
    <div className="dev-run-bar flex flex-none items-center gap-1.5 h-[33px] py-0 pr-1.5 pl-3 border-b border-b-border text-muted-foreground text-ui" role="status">
      <Icon name="computer" size={14} />
      <span className="dev-run-kind text-foreground font-normal">Dev</span>
      <span className="dev-run-name text-foreground font-normal"><Name>{state.app!.name}</Name></span>
      <span className={`dev-run-said flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap ${state.problem ? " problem text-danger" : ""}`} title={state.problem ?? said}>
        {state.problem ? `${state.problem} The last good build runs.` : said}
      </span>
      {(state.status === "click" || state.again) && (
        <button type="button" className={ghostButton} onClick={connect}>
          {state.status === "click" && state.ask ? state.ask.button : "Connect again"}
        </button>
      )}
    </div>
  );
}

/** The build that runs, in the ordinary sandbox under its did:key; a new build reloads it on the page it was on. */
function DevFrame({ state }: { state: DevRunState }) {
  const app = state.app!;
  const frame = useRef<HTMLIFrameElement>(null);
  const at = useRef<string | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    setLoaded(false);
    setProblem(null);
    let cancelled = false;
    let stop: (() => void) | undefined;
    void grantsOf(app.bundleId).then((grants) => {
      if (cancelled) return;
      iframe.allow = frameAllowFor(app.permissions, grants, app.apis);
      stop = launch(
        iframe,
        app,
        {
          onError: setProblem,
          onAppLoaded: () => setLoaded(true),
          onHide: () => setLoaded(false),
          onLocation: (path) => {
            at.current = path;
          },
        },
        { startPath: at.current, persist: false },
      );
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [app]);
  return (
    // The Dev page's preview stage.
    <div className={appStage}>
      {problem && (
        <div className={appMessage} role="alert">
          <h2><Name>{app.name}</Name> can&apos;t open</h2>
          <p>{problem}</p>
        </div>
      )}
      <iframe
        ref={frame}
        // The app's page never learns this page's address from its referrer (AUI-856).
        referrerPolicy="no-referrer"
        className={`${appFrame}${loaded && !problem ? " loaded [&.loaded]:visible" : ""}`}
        title={app.name}
      />
    </div>
  );
}
