// The person's assistant: the app that holds the "assistant" role (roles.ts), picked in Settings under Roles. Alto opens
// it in a panel beside what is open (components/Sidebar.tsx): from the dock's end, the top bar and a key. With none picked,
// signed out, or where the app isn't on this device, it is Chat, which comes with Alto (public-apps.ts CHAT_ENTRY). While
// that is switched off, Alto's own chat in the shell is there instead, and nothing else differs.
import { useMemo, useSyncExternalStore } from "react";
import { copyOf } from "../../app-moves";
import { getApp, listApps, onAppsChanged, type AppSummary, type InstalledApp } from "./apps";
import { catalogEntry, storeApp } from "./catalog";
import { loadAccount, onAccount } from "./cloud";
import { appNamed, committedMoves } from "./did-moves";
import { mayChange } from "./draft-changers";
import type { EmbeddedSelection } from "./embeds";
import { ROLES, canHoldRole } from "./roles";
import { CHAT_ENTRY } from "./public-apps";
import { loadRoles, onRolesChanged, setRoleHolder } from "./roles-account";
import { plainName, shownName } from "./shown-name";
import { useTabInfo, useTabSelection } from "./tabs";

/** What the role is called inside a sentence ("your assistant"). */
export const ROLE_WORD = ROLES.assistant.title.toLowerCase();

/** The event that opens the panel, or closes it (components/Sidebar.tsx). */
export const TOGGLE_CHAT = "alto:toggle-chat";
/** Opens the assistant's panel, or Alto's chat, or closes it, from anywhere in the shell: the dock's end, the top bar, the key. No message from an app does but the key's (sandbox.ts alto:assistant-key). */
export const toggleChat = () => void window.dispatchEvent(new Event(TOGGLE_CHAT));

/** ⌘. or Ctrl+., the assistant's key. Shift may be down: some keyboards have the period there. */
export const isAssistantKey = (e: KeyboardEvent) => e.key === "." && (e.metaKey || e.ctrlKey) && !e.altKey;

/** The person's assistant, as the shell shows it. */
export interface Assistant {
  /** Its app's DID, and the app itself: none for Chat where it isn't here yet (addChat). */
  did: string;
  app?: AppSummary;
  /** Its name, as Alto's own lines say it. */
  name: string;
  /** Chat, for a person who picked none: it has Alto's face and is asked by Alto's name. */
  chat?: true;
}

/** Who is signed in, null for no one; the holder's DID as their account has it, null for none; the apps here. Undefined: not read yet. */
let user: string | null | undefined;
let holder: string | null | undefined;
let apps: AppSummary[] | undefined;
/** The committed moves, read only for a holder no app here is named by. */
let moves: Awaited<ReturnType<typeof committedMoves>> | undefined;
let current: Assistant | null | undefined;
const listeners = new Set<() => void>();

/** Who it is now: undefined until the account and the apps say, null for Alto's own chat in the shell. */
function who(): Assistant | null | undefined {
  if (holder === undefined || ((holder || CHAT_ENTRY) && !apps)) return undefined;
  // The account has the DID the app was picked under, here or on another device.
  const picked = holder ? appNamed(apps!.filter((a) => canHoldRole("assistant", a)), holder, moves) : undefined;
  if (picked) return { did: picked.bundleId, app: picked, name: shownName(picked.name, picked.bundleId) };
  if (!CHAT_ENTRY) return null;
  const app = copyOf(apps!, CHAT_ENTRY.id);
  return { did: app?.bundleId ?? CHAT_ENTRY.id, app, name: CHAT_ENTRY.name, chat: true };
}

function settle() {
  const next = who();
  if (next === current || (next && current && next.did === current.did && next.app === current.app && next.chat === current.chat)) return;
  current = next;
  for (const fn of listeners) fn();
}

/** Adds Chat, where a press opens it and it isn't here: the person's own from then on. */
export async function addChat(): Promise<AppSummary> {
  const app = await storeApp(catalogEntry(CHAT_ENTRY!)!);
  return (await getApp(app.id))!;
}

const readApps = () =>
  void listApps().then((list) => {
    apps = list;
    settle();
  });

/** Reads the holder; `again` from the account, not as this page read it before. A read that fails keeps what was read, or is none. */
async function readHolder(again = false): Promise<void> {
  const account = await loadAccount();
  if (!(account.status === "unavailable" && account.unreachable)) {
    const now = account.status === "signed-in" ? account.user.id : null;
    if (now !== user) {
      // Someone else's roles were read before.
      again ||= user !== undefined;
      user = now;
      holder = now ? undefined : null;
      settle();
    }
    if (!now) return;
  }
  const asked = user;
  const roles = await loadRoles(again);
  if (asked !== user) return;
  holder = roles ? (roles.holders.assistant ?? null) : (holder ?? null);
  settle();
  // It may be an app here that hasn't followed its move yet, picked on a device where it has.
  if (holder && !appNamed(apps ?? (await listApps()), holder, moves)) {
    moves = await committedMoves().catch(() => moves);
    settle();
  }
}

let started = false;
function start() {
  if (started) return;
  started = true;
  readApps();
  void readHolder();
  onAppsChanged(readApps);
  onRolesChanged(() => void readHolder());
  onAccount(() => void readHolder());
  // Another device may have picked another since.
  document.addEventListener("visibilitychange", () => {
    if (current && document.visibilityState === "visible") void readHolder(true);
  });
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  start();
  return () => void listeners.delete(fn);
}

/** The assistant now, outside React. */
export const assistantNow = () => current;

/** The longest wait for the account to say who the assistant is now: past it, what this page last read counts. */
const ASK_MS = 3000;

/** Whether the app `did` is the person's assistant; `now` asks the account first, as another window or device may have changed it. */
export async function isAssistant(did: string, now: boolean): Promise<boolean> {
  if (current === undefined)
    await new Promise<void>((resolve) => {
      const off = subscribe(() => current !== undefined && (off(), resolve()));
      if (current !== undefined) (off(), resolve());
    });
  if (now && current?.did === did) await Promise.race([readHolder(true), new Promise((done) => setTimeout(done, ASK_MS))]);
  return current?.did === did;
}

/** The person's assistant; null for Alto's own chat in the shell, undefined until that is read. */
export const useAssistant = (): Assistant | null | undefined => useSyncExternalStore(subscribe, assistantNow);

/** The app the person picked themselves, whose icon and name stand where Alto's face does; undefined for Chat and Alto's own chat. */
export const pickedApp = (assistant: Assistant | null | undefined): AppSummary | undefined => (assistant?.chat ? undefined : assistant?.app);
/** What its buttons say: "Ask" and the name of the app the person picked, or Alto's. */
export const askName = (assistant: Assistant | null | undefined) => `Ask ${pickedApp(assistant) ? assistant!.name : "Alto"}`;

/** Reads the role from the account again, as the panel opens: one taken away on another device is out. */
export const recheckAssistant = () => void (current && readHolder(true));

/** This app was removed here: were it the assistant they picked, under any DID it had, none is again, on every device. */
export async function removedAssistant(app: AppSummary | InstalledApp): Promise<void> {
  if (holder && appNamed([app], holder, moves)) await setRoleHolder("assistant", null);
}

// --- The glance: what the assistant sees of what the person has in front, while its panel is open. This is all of it.

/** The longest name that goes. */
const MAX_NAME = 200;

/** What is in front, as the assistant hears it: @alto-os/sdk's AssistantContext, and what is selected there. */
export interface Glance {
  context: { app: { did: string; name: string }; file?: { name: string }; draft?: string } | null;
  selection: EmbeddedSelection | null;
}
const NOTHING: Glance = { context: null, selection: null };

/**
 * What `assistant` sees of tab `id`, the one in front (the main window's): its app, its file's name, a draft it may change,
 * and what its app says is selected. Never the file's address, which has the person's handle and folders, its content, or
 * another tab. Nothing for a page of Alto's own.
 */
export function useGlance(id: string | undefined, assistant: Pick<Assistant, "did" | "app">): Glance {
  const tab = useTabInfo(id ?? "");
  const said = useTabSelection(id ?? "");
  const { did, name } = tab?.app ?? {};
  const file = tab?.fileTitle;
  const draft = tab?.draft && assistant.app && mayChange(assistant.app, tab.draft) ? tab.draft.id : undefined;
  return useMemo(() => {
    if (!did || name === undefined) return NOTHING;
    const app = { did, name: plainName(name, MAX_NAME) };
    return {
      context: { app, ...(file && { file: { name: plainName(file, MAX_NAME) } }), ...(draft && { draft }) },
      selection: said ? { ...said, app } : null,
    };
  }, [did, name, file, draft, said]);
}

/** What the panel's frame hears (sandbox.ts alto:assistant-context): the glance while the panel is open, else nothing. */
export interface Front {
  get(): Glance;
  set(next: Glance | null): void;
  subscribe(fn: () => void): () => void;
}
export function front(): Front {
  let now = NOTHING;
  const heard = new Set<() => void>();
  return {
    get: () => now,
    set(next) {
      now = next ?? NOTHING;
      for (const fn of heard) fn();
    },
    subscribe(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
  };
}
