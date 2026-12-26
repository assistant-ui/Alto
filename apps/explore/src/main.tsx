// Explore, the app: the store's list, an app's details in a sheet, and a search over them, in the landing page's own parts
// (workers/dashboard/explore). The list is there at once from this build, then as alto-os.com has it now. Adding is
// Alto's: this app names the one the person pressed, and hears which of its list they have.
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { alto, CloudError } from "@alto-os/sdk";
import built from "virtual:store-apps";
import "../../../workers/dashboard/explore/ds/tokens.css";
import "../../../workers/dashboard/explore/ds/bundle.css";
import "../../../workers/dashboard/explore/explore.css";
import "../../../workers/dashboard/explore/dark.css";
import "./app.css";
import { moreRows, toolsOf } from "./shell";
import { AppDetails, AppSheet, type App } from "../../../workers/dashboard/explore/AppDetails";
import { Apps } from "../../../workers/dashboard/explore/Apps";
import { AppIcon } from "../../../workers/dashboard/explore/AppIcon";
import { Button, IconButton, SearchDialog } from "../../../workers/dashboard/explore/ds";
import { AppPreview } from "../../../workers/dashboard/explore/AppPreview";
import { LANGUAGES, detected } from "../../../workers/dashboard/explore/strings";
import { STORE_NAME } from "../../../workers/dashboard/src/name";

const LIST = "https://alto-os.com/explore/list.json";
const t = LANGUAGES.find((l) => l.code === detected)!.strings;

function Explore() {
  const [list, setList] = useState<App[]>(built);
  /** What Alto adds to it for this person. Undefined: not told, as before this app is their store. */
  const [more, setMore] = useState<App[]>();
  const apps = useMemo(() => [...list, ...(more ?? []).filter((m) => !list.some((a) => a.did === m.did))], [list, more]);
  const [here, setHere] = useState<ReadonlySet<string>>(new Set());
  /** The apps Alto is reading or asking about now, by their DIDs. */
  const [asking, setAsking] = useState<string[]>([]);
  const [detail, setDetail] = useState<App>();
  const [detailed, setDetailed] = useState(false);
  const [finding, setFinding] = useState(false);
  const [problem, setProblem] = useState<{ text: string; settings?: true }>();
  useEffect(() => {
    // Without it, the list this build came with stands.
    void fetch(LIST)
      .then((res) => (res.ok ? (res.json() as Promise<{ apps?: App[] }>) : undefined))
      .then((read) => read?.apps?.length && setList(read.apps), () => {});
  }, []);
  // Picked as the store while it was open: asked again when the person is back in it.
  const [turn, setTurn] = useState(0);
  const told = !!more;
  useEffect(() => {
    if (told) return;
    void moreRows().then((rows) => rows && setMore(rows));
    const back = () => setTurn((n) => n + 1);
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [told, turn]);
  useEffect(() => alto.onInstalled(apps.map((a) => a.did), (dids) => setHere(new Set(dids))), [apps]);

  const add = (app: App) => {
    if (asking.includes(app.did)) return;
    setProblem(undefined);
    setAsking((dids) => [...dids, app.did]);
    alto
      .install(app.did)
      .catch((e: unknown) => {
        const code = e instanceof CloudError ? e.code : undefined;
        if (code === "not-store") setProblem({ text: `Pick ${STORE_NAME} as your store in Settings, under Roles, to add apps from here.`, settings: true });
        else if (code !== "declined") setProblem({ text: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => setAsking((dids) => dids.filter((d) => d !== app.did)));
  };
  const show = (app: App) => (setDetail(app), setDetailed(true));
  const added = (app: App) => here.has(app.did);
  const adding = (app: App) => asking.includes(app.did);
  const byId = new Map(apps.map((app) => [`app-${app.did}`, app]));
  const found = (item: { id?: string }) => byId.get(item.id!);
  return (
    <main className="ex-main">
      {problem && (
        <p className="explore-problem" role="alert">
          {problem.text}
          {problem.settings && (
            <Button variant="outline" size="sm" onClick={() => void alto.openSettings()}>
              Settings
            </Button>
          )}
        </p>
      )}
      <Apps apps={apps} t={t} open={add} onDetails={show} added={added} adding={adding} end={<IconButton icon="search-01" label={t.searchAlto} onClick={() => setFinding(true)} />} />
      <SearchDialog
        label={t.searchAlto}
        placeholder={t.searchAlto}
        emptyLabel={t.noMatch}
        groups={[{ label: t.apps, items: apps.map((app) => ({ id: `app-${app.did}`, label: app.name, keywords: [app.description, app.finds ?? ""], media: <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={20} /> })) }]}
        preview={(item: { id?: string }) => (found(item) ? <AppPreview app={found(item)!} t={t} /> : null)}
        onSelect={(item: { id?: string }) => found(item) && show(found(item)!)}
        open={finding}
        onClose={() => setFinding(false)}
      />
      <AppSheet open={detailed} onClose={() => setDetailed(false)} t={t}>
        {detail && <AppDetails app={detail} t={t} added={added(detail)} adding={adding(detail)} add={() => add(detail)} tools={toolsOf} />}
      </AppSheet>
    </main>
  );
}

const dark = matchMedia("(prefers-color-scheme: dark)");
const paint = () => (document.documentElement.dataset.theme = dark.matches ? "dark" : "light");
paint();
dark.addEventListener("change", paint);
document.documentElement.lang = detected;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Explore />
  </StrictMode>,
);
