// Opening an app from a page, as Home does (pages/Dashboard.tsx), and Developer's sidebar the same way (pages/Dev.tsx):
// a file opens once it is ready, never over a person who went elsewhere meanwhile, and a store app is added once,
// however often it is clicked. And the store's apps as Home's Store tab and Developer's Chat both list them.
import { useState } from "react";
import { useNavigate } from "react-router";
import { openStoreApp, type CatalogApp } from "./catalog";
import { openApp } from "./files";
import { FILES_APP_DID } from "./files-app";
import { openWhenReady } from "./opening";
import { markOpenStart } from "./sandbox";

/** A list row's line about an app: its description's first sentence, which says what the app is. The rest is on its start page. One line fits about 42 characters. */
export const snippet = (description?: string) => description?.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? description;

/** A store app as a page lists it: whether it is here (added), what its card says, and what opening it does. */
export interface StoreItem {
  app: CatalogApp;
  added: boolean;
  description: string | undefined;
  open: () => void;
}

/** The store's Files app, which Home's dock offers while none is here. */
export const storeFilesApp = (catalog: readonly CatalogApp[]) => catalog.find((c) => c.id === FILES_APP_DID);

export function useOpenApp(fail: (e: unknown) => void) {
  const navigate = useNavigate();
  /** The store apps being added now. */
  const [opening, setOpening] = useState<string[]>([]);
  const go = (liveFileId: string) => openWhenReady(liveFileId, () => navigate(`/apps/${liveFileId}`));
  /** `go`, unless the person went elsewhere (another tab) while the file was looked up: then it doesn't open over them. */
  const goFromHere = () => {
    const at = window.location.href;
    return (liveFileId: string) => void (window.location.href === at && go(liveFileId));
  };
  /** An app opened without a file: a file-based app's open tab or start page; any other's home file, else its last-used file, or a new one. */
  const launch = (appId: string) => openApp(appId).then(goFromHere(), fail);
  /** A store app that isn't here yet: added, then opened, timed from the click; not over a person who left meanwhile. */
  function openFromStore(c: CatalogApp) {
    if (opening.includes(c.id)) return;
    const started = performance.now();
    const at = window.location.pathname;
    setOpening((ids) => [...ids, c.id]);
    void openStoreApp(c)
      .then((id) => {
        if (window.location.pathname !== at) return;
        markOpenStart(started);
        navigate(`/apps/${id}`);
      }, fail)
      .finally(() => setOpening((ids) => ids.filter((other) => other !== c.id)));
  }
  /**
   * The store's apps whose name has `query`, as Home's Store tab and Developer's Chat list them, and what to say when there
   * are none. Files is left out: the dock (and Developer's sidebar) has it. One with a copy here (by bundleId; the first
   * one) opens that copy as All does; any other is added by its first open.
   */
  function storeList(catalog: readonly CatalogApp[], installed: Iterable<{ id: string; bundleId?: string }>, query: string): { items: StoreItem[]; empty: string } {
    const here = [...installed];
    const listed = catalog.filter((c) => c.id !== FILES_APP_DID);
    const needle = query.trim().toLowerCase();
    const items = listed.filter((c) => c.name.toLowerCase().includes(needle)).map((c): StoreItem => {
      const copy = here.find((a) => a.bundleId === c.id);
      return {
        app: c,
        added: Boolean(copy),
        description: snippet(c.needs ? `${c.description} Needs ${c.needs}.` : c.description),
        open: () => (copy ? void launch(copy.id) : openFromStore(c)),
      };
    });
    return { items, empty: listed.length ? "No apps match." : "No apps in the store yet." };
  }
  return { go, goFromHere, launch, openFromStore, opening, storeList };
}
