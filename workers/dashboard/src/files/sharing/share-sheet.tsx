// The Share sheet: one for every app's cloud files (Home's file menu, the Files
// app's Share, or the app's alto.share(id)). Everyone on the file sees who
// is on it; its owner also invites people by handle or Alto ID, changes their
// role or removes them, and picks who the file's link lets in; anyone else can
// leave it, and the owner hands it over to somebody on it (hand-over-dialogs.tsx). Sharing is per file: there are no shared folders. It also lists the agents (MCP clients,
// CLIs, git) people let act as them in this file, each with Revoke:
// the owner sees and revokes all of them, anyone else their own. The cloud
// enforces all of it (workers/cloud/files/sharing/acl.ts, workers/cloud/files/sharing/agent-grants.ts); this only shows it. Menus are the sheet's own, inside the
// dialog, so they sit above it and the keyboard reaches them. A file still on this device (nobody signed in, or no
// host has it yet) has nobody to share it with: its sheet is the same one, with the person alone on it, nothing in it
// to press, and what to do first, which signed out is Sign in.
import { shortDay, shortDayTime } from "alto-ui/by-day";
import { initials } from "alto-ui/first-letter";
import { useSentWords } from "alto-ui/sent-words";
import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Skeleton, SkeletonWait } from "../../components/skeleton-reveal";
import { typedSegments } from "../../../../../packages/protocol/src/address";
import { getApp } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { shareCall } from "../../runtime/live-workers/sharing";
import { CloudError } from "../../platform/cloud/request";
import { useAccount } from "../../account/session";
import { leaveAsk } from "../trash/delete-question";
import { fileApp } from "../file-app";
import { handOverOf, handOvers, takeBackHandOver, wouldTakeOver, type Declined, type HandOverLook } from "./hand-over";
import { appHash } from "../../apps/bundles/bytes";
import { deleteLiveWorkerLiveFiles } from "../livefile/remove";
import { liveFilesOf } from "../livefile/records";
import { liveFileTitle } from "../livefile/names";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { parseLiveWorkerId, type GrantRole, type Role } from "../../../../../packages/protocol/src/live-workers";
import { eraseAppData } from "../../runtime/sandbox/erase";
import { signIn } from "../../account/sign-in/sign-in";
import { accessChange, linkAccess, linkToCopy, type LinkAccess, type ShareLinkRow } from "./link-access";
import { AGENT_VIA, type AgentVia } from "../../../../../packages/protocol/src/agent-scopes";
import { Avatar } from "../../components/avatar";
import { Dialog, dialogActions } from "../../components/dialog";
import { say } from "../../shell/panels/say";
import { HandOverDialog } from "./hand-over-dialogs";
import { ConfirmDialog } from "../../components/home-sheets";
import { Icon } from "../../components/icon";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu";
import { pageSkeletonLines, pageSkeletonRow } from "../../components/looks";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { shareLink } from "./links";
import { personByHandle } from "../../account/identity/profile";
import type { FileApp } from "../../runtime/backend/app";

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
/** An agent someone let in (workers/cloud/files/sharing/agent-grants.ts AgentView). */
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
  /** Undefined: they couldn't be read. */
  agents?: Agent[];
  owner: string;
  roles: Record<string, GrantRole>;
  /** People invited who haven't answered (no access yet), each by their id and the handle the owner typed for them (`typed`), if they typed one: the owner's view only. */
  invited: Record<string, { role: GrantRole; expiresAt: number; typed?: string }>;
  people: Person[];
  links: ShareLinkRow[];
  /** Its owner can hand it over here, and may have asked somebody (`declined`: this person declined it lately). Undefined: not here, nothing to them, or it couldn't be read. */
  handOver?: HandOverLook;
  declined?: Declined;
  /** The names of the folders it lies in, from the top: whoever has a role here reads them in its address. Empty at the top. */
  folders: string[];
  url: (key: string) => string;
}

/** One change to a file: `make` asks for it, `done` says whether the file as it is `now` has it, and `said` what it did. */
interface Change {
  make: (b: FileApp) => Promise<unknown>;
  done: (now: State) => boolean;
  said: (now?: State) => string;
}
/** An Alto ID as Accounts shows it: 32 letters and digits, or one with a "_" from before (handles never have one). */
const ALTO_ID = /^(?:[A-Za-z0-9]{32}|[A-Za-z0-9-]*_[A-Za-z0-9_-]+)$/;
const FROM_BEFORE = "What you see here is from before: close it and open it again.";

const ROLE: Record<Role, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };
const ACCESS: Record<LinkAccess, string> = {
  none: "Only people added",
  viewer: "Anyone with the link can view",
  editor: "Anyone with the link can edit",
};
/** "since 5:40" today, "since Nov 26" before. */
const since = (t: number) =>
  `since ${new Date(t).toDateString() === new Date().toDateString() ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : shortDay(t)}`;

function accessHint(access: LinkAccess, link: ShareLinkRow | undefined): string {
  if (access === "none") return "No link. Only the people above can open it.";
  const until = link?.expiresAt ? ` Expires ${shortDay(link.expiresAt)}.` : "";
  return `People who open the link join as ${access === "editor" ? "editors" : "viewers"}.${until}`;
}

/** A file still on this device, as the sheet shows it: the person, alone, its owner. */
const HERE_ONLY: State = { isOwner: true, me: "", agents: [], owner: "you", roles: {}, invited: {}, people: [{ id: "you", role: "owner", name: "You" }], links: [], folders: [], url: () => "" };

/** `liveWorker` empty: the file is still on this device, and the sheet says what sharing it takes. `app` needn't be on this device: the host answers all of it by its DID. */
export function ShareSheet({ app, liveWorker, title: given, onClose }: { app: AppSummary; liveWorker: string; title?: string; onClose: () => void }) {
  const here = !liveWorker;
  const signedOut = useAccount().status === "signed-out";
  const { signInLabel } = useCloudSignIn();
  const [state, setState] = useState<State | null>(null);
  const [title, setTitle] = useState(fileName(given) ?? "");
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
  /** The person the owner is about to hand it over to. */
  const [handing, setHanding] = useState<string>();
  const { field: whoField, sending } = useSentWords<HTMLInputElement>(who, (next) => (setWho(next), setInviteError("")));
  const dialog = useRef<HTMLDialogElement>(null);
  /** What went wrong once the sheet is closed: the shell says it, and of which file. */
  const sayAfter = (e: unknown) => say(`${title ? `${title}: ` : ""}${(e as Error).message}`, true);

  // The change made last: what an earlier one reads afterwards shows no more.
  const turn = useRef(0);
  /** With the last read failed: how to show the file once it is read, and what that says of the change before it. */
  const owed = useRef<(now: State) => void>(undefined);
  /** The change made last, until the file is read after it. */
  const last = useRef<Promise<void>>(undefined);
  /** Before something else is said: nothing of what was done earlier shows now, or once the file is read. */
  const unsay = () => {
    setError("");
    setInviteError("");
    setNote("");
    owed.current = undefined;
  };
  /** What was done, after what was said since the last change began: a hand-over is asked while one is on its way. */
  const alsoSay = (what: string) => setNote((was) => `${was} ${what}`.trim());

  const read = useCallback(async (): Promise<State> => {
    if (!liveWorker) return HERE_ONLY;
    const [installed, b] = await Promise.all([app.id ? getApp(app.id) : undefined, fileApp(app)]);
    // Agents sign in to files in the cloud; other hosts have none to list yet.
    const cloud = parseLiveWorkerId(liveWorker)?.host === "cloud";
    const [hash, info, members, people, agents] = await Promise.all([
      installed && appHash(installed),
      shareCall<{ isOwner: boolean; me?: string; roles: string[]; address?: string; running?: { hash: string } }>(b, liveWorker, "_info"),
      shareCall<{ owner: string; roles: Record<string, GrantRole>; invited?: State["invited"] }>(b, liveWorker, "_members"),
      shareCall<{ people: Person[] }>(b, liveWorker, "_people"),
      cloud ? shareCall<{ agents: Agent[] }>(b, liveWorker, "_agents").then((r) => r.agents, () => undefined) : Promise.resolve([]),
    ]);
    const [links, handOver] = await Promise.all([
      info.isOwner ? shareCall<{ links: ShareLinkRow[] }>(b, liveWorker, "_links").then((r) => r.links) : [],
      // The sheet is the same without it.
      cloud ? handOvers().then((r) => (r.on ? handOverOf({ app: app.bundleId, file: liveWorker }) : undefined)).catch(() => undefined) : undefined,
    ]);
    // Opened by an app (alto.share): the file's name as this device knows it.
    if (!given) setTitle(liveFileTitle((await liveFilesOf(app.id)).find((g) => g.actor === liveWorker) ?? {}, app));
    return {
      isOwner: info.isOwner,
      me: info.me ?? "",
      agents,
      owner: members.owner,
      roles: members.roles,
      invited: members.invited ?? {},
      people: people.people,
      links,
      ...(handOver && ("declined" in handOver ? { declined: handOver } : { handOver })),
      // /<owner's handle>/<folders>/<name>
      folders: cloud ? (typedSegments(info.address ?? "") ?? []).slice(1, -1).map((name) => fileName(name) ?? "Untitled") : [],
      url: (key) => shareLink(app.bundleId, liveWorker, hash ?? info.running?.hash, key),
    };
  }, [app, liveWorker, given]);

  useEffect(() => {
    read().then(setState, (e: Error) => {
      setError(e.message);
      owed.current = (now) => {
        setState(now);
        setError("");
      };
    });
  }, [read]);
  /** Reads the file again, for nobody's change. Throws when that fails, unless a change since reads it too. */
  const refresh = useCallback(async () => {
    const mine = turn.current;
    try {
      const now = await read();
      if (mine !== turn.current) return;
      const show = owed.current ?? setState;
      owed.current = undefined;
      show(now);
    } catch (e) {
      if (mine === turn.current) throw e;
    }
  }, [read]);
  // Back on this window, or online: whose it is, and who is asked, may have changed meanwhile. A change made here reads by itself.
  useEffect(() => {
    if (!liveWorker || busy) return;
    const again = () => void refresh().catch(() => {});
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, [refresh, liveWorker, busy]);

  /** Takes something away in this file. No answer: what may `still` be so is said. Gone already, as after one that got none, is done. */
  const takeAway = <T,>(b: FileApp, call: "_members" | "_links" | "_agents", body: unknown, still: string) =>
    shareCall<T>(b, liveWorker, call, "DELETE", body, still).catch((e: unknown) => {
      if (e instanceof CloudError && (e.code === "no-agent" || e.code === "no-link")) return undefined;
      throw e;
    });

  /**
   * Makes one change, then reads the file again and shows it as it is, whatever came of it: one that got no answer may be
   * done all the same, and is then said to be. What went wrong shows at once (`fail`), before that read, and another try
   * needn't wait for it. A read that fails is said too: the sheet is from before. With the sheet closed by then, only a
   * change that isn't seen to be done is said, after that read.
   */
  const run = (change: Change, fail: (say: (was: string) => string) => void = setError) => (busy ? undefined : (last.current = makeAndRead(change, fail)));
  const makeAndRead = async ({ make, done, said }: Change, fail: (say: (was: string) => string) => void) => {
    const mine = ++turn.current;
    setBusy(true);
    unsay();
    let failed = false;
    let unheard = () => {};
    const show = (now: State) => {
      setState(now);
      if (failed && !done(now)) unheard();
      if (failed && !done(now)) return fail((was) => was.replace(` ${FROM_BEFORE}`, ""));
      setError("");
      fail(() => "");
      alsoSay(said(now));
    };
    try {
      await make(await fileApp(app));
    } catch (e) {
      failed = true;
      if (!dialog.current?.open) unheard = () => sayAfter(e);
      fail(() => (e as Error).message);
      setBusy(false);
    }
    try {
      const now = await read();
      if (mine !== turn.current) return;
      show(now);
    } catch {
      if (mine !== turn.current) return;
      owed.current = show;
      unheard();
      if (failed) fail((was) => was && `${was} ${FROM_BEFORE}`);
      else setError(`${said()} ${FROM_BEFORE}`.trim());
    } finally {
      if (!failed) setBusy(false);
    }
  };

  /**
   * For a change to somebody's role, or its end: the cloud then replaces a link they could still come back by. `heard`
   * takes its answer, `notice` is what to say of it: nothing, where no link stopped.
   */
  const replacedLink = () => {
    const before = state?.links.filter((l) => l.state === "live") ?? [];
    let rotated = false;
    return {
      heard: (answer: { rotated?: unknown } | undefined) => void (rotated = !!answer?.rotated),
      // `rotated` is lost with an answer that didn't come: then the links themselves say it.
      notice: (now?: State) =>
        rotated || now?.links.some((l) => l.state === "revoked" && before.some((o) => o.id === l.id))
          ? " Links they had stopped working for everyone. Share the new link with anyone who still needs it."
          : "",
    };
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
  const revoke = (agent: Agent) =>
    void run({
      make: (b) => takeAway(b, "_agents", { id: agent.id }, `${agent.name} may still have its access`),
      done: (now) => !!now.agents && !now.agents.some((a) => a.id === agent.id),
      said: () => `${agent.name} can no longer act in this file.`,
    });

  /** Invites by handle or Alto ID with the picked role. Whatever goes wrong shows under the field. */
  function invite(e: FormEvent) {
    e.preventDefault();
    const raw = who.trim();
    if (!raw || !state || busy) return;
    const taken = sending();
    const role = inviteRole;
    let id = "";
    // As they typed them: who it is shows once they are on the file.
    let typed = "";
    let pending = false;
    const shown = (now?: State) => {
      const p = now?.roles[id] ? now.people.find((p) => p.id === id) : undefined;
      return p?.name ?? (p?.handle ? `@${p.handle}` : typed);
    };
    const links = replacedLink();
    void run(
      {
        make: async (b) => {
          try {
            // Text in the form of an Alto ID is one, and is never looked up as a handle: a handle can be spelled like
            // somebody's ID. With "@" it is always a handle.
            const found = ALTO_ID.test(raw) ? { id: raw, handle: undefined } : await personByHandle(raw);
            typed = found.handle ? `@${found.handle}` : found.id;
            if (found.id === state.owner) throw new Error(`${typed} owns this file.`);
            id = found.id;
            const lowers = state.roles[id] === "editor" && role === "viewer";
            const r = await shareCall<{ pending?: string; rotated?: unknown }>(b, liveWorker, "_members", "POST", { user: id, role, ...(found.handle ? { typed: found.handle } : {}) }, lowers ? `${nameOf(id)} may still be an editor` : undefined);
            pending = !!r.pending;
            links.heard(r);
          } finally {
            whoField.ref.current?.focus();
          }
        },
        done: (now) => !!id && (now.roles[id] ?? now.invited[id]?.role) === role,
        said: (now) => {
          void taken();
          const as = role === "editor" ? "an editor" : "a viewer";
          // Someone with no link to the owner yet is invited: no access until they accept in their Home.
          return pending || (now && id in now.invited) ? (typed.startsWith("@") ? `Invited ${typed} as ${as}. They get access once they accept.` : `Invited the Alto ID ${typed} as ${as}. Nobody gets it if the ID is mistyped; for a handle, put @ in front.`) : state.roles[id] ? `${nameOf(id)} is ${as} now.${links.notice(now)}` : `Added ${shown(now)} as ${as}.`;
        },
      },
      setInviteError,
    );
  }

  const setRole = (id: string, role: GrantRole) => {
    const links = replacedLink();
    void run({
      make: async (b) =>
        links.heard(await shareCall<{ rotated?: unknown }>(b, liveWorker, "_members", "POST", { user: id, role }, role === "viewer" && state?.roles[id] === "editor" ? `${nameOf(id)} may still be an editor` : undefined)),
      done: (now) => now.roles[id] === role,
      said: (now) => `${nameOf(id)} is ${role === "editor" ? "an editor" : "a viewer"} now.${links.notice(now)}`,
    });
  };

  const remove = (id: string) => {
    const links = replacedLink();
    void run({
      make: async (b) => links.heard(await takeAway<{ rotated?: unknown }>(b, "_members", { user: id }, `${nameOf(id)} may still have access`)),
      done: (now) => !(id in now.roles),
      said: (now) => `Removed ${nameOf(id)}.${links.notice(now)}`,
    });
  };

  /** Withdraws an invite not yet answered: gone from their Home too. */
  const withdraw = (id: string, name: string) =>
    void run({
      make: (b) => takeAway(b, "_members", { user: id }, `${name} may still be able to accept`),
      done: (now) => !(id in now.invited) && !(id in now.roles),
      said: () => `Withdrew ${name}'s invite.`,
    });

  /**
   * Leaves someone else's file: their role goes on its host, and the file goes from this device's lists. The sheet
   * closes, since there is nothing left to show them. Coming back takes the owner adding them again, or a link.
   */
  async function leave() {
    setLeaving(false);
    if (!state?.me || busy) return;
    turn.current++;
    setBusy(true);
    unsay();
    try {
      await takeAway(await fileApp(app), "_members", { user: state.me }, "you may still be on this file");
      await deleteLiveWorkerLiveFiles(liveWorker, eraseAppData);
      onClose();
    } catch (e) {
      if (!dialog.current?.open) return sayAfter(e);
      setError((e as Error).message);
      setBusy(false);
    }
  }

  /** Asked to take it over, maybe with a change still on its way (`busy`): that one reads the file, and says how it went, first. */
  async function asked(name: string) {
    if (!busy) unsay();
    alsoSay(`Asked ${name}. The file stays yours until a day after they accept.`);
    const before = last.current;
    await before;
    // A change made since then reads the file too.
    if (last.current !== before) return;
    turn.current++;
    await refresh().catch(() => {
      const show = owed.current ?? setState;
      owed.current = (now) => {
        show(now);
        setError((was) => (was === FROM_BEFORE ? "" : was));
      };
      setError((was) => was || FROM_BEFORE);
    });
  }

  /** Takes back the ask to take the file over. */
  const takeBack = (id: string, name: string) =>
    void run({
      make: () => takeBackHandOver({ app: app.bundleId, file: liveWorker, title }, id),
      done: (now) => now.isOwner && !!now.handOver && now.handOver.ask?.id !== id,
      said: () => `Taken back. ${name} isn't asked any more.`,
    });

  const setAccess = (next: LinkAccess) =>
    void run({
      make: async (b) => {
        setManual("");
        // Revoke first, so a change that fails halfway leaves less access, not more.
        const change = accessChange(state?.links ?? [], next);
        const still = next === "none" ? "the link may still work" : "people with the old link may still join as editors";
        for (const id of change.revoke) await takeAway(b, "_links", { id }, still);
        if (change.make) await shareCall(b, liveWorker, "_links", "POST", { role: change.make });
      },
      done: (now) => linkAccess(now.links) === next,
      said: () => (next === "none" ? "The link is off. People already added keep access." : ""),
    });

  /** Copies the link; where the clipboard is refused, it shows in a box to copy by hand. */
  async function copy() {
    if (!state || !link?.key) return;
    const url = state.url(link.key);
    unsay();
    try {
      await navigator.clipboard.writeText(url);
      setManual("");
      setNote("Invite link copied.");
    } catch {
      setManual(url);
      setNote("Copy the link from the box.");
    }
  }

  const sheet = (
    // The Share sheet, like the New and Open dialogs: the file's name, invite, the people with their roles, who the
    // link lets in, then Done. Its menus open inside it.
    <Dialog
      ref={dialog}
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
            // A page that is coming (components/skeleton-reveal.tsx PageSkeleton): a title, lines, a field and rows, in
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
          <p className={sharingQuiet}>{signedOut ? `${signInLabel} to share it. A shared file is kept in your account, so the people you add can open it.` : "This file is on this device for now. It can be shared once it is in your account."}</p>
          {signedOut && (
            // Invite and Copy invite link: plain, so Done stays the one primary action.
            <button type="button" className={sharingSecondary} onClick={() => signIn()}>
              {signInLabel}
            </button>
          )}
        </div>
      )}
      {state?.isOwner && (
        <div className="sharing-invite-block grid grid-cols-[minmax(0,1fr)] gap-1.5">
          {/* Where the text is large, Invite goes under the field: the field gives up its room only down to a few letters. */}
          <form className="sharing-invite flex flex-wrap items-center justify-end gap-2" onSubmit={invite} noValidate>
            <div className={`sharing-field flex-1 min-w-min max-w-full h-8.5 flex items-center pr-1 border border-border rounded-sm bg-background focus-within:border-focus-line [&_input]:flex-1 [&_input]:w-0 [&_input]:min-w-22 [&_input]:h-full [&_input]:py-0 [&_input]:pr-0 [&_input]:pl-[11px] [&_input]:[border:none] [&_input]:[background:none] [&.sharing-field]:[&_input:focus-visible]:[outline:none] ${inviteError ? " invalid [&.invalid]:border-danger" : ""}`}>
              <input
                {...whoField}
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
            <button type="submit" className={`${sharingSecondary} aria-disabled:opacity-50 aria-disabled:cursor-default`} disabled={!who.trim()} aria-disabled={busy || undefined}>
              Invite
            </button>
          </form>
          {inviteError && (
            <p id="sharing-invite-error" className="sharing-invite-error m-0 text-ui text-danger" role="alert">
              {inviteError}
            </p>
          )}
          {state.folders.length > 0 && <p className={`${sharingQuiet} wrap-anywhere`}>People you share with can see the names of its folders: {state.folders.join(" / ")}.</p>}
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
              const asked = state.handOver?.ask?.to === id ? state.handOver.ask : undefined;
              return (
                <li key={id} data-user={id}>
                  <Avatar label={name} image={p?.image} text={initials(p?.name ?? p?.handle ?? id)} />
                  <span className={sharingWho}>
                    <span className={sharingName} translate="no">{name}</span>
                    {p?.name && p.handle && p.name !== p.handle && <small translate="no">@{p.handle}</small>}
                    {asked && <small>{asked.due === undefined ? `Asked to take the file over, until ${shortDay(asked.expiresAt)}` : `Accepted. Theirs on ${shortDayTime(asked.due)}`}</small>}
                  </span>
                  {asked && state.isOwner && (
                    <button type="button" className={sharingSecondary} disabled={busy} onClick={() => takeBack(asked.id, name)}>
                      Take back
                    </button>
                  )}
                  {state.isOwner && role !== "owner" ? (
                    <MenuButton
                      id={`role:${id}`}
                      open={menu}
                      setOpen={setMenu}
                      name={`${name}'s role`}
                      label={`${name}'s role: ${ROLE[role]}`}
                      busy={busy}
                      value={role}
                      choices={[
                        { value: "editor", label: "Editor", check: true },
                        { value: "viewer", label: "Viewer", check: true },
                        ...(state.isOwner && state.handOver && !state.handOver.ask ? [{ value: "hand-over" as const, label: "Hand over file…", separator: true, asks: true }] : []),
                        { value: "remove", label: "Remove", danger: true, separator: true },
                      ]}
                      onPick={(v) => (v === "remove" ? remove(id) : v === "hand-over" ? setHanding(id) : setRole(id, v))}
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
                const name = i.typed ? `@${i.typed}` : id;
                return (
                  <li key={id} data-invited={id}>
                    <Avatar label={name} text={initials(name)} />
                    <span className={sharingWho}>
                      <span className={sharingName} translate="no">{name}</span>
                      <small>
                        {i.typed ? "" : "Alto ID · "}Invited (pending) as {ROLE[i.role]} · until {shortDay(i.expiresAt)}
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
          {!state.isOwner && state.declined && (
            <div className={sharingLeave}>
              <p className={sharingQuiet}>You declined to take this file over.</p>
              <button
                type="button"
                className={sharingSecondary}
                disabled={busy}
                onClick={() =>
                  void run({
                    make: () => wouldTakeOver({ app: app.bundleId, file: liveWorker }),
                    done: (now) => !now.declined,
                    said: () => `${nameOf(state.owner)} knows, and can ask you again.`,
                  })
                }
              >
                I'd take it after all
              </button>
            </div>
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
      {state && !state.agents && <p className={sharingQuiet}>The agents let into this file couldn't be read. Close this and open it again to see them.</p>}
      {state?.agents && state.agents.length > 0 && (
        <section className={sharingSection} aria-labelledby="sharing-agents-title">
          <h3 id="sharing-agents-title">Connected agents</h3>
          <ul className={`${sharingPeople} sharing-agents`} aria-label="Connected agents">
            {state.agents.map((a) => (
              <li key={a.id} data-agent={a.id}>
                <Avatar label={a.name} text={initials(a.name)} />
                <span className={sharingWho}>
                  <span className={sharingName} translate="no">{a.name}</span>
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
          <div className="flex items-center justify-between gap-x-3 flex-wrap">
            <h3 id="sharing-link-title">Link access</h3>
            {!here && (
              <a className="inline-flex min-h-6 items-center text-ui text-muted-foreground underline-offset-2 hover:text-foreground" href="/docs/sharing#stop-sharing" target="_blank" rel="noopener">
                Who keeps access?
              </a>
            )}
          </div>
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
                busy={busy}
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
                Copy invite link
              </button>
            )}
          </div>
          {manual && <input className="sharing-manual w-full h-7.5 rounded-sm [&.sharing-manual]:[input&]:text-caption [&.sharing-manual]:[input&]:text-muted-foreground" readOnly value={manual} aria-label="Link" autoFocus onFocus={(e) => e.currentTarget.select()} />}
        </section>
      )}
      <form method="dialog" className={`${dialogActions} sharing-foot [&.sharing-foot]:m-0`}>
        <p className={sharingStatus} role="status">
          {note || (busy && !error && "Saving…")}
        </p>
        {error && (
          <p className={`${sharingStatus} [&.error]:text-danger error [.home-invited_&]:basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui`} role="alert">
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
      {handing && (
        <HandOverDialog
          file={{ app: app.bundleId, file: liveWorker, title: title || "this file" }}
          to={handing}
          onClose={() => setHanding(undefined)}
          onAsked={() => void asked(nameOf(handing))}
        />
      )}
      {leaving && (
        <ConfirmDialog
          {...leaveAsk(title)}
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
  /** It opens a question first, so it can be picked while a change is on its way too. */
  asks?: boolean;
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
  busy,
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
  /** A change is on its way: another picked now would be lost (`run`). */
  busy?: boolean;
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
                danger={c.danger && !busy}
                disabled={busy && !c.asks}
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
