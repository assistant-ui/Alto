// The person's assistant (lib/assistant.ts) in the shell: Alto's head, which names the app, and under it the app's home
// file, run as its tab runs it. It stands where Alto's own chat does, over the pane `slot` (a floating panel or the
// sidebar, Sidebar.tsx), but isn't in it: a frame that moves in the page loads again, so this layer stays put, follows
// the slot as it moves and sizes, and is hidden with its frame running while there is none.
// The head is the shell's, above the frame and never under it: the app can't draw there or cover it. Its second line says
// what the app sees of what is in front (the glance, lib/assistant.ts), always, so no page can pass one of its own for it,
// and has the one press that lets the assistant's agent into the file in front.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AgentDots } from "./AgentDots";
import { AltoFace } from "./AltoFace";
import { AppIcon } from "./AppIcon";
import { ghostButton, IconButton } from "./Button";
import { Menu, MenuItem } from "./Menu";
import { PageSkeleton } from "./SkeletonReveal";
import { Tooltip } from "./Tooltip";
import { useArmed } from "./useArmed";
import { appLoading, appMessage, panelTitle } from "./looks";
import { addChat, front as newFront, useGlance, type Assistant, type Glance } from "../lib/assistant";
import { useAccount } from "../lib/cloud";
import type { AppAgentSession } from "../lib/agent-start";
import { addToSession, inCloud, useFileAgents, useTabFile, type TabFile } from "../lib/file-agents";
import { appManifest } from "../lib/hosted";
import { focusFrame, letGo, opening } from "../lib/frame-focus";
import { requestPermission } from "../lib/permissions";
import { showAssistant } from "../lib/sandbox";
import { signIn } from "../lib/sign-in";
import { useTabInfo } from "../lib/tabs";

/** Keeps `layer` over `slot`, inside its border, until the returned function is called. */
function follow(slot: HTMLElement, layer: HTMLElement): () => void {
  const place = () => {
    const at = slot.getBoundingClientRect();
    const from = layer.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    Object.assign(layer.style, { left: `${at.left - from.left + slot.clientLeft}px`, top: `${at.top - from.top + slot.clientTop}px`, width: `${slot.clientWidth}px`, height: `${slot.clientHeight}px` });
  };
  place();
  // The slot's own changes (the sidebar opening, a drag of its edge), and the window's, which move it without them.
  const sizes = new ResizeObserver(place);
  sizes.observe(slot);
  sizes.observe(document.documentElement);
  slot.addEventListener("animationend", place);
  return () => {
    sizes.disconnect();
    slot.removeEventListener("animationend", place);
  };
}

/** Whether the file's app has tools for agents (alto.mcp): any other can't be opened in a session. */
function servesAgents(file: TabFile): boolean {
  try {
    return appManifest(file.app).mcp === true;
  } catch {
    return false;
  }
}

/** The line under the head: what the app is told, in the same words' order. `inside`: its agent has the file open. */
function Sees({ glance: { context, selection }, inside }: { glance: Glance; inside: boolean }) {
  return (
    <span className="assistant-sees flex-1 min-w-0 flex gap-1 whitespace-nowrap">
      <span className="flex-none">{inside ? "In" : "Sees"}</span>
      {context ? (
        <>
          <bdi className="min-w-0 overflow-hidden text-ellipsis text-ink">{context.file?.name ?? context.app.name}</bdi>
          {/* What the app in front calls it: its words, so they end before Alto's do. */}
          {selection && (
            <>
              <span className="flex-none">{inside ? "· sees" : "·"}</span>
              <bdi className="flex-none max-w-[45%] overflow-hidden text-ellipsis text-ink">{selection.label}</bdi>
            </>
          )}
        </>
      ) : (
        <span>nothing in front</span>
      )}
    </span>
  );
}

/**
 * Lets the assistant's agent into the file in front: it opens in `sessions`, the person's agent sessions that have the
 * assistant's own file open, as the tab menu's Add agent does (one session at a press, several in a menu to pick from).
 * It waits a moment as another file comes in front (useArmed, and the caller's key): a press meant for the one before
 * never lets it into this one.
 */
function LetIn({ file, name, app, sessions }: { file: TabFile; name: string; app: string; sessions: AppAgentSession[] }) {
  const armed = useArmed();
  const trigger = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const add = (s: AppAgentSession) => {
    setBusy(true);
    void addToSession(file, s.id)
      .catch((e: unknown) => window.alert(`Couldn't add ${s.name}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setBusy(false));
  };
  const press = () => (sessions.length === 1 ? add(sessions[0]!) : setPicking(!picking));
  return (
    <>
      <Tooltip
        side="bottom"
        trigger={
          <button ref={trigger} type="button" className={`${ghostButton} flex-none h-7! text-ink! aria-disabled:opacity-60`} aria-disabled={!armed || busy} aria-busy={busy || undefined} {...(sessions.length > 1 && { "aria-haspopup": "menu", "aria-expanded": picking })} onClick={() => armed && !busy && press()}>
            Let in
          </button>
        }
      >
        Let {app}'s agent use {name}
      </Tooltip>
      {picking && (
        <Menu label={`Let into ${name}`} anchor={trigger.current} align="end" onClose={() => setPicking(false)}>
          {sessions.map((s) => (
            <MenuItem key={s.id} media={<AgentDots />} description={s.provider && s.host ? `${s.provider} on ${s.host}` : undefined} onClick={() => add(s)}>
              {s.name}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

/** Lets the assistant change the draft in front, which it didn't make (alto.drafts). As LetIn, it waits a moment for each draft. */
function LetInDraft({ id, name, app, did }: { id: string; name: string; app: string; did: string }) {
  const armed = useArmed();
  const allow = () => void import("../lib/dev-apps").then((m) => m.letIntoDraft(id, did)).catch((e: unknown) => window.alert(`Couldn't let ${app} in: ${e instanceof Error ? e.message : String(e)}`));
  return (
    <Tooltip
      side="bottom"
      trigger={
        <button type="button" className={`${ghostButton} flex-none h-7! text-ink! aria-disabled:opacity-60`} aria-disabled={!armed} onClick={() => armed && allow()}>
          Let in
        </button>
      }
    >
      {app} can then change {name}'s code, and with it reach what {name} keeps. {name} asks you again for AI and anything else you allowed it.
    </Tooltip>
  );
}

/** `tab`: the one in front. */
export default function AssistantPanel({ assistant, tab, slot, open, byPress, docked, onClose, onDock }: { assistant: Assistant; tab: string | undefined; slot: HTMLElement | null; open: boolean; /** The person opened it: it takes the keyboard. */ byPress: RefObject<boolean>; docked: boolean; onClose: () => void; onDock?: () => void }) {
  const { name, app } = assistant;
  // Its conversations are in the account, so with nobody signed in there is only the way to sign in.
  const signedOut = useAccount().status === "signed-out";
  const layer = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);
  // Told before the next paint: nothing once the panel closes.
  const glance = useGlance(tab, assistant);
  const { context } = glance;
  const [front] = useState(newFront);
  useLayoutEffect(() => front.set(open ? glance : null), [front, open, glance]);
  // The assistant's own file, once it is open, and the sessions with it open: its agents. The file in front, where a
  // session can have it (the Alto cloud's alone, of an app with tools for agents), and which of them do.
  const [homeId, setHomeId] = useState("");
  const home = useTabFile(homeId);
  const shown = useTabFile(tab ?? "");
  const draft = useTabInfo(tab ?? "")?.draft;
  const takesAgents = useMemo(() => !!shown && servesAgents(shown), [shown]);
  const file = open && takesAgents && inCloud(shown) && shown.lw !== home?.lw ? shown : null;
  const agents = useFileAgents(file ? home : null)?.attached ?? [];
  const there = useFileAgents(agents.length ? file : null)?.attached ?? [];
  const inside = agents.some((s) => there.some((t) => t.id === s.id));
  /** Closes the panel while it is open. */
  const close = useRef(() => {});
  close.current = () => open && onClose();

  useLayoutEffect(() => (slot && layer.current ? follow(slot, layer.current) : undefined), [slot]);

  // Chat isn't here yet: opening it adds it, and it is the assistant's app then. Removed while it is open, it closes: only
  // the next open adds it again.
  const had = useRef(false);
  useEffect(() => {
    const removed = !app && had.current;
    had.current = !!app;
    if (app || !open || signedOut) return;
    if (removed) return onClose();
    let gone = false;
    setError(undefined);
    addChat().catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)));
    return () => void (gone = true);
  }, [app, open, signedOut, turn]);
  useEffect(() => {
    if (!app || signedOut) return;
    let ended = false;
    let stop = () => {};
    const fail = (why: string) => !ended && setError(why);
    setLoaded(false);
    setError(undefined);
    void showAssistant(box.current!, app.id, front, { loaded: (on) => !ended && setLoaded(on), fail, file: (id) => !ended && setHomeId(id), key: () => close.current() }).then(
      (end) => (ended ? end() : void (stop = end)),
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      ended = true;
      stop();
    };
  }, [app?.id, signedOut, front, turn]);

  // Asked as a tab's app is, as it comes into view (AppView.tsx).
  useEffect(() => {
    if (open && app?.apis?.includes("notifications")) void requestPermission(app, "notifications");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, app?.id]);

  // Open, it has the keyboard; closed, what had it before does: never the frame that is away, or it would hear what is typed.
  const before = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (open) return void (before.current ??= document.activeElement);
    const had = before.current;
    before.current = null;
    if (!layer.current?.contains(document.activeElement)) return;
    letGo();
    // Not where the person has gone on from: an app behind another page would hear what they type.
    if (!(had instanceof HTMLElement) || !had.isConnected || had.closest("[inert]") || had.checkVisibility?.({ visibilityProperty: true }) === false) return;
    if (had instanceof HTMLIFrameElement) focusFrame(had);
    else had.focus({ preventScroll: true });
  }, [open]);
  // Shown only once its slot is there, a render after it opens.
  const shows = open && !!slot;
  useEffect(() => {
    if (!shows || !byPress.current) return;
    opening();
    layer.current?.focus({ preventScroll: true });
  }, [shows, byPress]);
  useEffect(() => {
    const frame = box.current?.querySelector("iframe");
    if (shows && loaded && frame && byPress.current) focusFrame(frame);
  }, [shows, loaded, byPress]);

  return (
    <div
      ref={layer}
      // Over the floating panel, or the sidebar's pane and under the handle that sizes it, whose drag it leaves alone. Solid,
      // not the chat's glass: what an app draws under the panel must not show in Alto's own lines.
      className={`assistant-panel outline-none absolute flex flex-col overflow-hidden bg-background text-ink text-body leading-body [.panels-split:has([data-separator='active'])~&]:pointer-events-none ${shows ? "" : "invisible pointer-events-none"} ${docked ? "z-1" : "z-30 rounded-[calc(var(--radius-xl)_-_1px)]"}`}
      role="group"
      aria-label={name}
      tabIndex={-1}
      inert={!open}
      onKeyDown={(e) => {
        if (docked || e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
    >
      {/* The line is inside the head's height, as in Alto's header beside it, so the two meet. */}
      <div className={`assistant-head flex-none flex items-center gap-2 pl-3 [--icon:20px] [box-shadow:inset_0_-1px_var(--border)] ${docked ? "h-[var(--header-h)] pt-[var(--safe-top)] pr-[max(8px,var(--safe-right))]" : "h-12 pr-2"}`}>
        {assistant.own ? <AltoFace size={20} /> : app && <AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
        <span className={`${panelTitle} px-0! flex-1`}>{name}</span>
        {onDock && <IconButton icon="sidebar-right" label="Open in side panel" tip="Open in side panel" size="sm" onClick={onDock} />}
        <IconButton icon={docked ? "sidebar-right" : "cancel-01"} label={`Close ${name}`} tip="Close" size="sm" onClick={onClose} />
      </div>
      <div className="assistant-line flex-none flex items-center gap-2 h-8 pl-3 pr-2 text-ui text-muted-foreground">
        <Sees glance={glance} inside={inside || !!context?.draft} />
        {file && context && agents.length > 0 && !inside && <LetIn key={file.lw} file={file} name={context.file?.name ?? context.app.name} app={name} sessions={agents} />}
        {draft && context && !context.draft && app?.apis?.includes("drafts") && <LetInDraft key={draft.id} id={draft.id} name={context.app.name} app={name} did={app.bundleId} />}
      </div>
      {/* The app's page: a box of its own, which clips all the frame shows, the pages of other apps it embeds too. */}
      <div className="assistant-page relative flex-1 min-h-0 overflow-hidden border-t border-t-line bg-background">
        <div ref={box} className={`absolute inset-0 [&>iframe]:block [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:[border:none] [&>iframe]:[color-scheme:light_dark] ${loaded && !error ? "" : "invisible"}`} />
        {signedOut ? (
          <div className={appMessage}>
            <p>Sign in to talk to {assistant.own ? "Alto" : name}. Your conversations are kept in your account.</p>
            {assistant.own && open && <EarlierChats />}
            <button type="button" className={ghostButton} onClick={() => signIn()}>
              Sign in
            </button>
          </div>
        ) : error ? (
          <div className={appMessage} role="alert">
            <p>{error}</p>
            <button type="button" className={ghostButton} onClick={() => setTurn((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : (
          !loaded && (
            <div className={`${appMessage} ${appLoading}`} role="status" aria-label={`Opening ${name}`}>
              <PageSkeleton />
            </div>
          )
        )}
      </div>
    </div>
  );
}

/** Signed out, that this browser still has conversations of Alto's earlier chat: Chat, which lists them, opens only signed in. */
function EarlierChats() {
  const [any, setAny] = useState(false);
  useEffect(() => {
    let current = true;
    import("../lib/old-chats").then(({ hasOldChats }) => hasOldChats()).then((has) => current && setAny(has), () => {});
    return () => void (current = false);
  }, []);
  return any && <p>Your earlier conversations are still in this browser. Sign in to move them to your account.</p>;
}
