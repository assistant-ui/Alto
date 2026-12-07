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
import { CAPABILITIES, allGrants, grantsOf, onPermissionsChanged, setGrant, type Capability, type Grants } from "../lib/permissions";
import {
  disconnectGithub,
  finishGithubConnect,
  loadCloudGithub,
  onCloudGithubChanged,
  startGithubConnect,
  type CloudGithub,
} from "../lib/github-account";
import { stopVoice } from "../lib/capabilities/voice";
import {
  disconnectAtproto,
  finishAtprotoConnect,
  loadCloudAtproto,
  onCloudAtprotoChanged,
  startAtprotoConnect,
  type CloudAtproto,
} from "../lib/atproto-account";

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
      <GithubSection />
      <AtmosphereSection />
      <AppPermissions />
    </div>
  );
}

/**
 * GitHub (01-spec/09-github.md): connected once, in the appOS account. Apps that declare appos.github then ask to use
 * it; appOS makes their calls and they never see the token. GitHub sends the browser back to /settings/github, where
 * this finishes the sign-in.
 */
function GithubSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [gh, setGh] = useState<CloudGithub | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const finishing = useRef(false);
  useEffect(() => {
    if (!signedIn) return setGh(null);
    const load = () => void loadCloudGithub().then(setGh);
    load();
    return onCloudGithubChanged(load);
  }, [signedIn]);
  // Back from GitHub's sign-in: finish it once, then leave the code out of the address.
  useEffect(() => {
    if (location.pathname !== "/settings/github" || !signedIn || finishing.current) return;
    const q = new URLSearchParams(location.search);
    const code = q.get("code");
    const state = q.get("state");
    finishing.current = true;
    void (async () => {
      if (q.get("error")) setError(q.get("error_description") ?? "GitHub didn't connect.");
      else if (code && state) await finishGithubConnect(code, state).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      navigate("/settings", { replace: true });
    })();
  }, [location.pathname, location.search, signedIn, navigate]);
  // Decisions made on another device show here too.
  useEffect(() => {
    if (!gh) return;
    void (async () => {
      for (const [did, p] of Object.entries(gh.apps)) {
        if (!(await grantsOf(did)).github) await setGrant(did, "github", p.allowed ? "granted" : "denied");
      }
    })();
  }, [gh]);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  return (
    <section aria-labelledby="github">
      <h2 id="github">GitHub</h2>
      <p className="settings-hint">
        Connect GitHub once; apps that use it ask you first, and appOS makes their GitHub calls as you. Apps never see your
        GitHub sign-in. Read-only unless you allow an app more.
      </p>
      {!signedIn ? (
        <p className="settings-hint">Sign in to appOS to connect GitHub.</p>
      ) : !gh ? null : !gh.configured ? (
        <p className="settings-hint">GitHub isn't set up on this appOS yet.</p>
      ) : gh.connected ? (
        <div className="settings-row">
          <span className="settings-saved">
            {gh.connected.avatar && <img src={gh.connected.avatar} alt="" width={20} height={20} style={{ borderRadius: "50%" }} />}
            <span data-testid="github-login">@{gh.connected.login}</span>
          </span>
          <button type="button" className="ghost" disabled={busy} onClick={() => act(disconnectGithub)}>
            Disconnect
          </button>
        </div>
      ) : (
        <div className="settings-row">
          <span>Not connected</span>
          <button type="button" disabled={busy} onClick={() => act(startGithubConnect)}>
            Connect GitHub
          </button>
        </div>
      )}
      {gh?.connected && gh.install && (
        <p className="settings-hint">
          For private repositories, <a href={gh.install} target="_blank" rel="noreferrer">install appOS's GitHub App</a> on the account or organization that owns them.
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
 * The Atmosphere account (01-spec/10-atproto.md): connected once, in the appOS account, starting from the account the
 * assistant-ui account links (or a handle typed here). Apps that declare appos.atproto then ask to publish to it; appOS
 * makes their calls and they never see the session. The PDS sends the browser back to /settings/atmosphere, where this
 * finishes the sign-in.
 */
function AtmosphereSection() {
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [at, setAt] = useState<CloudAtproto | null>(null);
  const [handle, setHandle] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const finishing = useRef(false);
  useEffect(() => {
    if (!signedIn) return setAt(null);
    const load = () => void loadCloudAtproto().then(setAt);
    load();
    return onCloudAtprotoChanged(load);
  }, [signedIn]);
  // Back from the PDS's sign-in: finish it once, then leave the code out of the address.
  useEffect(() => {
    if (location.pathname !== "/settings/atmosphere" || !signedIn || finishing.current) return;
    const q = new URLSearchParams(location.search);
    finishing.current = true;
    void (async () => {
      if (q.get("error") && !q.get("state")) setError(q.get("error_description") ?? "The Atmosphere account didn't connect.");
      else await finishAtprotoConnect(location.search.slice(1)).then(() => setError(undefined), (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      navigate("/settings", { replace: true });
    })();
  }, [location.pathname, location.search, signedIn, navigate]);
  // Decisions made on another device show here too.
  useEffect(() => {
    if (!at) return;
    void (async () => {
      for (const [did, p] of Object.entries(at.apps)) {
        if (!(await grantsOf(did)).atproto) await setGrant(did, "atproto", p.allowed ? "granted" : "denied");
      }
    })();
  }, [at]);
  const act = (fn: () => Promise<void>) => {
    setBusy(true);
    fn().then(
      () => setError(undefined),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    ).finally(() => setBusy(false));
  };
  const connect = (e?: FormEvent) => {
    e?.preventDefault();
    act(() => startAtprotoConnect(handle.trim() ? { identifier: handle.trim() } : {}));
  };
  const linked = at?.linked;
  return (
    <section aria-labelledby="atmosphere">
      <h2 id="atmosphere">Atmosphere</h2>
      <p className="settings-hint">
        Connect your Atmosphere account once; apps that publish to it ask you first, and appOS makes their calls as you.
        What they publish is public. Apps never see your sign-in.
      </p>
      {!signedIn ? (
        <p className="settings-hint">Sign in to appOS to connect your Atmosphere account.</p>
      ) : !at ? null : !at.configured ? (
        <p className="settings-hint">Atmosphere accounts aren't set up on this appOS yet.</p>
      ) : at.connected ? (
        <div className="settings-row">
          <span className="settings-saved" data-testid="atproto-account">
            {at.connected.handle ? `@${at.connected.handle}` : at.connected.did}
          </span>
          <button type="button" className="ghost" disabled={busy} onClick={() => act(disconnectAtproto)}>
            Disconnect
          </button>
        </div>
      ) : linked ? (
        <div className="settings-row">
          <span>{linked.handle ? `@${linked.handle}` : linked.did}</span>
          <button type="button" disabled={busy} onClick={() => connect()}>
            Connect
          </button>
        </div>
      ) : (
        <form className="settings-row" onSubmit={connect}>
          <input
            type="text"
            autoComplete="username"
            spellCheck={false}
            placeholder="alice.bsky.social"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            aria-label="Atmosphere handle"
          />
          <button disabled={busy || !handle.trim()}>Connect</button>
        </form>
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
        <p className="settings-hint">No app has asked for AI, the microphone, GitHub or your Atmosphere account yet.</p>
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
