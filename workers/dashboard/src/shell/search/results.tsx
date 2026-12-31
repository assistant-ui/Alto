import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { useNavigate } from "react-router";
import { extOf, oursOf } from "../../components/file-name";
import { folderPicture } from "alto-ui/folder";
import { findByName } from "alto-ui/find";
import { AppIcon } from "../../components/app-icon";
import { Icon, type IconName } from "../../components/icon";
import { useIsMobile } from "../../components/panels";
import { listApps, onAppsChanged } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { useAccount } from "../../account/session";
import { mine } from "../../apps/records/brought";
import { firstPartyDids } from "../../../app-moves";
import { DRAW_ENTRY, isExploreApp, isOurPlace } from "../../apps/catalog/public-apps";
import { useStorePlace } from "../../apps/catalog/store-role";
import { WHATS_NEW_PATH } from "../header/whats-new";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../../developer/dev-store";
import { openApp } from "../../files/opening/open-app";
import { useLiveSessions } from "../../agents/sessions/file-agents";
import { browseAt, openBrowse } from "../../files/browser/open-browse";
import { goAsLink } from "../tabs/navigation/history";
import { openAt, type OpenAt } from "../tabs/opening";
import { useOthers } from "../../apps/catalog/use-others";
import { hostsThat, type useFiles } from "../../files/listing/use-files";
import { docPath, type Doc } from "../../../explore/doc-list";
import { searchName } from "../../../search-names";
import { openSettings } from "../settings/open";
import { type SettingsPane, SETTINGS_FINDS } from "../settings/panes";
import type { DrawnAt } from "../tabs/live-tab";
import { APPS_PATH, STORE, STORE_PATH } from "../tabs/tab-ids";
import { DOCS, DOCS_NAME, PRODUCT_NAME } from "../../name";
import { useTopBarCanHide } from "../header/top-bar";
import { hostLabel } from "../../files/location";
import { folderNames, type HomeFile } from "../../files/listing/entries";
import { openHomeFile } from "../../files/opening/open-file";
import { unlisted } from "../../files/listing/tree";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

/** Of the apps a guest hasn't added, which all work without an account (useOthers). */
const NO_ACCOUNT = "No account needed";

/** The most it lists, and a new tab's page: enough to pick from; more of the name finds the rest. */
export const SHOWN = 50;

/** Whether an app is one of Alto's own, which Explore's pictures are of: another by the same name isn't in them. */
const isOurApp = (did: string) => did === DRAW_ENTRY.id || firstPartyDids(did).length > 1;

/** Customize's, but for a phone, which has neither, and the one there is only where the top bar can be put away. */
const NOT_ON_PHONE = ["Sidebar", "Panels"];
const TOP_BAR = "Top bar";

/**
 * Alto's own places: Settings itself (no pane's name says "settings"), its panes and what is in them as its own field
 * finds them, Customize and what is in that, and Chat. What is in a
 * pane is listed only for a name typed, as in Settings.
 */
const PLACES: ({ key: string; name: string; within?: string; meta: string; glyph: IconName } & Where)[] = [
  { key: "settings", name: "Settings", settings: "ai", meta: `${PRODUCT_NAME}'s settings.`, glyph: "settings-01" },
  ...SETTINGS_FINDS.map((f) => ({ key: f.key, name: f.name, within: f.within, settings: f.pane, setting: f.within && f.name, meta: f.within ? `In Settings, under ${f.within}.` : "A part of Settings.", glyph: f.icon })),
  { key: "customize", name: "Customize", customize: true, meta: "How Alto looks.", glyph: "magic-wand-01" },
  ...["Theme", "Background", "Motion", TOP_BAR, ...NOT_ON_PHONE, "Glass"].map((name) => ({ key: `customize:${name}`, name, within: "Customize", customize: true as const, meta: "In Customize.", glyph: "magic-wand-01" as const })),
  { key: "chat", name: "Chat", path: "/chat", meta: "A conversation with the assistant.", glyph: "message-01" },
];

/** Where a pick goes: a tab (an app's file, or its start page), a page of the shell, a pane of Settings (with a setting in it in view), or Customize. */
export type Where = { tab: string | OpenAt } | { path: string } | { settings: SettingsPane; setting?: string } | { customize: true };
const tabOf = (tab: string | OpenAt | undefined): Where | undefined => (tab ? { tab } : undefined);

/** Something found: its kind, its name, what it is (for a file, where), what Enter does in a word, what its preview is a picture of, when not its icon: a file, a guide, an app that has one, and where it goes. */
export type Hit = { key: string; group: string; name: string; /** One of Alto's own places that has an app's picture: Explore, Library. */ ours?: boolean; /** What a name typed is matched to, when not its name alone. */ finds?: string; ext?: string; within?: string; meta: string; does: string; shows?: { app: string } | { file: HomeFile } | { page: DrawnAt }; icon: { name: string; icon?: string; appKey: string } | IconName; open: () => Promise<Where | undefined> };

/** Whether it is one of Alto's own places or guides, whose name is translated with the page. */
export const isOurs = (h: Hit) => h.ours || (typeof h.icon === "string" && h.group !== "Agents");

/** An app's picture, which is its files' too; or for one of Alto's places its icon, in the room the picture would take. */
export function HitIcon({ icon }: { icon: Hit["icon"] }) {
  if (typeof icon !== "string") return <AppIcon {...icon} />;
  return (
    <span className="grid flex-none place-items-center w-[var(--icon)] h-[var(--icon)]">
      <Icon name={icon} size={16} />
    </span>
  );
}

/** Help's guides and examples, by title: read with the first name typed, as the docs' index is a file of its own. */
function useGuides(on: boolean): { guides: Doc[]; coming: boolean; failed: boolean } {
  const [guides, setGuides] = useState<Doc[] | "failed">();
  useEffect(() => {
    if (on) void import("virtual:docs").then((m) => setGuides(m.default), () => setGuides("failed"));
  }, [on]);
  return { guides: Array.isArray(guides) ? guides : [], coming: on && !guides, failed: on && guides === "failed" };
}

/**
 * Everything a name finds (all there is, for none typed): by kind, in the order the list has them, each kind's best
 * match first. Search lists it, and so does a new tab's page, under its own field.
 * With it, what there is to say of what couldn't be listed (`missing`), and whether what is found is all
 * there is: some may still be on its way (`waiting`), or not listed (`partly`).
 */
export function useFound(query: string | undefined, tree: ReturnType<typeof useFiles>) {
  const { status } = useAccount();
  const signedIn = status === "signed-in";
  const storePlace = useStorePlace();
  const phone = useIsMobile();
  const canHide = useTopBarCanHide();
  const [apps, setApps] = useState<AppSummary[] | Error>([]);
  const [drafts, setDrafts] = useState<DevAppSummary[]>([]);
  const typed = query?.trim() ?? "";
  // What only a name typed finds is read once one is.
  const { others, ...store } = useOthers(apps instanceof Error ? undefined : apps, !!typed);
  const { sessions, ...agents } = useLiveSessions(signedIn && !!typed);
  const { guides, ...help } = useGuides(!!typed);
  useEffect(() => {
    let stale = false;
    // Apps are on this device and come first. Read again as they change: a new tab's page stays as long as its tab.
    const readApps = () =>
      void listApps().then(
        (a) => !stale && setApps(mine(a)),
        (e: unknown) => !stale && setApps(e instanceof Error ? e : new Error(String(e))),
      );
    const readDrafts = () => void listDevApps().then((d) => !stale && setDrafts(d), () => {});
    readApps();
    readDrafts();
    const offApps = onAppsChanged(readApps);
    const offDrafts = onDevAppsChanged(readDrafts);
    return () => {
      stale = true;
      offApps();
      offDrafts();
    };
  }, []);

  const loaded = tree && !(tree instanceof Error) ? tree : undefined;
  const listing = query === undefined ? undefined : loaded;
  const place = (host: string, folder?: string) => [hostLabel(host), ...folderNames(listing?.folders ?? [], folder, host)].join(" › ");
  const files = useMemo(() => (listing?.files ?? []).map((f): Hit => ({
    key: `file:${f.key}`,
    group: "Files",
    name: f.title,
    ours: oursOf(f),
    ext: extOf(f),
    get meta() { return `A ${f.draft ? "draft" : "file"} in ${f.app.name}, on ${place(f.host, f.folder)}.`; },
    does: `Open in ${f.app.name}`,
    icon: { name: f.app.name, icon: f.app.icon, appKey: f.app.key },
    shows: { file: f },
    open: async () => ({ tab: await openHomeFile(f) }),
  })), [listing]);
  const installed = new Set((apps instanceof Error ? [] : apps).map((a) => a.id));
  const app = { group: "Apps", does: "Open" };
  // By kind, in the order the list has them: files last, as there are the most of them.
  const kinds: Hit[][] = [
    [
      ...(apps instanceof Error ? [] : apps).filter((a) => a.bundleId !== storePlace.did && !isExploreApp(a.bundleId)).map((a): Hit => ({ ...app, key: `app:${a.id}`, name: a.name, ours: isOurPlace(a.bundleId), finds: searchName(a.name, a.bundleId), meta: a.description && a.description !== a.name ? a.description : "An app.", icon: { name: a.name, icon: a.icon, appKey: a.key }, ...(isOurApp(a.bundleId) && { shows: { app: a.name } }), open: async () => tabOf(await openApp(a.id)) })),
      // The store, by the names it had too.
      { ...app, key: "app:store", name: storePlace.name, ours: storePlace.ours, finds: `${storePlace.name} ${STORE.name} App Store`, meta: "Apps to add to Alto.", icon: storePlace, open: async () => ({ path: STORE_PATH }) },
      { ...app, key: "app:apps", name: "Apps", meta: "Every app, yours and the ones you haven't added.", icon: "grid-view", open: async () => ({ path: APPS_PATH }) },
    ],
    typed ? others.map((o): Hit => ({ key: `other:${o.did}`, group: status === "signed-out" ? NO_ACCOUNT : "Not added yet", name: o.name, ours: isOurPlace(o.did), finds: searchName(o.name, o.did), meta: o.description || "An app.", does: "Add and open", icon: { name: o.name, icon: o.icon, appKey: o.did }, shows: { app: o.name }, open: async () => tabOf(await o.open()) })) : [],
    // A dev app put on the home screen is that app there (an App hit), not a draft, as Home and Developer count it.
    drafts.filter((d) => !promotedApp(d, installed)).map((d) => ({ key: `draft:${d.id}`, group: "App drafts", name: d.name, meta: "A draft in Dev.", does: "Open in Dev", icon: { name: d.name, icon: d.icon, appKey: d.id }, open: async () => ({ path: `/dev/${d.id}` }) })),
    PLACES.filter((p) => (typed || !p.within) && !(p.within === "Customize" && ((phone && NOT_ON_PHONE.includes(p.name)) || (!canHide && p.name === TOP_BAR)))).map(({ key, name, within, meta, glyph, ...to }) => ({ key: `place:${key}`, group: "Settings", name, within, meta, does: "Open", icon: glyph, open: async () => to })),
    typed ? [
      { key: "place:docs", group: "Help", name: DOCS_NAME, finds: `${DOCS_NAME}, Alto docs, help & docs, documentation guides support`, meta: "Guides for using Alto and building apps.", does: "Open", icon: "book-open-01", open: async () => ({ path: DOCS }) },
      { key: "place:troubleshooting", group: "Help", name: "Troubleshooting", finds: "Troubleshooting fix a problem", meta: "Find a missing file, check a save or get back into Alto.", does: "Open", icon: "help-circle", shows: { page: `${DOCS}/troubleshooting` }, open: async () => ({ path: `${DOCS}/troubleshooting` }) },
      { key: "place:whats-new", group: "Help", name: "What's new", finds: "What's new, whats new changelog release notes updates", meta: `What changed in ${PRODUCT_NAME}, day by day.`, does: "Open", icon: "sparkles", open: async () => ({ path: WHATS_NEW_PATH }) },
      ...guides.filter((d) => d.slug !== "troubleshooting").map((d): Hit => ({ key: `guide:${d.slug}`, group: "Help", name: d.title, meta: d.summary, does: "Open", icon: "book-open-01", shows: { page: docPath(d) }, open: async () => ({ path: docPath(d) }) })),
    ] : [],
    sessions.map((s) => ({ key: `session:${s.id}`, group: "Agents", name: s.name, meta: "An agent session.", does: "Open", icon: "robot-01", open: async () => ({ path: `/agents/${s.id}` }) })),
    // Trash is the Alto cloud's: its page.
    signedIn ? [{ key: "place:trash", group: "Files", name: "Trash", meta: "What you deleted, kept 30 days.", does: "Open", icon: "delete-02", open: async () => ({ path: "/trash" }) }] : [],
    typed ? (loaded?.folders ?? []).map((d): Hit => ({ key: `folder:${d.host}:${d.id}`, group: "Folders", name: d.name, get meta() { return `A folder on ${place(d.host, d.parent)}.`; }, does: "Open", icon: { name: d.name, icon: folderPicture(d, undefined, true), appKey: d.id }, open: async () => tabOf(await openBrowse(browseAt(d.host, d.id))) })) : [],
    files,
  ];
  // Each kind keeps its own order (Home's for files: the last opened first) until a name is typed, then its best match
  // is first.
  const found = kinds.flatMap((kind) => (typed ? findByName<Hit>(kind, typed, (h) => h.finds ?? h.name, (h) => h.ext && `.${h.ext}`) : kind));
  const missing = [
    apps instanceof Error && `Couldn't list your apps: ${apps.message}`,
    store.failed && "Couldn't list the apps you haven't added.",
    agents.failed && "Couldn't list your agent sessions.",
    help.failed && "Couldn't list the guides.",
    tree instanceof Error ? `Couldn't list your files: ${tree.message}` : unlisted(loaded) && `Some files aren't here: ${unlisted(loaded)}`,
  ].filter((text) => typeof text === "string");
  return { found, typed, missing, waiting: store.coming || agents.coming || help.coming || !tree || hostsThat(loaded, "loading").length > 0, partly: !loaded || !!unlisted(loaded) || store.failed || agents.failed || help.failed };
}

/** Goes where a pick goes: a pane of Settings, a page of the shell, or a tab. */
export function goTo(to: Exclude<Where, { customize: true }>, navigate: ReturnType<typeof useNavigate>) {
  if ("settings" in to) openSettings(to.settings, to.setting);
  else if ("path" in to) goAsLink(to.path, navigate);
  else openAt(typeof to.tab === "string" ? { id: to.tab } : to.tab, navigate);
}

/** The words where a name finds nothing: none while something is on its way, which may yet have it. */
export function NothingFound({ search: { typed, waiting, partly } }: { search: Pick<ReturnType<typeof useFound>, "typed" | "waiting" | "partly"> }) {
  if (waiting) return null;
  return partly ? <p>Nothing found so far for {quotedName(typed, 80)}.</p> : <p>Nothing here is called {quotedName(typed, 80)}. Search looks at names, not at what's in files.</p>;
}

/** The result the keys are on, and what is being opened: only the newest pick counts, till the words change or the page goes. */
export function useSelection(words: string | undefined, found: Hit[], prefix: string, done: (to: Where) => void, fail: (e: unknown) => void) {
  const [picked, setPicked] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const newest = useRef<object>(undefined);
  useLayoutEffect(() => () => ((newest.current = undefined), setOpening(undefined)), [words]);
  const shown = found.slice(0, SHOWN);
  // A result pushed out of view must not give its Enter to another one.
  const pick = picked === undefined ? 0 : shown.findIndex((h) => h.key === picked);
  const on = shown[pick];

  const open = async (h: Pick<Hit, "key" | "open">) => {
    if (opening === h.key) return;
    const mine = (newest.current = {});
    setOpening(h.key);
    const end = (then: () => void) => newest.current === mine && (setOpening(undefined), then());
    await h.open().then((to) => end(() => to && done(to)), (e) => end(() => fail(e)));
  };

  const move = (key: "ArrowDown" | "ArrowUp") => {
    if (!shown.length) return;
    const i = key === "ArrowDown" ? (pick + 1) % shown.length : (pick <= 0 ? shown.length : pick) - 1;
    setPicked(shown[i]!.key);
    document.getElementById(`${prefix}-${i}`)?.scrollIntoView({ block: "nearest" });
  };
  return { shown, setPicked, pick, on, opening, open, move };
}
