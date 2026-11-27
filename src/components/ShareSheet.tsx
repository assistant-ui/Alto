// The Share sheet: one for every app's cloud files (Home's file menu, the Files
// app's Share, or the app's appos.openShare(id)). Everyone on the file sees who
// is on it; its owner also invites people by handle or appOS ID, removes them,
// and makes, copies and revokes links. Sharing is per file: there are no shared
// folders. The cloud enforces all of it (cloud/acl.ts); this only shows it.
import { useCallback, useEffect, useState } from "react";
import { getApp } from "../lib/apps";
import { backendApp, shareCall } from "../lib/backend";
import { bundleHash, personByHandle, shareLink } from "../lib/cloud";
import { useSheet } from "./HomeSheets";

type Role = "owner" | "editor" | "viewer";
interface Person {
  id: string;
  role: Role | null;
  name?: string;
}
interface LinkRow {
  id: string;
  role: "editor" | "viewer";
  at: number;
  expiresAt: number | null;
  state: "live" | "revoked" | "expired";
  key?: string;
  joined: string[];
}
interface State {
  isOwner: boolean;
  owner: string;
  roles: Record<string, "editor" | "viewer">;
  via: Record<string, string | null>;
  people: Person[];
  links: LinkRow[];
  url: (key: string) => string;
}

const DAY = 86400_000;
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const linkName = (l: LinkRow) => `${l.role === "editor" ? "Editor" : "Viewer"} link of ${day(l.at)}`;
const expiry = (l: LinkRow, now: number) =>
  l.expiresAt === null ? "No expiry" : `Expires in ${Math.max(1, Math.ceil((l.expiresAt - now) / DAY))} day${l.expiresAt - now > DAY ? "s" : ""}`;

export function ShareSheet({ appId, liveWorker, onClose }: { appId: string; liveWorker: string; onClose: () => void }) {
  const sheet = useSheet(onClose);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const app = await getApp(appId);
    if (!app) throw new Error("That app is gone.");
    const b = backendApp(app);
    const hash = await bundleHash(app.bundle);
    const [info, members, people] = await Promise.all([
      shareCall<{ isOwner: boolean }>(b, liveWorker, "_info"),
      shareCall<{ owner: string; roles: Record<string, "editor" | "viewer">; via?: Record<string, string | null> }>(b, liveWorker, "_members"),
      shareCall<{ people: Person[] }>(b, liveWorker, "_people"),
    ]);
    const links = info.isOwner ? (await shareCall<{ links: LinkRow[] }>(b, liveWorker, "_links")).links : [];
    setState({
      isOwner: info.isOwner,
      owner: members.owner,
      roles: members.roles,
      via: members.via ?? {},
      people: people.people,
      links,
      url: (key) => shareLink(app.bundleId, liveWorker, hash, key),
    });
  }, [appId, liveWorker]);

  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  const act = (fn: (b: ReturnType<typeof backendApp>) => Promise<string | void>) => async () => {
    setBusy(true);
    setError("");
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      setNote((await fn(backendApp(app))) ?? "");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** Copies a link; where the clipboard is refused, the sheet shows it to copy by hand. */
  const copy = async (url: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(url);
      setNote("Link copied.");
      return true;
    } catch {
      setNote(url);
      return false;
    }
  };

  const now = Date.now();
  const nameOf = (id: string) => state?.people.find((p) => p.id === id)?.name ?? id;
  const byId = new Map((state?.links ?? []).map((l) => [l.id, l]));
  const current = state ? [state.owner, ...Object.keys(state.roles)] : [];
  const live = (state?.links ?? []).filter((l) => l.state === "live");

  return (
    <dialog {...sheet} className="app-info sheet share-sheet" aria-labelledby="share-title">
      <h2 id="share-title">Share</h2>
      {!state && !error && <p className="sheet-text">Loading…</p>}
      {state && (
        <>
          <h3>People</h3>
          <ul className="share-list" aria-label="People">
            {current.map((id) => {
              const role: Role = id === state.owner ? "owner" : state.roles[id];
              const via = state.via[id];
              const link = via && via !== "direct" ? byId.get(via) : undefined;
              return (
                <li key={id} data-user={id}>
                  <span className="share-who">
                    {nameOf(id)}
                    {state.isOwner && id !== state.owner && (
                      <small>{link ? `Joined by ${linkName(link)}` : via === "direct" ? "Added by the owner" : via ? "Joined by a link" : "Joined before links were recorded"}</small>
                    )}
                  </span>
                  <span className="share-role">{role[0].toUpperCase() + role.slice(1)}</span>
                  {state.isOwner && id !== state.owner && (
                    <button
                      type="button"
                      className="ghost"
                      disabled={busy}
                      onClick={act(async (b) => {
                        const r = await shareCall<{ rotated?: { id: string } }>(b, liveWorker, "_members", "DELETE", { user: id });
                        return r.rotated ? `${nameOf(id)} was removed. The link they joined by was replaced with a new one.` : `${nameOf(id)} was removed.`;
                      })}
                    >
                      Remove
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {state.isOwner && (
            <form
              className="share-invite"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                const who = String(data.get("who") ?? "").trim();
                const role = data.get("role") === "viewer" ? "viewer" : "editor";
                if (!who) return;
                void act(async (b) => {
                  // A handle (@ada), else an appOS ID as Accounts shows it (ids have a "_", handles never do).
                  const person = await personByHandle(who).catch((err: unknown) => {
                    if (!/^[A-Za-z0-9-]*_[A-Za-z0-9_-]+$/.test(who)) throw err;
                    return { id: who, handle: undefined as string | undefined, name: undefined as string | undefined };
                  });
                  await shareCall(b, liveWorker, "_members", "POST", { user: person.id, role });
                  form.reset();
                  return `${person.name ?? (person.handle ? `@${person.handle}` : person.id)} can ${role === "editor" ? "edit" : "view"} it now.`;
                })();
              }}
            >
              <input name="who" aria-label="Invite by handle or appOS ID" placeholder="@handle or appOS ID" autoComplete="off" spellCheck={false} disabled={busy} />
              <select name="role" aria-label="Role" defaultValue="editor" disabled={busy}>
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <button type="submit" disabled={busy}>
                Invite
              </button>
            </form>
          )}
          {state.isOwner ? (
            <>
              <h3>Links</h3>
              <p className="sheet-text">Anyone with a link joins at once with its role.</p>
              <ul className="share-list" aria-label="Links">
                {live.map((l) => (
                  <li key={l.id} data-link={l.id}>
                    <span className="share-who">
                      {linkName(l)}
                      <small>
                        {expiry(l, now)}
                        {l.joined.length ? ` · ${l.joined.length} joined` : ""}
                      </small>
                    </span>
                    {l.key && (
                      <button type="button" className="ghost" onClick={() => void copy(state.url(l.key!))}>
                        Copy
                      </button>
                    )}
                    <button type="button" className="ghost" disabled={busy} onClick={act(async (b) => void (await shareCall(b, liveWorker, "_links", "DELETE", { id: l.id })))}>
                      Revoke
                    </button>
                  </li>
                ))}
                {!live.length && <li className="share-empty">No links. People you added stay.</li>}
              </ul>
              <div className="share-new">
                {(["editor", "viewer"] as const).map((role) => (
                  <button
                    key={role}
                    type="button"
                    disabled={busy}
                    onClick={act(async (b) => {
                      const made = await shareCall<{ key: string }>(b, liveWorker, "_links", "POST", { role });
                      const url = state.url(made.key);
                      return (await copy(url)) ? `New ${role} link copied. It expires in 7 days.` : url;
                    })}
                  >
                    New {role} link
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="sheet-text">Only the owner changes who has access.</p>
          )}
        </>
      )}
      {note && (
        <p className="notice" role="status">
          {note}
        </p>
      )}
      {error && (
        <p className="app-info-problem" role="alert">
          {error}
        </p>
      )}
      <form method="dialog" className="app-info-actions">
        <button className="ghost">Done</button>
      </form>
    </dialog>
  );
}
