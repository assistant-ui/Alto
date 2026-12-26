import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { Group, Panel, Separator } from "react-resizable-panels";
import { findByName } from "alto-ui/find";
import { composing, escapes } from "alto-ui/keys";
import { ScrollFade } from "alto-ui/kit/scroll-fade";
import { Accounts } from "./Accounts";
import { Dialog } from "./Dialog";
import { Menu, MenuItem } from "./Menu";
import { useIsMobile } from "./Panels";
import { AiSpendRow } from "./SpendLimit";
import { useArmed } from "./useArmed";
import { loadCloudAi, onCloudAiChanged, removeCloudKey, saveCloudKey, type CloudAi } from "../lib/ai-account";
import { isUnread, UNREAD_WORDS, useAccount } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { listApps, movedFromOf, onAppsChanged, type AppSummary } from "../lib/apps";
import {
  loadAiSettings,
  maskKey,
  onAiSettingsChanged,
  saveAiSettings,
  type AiSettings,
  type VoiceChoice,
} from "../lib/capabilities/settings";
import { VOICE_PROVIDERS } from "../lib/capabilities/voice";
import { onOutboxChanged, pendingOf, type AccountCap } from "../lib/grant-outbox";
import { CAPABILITIES, PROVIDERS, allGrants, isProvider, onPermissionsChanged, setGrant, type Capability, type Kept, type ProviderCapability } from "../lib/permissions";
import {
  disconnect,
  finishConnect,
  loadCloudConnections,
  loadCloudProvider,
  onCloudConnectionsChanged,
  removeConnection,
  startConnect,
  type CloudProvider,
  type CustomConnection,
  type SharedConnection,
} from "../lib/connections-account";
import { stopVoice } from "../lib/capabilities/voice";
import { appNamed, committedMoves } from "../lib/did-moves";
import { CHAT_ENTRY, EXPLORE_ENTRY } from "../lib/public-apps";
import { ROLES, canHoldRole, type RoleName, type RolesState } from "../lib/roles";
import { loadRoles, onRolesChanged, setRoleHolder } from "../lib/roles-account";
import { shownName } from "../lib/shown-name";
import type { SettingsPane } from "../lib/sandbox";
import { SETTINGS_FINDS, type SettingsFind } from "../lib/settings-panes";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { BACKGROUNDS, THEMES, background, backgroundMotion, onThemeChanged, setBackground, setBackgroundMotion, setTheme, shellScheme, theme } from "../lib/theme";
import { Icon } from "./Icon";
import { DEVICE_PUSH_TEXT, PUSH_READY, loadCloudPush, loadPushDevices, removePushDevice, thisPushDeviceId, turnOffPush, turnOnPush, useDevicePush } from "../lib/push";
import type { PushDeviceSummary } from "../../../cloud/push";
import { ghostButton } from "./Button";
import { SignInAgain } from "./SignInAgain";
import { SESSION_APP } from "../lib/agent-sessions";
import { ConfirmDialog } from "./HomeSheets";
import { panelHandle, settingsAside, settingsDialog, settingsHead, settingsHint, settingsLead, settingsSaved, switchToggle } from "./looks";


const settingsRow = "settings-row [.settings-pane_&]:min-h-12 [.settings-pane_&]:m-0 [.settings-pane_&]:py-3 [.settings-pane_&]:px-0 [.settings-pane_&]:border-t [.settings-pane_&]:border-t-(color:--dialog-line) flex items-center justify-between gap-3 text-body mt-3";

const settingsPane = "settings-pane flex-1 min-w-0 mt-0 mr-2 mb-2 ml-0.5 rounded-[14px] bg-(color:--find-card) [box-shadow:0_0_0_1px_var(--find-card-edge)] min-h-0 py-6 px-7 overflow-y-auto [&>section:has(>_.settings-empty)]:flex [&>section:has(>_.settings-empty)]:flex-col [&>section:has(>_.settings-empty)]:min-h-full [&>section:first-child]:pt-0 [&>section:first-child]:border-t-0 [&>section:last-child]:mb-0 [&_section_section:not(.add-account)]:mt-8 [&_section_section:not(.add-account)]:mx-0 [&_section_section:not(.add-account)]:mb-0 [&_section_section:not(.add-account)]:p-0 [&_section_section:not(.add-account)]:border-t-0 [&_section_section>h3]:m-0 [&_section_section>h3]:font-book max-desk:mt-0 max-desk:mx-1.5 max-desk:mb-1.5 max-desk:pt-5 max-desk:px-4 max-desk:pb-6";


const settingsFieldHint = "settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [&.settings-hint.settings-hint]:[.settings-pane_&]:-mt-2 [&.settings-hint.settings-hint]:[.settings-pane_&]:mx-0 [&.settings-hint.settings-hint]:[.settings-pane_&]:mb-3 [.settings-pane_.settings-row>span>&]:block [&.settings-hint]:[.settings-pane_.settings-row>span>&]:mt-0.5 [&.settings-hint]:[.settings-pane_.settings-row>span>&]:mx-0 [&.settings-hint]:[.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

const settingsRowHint = "settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";



const byName = (typed: string) => (typed ? findByName(SETTINGS_FINDS, typed, (f) => f.name) : SETTINGS_FINDS.filter((f) => !f.within));

/** The element in a pane that shows a setting: the first whose own text is its name. */
function showing(pane: Element, name: string): Element | undefined {
  const walk = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue?.trim() === name) return n.parentElement ?? undefined;
}

/**
 * Settings, one dialog over whatever page is open: AI & voice (the user's own keys), how Alto looks, roles, connections, what each app
 * may use, and the accounts Alto is signed in to. Layout opens it at a pane, and Search at a setting in one (openSettings, src/lib/sandbox.ts).
 * Laid out as Search is (QuickOpen.tsx): a field across the top, which finds a pane or a setting by name, over the panes'
 * names and the pane that shows, with a handle between them to drag. On a phone the names run across, over the pane.
 */
export function SettingsDialog({ pane, setting, onPane, onClose }: { pane: SettingsPane; setting?: string; onPane: (pane: SettingsPane) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  const narrow = useIsMobile();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  // The setting to bring into view in the pane: one found here or by Search.
  const [seek, setSeek] = useState(setting);
  const typed = query.trim();
  const found = byName(typed);
  // The row that shows: the top one found until another is picked, and with nothing typed the pane's own.
  const pick = typed ? Math.max(0, found.findIndex((f) => f.key === picked)) : found.findIndex((f) => f.pane === pane);
  const go = (f: SettingsFind) => {
    setPicked(f.key);
    setSeek(f.within && f.name);
    onPane(f.pane);
  };
  // A pane starts at its top, or at the setting sought, and its name stays in view where the names scroll sideways.
  useEffect(() => {
    const shown = dialog.current?.querySelector(".settings-pane");
    shown?.scrollTo(0, 0);
    dialog.current?.querySelector(".settings-tabs [aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!shown || !seek) return;
    const look = () => {
      const at = showing(shown, seek);
      at?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return at;
    };
    if (look()) return;
    // A pane may fill in after it shows (what the account holds): the setting is looked for as it does, for a few seconds.
    const watch = new MutationObserver(() => look() && watch.disconnect());
    watch.observe(shown, { childList: true, subtree: true, characterData: true });
    const stop = setTimeout(() => watch.disconnect(), 3000);
    return () => {
      watch.disconnect();
      clearTimeout(stop);
    };
  }, [pane, seek, narrow]);

  const names = (
    <nav className="settings-tabs m-0 pt-0.5 px-1.5 pb-1.5 list-none overflow-y-auto [overscroll-behavior:contain] [&_button]:[--icon:20px] [&_button]:flex [&_button]:items-center [&_button]:gap-2.5 [&_button]:w-full [&_button]:h-8.5 [&_button]:py-0 [&_button]:px-2.5 [&_button]:[border:none] [&_button]:rounded-[10px] [&_button]:[background:none] [&_button]:text-inherit [&_button]:[font-family:inherit] [&_button]:text-[length:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit] [&_button]:text-start [&_button[aria-current]]:bg-(color:--find-tile-2) [&_button>span:last-child]:min-w-0 [&_button>span:last-child]:overflow-hidden [&_button>span:last-child]:text-ellipsis [&_button>span:last-child]:whitespace-nowrap [&_button>svg]:flex-none [&_button:is(:hover,_:focus-visible)]:[outline:none] [&&_button:is(:hover,_:focus-visible)]:bg-(color:--find-tile) max-desk:flex max-desk:flex-none max-desk:pt-0 max-desk:overflow-x-auto max-desk:[scrollbar-width:none] max-desk:[&_button]:flex-none max-desk:[&_button]:w-auto" aria-label="Settings">
      {found.map((f, i) => (
        <button key={f.key} type="button" aria-current={i === pick ? "page" : undefined} onClick={() => go(f)}>
          <Icon name={f.icon} size={16} />
          <span>
            {f.name}
            {f.within && <span className="find-ext text-(color:--find-ink-3)"> in {f.within}</span>}
          </span>
        </button>
      ))}
      {!found.length && <p className="find-note m-0 p-2.5 text-(color:--find-ink-2)">No setting is called “{typed}”.</p>}
    </nav>
  );
  const shown = (
    <Fragment key={pane}>
      {pane === "ai" && <AiSection />}
      {pane === "appearance" && <AppearanceSection />}
      {pane === "roles" && <RolesSection />}
      {pane === "connections" && <ConnectionsPane />}
      {pane === "notifications" && PUSH_READY && <NotificationsSection />}
      {pane === "permissions" && <AppPermissions />}
      {pane === "accounts" && <Accounts onClose={close} />}
    </Fragment>
  );
  return (
    // Settings: Search's dialog, as wide, a little taller and in the middle. Its field goes across the top with Close
    // at its end; under it the panes' names and the pane on its card, a handle to drag between them
    // (react-resizable-panels). On a phone the names run across, over the pane.
    <Dialog ref={dialog} onClose={onClose} dismissOnBackdrop className="settings-dialog open:flex [&.settings-dialog]:backdrop:bg-[#0000004d] [--dialog-width:760px] [&.settings-dialog]:[--bg:light-dark(#e9e7e8,#2b2b2c)] [--find-edge:light-dark(#ebebeb,#ffffff14)] [--find-tile:light-dark(#0000000b,#ffffff12)] [--find-tile-2:light-dark(#00000014,#ffffff1c)] [--find-card:light-dark(#f3f3f3,#353536)] [--find-card-edge:light-dark(#0000000c,#ffffff0f)] [--find-ink-2:light-dark(#666666,#b0b0b0)] [--find-ink-3:#8f8f8f] flex-col [&.settings-dialog]:p-0 overflow-hidden [&.settings-dialog]:[box-shadow:inset_0_0_0_1px_var(--find-edge),0_0_0_0.5px_#0000001a,0_4px_4px_#0000000a,0_8px_12px_#00000003] [&.settings-dialog]:text-ui [&.settings-dialog]:leading-ui [&.settings-dialog]:[--dialog-line:var(--find-tile-2)] h-[min(560px,var(--vv-height,100dvh)_-_32px_-_var(--safe-top)_-_var(--safe-bottom))] [&.settings-dialog]:max-h-none m-auto [&_:is(.settings-hint,_.settings-row,_.grant-list_li)]:text-[length:inherit] [&_:is(.settings-hint,_.settings-row,_.grant-list_li)]:leading-[inherit]" aria-label="Settings">
      <header className="settings-search flex items-center flex-none pr-3">
        <label className="find-field flex items-center gap-2.5 h-13 py-0 pr-3.5 pl-4.5 cursor-text [&>svg]:flex-none [&>svg]:text-(color:--find-ink-3) [&>input]:flex-1 [&>input]:min-w-0 [&>input]:p-0 [&>input]:[border:none] [&>input]:rounded-none [&>input]:[background:none] [&>input]:text-inherit [&>input]:[font-family:inherit] [&>input]:[font-weight:inherit] [&>input]:[font-style:inherit] [&.find-field]:[&>input]:text-[length:15px] [&>input]:leading-[20px] [&>input]:[outline:none] [&>input::placeholder]:text-(color:--find-ink-3) [&&.find-field]:pointer-coarse:[&>input]:text-[length:16px] flex-1 min-w-0">
          <Icon name="search-01" />
          <input
            type="text"
            aria-label="Search settings"
            placeholder="Search settings"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(undefined);
              // What is found shows as it is typed.
              const [top] = e.target.value.trim() ? byName(e.target.value.trim()) : [];
              if (top) {
                setSeek(top.within && top.name);
                onPane(top.pane);
              }
            }}
            onKeyDown={(e) => {
              // While an input method is choosing a word, its keys are its own (QuickOpen.tsx).
              if (e.key === "Escape" && !escapes(e)) e.preventDefault();
              if (composing(e) || !found.length) return;
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              go(found[(pick + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length]!);
            }}
          />
        </label>
        {/* A dialog opens with the focus in its first field, which on a phone would bring the keyboard up over Settings: there Close asks for it. */}
        <button ref={(el) => void el?.toggleAttribute("autofocus", narrow)} type="button" className={`${ghostButton} settings-close flex-none w-7 [button&]:p-0 justify-center`} aria-label="Close" onClick={close}>
          <Icon name="cancel-01" size={14} />
        </button>
      </header>
      {narrow ? (
        <>
          {names}
          <div className={`settings [&_h1]:mt-0 [&_h1]:mx-0 [&_h1]:mb-6 [&.settings]:[&_h1]:text-[length:22px] [&_section]:mt-0 [&_section]:mx-0 [&_section]:mb-8 [&_section]:pt-4 [&_section]:border-t [&_section]:border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-2 [&.settings]:[&_h2]:text-[length:15px] [&_h3]:mt-4 [&_h3]:mx-0 [&_h3]:mb-1.5 [&.settings]:[&_h3]:text-ui ${settingsPane}`}>{shown}</div>
        </>
      ) : (
        <Group className="settings-parts flex-1 min-h-0">
          <Panel id="settings-names" defaultSize="15rem" minSize="10rem" maxSize="24rem" groupResizeBehavior="preserve-pixel-size">
            {names}
          </Panel>
          {/* No line of its own: the card's edge is the line. Its grip still shows under the pointer. */}
          <Separator className={`${panelHandle} settings-handle [background:none] [&::before]:bg-(color:--find-ink-3)`} />
          <Panel id="settings-pane" className={`${settingsDialog} ${settingsPane}`}>
            {shown}
          </Panel>
        </Group>
      )}
    </Dialog>
  );
}

/**
 * In a pane that needs the Alto account, while signed out: what signing in is for, in the pane's middle, and the way in
 * where there is one. Nothing until the account is read, so it never shows to someone signed in.
 */
function SignedOut({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { status } = account;
  if (status === "loading" || status === "signed-in") return null;
  return (
    <div className="settings-empty grid flex-1 place-content-center justify-items-center gap-3 p-6 text-muted-foreground text-center text-balance [&>p]:max-w-[44ch] [&>p]:m-0">
      <p>{isUnread(account) ? UNREAD_WORDS : children}</p>
      {status === "signed-out" && (
        <button type="button" onClick={() => void signIn()}>
          Sign in
        </button>
      )}
    </div>
  );
}

function ConnectionsPane() {
  const signedIn = useAccount().status === "signed-in";
  return (
    <section aria-labelledby="connections-pane">
      <header className={settingsHead}>
        <h2 id="connections-pane">Connections</h2>
        <p className={settingsLead}>Connect once. Apps ask before using it, and Alto acts for them as you; they never see your sign-in.</p>
      </header>
      {signedIn ? (
        <>
          <ProviderSection id="github" title="GitHub" hint="Read-only unless you allow an app more." />
          <ProviderSection
            id="atproto"
            title="Atmosphere"
            hint="For Bluesky and other AT Protocol apps. Apps publish only the records you allow and can't read the account. Reconnect every two weeks."
            handle
          />
          <ConnectionsSection />
        </>
      ) : (
        <SignedOut>Sign in to connect GitHub, Atmosphere and other servers.</SignedOut>
      )}
    </section>
  );
}

/** One of a few, by name: a pill that opens the shell's menu, the one chosen checked. Never the system's own list. */
function Choice<T extends string>({ label, value, choices, disabled, onPick }: { label: string; value: T; choices: { value: T; label: string }[]; disabled?: boolean; onPick: (value: T) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* One of a few: an outlined pill that opens a menu. */}
      <button ref={trigger} type="button" className={`${ghostButton} settings-choice [&.ghost]:flex-none [&.ghost]:gap-1 [&.ghost]:max-w-[60%] [&.ghost]:py-0 [&.ghost]:pr-1.5 [&.ghost]:pl-3 [&.ghost]:border-(color:--dialog-line) [&.ghost]:text-ink [&.ghost]:text-[length:inherit] [&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap`} aria-haspopup="menu" aria-expanded={open} aria-label={label} disabled={disabled} onClick={() => setOpen(!open)}>
        <span>{choices.find((c) => c.value === value)?.label}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {open && (
        <Menu label={label} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {choices.map((c) => (
            <MenuItem key={c.value} checked={c.value === value} onClick={() => c.value !== value && onPick(c.value)}>
              {c.label}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

/**
 * Notifications (src/lib/push.ts): this device's part, turned on here, and every device it's on for, any of which
 * (a lost or stolen one) is removed here. Which apps may send them is each app's grant, under App permissions; the
 * account holds both.
 */
function NotificationsSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const device = useDevicePush();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The account's devices, and which is this one's subscription (none while it's off here).
  const [devices, setDevices] = useState<{ list: PushDeviceSummary[]; here?: string }>();
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const read = () => Promise.all([loadPushDevices(), thisPushDeviceId()]).then(([list, here]) => setDevices({ list, here }), fail);
  useEffect(() => {
    if (signedIn && device) void read();
  }, [signedIn, device]);
  // Called in the click itself: the browser asks only then.
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn()
      .then(() => {
        setError(undefined);
        return read();
      }, fail)
      .finally(() => setBusy(false));
  };
  // On here, but removed from the account on another device: it gets nothing, so it's off until turned on again.
  const state = device === "on" && devices?.here && !devices.list.some((d) => d.id === devices.here) ? "off" : device;
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return (
    <section aria-labelledby="notifications">
      <header className={settingsHead}>
        <h2 id="notifications">Notifications</h2>
        <p className={settingsLead}>Apps you allow notify each device where this is on, even with Alto closed. They can show on your lock screen. Recent notices also show in the avatar menu.</p>
      </header>
      {!signedIn ? (
        <SignedOut>Sign in to get notifications.</SignedOut>
      ) : (
        <>
          <div className={settingsRow}>
            <span>
              This device <span className={settingsRowHint}>{state ? DEVICE_PUSH_TEXT[state] : "Checking…"}</span>
            </span>
            {(state === "off" || state === "on") && (
              <button type="button" className={state === "on" ? `${ghostButton} danger` : undefined} disabled={busy} onClick={() => act(state === "on" ? turnOffPush : turnOnPush)}>
                {state === "on" ? "Turn off" : "Turn on"}
              </button>
            )}
          </div>
          {devices && devices.list.length > 0 && (
            <>
              <h3 id="push-devices">Your devices</h3>
              <p className={settingsHint}>Notifications are on for these. Remove one you lost or no longer use, and it gets no more.</p>
              {devices.list.map((d) => {
                const name = d.label ?? "Unknown device";
                const added = `${d.id === devices.here ? "This device, added" : "Added"} ${day(d.at)}`;
                return (
                  <div key={d.id} className={settingsRow}>
                    <span>
                      {name} <span className={settingsRowHint}>{added}</span>
                    </span>
                    <button type="button" className={ghostButton} disabled={busy} aria-label={`Remove ${name} (${added})`} onClick={() => act(() => removePushDevice(d.id))}>
                      Remove
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </>
      )}
      {error && (
        <p className={settingsHint} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Appearance (src/lib/theme.ts): the shell's theme, Home's background and whether it moves, kept in this browser. The
 * theme and the background are each a group of radios, so the arrow keys move the choice, and it shows at once behind
 * the dialog. The backgrounds are a row that scrolls sideways (the kit's ScrollFade), the chosen one ticked. A
 * background's swatch is its colours, still, in the theme's look.
 */
function AppearanceSection() {
  const shown = useSyncExternalStore(onThemeChanged, theme);
  const picked = useSyncExternalStore(onThemeChanged, background);
  const motion = useSyncExternalStore(onThemeChanged, backgroundMotion);
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  // The chosen background stays in view in its row, as the pane opens and as the arrow keys move the choice.
  const chosen = useRef<HTMLLabelElement>(null);
  useEffect(() => void chosen.current?.scrollIntoView({ block: "nearest", inline: "nearest" }), [picked]);
  // The arrows move the row by two backgrounds, for a mouse that can't scroll sideways.
  const row = useRef<HTMLDivElement>(null);
  const step = (by: number) => row.current?.querySelector(".background-choices")?.scrollBy({ left: by * 280, behavior: "smooth" });
  return (
    <section aria-labelledby="appearance">
      <header className={settingsHead}>
        <h2 id="appearance">Appearance</h2>
        <p className={settingsLead}>How Alto looks in this browser.</p>
      </header>
      <div className={settingsRow}>
        <span id="theme-choice">Theme</span>
        {/* One of a few, side by side (the theme): the avatar menu's toggle, with each choice's name. */}
        <div className="segmented [&_input]:absolute [&_input]:opacity-0 [&_input]:pointer-events-none flex gap-0.5 p-0.5 rounded-full bg-muted [&_label]:relative [&_label]:flex [&_label]:items-center [&_label]:gap-1.5 [&_label]:h-7 [&_label]:py-0 [&_label]:px-3 [&_label]:rounded-full [&_label]:text-ink-subtle [&_label]:text-ui [&_label]:font-normal [&_label]:cursor-pointer [&_label]:[transition:color_150ms_cubic-bezier(0.22,1,0.36,1)] [&_label:hover]:text-ink [&_label:has(:checked)]:bg-popover [&&_label:has(:checked)]:text-ink [&_label:has(:checked)]:[box-shadow:0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0_/_0.06)] [&_label:has(:focus-visible)]:[outline:2px_solid_var(--ring)] [&_label:has(:focus-visible)]:outline-offset-1" role="radiogroup" aria-labelledby="theme-choice">
          {THEMES.map((t) => (
            <label key={t.value}>
              <input type="radio" name="theme" checked={shown === t.value} onChange={() => setTheme(t.value)} />
              <Icon name={t.icon} size={14} />
              {t.label}
            </label>
          ))}
        </div>
      </div>
      <div ref={row} className={`${settingsRow} background-row [&_button.ghost]:flex-none [&_button.ghost]:w-7 [&_button.ghost]:p-0 [&_button.ghost]:justify-center [.settings-pane_&]:grid [.settings-pane_&]:grid-cols-[minmax(0,1fr)_auto]`}>
        <span id="background-choice">
          Background <span className={settingsRowHint}>Behind your apps on Home.</span>
        </span>
        <span className={settingsSaved}>
          <button type="button" className={ghostButton} aria-label="Earlier backgrounds" onClick={() => step(-1)}>
            <Icon name="arrow-left-01" size={14} />
          </button>
          <button type="button" className={ghostButton} aria-label="More backgrounds" onClick={() => step(1)}>
            <Icon name="arrow-right-01" size={14} />
          </button>
        </span>
        <ScrollFade x className="background-choices [&_input]:absolute [&_input]:opacity-0 [&_input]:pointer-events-none col-span-full [scroll-snap-type:x_proximity] [scroll-padding-inline:32px] [&>div]:gap-3 [&_label]:relative [&_label]:grid [&_label]:flex-none [&_label]:gap-1.5 [&_label]:w-32 [&_label]:[scroll-snap-align:start] [&_label]:text-muted-foreground [&_label]:text-ui [&_label]:text-center [&_label]:cursor-pointer [&_label:has(:checked)]:text-ink" role="radiogroup" aria-labelledby="background-choice">
          {BACKGROUNDS.map((b) => (
            <label key={b.value} ref={picked === b.value ? chosen : undefined}>
              <input type="radio" name="background" checked={picked === b.value} onChange={() => setBackground(b.value)} />
              <span className="background-swatch relative bg-background aspect-[16/10] border border-border rounded-md [&>span]:absolute [&>span]:right-1.5 [&>span]:bottom-1.5 [&>span]:grid [&>span]:place-items-center [&>span]:w-5 [&>span]:h-5 [&>span]:rounded-[50%] [&>span]:bg-kit-surface [&>span]:shadow-kit-pill [&>span]:text-kit-ink [&>span]:opacity-0 [&>span]:[scale:0.6] [&>span]:[transition:opacity_150ms_var(--kit-ease),scale_150ms_var(--kit-ease)] [.background-choices_:checked+&>span]:opacity-100 [.background-choices_:checked+&>span]:[scale:1]" style={b.value === "none" ? undefined : { background: bgGradient(bgColors(b.value, dark)) }}>
                <span>
                  <Icon name="tick-02" size={12} />
                </span>
              </span>
              {b.label}
            </label>
          ))}
        </ScrollFade>
      </div>
      <label className={settingsRow}>
        <span>
          Motion <span className={settingsRowHint}>The background flows slowly.</span>
        </span>
        <input type="checkbox" role="switch" className={switchToggle} checked={motion} onChange={(e) => setBackgroundMotion(e.target.checked)} />
      </label>
    </section>
  );
}

function AiSection() {
  const [ai, setAi] = useState<AiSettings | null>(null);
  useEffect(() => {
    const load = () => void loadAiSettings().then(setAi);
    load();
    return onAiSettingsChanged(load);
  }, []);
  return (
    <section aria-labelledby="ai-voice">
      <header className={settingsHead}>
        <h2 id="ai-voice">AI &amp; voice</h2>
        <p className={settingsLead}>Apps call AI and transcription through Alto and never see your keys. Each app spends up to the daily limit you set.</p>
      </header>
      {ai && (
        <>
          <AiKeyField local={ai.anthropicKey} />
          <div className={settingsRow}>
            <span>Transcription</span>
            <Choice label="Transcription provider" value={(ai.voice ?? "device") as VoiceChoice} choices={VOICE_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))} onPick={(voice) => void saveAiSettings({ voice })} />
          </div>
          <KeyField
            label="ElevenLabs API key"
            placeholder="Optional"
            value={ai.elevenlabsKey}
            onSave={(v) => saveAiSettings({ elevenlabsKey: v })}
            help="Only needed for ElevenLabs transcription."
          />
        </>
      )}
    </section>
  );
}

/** Where Settings offers AI Gateway, Alto's own AI gateway app, when no installed app can hold the role. */
const AI_GATEWAY_INSTALL = "/?install=/apps/aigateway/aigateway.wbn";

/**
 * Roles (src/lib/roles.ts): for each OS role, the app that holds it for this person, changed here and nowhere else.
 * The list offers installed apps that declare the role and may hold it (canHoldRole). Signed in only: the account keeps
 * the choice, and the cloud sends each AI call to the gateway's holder. An assistant and a store are asked about once more,
 * with what each will see.
 */
function RolesSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [state, setState] = useState<RolesState | null>(null);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [error, setError] = useState<string>();
  /** The app picked to be the assistant or the store, until the person says yes. */
  const [asking, setAsking] = useState<{ role: Asked; app: AppSummary }>();
  // A change waits as a prompt's yes does: an app can open Settings, and a click meant for the app must not land here.
  const armed = useArmed();
  useEffect(() => {
    if (!signedIn) return setState(null);
    const load = () => void loadRoles().then(setState);
    load();
    return onRolesChanged(load);
  }, [signedIn]);
  useEffect(() => {
    const load = () => void listApps().then(setApps);
    load();
    return onAppsChanged(load);
  }, []);
  // An app here that hasn't followed its move yet is found by the committed moves alone.
  const [moves, setMoves] = useState<Awaited<ReturnType<typeof committedMoves>>>();
  const unknown = !moves && apps.length > 0 && Object.values(state?.holders ?? {}).some((did) => !appNamed(apps, did));
  useEffect(() => {
    if (unknown) void committedMoves().then(setMoves, () => {});
  }, [unknown]);
  const done = (p: Promise<void>) => void p.then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  return (
    <section aria-labelledby="roles">
      <header className={settingsHead}>
        <h2 id="roles">Roles</h2>
        <p className={settingsLead}>Pick the app that does a job for all your apps, like serving AI calls. Only you can change it.</p>
      </header>
      {!signedIn ? (
        <SignedOut>Sign in to pick one. Until then, Alto does each job.</SignedOut>
      ) : (
        state &&
        (Object.keys(ROLES) as RoleName[]).map((role) => {
          const holder = state.holders[role];
          // The one that comes with Alto, Chat or Explore: not twice.
          const own = role === "assistant" ? CHAT_ENTRY : role === "store" ? EXPLORE_ENTRY : undefined;
          const offered = apps.filter((a) => canHoldRole(role, a) && a.bundleId !== own?.id);
          // The account has the DID it was picked under, here or on another device.
          const held = holder && appNamed(apps, holder, moves);
          const value = held ? held.bundleId : (holder ?? "");
          const shown = value && !offered.some((a) => a.bundleId === value) ? (held ? held.name : "An app not installed here") : undefined;
          return (
            <Fragment key={role}>
              <div className={settingsRow}>
                <span>{ROLES[role].title}</span>
                <Choice
                  label={ROLES[role].title}
                  value={value}
                  disabled={!armed}
                  choices={[{ value: "", label: own ? `${own.name} (comes with Alto)` : `${ROLES[role].builtIn} (built in)` }, ...offered.map((a) => ({ value: a.bundleId, label: a.name })), ...(shown ? [{ value, label: shown }] : [])]}
                  onPick={(to) => {
                    const app = offered.find((a) => a.bundleId === to);
                    if (app && role in QUESTIONS) setAsking({ role: role as Asked, app });
                    else done(setRoleHolder(role, to || null));
                  }}
                />
              </div>
              <p className={settingsHint}>
                {ROLES[role].hint}
                {role === "ai-gateway" && holder ? " It uses its own keys, so your key and limits here apply only when signed out. Apps still ask before using AI." : ""}
                {role === "ai-gateway" && offered.length === 0 && (
                  <>
                    {" "}
                    <a href={AI_GATEWAY_INSTALL}>Get AI Gateway</a> to use your OpenAI, Anthropic or Google keys.
                  </>
                )}
              </p>
            </Fragment>
          );
        })
      )}
      {error && (
        <p className={settingsHint} role="alert">
          {error}
        </p>
      )}
      {asking && (
        <ConfirmDialog
          {...roleQuestion(asking)}
          harmless
          onClose={() => setAsking(undefined)}
          onConfirm={() => {
            done(setRoleHolder(asking.role, asking.app.bundleId));
            setAsking(undefined);
          }}
        />
      )}
    </section>
  );
}

/** What picking an app for each of these roles asks: what it gets by it, and what it doesn't. */
const QUESTIONS = {
  assistant: ["While open, it sees which app and file you are in and what you select. It can send that to its servers.", "It can make apps for you, as drafts.", "It can't open your files until you let it in."],
  store: ["It sees which of the apps it lists you have here. It can send that to its servers.", "It can ask you to add apps. Alto asks you each time."],
};
type Asked = keyof typeof QUESTIONS;
function roleQuestion({ role, app }: { role: Asked; app: AppSummary }): { title: string; text: string[]; action: string } {
  const word = ROLES[role].title.toLowerCase();
  return { title: `Make ${shownName(app.name, app.bundleId)} your ${word}?`, text: QUESTIONS[role], action: `Make ${word}` };
}

/**
 * A provider's connection: connected once, in the Alto account. Apps that declare it then
 * ask to use it; Alto makes their calls and they never see the sign-in. The provider sends the browser back to
 * /settings/<id>, where Layout opens Settings at Connections and this finishes the sign-in.
 */
function ProviderSection({ id, title, hint, handle }: { id: ProviderCapability; title: string; hint: string; /** Connect takes the account's handle. */ handle?: boolean }) {
  const { name } = PROVIDERS[id];
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [p, setP] = useState<CloudProvider | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState("");
  /** Disconnected here, and the provider didn't confirm that it ended Alto's authorization. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const finishing = useRef(false);
  useEffect(() => {
    if (!signedIn) return setP(null);
    const load = () => void loadCloudProvider(id).then(setP);
    load();
    return onCloudConnectionsChanged(load);
  }, [signedIn, id]);
  // Back from the provider's sign-in: finish it once, then leave the code out of the address.
  useEffect(() => {
    if (location.pathname !== `/settings/${id}` || !signedIn || finishing.current) return;
    const q = new URLSearchParams(location.search);
    const code = q.get("code");
    const state = q.get("state");
    finishing.current = true;
    void (async () => {
      if (q.get("error")) setError(q.get("error_description") ?? `${name} didn't connect.`);
      else if (code && state) await finishConnect(id, code, state, q.get("iss") ?? undefined).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      navigate("/", { replace: true });
    })();
  }, [location.pathname, location.search, signedIn, navigate, id, name]);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    setUnconfirmed(false);
    fn().then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <p className={settingsHint}>{hint}</p>
      {!p ? null : !p.configured ? (
        <p className={settingsHint}>{title} isn't set up on this Alto yet.</p>
      ) : p.connected ? (
        <div className={settingsRow}>
          <span className={settingsSaved}>
            {p.connected.avatar && <img src={p.connected.avatar} alt="" draggable={false} width={20} height={20} style={{ borderRadius: "50%" }} />}
            <span>@{p.connected.login}</span>
          </span>
          <button type="button" className={ghostButton} disabled={busy} onClick={() => act(async () => setUnconfirmed(!(await disconnect(id))))}>
            Disconnect
          </button>
        </div>
      ) : handle ? (
        <form
          className={settingsRow}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            act(() => startConnect(id, as));
          }}
        >
          <input value={as} onChange={(e) => setAs(e.target.value)} placeholder="alice.bsky.social" aria-label="Your handle" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <button type="submit" disabled={busy || !as.trim()}>
            Connect
          </button>
        </form>
      ) : (
        <div className={settingsRow}>
          <span>Not connected</span>
          <button type="button" disabled={busy} onClick={() => act(() => startConnect(id))}>
            Connect {name}
          </button>
        </div>
      )}
      {p?.connected && p.install && (
        <p className={settingsHint}>
          For private repos, <a href={p.install} target="_blank" rel="noreferrer">install Alto's GitHub App</a> on their owner.
        </p>
      )}
      {unconfirmed && p && !p.connected && (
        <p className={settingsHint} role="status">
          Disconnected. Alto may still be authorized at {name}.
          {id === "github" && (
            <>
              {" "}
              You can revoke it there under <a href="https://github.com/settings/apps/authorizations" target="_blank" rel="noreferrer">Authorized GitHub Apps</a>.
            </>
          )}
        </p>
      )}
      {error && (
        <p className={settingsHint} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Connections: the servers the person connected for an app in Alto's own dialog, each
 * with the app it is for. Remove forgets its key or sign-in at once: the app's next call through it fails.
 */
function ConnectionsSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [custom, setCustom] = useState<CustomConnection[]>([]);
  const [shared, setShared] = useState<SharedConnection[]>([]);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!signedIn) {
      setShared([]);
      return setCustom([]);
    }
    const load = () =>
      void loadCloudConnections().then((c) => {
        setCustom(c?.custom ?? []);
        setShared(c?.shared ?? []);
      });
    load();
    return onCloudConnectionsChanged(load);
  }, [signedIn]);
  useEffect(() => {
    const load = () => void listApps().then(setApps);
    load();
    return onAppsChanged(load);
  }, []);
  if (!signedIn || custom.length + shared.length === 0) return null;
  const me = account.user.id;
  const appName = (did: string) => (did === SESSION_APP ? "your agent sessions" : (apps.find((a) => a.bundleId === did)?.name ?? "an app no longer installed"));
  const remove = (id: string) => void removeConnection(id).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  const how = { key: "a key", oauth: "a sign-in", none: "no key" } as const;
  return (
    <section aria-labelledby="connections">
      <h3 id="connections">Servers</h3>
      <p className={settingsHint}>Servers you connected for an app. Each key goes only to its own server; apps never see it.</p>
      {custom.map((c) => (
        <div key={c.id} className={settingsRow}>
          <span>
            {c.label} <span className={settingsRowHint}>{new URL(c.url).hostname}, {how[c.auth]}, for {appName(c.app)}</span>
            {c.signedOut && (
              <span className={`${settingsRowHint} block`}>
                {c.app === SESSION_APP ? <SignInAgain over connection={c.id} before={`You're signed out of ${c.label}.`} after="Signed in again." onDone={() => void loadCloudConnections(true)} /> : `You're signed out of ${c.label}. Add it again in ${appName(c.app)}.`}
              </span>
            )}
            {(c.uses || c.former) && <span className="settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit] connection-uses block [&.connection-uses.connection-uses]:mt-0.5 [&.connection-uses.connection-uses]:mx-0 [&.connection-uses.connection-uses]:mb-0">Used through its file by {usesLine(c, me)}</span>}
          </span>
          <button type="button" className={ghostButton} onClick={() => remove(c.id)}>
            Remove
          </button>
        </div>
      ))}
      {shared.length > 0 && <p className={settingsHint}>Added with their own key by people you share a file with. Remove takes it off your file.</p>}
      {shared.map((c) => (
        <div key={c.id} className={settingsRow}>
          <span>
            {c.label} <span className={settingsRowHint}>{new URL(c.url).hostname}, for a file of {appName(c.app)}, added by an editor</span>
          </span>
          <button type="button" className={ghostButton} onClick={() => remove(c.id)}>
            Remove
          </button>
        </div>
      ))}
      {error && (
        <p className={settingsHint} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Who called through a connection from its file, most calls first, then those who left it as one count:
 * "Ana, 40 calls, last Dec 9 · you, 1 call, last Dec 11 · former members: 7 calls".
 */
function usesLine(c: CustomConnection, me: string): string {
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const calls = (n: number) => `${n} call${n === 1 ? "" : "s"}`;
  return [
    ...Object.entries(c.uses ?? {})
      .sort(([, a], [, b]) => b.calls - a.calls)
      .map(([id, u]) => `${id === me ? "you" : (u.name ?? "a member without a name")}, ${calls(u.calls)}, last ${day(u.last)}`),
    ...(c.former ? [`former members: ${calls(c.former)}`] : []),
  ].join(" · ");
}

/**
 * The one AI key. Signed in, AI calls use the account's key (shown only as its last four); a key only on this device
 * serves nothing then, so it says so and offers to save it to the account. Signed out, the device's key serves.
 */
function AiKeyField({ local }: { local: string | undefined }) {
  const account = useAccount();
  const [cloud, setCloud] = useState<CloudAi | null>(null);
  const signedIn = account.status === "signed-in";
  useEffect(() => {
    if (!signedIn) return setCloud(null);
    const load = () => void loadCloudAi().then(setCloud);
    load();
    return onCloudAiChanged(load);
  }, [signedIn]);
  const saved = signedIn && cloud?.key.saved;
  // Signed in, the account has no key, and this device has one: it isn't used until it is saved to the account.
  const deviceOnly = signedIn && cloud !== null && !cloud.key.saved && !!local;
  return (
    <KeyField
      label="Anthropic API key"
      placeholder="sk-ant-…"
      value={saved ? undefined : local}
      display={saved ? `sk-ant-${cloud!.key.hint}` : undefined}
      onSave={async (v) => {
        if (signedIn) await (v ? saveCloudKey(v) : removeCloudKey());
        await saveAiSettings({ anthropicKey: v });
      }}
      action={deviceOnly ? { label: "Save to account", run: () => saveCloudKey(local!) } : undefined}
      help={
        !signedIn
          ? "On this device. Used while you're signed out."
          : saved
            ? "Encrypted in your Alto account. Used on every device and in the cloud."
            : deviceOnly
              ? "Only on this device, and not in use while you're signed in. Save it to your account to use it."
              : "Saved encrypted to your Alto account, for every device and the cloud."
      }
    />
  );
}

function KeyField({
  label,
  placeholder,
  value,
  display,
  onSave,
  action,
  help,
}: {
  label: string;
  placeholder: string;
  value: string | undefined;
  /** What to show for a saved value held elsewhere (the account's hint). */
  display?: string;
  onSave: (v: string | undefined) => Promise<void>;
  /** One more step for a saved value, beside Remove (an AI key only on this device: Save to account). */
  action?: { label: string; run: () => Promise<void> };
  help: string;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const done = (p: Promise<void>) =>
    p.then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  const save = (v: string | undefined) => done(onSave(v).then(() => setDraft("")));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = draft.trim();
    if (!v) return;
    void save(v);
  };
  return (
    <form className="settings-key" onSubmit={submit}>
      <label className={settingsRow}>
        <span>{label}</span>
        {value || display ? (
          <span className={settingsSaved}>
            <code>{display ?? maskKey(value)}</code>
            {action && (
              <button type="button" onClick={() => void done(action.run())}>
                {action.label}
              </button>
            )}
            <button type="button" className={ghostButton} onClick={() => void save(undefined)}>
              Remove
            </button>
          </span>
        ) : (
          <span className={settingsSaved}>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={placeholder}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={label}
            />
            <button disabled={!draft.trim()}>Save</button>
          </span>
        )}
      </label>
      <p className={settingsFieldHint}>{help}</p>
      {error && (
        <p className={settingsFieldHint} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const GRANT_LABEL = { granted: "Allowed", denied: "Not allowed" } as const;

/** Every app's grants, revocable. Shared with App info. `away`: the app isn't on this device, so there's no Allow. */
export function GrantList({ did, appName, grants, away = false }: { did: string; appName: string; grants: Kept; away?: boolean }) {
  // Allow waits as a prompt's yes does: an app can open Settings, and a click meant for the app must not land on it.
  const armed = useArmed();
  // Signed in, a change holds at once and waits in the outbox until the account takes it: shown per grant, with why
  // while the account refuses it (grant-outbox.ts tries again).
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOf>>>({});
  useEffect(() => {
    const load = () => void pendingOf(did).then(setPending);
    load();
    return onOutboxChanged((d) => d === did && load());
  }, [did]);
  const [error, setError] = useState<string>();
  const change = (cap: Capability, grant: "granted" | "denied" | undefined) => {
    setError(undefined);
    setGrant(did, cap, grant).catch((e: unknown) => setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`));
  };
  const caps = Object.keys(grants) as Capability[];
  if (caps.length === 0) return <p className={settingsHint}>Nothing asked for yet.</p>;
  return (
    <ul className="grant-list [.settings-pane_&_li]:min-h-12 [.settings-pane_&_li]:m-0 [.settings-pane_&_li]:py-3 [.settings-pane_&_li]:px-0 [.settings-pane_&_li]:border-t [.settings-pane_&_li]:border-t-(color:--dialog-line) [.settings-pane_&_li+li]:mt-0 [&_li]:flex [&_li]:items-center [&_li]:justify-between [&_li]:gap-3 [&_li]:text-body m-0 p-0 list-none [&_li+li]:mt-1.5 [.about_&>li]:py-2.5 [.about_&>li]:px-0 [.about_&>li]:text-[length:inherit] [.about_&>li+li]:m-0 [.about_&>li+li]:[box-shadow:inset_0_1px_var(--start-tile)] [.about_&+.about-list>li:first-child]:[box-shadow:inset_0_1px_var(--start-tile)] [.about_&>li]:flex [.about_&>li]:flex-wrap [.about_&>li]:items-center [.about_&>li]:justify-between [.about_&>li]:gap-[8px_12px]">
      {caps.map((cap) => (
        <Fragment key={cap}>
        <li>
          <span>{CAPABILITIES[cap].label}</span>
          <span className={settingsSaved}>
            <span className={settingsAside}>{GRANT_LABEL[grants[cap]!]}</span>
            {/* A yes whose prompt has a choice (a provider's scopes, AI's daily limit) only that prompt gives, and an app not on this device has no prompt here: Turn off and Ask again, then the app asks. */}
            {!((away || isProvider(cap) || cap === "ai") && grants[cap] !== "granted") && (
              <button
                type="button"
                className={ghostButton}
                disabled={grants[cap] !== "granted" && !armed}
                onClick={() => {
                  if (cap === "microphone") stopVoice(did);
                  change(cap, grants[cap] === "granted" ? "denied" : "granted");
                }}
              >
                {grants[cap] === "granted" ? "Turn off" : "Allow"}
              </button>
            )}
            <button type="button" className={ghostButton} onClick={() => change(cap, undefined)}>
              Ask again
            </button>
          </span>
        </li>
        {pending[cap as AccountCap] && (
          <li>
            <p className={settingsHint} role={pending[cap as AccountCap]!.error ? "alert" : "status"}>
              {pending[cap as AccountCap]!.error
                ? `Not saved to your account yet: ${pending[cap as AccountCap]!.error} Trying again.`
                : "Saving to your account…"}
            </p>
          </li>
        )}
        {cap === "ai" && grants.ai === "granted" && <AiSpendRow did={did} appName={appName} />}
        </Fragment>
      ))}
      {error && (
        <li>
          <p className={settingsHint} role="alert">
            {error}
          </p>
        </li>
      )}
    </ul>
  );
}

export function useGrants(): Awaited<ReturnType<typeof allGrants>> {
  const [all, setAll] = useState<Awaited<ReturnType<typeof allGrants>>>({ known: {}, unread: [] });
  useEffect(() => {
    const load = () => void allGrants().then(setAll);
    load();
    return onPermissionsChanged(load);
  }, []);
  return all;
}

/** Alto's earlier chat asked for AI as an app does, under this DID: what the person answered then is still kept, and taken back here. */
const EARLIER_CHAT = "did:web:appos.assistant-ui.workers.dev:shell:developer";

function AppPermissions() {
  const { known: grants, unread } = useGrants();
  const [apps, setApps] = useState<AppSummary[]>([]);
  useEffect(() => {
    const load = () => void listApps().then(setApps);
    load();
    return onAppsChanged(load);
  }, []);
  // The name each app's notifications were allowed under, kept once seen: a Turn off sends no name.
  const [pushNames, setPushNames] = useState<Record<string, string>>({});
  useEffect(() => {
    void loadCloudPush().then((p) => {
      const named = Object.entries(p?.apps ?? {}).flatMap(([did, a]) => (a.name ? [[did, a.name] as const] : []));
      if (named.length) setPushNames((had) => ({ ...had, ...Object.fromEntries(named) }));
    });
  }, [grants]);
  // An app that moved to another DID (src/lib/did-moves.ts) has its account grants under both: one app, listed once.
  const here = new Set([EARLIER_CHAT, ...apps.flatMap((a) => [a.bundleId, ...movedFromOf(a), ...(a.moving ? [a.moving.to] : [])])]);
  // An app removed from this device (or never on it) keeps its grants: the account's still serve it (its pushes, its
  // AI), so they're listed by DID, under the name its notifications were allowed with when there is one.
  const away = Object.keys(grants)
    .filter((did) => !here.has(did))
    .map((did) => ({ id: did, bundleId: did, name: pushNames[did] ?? did, away: true }));
  const asked = [...(grants[EARLIER_CHAT] ? [{ id: EARLIER_CHAT, bundleId: EARLIER_CHAT, name: "Developer's assistant" }] : []), ...apps.filter((a) => grants[a.bundleId]), ...away];
  return (
    <section aria-labelledby="app-permissions">
      <header className={settingsHead}>
        <h2 id="app-permissions">App permissions</h2>
      </header>
      {unread.length > 0 && <p className={settingsHint}>Can't read these from your Alto account right now: {unread.map((cap) => CAPABILITIES[cap].label).join(", ")}.</p>}
      {asked.length === 0 && unread.length === 0 ? (
        <p className={settingsHint}>No app has asked for a permission yet.</p>
      ) : (
        asked.map((a) => (
          <div key={a.id} className="settings-app [.settings-pane_.settings-app+&]:mt-6 [.settings-pane_&_h3]:mt-0 [.settings-pane_&_h3]:mx-0 [.settings-pane_&_h3]:mb-1 [.settings-pane_&_h3]:font-book [.settings-pane_&_h3]:wrap-anywhere">
            <h3>{a.name}</h3>
            {"away" in a && <p className={settingsHint}>Not on this device.</p>}
            <GrantList did={a.bundleId} appName={a.name} grants={grants[a.bundleId]!} away={"away" in a} />
          </div>
        ))
      )}
    </section>
  );
}
