import "alto-ui/kit/badge.css?scoped=accounts-dialog";
import "alto-ui/kit/list-row.css?scoped=accounts-dialog";
import "alto-ui/kit/settings.css?scoped=accounts-dialog";
import { Children, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useNavigate } from "react-router";
import { Badge } from "alto-ui/kit/badge";
import { Fold } from "alto-ui/kit/fold";
import { ListRow } from "alto-ui/kit/list-row";
import { SettingsRow, SettingsSection } from "alto-ui/kit/settings";
import { UsageMeter } from "alto-ui/kit/usage-meter";
import { escapes } from "alto-ui/keys";
import { useCopy } from "alto-ui/use-copy";
import { Avatar } from "../../components/avatar";
import { Name } from "../../components/file-name";
import { useAccounts, type ShellAccount } from "./host-accounts";
import { isUnread, useAccount } from "../session";
import { signOutPressed } from "../sign-in/sign-out";
import { signIn } from "../sign-in/sign-in";
import { CLOUD, CLOUD_NAME } from "../../../../../packages/protocol/src/live-workers";
import { amount, type StorageUse } from "../../../../cloud/files/storage/person-storage";
import { addHost, endHostLogin, finishAddHost, hostLogins, removeHost, setDefaultHost, signInAgain } from "../../runtime/live-workers/saved-hosts";
import { refusedSignIn, type HostLogin } from "../../runtime/live-workers/host-client";
import { AGENT_SCOPES, AGENT_VIA } from "../../../../../packages/protocol/src/agent-scopes";
import { connectAddedHost, takeConnectReturn } from "../../runtime/dbat/connect";
import { Button, IconButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Icon } from "../../components/icon";
import { Menu, MenuItem } from "../../components/menu";
import { SharedFilesOwned, useHandOverOn } from "../../files/sharing/hand-over-dialogs";
import { alone, nameField } from "../../components/looks";
import { say } from "../../shell/panels/say";
import { seekIn } from "../../shell/settings/seek";
import { allowedShells, endFileAgent, fileAgents, removeShell } from "./access";
import { myHandle, myStorage, noWayBack, personByHandle, setMyHandle } from "./profile";

/** The kit's tokens its pieces here draw with, under their names in an app. Focus looks as the pointer does. */
const kitTokens = "[--surface:var(--kit-surface)] [--ink-2:var(--kit-ink-2)] [--ink-3:var(--kit-ink-3)] [--press:var(--kit-press)] [--line:var(--kit-line)] [--tint:var(--kit-tint)] [--tint-ink:var(--kit-tint-ink)] [--danger-ink:var(--kit-danger-ink)] [--ease:var(--kit-ease)]";
const quietFocus = "[&_:is(button,h2):focus-visible]:outline-none! [&_button:not(.list-open):focus-visible]:bg-hover";
/** As tall as a dialog may be: each view scrolls in itself, under its own header. */
const view = "w-1/2 flex-none max-h-[min(720px,var(--vv-height,100dvh)_-_32px_-_var(--safe-top)_-_var(--safe-bottom))] overflow-y-auto [overscroll-behavior:contain] px-(--dialog-gutter) pb-(--dialog-gutter) text-ui leading-ui";
const viewHead = "sticky top-0 z-2 flex items-center gap-2 -mx-(--dialog-gutter) px-(--dialog-gutter) py-3 pr-3 bg-background [&_h2]:m-0 [&_h2]:text-body [&_h2]:leading-body [&_h2]:font-medium";
const quiet = "m-0 text-kit-ink-2 text-pretty [&_a]:text-inherit";
const oneLine = "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

const Problem = ({ children }: { children: ReactNode }) => (
  <p className="m-0 py-2 px-3 rounded-md bg-danger-soft text-danger" role="alert">
    {children}
  </p>
);

/**
 * A host's answer to Add account → Custom, read once at load (it's in the URL), as the page to go to next: the file's
 * link the account was added from, or the page a host's sign-in (Connect) left; none of those, undefined.
 */
let answer: Promise<string | undefined> | undefined;

/** The panel that asks for another host's address, beside the accounts', which go by their hosts. */
const CUSTOM = "+";

/**
 * Accounts, a dialog of its own (Manage accounts in Alto's menu): every account this shell is signed in to, on the Alto
 * Cloud and on other hosts, and Add account, a menu at its top. An account's row opens its settings in a panel, which
 * slides in over the list. Apps and their files keep working
 * with the account on their own host; new files go to the default one. Layout opens it, and Search at a `setting` in it.
 */
export function AccountsDialog({ setting, onClose }: { setting?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  const { accounts, cloud, saved } = useAccounts();
  const [error, setError] = useState<string>();
  const navigate = useNavigate();
  // A host's sign-in sends the tab back to /accounts (Layout opens this there): finished once, and the address left.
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
          if (then) close();
        },
        (e: unknown) => {
          setError(words(e));
          navigate("/", { replace: true });
        },
      )
      .finally(() => (answer = undefined));
  }, []);
  const ready = saved !== null && cloud.status !== "loading";

  const list = useRef<HTMLElement>(null);
  const panel = useRef<HTMLElement>(null);
  // Whose panel is there, kept while it slides out, and whether it is in.
  const [shown, setShown] = useState<string>();
  const [open, setOpen] = useState(false);
  const from = useRef<Element>(null);
  const show = (which: string) => {
    from.current = document.activeElement;
    setError(undefined);
    setShown(which);
    setOpen(true);
  };
  const back = () => setOpen(false);
  const here = accounts.find((a) => a.host === shown);
  const last = useRef(here);
  if (here) last.current = here;
  const account = here ?? last.current;
  // Signed out of in its own panel: back to the others.
  const gone = open && ready && shown !== CUSTOM && !here;
  useEffect(() => {
    if (gone) back();
  }, [gone]);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) (panel.current?.querySelector<HTMLElement>("input") ?? panel.current?.querySelector<HTMLElement>("h2"))?.focus({ preventScroll: true });
    else if (wasOpen.current && from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  const height = useHeight(open ? panel : list);

  const add = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  // One Search found: Add account's menu, or what is in the first account's panel.
  const first = ready ? accounts[0]?.host : undefined;
  const sought = useRef<{ setting: string; first: string }>(undefined);
  useEffect(() => {
    if (!setting || !ready) return;
    if (setting === "Add account") return setAdding(true);
    if (setting === "Manage accounts" || !first) return;
    // Only in the account that was first as it opened: once that is signed out of, the next one's panel isn't what was asked for.
    if (sought.current?.setting === setting && sought.current.first !== first) return;
    sought.current = { setting, first };
    show(first);
    return dialog.current ? seekIn(dialog.current, setting) : undefined;
  }, [setting, ready, first]);

  const closeButton = <IconButton icon="cancel-01" label="Close" tip="Close" className="size-8" onClick={close} />;
  return (
    <Dialog
      ref={dialog}
      onClose={onClose}
      dismissOnBackdrop
      className={`accounts-dialog [&.accounts-dialog]:p-0 overflow-hidden outline-none [--dialog-width:480px] ${kitTokens} ${quietFocus}`}
      aria-label="Accounts"
      onKeyDown={(e) => {
        // In a panel, Escape goes back to the list, as it closes any panel. A menu's own is its own.
        if (e.key !== "Escape" || !open || !panel.current?.contains(e.target as Node)) return;
        e.preventDefault();
        if (escapes(e)) back();
      }}
    >
      <div className={`overflow-clip ${shown === undefined ? "" : "[transition:height_300ms_var(--kit-ease)] motion-reduce:[transition:none]"}`} style={{ height }}>
        <div
          className={`flex items-start w-[200%] [transition:translate_300ms_var(--kit-ease)] motion-reduce:[transition-duration:1ms] ${open ? "-translate-x-1/2" : ""}`}
          onTransitionEnd={(e) => e.target === e.currentTarget && !open && setShown(undefined)}
        >
          <section ref={list} className={view} inert={open}>
            <header className={viewHead}>
              <h2 className="flex-1">Accounts</h2>
              <Button ref={add} outlined className="max-xs:px-3" aria-haspopup="menu" aria-expanded={adding} disabled={!ready} onClick={() => setAdding(true)}>
                Add account
                <Icon name="arrow-down-01" size={14} />
              </Button>
              {closeButton}
            </header>
            {adding && <AddMenu anchor={add} cloudState={isUnread(cloud) ? "unread" : cloud.status} onCustom={() => show(CUSTOM)} onClose={() => setAdding(false)} />}
            <p className={`${quiet} mb-3`}>Where your files are kept. Each file opens with its host's account; new files go to the default.</p>
            {error && <Problem>{error}</Problem>}
            {ready &&
              (accounts.length === 0 ? (
                <div className={alone}>
                  <p>
                    <span className="block text-ink">No accounts yet</span>
                    Add one to keep files on a server and open them anywhere.
                  </p>
                </div>
              ) : (
                <ul className="m-0 p-0 list-none" aria-label="Accounts">
                  {accounts.map((a) => (
                    <li key={a.host}>
                      <ListRow title={<Name>{a.label}</Name>} about={whereOf(a)} media={<Avatar label={a.label} image={a.image} />} action={saved?.default === a.host && <Badge>Default</Badge>} onClick={() => show(a.host)} />
                    </li>
                  ))}
                </ul>
              ))}
          </section>
          <section ref={panel} className={view} inert={!open}>
            {shown !== undefined && (
              <>
                <header className={viewHead}>
                  <IconButton icon="arrow-left-02" label="Back" tip="Back" className="size-8 -ml-2" onClick={back} />
                  {shown !== CUSTOM && account && <Avatar label={account.label} image={account.image} />}
                  <div className="flex-1 min-w-0">
                    <h2 tabIndex={-1} className={oneLine} translate={shown === CUSTOM ? undefined : "no"}>{shown === CUSTOM ? "Custom host" : account?.label}</h2>
                    {shown !== CUSTOM && account && <p className={`${quiet} ${oneLine}`}>{whereOf(account)}</p>}
                  </div>
                  {closeButton}
                </header>
                {shown === CUSTOM ? <CustomHost /> : account && <AccountSettings key={account.host} account={account} isDefault={saved?.default === account.host} />}
              </>
            )}
          </section>
        </div>
      </div>
    </Dialog>
  );
}

/** The height of the view that shows, as it is and as what is in it comes and goes. */
function useHeight(shown: RefObject<HTMLElement | null>): number | undefined {
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = shown.current;
    if (!el) return;
    const read = () => setHeight(el.offsetHeight);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [shown]);
  return height;
}

const whereOf = (a: ShellAccount) => [a.hostLabel, a.email].filter(Boolean).join(" · ");

/** Add account: where the account is, the Alto Cloud, off to its sign-in, or another host by its address. */
function AddMenu({ anchor, cloudState, onCustom, onClose }: {
  anchor: RefObject<HTMLButtonElement | null>;
  cloudState: "signed-in" | "signed-out" | "unavailable" | "unread" | "loading";
  onCustom: () => void;
  onClose: () => void;
}) {
  const cloudNote = cloudState === "signed-in" ? "Signed in" : cloudState === "unread" ? "Can't check your sign-in right now" : cloudState === "unavailable" ? "Not available here" : location.host;
  return (
    <Menu label="Add account" anchor={anchor.current} align="end" onClose={onClose}>
      <MenuItem media={<img className="size-4 rounded-xs" src="/icons/icon.svg" alt="" draggable={false} />} description={cloudNote} disabled={cloudState !== "signed-out"} onClick={() => void signIn("/accounts")}>
        {CLOUD_NAME}
      </MenuItem>
      <MenuItem icon="server-stack-01" description="Another Alto host, like your own server" onClick={onCustom}>
        Custom…
      </MenuItem>
    </Menu>
  );
}

/** Another host, by its address, then off to its sign-in. */
function CustomHost() {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const hint = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    addHost(address).catch((err: unknown) => {
      setError(words(err));
      setBusy(false);
    });
  };
  return (
    <form className="grid gap-3" onSubmit={submit}>
      <label className="grid gap-1.5">
        Host address
        <span className={nameField} data-invalid={error ? "" : undefined}>
          <input
            type="text"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="home.example.com"
            aria-describedby={hint}
            value={address}
            onChange={(e) => (setAddress(e.target.value), setError(undefined))}
            spellCheck={false}
          />
        </span>
      </label>
      {error && <Problem>{error}</Problem>}
      <p id={hint} className={quiet}>The host's address, or your account on it (you@home.example.com). You'll sign in there and approve Alto.</p>
      <Button type="submit" className="justify-self-end" disabled={busy || !address.trim()}>
        {busy ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}

/** What there is to see and to change about one account. */
function AccountSettings({ account: a, isDefault }: { account: ShellAccount; isDefault: boolean }) {
  const { said, copy } = useCopy(a.id ?? "");
  const inCloud = a.host === CLOUD;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ action: "default" | "remove"; message: string }>();
  const change = async (action: "default" | "remove") => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (action === "default") await setDefaultHost(a.host);
      // Its account has left this dialog by now, so the page says it.
      else if (!(await removeHost(a.host))) say(`Signed out on this device. Alto couldn't tell ${a.host}, so the sign-in may stay valid there until you end it on that computer.`, true);
    } catch (e) {
      const why = action === "default" ? "Couldn't change the default account." : "Couldn't sign out on this device.";
      setError({ action, message: `${why} ${words(e)}` });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-6">
      <SettingsSection>
        {inCloud && <HandleRows email={a.email ?? a.label} />}
        {a.id && (
          <SettingsRow label="Alto ID">
            <code>{a.id}</code>
            <Button outlined onClick={copy}>
              {said ?? "Copy"}
            </Button>
          </SettingsRow>
        )}
        <SettingsRow label="New files" about={isDefault ? "New files go to this account." : "Keep new files here. The ones you have stay where they are."}>
          {isDefault ? (
            <Badge>Default</Badge>
          ) : (
            <Button outlined disabled={busy} onClick={() => void change("default")}>
              Make default
            </Button>
          )}
        </SettingsRow>
        {error?.action === "default" && <Problem>{error.message}</Problem>}
      </SettingsSection>
      {inCloud && <StorageMeters />}
      {inCloud ? <CloudAgents /> : <AgentSignIns host={a.host} />}
      {inCloud && <AllowedShells />}
      <SettingsSection>
        <SettingsRow label="Sign out" about="On this device. Your files stay in your account.">
          <Button outlined disabled={!inCloud && busy} onClick={() => (inCloud ? signOutPressed() : void change("remove"))}>
            Sign out
          </Button>
        </SettingsRow>
        {error?.action === "remove" && <Problem>{error.message}</Problem>}
        {inCloud && <CloseAccount />}
      </SettingsSection>
    </div>
  );
}

const CLOSE_AT = "privacy@assistant-ui.com";

/**
 * How closing the account goes, as the terms and the privacy policy say: people do it, on an email
 * (the cloud's DELETING-ACCOUNTS.md). Nothing here deletes anything.
 */
function CloseAccount() {
  const [open, setOpen] = useState(false);
  const account = useAccount();
  const email = account.status === "signed-in" ? account.user.email : null;
  const id = useId();
  const handOver = useHandOverOn();
  const body = `Please close my Alto account${email ? ` (${email})` : ""} and delete my files.\n\nMy assistant-ui sign-in (delete it too, or keep it): `;
  return (
    <>
      <SettingsRow label="Close account" about="Deletes your files, chats and connections 30 days after you ask.">
        <Button outlined aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? "Hide steps" : "Show steps"}
        </Button>
      </SettingsRow>
      <Fold id={id} open={open}>
        <div className="text-kit-ink-2 text-pretty [&_p]:m-0 [&_p+p]:mt-2 [&_ul]:my-2 [&_ul]:mx-0 [&_ul]:pl-4.5 [&_li+li]:mt-1 [&_a]:text-foreground">
          <p>Signing out keeps everything in your account. Once you ask to close it, you have those 30 days to change your mind.</p>
          <ul>
            <li>
              First save what you want to keep: in Library, open a file's menu and choose Export data (.zip). Some apps' files can't be exported.{" "}
              <a href="/docs/copies-and-trash#export-data-zip" target="_blank" rel="noopener">How to export</a>
            </li>
            <li>
              {handOver ? "Files you shared with an editor go to somebody on them, as listed below. Your other files are deleted." : "Files you shared go for everyone on them."} Copies others made stay, and so does what you wrote
              in their files.
            </li>
            <li>Apps you published can leave the store, but aren't deleted: other people's files run on them.</li>
          </ul>
          {open && <SharedFilesOwned />}
          <p>
            We do it by hand, so send an email{email && <> from {email}</>}. Your sign-in also opens assistant-ui's other products: say whether to keep it.
          </p>
          <p>
            <a href={`mailto:${CLOSE_AT}?subject=${encodeURIComponent("Close my Alto account")}&body=${encodeURIComponent(body)}`}>Write to {CLOSE_AT}</a>
          </p>
        </div>
      </Fold>
    </>
  );
}

/** What was let in, read as its panel opens and again as one of it ends. `out`: what a failure is, where it isn't one to show. */
function useGranted<T>(read: () => Promise<T[]>, out?: (e: unknown) => boolean) {
  const [list, setList] = useState<T[]>([]);
  const [error, setError] = useState<string>();
  const failed = (e: unknown) => {
    if (!out?.(e)) setError(words(e));
  };
  const load = () => read().then((l) => (setError(undefined), setList(l)), failed);
  useEffect(() => void load(), []);
  return { list, error, failed, end: (ending: Promise<unknown>) => void ending.then(load, failed) };
}

/** A section of what was let in, a row for each. Nothing while there is none. */
const Granted = ({ name, error, children }: { name: string; error?: string; children: ReactNode }) =>
  error || Children.count(children) > 0 ? (
    <SettingsSection name={name}>
      {error && <Problem>{error}</Problem>}
      {children}
    </SettingsSection>
  ) : null;

/** One of them: what is said of it, a line each, and the button that ends it. */
const GrantedRow = ({ name, lines, end, onEnd }: { name: string; lines: ReactNode[]; end: string; onEnd: () => void }) => (
  <SettingsRow label={name} about={lines.map((line, i) => line && <span key={i} className="block wrap-anywhere">{line}</span>)}>
    <Button outlined aria-label={`${end} ${name}`} onClick={onEnd}>
      {end}
    </Button>
  </SettingsRow>
);

const time = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What a host login may do, in words: its actions (AGENT_SCOPES), or the one app an app login is for. */
function loginReach(l: Pick<HostLogin, "app" | "scopes">): string {
  if (l.scopes?.length) return l.scopes.map((s) => (AGENT_SCOPES as Record<string, string>)[s] ?? s).join("; ");
  return l.app ? `Can use: ${l.app.split(":").pop()} only` : "Can use: nothing on this host";
}

/** A host's agent sign-ins (device logins): who, what each may do, what it did last, and Revoke. One that signed this Alto out says so instead, with the way back in. */
function AgentSignIns({ host }: { host: string }) {
  const [signedOut, setSignedOut] = useState(false);
  const { list, error, failed, end } = useGranted(() => hostLogins(host), (e) => refusedSignIn(e) && (setSignedOut(true), true));
  if (signedOut)
    return (
      <SettingsSection>
        <SettingsRow label="Signed out" about={`${host} ended this sign-in.`}>
          <Button outlined onClick={() => void signInAgain(host).catch(failed)}>
            Sign in again
          </Button>
        </SettingsRow>
        {error && <Problem>{error}</Problem>}
      </SettingsSection>
    );
  return (
    <Granted name="Agents signed in here" error={error}>
      {list.map((l) => {
        const last = l.actions[0];
        return (
          <GrantedRow
            key={l.id}
            name={l.agent}
            lines={[l.device && `On ${l.device}`, loginReach(l), last && [`Last: ${last.action}`, last.file, time(last.at)].filter(Boolean).join(" · ")]}
            end="Revoke"
            onEnd={() => end(endHostLogin(host, l.id))}
          />
        );
      })}
    </Granted>
  );
}

/**
 * The person's agents in their files on the Alto cloud: each one a program or agent they let into one
 * file (a code they approved, or the consent page), what it says it is, the file, and Revoke, which ends it as the
 * file's Share sheet does.
 */
function CloudAgents() {
  const { list, error, end } = useGranted(fileAgents);
  return (
    <Granted name="Agents in your files" error={error}>
      {list.map((g) => (
        <GrantedRow
          key={`${g.lw} ${g.id}`}
          name={g.device ?? g.name}
          lines={[`In ${g.file} as ${g.role}, by ${AGENT_VIA[g.via]}`, `Since ${time(g.at)}${g.used ? ` · last used ${time(g.used)}` : ""}`]}
          end="Revoke"
          onEnd={() => end(endFileAgent(g))}
        />
      ))}
    </Granted>
  );
}

/** The other sites the person let open their apps with this account (/dbat/signin), and Remove, which takes that back. */
function AllowedShells() {
  const { list, error, end } = useGranted(allowedShells);
  return (
    <Granted name="Sites that open your apps" error={error}>
      {list.map((s) => (
        <GrantedRow key={s.origin} name={s.origin} lines={[`Allowed ${time(s.at)}`]} end="Remove" onEnd={() => end(removeShell(s.origin))} />
      ))}
    </Granted>
  );
}

/** How much of their storage in the Alto cloud the person's files take, and what counts. Under it the same of their app builds, once they uploaded one. */
function StorageMeters() {
  const [use, setUse] = useState<Awaited<ReturnType<typeof myStorage>>>();
  useEffect(() => {
    myStorage().then(setUse, () => {});
  }, []);
  if (!use) return null;
  return (
    <div className="grid gap-4">
      <StorageMeter label="Storage" use={use}>
        Your files with their attachments, those in Trash too. Files others share with you don't count.
      </StorageMeter>
      {!!use.builds?.used && (
        <StorageMeter label="App builds" use={use.builds}>
          Versions you publish, and apps with a backend that Alto uploads when you run them.
          {use.builds.limit !== null && (
            <>
              {" "}
              You can't delete single builds, so when this gets full, write to <a href="mailto:contact@assistant-ui.com">contact@assistant-ui.com</a> for more room.
            </>
          )}
        </StorageMeter>
      )}
    </div>
  );
}

/** As a bar, or without a limit as the figure alone. */
const StorageMeter = ({ label, use, children }: { label: string; use: StorageUse; children: ReactNode }) =>
  use.limit === null ? (
    <SettingsRow label={label} about={children}>
      {amount(use.used)} used
    </SettingsRow>
  ) : (
    <div className="grid gap-1.5" data-setting={label}>
      <UsageMeter label={label} value={use.used} max={use.limit} text={`${amount(use.used)} of ${amount(use.limit)} used`} />
      <p className={quiet}>{children}</p>
    </div>
  );

/** Where the person's name and photo are changed: their sign-in account. */
const PROFILE_AT = "https://accounts.assistant-ui.com/account";

/** What somebody who enters the person's handle to invite them gets, asked for as they ask (the Share sheet). None while it can't be read. */
function SeenByRow({ handle, email }: { handle: string; email: string }) {
  const [seen, setSeen] = useState<Awaited<ReturnType<typeof personByHandle>>>();
  useEffect(() => {
    let stale = false;
    personByHandle(`@${handle}`).then((p) => !stale && setSeen(p), () => {});
    return () => void (stale = true);
  }, [handle]);
  if (seen?.handle !== handle) return null;
  // A name can be the email itself.
  const told = `${seen.name ?? ""} ${handle}`.toLowerCase().includes(email.toLowerCase());
  return (
    <SettingsRow
      label="Others see"
      about={
        <>
          When they enter your handle.{!told && " Your email isn't shown to them."}{" "}
          <a href={PROFILE_AT} target="_blank" rel="noopener">Change name or photo</a>
        </>
      }
    >
      <Avatar label={seen.name ?? handle} image={seen.image} small />
      <span className={oneLine}><Name>{seen.name ?? `@${handle}`}</Name></span>
    </SettingsRow>
  );
}

/** The person's handle in the Alto cloud: what others invite them by. Change it here. Under it, what it shows them. */
function HandleRows({ email }: { email: string }) {
  const [handle, setHandle] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    myHandle().then(setHandle, () => {});
  }, []);
  useEffect(() => {
    if (!editing) return;
    // The fold's first frame is still hidden, where nothing takes the focus.
    const soon = requestAnimationFrame(() => requestAnimationFrame(() => input.current?.focus({ preventScroll: true })));
    return () => cancelAnimationFrame(soon);
  }, [editing]);
  if (!handle) return null;
  const edit = (on: boolean) => {
    if (on && input.current) input.current.value = handle;
    setError("");
    setEditing(on);
  };
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      setHandle(await setMyHandle(input.current?.value ?? ""));
      edit(false);
    } catch (err) {
      setError(words(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingsRow label="Handle" about="What others invite you by">
        <code>@{handle}</code>
        <Button outlined aria-label={editing ? "Cancel changing your handle" : "Change your handle"} aria-expanded={editing} aria-controls={id} onClick={() => edit(!editing)}>
          {editing ? "Cancel" : "Change"}
        </Button>
      </SettingsRow>
      <Fold id={id} open={editing}>
        <form className="grid gap-2 pb-3" onSubmit={(e) => void save(e)}>
          <span className="flex items-center gap-2">
            <label className={nameField} data-invalid={error ? "" : undefined}>
              @
              <input ref={input} name="handle" defaultValue={handle} aria-label="Handle" maxLength={32} autoCapitalize="off" autoComplete="off" spellCheck={false} />
            </label>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </span>
          {error && <Problem>{error}</Problem>}
          <p className={quiet}>
            {noWayBack(handle) ?? "You can change it once every 30 days."} @{handle} stays yours, and nobody else can take it: old addresses go on leading to your files. If it is public on alto.town, anyone who opens it there is led to your new one.
          </p>
        </form>
      </Fold>
      <SeenByRow handle={handle} email={email} />
    </>
  );
}
