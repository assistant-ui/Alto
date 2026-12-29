// The one way an app is forked (apps/fork/fork.ts), on every screen that offers it: its confirm (forkConfirm) first, then the
// fork, which opens as Home opens an app, and, when the person owns files of the original, the offer to fork those too
// (filesForkConfirm). The only caller of forkApp, so no screen forks without asking (Alto's pre-push check holds that).
// The shell alone calls it (new-app.tsx useNewApp), so a fork that opens takes no screen's dialog away with it.
import { useRef, useState } from "react";
import { getApp } from "../records/store";
import type { AppSummary, InstalledApp } from "../records/model";
import { openApp, openMakesFile } from "../../files/opening/open-app";
import { failed } from "../../lib/say";
import { LazyPart } from "../../components/error-boundary";
import { ConfirmDialog } from "../../components/home-sheets";
import { type Question } from "../../components/file-name";

type Ask = Question & { decline?: string; run: () => Promise<void>; n: number; cancel?: () => void };

/**
 * `start(app, open)`: asks, then forks; it answers whether it was forked (false: the person cancelled), and rejects when
 * that fails. The fork then goes to `open`, by the tab id to go to: at once, with the files offer over it, but an app
 * whose first open makes a file (files/opening/open-app.ts openMakesFile) only after the offer is answered, so it opens on the copies of
 * the person's own and not on an empty one beside them. `onError`: the files couldn't be copied, or the fork couldn't open.
 * Render `dialog`.
 */
export function useForkFlow({ onError }: { onError: (e: unknown) => void }) {
  const [ask, setAsk] = useState<Ask>();
  const asks = useRef(0);
  const start = async (app: Pick<InstalledApp, "id" | "name" | "bundleId">, open: (tab: string) => void) => {
    // Loaded on first use: the header's New app has it too, and has no other use for it.
    const { filesForkConfirm, forkApp, forkConfirm, forkFiles, ownedFiles } = await import("./fork");
    return new Promise<boolean>((resolve, reject) => {
      setAsk({
        ...forkConfirm(app),
        n: ++asks.current,
        run: async () => {
          let fork: AppSummary;
          try {
            fork = await forkApp(app.id);
          } catch (e) {
            reject(e);
            return;
          }
          resolve(true);
          const show = () => void openApp(fork.id).then((tab) => tab && open(tab), onError);
          const made = await getApp(fork.id);
          const waits = !made || openMakesFile(made);
          if (!waits) show();
          const original = await getApp(app.id);
          // The fork is made; that its files can't be offered now is said, not asked about.
          const files = original ? await ownedFiles(original).catch((e: unknown) => (failed(e), [])) : [];
          if (!files.length) return waits ? show() : undefined;
          setAsk({
            ...filesForkConfirm(files.length, fork),
            // The fork is made already: a no is to its files alone.
            decline: "Not now",
            n: ++asks.current,
            run: () => forkFiles(app.id, files, fork.id).finally(waits ? show : undefined),
            cancel: waits ? show : undefined,
          });
        },
        // Closed: cancelled, unless the fork was made or failed already (a later resolve is a no-op).
        cancel: () => resolve(false),
      });
    });
  };
  const closeAsk = () => {
    const mine = ask;
    mine?.cancel?.();
    setAsk((a) => (a === mine ? undefined : a));
  };
  const dialog = ask && (
    // Each confirm is its own dialog: a closing one's late close event never closes the next. One that fails is a no.
    <LazyPart key={ask.n} name="fork" title="The question" onFail={closeAsk}>
      <ConfirmDialog
        title={ask.title}
        names={ask.names}
        text={ask.text}
        action={ask.action}
        harmless
        decline={ask.decline}
        onClose={closeAsk}
        onConfirm={() => {
          const mine = ask;
          // From here on it answers by itself: a dialog that fails meanwhile says no to nothing.
          mine.cancel = undefined;
          const done = () => setAsk((a) => (a === mine ? undefined : a));
          return mine.run().then(done, (e: unknown) => {
            done();
            onError(e);
          });
        }}
      />
    </LazyPart>
  );
  return { start, dialog };
}
