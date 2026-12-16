import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Avatar } from "./Avatar";
import { CLOUD_NAME, useAccounts, type ShellAccount } from "../lib/accounts";
import { endFileAgent, fileAgents, myHandle, setMyHandle, signOut, type FileAgent } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { CLOUD } from "../lib/live-workers/model";
import { addHost, endHostLogin, finishAddHost, hostLogins, removeHost, setDefaultHost } from "../lib/live-workers/saved-hosts";
import type { HostLogin } from "../lib/live-workers/host-client";
import { AGENT_SCOPES, AGENT_VIA } from "../lib/agent-scopes";
import { connectAddedHost, takeConnectReturn } from "../lib/dbat";

/**
 * A host's answer to Add account → Custom, read once at load (it's in the URL), as the page to go to next: the file's
 * link the account was added from, or the page a host's sign-in (Connect) left; none of those, undefined.
 */
let answer: Promise<string | undefined> | undefined;

/**
 * Settings' Accounts: every account this shell is signed in to, on the appOS
 * Cloud and on other hosts, and Add account. Apps and their files keep working
 * with the account on their own host; new files go to the default one.
 */
export function Accounts({ onClose }: { /** Closes Settings. */ onClose: () => void }) {
  const { accounts, cloud, saved } = useAccounts();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const navigate = useNavigate();
  // A host's sign-in sends the tab back to /accounts (Layout opens Settings here): finished once, and the address left.
  useEffect(() => {
    if (location.pathname !== "/accounts") return;
    // An added host goes on to its DBAT sign-in first (connectAddedHost), and comes back here once more after.
    answer ??= finishAddHost(location.search).then(async (added) => {
      if (!added) return takeConnectReturn();
      return (await connectAddedHost(added.host.url, added.then)) ? new Promise<never>(() => {}) : added.then;
    });
    answer
      .then(
        (then) => {
          navigate(then ?? "/", { replace: true });
          if (then) onClose();
        },
        (e: unknown) => {
          setError(e instanceof Error ? e.message : String(e));
          navigate("/", { replace: true });
        },
      )
      .finally(() => (answer = undefined));
  }, []);
  const ready = saved !== null && cloud.status !== "loading";
  return (
    <section aria-labelledby="accounts">
      <header className="settings-head">
        <h2 id="accounts">Accounts</h2>
        <p className="settings-hint">Where your files are kept. Each file opens with its host's account; new files go to the default.</p>
        {ready && !adding && (
          <button className="accounts-add" onClick={() => (setError(undefined), setAdding(true))}>
            Add account
          </button>
        )}
      </header>
      {error && (
        <p className="accounts-error" role="alert">
          {error}
        </p>
      )}
      {ready &&
        (accounts.length === 0 ? (
          <div className="accounts-empty">
            <p className="accounts-empty-title">No accounts yet</p>
            <p className="settings-hint">Add one to keep files on a server and open them anywhere.</p>
          </div>
        ) : (
          <ul className="account-list" aria-label="Accounts">
            {accounts.map((a) => (
              <AccountRow key={a.host} account={a} isDefault={saved?.default === a.host} />
            ))}
          </ul>
        ))}
      {ready && adding && <AddAccount cloudState={cloud.status} onCancel={() => setAdding(false)} onError={setError} />}
    </section>
  );
}

function AccountRow({ account: a, isDefault }: { account: ShellAccount; isDefault: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="account-row" aria-label={`${a.label} on ${a.hostLabel}`}>
      <div className="account-row-head">
        <Avatar label={a.label} image={a.image} />
        <div className="account-row-who">
          <p className="account-name">
            <span>{a.label}</span>
            {isDefault && (
              <span className="account-badge" title="New files go here">
                Default
              </span>
            )}
          </p>
          <p className="account-row-host">
            {a.host === CLOUD ? a.hostLabel : <code>{a.hostLabel}</code>}
            {a.email && <span> · {a.email}</span>}
          </p>
        </div>
        <span className="account-row-actions">
          {!isDefault && (
            <button type="button" className="ghost" onClick={() => void setDefaultHost(a.host)}>
              Make default
            </button>
          )}
          <button type="button" className="ghost" onClick={() => (a.host === CLOUD ? signOut() : void removeHost(a.host))}>
            Sign out
          </button>
        </span>
      </div>
      {a.id && (
        <dl className="account-details">
          {a.host === CLOUD && <HandleRow />}
          <div className="account-detail">
            <dt>appOS ID</dt>
            <dd>
              <code>{a.id}</code>
              <button type="button" className="ghost" onClick={() => void navigator.clipboard.writeText(a.id!).then(() => setCopied(true))}>
                {copied ? "Copied" : "Copy"}
              </button>
            </dd>
          </div>
        </dl>
      )}
      {a.host === CLOUD && a.id && <CloudAgents />}
      {a.host !== CLOUD && <AgentSignIns host={a.host} />}
    </li>
  );
}

/** What a host login may do, in words: its actions (AGENT_SCOPES), or the one app an app login is for. */
function loginReach(l: Pick<HostLogin, "app" | "scopes">): string {
  if (l.scopes?.length) return l.scopes.map((s) => (AGENT_SCOPES as Record<string, string>)[s] ?? s).join("; ");
  return l.app ? `Can use: ${l.app.split(":").pop()} only` : "Can use: nothing on this host";
}

/** A host's agent sign-ins (device logins): who, what each may do, what it did last, and Revoke. */
function AgentSignIns({ host }: { host: string }) {
  const [logins, setLogins] = useState<HostLogin[]>([]);
  const [error, setError] = useState<string>();
  const load = () => hostLogins(host).then(setLogins, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => void load(), [host]);
  if (!logins.length && !error) return null;
  return (
    <div className="account-agents">
      <p className="account-label">Agents signed in here</p>
      {error && <p className="accounts-error">{error}</p>}
      <ul aria-label={`Agents signed in to ${host}`}>
        {logins.map((l) => {
          const last = l.actions[0];
          return (
            <li key={l.id} className="account-agent">
              <div>
                <p className="account-agent-name">
                  {l.agent}
                  {l.device && <span className="settings-hint"> · on {l.device}</span>}
                </p>
                <p className="settings-hint">{loginReach(l)}</p>
                {last && (
                  <p className="settings-hint">
                    Last: {last.action}
                    {last.file && <> · <code>{last.file}</code></>} · {new Date(last.at).toLocaleString()}
                  </p>
                )}
              </div>
              <button type="button" className="ghost" aria-label={`Revoke ${l.agent}`} onClick={() => void endHostLogin(host, l.id).then(load, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
                Revoke
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}


/**
 * The person's agents in their files on the appOS cloud: each one a program or agent they let into one
 * file (a code they approved, or the consent page), what it says it is, the file, and Revoke, which ends it as the
 * file's Share sheet does.
 */
function CloudAgents() {
  const [agents, setAgents] = useState<FileAgent[]>([]);
  const [error, setError] = useState<string>();
  const load = () => fileAgents().then(setAgents, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => void load(), []);
  if (!agents.length && !error) return null;
  return (
    <div className="account-agents">
      <p className="account-label">Agents in your files</p>
      {error && <p className="accounts-error">{error}</p>}
      <ul aria-label="Agents in your files">
        {agents.map((g) => (
          <li key={`${g.lw} ${g.id}`} className="account-agent">
            <div>
              <p className="account-agent-name">{g.device ?? g.name}</p>
              <p className="settings-hint">
                In <strong>{g.file}</strong> as {g.role}, by {AGENT_VIA[g.via]}
              </p>
              <p className="settings-hint">
                Since {new Date(g.at).toLocaleString()}
                {g.used && <> · last used {new Date(g.used).toLocaleString()}</>}
              </p>
            </div>
            <button type="button" className="ghost" aria-label={`Revoke ${g.device ?? g.name}`} onClick={() => void endFileAgent(g).then(load, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The person's handle in the appOS cloud: what others invite them by. Change it here. */
function HandleRow() {
  const [handle, setHandle] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    myHandle().then(setHandle, () => {});
  }, []);
  if (!handle) return null;
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get("handle") ?? "");
    try {
      setHandle(await setMyHandle(next));
      setEditing(false);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div className="account-detail account-handle">
      <dt>Handle</dt>
      <dd>
        {editing ? (
          <form onSubmit={(e) => void save(e)}>
            <input name="handle" defaultValue={handle} aria-label="Handle" autoFocus maxLength={32} autoComplete="off" spellCheck={false} />
            <button type="submit" className="ghost">
              Save
            </button>
            <button type="button" className="ghost" onClick={() => (setEditing(false), setError(""))}>
              Cancel
            </button>
          </form>
        ) : (
          <>
            <code>@{handle}</code>
            <button type="button" className="ghost" onClick={() => setEditing(true)}>
              Change
            </button>
          </>
        )}
        {error && (
          <span className="accounts-error" role="alert">
            {error}
          </span>
        )}
      </dd>
    </div>
  );
}

/** Add account: pick the host (the appOS Cloud, or Custom… by address), then off to its sign-in. */
function AddAccount({
  cloudState,
  onCancel,
  onError,
}: {
  cloudState: "signed-in" | "signed-out" | "unavailable" | "loading";
  onCancel: () => void;
  onError: (message: string | undefined) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (custom) input.current?.focus();
  }, [custom]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    onError(undefined);
    addHost(address).catch((err: unknown) => {
      onError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    });
  };
  const cloudNote = cloudState === "signed-in" ? "Signed in" : cloudState === "unavailable" ? "Not available here" : location.host;
  return (
    <section className="add-account" aria-labelledby="add-account">
      <h2 id="add-account">Add account</h2>
      {!custom ? (
        <>
          <p className="settings-hint">Where is your account?</p>
          <ul className="host-choices" aria-label="Hosts">
            <li>
              <button
                className="host-choice"
                disabled={cloudState !== "signed-out"}
                onClick={() => signIn("/accounts")}
              >
                <img className="host-choice-icon" src="/icons/icon.svg" alt="" draggable={false} />
                <span>
                  <strong>{CLOUD_NAME}</strong>
                  <small>{cloudNote}</small>
                </span>
              </button>
            </li>
            <li>
              <button className="host-choice" onClick={() => setCustom(true)}>
                <span className="host-choice-icon host-choice-custom" aria-hidden>
                  +
                </span>
                <span>
                  <strong>Custom…</strong>
                  <small>Another appOS host, like your own server</small>
                </span>
              </button>
            </li>
          </ul>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <label className="host-address">
            <span>Host address</span>
            <input
              ref={input}
              type="text"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              placeholder="home.example.com"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              spellCheck={false}
            />
          </label>
          <p className="settings-hint">The host's address, or your account on it (you@home.example.com). You'll sign in there and approve appOS.</p>
          <span className="add-account-actions">
            <button type="button" className="ghost" onClick={() => (onError(undefined), setCustom(false))}>
              Back
            </button>
            <button disabled={busy || !address.trim()}>{busy ? "Checking…" : "Continue"}</button>
          </span>
        </form>
      )}
    </section>
  );
}
