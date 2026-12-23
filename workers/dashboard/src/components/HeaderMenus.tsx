import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { notifications, signOut, type CloudNotice } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { useAccounts } from "../lib/accounts";
import { appWithBundleId, type InstalledApp } from "../lib/apps";
import { setDefaultHost } from "../lib/live-workers/saved-hosts";
import { CLOUD } from "../lib/live-workers/model";
import { grantsOf, requestPermission } from "../lib/permissions";
import { shownName } from "../lib/shown-name";
import { useStoreAccess } from "../lib/catalog";
import { setHomeView, useHomeView } from "../lib/home-view";
import { applyUpdate, isIosSafari, isStandalone, promptInstall, usePwa } from "../lib/pwa";
import { openQuickOpen, openSettings } from "../lib/sandbox";
import { IconButton } from "./Button";
import { useAddMenu } from "./NewApp";
import { Tooltip } from "./Tooltip";
import { THEMES, onThemeChanged, setTheme, theme } from "../lib/theme";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { Avatar } from "./Avatar";
import { Menu, MenuItem, MenuLabel, MenuSeparator, MenuSub } from "./Menu";
import { SHOW_IOS_HINT } from "./PwaPrompts";
import type { GooeyAction } from "./GooeyPlus";
import { HelpGoo, TipsBar } from "./Help";
import { LegalLinks } from "./LegalLinks";
import { Icon } from "./Icon";
import { waited } from "../lib/stale-chunks";
import { barWords, floatBar, headerMenu } from "./looks";



/** One of the header's pair while signed out (Log in, Create): a 32px pill, and on a phone a 28px round one for its icon. */
const pairButton = "flex-none inline-flex items-center justify-center h-8 py-0 px-3.5 border-0 rounded-full text-ui leading-ui font-normal whitespace-nowrap [transition:background-color_80ms_ease-out] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 max-desk:size-7 max-desk:p-0 max-desk:text-(color:--bar-icon) max-desk:hover:bg-(color:--bar-hover)!";

/**
 * Signed out, first Log in and Create (the New app dialog). Then Search, while Home's tips are on their
 * lit bulb (components/Help.tsx TipsBar), and the person: the first signed-in account's face or letters, or a guest's.
 * Under it is Alto's menu (AltoMenu), whose Help lets its
 * actions out from under the account's bar (components/Help.tsx HelpGoo). With `nav`, the sidebar is open and has
 * Search and the person (NavSidebar.tsx): neither is here. On a `phone` the person is in the sidebar's sheet, and the
 * header's buttons are flat, a row of icons as Agentbase's phone has.
 */
export function HeaderMenus({ onHome, nav, phone }: { onHome: boolean; nav?: boolean; phone?: boolean }) {
  // On a phone the person is in the sidebar's sheet, with Alto's menu: the header keeps Search.
  const person = !nav && !phone;
  const { accounts, cloud } = useAccounts();
  const add = useAddMenu();
  const button = useRef<HTMLButtonElement>(null);
  /** Alto's menu, under the account's button. */
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  // Help is Home's: another page (Back by a key or a swipe) closes it, as it closes a menu (Menu.tsx).
  useEffect(() => {
    if (!onHome) setHelp(false);
  }, [onHome]);
  const first = accounts[0];
  // Signed in nowhere, the person is a guest.
  const who = first?.label ?? "Guest";
  return (
    <>
      {cloud.status === "signed-out" && (
        // Signed out: Log in and Create, out in the header rather than in the menu, a pair as the landing page's bar has
        // them: the same height, shape and words' size, Log in outlined and Create the one filled button. On a phone
        // each is its icon alone, flat as the header's others are. What Alto is, is Explore, in the sidebar.
        <>
          <button type="button" className={`${pairButton} bg-(color:--bar-surface) text-foreground [box-shadow:inset_0_0_0_1px_var(--border)] hover:bg-hover max-desk:shadow-none! max-desk:bg-transparent!`} aria-label="Log in" onClick={() => void signIn()}>
            <span className="hidden max-desk:contents">
              <Icon name="login-01" size={16} />
            </span>
            <span className={barWords}>Log in</span>
          </button>
          <button type="button" className={`${pairButton} bg-solid text-background hover:bg-foreground max-desk:bg-transparent! max-desk:text-(color:--bar-icon)!`} aria-label="Create" aria-haspopup="dialog" onClick={add.start}>
            <span className="hidden max-desk:contents">
              <Icon name="add-01" size={16} />
            </span>
            <span className={barWords}>Create</span>
          </button>
        </>
      )}
      {!nav && (
        <div className={floatBar}>
          <Tooltip side="bottom" shortcut="mod+k" trigger={<IconButton label="Search" icon="search-01" onClick={openQuickOpen} />}>
            Search
          </Tooltip>
        </div>
      )}
      {onHome && <TipsBar />}
      {/* The account menu's Help (components/Help.tsx HelpGoo): a bar's size, surface and ink, so its actions are of
         the header's bars, as far apart as they are (6px). The blobs' shadow is the bars' (--kit-shadow-pill), cast
         after the goo runs them together. It has no plus: it lies under the account's bar, at the end its face is at,
         until the menu's Help lets the actions out from under it. */}
      {person && (
        <div className={`${floatBar} account-bar relative`}>
          {onHome && (
            <HelpGoo
              open={help}
              onClose={(refocus) => {
                setHelp(false);
                // Escape or a pick: the keyboard goes back to the account's button, as from its menu.
                if (refocus) button.current?.focus();
              }}
            />
          )}
          <Tooltip
            side="bottom"
            trigger={
              // The person's button: their face or letters in the ink. Their name is its tip, and in the menu.
              <button
                ref={button}
                className="header-avatar flex items-center justify-center w-7 h-7 p-0 border-none rounded-full bg-transparent [transition:background-color_80ms_ease-out] [&_.avatar]:w-6 [&_.avatar]:h-6 [&_.avatar]:border-none [&_.avatar]:bg-foreground [&_.avatar]:text-background [&_.avatar]:text-[length:10px] [&&.header-avatar]:[&:is(:hover,_[aria-expanded='true'])]:bg-(color:--bar-hover) focus-visible:outline-none focus-visible:[box-shadow:0_0_0_2px_var(--muted)]"
                aria-label={first ? `${PRODUCT_NAME} menu: ${first.label}` : `${PRODUCT_NAME} menu: not signed in`}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
              >
                <Avatar label={who} image={first?.image} text={who.slice(0, 2)} />
              </button>
            }
          >
            {first?.label ?? "Account"}
          </Tooltip>
        </div>
      )}
      {person && open && <AltoMenu anchor={button.current} onHome={onHome} onClose={() => setOpen(false)} onHelp={() => setHelp(true)} />}
    </>
  );
}

/**
 * Alto's menu, laid out after aiellie.apps' (apps/apps/src/me.tsx): in one section the accounts the shell is signed in
 * to, the default one checked, Manage accounts (in Settings) and Sign in or Sign out of the Alto Cloud (where it has a
 * sign-in); then Reload to update (while a new version waits), Settings, Agents (signed in), on Home Help, and
 * Install Alto (Chromium's install dialog, or the iOS hint); the
 * notifications apps sent; and, beside the version, the theme. Help is `onHelp`, the header's, which lets its actions out
 * from under the account's bar. Without it this is the sidebar's (NavSidebar.tsx), which has Agents as a row and Install
 * beside the person: neither is here, and Help, on every page, is a menu beside this one with `help`'s rows and then the
 * privacy policy and the terms, which are not at the menu's foot.
 */
export function AltoMenu({ anchor, align = "end", onHome, onClose, onHelp, help = [] }: { anchor: HTMLElement | null; align?: "start" | "end"; onHome: boolean; onClose: () => void; onHelp?: () => void; help?: GooeyAction[] }) {
  const { accounts, cloud, saved } = useAccounts();
  const navigate = useNavigate();
  const { canInstall, updateReady } = usePwa();
  const installable = canInstall || (isIosSafari() && !isStandalone());
  const shown = useSyncExternalStore(onThemeChanged, theme);
  return (
    <Menu label={PRODUCT_NAME} anchor={anchor} align={align} width={220} className={headerMenu} onClose={onClose}>
      {accounts.length > 0 && (
        <>
          <MenuLabel>Accounts</MenuLabel>
          {/* Every account and what is done with them, in one section. All are signed in at once: the checked one is the default, where new files go. */}
          {accounts.map((a) => (
            <MenuItem key={a.host} media={<Avatar label={a.label} image={a.image} />} checked={saved?.default === a.host} onClick={() => void setDefaultHost(a.host)}>
              {a.label}
            </MenuItem>
          ))}
        </>
      )}
      <MenuItem icon="user-multiple" onClick={() => openSettings("accounts")}>
        Manage accounts
      </MenuItem>
      {cloud.status === "signed-out" && (
        <MenuItem icon="login-01" onClick={() => void signIn()}>
          Sign in
        </MenuItem>
      )}
      {cloud.status === "signed-in" && (
        <MenuItem icon="logout-01" onClick={() => void signOut()}>
          {/* Of several, it signs out of the Alto Cloud's alone. */}
          {accounts.length > 1 ? `Sign out of ${accounts.find((a) => a.host === CLOUD)?.label}` : "Sign out"}
        </MenuItem>
      )}
      <MenuSeparator />
      {updateReady && (
        <MenuItem icon="refresh" onClick={applyUpdate}>
          Reload to update
        </MenuItem>
      )}
      <MenuItem icon="settings-01" onClick={() => openSettings()}>
        Settings
      </MenuItem>
      {cloud.status === "signed-in" && onHelp && (
        <MenuItem icon="robot-01" onClick={() => navigate("/agents")}>
          Agents
        </MenuItem>
      )}
      {onHome && onHelp && (
        <MenuItem icon="help-circle" onClick={onHelp}>
          Help
        </MenuItem>
      )}
      {!onHelp && (
        <MenuSub label="Help" icon="help-circle">
          {help.map((a) => (
            <MenuItem key={a.label} icon={a.icon} onClick={() => a.onClick(null)}>
              {a.label}
            </MenuItem>
          ))}
          {help.length > 0 && <MenuSeparator />}
          <MenuItem icon="square-lock-02" onClick={() => navigate("/privacy")}>
            Privacy policy
          </MenuItem>
          <MenuItem icon="file-01" onClick={() => navigate("/terms")}>
            Terms
          </MenuItem>
        </MenuSub>
      )}
      {installable && onHelp && (
        <MenuItem icon="download-01" onClick={() => (canInstall ? void promptInstall() : void window.dispatchEvent(new Event(SHOW_IOS_HINT)))}>
          Install {PRODUCT_NAME}
        </MenuItem>
      )}
      <MenuSeparator />
      {cloud.status === "signed-in" && (
        <Notifications
          open={(path) => {
            onClose();
            navigate(path);
          }}
          close={onClose}
        />
      )}
      {/* The version, and the theme beside it. */}
      <div className="menu-foot flex items-center justify-between gap-2 pr-1">
        <MenuLabel>{PRODUCT_NAME} {PRODUCT_VERSION}</MenuLabel>
        {/* Menu items to the arrow keys, but a choice here keeps the menu open, so the change shows under it. */}
        <div className="theme-toggle flex gap-0.5 p-0.5 rounded-full bg-muted [&>button]:grid [&>button]:place-items-center [&>button]:w-7 [&>button]:h-6 [&>button]:p-0 [&>button]:border-none [&>button]:rounded-full [&>button]:bg-transparent [&>button]:text-ink-subtle [&>button:hover]:text-ink [&>button[aria-checked='true']]:bg-popover [&&.theme-toggle]:[&>button[aria-checked='true']]:text-ink [&>button[aria-checked='true']]:[box-shadow:0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0_/_0.06)] [&>button:focus-visible]:[outline:2px_solid_var(--ring)] [&>button:focus-visible]:outline-offset-1" role="group" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="menuitemradio"
              aria-checked={shown === t.value}
              aria-label={t.label}
              title={t.label}
              tabIndex={-1}
              onClick={() => setTheme(t.value)}
            >
              <Icon name={t.icon} size={14} />
            </button>
          ))}
        </div>
      </div>
      {onHelp && (
        <div className="menu-legal flex gap-3 px-2 pb-1.5 text-caption leading-caption text-(color:--menu-subtle) [&_a]:text-inherit [&_a]:no-underline [&_a:is(:hover,_:focus-visible)]:underline [&_a]:outline-none">
          <LegalLinks menu />
        </div>
      )}
    </Menu>
  );
}

const SETS = [{ value: "store", label: "Store", icon: "store-01" }] as const;

const SHOWS = [
  { value: "grid", label: "Icons", icon: "grid-view" },
  { value: "list", label: "List", icon: "left-to-right-list-bullet" },
] as const;
/**
 * What Home shows and how (lib/home-view.ts), as a menu's rows, after aiellie.apps' Apps (apps/apps/src/apps.tsx View).
 * First, for the App Store's members, its apps as a set: a row, checked while it is on: a press shows the set in Home's
 * place, and another puts Home back. (The library was one too: it is a page now, pages/Library.tsx.) Then a row a
 * setting, each with its choices in a menu beside it: as icons or a list; their order; and their icons' size. For the
 * View menu, and Home's own on its ground (pages/Dashboard.tsx), which opens the App Store itself, so it has no Store
 * row (`noStore`).
 */
export function ViewRows({ noStore }: { noStore?: boolean }) {
  const view = useHomeView();
  const { sets, sort, size } = view;
  // The store is for its members: for anyone else it isn't offered, nor shown (pages/Dashboard.tsx).
  const store = useStoreAccess();
  return (
    <>
      {SETS.filter((s) => (store && !noStore) || s.value !== "store").map((s) => (
        <MenuItem key={s.value} icon={s.icon} checked={sets[0] === s.value} onClick={() => setHomeView({ sets: sets[0] === s.value ? [] : [s.value] })}>
          {s.label}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuSub label="Show as" icon="grid-view">
        {SHOWS.map((s) => (
          // Home's own: the other views are icons always.
          <MenuItem key={s.value} icon={s.icon} checked={view.show === s.value} onClick={() => setHomeView({ show: s.value, sets: [] })}>
            {s.label}
          </MenuItem>
        ))}
      </MenuSub>
      <MenuSub label="Sort by" icon="layout-align-left">
        <MenuItem checked={sort === "manual"} onClick={() => setHomeView({ sort: "manual" })}>
          Your order
        </MenuItem>
        <MenuItem checked={sort === "name"} onClick={() => setHomeView({ sort: "name" })}>
          Name
        </MenuItem>
      </MenuSub>
      <MenuSub label="Icon size" icon="layout-align-bottom">
        {(["small", "medium", "large"] as const).map((to) => (
          <MenuItem key={to} checked={size === to} onClick={() => setHomeView({ size: to })}>
            {to[0].toUpperCase() + to.slice(1)}
          </MenuItem>
        ))}
      </MenuSub>
    </>
  );
}
/** The View menu, under View in the picked apps' bar on Home (pages/Dashboard.tsx): Clear filters at its end puts Home back to how it starts. */
export function ViewMenu({ anchor, align = "end", onClose }: { anchor: HTMLElement | null; align?: "start" | "end"; onClose: () => void }) {
  const view = useHomeView();
  const changed = view.sets.length > 0 || view.show !== "grid" || view.sort !== "manual" || view.size !== "medium";
  return (
    <Menu label="View" anchor={anchor} align={align} width={200} className={headerMenu} onClose={onClose}>
      <ViewRows />
      <MenuSeparator />
      <MenuItem icon="cancel-01" disabled={!changed} onClick={() => setHomeView({ sets: [], show: "grid", sort: "manual", size: "medium" })}>
        Clear filters
      </MenuItem>
    </Menu>
  );
}

/**
 * The cloud's notifications to the person: what apps sent them (alto.notify()), and Alto's own, each under the name
 * of the app it is from ("From Tasks": the words are the app's). An app never allowed notifications has one line, Alto's
 * (`held`), with the question; one Alto can't ask about here has none. One with a path (a file filling up, an app's notice, an invite: Home, where it waits) opens it when tapped. An app that lists
 * "notifications" in alto.apis and was never asked is asked from its newest notice here (src/lib/push.ts). None (or
 * still loading): no section at all.
 */
function Notifications({ open, close }: { open: (path: string) => void; close: () => void }) {
  const [notes, setNotes] = useState<(CloudNotice & { appName?: string; ask?: InstalledApp })[] | null>(null);
  useEffect(() => {
    void notifications()
      .then(async (list) => {
        const asked = new Set<string>();
        const out = [];
        for (const n of list.slice(0, 8)) {
          const app = await appWithBundleId(n.app).catch(() => undefined);
          const ask = app?.apis?.includes("notifications") && !asked.has(n.app) && (await grantsOf(n.app).catch(() => ({ notifications: "unread" }) as const)).notifications === undefined ? app : undefined;
          asked.add(n.app);
          if (n.held && !ask) continue;
          out.push({ ...n, appName: app?.name, ...(ask ? { ask } : {}) });
        }
        return out;
      })
      .then(setNotes, () => setNotes([]));
  }, []);
  if (!notes?.length) return null;
  return (
    <>
      <MenuLabel>Notifications</MenuLabel>
      <div className="header-menu-notes py-0 px-2">
        <ul className="account-notes mt-0 mx-0 mb-1.5 p-0 list-none grid gap-1.5 [&_li]:grid [&_span]:text-muted-foreground [&_span]:text-caption">
          {notes.map((n) => {
            const text = (
              <>
                {(n.appName || !n.own) && (
                  <span>
                    {n.held || n.own ? "" : "From "}
                    {n.appName ? shownName(n.appName, n.app) : "an app that isn’t on this device"}
                  </span>
                )}
                <strong>{n.title}</strong>
                {n.body && <span>{n.body}</span>}
              </>
            );
            return (
              <li key={`${n.at}-${n.title}`}>
                {n.path ? (
                  // A notice that opens its file: the whole notice is the button.
                  <button type="button" className="account-note-open grid h-auto p-0 border-0 [background:none] text-inherit [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-start whitespace-normal cursor-pointer" onClick={() => open(n.path!)}>
                    {text}
                  </button>
                ) : (
                  text
                )}
                {n.ask && (
                  // An app's ask to push its notices, under its newest notice.
                  <button
                    type="button"
                    className="account-note-allow justify-self-start h-auto mt-0.5 p-0 border-0 [background:none] text-[var(--accent,inherit)] text-caption underline cursor-pointer"
                    onClick={() => {
                      close();
                      void waited(requestPermission(n.ask!, "notifications"));
                    }}
                  >
                    Allow notifications from {shownName(n.ask.name, n.ask.bundleId)}…
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <MenuSeparator />
    </>
  );
}
