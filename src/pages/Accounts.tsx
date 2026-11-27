import { useEffect, useRef, useState, type FormEvent } from "react";
import { Avatar } from "../components/Avatar";
import { CLOUD_NAME, useAccounts, type ShellAccount } from "../lib/accounts";
import { myHandle, setMyHandle, signIn, signOut } from "../lib/cloud";
import { CLOUD } from "../lib/live-workers/model";
import { addHost, finishAddHost, removeHost, setDefaultHost, type SavedHost } from "../lib/live-workers/saved-hosts";

/** A host's answer to Add account → Custom, read once at load (it's in the URL). */
let answer: Promise<SavedHost | undefined> | undefined;

/**
 * Manage accounts: every account this shell is signed in to, on the appOS
 * Cloud and on other hosts, and Add account. Apps and their files keep working
 * with the account on their own host; new files go to the default one.
 */
export function Accounts() {
  const { accounts, cloud, saved } = useAccounts();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    answer ??= finishAddHost(location.search);
    answer.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => (answer = undefined));
  }, []);
  const ready = saved !== null && cloud.status !== "loading";
  return (
    <div className="page settings accounts">
      <h1>Accounts</h1>
      <p className="settings-hint">
        The services appOS is signed in to. Apps keep their files on them, and each file opens with the account on its own host.
      </p>
      {error && (
        <p className="accounts-error" role="alert">
          {error}
        </p>
      )}
      {ready &&
        (accounts.length === 0 ? (
          <div className="accounts-empty" data-testid="accounts-empty">
            <p className="accounts-empty-title">No accounts yet</p>
            <p className="settings-hint">Add one to keep your files on a server and open them on every device.</p>
          </div>
        ) : (
          <ul className="account-list" aria-label="Accounts">
            {accounts.map((a) => (
              <AccountRow key={a.host} account={a} isDefault={saved?.default === a.host} />
            ))}
          </ul>
        ))}
      {ready &&
        (adding ? (
          <AddAccount cloudState={cloud.status} onCancel={() => setAdding(false)} onError={setError} />
        ) : (
          <button className="accounts-add" onClick={() => (setError(undefined), setAdding(true))}>
            Add account
          </button>
        ))}
    </div>
  );
}

function AccountRow({ account: a, isDefault }: { account: ShellAccount; isDefault: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="account-row" aria-label={`${a.label} on ${a.hostLabel}`}>
      <Avatar label={a.label} image={a.image} />
      <div className="account-row-who">
        <p className="account-name" data-testid="account-name">
          {a.label}
        </p>
        <p className="account-row-host">
          {a.host === CLOUD ? a.hostLabel : <code>{a.hostLabel}</code>}
          {a.email && <span> · {a.email}</span>}
        </p>
        {isDefault && <p className="account-default">New files go here</p>}
        {a.host === CLOUD && a.id && <HandleRow />}
        {a.id && (
          <p className="account-id">
            <span className="account-label">appOS ID</span>
            <code data-testid="appos-id">{a.id}</code>
            <button className="ghost" onClick={() => void navigator.clipboard.writeText(a.id!).then(() => setCopied(true))}>
              {copied ? "Copied" : "Copy"}
            </button>
          </p>
        )}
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
    </li>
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
    <div className="account-id account-handle">
      <span className="account-label">Handle</span>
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
          <code data-testid="appos-handle">@{handle}</code>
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
                <img className="host-choice-icon" src="/icons/icon.svg" alt="" />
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
          <p className="settings-hint">Its address, or yours there (you@home.example.com). You sign in on the host and approve appOS there.</p>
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
