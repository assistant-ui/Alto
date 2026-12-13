import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { AiSpendRow } from "../components/SpendLimit";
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
import { CAPABILITIES, allGrants, grantsOf, onPermissionsChanged, setGrant, type Capability, type Grants, type ProviderCapability } from "../lib/permissions";
import {
  disconnect,
  finishConnect,
  finishSignIn,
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

/**
 * /settings/connections: where a custom connection's own server sends the sign-in window back (appOS's Add connection
 * dialog opened it). It adds the connection, tells the dialog's window, and closes.
 */
export function ConnectionSignIn() {
  const location = useLocation();
  const [done, setDone] = useState<{ ok: boolean; message: string }>();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void finishSignIn(new URLSearchParams(location.search)).then((r) => {
      setDone(r);
      if (r.ok) window.close();
    });
  }, [location.search]);
  return (
    <div className="page settings">
      <h1>Connections</h1>
      <p className="settings-hint" role="status">
        {done ? done.message : "Finishing the sign-in…"}
      </p>
    </div>
  );
}

/** Settings: AI & voice (the user's own keys), and what each app may use. */
export function Settings() {
  const [ai, setAi] = useState<AiSettings | null>(null);
  useEffect(() => {
    const load = () => void loadAiSettings().then(setAi);
    load();
    return onAiSettingsChanged(load);
  }, []);
  return (
    <div className="page settings">
      <h1>Settings</h1>
      <section aria-labelledby="ai-voice">
        <h2 id="ai-voice">AI &amp; voice</h2>
        <p className="settings-hint">
          Apps that use AI or transcription call them through appOS; apps never see your keys. Signed in, your AI key is kept
          in your appOS account, encrypted, and serves every app's AI calls, in appOS and in the cloud. Each app spends up to
          the daily limit you set for it.
        </p>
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
              help="For ElevenLabs transcription. On this device needs no key."
            />
          </>
        )}
      </section>
      <ProviderSection
        id="github"
        name="GitHub"
        title="GitHub"
        hint="Connect GitHub once; apps that use it ask you first, and appOS makes their GitHub calls as you. Apps never see your GitHub sign-in. Read-only unless you allow an app more."
      />
      <ProviderSection
        id="atproto"
        name="your Atmosphere account"
        title="Atmosphere"
        hint="Connect your Atmosphere account (Bluesky and other AT Protocol apps use it) once; apps that publish to it ask you first, naming the kinds of records, and appOS publishes for them as you. Apps can't read anything in the account and never see your sign-in. The account's server ends the sign-in after two weeks; connect again then."
        handle
      />
      <ConnectionsSection />
      <AppPermissions />
    </div>
  );
}

/**
 * A provider's connection (01-spec/10-connections.md): connected once, in the appOS account. Apps that declare it then
 * ask to use it; appOS makes their calls and they never see the sign-in. The provider sends the browser back to
 * /settings/<id>, where this finishes the sign-in.
 */
function ProviderSection({ id, name, title, hint, handle }: { id: ProviderCapability; name: string; title: string; hint: string; /** Connect takes the account's handle. */ handle?: boolean }) {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [p, setP] = useState<CloudProvider | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState("");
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
      navigate("/settings", { replace: true });
    })();
  }, [location.pathname, location.search, signedIn, navigate, id, name]);
  // Decisions made on another device show here too.
  useEffect(() => {
    if (!p) return;
    void (async () => {
      for (const [did, policy] of Object.entries(p.apps)) {
        if (!(await grantsOf(did))[id]) await setGrant(did, id, policy.allowed ? "granted" : "denied", true);
      }
    })();
  }, [p, id]);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <p className="settings-hint">{hint}</p>
      {!signedIn ? (
        <p className="settings-hint">Sign in to appOS to connect {name}.</p>
      ) : !p ? null : !p.configured ? (
        <p className="settings-hint">{title} isn't set up on this appOS yet.</p>
      ) : p.connected ? (
        <div className="settings-row">
          <span className="settings-saved">
            {p.connected.avatar && <img src={p.connected.avatar} alt="" width={20} height={20} style={{ borderRadius: "50%" }} />}
            <span data-testid={`${id}-login`}>@{p.connected.login}</span>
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
          For private repositories, <a href={p.install} target="_blank" rel="noreferrer">install appOS's GitHub App</a> on the account or organization that owns them.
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
 * Connections (01-spec/10-connections.md): the servers the person connected for an app in appOS's own dialog, each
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
  const appName = (did: string) => apps.find((a) => a.bundleId === did)?.name ?? "an app no longer installed";
  const remove = (id: string) => void removeConnection(id).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  const how = { key: "a key", oauth: "a sign-in", none: "no key" } as const;
  return (
    <section aria-labelledby="connections">
      <h2 id="connections">Connections</h2>
      <p className="settings-hint">Servers you connected for an app. appOS keeps each key or sign-in and sends it only to its own server; apps never see one.</p>
      {custom.map((c) => (
        <div key={c.id} className="settings-row" data-testid="connection">
          <span>
            {c.label} <span className="settings-hint">{new URL(c.url).hostname}, {how[c.auth]}, for {appName(c.app)}</span>
            {(c.uses || c.former) && <span className="settings-hint connection-uses">Used through its file by {usesLine(c, me)}</span>}
          </span>
          <button type="button" className="ghost" onClick={() => remove(c.id)}>
            Remove
          </button>
        </div>
      ))}
      {shared.length > 0 && <p className="settings-hint">Added by people you share a file with, for that file. The key or sign-in is theirs. Remove takes it off your file.</p>}
      {shared.map((c) => (
        <div key={c.id} className="settings-row" data-testid="shared-connection">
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
 * The one AI key. Signed in, it is saved in the account (and on this device,
 * for when signed out); the account's copy shows only as its last four.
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
      help={
        signedIn
          ? saved
            ? "In your appOS account, encrypted. Serves your apps' AI calls on every device and in the cloud."
            : "Saved in your appOS account, encrypted. Serves your apps' AI calls on every device and in the cloud."
          : "On this device. Sign in to keep it in your appOS account, for apps' servers in the cloud too."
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
  help,
}: {
  label: string;
  placeholder: string;
  value: string | undefined;
  /** What to show for a saved value held elsewhere (the account's hint). */
  display?: string;
  onSave: (v: string | undefined) => Promise<void>;
  help: string;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const save = (v: string | undefined) =>
    onSave(v).then(
      () => (setDraft(""), setError(undefined)),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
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

/** Every app's grants, revocable. Shared with App info. */
export function GrantList({ did, appName, grants }: { did: string; appName: string; grants: Grants }) {
  const caps = Object.keys(grants) as Capability[];
  if (caps.length === 0) return <p className="settings-hint">Nothing asked for yet.</p>;
  return (
    <ul className="grant-list">
      {caps.map((cap) => (
        <Fragment key={cap}>
        <li>
          <span>{CAPABILITIES[cap].label}</span>
          <span className="settings-saved">
            <span className="settings-hint">{GRANT_LABEL[grants[cap]!]}</span>
            {/* The Atmosphere account's yes names the kinds of records: only its own prompt gives it (Reset, then the app asks). */}
            {!(cap === "atproto" && grants[cap] !== "granted") && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  if (cap === "microphone") stopVoice(did);
                  void setGrant(did, cap, grants[cap] === "granted" ? "denied" : "granted");
                }}
              >
                {grants[cap] === "granted" ? "Turn off" : "Allow"}
              </button>
            )}
            <button type="button" className="ghost" title="Ask next time" onClick={() => void setGrant(did, cap, undefined)}>
              Reset
            </button>
          </span>
        </li>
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
  const asked = apps.filter((a) => grants[a.bundleId]);
  return (
    <section aria-labelledby="app-permissions">
      <h2 id="app-permissions">App permissions</h2>
      {asked.length === 0 ? (
        <p className="settings-hint">No app has asked for a permission yet.</p>
      ) : (
        asked.map((a) => (
          <div key={a.id} className="settings-app">
            <h3>{a.name}</h3>
            <GrantList did={a.bundleId} appName={a.name} grants={grants[a.bundleId]!} />
          </div>
        ))
      )}
    </section>
  );
}
