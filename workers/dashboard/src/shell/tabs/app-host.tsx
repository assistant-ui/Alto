import { activeAppId } from "./navigation/addresses";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { listApps, onAppsChanged } from "../../apps/records/store";
import { LINGER_MS, leaveFrame } from "../../runtime/sandbox/leave-frame";
import {
  clearTabBadges,
  bringTabsBack,
  closeTab,
  putTabAway,
  getTabInfo,
  frameGone,
  frameKept,
  isAwake,
  setTabInfo,
  syncVisibleTabs,
  useAwakeTabs,
  useTabs,
} from "./tabs";
import { closeSide, sideNow } from "../windows/windows";
import { useOpenings } from "./opening";
import { allLiveFiles, filesOfOthers, listLiveFiles, onLiveFilesChanged } from "../../files/livefile/records";
import { isBuiltinId } from "./tab-ids";
import { leftByPress, othersHere, personNow, useAccount } from "../../account/session";
import { unsavedTabs } from "./close-ask";
import { tabInfoOf } from "./tab-info";
import { SideWindow } from "../windows/side-window";
import { TabPane } from "./tab-pane";

/** The tabs whose file was cleared from this device while the page was closed to somebody else: what is written there is nowhere else, so they stay for their person, to copy. */
const goneMeanwhile = new Set<string>();

/**
 * Open tabs' panes. Only active, side-window, start-page, and recently used
 * ("awake", src/shell/tabs/tabs.ts) app tabs keep an iframe mounted; older or idle
 * background app tabs hibernate with zero renderer processes and wake behind
 * what shows when selected. Rendered by Layout so route changes never unmount
 * awake frames.
 */
export function AppHost({ side, children }: { side?: string; /** Drawn over the panes, beside the active one: a draft (draft-beside.tsx). */ children?: ReactNode }) {
  const tabs = useTabs();
  const awake = useAwakeTabs();
  const rawOpenings = useOpenings();
  const active = activeAppId(useLocation().pathname);
  const navigate = useNavigate();
  const awakeSet = new Set(awake);
  // Files opening or hibernated tabs waking (src/shell/tabs/opening.ts): their panes load behind what shows.
  const openings = rawOpenings.filter((id) => id !== active && id !== side && !awakeSet.has(id));
  const openingSet = new Set(openings);

  useLayoutEffect(() => {
    syncVisibleTabs([active, side].filter((id): id is string => Boolean(id)), rawOpenings);
  }, [active, side, rawOpenings]);

  // Another tab of this browser signed out, or someone else in: this page goes on, but the badges were the person's before.
  const account = useAccount();
  const user = account.status === "signed-in" ? account.user.id : account.status === "signed-out" ? null : undefined;
  const lastUser = useRef(user);
  useEffect(() => {
    if (user === undefined || user === lastUser.current) return;
    if (lastUser.current) clearTabBadges();
    lastUser.current = user;
  }, [user]);

  // Tabs of deleted live files close, and those of another account's files are put away until it is signed in again. But one with
  // work that isn't saved stays while nobody is, unless they pressed Sign out: its person's sign-in ended as they wrote, and it would be lost. Sleeping tabs keep their header name, icon and tooltip fresh from IndexedDB.
  useEffect(() => {
    const sync = () => {
      const person = personNow();
      void Promise.all([listLiveFiles(), listApps(), allLiveFiles(), filesOfOthers()]).then(async ([liveFiles, apps, all, gone]) => {
        const held = person === null && !leftByPress() ? await unsavedTabs(tabs.filter((t) => gone.has(t))) : undefined;
        // Another is here meanwhile, or somebody is back: the files are told as changed for them.
        if (personNow() !== person) return;
        const others = held?.size ? new Set([...gone].filter((id) => !held.has(id))) : gone;
        const byFile = new Map(liveFiles.map((g) => [g.id, g]));
        const here = new Set(all.map((g) => g.id));
        // Somebody else is here, and this page waits for its own person (sign-in/keep-open.ts): it stays as they left it.
        if (othersHere()) return tabs.forEach((t) => !isBuiltinId(t) && !here.has(t) && goneMeanwhile.add(t));
        const side = sideNow();
        if (side && others.has(side)) closeSide();
        const byApp = new Map(apps.map((a) => [a.id, a]));
        for (const t of tabs) {
          if (isBuiltinId(t)) continue;
          const g = byFile.get(t);
          if (!g) {
            if (goneMeanwhile.has(t)) continue;
            if (!here.has(t)) closeTab(t);
            else if (others.has(t)) putTabAway(t);
            else continue;
            // The route's own tab: its pane goes with it, so Home (an /apps/ link from another device, Back onto a
            // deleted file).
            if (activeAppId(window.location.pathname) === t) navigate("/", { replace: true });
            continue;
          }
          if (!isAwake(t) || !getTabInfo(t)) {
            const app = byApp.get(g.app);
            if (app) {
              setTabInfo(t, tabInfoOf(app, g, liveFiles));
            }
          }
        }
        bringTabsBack(person, (id) => byFile.has(id), (id) => !here.has(id));
      });
    };
    sync();
    const offApps = onAppsChanged(sync);
    const offLiveFiles = onLiveFilesChanged(sync);
    return () => {
      offApps();
      offLiveFiles();
    };
  }, [tabs]);

  // Keep mounted panes in stable DOM insertion order so waking a middle tab from `openings` into `awake` (or dragging
  // tabs to reorder them) never moves a connected <iframe> in the DOM, which would reload it. Include `rawOpenings`
  // until AppRoute's layout effect moves an opening file into `tabs` and clears `opened(id)`.
  const wanted = new Set<string>();
  for (const id of tabs) {
    if (isBuiltinId(id) || id === active || id === side || awakeSet.has(id) || openingSet.has(id)) wanted.add(id);
  }
  for (const id of rawOpenings) wanted.add(id);
  const orderRef = useRef<string[]>([]);
  const inner = useRef<HTMLDivElement>(null);
  // A pane that goes (its tab closed or put to sleep) stays mounted, hidden, for LINGER_MS: the app's own autosave
  // (Markdown's, Frame's, half a second after the last edit) runs and commits while its frame is alive. Some browsers
  // (WebKit) drop a write the page starts as its frame is removed.
  const lingering = useRef(new Map<string, number>());
  /** Then its frames leave (leaveFrame), and it is unmounted once they have: whether they have, by pane. */
  const leaving = useRef(new Map<string, { gone: boolean }>());
  /** How often each pane was opened again too late to be the one that lingered: a new one then. */
  const renewed = useRef(new Map<string, number>());
  /** How often each pane was opened again while it lingered. */
  const reopens = useRef(new Map<string, number>());
  const [, wake] = useState(0);
  const now = Date.now();
  for (const id of orderRef.current) if (!wanted.has(id) && !lingering.current.has(id)) lingering.current.set(id, now + LINGER_MS);
  for (const id of [...lingering.current.keys()]) {
    // Wanted again in time (its tab reopened): the same frame, so what it still has in flight holds it again. It is an
    // open all the same, which takes an update that is ready (AppPane's `reopens`).
    const left = leaving.current.get(id);
    if (wanted.has(id) && !left) {
      frameKept(id);
      reopens.current.set(id, (reopens.current.get(id) ?? 0) + 1);
    } else if (left && (left.gone || wanted.has(id))) {
      frameGone(id);
      reopens.current.delete(id);
      if (wanted.has(id)) renewed.current.set(id, (renewed.current.get(id) ?? 0) + 1);
    } else continue;
    leaving.current.delete(id);
    lingering.current.delete(id);
  }
  const mounted = orderRef.current.filter((id) => wanted.has(id) || lingering.current.has(id));
  for (const id of wanted) if (!mounted.includes(id)) mounted.push(id);
  orderRef.current = mounted;
  useEffect(() => {
    if (!lingering.current.size) return;
    const waits = [...lingering.current].filter(([id]) => !leaving.current.has(id));
    if (!waits.length) return;
    const timer = setTimeout(() => {
      for (const [id, until] of waits) {
        if (until > Date.now()) continue;
        const now = { gone: false };
        leaving.current.set(id, now);
        const frames = inner.current!.querySelectorAll<HTMLIFrameElement>(`.app-pane[data-app-id="${CSS.escape(id)}"] iframe`);
        void Promise.all([...frames].map(leaveFrame)).then(() => ((now.gone = true), wake((n) => n + 1)));
      }
      // The next one's wait.
      wake((n) => n + 1);
    }, Math.max(0, Math.min(...waits.map(([, until]) => until)) - Date.now()) + 10);
    return () => clearTimeout(timer);
  });

  return (
    // Open apps. Always mounted, so app frames survive navigation; hidden unless the route is an app tab. Inactive
    // frames keep their size, so their scroll positions survive too. They fill what is under the header, edge to edge:
    // the header's line is all there is between (layout.tsx). A new tab's page and an app's start page (.page-pane) reach up under the header, but not beside
    // a side window, whose bar is at the host's top; they are over the shell's wallpaper, so this is clear under them.
    // `--page-top` is the header's height to them, asked of this element alone: a rule for what is in one with a :has() has Chrome style all of it again each
    // time an element is put in it or taken out.
    <div className={`app-host absolute top-[var(--header-h)] [&:has(.page-pane.active):not(:has(.side-bar))]:top-0 right-[var(--safe-right)] bottom-0 left-[var(--safe-left)] bg-background invisible pointer-events-none ${active ? " active [&:is(.home-tab,_.app-tab)]:bg-selected [&.active]:visible [&.active]:pointer-events-auto" : ""} [&:has(.page-pane.active:not(.side))]:bg-transparent group-data-all-tabs/main:bg-transparent [--page-top:var(--header-h)] [&:is(:not(:has(.page-pane.active)),:has(.side-bar))]:[--page-top:0px] [&_.page-pane]:[--header-h:var(--page-top)]`} aria-hidden={active ? undefined : true}>
      {/* Clear of the sides already, so what is in it counts them as nothing. */}
      <div ref={inner} className="app-host-inner [--safe-left:0px] [--safe-right:0px] absolute inset-0 overflow-hidden bg-background [&:has(.page-pane.active:not(.side))]:bg-transparent group-data-all-tabs/main:bg-transparent">
        {mounted.map((id) => (
          <TabPane key={`${id} ${renewed.current.get(id) ?? 0}`} id={id} active={id === active || id === side} side={id === side} behind={openingSet.has(id)} reopens={reopens.current.get(id)} />
        ))}
        {openings.length > 0 && <div className="app-cover absolute inset-0 -z-1 visible bg-background pointer-events-none" />}
        {side && <SideWindow id={side} />}
        {children}
      </div>
    </div>
  );
}
