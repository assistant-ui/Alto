// The Share sheet: one for every app's cloud files (Home's file menu, the Files
// app's Share, or the app's appos.share(id)). Everyone on the file sees who
// is on it; its owner also invites people by handle or appOS ID, changes their
// role or removes them, and picks who the file's link lets in; anyone else can
// leave it. Sharing is per file: there are no shared folders. It also lists the agents (MCP clients,
// CLIs, git) people let act as them in this file, each with Revoke:
// the owner sees and revokes all of them, anyone else their own. The cloud
// enforces all of it (workers/cloud/acl.ts, workers/cloud/agents.ts); this only shows it. Menus are the sheet's own, inside the
// dialog, so they sit above it and the keyboard reaches them.
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { getApp } from "../lib/apps";
import { backendApp, shareCall, type BackendApp } from "../lib/backend";
import { personByHandle, shareLink } from "../lib/cloud";
import { appHash } from "../lib/hosted";
import { deleteLiveWorkerLiveFiles, liveFilesOf, liveFileTitle } from "../lib/live-files";
import { parseLiveWorkerId, type GrantRole, type Role } from "../lib/live-workers/model";
import { eraseAppData } from "../lib/sandbox";
import { accessChange, initials, linkAccess, linkToCopy, type LinkAccess, type ShareLinkRow } from "../lib/share-access";
import { AGENT_VIA, type AgentVia } from "../lib/agent-scopes";
import { Avatar } from "./Avatar";
import { Dialog } from "./Dialog";
import { ConfirmDialog } from "./HomeSheets";
import { Icon } from "./Icon";
import { Menu, MenuItem, MenuSeparator } from "./Menu";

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

export function ShareSheet({ appId, liveWorker, title: given, onClose }: { appId: string; liveWorker: string; title?: string; onClose: () => void }) {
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
    // Opened by an app (appos.share): the file's name as this device knows it.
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

  /** Invites by handle or appOS ID with the picked role. Whatever goes wrong shows under the field. */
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
      // A handle (@ada), else an appOS ID as Accounts shows it (ids have a "_", handles never do).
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
    <Dialog
      dismissOnBackdrop
      onClose={onClose}
      className={`sharing-sheet${state?.isOwner ? " owner" : ""}`}
      heading={title ? `Share ${title}` : "Share"}
      onCancel={(e) => {
        if (menu) (e.preventDefault(), setMenu(null));
      }}
    >
      {!state && !error && <p className="sharing-quiet">Loading…</p>}
      {state?.isOwner && (
        <div className="sharing-invite-block">
          <form className="sharing-invite" onSubmit={(e) => void invite(e)} noValidate>
            <div className={`sharing-field${inviteError ? " invalid" : ""}`}>
              <input
                ref={whoField}
                value={who}
                onChange={(e) => (setWho(e.target.value), setInviteError(""))}
                aria-label="Invite by handle or appOS ID"
                aria-invalid={inviteError ? true : undefined}
                aria-describedby={inviteError ? "sharing-invite-error" : undefined}
                placeholder="@handle or appOS ID"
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
            <button type="submit" className="sharing-secondary" disabled={!who.trim()}>
              Invite
            </button>
          </form>
          {inviteError && (
            <p id="sharing-invite-error" className="sharing-invite-error" role="alert">
              {inviteError}
            </p>
          )}
        </div>
      )}
      {state && (
        <section className="sharing-section">
          <h3>People</h3>
          <ul className="sharing-people" aria-label="People">
            {ids.map((id) => {
              const p = person(id);
              const role: Role = id === state.owner ? "owner" : state.roles[id];
              const name = nameOf(id);
              return (
                <li key={id} data-user={id}>
                  <Avatar label={name} image={p?.image} text={initials(p?.name ?? p?.handle ?? id)} />
                  <span className="sharing-who">
                    <span className="sharing-name">{name}</span>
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
                    <span className="sharing-role">{ROLE[role]}</span>
                  )}
                </li>
              );
            })}
          </ul>
          {Object.keys(state.invited).length > 0 && (
            <ul className="sharing-people" aria-label="Invited">
              {Object.entries(state.invited).map(([id, i]) => {
                const name = i.name ?? (i.handle ? `@${i.handle}` : id);
                return (
                  <li key={id} data-invited={id}>
                    <Avatar label={name} text={initials(i.name ?? i.handle ?? id)} />
                    <span className="sharing-who">
                      <span className="sharing-name">{name}</span>
                      <small>
                        Invited (pending) as {ROLE[i.role]} · until {day(i.expiresAt)}
                      </small>
                    </span>
                    {state.isOwner && (
                      <button type="button" className="sharing-secondary" disabled={busy} onClick={() => withdraw(id, name)} aria-label={`Withdraw ${name}'s invite`}>
                        Withdraw
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!state.isOwner && (
            <div className="sharing-leave">
              <p className="sharing-quiet">Only the owner changes who has access.</p>
              {state.me && (
                <button type="button" className="sharing-secondary" aria-haspopup="dialog" disabled={busy} onClick={() => setLeaving(true)}>
                  Leave
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {state && state.agents.length > 0 && (
        <section className="sharing-section" aria-labelledby="sharing-agents-title">
          <h3 id="sharing-agents-title">Connected agents</h3>
          <ul className="sharing-people sharing-agents" aria-label="Connected agents">
            {state.agents.map((a) => (
              <li key={a.id} data-agent={a.id}>
                <Avatar label={a.name} text={initials(a.name)} />
                <span className="sharing-who">
                  <span className="sharing-name">{a.name}</span>
                  <small>
                    {AGENT_VIA[a.via]} · {since(a.at)}
                    {a.user !== state.me ? ` · ${nameOf(a.user)}'s` : ""}
                    {a.kind === "dcr" ? " · unverified" : ""}
                  </small>
                </span>
                <button type="button" className="sharing-secondary" disabled={busy} onClick={() => revoke(a)} aria-label={`Revoke ${a.name}`}>
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state?.isOwner && (
        <section className="sharing-section" aria-labelledby="sharing-link-title">
          <h3 id="sharing-link-title">Link access</h3>
          <div className="sharing-link">
            <span className="sharing-link-icon" aria-hidden>
              <Icon name={access === "none" ? "square-lock-02" : "globe-02"} />
            </span>
            <span className="sharing-who">
              <MenuButton
                id="link"
                open={menu}
                setOpen={setMenu}
                align="start"
                className="sharing-access"
                name="Link access"
                label={`Link access: ${ACCESS[access]}`}
                value={access}
                choices={(["none", "viewer", "editor"] as const).map((v) => ({ value: v, label: ACCESS[v], check: true }))}
                onPick={setAccess}
              >
                {ACCESS[access]}
              </MenuButton>
              <small>{accessHint(access, link)}</small>
            </span>
            {link?.key && (
              <button type="button" className="sharing-secondary sharing-copy" onClick={() => void copy()}>
                Copy link
              </button>
            )}
          </div>
          {manual && <input className="sharing-manual" readOnly value={manual} aria-label="Link" autoFocus onFocus={(e) => e.currentTarget.select()} />}
        </section>
      )}
      <form method="dialog" className="dialog-actions sharing-foot">
        <p className="sharing-status" role="status">
          {error ? "" : note}
        </p>
        {error && (
          <p className="sharing-status error" role="alert">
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
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const isOpen = open === id;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`ghost sharing-pick ${className}`.trim()}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={label}
        onClick={() => setOpen(isOpen ? null : id)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          setOpen(id);
        }}
      >
        <span className="sharing-pick-label">{children}</span>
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

