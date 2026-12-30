import { lazy, useEffect, useState, type ReactNode } from "react";
import { errorText, LazyPart } from "../../components/error-boundary";
import { ConfirmDialog } from "../../components/home-sheets";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu";
import { listApps, onAppsChanged } from "../../apps/records/store";
import { removeDevApp } from "../dev-apps";
import { deleteDraftText, promotedApp, type DevApp } from "../dev-store";
import { promoteDevApp } from "../../agents/tools/tools";
import { useOpenApp } from "../../files/opening/use-open-app";
import { say, sayWhile } from "../../shell/panels/say";
import { NO_FLUSH } from "./editor";

const ReleaseKeyDialog = lazy(() => import("../release-key-dialog"));

/**
 * What More has for a draft, in its header here and beside Chat (draft-beside.tsx): put it on Home, or update it there, and
 * delete it. `element` draws the menu while it is open, with `more` in it, and the question before a delete. `onStatus` hears
 * what went wrong with a delete or with opening the app on Home, `onGone` that the draft is deleted. `promoted`: its app on Home.
 */
export function useDraftMenu({ app, flush = NO_FLUSH, onStatus, onGone }: { app: DevApp | undefined; flush?: { current: () => Promise<void> }; onStatus: (text: string) => void; onGone: () => void }) {
  const { launch } = useOpenApp((e) => onStatus(errorText(e)));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  /** What the question before a delete says, while it is asked. */
  const [deleting, setDeleting] = useState<string>();
  const [keying, setKeying] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  useEffect(() => {
    let stale = false;
    const load = () => void listApps().then((list) => !stale && setInstalled(new Set(list.map((a) => a.id))), () => {});
    load();
    const off = onAppsChanged(load);
    return () => {
      stale = true;
      off();
    };
  }, []);
  const promoted = app && promotedApp(app, installed);
  const promote = async () => {
    setPromoting(true);
    const { id, name } = app!;
    const over = sayWhile(promoted ? `Updating ${name} on the home screen…` : `Adding ${name} to the home screen…`);
    try {
      // The home screen gets what's in the editor, not the last autosave.
      await flush.current();
      const r = await promoteDevApp(id);
      say(r.updated ? `Updated ${r.name} on the home screen` : `Added ${r.name} to the home screen`);
    } catch (e) {
      say(`Could not put ${name} on the home screen: ${errorText(e)}`, true);
    } finally {
      over();
      setPromoting(false);
    }
  };
  const element = (more?: ReactNode) => app && (
    <>
      {anchor && (
        <Menu label={app.name} anchor={anchor} align="end" onClose={() => setAnchor(null)}>
          <MenuItem icon="add-01" disabled={promoting} onClick={() => void promote()}>
            {promoted ? "Update home screen app" : "Add to home screen"}
          </MenuItem>
          {promoted && <MenuItem icon="arrow-up-right-01" onClick={() => void launch(promoted)}>Open installed</MenuItem>}
          <MenuItem icon="square-lock-02" onClick={() => setKeying(true)}>Release key…</MenuItem>
          {more}
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => void deleteDraftText(app).then(setDeleting, (e: unknown) => onStatus(errorText(e)))}>Delete</MenuItem>
        </Menu>
      )}
      {keying && (
        <LazyPart name="release-key" title="Release key">
          <ReleaseKeyDialog draft={app} onClose={() => setKeying(false)} />
        </LazyPart>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${app.name}?`}
          text={deleting}
          action="Delete"
          onClose={() => setDeleting(undefined)}
          onConfirm={() => {
            setDeleting(undefined);
            void removeDevApp(app.id).then(onGone, (e: unknown) => onStatus(errorText(e)));
          }}
        />
      )}
    </>
  );
  return { promoted, isOpen: !!anchor, toggle: (at: HTMLElement) => setAnchor((now) => (now === at ? null : at)), element };
}
