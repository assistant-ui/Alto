import { Fragment, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { Group, Panel, Separator } from "react-resizable-panels";
import { shortDay } from "alto-ui/by-day";
import { findByName } from "alto-ui/find";
import { composing } from "alto-ui/keys";
import { Dialog } from "../../components/dialog";
import { AddKey } from "../../components/add-key";
import type { KeyThen } from "../../account/key-ask";
import { Menu, MenuItem } from "../../components/menu";
import { useIsMobile } from "../../components/panels";
import { GrantList, useGrants } from "../../runtime/permissions/grant-list";
import { useAiGateway } from "../../components/use-ai-gateway";
import { useArmed } from "../../components/use-armed";
import { dropKeyCopy, loadCloudAi, onCloudAiChanged, removeCloudKey, saveCloudKey, type CloudAi } from "../../runtime/capabilities/ai-account";
import { isUnread, UNREAD_WORDS, useAccount } from "../../account/session";
import { signIn } from "../../account/sign-in/sign-in";
import { listApps, onAppsChanged } from "../../apps/records/store";
import { movedFromOf, type AppSummary } from "../../apps/records/model";
import {
  loadAiSettings,
  maskKey,
  onAiSettingsChanged,
  saveAiSettings,
  type AiSettings,
  type VoiceChoice,
} from "../../runtime/capabilities/settings";
import { VOICE_PROVIDERS } from "../../runtime/capabilities/voice";
import { CAPABILITIES, PROVIDERS, refreshAccountGrants, type Capability, type ProviderCapability } from "../../runtime/permissions/permissions";
import { PERMISSIONS } from "../../../../../packages/app-bundle/src/swbn/permissions";
import { atprotoApproves } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { HandleField } from "./handle-field";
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
} from "../../account/connections/connections-account";
import { appNamed, committedMoves, newestDid } from "../../apps/updates/identities";
import { CHAT_ENTRY, EXPLORE_ENTRY } from "../../apps/catalog/public-apps";
import { ROLES, canHoldRole, type RoleName, type RolesState } from "../../../../../packages/app-bundle/src/app-roles";
import { forgetFileGrant, loadFileGrants, onFileGrantsChanged } from "../../agents/assistant/file-access";
import { loadRoles, onRolesChanged, setRoleHolder } from "../../account/roles-account";
import { quotedName, shownName } from "../../../../../packages/protocol/src/shown-name";
import { NoticesHere } from "../notices/notices";
import { type SettingsPane, SETTINGS_FINDS, type SettingsFind } from "./panes";
import { seekIn } from "./seek";
import { AI_BILLING_DOCS } from "../../name";
import { Icon } from "../../components/icon";
import { DEVICE_PUSH_TEXT, loadCloudPush, loadPushDevices, removePushDevice, thisPushDeviceId, turnOffPush, turnOnPush, useDevicePush } from "../../runtime/capabilities/push";
import type { PushDeviceSummary } from "../../../../cloud/push";
import { ghostButton } from "../../components/button";
import { SignInAgain } from "../../account/sign-in/sign-in-again";
import { SESSION_APP } from "../../agents/sessions/session-client";
import { ConfirmDialog } from "../../components/home-sheets";
import { findTokens, panelHandle, settingsAside, settingsDialog, settingsHead, settingsHint, settingsLead, settingsSaved } from "../../components/looks";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { AppName, FileName, Name } from "../../components/file-name";

const settingsRow = "shell-settings-row [.settings-pane_&]:min-h-12 [.settings-pane_&]:m-0 [.settings-pane_&]:py-3 [.settings-pane_&]:px-0 [.settings-pane_&]:border-t [.settings-pane_&]:border-t-(color:--dialog-line) flex items-center justify-between gap-3 text-body mt-3";

const settingsPane = "settings-pane flex-1 min-w-0 mt-0 mr-2 mb-2 ml-0.5 rounded-[14px] bg-(color:--find-card) [box-shadow:0_0_0_1px_var(--find-card-edge)] min-h-0 py-6 px-7 overflow-y-auto [&>section:has(>_.settings-empty)]:flex [&>section:has(>_.settings-empty)]:flex-col [&>section:has(>_.settings-empty)]:min-h-full [&>section:first-child]:pt-0 [&>section:first-child]:border-t-0 [&>section:last-child]:mb-0 [&_section_section:not(.add-account)]:mt-8 [&_section_section:not(.add-account)]:mx-0 [&_section_section:not(.add-account)]:mb-0 [&_section_section:not(.add-account)]:p-0 [&_section_section:not(.add-account)]:border-t-0 [&_section_section>h3]:m-0 [&_section_section>h3]:font-book max-desk:mt-0 max-desk:mx-1.5 max-desk:mb-1.5 max-desk:pt-5 max-desk:px-4 max-desk:pb-6";

const settingsFieldHint = "settings-hint [.settings-head>&]:col-span-full [.shell-settings_.settings-head_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_.settings-head_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [&.settings-hint.settings-hint]:[.settings-pane_&]:-mt-2 [&.settings-hint.settings-hint]:[.settings-pane_&]:mx-0 [&.settings-hint.settings-hint]:[.settings-pane_&]:mb-3 [.settings-pane_.shell-settings-row>span>&]:block [&.settings-hint]:[.settings-pane_.shell-settings-row>span>&]:mt-0.5 [&.settings-hint]:[.settings-pane_.shell-settings-row>span>&]:mx-0 [&.settings-hint]:[.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

const settingsRowHint = "settings-hint [.settings-head>&]:col-span-full [.shell-settings_.settings-head_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_.settings-head_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_&]:block [.settings-pane_.shell-settings-row>span>&]:mt-0.5 [.settings-pane_.shell-settings-row>span>&]:mx-0 [.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]";

/** All but Accounts, which has a dialog of its own. */
const FINDS = SETTINGS_FINDS.filter((f) => f.pane !== "accounts");
const byName = (typed: string) => (typed ? findByName(FINDS, typed, (f) => f.name) : FINDS.filter((f) => !f.within));

/**
 * Settings, one dialog over whatever page is open: AI & voice (the user's own keys), how Alto looks, roles, connections, what each app
 * may use, and the way to Agents. Layout opens it at a pane, and Search at a setting in one (openSettings).
 * Laid out in two parts: a field across the top, which finds a pane or a setting by name, over the panes'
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
    if (shown && seek) return seekIn(shown, seek);
  }, [pane, seek, narrow]);

  const names = (
    <nav className="settings-tabs m-0 pt-0.5 px-1.5 pb-1.5 list-none overflow-y-auto [overscroll-behavior:contain] [&_button]:[--icon:20px] [&_button]:flex [&_button]:items-center [&_button]:gap-2.5 [&_button]:w-full [&_button]:h-8.5 [&_button]:py-0 [&_button]:px-2.5 [&_button]:[border:none] [&_button]:rounded-[10px] [&_button]:[background:none] [&_button]:text-inherit [&_button]:[font-family:inherit] [&_button]:text-[length:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit] [&_button]:text-start [&_button[aria-current]]:bg-(color:--find-tile-2) [&_button>span:last-child]:min-w-0 [&_button>span:last-child]:overflow-hidden [&_button>span:last-child]:text-ellipsis [&_button>span:last-child]:whitespace-nowrap [&_button>svg]:flex-none [&_button:is(:hover,_:focus-visible)]:[outline:none] [&&_button:is(:hover,_:focus-visible)]:bg-(color:--find-tile) max-desk:flex max-desk:flex-none max-desk:pt-0 max-desk:overflow-x-auto max-desk:[scrollbar-width:none] max-desk:[&_button]:flex-none max-desk:[&_button]:w-auto" aria-label="Settings">
      {found.map((f, i) => (
        <button key={f.key} type="button" aria-current={i === pick ? "page" : undefined} onClick={() => go(f)}>
          <Icon name={f.icon} size={16} />
          <span>
            {f.name}
            {f.badge && <span className="sidebar-badge ml-2">{f.badge}</span>}
            {f.within && <span className="find-ext text-(color:--find-ink-3) [[aria-current]_&]:text-(color:--find-ink-2)"> in {f.within}</span>}
          </span>
        </button>
      ))}
      {!found.length && <p className="find-note m-0 p-2.5 text-(color:--find-ink-2)">No setting is called {quotedName(typed, 80)}.</p>}
    </nav>
  );
  const shown = (
    <Fragment key={pane}>
      {pane === "ai" && <AiSection />}
      {pane === "roles" && <RolesSection />}
      {pane === "connections" && <ConnectionsPane />}
      {pane === "notifications" && <NotificationsSection onClose={close} />}
      {pane === "permissions" && <AppPermissions />}
      {pane === "agents" && <AgentsSection onClose={close} />}
    </Fragment>
  );
  return (
    // Settings, in the middle of the window. Its field goes across the top with Close
    // at its end; under it the panes' names and the pane on its card, a handle to drag between them
    // (react-resizable-panels). On a phone the names run across, over the pane.
    <Dialog ref={dialog} onClose={onClose} dismissOnBackdrop className={`settings-dialog open:flex [&.settings-dialog]:backdrop:bg-[#0000004d] [--dialog-width:760px] [&.settings-dialog]:[--bg:light-dark(#e9e7e8,#2b2b2c)] ${findTokens} flex-col [&.settings-dialog]:p-0 overflow-hidden [&.settings-dialog]:[box-shadow:inset_0_0_0_1px_var(--find-edge),0_0_0_0.5px_#0000001a,0_4px_4px_#0000000a,0_8px_12px_#00000003] [&.settings-dialog]:text-ui [&.settings-dialog]:leading-ui [&.settings-dialog]:[--dialog-line:var(--find-tile-2)] h-[min(560px,var(--vv-height,100dvh)_-_32px_-_var(--safe-top)_-_var(--safe-bottom))] [&.settings-dialog]:max-h-none m-auto [&_:is(.settings-hint,_.shell-settings-row,_.grant-list_li)]:text-[length:inherit] [&_:is(.settings-hint,_.shell-settings-row,_.grant-list_li)]:leading-[inherit]`} aria-label="Settings">
      <header className="settings-search flex items-center flex-none pr-3">
        <label className="find-field flex items-center gap-2.5 h-13 py-0 pr-3.5 pl-4.5 cursor-text [&>svg]:flex-none [&>svg]:text-(color:--find-icon) [&>input]:flex-1 [&>input]:min-w-0 [&>input]:p-0 [&>input]:[border:none] [&>input]:rounded-none [&>input]:[background:none] [&>input]:text-inherit [&>input]:[font-family:inherit] [&>input]:[font-weight:inherit] [&>input]:[font-style:inherit] [&.find-field]:[&>input]:text-[length:15px] [&>input]:leading-[20px] [&>input]:[outline:none] [&>input::placeholder]:text-(color:--find-ink-3) [&&.find-field]:pointer-coarse:[&>input]:text-[length:16px] flex-1 min-w-0">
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
              // While an input method is choosing a word, its keys are its own.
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
          <div className={`shell-settings [&_h1]:mt-0 [&_h1]:mx-0 [&_h1]:mb-6 [&.shell-settings]:[&_h1]:text-[length:22px] [&_section]:mt-0 [&_section]:mx-0 [&_section]:mb-8 [&_section]:pt-4 [&_section]:border-t [&_section]:border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-2 [&.shell-settings]:[&_h2]:text-[length:15px] [&_h3]:mt-4 [&_h3]:mx-0 [&_h3]:mb-1.5 [&.shell-settings]:[&_h3]:text-ui ${settingsPane}`}>{shown}</div>
        </>
      ) : (
        <Group className="settings-parts flex-1 min-h-0">
          <Panel id="settings-names" defaultSize="15rem" minSize="10rem" maxSize="24rem" groupResizeBehavior="preserve-pixel-size">
            {names}
          </Panel>
          {/* No line of its own: the card's edge is the line. Its grip still shows under the pointer. */}
          <Separator className={`${panelHandle} settings-handle [background:none] [&::before]:bg-(color:--find-icon)`} />
          <Panel id="settings-pane" className={`${settingsDialog} ${settingsPane}`}>
            {shown}
          </Panel>
        </Group>
      )}
    </Dialog>
  );
}

/**
 * In a pane that needs the Alto account, while signed out: what signing in is for (`children`, after "Sign in"), in the pane's middle, and the way in
 * where there is one. Nothing until the account is read, so it never shows to someone signed in.
 */
function SignedOut({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { signInLabel } = useCloudSignIn();
  const { status } = account;
  if (status === "loading" || status === "signed-in") return null;
  return (
    <div className="settings-empty grid flex-1 place-content-center justify-items-center gap-3 p-6 text-muted-foreground text-center text-balance [&>p]:max-w-[44ch] [&>p]:m-0">
      <p>{isUnread(account) ? UNREAD_WORDS : <>{signInLabel} {children}</>}</p>
      {status === "signed-out" && (
        <button type="button" onClick={() => void signIn()}>
          {signInLabel}
        </button>
      )}
    </div>
  );
}

/** Agents: the way to its page, which the shell lists nowhere else. The page has the way back here. */
function AgentsSection({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <section aria-labelledby="agents-pane">
      <header className={settingsHead}>
        <h2 id="agents-pane">
          Agents <span className="sidebar-badge ml-1 inline-block align-middle">Beta</span>
        </h2>
        <p className={settingsLead}>Run coding agents on your Mac and follow them here.</p>
      </header>
      <div className={settingsRow}>
        <span>Hosts and sessions</span>
        <button
          type="button"
          onClick={() => {
            onClose();
            navigate("/agents");
          }}
        >
          Open Agents
        </button>
      </div>
    </section>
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
            hint="For Bluesky and other AT Protocol apps. Apps do only what you allow them. Reconnect every two weeks."
            handle
          />
          <ConnectionsSection />
        </>
      ) : (
        <SignedOut>to connect GitHub, Atmosphere and other servers.</SignedOut>
      )}
    </section>
  );
}

/** One of a few, by name: a pill that opens the shell's menu, the one chosen checked. Never the system's own list. `app`: its label is an app's name, which a translated page leaves as it is. */
function Choice<T extends string>({ label, value, choices, disabled, onPick }: { label: string; value: T; choices: { value: T; label: string; app?: boolean }[]; disabled?: boolean; onPick: (value: T) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const chosen = choices.find((c) => c.value === value);
  return (
    <>
      {/* One of a few: an outlined pill that opens a menu. */}
      <button ref={trigger} type="button" className={`${ghostButton} settings-choice [&.ghost]:flex-none [&.ghost]:gap-1 [&.ghost]:max-w-[60%] [&.ghost]:py-0 [&.ghost]:pr-1.5 [&.ghost]:pl-3 [&.ghost]:border-(color:--dialog-line) [&.ghost]:text-ink [&.ghost]:text-[length:inherit] [&>span]:min-w-0 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap`} aria-haspopup="menu" aria-expanded={open} aria-label={chosen ? `${label}: ${chosen.label}` : label} disabled={disabled} onClick={() => setOpen(!open)}>
        <span>{chosen && <FileName name={chosen.label} ours={!chosen.app} />}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {open && (
        <Menu label={label} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {choices.map((c) => (
            <MenuItem key={c.value} checked={c.value === value} onClick={() => c.value !== value && onPick(c.value)}>
              <FileName name={c.label} ours={!c.app} />
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

/**
 * Notifications: this device's part, turned on here, and every device it's on for, each stopped here.
 * That signs none out, so for a lost one it says where that is done (LostDevice). Which apps may send them is each app's
 * grant, under App permissions; the account holds both.
 */
function NotificationsSection({ onClose }: { onClose: () => void }) {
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
        <p className={settingsLead}>Apps you allow notify each device where this is on, even with Alto closed. They can show on your lock screen. Recent ones are below, and at the bell beside your name.</p>
      </header>
      {!signedIn ? (
        <SignedOut>to get notifications.</SignedOut>
      ) : (
        <>
          <NoticesHere close={onClose} />
          <h3 id="push-here">On your devices</h3>
          <div className={settingsRow} data-setting="This device">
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
              <h3 id="push-devices" data-setting="Your devices">Your devices</h3>
              <p className={settingsHint}>Notifications are on for these. Stopping them doesn't sign the device out.</p>
              {devices.list.map((d) => {
                const name = d.label ?? "Unknown device";
                const added = `${d.id === devices.here ? "This device, added" : "Added"} ${day(d.at)}`;
                return (
                  <div key={d.id} className={settingsRow}>
                    <span>
                      {d.label ? <Name>{name}</Name> : name} <span className={settingsRowHint}>{added}</span>
                    </span>
                    <button type="button" className={ghostButton} disabled={busy} aria-label={`Stop notifications on ${name} (${added})`} onClick={() => act(() => removePushDevice(d.id))}>
                      Stop notifications
                    </button>
                  </div>
                );
              })}
            </>
          )}
          <LostDevice />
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

/** Where a sign-in ends: the person's assistant-ui account, at the list of what is signed in. */
const SIGNED_IN_NOW = "https://accounts.assistant-ui.com/account#sessions";

/**
 * What to do about a lost device: its sign-in to Alto Cloud ends at accounts (from then on it can't renew its access, ten
 * minutes at most, and an app's token it still holds lasts an hour). The rest a browser can hold is in the guide, for
 * everyone, since nothing here knows what that device held ("Use Alto on another device"):
 * whoever adds a kind adds it there.
 *   - A passkey of the account's: it can sign in anew.
 *   - The person's own hosts: each keeps its token until that host ends it.
 *   - The key it starts agents with: on each computer's own list.
 *   - AI and voice keys saved on it.
 *   - Notifications: the list above.
 */
function LostDevice() {
  return (
    <>
      <h3 data-setting="Lost a device?">Lost a device?</h3>
      <p className={`${settingsHint} [&_a]:text-inherit`}>
        <a href={SIGNED_IN_NOW} target="_blank" rel="noopener">Sign it out in your assistant-ui account</a>. Alto Cloud there can go on for about an hour. It may hold more: <a href="/docs/devices#if-you-lose-a-device" target="_blank" rel="noopener">what else to do</a>.
      </p>
    </>
  );
}

function AiSection() {
  const gateway = useAiGateway();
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
        <p className={`${settingsLead} [&_a]:text-inherit`}>Apps call AI and transcription through Alto and never see your keys. {gateway ? `${gateway} counts their AI use. Alto's daily limits don't apply.` : gateway === null && "Alto estimates what each app spends on AI and stops it at the daily limit you set for it. Your provider's bill can differ."} <a href={AI_BILLING_DOCS} target="_blank" rel="noopener">How AI billing works</a></p>
      </header>
      {ai && (
        <>
          <AiKeyField local={ai.anthropicKey} />
          <div className={settingsRow} data-setting="Transcription">
            <span>Transcription</span>
            <Choice label="Transcription provider" value={(ai.voice ?? "device") as VoiceChoice} choices={VOICE_PROVIDERS.map((p) => ({ value: p.id, label: p.label }))} onPick={(voice) => void saveAiSettings({ voice })} />
          </div>
          <KeyField
            label="ElevenLabs API key"
            then={{ kind: "ai", field: "elevenlabsKey" }}
            value={ai.elevenlabsKey}
            onSave={(v) => saveAiSettings({ elevenlabsKey: v })}
            remove={FROM_DEVICE}
            help="Only needed for ElevenLabs transcription. Kept on this device and used by whoever uses Alto here, signed in or not."
          />
        </>
      )}
    </section>
  );
}

/** Where Settings offers AI Gateway, Alto's own AI gateway app, when no installed app can hold the role. */
const AI_GATEWAY_INSTALL = "/?install=/apps/aigateway/aigateway.wbn";

/**
 * Roles: for each OS role, the app that holds it for this person, changed here and nowhere else.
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
        <SignedOut>to pick one. Until then, Alto does each job.</SignedOut>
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
              <div className={settingsRow} data-setting={ROLES[role].title}>
                <span>{ROLES[role].title}</span>
                <Choice
                  label={ROLES[role].title}
                  value={value}
                  disabled={!armed}
                  choices={[{ value: "", label: own ? `${own.name} (comes with Alto)` : `${ROLES[role].builtIn} (built in)` }, ...offered.map((a) => ({ value: a.bundleId, label: a.name, app: true })), ...(shown ? [{ value, label: shown, app: !!held }] : [])]}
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

/** What the account holds and couldn't be read: nobody takes it for none. It is asked for again by itself. */
const UNREAD = "Can't read this from your Alto account right now.";

/** What the apps the person allowed may do that their Atmosphere account hasn't approved for Alto yet. */
const unapproved = (p: CloudProvider) => {
  const asked = p.connected?.scopes ?? ["repo:*"];
  return Object.values(p.apps).flatMap((a) => (a.allowed ? a.scopes : [])).filter((s) => !atprotoApproves(asked, s));
};

/**
 * A provider's connection: connected once, in the Alto account. Apps that declare it then
 * ask to use it; Alto makes their calls and they never see the sign-in. The provider sends the browser back to
 * /settings/<id>, where Layout opens Settings at Connections and this finishes the sign-in.
 */
function ProviderSection({ id, title, hint, handle }: { id: ProviderCapability; title: string; hint: string; /** Connect takes the account's handle. */ handle?: boolean }) {
  const { name } = PROVIDERS[id];
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  /** Undefined until the account says; null when it couldn't. */
  const [p, setP] = useState<CloudProvider | null>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState("");
  /** Disconnected here, and the provider didn't confirm that it ended Alto's authorization. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const finishing = useRef(false);
  useEffect(() => {
    if (!signedIn) return setP(undefined);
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
      <h3 id={id} data-setting={title}>{title}</h3>
      <p className={settingsHint}>{hint}</p>
      {p === null ? (
        <p className={settingsHint}>{UNREAD}</p>
      ) : !p ? null : !p.configured ? (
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
          <HandleField value={as} disabled={busy} onChange={setAs} />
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
      {id === "atproto" && p?.connected && unapproved(p).length > 0 && (
        <div className={settingsRow}>
          <span>Apps you allowed need its approval</span>
          <button type="button" className="shrink-0" disabled={busy} onClick={() => act(() => startConnect(id, p.connected!.login))}>
            Approve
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
      <h3 id="connections" data-setting="Servers">Servers</h3>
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
            {(c.uses || c.former) && <span className="settings-hint [.settings-head>&]:col-span-full [.shell-settings_.settings-head_&]:max-w-[64ch] [.shell-settings_.settings-head_&]:mt-0.5 [.shell-settings_.settings-head_&]:mx-0 [.shell-settings_.settings-head_&]:mb-0 [.shell-settings_.settings-head_&]:text-pretty [.settings-pane_.shell-settings-row+&]:-mt-2 [.settings-pane_.shell-settings-row+&]:mx-0 [.settings-pane_.shell-settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_&]:block [.settings-pane_.shell-settings-row>span>&]:mt-0.5 [.settings-pane_.shell-settings-row>span>&]:mx-0 [.settings-pane_.shell-settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit] connection-uses block [&.connection-uses.connection-uses]:mt-0.5 [&.connection-uses.connection-uses]:mx-0 [&.connection-uses.connection-uses]:mb-0">Used through its file by {usesLine(c, me)}</span>}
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
  const calls = (n: number) => `${n} call${n === 1 ? "" : "s"}`;
  return [
    ...Object.entries(c.uses ?? {})
      .sort(([, a], [, b]) => b.calls - a.calls)
      .map(([id, u]) => `${id === me ? "you" : (u.name ?? "a member without a name")}, ${calls(u.calls)}, last ${shortDay(u.last)}`),
    ...(c.former ? [`former members: ${calls(c.former)}`] : []),
  ].join(" · ");
}

/** A device's key goes from the device alone. */
const FROM_DEVICE = "Remove from this device";

/**
 * The one AI key. Signed in, AI calls use the account's key (shown only as its last four). A key on this device serves
 * nothing then and may be somebody else's: it has a row of its own, which offers to save it to the account by its email
 * while that has none, and the person can enter their own above it all the same. Signed out, the device's key serves.
 */
function AiKeyField({ local }: { local: string | undefined }) {
  const account = useAccount();
  /** Undefined until the account says; null when it couldn't. */
  const [cloud, setCloud] = useState<CloudAi | null>();
  const signedIn = account.status === "signed-in";
  useEffect(() => {
    if (!signedIn) return setCloud(undefined);
    // A copy of the account's key goes from this device first, so what is still here is another one.
    const load = () => void loadCloudAi().then(async (c) => (await dropKeyCopy().catch(() => {}), setCloud(c)));
    load();
    return onCloudAiChanged(load);
  }, [signedIn]);
  const email = account.status === "signed-in" ? account.user.email : null;
  const saved = signedIn && cloud?.key.saved;
  // Not when the account's can't be told from this one (no `is`): it may be its copy.
  const onDevice = signedIn && cloud && (!saved || cloud.key.is) ? local : undefined;
  return (
    <>
      <KeyField
        label="Anthropic API key"
        then={signedIn && !cloud ? undefined : { kind: "ai", field: "anthropicKey" }}
        value={signedIn ? undefined : local}
        display={saved ? `sk-ant-${cloud!.key.hint}` : undefined}
        remove={signedIn ? undefined : FROM_DEVICE}
        onSave={async (v) => {
          if (!signedIn) await saveAiSettings({ anthropicKey: v });
          else if (v) await saveCloudKey(v);
          else await removeCloudKey();
        }}
        help={
          !signedIn
            ? "On this device. Used while you're signed out."
            : !cloud
              ? cloud === null
                ? UNREAD
                : "Checking…"
              : saved
                ? "Encrypted in your Alto account. Used on every device and in the cloud."
                : "Saved encrypted to your Alto account, for every device and the cloud."
        }
      />
      {onDevice && (
        <KeyField
          label="Key on this device"
          value={onDevice}
          remove={FROM_DEVICE}
          onSave={() => saveAiSettings({ anthropicKey: undefined })}
          action={saved ? undefined : { label: "Save to account", run: () => saveCloudKey(onDevice) }}
          help={`Saved on this device and not in use while you're signed in.${saved ? "" : ` If it's yours, save it to ${email ?? "your account"}. It then goes from this device.`}`}
        />
      )}
    </>
  );
}

function KeyField({
  label,
  then,
  value,
  display,
  onSave,
  action,
  remove = "Remove",
  help,
}: {
  label: string;
  /** What a key added here is for; none for a row that only shows one. */
  then?: KeyThen;
  value: string | undefined;
  /** What to show for a saved value held elsewhere (the account's hint). */
  display?: string;
  onSave: (v: string | undefined) => Promise<void>;
  /** One more step for a saved value, beside Remove (an AI key only on this device: Save to account). */
  action?: { label: string; run: () => Promise<void> };
  /** What Remove is called. */
  remove?: string;
  help: string;
}) {
  const [error, setError] = useState<string>();
  const id = useId();
  const done = (p: Promise<void>) =>
    p.then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  const save = (v: string | undefined) => done(onSave(v));
  return (
    <div className="settings-key">
      <div className={settingsRow} role="group" aria-labelledby={id} data-setting={label}>
        <span id={id}>{label}</span>
        {value || display ? (
          <span className={`${settingsSaved} flex-wrap justify-end`}>
            <code>{display ?? maskKey(value)}</code>
            {action && (
              <button type="button" onClick={() => void done(action.run())}>
                {action.label}
              </button>
            )}
            <button type="button" className={ghostButton} onClick={() => void save(undefined)}>
              {remove}
            </button>
          </span>
        ) : (
          then && (
            <span className={settingsSaved}>
              <AddKey label={label} then={then} onKey={(key) => void save(key)} />
            </span>
          )
        )}
      </div>
      <p className={settingsFieldHint}>{help}</p>
      {error && (
        <p className={settingsFieldHint} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Alto's earlier chat asked for AI as an app does, under this DID: what the person answered then is still kept, and taken back here. */
const EARLIER_CHAT = "did:web:appos.assistant-ui.workers.dev:shell:developer";

/** Where the person let Alto's assistant work: each app and file, to take back. Nothing while there is none. */
function AssistantFiles() {
  const [grants, setGrants] = useState<Awaited<ReturnType<typeof loadFileGrants>>>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => void loadRoles().then((roles) => (roles?.files ? loadFileGrants() : null)).then((g) => live && setGrants(g));
    load();
    const off = onFileGrantsChanged(load);
    return () => ((live = false), off());
  }, []);
  if (!grants) return null;
  const rows = [
    ...Object.entries(grants.apps).map(([app, { name }]) => ({ id: app, name: `Always in ${name}`, about: "In files of your own", what: { app } })),
    ...Object.entries(grants.files).sort((a, b) => b[1].at - a[1].at).map(([file, { name, appName }]) => ({ id: file, name, about: appName, what: { file } })),
  ];
  if (!rows.length) return null;
  return (
    <div className="settings-app [.settings-pane_.settings-app+&]:mt-6 [.settings-pane_&_h3]:mt-0 [.settings-pane_&_h3]:mx-0 [.settings-pane_&_h3]:mb-1 [.settings-pane_&_h3]:font-book">
      <h3>Files Alto's assistant may work in</h3>
      <p className={settingsHint}>What it read there stays in your conversations until you delete them.</p>
      <ul className="m-0 p-0 list-none">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 min-h-12 py-3 border-t border-t-(color:--dialog-line) text-body">
            <span className="min-w-0 wrap-anywhere" translate="no">{r.name}</span>
            <span className={settingsSaved}>
              <span className={settingsAside} translate="no">{r.about}</span>
              <button type="button" className={ghostButton} onClick={() => (setError(undefined), forgetFileGrant(r.what).catch((e: unknown) => setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`)))}>
                Ask again
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && <p className={settingsHint} role="alert">{error}</p>}
    </div>
  );
}

/** How long App permissions waits for the committed moves before it lists an app that isn't here. */
const MOVES_WAIT_MS = 5_000;

function AppPermissions() {
  const { known: grants, unread } = useGrants();
  const [listed, setApps] = useState<AppSummary[]>();
  const apps = listed ?? [];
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
  // An app that moved to another DID has its account grants under both: one app, listed once. This device's record says so
  // where the move ran here.
  const here = new Set([EARLIER_CHAT, ...apps.flatMap((a) => [a.bundleId, ...movedFromOf(a), ...(a.moving ? [a.moving.to] : [])])]);
  // The committed moves say it anywhere else: a browser that had the app only since, or doesn't have it. The account is
  // read again after them, so that it has every move they list.
  const { status } = useAccount();
  const strangers = listed ? Object.keys(grants).filter((did) => !here.has(did)) : [];
  const [moves, setMoves] = useState<Awaited<ReturnType<typeof committedMoves>>>();
  const unknown = !moves && strangers.length > 0;
  useEffect(() => {
    if (!unknown) return;
    const none = () => setMoves((was) => was ?? new Map());
    void committedMoves().then(async (read) => (await refreshAccountGrants(), read)).then(setMoves, none);
    // With no answer soon, each DID is listed as it is.
    setTimeout(none, MOVES_WAIT_MS);
  }, [unknown]);
  /**
   * Whether another row says all that `did` was allowed: that of the DID its app has now. What the account keeps is one
   * answer for both; what this device keeps has to be the same.
   */
  const saidByAnother = (did: string) => {
    const at = newestDid(did, moves);
    const now = apps.find((a) => newestDid(a.bundleId, moves) === at)?.bundleId ?? at;
    return now !== did && Object.entries(grants[did]!).every(([cap, answer]) => (status === "signed-in" && PERMISSIONS[cap as Capability].kept === "account") || grants[now]?.[cap as Capability] === answer);
  };
  // An app removed from this device (or never on it) keeps its grants: the account's still serve it (its pushes, its
  // AI), so they're listed by DID, under the name its notifications were allowed with when there is one.
  const away = (moves ? strangers : [])
    .filter((did) => !saidByAnother(did))
    .map((did) => ({ id: did, bundleId: did, name: pushNames[did] ?? did, away: true }));
  const asked = [...(grants[EARLIER_CHAT] ? [{ id: EARLIER_CHAT, bundleId: EARLIER_CHAT, name: "Developer's assistant" }] : []), ...apps.filter((a) => grants[a.bundleId]), ...away];
  return (
    <section aria-labelledby="app-permissions">
      <header className={settingsHead}>
        <h2 id="app-permissions">App permissions</h2>
      </header>
      {unread.length > 0 && <p className={settingsHint}>Can't read these from your Alto account right now: {unread.map((cap) => CAPABILITIES[cap].label).join(", ")}.</p>}
      {asked.length === 0 && unread.length === 0 && !unknown ? (
        <p className={settingsHint}>No app has asked for a permission yet.</p>
      ) : (
        asked.map((a) => (
          <div key={a.id} className="settings-app [.settings-pane_.settings-app+&]:mt-6 [.settings-pane_&_h3]:mt-0 [.settings-pane_&_h3]:mx-0 [.settings-pane_&_h3]:mb-1 [.settings-pane_&_h3]:font-book [.settings-pane_&_h3]:wrap-anywhere">
            <h3>{a.id === EARLIER_CHAT ? a.name : <AppName name={a.name} did={a.bundleId} />}</h3>
            {"away" in a && <p className={settingsHint}>Not on this device.</p>}
            <GrantList did={a.bundleId} appName={a.name} grants={grants[a.bundleId]!} away={"away" in a} />
          </div>
        ))
      )}
      <AssistantFiles />
    </section>
  );
}
