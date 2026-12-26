import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Avatar } from "./Avatar";
import { CLOUD_NAME, useAccounts, type ShellAccount } from "../lib/accounts";
import { allowedShells, endFileAgent, fileAgents, isUnread, myHandle, myStorage, removeShell, setMyHandle, signOut, type AllowedShell, type FileAgent } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { CLOUD } from "../lib/live-workers/model";
import { amount } from "../../../cloud/person-storage";
import { addHost, endHostLogin, finishAddHost, hostLogins, removeHost, setDefaultHost, signInAgain } from "../lib/live-workers/saved-hosts";
import { refusedSignIn, type HostLogin } from "../lib/live-workers/host-client";
import { AGENT_SCOPES, AGENT_VIA } from "../lib/agent-scopes";
import { connectAddedHost, takeConnectReturn } from "../lib/dbat";
import { ghostButton } from "./Button";
import { LegalLinks } from "./LegalLinks";
import { settingsHead, settingsHint, settingsLead } from "./looks";

const hostChoiceIcon = "host-choice-icon w-8 h-8 flex-none rounded-sm";

const hostChoice = "host-choice w-full h-auto min-h-14 flex items-center gap-3 py-2.5 px-3 border border-border rounded-md bg-background text-foreground font-normal text-left [&:hover:not(:disabled)]:[outline:none] [&:hover:not(:disabled)]:border-muted-foreground [&:hover:not(:disabled)]:bg-subtle focus-visible:[outline:none] focus-visible:border-muted-foreground focus-visible:bg-subtle [&>span:last-child]:grid [&>span:last-child]:min-w-0 [&_small]:text-muted-foreground [&_small]:text-caption [&_small]:overflow-hidden [&_small]:text-ellipsis [&_small]:whitespace-nowrap";

const accountAgent = "account-agent flex items-start justify-between gap-2 py-1.5 px-0 border-t border-t-border [&>div]:min-w-0 [&>div]:wrap-anywhere [&.account-agent]:[&_p]:m-0 [&_button]:flex-none";

const accountLabel = "account-label m-0 text-muted-foreground text-caption";

const accountAgents = "account-agents mt-3.5 text-caption [&_ul]:list-none [&_ul]:mt-1 [&_ul]:mx-0 [&_ul]:mb-0 [&_ul]:p-0";

const accountDetail = "account-detail flex items-center justify-between gap-4 min-h-11 py-1.5 px-0 border-t border-t-(color:--dialog-line) text-ui last:pb-0 [&_dt]:flex-none [&_dt]:text-muted-foreground [&_dd]:flex [&_dd]:items-center [&_dd]:justify-end [&_dd]:gap-[4px_8px] [&_dd]:min-w-0 [&_dd]:m-0 [&_dd_code]:min-w-0 [&_dd_code]:overflow-hidden [&_dd_code]:text-ellipsis [&_dd_code]:whitespace-nowrap [&_dd_code]:text-caption [&_dd_form]:flex [&_dd_form]:items-center [&_dd_form]:gap-1 [&_dd_input]:w-45 [&_dd_input]:h-7 [&_dd_input]:py-0 [&_dd_input]:px-2 [&_dd_input]:border [&_dd_input]:border-input-line [&_dd_input]:rounded-sm [&_dd_input]:bg-background [&_dd_input]:text-foreground [&_dd_input]:[font-family:inherit] [&_dd_input]:text-[length:inherit] [&_dd_input]:[font-weight:inherit] [&_dd_input]:[font-style:inherit] [&_dd_input]:leading-[inherit] [&_button.ghost]:min-w-16 [&_button.ghost]:justify-center [&_dd:has(.accounts-error)]:flex-wrap";

const accountsError = "accounts-error mt-0 mx-0 mb-4 py-2.5 px-3 border border-[color-mix(in_srgb,var(--danger)_40%,var(--border))] rounded-sm text-danger text-body [.account-detail_&]:basis-full [.account-detail_&]:m-0 [.account-detail_&]:text-right";

/**
 * A host's answer to Add account → Custom, read once at load (it's in the URL), as the page to go to next: the file's
 * link the account was added from, or the page a host's sign-in (Connect) left; none of those, undefined.
 */
let answer: Promise<string | undefined> | undefined;

/**
 * Settings' Accounts: every account this shell is signed in to, on the Alto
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
      {/* A pane's head, after assistant-cloud's PageHeader: its title, what it's for, and its one action on the right. */}
      <header className={settingsHead}>
        <h2 id="accounts">Accounts</h2>
        <p className={settingsLead}>Where your files are kept. Each file opens with its host's account; new files go to the default.</p>
        {ready && !adding && (
          <button className="accounts-add" onClick={() => (setError(undefined), setAdding(true))}>
            Add account
          </button>
        )}
      </header>
      {error && (
        <p className={accountsError} role="alert">
          {error}
        </p>
      )}
      {ready &&
        (accounts.length === 0 ? (
          <div className="accounts-empty mt-0 mx-0 mb-5 py-12 px-6 text-center">
            <p className="accounts-empty-title m-0 font-book">No accounts yet</p>
            <p className="settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_&]:max-w-[64ch] [.settings-pane_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.settings-row>span>&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 mt-1 mx-0 [&.settings-hint.settings-hint]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]">Add one to keep files on a server and open them anywhere.</p>
          </div>
        ) : (
          <ul className="account-list mt-0 mx-0 mb-5 p-0 list-none border border-border rounded-md" aria-label="Accounts">
            {accounts.map((a) => (
              <AccountRow key={a.host} account={a} isDefault={saved?.default === a.host} />
            ))}
          </ul>
        ))}
      {ready && adding && <AddAccount cloudState={isUnread(cloud) ? "unread" : cloud.status} onCancel={() => setAdding(false)} onError={setError} />}
      <p className={`${settingsHint} accounts-legal flex gap-3 [&_a]:text-inherit`}>
        <LegalLinks />
      </p>
    </section>
  );
}

function AccountRow({ account: a, isDefault }: { account: ShellAccount; isDefault: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="account-row p-4 [.account-row+&]:border-t [.account-row+&]:border-t-border [&_.avatar]:w-10 [&_.avatar]:h-10" aria-label={`${a.label} on ${a.hostLabel}`}>
      <div className="account-row-head flex items-center flex-wrap gap-[8px_12px]">
        <Avatar label={a.label} image={a.image} />
        <div className="account-row-who [flex:1_1_220px] min-w-0 [&_p]:m-0 [&_p]:overflow-hidden [&_p]:text-ellipsis [&_p]:whitespace-nowrap">
          <p className="account-name font-book flex items-center gap-2 [&>span:first-child]:min-w-0 [&>span:first-child]:overflow-hidden [&>span:first-child]:text-ellipsis">
            <span>{a.label}</span>
            {isDefault && (
              <span className="account-badge flex-none py-0 px-1.5 border border-(color:--dialog-line) rounded-xs text-muted-foreground text-[length:11px] font-book leading-[18px]" title="New files go here">
                Default
              </span>
            )}
          </p>
          <p className="account-row-host text-muted-foreground text-ui [&_code]:text-caption">
            {a.host === CLOUD ? a.hostLabel : <code>{a.hostLabel}</code>}
            {a.email && <span> · {a.email}</span>}
          </p>
        </div>
        <span className="account-row-actions flex gap-1 ml-auto max-xs:ml-13">
          {!isDefault && (
            <button type="button" className={ghostButton} onClick={() => void setDefaultHost(a.host)}>
              Make default
            </button>
          )}
          <button type="button" className={ghostButton} onClick={() => (a.host === CLOUD ? signOut() : void removeHost(a.host))}>
            Sign out
          </button>
        </span>
      </div>
      {a.id && (
        // The account's details, as a ledger under it: its name for each on the left, the value and its action on the
        // right.
        <dl className="account-details mt-3.5 mx-0 mb-0">
          {a.host === CLOUD && <HandleRow />}
          {a.host === CLOUD && <StorageRow />}
          <div className={accountDetail}>
            <dt>Alto ID</dt>
            <dd>
              <code>{a.id}</code>
              <button type="button" className={ghostButton} onClick={() => void navigator.clipboard.writeText(a.id!).then(() => setCopied(true))}>
                {copied ? "Copied" : "Copy"}
              </button>
            </dd>
          </div>
        </dl>
      )}
      {a.host === CLOUD && a.id && <CloudAgents />}
      {a.host === CLOUD && a.id && <AllowedShells />}
      {a.host !== CLOUD && <AgentSignIns host={a.host} />}
    </li>
  );
}

/** What a host login may do, in words: its actions (AGENT_SCOPES), or the one app an app login is for. */
function loginReach(l: Pick<HostLogin, "app" | "scopes">): string {
  if (l.scopes?.length) return l.scopes.map((s) => (AGENT_SCOPES as Record<string, string>)[s] ?? s).join("; ");
  return l.app ? `Can use: ${l.app.split(":").pop()} only` : "Can use: nothing on this host";
}

/** A host's agent sign-ins (device logins): who, what each may do, what it did last, and Revoke. One that signed this Alto out says so instead, with the way back in. */
function AgentSignIns({ host }: { host: string }) {
  const [logins, setLogins] = useState<HostLogin[]>([]);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState<string>();
  const failed = (e: unknown) => (refusedSignIn(e) ? setSignedOut(true) : setError(e instanceof Error ? e.message : String(e)));
  const load = () => hostLogins(host).then(setLogins, failed);
  useEffect(() => void load(), [host]);
  if (signedOut)
    return (
      <>
        <div className={`${accountDetail} mt-3.5`}>
          <span className="min-w-0 wrap-anywhere">You're signed out of {host}.</span>
          <button type="button" className={`${ghostButton} flex-none`} onClick={() => void signInAgain(host).catch(failed)}>
            Sign in again
          </button>
        </div>
        {error && <p className={accountsError}>{error}</p>}
      </>
    );
  if (!logins.length && !error) return null;
  return (
    <div className={accountAgents}>
      <p className={accountLabel}>Agents signed in here</p>
      {error && <p className={accountsError}>{error}</p>}
      <ul aria-label={`Agents signed in to ${host}`}>
        {logins.map((l) => {
          const last = l.actions[0];
          return (
            <li key={l.id} className={accountAgent}>
              <div>
                <p className="account-agent-name font-book">
                  {l.agent}
                  {l.device && <span className="settings-hint [.settings-head>&]:col-span-full [.settings_.settings-head_&]:max-w-[64ch] [.settings_.settings-head_&]:mt-0.5 [.settings_.settings-head_&]:mx-0 [.settings_.settings-head_&]:mb-0 [.settings_.settings-head_&]:text-pretty [.settings-pane_.settings-row+&]:-mt-2 [.settings-pane_.settings-row+&]:mx-0 [.settings-pane_.settings-row+&]:mb-3 [.settings-pane_.settings-key_&]:-mt-2 [.settings-pane_.settings-key_&]:mx-0 [.settings-pane_.settings-key_&]:mb-3 [.settings-pane_.settings-row>span>&]:block [.settings-pane_.settings-row>span>&]:mt-0.5 [.settings-pane_.settings-row>span>&]:mx-0 [.settings-pane_.settings-row>span>&]:mb-0 [.settings-pane_section_section>h3+&]:mt-0.5 [.settings-pane_section_section>h3+&]:mx-0 [.settings-pane_section_section>h3+&]:mb-3 mt-1 mx-0 mb-3 text-muted-foreground text-body leading-body [.settings-key_&]:mt-0.5 [.grant-list_&]:m-0 [.accounts-empty_&]:mt-1 [.accounts-empty_&]:mx-0 [.accounts-empty_&]:mb-0 [.about_&]:text-muted-foreground [.about_&]:text-[length:inherit] [.about_&]:leading-[inherit]"> · on {l.device}</span>}
                </p>
                <p className={settingsHint}>{loginReach(l)}</p>
                {last && (
                  <p className={settingsHint}>
                    Last: {last.action}
                    {last.file && <> · <code>{last.file}</code></>} · {new Date(last.at).toLocaleString()}
                  </p>
                )}
              </div>
              <button type="button" className={ghostButton} aria-label={`Revoke ${l.agent}`} onClick={() => void endHostLogin(host, l.id).then(load, failed)}>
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
 * The person's agents in their files on the Alto cloud: each one a program or agent they let into one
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
    <div className={accountAgents}>
      <p className={accountLabel}>Agents in your files</p>
      {error && <p className={accountsError}>{error}</p>}
      <ul aria-label="Agents in your files">
        {agents.map((g) => (
          <li key={`${g.lw} ${g.id}`} className={accountAgent}>
            <div>
              <p className="account-agent-name font-book">{g.device ?? g.name}</p>
              <p className={settingsHint}>
                In <strong>{g.file}</strong> as {g.role}, by {AGENT_VIA[g.via]}
              </p>
              <p className={settingsHint}>
                Since {new Date(g.at).toLocaleString()}
                {g.used && <> · last used {new Date(g.used).toLocaleString()}</>}
              </p>
            </div>
            <button type="button" className={ghostButton} aria-label={`Revoke ${g.device ?? g.name}`} onClick={() => void endFileAgent(g).then(load, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The other sites the person let open their apps with this account (/dbat/signin), and Remove, which takes that back. */
function AllowedShells() {
  const [shells, setShells] = useState<AllowedShell[]>([]);
  const [error, setError] = useState<string>();
  const load = () => allowedShells().then(setShells, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => void load(), []);
  if (!shells.length && !error) return null;
  return (
    <div className={accountAgents}>
      <p className={accountLabel}>Sites that open your apps</p>
      {error && <p className={accountsError}>{error}</p>}
      <ul aria-label="Sites that open your apps">
        {shells.map((s) => (
          <li key={s.origin} className={accountAgent}>
            <div>
              <p className="account-agent-name font-book wrap-anywhere">{s.origin}</p>
              <p className={settingsHint}>Allowed {new Date(s.at).toLocaleString()}</p>
            </div>
            <button type="button" className={ghostButton} aria-label={`Remove ${s.origin}`} onClick={() => void removeShell(s.origin).then(load, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** How much of their storage in the Alto cloud the person's files take, and what counts. */
function StorageRow() {
  const [use, setUse] = useState<{ used: number; limit: number | null }>();
  useEffect(() => {
    myStorage().then(setUse, () => {});
  }, []);
  if (!use) return null;
  return (
    <div className={accountDetail}>
      <dt>Storage</dt>
      <dd className="flex-wrap text-right">
        <span className={use.limit !== null && use.used >= use.limit ? "text-danger" : undefined}>
          {amount(use.used)}
          {use.limit !== null && ` of ${amount(use.limit)}`} used
        </span>
        <span className={`${settingsHint} basis-full`}>Your files with their attachments, those in Trash too. Files others share with you don't count.</span>
      </dd>
    </div>
  );
}

/** The person's handle in the Alto cloud: what others invite them by. Change it here. */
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
    <div className={`${accountDetail} account-handle`}>
      <dt>Handle</dt>
      <dd>
        {editing ? (
          <form onSubmit={(e) => void save(e)}>
            <input name="handle" defaultValue={handle} aria-label="Handle" autoFocus maxLength={32} autoComplete="off" spellCheck={false} />
            <button type="submit" className={ghostButton}>
              Save
            </button>
            <button type="button" className={ghostButton} onClick={() => (setEditing(false), setError(""))}>
              Cancel
            </button>
            <p className={settingsHint}>You can change it once every 30 days. @{handle} stays yours, and nobody else can take it: old addresses go on leading to your files. If it is public on alto.town, anyone who opens it there is led to your new one.</p>
          </form>
        ) : (
          <>
            <code>@{handle}</code>
            <button type="button" className={ghostButton} onClick={() => setEditing(true)}>
              Change
            </button>
          </>
        )}
        {error && (
          <span className="accounts-error mt-0 mx-0 mb-4 py-2.5 px-3 border border-[color-mix(in_srgb,var(--danger)_40%,var(--border))] rounded-sm text-danger text-body [.account-detail_&]:basis-full [.account-detail_&]:m-0 text-right" role="alert">
            {error}
          </span>
        )}
      </dd>
    </div>
  );
}

/** Add account: pick the host (the Alto Cloud, or Custom… by address), then off to its sign-in. */
function AddAccount({
  cloudState,
  onCancel,
  onError,
}: {
  cloudState: "signed-in" | "signed-out" | "unavailable" | "unread" | "loading";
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
  const cloudNote = cloudState === "signed-in" ? "Signed in" : cloudState === "unread" ? "Can't check your sign-in right now" : cloudState === "unavailable" ? "Not available here" : location.host;
  return (
    <section className="add-account mt-0 mx-0 mb-8 p-4 border border-border rounded-md [.settings_&]:border-t [.settings_&]:border-t-border [&_h2]:mt-0 [&_h2]:mx-0 [&_h2]:mb-1" aria-labelledby="add-account">
      <h2 id="add-account">Add account</h2>
      {!custom ? (
        <>
          <p className={settingsHint}>Where is your account?</p>
          <ul className="host-choices mt-0 mx-0 mb-3 p-0 list-none grid gap-2" aria-label="Hosts">
            <li>
              <button
                className={hostChoice}
                disabled={cloudState !== "signed-out"}
                onClick={() => signIn("/accounts")}
              >
                <img className={hostChoiceIcon} src="/icons/icon.svg" alt="" draggable={false} />
                <span>
                  <strong>{CLOUD_NAME}</strong>
                  <small>{cloudNote}</small>
                </span>
              </button>
            </li>
            <li>
              <button className={hostChoice} onClick={() => setCustom(true)}>
                <span className={`${hostChoiceIcon} host-choice-custom grid place-items-center [border:1px_dashed_var(--muted)] text-muted-foreground text-[length:18px]`} aria-hidden>
                  +
                </span>
                <span>
                  <strong>Custom…</strong>
                  <small>Another Alto host, like your own server</small>
                </span>
              </button>
            </li>
          </ul>
          <button type="button" className={ghostButton} onClick={onCancel}>
            Cancel
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <label className="host-address grid gap-1.5 text-body [&_input]:h-9 [&_input]:py-0 [&_input]:px-2.5 [&_input]:border [&_input]:border-border [&_input]:rounded-sm [&_input]:bg-background [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:w-full [&_input]:min-w-0 [&_input:focus]:[outline:none] [&_input:focus]:border-focus-line">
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
          <p className={settingsHint}>The host's address, or your account on it (you@home.example.com). You'll sign in there and approve Alto.</p>
          <span className="add-account-actions flex justify-end gap-2">
            <button type="button" className={ghostButton} onClick={() => (onError(undefined), setCustom(false))}>
              Back
            </button>
            <button disabled={busy || !address.trim()}>{busy ? "Checking…" : "Continue"}</button>
          </span>
        </form>
      )}
    </section>
  );
}
