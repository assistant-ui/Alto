// The person's assistant (agents/assistant/assistant.ts) in the shell: Alto's head, which names the app, and under it the app's home
// file, run as its tab runs it. It stands over the pane `slot` (a floating panel or the
// sidebar, sidebar.tsx), but isn't in it: a frame that moves in the page loads again, so this layer stays put, follows
// the slot as it moves and sizes, and stays mounted when the slot goes. In WebKit, hiddenApp then stops the loaded frames drawing.
// The head is the shell's, above the frame and never under it: the app can't draw there or cover it. Its second line says
// what the app sees of what is in front (the glance, agents/assistant/assistant.ts), always, so no page can pass one of its own for it,
// and has the one press that lets the assistant's agent into the file in front.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AgentDots } from "../sessions/agent-dots";
import { AltoFace } from "../../components/alto-face";
import { AppIcon } from "../../components/app-icon";
import { Button, ghostButton, IconButton } from "../../components/button";
import { Menu, MenuItem } from "../../components/menu";
import { PageSkeleton } from "../../components/skeleton-reveal";
import { Tooltip } from "../../components/tooltip";
import { useArmed } from "../../components/use-armed";
import { alone, appLoading, appMessage, hiddenApp, panelTitle } from "../../components/looks";
import { PlaceGoneNotice, usePlaceGone } from "../../apps/updates/place-gone-notice";
import { addRoleApp } from "../../apps/catalog/catalog";
import { CHAT_ENTRY } from "../../apps/catalog/public-apps";
import { HistoryButton } from "./history-button";
import { front as newFront, seesAltoPage, useGlance, type Assistant, type Glance } from "./assistant";
import { useAccount } from "../../account/session";
import { readsAgain, type AppAgentSession } from "../sessions/agent-start";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { addToSession, inCloud, useFileAgents, useTabFile, type TabFile } from "../sessions/file-agents";
import { appManifest } from "../../apps/bundles/manifest";
import { focusFrame, letGo, opening } from "../../runtime/sandbox/frame-focus";
import { requestPermission } from "../../runtime/permissions/permissions";
import { showAssistant } from "../../runtime/sandbox/inline-frames";
import { signIn } from "../../account/sign-in/sign-in";
import { useTabInfo } from "../../shell/tabs/tabs";
import { useCloudSignIn } from "../../account/identity/host-accounts";
import { AppName, Name } from "../../components/file-name";

/** Keeps `layer` over `slot`, inside its border, until the returned function is called. */
function follow(slot: HTMLElement, layer: HTMLElement): () => void {
  const place = () => {
    const at = slot.getBoundingClientRect();
    const from = layer.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    Object.assign(layer.style, { left: `${at.left - from.left + slot.clientLeft}px`, top: `${at.top - from.top + slot.clientTop}px`, width: `${slot.clientWidth}px`, height: `${slot.clientHeight}px` });
  };
  // The slot comes in moving (the floating panel rises, the sidebar's slides in from the side): with it, frame by frame.
  let frame = 0;
  const come = () => {
    cancelAnimationFrame(frame);
    place();
    frame = slot.getAnimations().some((a) => a.playState === "running") ? requestAnimationFrame(come) : 0;
  };
  come();
  // It leaves moving too: the sidebar's slides back out.
  slot.addEventListener("transitionrun", come);
  // The slot's own changes (a drag of the sidebar's edge), and the window's, which move it without them.
  const sizes = new ResizeObserver(place);
  sizes.observe(slot);
  sizes.observe(document.documentElement);
  // And where it is put: a panel that opens beside the page moves the floating one over (layout.tsx --beside), at its own size.
  const moves = new MutationObserver(come);
  moves.observe(slot, { attributeFilter: ["style"] });
  return () => {
    moves.disconnect();
    slot.removeEventListener("transitionrun", come);
    sizes.disconnect();
    cancelAnimationFrame(frame);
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
          <bdi className="min-w-0 overflow-hidden text-ellipsis text-ink">{seesAltoPage(context) ? context.app.name : context.file ? <Name>{context.file.name}</Name> : <AppName name={context.app.name} did={context.app.did} />}</bdi>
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
 * assistant's own file open, each as it is for the file in front (useFileAgents), as the tab menu's Add agent does (one
 * session at a press; a menu where there are several, or something to say of the one: readsAgain).
 * It waits a moment as another file comes in front (useArmed, and the caller's key): a press meant for the one before
 * never lets it into this one.
 */
function LetIn({ file, name, app, sessions }: { file: TabFile; name: string; app: string; sessions: AppAgentSession[] }) {
  const armed = useArmed();
  const trigger = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const again = (s: AppAgentSession) => readsAgain(s, shownName(file.app.name, file.app.bundleId));
  const add = (s: AppAgentSession) => {
    setBusy(true);
    void addToSession(file, s.id, again(s))
      .catch((e: unknown) => window.alert(`Couldn't add ${s.name}: ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setBusy(false));
  };
  const picks = sessions.length > 1 || sessions.some(again);
  const press = () => (picks ? setPicking(!picking) : add(sessions[0]!));
  return (
    <>
      <Tooltip
        side="bottom"
        trigger={
          <button ref={trigger} type="button" className={`${ghostButton} flex-none h-7! text-ink! aria-disabled:opacity-60`} aria-disabled={!armed || busy} aria-busy={busy || undefined} {...(picks && { "aria-haspopup": "menu", "aria-expanded": picking })} onClick={() => armed && !busy && press()}>
            Let in
          </button>
        }
      >
        Let {app}'s agent use {name}
      </Tooltip>
      {picking && (
        <Menu label={`Let into ${name}`} anchor={trigger.current} align="end" width={sessions.some(again) ? 300 : undefined} onClose={() => setPicking(false)}>
          {sessions.map((s) => (
            <MenuItem key={s.id} media={<AgentDots />} description={[s.problem ?? (s.provider && s.host && `${s.provider} on ${s.host}`), again(s)].filter(Boolean).join(". ") || undefined} whole={!!s.problem || !!again(s)} onClick={() => add(s)}>
              <Name>{s.name}</Name>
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
  const allow = () => void import("../../developer/dev-apps").then((m) => m.letIntoDraft(id, did)).catch((e: unknown) => window.alert(`Couldn't let ${app} in: ${e instanceof Error ? e.message : String(e)}`));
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

/** `tab`: the one in front. `glass`: what is behind the panel shows through it, blurred; never while an app is under it. */
export default function AssistantPanel({ assistant, glass, tab, slot, open, byPress, docked, onClose, onDock }: { assistant: Assistant; glass: boolean; tab: string | undefined; slot: HTMLElement | null; open: boolean; /** The person opened it: it takes the keyboard. */ byPress: RefObject<boolean>; docked: boolean; onClose: () => void; onDock?: () => void }) {
  const { name, app } = assistant;
  // Its conversations are in the account, so with nobody signed in there is only the way to sign in.
  const signedOut = useAccount().status === "signed-out";
  const { signInLabel } = useCloudSignIn();
  const layer = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);
  const place = usePlaceGone(() => box.current?.querySelector("iframe"), open);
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
  const inFront = useFileAgents(agents.length ? file : null);
  const there = inFront?.attached ?? [];
  const inside = agents.some((s) => there.some((t) => t.id === s.id));
  /** Closes the panel while it is open. */
  const close = useRef(() => {});
  close.current = () => open && onClose();

  // The panel loads as it first opens: closed again by then, its slot has just left the page.
  useLayoutEffect(() => (slot?.isConnected && layer.current ? follow(slot, layer.current) : undefined), [slot]);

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
    addRoleApp(CHAT_ENTRY).catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)));
    return () => void (gone = true);
  }, [app, open, signedOut, turn]);
  useEffect(() => {
    if (!app || signedOut) return;
    let ended = false;
    let stop = () => {};
    const fail = (why: string) => !ended && setError(why);
    setLoaded(false);
    setError(undefined);
    void showAssistant(box.current!, app.id, front, { loaded: (on) => !ended && setLoaded(on), fail, placeGone: (of) => !ended && place.gone(of), file: (id) => !ended && setHomeId(id), key: () => close.current() }).then(
      (end) => (ended ? end() : void (stop = end)),
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      ended = true;
      stop();
    };
  }, [app?.id, signedOut, front, turn]);

  // Asked as a tab's app is, as it comes into view (AppPane).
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
  // Closed, it is seen in the sidebar's card till that has slid away.
  const inCard = docked || (!open && !!slot);
  useEffect(() => {
    if (!shows || !byPress.current) return;
    opening();
    layer.current?.focus({ preventScroll: true });
  }, [shows, byPress]);
  useEffect(() => {
    if (!shows) return place.away();
    const frame = box.current?.querySelector("iframe");
    if (loaded && frame && (byPress.current || place.is())) place.give(() => focusFrame(frame));
  }, [shows, loaded, byPress]);

  return (
    <div
      ref={layer}
      // Over the floating panel, or the sidebar's card (under-panel.tsx UnderPanel), with its corners and on its ground: clear, so the pane's own glass
      // shows, or solid. Over an open app it is always solid: what an app draws under the panel must not show in Alto's own lines.
      className={`assistant-panel outline-none absolute flex flex-col overflow-hidden ${glass ? "" : "bg-background"} text-ink text-body leading-body ${slot ? "" : hiddenApp} ${shows ? "" : "pointer-events-none"} ${inCard ? "z-5 rounded-[16px] [--bg:var(--kit-surface)]" : "z-30 rounded-[calc(var(--radius-xl)_-_1px)]"}`}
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
      <div className="assistant-head flex-none flex items-center gap-2 h-12 pl-3 pr-2 [--icon:20px] [box-shadow:inset_0_-1px_var(--border)]">
        {assistant.own ? <AltoFace size={20} /> : app && <AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
        <span className={`${panelTitle} px-0! flex-1`}><Name>{name}</Name></span>
        <HistoryButton
          history={front.history}
          onPick={() => {
            const frame = box.current?.querySelector("iframe");
            if (frame) focusFrame(frame);
          }}
          onLeave={() => !docked && onClose()}
        />
        {onDock && <IconButton icon="sidebar-right" label="Open in side panel" tip="Open in side panel" size="sm" onClick={onDock} />}
        <IconButton icon={docked ? "sidebar-right" : "cancel-01"} label={`Close ${name}`} tip="Close" size="sm" onClick={onClose} />
      </div>
      <div className="assistant-line flex-none flex items-center gap-2 h-8 pl-3 pr-2 text-ui text-muted-foreground">
        <Sees glance={glance} inside={inside || !!context?.draft} />
        {file && context && agents.length > 0 && !inside && <LetIn key={file.lw} file={file} name={context.file?.name ?? context.app.name} app={name} sessions={inFront?.others.filter((s) => agents.some((a) => a.id === s.id)) ?? []} />}
        {draft && context && !context.draft && app?.apis?.includes("drafts") && <LetInDraft key={draft.id} id={draft.id} name={context.app.name} app={name} did={app.bundleId} />}
      </div>
      {/* The app's page: a box of its own, which clips all the frame shows, the pages of other apps it embeds too. */}
      <div className="assistant-page relative flex-1 min-h-0 overflow-hidden border-t border-t-line">
        <div ref={box} className={`absolute inset-0 [&>iframe]:block [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:[border:none] [&>iframe]:[color-scheme:light_dark] ${loaded && !error ? "loaded" : "invisible"}`} />
        {place.name && loaded && !error && <PlaceGoneNotice name={place.name} onClose={place.back} />}
        {signedOut ? (
          <div className={`${alone} h-full text-balance`}>
            <p>{signInLabel} to talk to {assistant.own ? "Alto" : name}. Your conversations are kept in your account.</p>
            {assistant.own && open && <EarlierChats />}
            <Button onClick={() => signIn()}>{signInLabel}</Button>
          </div>
        ) : error ? (
          <div className={`${alone} h-full text-balance`} role="alert">
            <p className="wrap-anywhere">{error}</p>
            <Button outlined onClick={() => setTurn((n) => n + 1)}>
              Try again
            </Button>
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

/** Signed out, that this browser still has conversations of Alto's earlier chat, while it isn't known whose: Chat, which asks, opens only signed in. */
function EarlierChats() {
  const { signInLabel } = useCloudSignIn();
  const [any, setAny] = useState<Awaited<ReturnType<typeof import("../../lib/old-chats").hasOldChats>>>();
  useEffect(() => {
    let current = true;
    import("../../lib/old-chats").then(({ hasOldChats }) => hasOldChats()).then((has) => current && setAny(has), () => {});
    return () => void (current = false);
  }, []);
  if (any === "some") return <p>This browser keeps conversations from Alto's earlier chat for the account that used it.</p>;
  return any && <p>This browser still has conversations from Alto's earlier chat. {signInLabel} to move them to your account, if they are yours.</p>;
}
