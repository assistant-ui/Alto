import { useEffect, useMemo, useState } from "react";
import type { Toast } from "alto-ui/kit/toasts";
import { Icon } from "../../components/icon";
import { useAppUpdate } from "../../platform/desktop/alto-desktop";
import { applyUpdate, dismissUpdate, usePwa } from "../../shell/pwa";

/** What moves Alto to the new version that waits, if one does. Alto Desktop's own goes first: it brings the page's with it. `dismissed`: its toast was put away, and it waits among the notifications (shell/notices). `seen`: they saw it there. */
export function useUpdate(): { label: string; run: () => void | Promise<void>; desktop: boolean; dismissed: boolean; seen: boolean } | undefined {
  const pwa = usePwa();
  const restart = useAppUpdate();
  if (restart) return { label: "Restart to update", run: restart, desktop: true, dismissed: pwa.desktopDismissed, seen: pwa.desktopSeen };
  return pwa.updateReady ? { label: "Reload to update", run: applyUpdate, desktop: false, dismissed: pwa.updateDismissed, seen: pwa.updateSeen } : undefined;
}

/** Its id among the shell's toasts, whose own count from 1. */
const ID = 0;
/** With nothing in use the page moves by itself, in less than this (applyWhenQuiet): no toast flashes by before that. */
const BY_ITSELF_MS = 2000;

/** A new version waits, as a toast that stays until it is pressed or put away. Over an open app there is none: it would cover the app's own controls, and the update waits among the notifications. */
export function useUpdateToast(overApp: boolean): { toast?: Toast; onClose: () => void } {
  const update = useUpdate();
  const waits = !!update && !update.dismissed;
  const [shown, setShown] = useState(false);
  const [updating, setUpdating] = useState(false);
  useEffect(() => {
    if (!waits) return setShown(false), setUpdating(false);
    const timer = setTimeout(() => setShown(true), BY_ITSELF_MS);
    return () => clearTimeout(timer);
  }, [waits]);
  const desktop = !!update?.desktop;
  const run = update?.run;
  const toast = useMemo((): Toast | undefined => {
    if (!waits || !shown || overApp) return undefined;
    if (updating) return { id: ID, busy: true, text: "Updating…" };
    return {
      id: ID,
      text: "Update available",
      ...(desktop && { detail: "Running agents go on" }),
      media: <Icon name="refresh" size={18} />,
      action: { label: desktop ? "Restart" : "Update", run: () => {
          setUpdating(true);
          // Alto Desktop may stay as it is, such as while an agent waits for an answer: then it can be pressed again.
          void Promise.resolve(run!()).catch(() => {}).then(() => desktop && setUpdating(false));
        }, stays: true },
    };
  }, [waits, shown, overApp, updating, desktop, run]);
  return { toast, onClose: () => dismissUpdate(desktop) };
}
