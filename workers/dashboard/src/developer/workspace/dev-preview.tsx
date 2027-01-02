import { useEffect, useRef, useState } from "react";
import type { InstalledApp } from "../../apps/records/model";
import { bundleDevApp } from "../dev-apps";
import { type DevApp } from "../dev-store";
import { whenWritten } from "../../apps/drafts/draft-writes";
import { getLogs, markRunning, pushLog } from "../../runtime/sandbox/logs";
import { changerNames } from "../../apps/drafts/draft-changers";
import { newPlacement } from "../../runtime/sandbox/origins";
import { launch } from "../../runtime/sandbox/sandbox";
import { sha256Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { errorLine, appLoading, appStage, appFrame } from "../../components/looks";

/** The dev app as it is now, built and signed, for launch. Throws why it can't be built, such as with no index.html. */
async function runOf(app: DevApp): Promise<InstalledApp> {
  const { bundle: bytes, key, did } = await bundleDevApp(app);
  const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const run: InstalledApp = {
    id: app.id,
    key,
    bundleId: did,
    name: app.name,
    size: bundle.byteLength,
    addedAt: app.createdAt,
    bundle,
    hash: await sha256Hex(bundle),
    changedBy: await changerNames(app),
  };
  // Placed up front: a preview isn't stored, so bootTarget couldn't keep a placement it made.
  return Object.assign(run, await newPlacement(run));
}

/**
 * Runs the dev app; rebuilds its bundle and reloads on every change, one an app makes once that app is done
 * (draft-writes.ts): until then what ran before runs on. Each new `restart` starts it over at once, at `at`, or at its first
 * page without one. `onPath` hears each page it is on.
 */
export function DevPreview({ app, restart, at, onPath }: { app: DevApp; restart: number; at?: string; onPath?: (path: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lastPath = useRef<string | undefined>(undefined);
  const restarted = useRef(restart);
  const heard = useRef(onPath);
  heard.current = onPath;
  const [waits, setWaits] = useState(false);
  /** Ends what runs now. */
  const end = useRef<() => void>(undefined);
  useEffect(() => () => end.current?.(), []);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;
    const pressed = restarted.current !== restart;
    if (pressed) {
      restarted.current = restart;
      lastPath.current = at;
    }
    let cancelled = false;
    const gone = new AbortController();
    // Coalesce bursts of writes (an agent writing several files).
    const t = setTimeout(async () => {
      if (!pressed) {
        const said = setTimeout(() => setWaits(true), 300);
        await whenWritten(app.id, gone.signal);
        clearTimeout(said);
        if (cancelled) return;
      }
      setWaits(false);
      let run: InstalledApp | undefined;
      let failed = "";
      try {
        run = await runOf(app);
      } catch (e) {
        failed = e instanceof Error ? e.message : String(e);
      }
      // A newer save has a run of its own.
      if (cancelled) return;
      // However the build went, what ran before is over.
      end.current?.();
      setProblem(failed || null);
      if (!run) {
        iframe.contentWindow?.location.replace("about:blank");
        setLoaded(false);
        pushLog(app.id, { level: "error", text: failed, time: Date.now() });
        // It is open here, so its log is there to read.
        end.current = markRunning(app.id);
        return;
      }
      // What the log has so far is of an earlier run, wherever that was: this one starts below it.
      if (getLogs(app.id).length) pushLog(app.id, { level: "system", text: "Reloaded", time: Date.now() });
      end.current = launch(
        iframe,
        run,
        {
          onError: setProblem,
          onInterrupted: undefined,
          onInfoWait: undefined,
          onAppLoaded: () => setLoaded(true),
          onHide: () => {},
          onLocation: (p) => {
            lastPath.current = p;
            heard.current?.(p);
          },
        },
        { startPath: lastPath.current, persist: false },
      );
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
      gone.abort();
    };
    // Files change only with updatedAt; renames and promotes don't reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.id, app.updatedAt, restart]);

  return (
    <div className={appStage}>
      {waits && !loaded && !problem && (
        <div className={appLoading} role="status">
          Being changed. It starts when that is done.
        </div>
      )}
      {problem && (
        <div className={`${appLoading} ${errorLine}`} role="alert">
          {problem}
        </div>
      )}
      <iframe
        ref={frame}
        // The app's page never learns this page's address from its referrer (AUI-856).
        referrerPolicy="no-referrer"
        className={`${appFrame}${loaded && !problem ? " loaded [&.loaded]:visible" : ""}`}
        title={`${app.name} preview`}
      />
    </div>
  );
}
