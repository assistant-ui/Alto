// The Share sheet: one for every app's cloud files (Home's file menu, the Files
// app's Share, or the app's appos.share(id)). Everyone on the file sees who
// is on it; its owner also invites people by handle or appOS ID, changes their
// role or removes them, and picks who the file's link lets in. Sharing is per
// file: there are no shared folders. It also lists the agents (MCP clients,
// CLIs, git) people let act as them in this file, each with Revoke:
// the owner sees and revokes all of them, anyone else their own. The cloud
// enforces all of it (workers/cloud/acl.ts, workers/cloud/agents.ts); this only shows it. Menus are the sheet's own, inside the
// dialog, so they sit above it and the keyboard reaches them.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { getApp } from "../lib/apps";
import { backendApp, shareCall, type BackendApp } from "../lib/backend";
import { personByHandle, shareLink } from "../lib/cloud";
import { appHash } from "../lib/hosted";
import { liveFilesOf, liveFileTitle } from "../lib/live-files";
import { parseLiveWorkerId, type GrantRole, type Role } from "../lib/live-workers/model";
import { accessChange, initials, linkAccess, linkToCopy, type LinkAccess, type ShareLinkRow } from "../lib/share-access";
import { AGENT_VIA, type AgentVia } from "../lib/agent-scopes";
import { Avatar } from "./Avatar";
import { useSheet } from "./HomeSheets";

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
  const sheet = useSheet(onClose);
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
      return r.rotated ? `Removed ${nameOf(id)}. The links they could rejoin by were replaced.` : `Removed ${nameOf(id)}.`;
    });

  /** Withdraws an invite not yet answered: gone from their Home too. */
  const withdraw = (id: string, name: string) =>
    void run(async (b) => {
      await shareCall(b, liveWorker, "_members", "DELETE", { user: id });
      return `Withdrew ${name}'s invite.`;
    });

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

  return (
    <dialog
      {...sheet}
      className={`app-info sharing-sheet${state?.isOwner ? " owner" : ""}`}
      aria-labelledby="sharing-title"
      onCancel={(e) => {
        if (menu) (e.preventDefault(), setMenu(null));
      }}
    >
      <h2 id="sharing-title">{title ? `Share ${title}` : "Share"}</h2>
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
          {!state.isOwner && <p className="sharing-quiet">Only the owner changes who has access.</p>}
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
              {access === "none" ? <Glyph kind="lock" /> : <Glyph kind="globe" />}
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
      <form method="dialog" className="sharing-foot">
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
    </dialog>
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

/** A button that opens a menu of choices, rendered inside the sheet next to it. Arrow keys move, Escape closes. */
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
        <Glyph kind="chevron" />
      </button>
      {isOpen && (
        <MenuPopup
          name={name}
          trigger={trigger}
          align={align}
          value={value}
          choices={choices}
          onClose={(refocus) => {
            setOpen(null);
            if (refocus) trigger.current?.focus();
          }}
          onPick={onPick}
        />
      )}
    </>
  );
}

function MenuPopup<T extends string>({
  name,
  trigger,
  align,
  value,
  choices,
  onClose,
  onPick,
}: {
  name: string;
  trigger: RefObject<HTMLButtonElement | null>;
  align: "start" | "end";
  value: string;
  choices: Choice<T>[];
  onClose: (refocus: boolean) => void;
  onPick: (value: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Under its button (above when there's no room), kept on screen, before it shows; the current choice takes focus.
  useLayoutEffect(() => {
    const el = ref.current!;
    const t = trigger.current!.getBoundingClientRect();
    const m = el.getBoundingClientRect();
    const below = t.bottom + 4;
    el.style.left = `${Math.max(8, Math.min(align === "end" ? t.right - m.width : t.left, innerWidth - m.width - 8))}px`;
    el.style.top = `${below + m.height > innerHeight - 8 && t.top - 4 - m.height >= 8 ? t.top - 4 - m.height : below}px`;
    el.dataset.placed = "";
    (el.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? items()[0])?.focus();
  }, [trigger, align]);

  // A press elsewhere, a scroll or a resize closes it.
  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !trigger.current?.contains(t)) closeRef.current(false);
    };
    const moved = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current(false);
    };
    const resized = () => closeRef.current(false);
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("resize", resized);
    window.addEventListener("blur", resized);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", resized);
      window.removeEventListener("blur", resized);
    };
  }, [trigger]);

  return (
    <div
      ref={ref}
      className="menu sharing-menu"
      role="menu"
      aria-label={name}
      onKeyDown={(e) => {
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        const go = (n: number) => (e.preventDefault(), list[(n + list.length) % list.length]?.focus());
        if (e.key === "ArrowDown") go(i + 1);
        else if (e.key === "ArrowUp") go(i - 1);
        else if (e.key === "Home") go(0);
        else if (e.key === "End") go(list.length - 1);
        else if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          onClose(true);
        }
      }}
    >
      {choices.map((c) => (
        <div key={c.value} role="none">
          {c.separator && <hr />}
          <button
            type="button"
            role={c.check ? "menuitemradio" : "menuitem"}
            aria-checked={c.check ? c.value === value : undefined}
            className={c.danger ? "danger" : undefined}
            tabIndex={-1}
            onClick={() => {
              onClose(true);
              if (!c.check || c.value !== value) onPick(c.value);
            }}
          >
            <span className="sharing-check" aria-hidden>
              {c.check && c.value === value && <Glyph kind="check" />}
            </span>
            {c.label}
          </button>
        </div>
      ))}
    </div>
  );
}

const GLYPHS = {
  chevron: <path d="M7 10l5 5 5-5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5z" />
    </>
  ),
};

function Glyph({ kind }: { kind: keyof typeof GLYPHS }) {
  return (
    <svg className={`sharing-glyph ${kind}`} viewBox="0 0 24 24" aria-hidden>
      {GLYPHS[kind]}
    </svg>
  );
}
