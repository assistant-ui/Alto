import { File01Icon, LifebuoyIcon, LinkSquare02Icon, Login03Icon, Logout03Icon, PaintBoardIcon, SentIcon, Settings01Icon, SquareLock02Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { useNavigate } from "react-router";
import { copyText } from "alto-ui/clipboard";
import { isUnread } from "../../account/session";
import { signOutPressed } from "../../account/sign-in/sign-out";
import { CLOUD } from "../../lib/live-workers/model";
import { failed, say } from "../../lib/say";
import { THEMES, onThemeChanged, setTheme, theme } from "../../lib/theme";
import { signIn } from "../../account/sign-in/sign-in";
import { useAccounts, useCloudSignIn } from "../../account/identity/host-accounts";
import { SETTINGS_KEY, openSettings } from "../settings/open";
import { openMore } from "../panels/more";
import { dayName, listDays, WHATS_NEW_PATH, type DayListed } from "../../lib/whats-new";
import { PRODUCT_NAME, PRODUCT_VERSION, DISCORD, SOURCE, X } from "../../name";
import { Icon as KitIcon } from "alto-ui/kit/icons";
import { DiscordLogo, GithubLogo, XLogo } from "alto-ui/kit/logos";
import { Avatar, initials } from "../../components/avatar";
import { Name } from "../../components/file-name";
import { Menu, MenuChoices, MenuItem, MenuNews, MenuSeparator, MenuSub } from "../../components/menu";
import { loadVideo, useHelp, type HelpRow } from "../../components/help";
import { Icon } from "../../components/icon";
import { Usage } from "../../account/usage/usage";
import { myHandle } from "../../account/identity/profile";

/** A guest's picture, beside the words Sign in: a figure in the ink. An avatar to the sidebar's foot, which lays one out (alto-ui/kit/sidebar.css). */
export const GuestFigure = ({ size = 20 }: { size?: number }) => (
  <span className="avatar guest-figure grid flex-none place-items-center rounded-full bg-foreground text-background" style={{ width: size, height: size }} aria-hidden>
    <Icon name="user" size={12} />
  </span>
);

/**
 * The person, in the bottom left corner of the shell's own pages (layout.tsx), across from the assistant's face and as
 * high; a new tab's page has it itself (shell/tabs/new-tab-pane.tsx). The first signed-in account's face or
 * letters and its name, or a guest's figure and the words Sign in, in a pill as the Pages app's faces and Share are (apps/pages/src/styles.css .pill.share), level with the face's middle. It opens Alto's menu over it,
 * which for a guest begins with Sign in. What is left of their usage (account/usage/usage.tsx) is beside it. `away`: faded out, since something else has the corner, above all the open sidebar, whose foot has the same button. `className`: its place, on itself, so that nothing of it is in the way while `away`.
 */
export function AccountButton({ away, onHome, className }: { away: boolean; onHome: boolean; className: string }) {
  const { accounts, cloud } = useAccounts();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The tips are Home's.
  const help = useHelp({ tips: onHome });
  const first = accounts[0];
  if (!first && cloud.status === "loading") return null;
  // Signed in nowhere, the person is a guest, unless that couldn't be read just now.
  const guest = !first && cloud.status === "signed-out";
  const who = first?.label ?? "Account";
  return (
    <div className={`${className} w-max flex items-center h-8 my-1 px-[3px] rounded-full bg-kit-surface shadow-kit-pill motion-safe:[transition:opacity_150ms_ease-out,visibility_150ms] ${away ? "opacity-0 invisible" : ""}`} inert={away}>
      <button
        ref={button}
        type="button"
        // A finger has the pill and a little around it to press.
        className="account-button relative after:absolute after:-inset-[7px] after:content-[''] flex items-center gap-[7px] h-[26px] max-w-50 py-0 pl-0.5 pr-2.5 border-0 rounded-full bg-transparent text-ink text-ui leading-ui [font-family:inherit] font-normal outline-none [transition:background-color_80ms_ease-out] [&:is(:hover,:focus-visible,[aria-expanded='true'])]:bg-kit-hover [&>.avatar]:size-[22px] [&>.avatar]:border-none [&>.avatar]:bg-foreground [&>.avatar]:text-background [&>.avatar]:text-[length:10px]"
        aria-label={guest ? `Sign in: ${PRODUCT_NAME} menu` : `${PRODUCT_NAME} menu: ${isUnread(cloud) && !first ? "can't check your sign-in" : who}`}
        translate={first ? "no" : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {guest ? <GuestFigure size={22} /> : <Avatar label={who} image={first?.image} text={initials(who)} />}
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{guest ? "Sign in" : who}</span>
      </button>
      {!away && <Usage />}
      {open && !away && <AltoMenu anchor={button.current} side="top" align="start" onClose={() => setOpen(false)} help={help.actions} />}
      {help.video}
    </div>
  );
}

/** Where Alto is besides here, under Help. GitHub is a row of the menu itself. */
const SOCIALS = [
  ["Discord", DiscordLogo, DISCORD],
  ["X", XLogo, X],
] as const;

/** At the end of a row that leaves Alto. */
const web = <KitIcon name={LinkSquare02Icon} size={16} />;
const leave = (href: string) => () => void window.open(href, "_blank", "noopener,noreferrer");

/** The newest days as the menu last read them, so that it opens with them. */
let newest: DayListed[] = [];
/** The three newest things of What's new, for the menu. Without them it has See all alone. */
function useNews() {
  const [days, setDays] = useState(newest);
  useEffect(() => {
    let stale = false;
    listDays().then((list) => ((newest = list.slice(0, 3)), !stale && setDays(newest)), () => {});
    return () => void (stale = true);
  }, []);
  return days.flatMap((d) => d.themes.map((t) => ({ ...t, day: d.day }))).slice(0, 3);
}

/** Hands on Alto's address: a phone's own share sheet, or copied. */
function invite() {
  const url = location.origin;
  if (matchMedia("(pointer: coarse)").matches && navigator.share) return void navigator.share({ title: PRODUCT_NAME, url }).catch(() => {});
  copyText(url).then(() => say(`Link to ${PRODUCT_NAME} copied`), failed);
}

/**
 * Alto's menu, the kit's account menu (apps/kit/src/examples/account-menu.tsx) with what Alto has: who is signed in, which leads
 * to their page (/<handle>, pages/person.tsx), or Sign in to the Alto Cloud while signed out of it; a link to Alto for a friend, Customize, Manage accounts,
 * which opens them in a dialog (account/identity/accounts.tsx), and Settings; then Help, a menu beside this one with what is
 * new (lib/whats-new.ts), `help`'s rows and where else Alto is, GitHub, and Sign out; and at its foot the theme, which Customize has too. The page's corner opens it (AccountButton), and the
 * sidebar's foot (nav-sidebar.tsx).
 */
export function AltoMenu({ anchor, side, sideOffset, align = "end", onClose, help }: Pick<ComponentProps<typeof Menu>, "anchor" | "side" | "sideOffset" | "align"> & { onClose: () => void; help: HelpRow[] }) {
  const { accounts, cloud } = useAccounts();
  const first = accounts[0];
  const { signInLabel } = useCloudSignIn();
  const navigate = useNavigate();
  // The address of the person's page, asked for as the menu opens, so that a press goes there at once.
  const page = useRef<Promise<string | null>>(null);
  const inCloud = cloud.status === "signed-in";
  useEffect(() => void loadVideo().catch(() => {}), []);
  const news = useNews();
  const shown = useSyncExternalStore(onThemeChanged, theme);
  useEffect(() => {
    if (inCloud) (page.current = myHandle()).catch(() => {});
  }, [inCloud]);
  return (
    <Menu label={PRODUCT_NAME} anchor={anchor} side={side} sideOffset={sideOffset ?? 7} align={align} className="min-w-[min(max(248px,var(--radix-dropdown-menu-trigger-width)),100vw_-_16px)]" onClose={onClose}>
      {first && (
        <MenuItem
          media={
            <span className="[&>.avatar]:size-6! [&>.avatar]:bg-foreground [&>.avatar]:text-background">
              <Avatar label={first.label} image={first.image} text={initials(first.label)} />
            </span>
          }
          description={first.email ? <Name>{first.email}</Name> : first.hostLabel}
          // An account on another host has no page here.
          onClick={first.host === CLOUD ? () => void (page.current ?? myHandle()).catch(myHandle).then((handle) => handle && navigate(`/${handle}`)).catch(failed) : () => openSettings("accounts")}
        >
          <Name>{first.label}</Name>
        </MenuItem>
      )}
      {cloud.status === "signed-out" && (
        <MenuItem icon={Login03Icon} onClick={() => void signIn()}>
          {signInLabel}
        </MenuItem>
      )}
      {(first || cloud.status === "signed-out") && <MenuSeparator />}
      <MenuItem icon={SentIcon} onClick={invite}>
        Invite a friend
      </MenuItem>
      <MenuItem icon={PaintBoardIcon} onClick={() => openMore("customize")}>
        Customize
      </MenuItem>
      <MenuItem icon={UserCircleIcon} onClick={() => openSettings("accounts")}>
        Manage accounts
      </MenuItem>
      <MenuItem icon={Settings01Icon} shortcut={SETTINGS_KEY} onClick={() => openSettings()}>
        Settings
      </MenuItem>
      <MenuSeparator />
      <MenuSub label="Help" icon={LifebuoyIcon} width={256}>
        <MenuNews
          label="What's new"
          end={`${PRODUCT_NAME} ${PRODUCT_VERSION}`}
          items={[
            ...news.map((n) => ({ label: n.title, end: dayName(n.day, true), onClick: () => void navigate(n.href ?? `${WHATS_NEW_PATH}#${n.day}`) })),
            { label: "See all", end: undefined, onClick: () => void navigate(WHATS_NEW_PATH) },
          ]}
        />
        <MenuSeparator />
        {help.map((a) => (
          <MenuItem key={a.label} icon={a.icon} onClick={a.onClick}>
            {a.label}
          </MenuItem>
        ))}
        <MenuSeparator />
        {SOCIALS.map(([name, logo, href]) => (
          <MenuItem key={name} icon={logo} end={web} onClick={leave(href)}>
            {name}
          </MenuItem>
        ))}
        <MenuItem icon={SquareLock02Icon} onClick={() => navigate("/privacy")}>
          Privacy policy
        </MenuItem>
        <MenuItem icon={File01Icon} onClick={() => navigate("/terms")}>
          Terms
        </MenuItem>
      </MenuSub>
      <MenuItem icon={GithubLogo} end={web} onClick={leave(SOURCE)}>
        GitHub
      </MenuItem>
      {inCloud && (
        <MenuItem icon={Logout03Icon} onClick={signOutPressed}>
          Sign out
        </MenuItem>
      )}
      <MenuSeparator />
      <div className="menu-foot flex items-center justify-between gap-2 pl-2 pr-1">
        <span aria-hidden>Theme</span>
        {/* Menu items to the arrow keys, but a choice here keeps the menu open, so the change shows under it. */}
        <MenuChoices
          keepOpen
          label="Theme"
          value={shown}
          options={THEMES}
          size={14}
          className="theme-toggle relative isolate flex gap-0.5 p-0.5 rounded-full bg-muted [view-transition-name:account-theme] before:absolute before:-z-1 before:pointer-events-none before:inset-y-0.5 before:left-0.5 before:w-7 before:rounded-full before:bg-popover before:[box-shadow:0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0_/_0.06)] has-[>:nth-child(2)[aria-checked=true]]:before:translate-x-7.5 has-[>:nth-child(3)[aria-checked=true]]:before:translate-x-15 motion-safe:not-has-focus-visible:before:[transition:translate_240ms_var(--kit-ease)]"
          choice="w-7 h-6 rounded-full text-ink-subtle focus:bg-transparent focus:text-ink focus-visible:bg-hover aria-checked:text-ink"
          onChange={setTheme}
        />
      </div>
    </Menu>
  );
}
