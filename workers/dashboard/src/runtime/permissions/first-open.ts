// The first open of an app from a link or an address: until the person presses in it, it gets what a web page gets,
// and no more. The one place that says so.
//
// An app whose record a link made (InstalledApp.fromLink "new") runs and shows, on this device, but whatever makes a
// file, runs its server with its network, puts a question to the person or shows another app inside it waits, silently,
// for their first press in its frame (sandbox.ts launch, runtime/backend/port.ts serveBackend). Only for a file does Alto say so over
// the page, with a button, as most pages are blank until they have one. The press is kept on the record
// ("pressed"), so it is asked of nobody again. An app the person added themselves (the App Store, an install question,
// their own files, a build made here) has no mark, and waits for nothing. One a link or another app brought is only opened
// until they add it (brought.ts).
//
// Who the person is waits for more than a press: their name, picture and handle reach an app's backend only after
// their yes for that app, which the cloud keeps (workers/cloud/identity/accounts/people.ts). Adding the app is one, told from here
// (runtime/backend/cloud.ts tellAgreed).
import { noteAppAdded } from "../../apps/catalog/added-apps";
import { getApp, onAppsChanged, updateApp } from "../../apps/records/store";
import { showOnHome } from "../../shell/home/actions";
import type { InstalledApp } from "../../apps/records/model";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { mayListFiles } from "../../apps/catalog/public-apps";
import { sdkRequest } from "../sandbox/messages/sdk-requests";

export const unpressed = (app: Pick<InstalledApp, "fromLink"> | undefined): boolean => app?.fromLink === "new";

/** The person adds the app themselves, whatever brought it here first: no mark, as for any app they add, and it is on Home, also one removed before, and in the sidebar's Apps. */
export async function addedByPerson(appId: string): Promise<void> {
  if ((await getApp(appId))?.brought) await showOnHome([appId]);
  await updateApp(appId, { fromLink: undefined, brought: undefined }, { notify: true, when: (app) => !!(app.fromLink || app.brought) });
  noteAppAdded(appId);
}

/** The person pressed in Alto for the app: opened it from Alto's own pages, joined one of its files or accepted an invite to one. As good as a press in it, and told to a file of it that waits (firstPress). */
export const pressedInAlto = (appId: string): Promise<void> => updateApp(appId, { fromLink: "pressed" }, { when: unpressed, notify: true });

/** When the person last clicked or typed in the shell's own page: that press is the shell's, though the browser counts it for every frame. */
let shellInput = -Infinity;
if (typeof window !== "undefined") {
  const heard = () => (shellInput = performance.now());
  for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) window.addEventListener(type, heard, { capture: true, passive: true });
}
/** How long a browser counts a press at most (transient activation), and a little more. */
const ACTIVATION_MS = 5_500;
const LOOK_MS = 150;

/** The frames of the page the person can see. */
const shown = () =>
  [...document.querySelectorAll("iframe")].filter((f) => f.offsetWidth > 0 && f.offsetHeight > 0 && !f.closest("[inert]") && f.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) !== false);
/** Whether `iframe` is the one of them, so a press in a frame was in it. */
const alone = (iframe: HTMLIFrameElement) => shown().every((f) => f === iframe);

/**
 * Whether the person's last press was in `iframe`: the page has transient activation, no press of the shell's own can
 * be what gave it, and the frame has the focus. A frame can take the focus by itself, never the activation. On a touch
 * screen Safari gives a tapped frame no focus: with none in any frame, the press was in the only one there is to see.
 */
export function pressedIn(iframe: HTMLIFrameElement): boolean {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return (activation?.isActive ?? true) && performance.now() - shellInput > ACTIVATION_MS && (document.activeElement === iframe || (document.activeElement?.tagName !== "IFRAME" && alone(iframe)));
}

/** How long ago a frame's page may have told of a press for it to count as the one that counts now (FramePresses.mayBePressed). */
const TOLD_MS = 1500;

/** Whether this browser says of a message whether the person just pressed in the frame it is from. */
export const TELLS_PRESS = typeof MessageEvent !== "undefined" && "userActivation" in MessageEvent.prototype;
const activeAtSend = (event: MessageEvent & { userActivation?: { isActive: boolean } | null }) => event.userActivation?.isActive === true;

/** The latest press or key a frame reported, and the last one in any other frame. */
let frameInput: { frame: WeakRef<HTMLIFrameElement>; at: number; elsewhere: number } | undefined;

/** A shown file takes the keyboard on a pointer press. Where the browser counts it for the whole page,
 * no recent press in Alto or another frame may still count. */
export function pressedForKeyboard(iframe: HTMLIFrameElement, event: MessageEvent<{ type: string; key?: boolean }>): boolean {
  if (event.data.type !== "alto:pressed" || event.data.key || document.activeElement !== iframe) return false;
  if (TELLS_PRESS) return activeAtSend(event);
  const elsewhere = frameInput?.frame.deref() === iframe ? frameInput.elsewhere : frameInput?.at ?? -Infinity;
  // A frame tells of its keys once a second at most, so its last one may be a second later than told.
  return performance.now() - elsewhere > ACTIVATION_MS + 1000 && pressedIn(iframe);
}

/** Longer than one press keeps a frame active in any browser: active for longer, the person pressed again. */
const ONE_PRESS_MS = 6000;

/** One press of the person's in an app's own frame. Two within ONE_PRESS_MS are one: a browser only says that there was one lately. */
export class Press {
  readonly began: number;
  /** When it still counted, last. */
  last: number;
  #spent = false;
  constructor(now: number) {
    this.began = this.last = now;
  }
  /**
   * Uses it up to open one app: true once, however many asked on it and however long that took. Signing counts by itself
   * (sign-words.ts): the same press may do both, as a Send that opens something does.
   */
  spend(): boolean {
    return !this.#spent && (this.#spent = true);
  }
}

/**
 * A press that begins the assistant's turn in a file (agents/assistant/offers.ts), where the browser doesn't say which frame
 * was pressed and the panel stands beside an app, so that no frame is the only one in sight. Looser than a Press: the
 * browser's word is for the whole page, so a press in the app beside it counts as well. That is no way in for that app,
 * which can't begin a turn: only the assistant's own page does, as the person sends it a message. It is a kind of its own,
 * so that nothing else takes it for a press: no signing, no opening of an app.
 */
export class TurnPress {
  readonly began: number;
  last: number;
  constructor(now: number) {
    this.began = this.last = now;
  }
}

const begun = new WeakSet<Press | TurnPress>();
/**
 * Takes a press for one turn of the assistant's: true if one of `known` still counts (`ms` since it last did) and has begun
 * none. With it goes every other kind the same press is known as, so that one press begins one turn.
 */
export function takeForTurn(known: readonly (Press | TurnPress | undefined)[], ms: number): boolean {
  const press = known.find((p) => p && !begun.has(p) && performance.now() - p.last <= ms);
  if (!press) return false;
  for (const p of known) if (p && Math.abs(p.began - press.began) <= ONE_PRESS_MS) begun.add(p);
  return true;
}

/** The person's presses in one app's frame, from when it opened (framePresses). */
export interface FramePresses {
  /** Told of each message from the frame. */
  hear(event: MessageEvent): void;
  /** Once a press made just now would be known: at once where the browser says so itself. */
  settled(): Promise<void>;
  /** The press that still counts, to keep while what it asked for is made ready: none, there was none. */
  now(): Press | undefined;
  /** The last one, however long ago. */
  latest(): Press | undefined;
  /**
   * Whether the frame, whose page told of a press a moment ago (alto:pressed), may well have had it. A screen's answer needs
   * focus and a report since the last press in Alto. Otherwise a press must count now and none may have been in Alto.
   * For where pressedIn can't tell: on a touch screen Safari gives a tapped frame no focus, and with another
   * app in sight nothing else says which it was. The frame's page can make it up, so only a question may follow, for
   * one of Alto's own apps the assistant's panel, open or closed (sandbox.ts frameOffers), or for Alto's own assistant the turn it begins (forTurn).
   */
  mayBePressed(forWhat?: "screen-answer"): boolean;
  /**
   * For the assistant's `begin` alone, called as that message arrives: the press it may come from, where the browser doesn't
   * tell (TurnPress). None where it does: there only a Press counts.
   */
  forTurn(): Promise<TurnPress | undefined>;
  /**
   * Whether one counts at this very moment, as far as that can be told at once, for what can't wait for settled(): a web
   * link. Never for signing, opening an app or telling one of a press: where the browser doesn't say, a press in Alto's bar
   * a moment before, which Alto's own listener hasn't heard yet, passes as the app's.
   */
  here(): boolean;
  /** The next one. Rejects with `signal`'s reason. */
  next(signal: AbortSignal): Promise<Press>;
  stop(): void;
}

/**
 * The one place that says whether the person pressed in this very app, for what follows without another question. The
 * page's activation and the focus don't tell: a press in Alto (the one that opened the app) or in another app counts for
 * the whole page, and a frame can take the focus itself. So a press is known by the browser's own word: Alto's script in
 * the app's page posts alto:pressed with includeUserActivation on each press (workers/sandbox/src/inject.ts), and the
 * browser says of any message sent that way whether the person just pressed in the frame it is from. The page can repeat
 * it, never make it up. A message that itself needs a press (alto:save-key) is sent that way too: a check here can only be as
 * strict as what the page's script tells, and an older script may still run once after a release. Windows of one app count as one, and a press in an app that a page has inside itself
 * (@alto-os/shell) counts for that page too; one Alto shows over it (embeds.ts) is a frame beside it, and doesn't.
 *
 * Where the browser says nothing of the kind (Safari, Firefox), what Alto's page knows itself does (Watch below): alto:pressed
 * then only says when to look.
 */
export function framePresses(iframe: HTMLIFrameElement): FramePresses {
  let press: Press | undefined;
  const waiting = new Set<(press: Press) => void>();
  /** `at`: when it was seen to count. */
  const pressed = (at = performance.now()) => {
    if (press && at - press.began <= ONE_PRESS_MS) return void (press.last = Math.max(press.last, at));
    press = new Press(at);
    for (const tell of [...waiting]) tell(press);
  };
  const now = () => (press && performance.now() - press.last <= ACTIVATION_MS ? press : undefined);
  const stop = TELLS_PRESS ? undefined : watch(iframe, pressed);
  /** When the frame's page last told of a press (alto:pressed). */
  let told = -Infinity;
  const mayBePressed = (forWhat?: "screen-answer") => {
    const at = performance.now();
    if (!activation?.isActive || at - told > TOLD_MS) return false;
    // A frame can fake this while the unlock press counts, acceptable only for answer content awaiting the person's Send.
    if (forWhat === "screen-answer" && import.meta.env.VITE_APP_SCREENS === "1") return document.activeElement === iframe && told > shellInput;
    return at - shellInput > ACTIVATION_MS;
  };
  let turnPress: TurnPress | undefined;
  return {
    // The word is from when the message was sent, and a page can hold its own up by flooding the shell: heard after the
    // press ran out, it would count as another. A press in the frame counts for this page too, and as long.
    hear: (event) => {
      const tells = (event.data as { type?: unknown } | null)?.type === "alto:pressed";
      if (tells) told = performance.now();
      if (!TELLS_PRESS) {
        if (!tells) return;
        if (frameInput?.frame.deref() === iframe) frameInput.at = told;
        else frameInput = { frame: new WeakRef(iframe), at: told, elsewhere: frameInput?.at ?? -Infinity };
        return pressTold();
      }
      if (activation?.isActive && activeAtSend(event)) pressed();
    },
    settled: () => new Promise((resolve) => (TELLS_PRESS ? resolve() : void setTimeout(resolve, SOON_MS + LOOK_MS + 50))),
    now,
    latest: () => press,
    mayBePressed,
    forTurn: () => {
      if (TELLS_PRESS) return Promise.resolve(undefined);
      // All of it is read now, as the message arrives: a press counts for the page, none was in Alto's own page while one
      // could still count from it, and it was in this frame as far as that can be told: the frame has the focus, or no frame
      // has it and this one's page just told of a press (on a touch screen Safari gives a tapped frame no focus).
      const at = performance.now();
      const focused = document.activeElement;
      if (!(focused === iframe ? !!activation?.isActive && at - shellInput > ACTIVATION_MS : focused?.tagName !== "IFRAME" && mayBePressed())) return Promise.resolve(undefined);
      const heard = shellInput;
      // Alto's own listener may hear its press a moment after it counts: one heard by then makes this Alto's, and none.
      return new Promise((resolve) =>
        setTimeout(() => {
          if (shellInput !== heard) return resolve(undefined);
          // Two within ONE_PRESS_MS are one, as for a Press: the browser only says that there was one lately.
          if (turnPress && at - turnPress.began <= ONE_PRESS_MS) turnPress.last = Math.max(turnPress.last, at);
          else turnPress = new TurnPress(at);
          resolve(turnPress);
        }, LOOK_MS),
      );
    },
    here: () => {
      if (TELLS_PRESS) return now() !== undefined;
      seeSole();
      return sole === iframe && !!activation?.isActive && none > shellInput;
    },
    next: (signal) =>
      new Promise((resolve, reject) => {
        const end = () => (waiting.delete(tell), signal.removeEventListener("abort", gone));
        const tell = (made: Press) => (end(), resolve(made));
        const gone = () => (end(), reject(signal.reason));
        if (signal.aborted) return reject(signal.reason);
        waiting.add(tell);
        signal.addEventListener("abort", gone);
      }),
    stop: () => stop?.(),
  };
}

// Watch: where the browser doesn't say which frame was pressed, one look for all apps' frames, not one each. A press
// counts for a frame only while it is the one to be seen (`sole`), and only if none was counting at least once since it
// is, and since the last one in Alto (`none`): one made before, in Alto or in a frame gone since, is never its own. In
// doubt there was none. It looks once a second, faster only until that is known again, and not at all while nobody sees
// the page.
const activation = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
const SLOW_LOOK_MS = 1000;
/** A press in a frame may count for this page a moment after the frame told of it. */
const SOON_MS = 100;
const watched = new Map<HTMLIFrameElement, (at: number) => void>();
let sole: HTMLIFrameElement | undefined;
/** When no press was counting, last. */
let none = -Infinity;
let nextLook: ReturnType<typeof setTimeout> | undefined;
let checking = false;
let soon: ReturnType<typeof setTimeout> | undefined;
let toldSince = false;

function watch(iframe: HTMLIFrameElement, pressed: (at: number) => void): () => void {
  if (!activation) return () => {};
  if (!watched.size) document.addEventListener("visibilitychange", look);
  watched.set(iframe, pressed);
  look();
  return () => {
    watched.delete(iframe);
    // A frame that went may have been in front of another, which its press isn't of.
    if (watched.size) return look();
    document.removeEventListener("visibilitychange", look);
    clearTimeout(nextLook);
  };
}

function look(): void {
  clearTimeout(nextLook);
  if (!activation || document.visibilityState !== "visible") return;
  seeSole();
  if (!activation.isActive) none = performance.now();
  if (sole) maybePressed(sole);
  nextLook = setTimeout(look, sole && none <= shellInput ? LOOK_MS : SLOW_LOOK_MS);
}

function seeSole(): void {
  const seen = shown();
  const only = seen.length === 1 ? seen[0] : undefined;
  if (only === sole) return;
  sole = only;
  none = -Infinity;
}

/** A frame's page told of a press. Which frame doesn't matter: whose it is, only `sole` says. */
function pressTold(): void {
  // One that came in front, was pressed and went before the next look isn't the press of the one behind it.
  seeSole();
  if (sole && activation?.isActive) return maybePressed(sole);
  // Not pushed back by the next one, which another app may send all the time: looked again after it.
  if (soon) return void (toldSince = true);
  toldSince = false;
  soon = setTimeout(() => {
    soon = undefined;
    if (sole) maybePressed(sole);
    if (toldSince) pressTold();
  }, SOON_MS);
}

/** A press counts now: `iframe`'s, unless it turns out to be Alto's, whose own listener may hear it a moment after it counts. */
function maybePressed(iframe: HTMLIFrameElement): void {
  if (checking || sole !== iframe || !activation?.isActive || none <= shellInput) return;
  checking = true;
  const heard = shellInput;
  // The press is of now: a page that floods Alto holds the timer up, and one it had used would come back as another.
  const at = performance.now();
  setTimeout(() => {
    checking = false;
    seeSole();
    if (sole === iframe && shellInput === heard) watched.get(iframe)?.(at);
  }, LOOK_MS);
}

/**
 * Settles at the person's first press in the frame of `presses`, which runs `app`, or in the app anywhere else.
 * A shown file has no `presses` here and learns when its app starts elsewhere.
 */
export function firstPress(presses: FramePresses | undefined, app: Pick<InstalledApp, "id">, signal: AbortSignal): Promise<void> {
  const elsewhere = new Promise<void>((resolve) => {
    const look = () =>
      void getApp(app.id).then((now) => {
        if (now && !unpressed(now)) resolve();
      });
    const off = onAppsChanged(look);
    signal.addEventListener("abort", off);
    // Pressed since the caller read the record.
    look();
  });
  if (!presses) return elsewhere;
  // Kept first: what waited reads the record.
  const here = presses.next(signal).then(() => pressedInAlto(app.id).catch(() => {}));
  return Promise.race([here, elsewhere]);
}

/**
 * Whether a page's request waits for the first press. Its build is told at once, but for its server's calls when it
 * lists hosts; where its token comes from too, but for another host than this Alto's, whose token names the person as
 * that host knows them. The list of every file only Alto's own file managers get, and they show nothing without it.
 * `file`: the frame's own, which a request that names none means.
 */
export function waitsForPress(app: Pick<InstalledApp, "network" | "bundleId">, msg: { type: string; to?: unknown }, file: string | undefined): boolean {
  const to = msg.to === undefined ? file : msg.to;
  if (msg.type === "alto:dbat-broker" && (parseLiveWorkerId(to)?.host ?? CLOUD) !== CLOUD) return true;
  if (msg.type === "alto:dbat-build") return msg.to === "server" && !!app.network?.length;
  if (msg.type === "alto:files-all") return !mayListFiles(app.bundleId);
  return !sdkRequest(msg.type)?.beforePress;
}
