// The Share sheet: one for every app's cloud files (Home's file menu, the Files
// app's Share, or the app's alto.share(id)). Everyone on the file sees who
// is on it; its owner also invites people by handle or Alto ID, changes their
// role or removes them, and picks who the file's link lets in; anyone else can
// leave it. Sharing is per file: there are no shared folders. It also lists the agents (MCP clients,
// CLIs, git) people let act as them in this file, each with Revoke:
// the owner sees and revokes all of them, anyone else their own. The cloud
// enforces all of it (workers/cloud/acl.ts, workers/cloud/agents.ts); this only shows it. Menus are the sheet's own, inside the
// dialog, so they sit above it and the keyboard reaches them. A file still on this device (nobody signed in, or no
// host has it yet) has nobody to share it with: its sheet is the same one, with the person alone on it, nothing in it
// to press, and what to do first, which signed out is Sign in.
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Skeleton, SkeletonWait } from "./SkeletonReveal";
import { getApp } from "../lib/apps";
import { backendApp, shareCall, type BackendApp } from "../lib/backend";
import { personByHandle, shareLink, useAccount } from "../lib/cloud";
import { appHash } from "../lib/hosted";
import { deleteLiveWorkerLiveFiles, liveFilesOf, liveFileTitle } from "../lib/live-files";
import { parseLiveWorkerId, type GrantRole, type Role } from "../lib/live-workers/model";
import { eraseAppData } from "../lib/sandbox";
import { signIn } from "../lib/sign-in";
import { accessChange, initials, linkAccess, linkToCopy, type LinkAccess, type ShareLinkRow } from "../lib/share-access";
import { AGENT_VIA, type AgentVia } from "../lib/agent-scopes";
import { Avatar } from "./Avatar";
import { Dialog, dialogActions } from "./Dialog";
import { ConfirmDialog } from "./HomeSheets";
import { Icon } from "./Icon";
import { Menu, MenuItem, MenuSeparator } from "./Menu";
import { pageSkeletonLines, pageSkeletonRow } from "./looks";

const sharingStatus = "sharing-status flex-1 min-w-0 m-0 text-ui text-muted-foreground";

const sharingName = "sharing-name max-w-full overflow-hidden text-ellipsis whitespace-nowrap";

const sharingWho = "sharing-who flex-1 min-w-0 flex flex-col items-start leading-[1.35] [&_small]:max-w-full [&.sharing-who]:[&_small]:text-caption [&.sharing-who]:[&_small]:text-muted-foreground [&_small]:wrap-anywhere max-xs:[.sharing-link_&]:basis-[calc(100%_-_44px)]";

const sharingPeople = "sharing-people list-none m-0 p-0 grid gap-0.5 max-h-[min(264px,36dvh)] overflow-y-auto [overscroll-behavior:contain] [&_li]:min-h-11 [&_li]:flex [&_li]:items-center [&_li]:gap-3 [&.sharing-people]:[&_li]:min-w-0";

const sharingSection = "sharing-section grid gap-2 min-w-0";

const sharingSecondary = "sharing-secondary flex-none h-8.5 py-0 px-3.5 border border-border rounded-sm bg-background [&.sharing-secondary]:[button&]:text-foreground [&:hover:not(:disabled)]:bg-subtle [.sharing-agents_&]:h-7.5 [.sharing-agents_&]:py-0 [.sharing-agents_&]:px-3";

const sharingQuiet = "sharing-quiet m-0 text-ui text-muted-foreground flex-1 [.sharing-leave_&]:min-w-0";

const sharingLeave = "sharing-leave flex items-center gap-2";


interface Person {
  id: string;
  role: Role | null;
  name?: string;
  handle?: string;
  image?: string;
}
/** An agent someone let in (workers/cloud/agents.ts AgentView). */
interface Agent {
  id: string;
  user: string;
  name: string;
  kind: "cimd" | "dcr" | "appos";
  via: AgentVia;
  resource: string;
  at: number;
  used?: number;
}
interface State {
  isOwner: boolean;
  me: string;
  agents: Agent[];
  owner: string;
  roles: Record<string, GrantRole>;
  /** People invited who haven't answered (no access yet): the owner's view only. */
  invited: Record<string, { role: GrantRole; expiresAt: number; handle?: string; name?: string }>;
  people: Person[];
  links: ShareLinkRow[];
  url: (key: string) => string;
}

const ROLE: Record<Role, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
const ACCESS: Record<LinkAccess, string> = {
  none: "Only people added",
  viewer: "Anyone with the link can view",
  editor: "Anyone with the link can edit",
};
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
/** "since 5:40" today, "since Nov 26" before. */
const since = (t: number) =>
  `since ${new Date(t).toDateString() === new Date().toDateString() ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : day(t)}`;

function accessHint(access: LinkAccess, link: ShareLinkRow | undefined): string {
  if (access === "none") return "No link. Only the people above can open it.";
  const until = link?.expiresAt ? ` Expires ${day(link.expiresAt)}.` : "";
  return `People who open the link join as ${access === "editor" ? "editors" : "viewers"}.${until}`;
}

/** A file still on this device, as the sheet shows it: the person, alone, its owner. */
const HERE_ONLY: State = { isOwner: true, me: "", agents: [], owner: "you", roles: {}, invited: {}, people: [{ id: "you", role: "owner", name: "You" }], links: [], url: () => "" };

/** `liveWorker` empty: the file is still on this device, and the sheet says what sharing it takes. */
export function ShareSheet({ appId, liveWorker, title: given, onClose }: { appId: string; liveWorker: string; title?: string; onClose: () => void }) {
  const here = !liveWorker;
  const signedOut = useAccount().status === "signed-out";
  const [state, setState] = useState<State | null>(null);
  const [title, setTitle] = useState(given ?? "");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("");
  const [inviteRole, setInviteRole] = useState<GrantRole>("editor");
  const [inviteError, setInviteError] = useState("");
  const [manual, setManual] = useState("");
  // The one open menu, by its id: Escape closes it, not the sheet.
  const [menu, setMenu] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const whoField = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!liveWorker) return setState(HERE_ONLY);
    const app = await getApp(appId);
    if (!app) throw new Error("That app is gone.");
    const b = backendApp(app);
    // Agents sign in to files in the cloud; other hosts have none to list yet.
    const cloud = parseLiveWorkerId(liveWorker)?.host === "cloud";
    const [hash, info, members, people, agents] = await Promise.all([
      appHash(app),
      shareCall<{ isOwner: boolean; me?: string; roles: string[] }>(b, liveWorker, "_info"),
      shareCall<{ owner: string; roles: Record<string, GrantRole>; invited?: State["invited"] }>(b, liveWorker, "_members"),
      shareCall<{ people: Person[] }>(b, liveWorker, "_people"),
      cloud ? shareCall<{ agents: Agent[] }>(b, liveWorker, "_agents").then((r) => r.agents, () => []) : Promise.resolve([]),
    ]);
    const links = info.isOwner ? (await shareCall<{ links: ShareLinkRow[] }>(b, liveWorker, "_links")).links : [];
    // Opened by an app (alto.share): the file's name as this device knows it.
    if (!given) setTitle(liveFileTitle((await liveFilesOf(appId)).find((g) => g.actor === liveWorker) ?? {}, app));
    setState({
      isOwner: info.isOwner,
      me: info.me ?? "",
      agents,
      owner: members.owner,
      roles: members.roles,
      invited: members.invited ?? {},
      people: people.people,
      links,
      url: (key) => shareLink(app.bundleId, liveWorker, hash, key),
    });
  }, [appId, liveWorker, given]);

  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  /** Runs one change, then shows the file as it is now, with what happened in the footer. */
  const run = async (fn: (b: BackendApp) => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      const said = await fn(backendApp(app));
      await load();
      setNote(said ?? "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const person = (id: string) => state?.people.find((p) => p.id === id);
  const nameOf = (id: string) => {
    const p = person(id);
    return p?.name ?? (p?.handle ? `@${p.handle}` : id);
  };
  const access = state ? linkAccess(state.links) : "none";
  const link = state ? linkToCopy(state.links, access) : undefined;
  const ids = state ? [state.owner, ...Object.keys(state.roles).filter((id) => id !== state.owner)] : [];

  /** Revokes an agent: its tokens stop working and what it has open closes. */
  function revoke(agent: Agent) {
    void run(async (b) => {
      await shareCall(b, liveWorker, "_agents", "DELETE", { id: agent.id });
      return `${agent.name} can no longer act in this file.`;
    });
  }

  /** Invites by handle or Alto ID with the picked role. Whatever goes wrong shows under the field. */
  async function invite(e: FormEvent) {
    e.preventDefault();
    const raw = who.trim();
    if (!raw || !state || busy) return;
    setBusy(true);
    setInviteError("");
    setError("");
    setNote("");
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      // A handle (@ada), else an Alto ID as Accounts shows it (ids have a "_", handles never do).
      const found = await personByHandle(raw).catch((err: unknown) => {
        if (!/^[A-Za-z0-9-]*_[A-Za-z0-9_-]+$/.test(raw)) throw err;
        return { id: raw, handle: undefined as string | undefined, name: undefined as string | undefined };
      });
      const name = found.name ?? (found.handle ? `@${found.handle}` : found.id);
      if (found.id === state.owner) throw new Error(`${name} owns this file.`);
      const had = state.roles[found.id];
      const r = await shareCall<{ pending?: string }>(backendApp(app), liveWorker, "_members", "POST", { user: found.id, role: inviteRole });
      await load();
      setWho("");
      const as = inviteRole === "editor" ? "an editor" : "a viewer";
      // Someone with no link to the owner yet is invited: no access until they accept in their Home.
      setNote(r.pending ? `Invited ${name} as ${as}. They get access once they accept.` : had ? `${name} is ${as} now.` : `Added ${name} as ${as}.`);
    } catch (err) {
      setInviteError((err as Error).message);
    } finally {
      setBusy(false);
      whoField.current?.focus();
    }
  }

  const setRole = (id: string, role: GrantRole) =>
    void run(async (b) => {
      await shareCall(b, liveWorker, "_members", "POST", { user: id, role });
      return `${nameOf(id)} is ${role === "editor" ? "an editor" : "a viewer"} now.`;
    });

  const remove = (id: string) =>
    void run(async (b) => {
      const r = await shareCall<{ rotated?: { id: string } }>(b, liveWorker, "_members", "DELETE", { user: id });
      return r.rotated ? `Removed ${nameOf(id)}. Links they had stopped working for everyone. Share the new link with anyone who still needs it.` : `Removed ${nameOf(id)}.`;
    });

  /** Withdraws an invite not yet answered: gone from their Home too. */
  const withdraw = (id: string, name: string) =>
    void run(async (b) => {
      await shareCall(b, liveWorker, "_members", "DELETE", { user: id });
      return `Withdrew ${name}'s invite.`;
    });

  /**
   * Leaves someone else's file: their role goes on its host, and the file goes from this device's lists. The sheet
   * closes, since there is nothing left to show them. Coming back takes the owner adding them again, or a link.
   */
  async function leave() {
    setLeaving(false);
    if (!state?.me || busy) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      await shareCall(backendApp(app), liveWorker, "_members", "DELETE", { user: state.me });
      await deleteLiveWorkerLiveFiles(liveWorker, eraseAppData);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const setAccess = (next: LinkAccess) =>
    void run(async (b) => {
      // Revoke first, so a change that fails halfway leaves less access, not more.
      const change = accessChange(state?.links ?? [], next);
      for (const id of change.revoke) await shareCall(b, liveWorker, "_links", "DELETE", { id });
      if (change.make) await shareCall(b, liveWorker, "_links", "POST", { role: change.make });
      setManual("");
      return next === "none" ? "The link is off. People already added keep access." : "";
    });

  /** Copies the link; where the clipboard is refused, it shows in a box to copy by hand. */
  async function copy() {
    if (!state || !link?.key) return;
    const url = state.url(link.key);
    setError("");
    try {
      await navigator.clipboard.writeText(url);
      setManual("");
      setNote("Link copied.");
    } catch {
      setManual(url);
      setNote("Copy the link from the box.");
    }
  }

  const sheet = (
    // The Share sheet, like the New and Open dialogs: the file's name, invite, the people with their roles, who the
    // link lets in, then Done. Its menus open inside it.
    <Dialog
      dismissOnBackdrop
      onClose={onClose}
      className={`sharing-sheet [--dialog-width:500px] open:flex open:flex-col open:gap-4.5 [&_h2]:min-w-0 [&_h2]:overflow-hidden [&_h2]:text-ellipsis [&_h2]:whitespace-nowrap [&_h3]:m-0 [&_h3]:text-ui [&_h3]:font-normal [&_h3]:text-muted-foreground [&_.avatar]:text-caption [&_.avatar]:font-book [&_.avatar]:tracking-[0.02em] [&_.avatar]:text-muted-foreground ${state?.isOwner ? " owner" : ""}`}
      heading={title ? `Share ${title}` : "Share"}
      onCancel={(e) => {
        if (menu) (e.preventDefault(), setMenu(null));
      }}
    >
      {!state && !error && (
        // The sheet's own shape, on its way: the field that invites, and the people under it.
        <SkeletonWait label="Loading who it is shared with" className="sharing-wait [&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-2">
          <Skeleton width="100%" height={32} radius="var(--radius-full)" />
          {[120, 88].map((w) => (
            // A page that is coming (components/SkeletonReveal.tsx PageSkeleton): a title, lines, a field and rows, in
            // a column down the middle of where the page will be. Its rows are a list's too, while that is read.
            <span key={w} className={pageSkeletonRow}>
              <Skeleton width={28} height={28} radius="50%" />
              <span className={pageSkeletonLines}>
                <Skeleton width={w} />
                <Skeleton width={w + 48} />
              </span>
            </span>
          ))}
        </SkeletonWait>
      )}
      {here && (
        // Someone else's file: who changes access, and Leave beside it.
        <div className={sharingLeave}>
          <p className={sharingQuiet}>{signedOut ? "Sign in to share it. A shared file is kept in your account, so the people you add can open it." : "This file is on this device for now. It can be shared once it is in your account."}</p>
          {signedOut && (
            // Invite and Copy link: plain, so Done stays the one primary action.
            <button type="button" className={sharingSecondary} onClick={() => signIn()}>
              Sign in
            </button>
          )}
        </div>
      )}
      {state?.isOwner && (
        <div className="sharing-invite-block grid gap-1.5">
          <form className="sharing-invite flex items-center justify-stretch gap-2" onSubmit={(e) => void invite(e)} noValidate>
            <div className={`sharing-field flex-1 min-w-0 h-8.5 flex items-center pr-1 border border-border rounded-sm bg-background focus-within:border-focus-line [&_input]:flex-1 [&_input]:h-full [&_input]:py-0 [&_input]:pr-0 [&_input]:pl-[11px] [&_input]:[border:none] [&_input]:[background:none] [&.sharing-field]:[&_input:focus-visible]:[outline:none] ${inviteError ? " invalid [&.invalid]:border-danger" : ""}`}>
              <input
                ref={whoField}
                value={who}
                onChange={(e) => (setWho(e.target.value), setInviteError(""))}
                aria-label="Invite by handle or Alto ID"
                aria-invalid={inviteError ? true : undefined}
                aria-describedby={inviteError ? "sharing-invite-error" : undefined}
                placeholder="@handle or Alto ID"
                disabled={here}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
              <MenuButton
                id="invite-role"
                open={menu}
                setOpen={setMenu}
                name="Role"
                label={`Invite as ${ROLE[inviteRole]}`}
                disabled={here}
                value={inviteRole}
                choices={[
                  { value: "editor", label: "Editor", check: true },
                  { value: "viewer", label: "Viewer", check: true },
                ]}
                onPick={setInviteRole}
              >
                {ROLE[inviteRole]}
              </MenuButton>
            </div>
            <button type="submit" className={sharingSecondary} disabled={!who.trim()}>
              Invite
            </button>
          </form>
          {inviteError && (
            <p id="sharing-invite-error" className="sharing-invite-error m-0 text-ui text-danger" role="alert">
              {inviteError}
            </p>
          )}
        </div>
      )}
      {state && (
        <section className={sharingSection}>
          <h3>People</h3>
          <ul className={sharingPeople} aria-label="People">
            {ids.map((id) => {
              const p = person(id);
              const role: Role = id === state.owner ? "owner" : state.roles[id];
              const name = nameOf(id);
              return (
                <li key={id} data-user={id}>
                  <Avatar label={name} image={p?.image} text={initials(p?.name ?? p?.handle ?? id)} />
                  <span className={sharingWho}>
                    <span className={sharingName}>{name}</span>
                    {p?.name && p.handle && p.name !== p.handle && <small>@{p.handle}</small>}
                  </span>
                  {state.isOwner && role !== "owner" ? (
                    <MenuButton
                      id={`role:${id}`}
                      open={menu}
                      setOpen={setMenu}
                      name={`${name}'s role`}
                      label={`${name}'s role: ${ROLE[role]}`}
                      value={role}
                      choices={[
                        { value: "editor", label: "Editor", check: true },
                        { value: "viewer", label: "Viewer", check: true },
                        { value: "remove", label: "Remove", danger: true, separator: true },
                      ]}
                      onPick={(v) => (v === "remove" ? remove(id) : setRole(id, v))}
                    >
                      {ROLE[role]}
                    </MenuButton>
                  ) : (
                    // A role as text (the owner's, or every role when you're not the owner), level with a role menu's
                    // label.
                    <span className="sharing-role flex-none text-ui text-muted-foreground [.sharing-sheet.owner_&]:pr-[23px]">{ROLE[role]}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {Object.keys(state.invited).length > 0 && (
            <ul className={sharingPeople} aria-label="Invited">
              {Object.entries(state.invited).map(([id, i]) => {
                const name = i.name ?? (i.handle ? `@${i.handle}` : id);
                return (
                  <li key={id} data-invited={id}>
                    <Avatar label={name} text={initials(i.name ?? i.handle ?? id)} />
                    <span className={sharingWho}>
                      <span className={sharingName}>{name}</span>
                      <small>
                        Invited (pending) as {ROLE[i.role]} · until {day(i.expiresAt)}
                      </small>
                    </span>
                    {state.isOwner && (
                      <button type="button" className={sharingSecondary} disabled={busy} onClick={() => withdraw(id, name)} aria-label={`Withdraw ${name}'s invite`}>
                        Withdraw
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!state.isOwner && (
            <div className={sharingLeave}>
              <p className={sharingQuiet}>Only the owner changes who has access.</p>
              {state.me && (
                <button type="button" className={sharingSecondary} aria-haspopup="dialog" disabled={busy} onClick={() => setLeaving(true)}>
                  Leave
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {state && state.agents.length > 0 && (
        <section className={sharingSection} aria-labelledby="sharing-agents-title">
          <h3 id="sharing-agents-title">Connected agents</h3>
          <ul className={`${sharingPeople} sharing-agents`} aria-label="Connected agents">
            {state.agents.map((a) => (
              <li key={a.id} data-agent={a.id}>
                <Avatar label={a.name} text={initials(a.name)} />
                <span className={sharingWho}>
                  <span className={sharingName}>{a.name}</span>
                  <small>
                    {AGENT_VIA[a.via]} · {since(a.at)}
                    {a.user !== state.me ? ` · ${nameOf(a.user)}'s` : ""}
                    {a.kind === "dcr" ? " · unverified" : ""}
                  </small>
                </span>
                <button type="button" className="sharing-secondary flex-none border border-border rounded-sm bg-background [&.sharing-secondary]:[button&]:text-foreground [&:hover:not(:disabled)]:bg-subtle h-7.5 py-0 px-3" disabled={busy} onClick={() => revoke(a)} aria-label={`Revoke ${a.name}`}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state?.isOwner && (
        <section className={sharingSection} aria-labelledby="sharing-link-title">
          <h3 id="sharing-link-title">Link access</h3>
          <div className="sharing-link min-h-11 flex items-center gap-3 min-w-0 max-xs:flex-wrap max-xs:gap-y-2">
            <span className="sharing-link-icon w-8 h-8 flex-none grid place-items-center border border-border rounded-[50%] bg-subtle text-muted-foreground" aria-hidden>
              <Icon name={access === "none" ? "square-lock-02" : "globe-02"} />
            </span>
            <span className="sharing-who flex-1 min-w-0 flex flex-col items-start leading-[1.35] [&_small]:max-w-full [&.sharing-who]:[&_small]:text-caption [&.sharing-who]:[&_small]:text-muted-foreground [&_small]:wrap-anywhere max-xs:basis-[calc(100%_-_44px)]">
              {/* Link access reads as the row's title, like a person's name. */}
              <MenuButton
                id="link"
                open={menu}
                setOpen={setMenu}
                align="start"
                className="sharing-access [button&.ghost]:max-w-full [button&.ghost]:h-6 [button&.ghost]:-ml-[7px] [button&.ghost]:py-0 [button&.ghost]:pr-1 [button&.ghost]:pl-1.5 [&.sharing-access]:[button&.ghost]:text-body [button&.ghost]:text-foreground"
                name="Link access"
                label={`Link access: ${ACCESS[access]}`}
                disabled={here}
                value={access}
                choices={(["none", "viewer", "editor"] as const).map((v) => ({ value: v, label: ACCESS[v], check: true }))}
                onPick={setAccess}
              >
                {ACCESS[access]}
              </MenuButton>
              <small>{here ? "A link can be made once the file is in your account." : accessHint(access, link)}</small>
            </span>
            {link?.key && (
              <button type="button" className="sharing-secondary flex-none border border-border rounded-sm bg-background [&.sharing-secondary]:[button&]:text-foreground [&:hover:not(:disabled)]:bg-subtle [.sharing-agents_&]:h-7.5 [.sharing-agents_&]:py-0 [.sharing-agents_&]:px-3 sharing-copy h-7.5 py-0 px-3 [&.sharing-copy]:[button&]:text-ui [&.sharing-copy]:max-xs:[button&]:ml-11" onClick={() => void copy()}>
                Copy link
              </button>
            )}
          </div>
          {manual && <input className="sharing-manual w-full h-7.5 rounded-sm [&.sharing-manual]:[input&]:text-caption [&.sharing-manual]:[input&]:text-muted-foreground" readOnly value={manual} aria-label="Link" autoFocus onFocus={(e) => e.currentTarget.select()} />}
        </section>
      )}
      <form method="dialog" className={`${dialogActions} sharing-foot [&.sharing-foot]:m-0`}>
        <p className={sharingStatus} role="status">
          {error ? "" : note}
        </p>
        {error && (
          <p className={`${sharingStatus} [&.error]:text-danger error [.popover.tab-tools_p&]:m-1 [.popover.tab-tools_&]:rounded-sm [.popover.tab-tools_p&]:text-danger [.popover.tab-tools_&]:bg-danger-soft [.home-invited_&]:basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui`} role="alert">
            {error}
          </p>
        )}
        <button>Done</button>
      </form>
    </Dialog>
  );
  // The confirm goes beside the sheet, not in it: React passes a dialog's close up to an outer dialog's onClose.
  return (
    <>
      {sheet}
      {leaving && (
        <ConfirmDialog
          title={title ? `Leave ${title}?` : "Leave this file?"}
          text="You lose access to it. To come back, the owner adds you again or sends you its link."
          action="Leave"
          onClose={() => setLeaving(false)}
          onConfirm={() => void leave()}
        />
      )}
    </>
  );
}

interface Choice<T extends string> {
  value: T;
  label: string;
  /** A radio item: a check shows on the current one. */
  check?: boolean;
  danger?: boolean;
  /** A rule above it. */
  separator?: boolean;
}

/** A button that opens a menu of choices (the shell's Menu), inside the sheet next to it. */
function MenuButton<T extends string>({
  id,
  open,
  setOpen,
  name,
  label,
  value,
  choices,
  onPick,
  align = "end",
  className = "",
  disabled,
  children,
}: {
  id: string;
  open: string | null;
  setOpen: (id: string | null) => void;
  /** The menu's name. */
  name: string;
  /** The button's name: what it is and what it's set to. */
  label: string;
  value: string;
  choices: Choice<T>[];
  onPick: (value: T) => void;
  align?: "start" | "end";
  className?: string;
  /** It shows what it is set to, and opens nothing. */
  disabled?: boolean;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const isOpen = open === id;
  return (
    <>
      {/* A menu's button: its value and a chevron. */}
      <button
        ref={trigger}
        type="button"
        className={`ghost inline-flex items-center border border-transparent bg-transparent text-muted-foreground font-normal no-underline rounded-full hover:text-foreground hover:bg-hover [.dialog-actions>&]:bg-muted [.dialog-actions>&]:text-inherit [.dialog-actions>&:hover:not(:disabled)]:bg-muted [.dialog-actions>&:hover:not(:disabled)]:[box-shadow:inset_0_0_0_100vmax_var(--hover)] [&.danger:hover]:text-danger sharing-pick flex-none gap-1 pr-1 pl-2 text-ui aria-expanded:text-foreground aria-expanded:bg-subtle focus-visible:[outline:none] focus-visible:[box-shadow:inset_0_0_0_1px_var(--muted)] [.sharing-field_&]:h-6.5 [&>svg]:flex-none [&>svg]:opacity-80 ${className}`.trim()}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen(isOpen ? null : id)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          setOpen(id);
        }}
      >
        <span className="sharing-pick-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{children}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {isOpen && (
        <Menu label={name} anchor={trigger.current} align={align} onClose={() => setOpen(null)}>
          {choices.map((c) => (
            <Fragment key={c.value}>
              {c.separator && <MenuSeparator />}
              <MenuItem
                danger={c.danger}
                checked={c.check ? c.value === value : undefined}
                onClick={() => {
                  if (!c.check || c.value !== value) onPick(c.value);
                }}
              >
                {c.label}
              </MenuItem>
            </Fragment>
          ))}
        </Menu>
      )}
    </>
  );
}

