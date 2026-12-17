import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { GOOGLE_SCOPES, googleScope } from "../lib/swbn/manifest";
import { Accounts } from "./Accounts";
import { Dialog } from "./Dialog";
import { AiSpendRow } from "./SpendLimit";
import { useArmed } from "./useArmed";
import { loadCloudAi, onCloudAiChanged, removeCloudKey, saveCloudKey, type CloudAi } from "../lib/ai-account";
import { useAccount } from "../lib/cloud";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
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
import { DEV_ASSISTANT } from "../lib/dev-assistant";
import { CAPABILITIES, PROVIDERS, allGrants, isProvider, onPermissionsChanged, setGrant, type Capability, type Grants, type ProviderCapability } from "../lib/permissions";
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
import { ROLES, mayHoldRole, type RoleName, type RolesState } from "../lib/roles";
import { loadRoles, onRolesChanged, setRoleHolder } from "../lib/roles-account";
import type { SettingsPane } from "../lib/sandbox";
import { Icon, type IconName } from "./Icon";
import { DEVICE_PUSH_TEXT, PUSH_READY, loadCloudPush, loadPushDevices, removePushDevice, thisPushDeviceId, turnOffPush, turnOnPush, useDevicePush } from "../lib/push";
import type { PushDeviceSummary } from "../../../cloud/push";

const PANES: { id: SettingsPane; title: string; icon: IconName }[] = [
  { id: "ai", title: "AI & voice", icon: "ai-magic" },
  { id: "roles", title: "Roles", icon: "briefcase-01" },
  { id: "connections", title: "Connections", icon: "link-01" },
  ...(PUSH_READY ? [{ id: "notifications" as const, title: "Notifications", icon: "notification-03" as const }] : []),
  { id: "permissions", title: "App permissions", icon: "square-lock-02" },
  { id: "accounts", title: "Accounts", icon: "user" },
];

/**
 * Settings, one dialog over whatever page is open: AI & voice (the user's own keys), roles, connections, what each app
 * may use, and the accounts appOS is signed in to. Layout opens it at a pane (openSettings, src/lib/sandbox.ts).
 */
export function SettingsDialog({ pane, onPane, onClose }: { pane: SettingsPane; onPane: (pane: SettingsPane) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  // On a phone the panes' names scroll sideways: the one showing stays in view.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = tabs.current!;
    const reveal = () => list.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [pane]);
  return (
    <Dialog ref={dialog} onClose={onClose} dismissOnBackdrop className="settings-dialog" aria-labelledby="settings-title">
      <nav aria-labelledby="settings-title">
        <h2 id="settings-title">Settings</h2>
        <div ref={tabs} className="settings-tabs">
          {PANES.map((p) => (
            <button key={p.id} type="button" aria-current={p.id === pane ? "page" : undefined} onClick={() => onPane(p.id)}>
              <Icon name={p.icon} size={16} />
              {p.title}
            </button>
          ))}
        </div>
        <button type="button" className="ghost settings-close" aria-label="Close" onClick={close}>
          <Icon name="cancel-01" size={14} />
        </button>
      </nav>
      <div key={pane} className="settings settings-pane">
        {pane === "ai" && <AiSection />}
        {pane === "roles" && <RolesSection />}
        {pane === "connections" && (
          <section aria-labelledby="connections-pane">
            <header className="settings-head">
              <h2 id="connections-pane">Connections</h2>
              <p className="settings-hint">Connect once. Apps ask before using it, and appOS acts for them as you; they never see your sign-in.</p>
            </header>
            <ProviderSection id="google" title="Google" hint="Choose what appOS can read. Mail and Calendar each need your permission." />
            <ProviderSection id="github" title="GitHub" hint="Read-only unless you allow an app more." />
            <ProviderSection
              id="atproto"
              title="Atmosphere"
              hint="For Bluesky and other AT Protocol apps. Apps publish only the records you allow and can't read the account. Reconnect every two weeks."
              handle
            />
            <ConnectionsSection />
          </section>
        )}
        {pane === "notifications" && PUSH_READY && <NotificationsSection />}
        {pane === "permissions" && <AppPermissions />}
        {pane === "accounts" && <Accounts onClose={close} />}
      </div>
    </Dialog>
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
      <header className="settings-head">
        <h2 id="notifications">Notifications</h2>
        <p className="settings-hint">Apps you allow notify each device where this is on, even with appOS closed. Notices show on the lock screen and stay in the avatar menu.</p>
      </header>
      {!signedIn ? (
        <p className="settings-hint">Sign in to get notifications.</p>
      ) : (
        <>
          <div className="settings-row">
            <span>
              This device <span className="settings-hint">{state ? DEVICE_PUSH_TEXT[state] : "Checking…"}</span>
            </span>
            {(state === "off" || state === "on") && (
              <button type="button" className={state === "on" ? "ghost" : undefined} disabled={busy} onClick={() => act(state === "on" ? turnOffPush : turnOnPush)}>
                {state === "on" ? "Turn off" : "Turn on"}
              </button>
            )}
          </div>
          {devices && devices.list.length > 0 && (
            <>
              <h3 id="push-devices">Your devices</h3>
              <p className="settings-hint">Notifications are on for these. Remove one you lost or no longer use, and it gets no more.</p>
              {devices.list.map((d) => {
                const name = d.label ?? "Unknown device";
                const added = `${d.id === devices.here ? "This device, added" : "Added"} ${day(d.at)}`;
                return (
                  <div key={d.id} className="settings-row">
                    <span>
                      {name} <span className="settings-hint">{added}</span>
                    </span>
                    <button type="button" className="ghost" disabled={busy} aria-label={`Remove ${name} (${added})`} onClick={() => act(() => removePushDevice(d.id))}>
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
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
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
      <header className="settings-head">
        <h2 id="ai-voice">AI &amp; voice</h2>
        <p className="settings-hint">Apps call AI and transcription through appOS and never see your keys. Each app spends up to the daily limit you set.</p>
      </header>
      {ai && (
        <>
          <AiKeyField local={ai.anthropicKey} />
          <label className="settings-row">
            <span>Transcription</span>
            <select
              value={ai.voice ?? "device"}
              onChange={(e) => void saveAiSettings({ voice: e.target.value as VoiceChoice })}
              aria-label="Transcription provider"
            >
              {VOICE_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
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

/** Where Settings offers AI Gateway, appOS's own AI gateway app, when no installed app can hold the role. */
const AI_GATEWAY_INSTALL = "/?install=/apps/aigateway/aigateway.swbn";

/**
 * Roles (src/lib/roles.ts): for each OS role, the app that holds it for this person, changed here and nowhere else.
 * The list offers installed apps that declare the role, and of those only the ones appOS lists for it. Signed in only: the account keeps the choice, and the cloud sends each call to the holder.
 */
function RolesSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [state, setState] = useState<RolesState | null>(null);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [error, setError] = useState<string>();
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
  const done = (p: Promise<void>) => void p.then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  return (
    <section aria-labelledby="roles">
      <header className="settings-head">
        <h2 id="roles">Roles</h2>
        <p className="settings-hint">Pick the app that does a job for all your apps, like serving AI calls. Only you can change it.</p>
      </header>
      {!signedIn ? (
        <p className="settings-hint">Sign in to pick one. Until then, appOS does each job.</p>
      ) : (
        state &&
        (Object.keys(ROLES) as RoleName[]).map((role) => {
          const holder = state.holders[role];
          const declaring = apps.filter((a) => a.roles?.includes(role) && a.bundleId.startsWith("did:"));
          const offered = declaring.filter((a) => mayHoldRole(role, a.bundleId));
          const shown = holder && !offered.some((a) => a.bundleId === holder) ? (apps.find((a) => a.bundleId === holder)?.name ?? "An app not installed here") : undefined;
          return (
            <Fragment key={role}>
              <label className="settings-row">
                <span>{ROLES[role].title}</span>
                <select value={holder ?? ""} disabled={!armed} aria-label={ROLES[role].title} onChange={(e) => done(setRoleHolder(role, e.target.value || null))}>
                  <option value="">{ROLES[role].builtIn} (built in)</option>
                  {offered.map((a) => (
                    <option key={a.bundleId} value={a.bundleId}>
                      {a.name}
                    </option>
                  ))}
                  {shown && <option value={holder}>{shown}</option>}
                </select>
              </label>
              <p className="settings-hint">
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
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function GoogleConnection({ provider, busy, act }: { provider: CloudProvider; busy: boolean; act: (fn: () => Promise<void>) => void }) {
  const { connected, managed } = provider;
  const [scopes, setScopes] = useState<string[]>(connected?.scopes ?? []);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const connect = (own: boolean) => {
    const client = own ? { id: clientId.trim(), secret: secret.trim() } : undefined;
    setSecret("");
    act(() => startConnect("google", undefined, { scopes, client }));
  };
  const action = connected ? "Reconnect" : "Connect Google";
  return (
    <div className="google-connection">
      <div className="settings-row">
        <span>
          {connected ? connected.login : "Not connected"}
          {connected && <span className="settings-hint">Connected · {connected.ownClient ? "Your OAuth client" : "Managed by appOS"}</span>}
        </span>
        {connected && <button className="ghost" disabled={busy} onClick={() => act(() => disconnect("google"))}>Disconnect</button>}
      </div>
      <div className="settings-row">
        <div className="google-scopes">
          {GOOGLE_SCOPES.map((scope) => (
            <label key={scope}>
              <input type="checkbox" checked={scopes.includes(scope)} disabled={busy}
                onChange={(e) => setScopes(e.target.checked ? [...scopes, scope] : scopes.filter((s) => s !== scope))} />
              {scope === "gmail.readonly" ? "Gmail" : "Calendar"} · Read only
            </label>
          ))}
        </div>
        {managed && <button disabled={busy || !scopes.length} onClick={() => connect(false)}>{action}</button>}
      </div>
      {connected && <p className="settings-hint">Reconnect to apply changes. Apps will ask again. Manage access in App permissions.</p>}
      {!managed && <p className="settings-hint">Managed sign-in isn’t set up. Use your own Google OAuth client below.</p>}
      <details open={!managed || connected?.ownClient}>
        <summary>Advanced</summary>
        <form onSubmit={(e) => { e.preventDefault(); connect(true); }}>
          <p className="settings-hint">
            In <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">Google Cloud</a>, enable the Gmail or Google Calendar API for each selection. Configure consent, add yourself as a test user and create a Web application client with this redirect URI.
          </p>
          <code>{window.location.origin}/settings/google</code>
          <input aria-label="Client ID" placeholder="Client ID" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
          <input aria-label="Client secret" placeholder="Client secret" autoComplete="off" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <button disabled={busy || !scopes.length || !clientId.trim() || !secret.trim()}>{connected ? "Reconnect" : "Connect"} with my client</button>
        </form>
      </details>
    </div>
  );
}

/**
 * A provider's connection (apps/examples/gallery/docs/01-spec/10-connections.md): connected once, in the appOS account. Apps that declare it then
 * ask to use it; appOS makes their calls and they never see the sign-in. The provider sends the browser back to
 * /settings/<id>, where Layout opens Settings at Connections and this finishes the sign-in.
 */
function ProviderSection({ id, title, hint, handle }: { id: ProviderCapability; title: string; hint: string; /** Connect takes the account's handle. */ handle?: boolean }) {
  const { name } = PROVIDERS[id];
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [p, setP] = useState<CloudProvider | null>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const finishing = useRef(false);
  useEffect(() => {
    if (!signedIn) return setP(null);
    setP(undefined);
    let live = true;
    const load = (force = false) => void loadCloudProvider(id, force).then((next) => { if (live) setP(next); });
    load(id === "google");
    const off = onCloudConnectionsChanged(load);
    return () => { live = false; off(); };
  }, [signedIn, id, signedIn && account.user.id]);
  // Back from the provider's sign-in: finish it once, then leave the code out of the address.
  useEffect(() => {
    if (location.pathname !== `/settings/${id}` || !signedIn || finishing.current) return;
    const q = new URLSearchParams(location.search);
    const code = q.get("code");
    const state = q.get("state");
    finishing.current = true;
    void (async () => {
      if (q.get("error")) setError(id === "google" ? "Google sign-in didn’t finish. Try again." : q.get("error_description") ?? `${name} didn't connect.`);
      else if (code && state) await finishConnect(id, code, state, q.get("iss") ?? undefined).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      navigate("/", { replace: true });
    })();
  }, [location.pathname, location.search, signedIn, navigate, id, name]);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      <p className="settings-hint">{hint}</p>
      {!signedIn ? (
        <p className="settings-hint">Sign in to connect {name}.</p>
      ) : p === undefined ? <p role="status" className="settings-hint">Loading…</p> : !p ? (
        <button className="ghost" onClick={() => void loadCloudProvider(id, true).then(setP)}>Retry loading {title}</button>
      ) : !p.configured ? (
        <p className="settings-hint">{title} isn't set up on this appOS yet.</p>
      ) : id === "google" ? (
        <GoogleConnection key={p.connected?.at ?? "off"} provider={p} busy={busy} act={act} />
      ) : p.connected ? (
        <div className="settings-row">
          <span className="settings-saved">
            {p.connected.avatar && <img src={p.connected.avatar} alt="" draggable={false} width={20} height={20} style={{ borderRadius: "50%" }} />}
            <span>@{p.connected.login}</span>
          </span>
          <button type="button" className="ghost" disabled={busy} onClick={() => act(() => disconnect(id))}>
            Disconnect
          </button>
        </div>
      ) : handle ? (
        <form
          className="settings-row"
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
        <div className="settings-row">
          <span>Not connected</span>
          <button type="button" disabled={busy} onClick={() => act(() => startConnect(id))}>
            Connect {name}
          </button>
        </div>
      )}
      {p?.connected && p.install && (
        <p className="settings-hint">
          For private repos, <a href={p.install} target="_blank" rel="noreferrer">install appOS's GitHub App</a> on their owner.
        </p>
      )}
      {error && (
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Connections (apps/examples/gallery/docs/01-spec/10-connections.md): the servers the person connected for an app in appOS's own dialog, each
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
  const appName = (did: string) => (did === "agent-session" ? "your agent sessions" : (apps.find((a) => a.bundleId === did)?.name ?? "an app no longer installed"));
  const remove = (id: string) => void removeConnection(id).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  const how = { key: "a key", oauth: "a sign-in", none: "no key" } as const;
  return (
    <section aria-labelledby="connections">
      <h3 id="connections">Servers</h3>
      <p className="settings-hint">Servers you connected for an app. Each key goes only to its own server; apps never see it.</p>
      {custom.map((c) => (
        <div key={c.id} className="settings-row">
          <span>
            {c.label} <span className="settings-hint">{new URL(c.url).hostname}, {how[c.auth]}, for {appName(c.app)}</span>
            {(c.uses || c.former) && <span className="settings-hint connection-uses">Used through its file by {usesLine(c, me)}</span>}
          </span>
          <button type="button" className="ghost" onClick={() => remove(c.id)}>
            Remove
          </button>
        </div>
      ))}
      {shared.length > 0 && <p className="settings-hint">Added with their own key by people you share a file with. Remove takes it off your file.</p>}
      {shared.map((c) => (
        <div key={c.id} className="settings-row">
          <span>
            {c.label} <span className="settings-hint">{new URL(c.url).hostname}, for a file of {appName(c.app)}, added by an editor</span>
          </span>
          <button type="button" className="ghost" onClick={() => remove(c.id)}>
            Remove
          </button>
        </div>
      ))}
      {error && (
        <p className="settings-hint" role="alert">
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
            ? "Encrypted in your appOS account. Used on every device and in the cloud."
            : deviceOnly
              ? "Only on this device, so it isn't used while you're signed in. Save it to your account to use it."
              : "Saved encrypted to your appOS account, for every device and the cloud."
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
      <label className="settings-row">
        <span>{label}</span>
        {value || display ? (
          <span className="settings-saved">
            <code>{display ?? maskKey(value)}</code>
            {action && (
              <button type="button" onClick={() => void done(action.run())}>
                {action.label}
              </button>
            )}
            <button type="button" className="ghost" onClick={() => void save(undefined)}>
              Remove
            </button>
          </span>
        ) : (
          <span className="settings-saved">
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
      <p className="settings-hint">{help}</p>
      {error && (
        <p className="settings-hint" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

const GRANT_LABEL = { granted: "Allowed", denied: "Not allowed" } as const;

/** Every app's grants, revocable. Shared with App info. `away`: the app isn't on this device, so there's no Allow. */
export function GrantList({ did, appName, grants, away = false }: { did: string; appName: string; grants: Grants; away?: boolean }) {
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
  const change = (cap: Capability, grant: "granted" | "denied" | undefined) => void setGrant(did, cap, grant);
  const caps = Object.keys(grants) as Capability[];
  if (caps.length === 0) return <p className="settings-hint">Nothing asked for yet.</p>;
  return (
    <ul className="grant-list">
      {caps.map((cap) => (
        <Fragment key={cap}>
        <li className={cap === "google" ? "google-grant" : undefined}>
          <span>{cap === "google" ? googleScope(did) === "gmail.readonly" ? "Gmail · Read only" : "Google Calendar · Read only" : CAPABILITIES[cap].label}</span>
          <span className="settings-saved">
            <span className="settings-hint">{GRANT_LABEL[grants[cap]!]}</span>
            {/* A yes whose prompt has a choice (a provider's scopes, AI's daily limit) only that prompt gives, and an app not on this device has no prompt here: Turn off and Reset, then the app asks. */}
            {!((away || isProvider(cap) || cap === "ai") && grants[cap] !== "granted") && (
              <button
                type="button"
                className="ghost"
                disabled={grants[cap] !== "granted" && !armed}
                onClick={() => {
                  if (cap === "microphone") stopVoice(did);
                  change(cap, grants[cap] === "granted" ? "denied" : "granted");
                }}
              >
                {grants[cap] === "granted" ? "Turn off" : "Allow"}
              </button>
            )}
            <button type="button" className="ghost" title="Ask next time" onClick={() => change(cap, undefined)}>
              Reset
            </button>
          </span>
        </li>
        {pending[cap as AccountCap] && (
          <li>
            <p className="settings-hint" role={pending[cap as AccountCap]!.error ? "alert" : "status"}>
              {pending[cap as AccountCap]!.error
                ? `Not saved to your account yet: ${pending[cap as AccountCap]!.error} Trying again.`
                : "Saving to your account…"}
            </p>
          </li>
        )}
        {cap === "ai" && grants.ai === "granted" && <AiSpendRow did={did} appName={appName} />}
        </Fragment>
      ))}
    </ul>
  );
}

export function useGrants(): Record<string, Grants> {
  const [all, setAll] = useState<Record<string, Grants>>({});
  useEffect(() => {
    const load = () => void allGrants().then(setAll);
    load();
    return onPermissionsChanged(load);
  }, []);
  return all;
}

function AppPermissions() {
  const grants = useGrants();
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
  // The Developer page's assistant asks for AI as an app does, and is none of the installed ones.
  const here = new Set([DEV_ASSISTANT.bundleId, ...apps.map((a) => a.bundleId)]);
  // An app removed from this device (or never on it) keeps its grants: the account's still serve it (its pushes, its
  // AI), so they're listed by DID, under the name its notifications were allowed with when there is one.
  const away = Object.keys(grants)
    .filter((did) => !here.has(did))
    .map((did) => ({ id: did, bundleId: did, name: pushNames[did] ?? did, away: true }));
  const asked = [...(grants[DEV_ASSISTANT.bundleId] ? [DEV_ASSISTANT] : []), ...apps.filter((a) => grants[a.bundleId]), ...away];
  return (
    <section aria-labelledby="app-permissions">
      <header className="settings-head">
        <h2 id="app-permissions">App permissions</h2>
      </header>
      {asked.length === 0 ? (
        <p className="settings-hint">No app has asked for a permission yet.</p>
      ) : (
        asked.map((a) => (
          <div key={a.id} className="settings-app">
            <h3>{a.name}</h3>
            {"away" in a && <p className="settings-hint">Not on this device.</p>}
            <GrantList did={a.bundleId} appName={a.name} grants={grants[a.bundleId]!} away={"away" in a} />
          </div>
        ))
      )}
    </section>
  );
}
