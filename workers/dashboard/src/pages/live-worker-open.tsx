import { useEffect, useState } from "react";
import { SkeletonWait } from "../components/skeleton-reveal";
import { useLocation, useNavigate } from "react-router";
import { loadAccount } from "../account/session";
import { personHere } from "../account/person-here";
import { listApps } from "../apps/records/store";
import { openedHere } from "../apps/install/opened";
import { signIn } from "../account/sign-in/sign-in";
import { liveFileForLiveWorker } from "../files/opening/open-file";
import { listLiveFiles } from "../files/livefile/records";
import { fileAtHost } from "../files/opening/host-file";
import { addHost } from "../runtime/live-workers/saved-hosts";
import { pageWait, shareOpen } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { hostInSentence } from "../files/location";
import { installRef } from "../files/file-app";

// A file's link by its LiveWorker id: /apps/<host>-<Class>-<key>[/<page>], as `alto host new` prints it and as an
// agent or another device knows a file. /apps/ otherwise names this device's live file, which a
// LiveWorker id never is, so the link opens here as Home and the Files app open a host's file: this device's live file
// for it (made the first time, its app got from what the host names when it isn't here), then its tab, on the link's
// page. A host this shell isn't signed in to is offered to add (back here after); the cloud, to sign in.

type State =
  | { kind: "opening" }
  | { kind: "add-host"; host: string }
  | { kind: "sign-in" }
  | { kind: "unreachable"; host: string }
  | { kind: "error"; message: string; host?: string };

/** What to type to add a host by its name in ids: https, except on this machine (a host in development). */
const hostAddress = (host: string) => (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : host);

export function LiveWorkerOpen({ id, page }: { id: string; page?: string }) {
  const { signInLabel } = useCloudSignIn();
  const navigate = useNavigate();
  const { search, hash } = useLocation();
  const [state, setState] = useState<State>({ kind: "opening" });
  // Try again after the host or the cloud couldn't be reached.
  const [attempt, setAttempt] = useState(0);
  const here = `/apps/${id}${page ?? ""}${search}${hash}`;

  useEffect(() => {
    let dead = false;
    (async (): Promise<State | undefined> => {
      const go = (liveFile: string) => void navigate(`/apps/${liveFile}${page ?? ""}${search}${hash}`, { replace: true });
      // Opened here before: its live file.
      const had = (await listLiveFiles()).find((g) => g.actor === id && !g.actors);
      if (had) return go(had.id);
      await loadAccount();
      const who = personHere();
      const at = await fileAtHost(id, attempt > 0);
      if ("no" in at) {
        if (at.no === "sign-in") return { kind: "sign-in" };
        if (at.no === "add-host") return { kind: "add-host", host: at.host };
        if (at.no === "unreachable") return { kind: "unreachable", host: at.host };
        if (at.no === "unavailable") return { kind: "error", message: "The Alto cloud is not available here." };
        if (at.no === "refused") return { kind: "error", host: at.host, message: `${at.host} no longer takes this device's sign-in.` };
        return { kind: "error", message: `Nothing at this link on ${hostInSentence(at.host)}, or it isn't yours.` };
      }
      const { file } = at;
      const here = (await listApps()).find((a) => a.bundleId === file.app.did);
      if (here) await openedHere(here.id, "link");
      const app = here ?? (await installRef(file.app, "link"));
      if (dead) return;
      return go(await liveFileForLiveWorker(app, id, "link", file.title, who));
    })().then(
      (s) => !dead && s && setState(s),
      (e: unknown) => !dead && setState({ kind: "error", message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      dead = true;
    };
    // The link is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, attempt]);

  const add = (host: string) =>
    addHost(hostAddress(host), here).catch((e: unknown) => setState({ kind: "error", host, message: e instanceof Error ? e.message : String(e) }));

  if (state.kind === "add-host") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Add {state.host} to open this file</h2>
        <p>The file is on {state.host}, and this device isn't signed in there yet. Add it, then the file opens.</p>
        <button type="button" onClick={() => void add(state.host)}>
          Add {state.host}
        </button>
      </div>
    );
  }
  if (state.kind === "sign-in") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Sign in to open this file</h2>
        <p>It's in the Alto cloud.</p>
        <button type="button" onClick={() => signIn(here)}>
          {signInLabel}
        </button>
      </div>
    );
  }
  if (state.kind === "unreachable") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Couldn't reach {hostInSentence(state.host)}</h2>
        <p>The file may well be there. Try again in a moment.</p>
        <button type="button" onClick={() => (setState({ kind: "opening" }), setAttempt((n) => n + 1))}>
          Try again
        </button>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this file</h2>
        <p>{state.message}</p>
        {state.host && (
          <button type="button" onClick={() => void add(state.host!)}>
            Sign in to {state.host} again
          </button>
        )}
      </div>
    );
  }
  return (
    <SkeletonWait label="Opening the file" className={pageWait} />
  );
}
