import { Fragment, useEffect, useState, type FormEvent } from "react";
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
import { CAPABILITIES, allGrants, onPermissionsChanged, setGrant, type Capability, type Grants } from "../lib/permissions";
import { stopVoice } from "../lib/capabilities/voice";
import { addHost, finishAddHost, loadHosts, onHostsChanged, removeHost, setDefaultHost, type SavedHost, type SavedHosts } from "../lib/actors/saved-hosts";
import { CLOUD } from "../lib/actors/model";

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
      <ActorHosts />
      <AppPermissions />
    </div>
  );
}

/** The host's answer to "Add a host", read once at load (it's in the URL). */
let answer: Promise<SavedHost | undefined> | undefined;

/** Settings → Actor hosts: the backends this shell is signed in to, the cloud among them, and the default. */
function ActorHosts() {
  const [saved, setSaved] = useState<SavedHosts | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const load = () => void loadHosts().then(setSaved);
    answer ??= finishAddHost(location.search);
    answer.then(load, (e: unknown) => (setError(e instanceof Error ? e.message : String(e)), load())).finally(() => (answer = undefined));
    return onHostsChanged(load);
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    addHost(url).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    });
  };
  if (saved === null) return null;
  const rows = [{ id: CLOUD, label: "appOS cloud" }, ...saved.hosts.map((h) => ({ id: h.id, label: h.id }))];
  return (
    <section aria-labelledby="actor-hosts">
      <h2 id="actor-hosts">Actor hosts</h2>
      <p className="settings-hint">Apps keep their data in actors on these hosts. New actors go to the default host.</p>
      <ul className="grant-list" aria-label="Hosts">
        {rows.map((h) => (
          <li key={h.id} aria-label={h.label}>
            <span>
              {h.id === CLOUD ? h.label : <code>{h.label}</code>}
              {saved.default === h.id && <span className="settings-hint"> · Default</span>}
            </span>
            <span className="settings-saved">
              {saved.default !== h.id && (
                <button type="button" className="ghost" onClick={() => void setDefaultHost(h.id)}>
                  Make default
                </button>
              )}
              {h.id !== CLOUD && (
                <button type="button" className="ghost" onClick={() => void removeHost(h.id)}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <form className="settings-key" onSubmit={submit}>
        <label className="settings-row">
          <span>Host URL</span>
          <span className="settings-saved">
            <input
              type="text"
              inputMode="url"
              placeholder="home.example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-label="Host URL"
              spellCheck={false}
            />
            <button disabled={busy || !url.trim()}>{busy ? "Opening…" : "Add a host"}</button>
          </span>
        </label>
        <p className="settings-hint">You sign in on the host and approve appOS there.</p>
      </form>
      {error && <p className="settings-hint" role="alert">{error}</p>}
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
        <p className="settings-hint">No app has asked for AI or the microphone yet.</p>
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
