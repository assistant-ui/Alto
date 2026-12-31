// Opening an app from a page, as Home does, and Developer's sidebar the same way:
// a file opens once it is ready, never over a person who went elsewhere meanwhile, and a store app is added once,
// however often it is clicked.
import { useState } from "react";
import { useNavigate } from "react-router";
import { openStoreApp, type CatalogApp } from "../../apps/catalog/catalog";
import { openApp } from "./open-app";
import { openAt, type OpenAt, markOpenStart } from "../../shell/tabs/opening";
import { stillHere } from "../../shell/tabs/navigation/still-here";
import { looksUp } from "../../platform/telemetry/timing-watch";

export function useOpenApp(fail: (e: unknown) => void) {
  const navigate = useNavigate();
  /** The store apps being added now. */
  const [opening, setOpening] = useState<string[]>([]);
  const go = (to: string | OpenAt) => openAt(typeof to === "string" ? { id: to } : to, navigate);
  /** `go`, unless the person went elsewhere (another tab) while the file was looked up: then it doesn't open over them. Nothing to open (openApp's no) opens nothing. */
  const goFromHere = () => {
    const still = stillHere();
    const found = looksUp();
    return (to: string | OpenAt | undefined) => {
      if (!to || !still()) return;
      found(typeof to === "string" ? to : to.id);
      go(to);
    };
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
        if (!id || window.location.pathname !== at) return;
        markOpenStart(started);
        navigate(`/apps/${id}`);
      }, fail)
      .finally(() => setOpening((ids) => ids.filter((other) => other !== c.id)));
  }
  return { go, goFromHere, launch, openFromStore };
}
