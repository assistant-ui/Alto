// The ways to get a new app: Create on a new tab's page and New › App in Browse (its New app dialog, start-dialog.tsx) and Home's Add menu.
import { createContext, lazy, useContext, useRef, useState } from "react";
import { LazyPart } from "../components/error-boundary";
import { useNavigate } from "react-router";
import type { AppSummary } from "./records/model";
import { openAt } from "../lib/opening";
import { useOpenApp } from "../files/opening/use-open-app";
import { AGENTS_DOCS } from "../name";
import { useAccount } from "../account/session";
import { signIn } from "../account/sign-in/sign-in";
import { useAppFilePicker } from "./install/drop-to-install";
import type { IconName } from "../components/icon";
import { useForkFlow } from "./fork/fork-flow";

const CreateAppDialog = lazy(() => import("./create-app-dialog"));
const StartDialog = lazy(() => import("./start/start-dialog"));
const AddAppSheet = lazy(() => import("../components/home-sheets").then((m) => ({ default: m.AddAppSheet })));

/**
 * Each way, and the dialogs they open: render `dialogs`. The shell alone calls it (Layout), as a fork goes on away
 * from what asked for it (fork-flow.tsx has the order of its steps); the pages in it have it from there (useAddMenu).
 */
export function useNewApp() {
  const navigate = useNavigate();
  const account = useAccount().status;
  const file = useAppFilePicker();
  const [sheet, setSheet] = useState<"start" | "create" | "url" | null>(null);
  // What goes wrong once a fork is made (fork-flow.tsx) is an alert: what asked for it has closed, so nothing else shows it.
  const fail = (e: unknown) => window.alert(e instanceof Error ? e.message : String(e));
  const { goFromHere } = useOpenApp(fail);
  const flow = useForkFlow({ onError: fail });
  /** Forks `app` and opens the fork (fork-flow.tsx). False when they cancel; rejects when the fork fails. */
  const fork = (app: Pick<AppSummary, "id" | "name" | "bundleId">) => flow.start(app, goFromHere());
  const close = () => setSheet(null);
  const start = () => setSheet("start");
  const create = () => setSheet("create");
  const fromUrl = () => setSheet("url");
  // The assistant's page is a member's: signed out, sign-in comes first and comes back to it.
  const assistant = () => void (account === "signed-out" ? signIn("/chat") : navigate("/chat"));
  const withAgents = () => void window.open(AGENTS_DOCS, "_blank", "noopener,noreferrer");
  const actions: { icon: IconName; label: string; onClick: () => void }[] = [
    { icon: "pencil-edit-02", label: "Create app", onClick: create },
    { icon: "link-01", label: "Open by URL", onClick: fromUrl },
    { icon: "file-01", label: "App file", onClick: file.pick },
    { icon: "git-branch", label: "Build with agents", onClick: withAgents },
  ];
  /** The ways besides the dialog's two large ones. */
  const more = actions.slice(1);
  const acts = { start, create, assistant, fromUrl, fromFile: file.pick, withAgents, fork };
  return {
    ...acts,
    acts: useSame(acts),
    dialogs: (
      <>
        {file.input}
        {flow.dialog}
        <LazyPart name="new-app" title="The dialog" resetOn={sheet} onFail={close}>
          {sheet === "start" && (
            <StartDialog
              onClose={close}
              onScratch={create}
              onAssistant={assistant}
              onCopy={fork}
              more={more}
            />
          )}
          {sheet === "create" && (
            // A new app is a draft: it opens in Developer, and is on Home once it is added from there.
            <CreateAppDialog
              onClose={close}
              onSubmit={async (name, made) => {
                const { createDevApp } = await import("../developer/dev-apps");
                navigate(`/dev/${(await createDevApp(name, "html", made)).id}`);
              }}
            />
          )}
          {sheet === "url" && (
            <AddAppSheet
              onClose={close}
              onSubmit={async (url) => {
                const { openRemoteApp } = await import("../lib/remote-apps");
                const { id } = await openRemoteApp(url);
                openAt({ id }, navigate);
              }}
            />
          )}
        </LazyPart>
      </>
    ),
  };
}

/** `acts` as one object for as long as its component is there, each doing what the newest does: what has them from a context isn't drawn again with every render of the shell. */
function useSame<T extends Record<string, (...args: never[]) => unknown>>(acts: T): T {
  const now = useRef(acts);
  now.current = acts;
  return useState(() => Object.fromEntries(Object.keys(acts).map((name) => [name, (...args: never[]) => now.current[name]!(...args)])) as T)[0];
}

/** The shell's useNewApp, for a page or an app's pane in it. */
export const AddMenu = createContext<ReturnType<typeof useNewApp>["acts"] | null>(null);
export const useAddMenu = () => useContext(AddMenu)!;
