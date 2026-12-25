import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { useNavigate } from "react-router";
import { isUnread, notifications, signOut, type CloudNotice } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { useAccounts } from "../lib/accounts";
import { appWithBundleId, type InstalledApp } from "../lib/apps";
import { setDefaultHost } from "../lib/live-workers/saved-hosts";
import { CLOUD } from "../lib/live-workers/model";
import { grantsOf, requestPermission } from "../lib/permissions";
import { shownName } from "../lib/shown-name";
import { earlierHome, restoreEarlier } from "../lib/home-sync";
import { setHomeView, useHomeView } from "../lib/home-view";
import { applyUpdate, useInstall, usePwa } from "../lib/pwa";
import { openSettings } from "../lib/sandbox";
import { Button } from "./Button";
import { NewAppMenu, useAddMenu } from "./NewApp";
import { SearchButton } from "./SearchButton";
import { Tooltip } from "./Tooltip";
import { THEMES, onThemeChanged, setTheme, theme } from "../lib/theme";
import { PRODUCT_NAME, PRODUCT_VERSION } from "../name";
import { Avatar } from "./Avatar";
import { Menu, MenuChoices, MenuItem, MenuLabel, MenuSeparator, MenuSub, MenuWords } from "./Menu";
import type { GooeyAction } from "./GooeyPlus";
import { HelpGoo, TipsBar } from "./Help";
import { LEGAL } from "./LegalLinks";
import { Icon } from "./Icon";
import { waited } from "../lib/stale-chunks";
import { barButton, headerBar } from "./looks";



/** Create beside Log in in the header while signed out, on a wide screen: as wide and as light as the outlined one. */
const pairButton = "py-0! px-3.5! font-normal!";

/**
 * Signed out, first Log in and Create (the New app dialog). Then, while Home's tips are on, their
 * lit bulb (components/Help.tsx TipsBar), and the person: the first signed-in account's face or letters, or a guest's.
 * Under it is Alto's menu (AltoMenu), whose Help lets its
 * actions out from under the account's bar (components/Help.tsx HelpGoo). With `nav`, the sidebar is open and has
 * the person (NavSidebar.tsx). Search is beside the sidebar's toggle; on a `phone` it is here, the person is in the
 * sidebar's sheet, and the header's buttons are flat, a row of icons as Agentbase's phone has.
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
  // Signed in nowhere, the person is a guest, unless that couldn't be read just now.
  const who = first?.label ?? (isUnread(cloud) ? "Account" : "Guest");
  return (
    <>
      {cloud.status === "signed-out" && (
        // Signed out: Log in and Create, out in the header rather than in the menu, a pair as the landing page's bar has
        // them: the same height, shape and words' size, Log in outlined and Create the one filled button. On a phone
        // each is its icon alone, flat as the header's others are. What Alto is, is Explore, in the sidebar.
        <>
          {phone ? (
            <>
              <div className={headerBar}>
                <button type="button" className={barButton} aria-label="Log in" onClick={() => void signIn()}>
                  <Icon name="login-01" size={16} />
                </button>
              </div>
              <NewAppMenu start={add.start} />
            </>
          ) : (
            <>
              <Button outlined className="[--button-ground:var(--bar-surface)]" onClick={() => void signIn()}>
                Log in
              </Button>
              <Button className={pairButton} aria-haspopup="dialog" onClick={add.start}>
                Create
              </Button>
            </>
          )}
        </>
      )}
      {phone && (
        <div className={headerBar}>
          <SearchButton />
        </div>
      )}
      {onHome && <TipsBar />}
      {/* The account menu's Help (components/Help.tsx HelpGoo): a bar's size, surface and ink, so its actions are of
         the header's bars, as far apart as they are (6px). The blobs' shadow is the bars' (--kit-shadow-pill), cast
         after the goo runs them together. It has no plus: it lies under the account's bar, at the end its face is at,
         until the menu's Help lets the actions out from under it. */}
      {person && (
        <div className={`${headerBar} account-bar relative`}>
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
                aria-label={first ? `${PRODUCT_NAME} menu: ${first.label}` : `${PRODUCT_NAME} menu: ${isUnread(cloud) ? "can't check your sign-in" : "not signed in"}`}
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
      {person && open && <AltoMenu anchor={button.current} sideOffset={10} onHome={onHome} onClose={() => setOpen(false)} onHelp={() => setHelp(true)} />}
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
export function AltoMenu({ anchor, side, sideOffset, align = "end", onHome, onClose, onHelp, help = [] }: Pick<ComponentProps<typeof Menu>, "anchor" | "side" | "sideOffset" | "align"> & { onHome: boolean; onClose: () => void; onHelp?: () => void; help?: GooeyAction[] }) {
  const { accounts, cloud, saved } = useAccounts();
  const navigate = useNavigate();
  const { updateReady } = usePwa();
  const install = useInstall();
  const shown = useSyncExternalStore(onThemeChanged, theme);
  return (
    <Menu label={PRODUCT_NAME} anchor={anchor} side={side} sideOffset={sideOffset} align={align} className="min-w-[min(max(220px,var(--radix-dropdown-menu-trigger-width)),100vw_-_16px)]" onClose={onClose}>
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
      {install && onHelp && (
        <MenuItem icon="download-01" onClick={install}>
          Install {PRODUCT_NAME}
        </MenuItem>
      )}
      <MenuSeparator />
      {cloud.status === "signed-in" && <Notifications open={navigate} />}
      {/* The version, and the theme beside it. */}
      <div className="menu-foot flex items-center justify-between gap-2 pr-1">
        <MenuLabel>{PRODUCT_NAME} {PRODUCT_VERSION}</MenuLabel>
        {/* Menu items to the arrow keys, but a choice here keeps the menu open, so the change shows under it. */}
        <MenuChoices
          keepOpen
          label="Theme"
          value={shown}
          options={THEMES}
          size={14}
          className="theme-toggle flex gap-0.5 p-0.5 rounded-full bg-muted"
          choice="w-7 h-6 rounded-full text-ink-subtle focus:bg-transparent focus:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-1 aria-checked:bg-popover aria-checked:text-ink aria-checked:[box-shadow:0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0_/_0.06)]"
          onChange={setTheme}
        />
      </div>
      {onHelp && (
        <div className="menu-legal flex gap-3 px-2 pb-1.5 text-caption leading-caption text-ink-subtle">
          {LEGAL.map((l) => (
            <MenuWords key={l.href} href={l.href}>
              {l.label}
            </MenuWords>
          ))}
        </div>
      )}
    </Menu>
  );
}

const SHOWS = [
  { value: "grid", label: "Icons", icon: "grid-view" },
  { value: "list", label: "List", icon: "left-to-right-list-bullet" },
] as const;
/**
 * What Home shows and how (lib/home-view.ts), as a menu's rows, after aiellie.apps' Apps (apps/apps/src/apps.tsx View).
 * A row a setting, each with its choices in a menu beside it: as icons or a list; their order; and their icons' size. For
 * the View menu, and Home's own on its ground (pages/Dashboard.tsx).
 */
export function ViewRows() {
  const view = useHomeView();
  const { sort, size } = view;
  // This device's Home from before it was joined with the person's others, for a while (lib/home-sync.ts).
  const [earlier, setEarlier] = useState(false);
  useEffect(() => void earlierHome().then((e) => setEarlier(!!e), () => {}), []);
  return (
    <>
      <MenuSub label="Show as" icon="grid-view">
        {SHOWS.map((s) => (
          <MenuItem key={s.value} icon={s.icon} checked={view.show === s.value} onClick={() => setHomeView({ show: s.value })}>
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
      {earlier && (
        <MenuItem icon="history" onClick={() => void restoreEarlier()}>
          Use this device&apos;s earlier Home
        </MenuItem>
      )}
    </>
  );
}
/** The View menu, under View in the picked apps' bar on Home (pages/Dashboard.tsx): Clear filters at its end puts Home back to how it starts. */
export function ViewMenu({ anchor, align = "end", onClose }: { anchor: HTMLElement | null; align?: "start" | "end"; onClose: () => void }) {
  const view = useHomeView();
  const changed = view.show !== "grid" || view.sort !== "manual" || view.size !== "medium";
  return (
    <Menu label="View" anchor={anchor} align={align} width={200} onClose={onClose}>
      <ViewRows />
      <MenuSeparator />
      <MenuItem icon="cancel-01" disabled={!changed} onClick={() => setHomeView({ show: "grid", sort: "manual", size: "medium" })}>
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
function Notifications({ open }: { open: (path: string) => void }) {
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
                  <MenuWords className="account-note-open grid gap-0 focus:no-underline focus:[&_strong]:underline" onClick={() => open(n.path!)}>
                    {text}
                  </MenuWords>
                ) : (
                  text
                )}
                {n.ask && (
                  // An app's ask to push its notices, under its newest notice.
                  <MenuWords className="account-note-allow block justify-self-start mt-0.5 text-[color:var(--accent,inherit)] text-[length:var(--text-caption)] underline" onClick={() => void waited(requestPermission(n.ask!, "notifications"))}>
                    Allow notifications from {shownName(n.ask.name, n.ask.bundleId)}…
                  </MenuWords>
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
