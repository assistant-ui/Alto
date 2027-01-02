import { useEffect, useRef, useState } from "react";
import type { InstalledApp } from "../../apps/records/model";
import { frameAllowFor, grantsOf } from "../permissions/permissions";
import { launch, type LaunchHandlers, type LaunchOptions } from "./sandbox";

type Setup = Pick<LaunchOptions, "startPath" | "persist" | "liveFile"> & Pick<LaunchHandlers, "onLocation" | "onOpenFile">;

export function useAppFrame(app: InstalledApp | undefined, setup?: () => Setup, restart?: number | InstalledApp) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string>();
  const build = app?.bundleHash ?? app?.hash;
  useEffect(() => {
    const iframe = frame.current;
    if (!app || !iframe) return;
    setLoaded(false);
    setProblem(undefined);
    let gone = false;
    let stop: (() => void) | undefined;
    void grantsOf(app.bundleId).then((grants) => {
      if (gone) return;
      iframe.allow = frameAllowFor(app.permissions, grants, app.apis);
      const { onOpenFile, onLocation, ...options } = setup?.() ?? {};
      stop = launch(iframe, app, {
        onError: setProblem,
        onInterrupted: undefined,
        onInfoWait: undefined,
        onAppLoaded: () => setLoaded(true),
        onHide: () => setLoaded(false),
        onOpenFile,
        onLocation,
      }, options);
    }).catch((e: unknown) => {
      if (!gone) setProblem(e instanceof Error ? e.message : String(e));
    });
    return () => {
      gone = true;
      stop?.();
    };
    // A rename leaves the frame running. Only another build or an explicit restart replaces it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.id, build, restart]);
  return { frame, loaded, problem };
}
