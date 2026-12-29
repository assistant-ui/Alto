// What the person said to Chat elsewhere in Alto (a new tab's field, shell/tabs/new-tab-pane.tsx), from there until Chat has it
// in its box. It is theirs alone: under who they are, in this browser tab, so it outlives a reload and a sign-in, and it
// goes as they sign out (account/sign-in/sign-out.ts signOut). While Chat hasn't taken it, a toast has it, to copy (shell/panels/said.tsx).
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Toast } from "alto-ui/kit/toasts";
import { onAccount, onAccountChanged, onSignIn, personNow, useAccount } from "../../account/session";
import { say } from "../../lib/say";
import { TOLD } from "../../account/sign-in/sign-in";
import type { Named } from "../../../../../apps/chat/src/linking";

/** `links`: what is linked in the words (linking.tsx there). `id`: Chat takes each once. */
export interface Told {
  id: string;
  text: string;
  links?: Named[];
}
/** `of`: whose it is; nobody's until somebody is signed in, who has just come from that sign-in. `to`: the file it is for, their Chat, once that is known. */
type Kept = Told & { of: string | null; to?: string };

/** How long Chat may take before the toast has it. */
const LATE_MS = 8_000;

/** The earliest first. */
let kept: readonly Kept[] = [];
try {
  // One without an owner is from a build that didn't say whose it is.
  kept = [JSON.parse(sessionStorage.getItem(TOLD) ?? "[]") as Partial<Kept> | Partial<Kept>[]].flat().filter((t): t is Kept => !!t.id && !!t.text && t.of !== undefined);
} catch {
  /* storage blocked */
}
const listeners = new Set<() => void>();
function set(next: readonly Kept[]) {
  kept = next;
  try {
    if (next.length) sessionStorage.setItem(TOLD, JSON.stringify(next));
    else sessionStorage.removeItem(TOLD);
  } catch {
    // Blocked or full: it is in this page only.
  }
  for (const l of [...listeners]) l();
}
// In another tab too.
onSignIn((now) => now === "signing-out" && kept.length && set([]));
// Who signs in is who said it signed out; another person's goes. Where a sign-in only ended, it waits for the same one.
onAccountChanged(() => {
  const who = personNow();
  if (who && kept.some((t) => t.of !== who)) set(kept.flatMap((t) => (t.of === null || t.of === who ? { ...t, of: who } : [])));
});

/** Keeps it for Chat, which pages/chat-open.tsx opens. */
export const tellAssistant = (what: Omit<Told, "id">) => set([...kept, { ...what, id: crypto.randomUUID(), of: personNow() ?? null }]);

const theirs = (all: readonly Kept[]) => all.filter((t) => t.of === null || t.of === personNow());
/** Whether something waits for Chat, of who is here now. */
export const toldAssistant = (): boolean => theirs(kept).length > 0;
/** What waits is for the file `to`, the person's Chat, which is about to open. */
export const toldTo = (to: string) => void (kept.some((t) => t.to !== to) && set(kept.map((t) => ({ ...t, to }))));
/** Chat has them, or the person does. */
const forget = (ids: string[]) => void (kept.some((t) => ids.includes(t.id)) && set(kept.filter((t) => !ids.includes(t.id))));

/**
 * Chat's page in `file` takes what is said (apps/chat/src/said.ts, which has the messages): `post` gives it that, now and as
 * it comes, and `took` says it has one. None without a file: another page of Chat's, as the one in the assistant's panel.
 */
export function giveTold(file: string | undefined, post: (said: Partial<Told>) => void): { took(id: string): void; stop(): void } {
  const given = new Set<string>();
  const give = () => {
    if (!file || !personNow()) return;
    for (const { id, text, links, of, to } of kept) {
      if (to !== file || of !== personNow() || given.has(id)) continue;
      given.add(id);
      post({ id, text, links });
    }
  };
  post({});
  give();
  listeners.add(give);
  // And once it is read who is signed in: a page that starts again may ask before that.
  const off = onAccount(give);
  return { took: (id) => given.has(id) && forget([id]), stop: () => (off(), void listeners.delete(give)) };
}

const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const now = () => kept;

/** The toast that has it once Chat is late with it. Closed, it comes back with the next page, or the next try. */
export function useToldToast(): { toast?: Toast; onClose: () => void } {
  const all = useSyncExternalStore(subscribe, now, now);
  const account = useAccount();
  const told = theirs(all);
  const [late, setLate] = useState<string>();
  const [closed, setClosed] = useState<string>();
  const id = told[0]?.id;
  // Where Chat's page asks for a sign-in, it says that the words wait.
  const asks = account.status === "loading" || (account.status === "signed-out" && location.pathname === "/chat");
  useEffect(() => {
    if (!id || asks) return;
    const timer = setTimeout(() => setLate(id), LATE_MS);
    return () => clearTimeout(timer);
  }, [id, asks]);
  const text = told.map((t) => t.text).join("\n\n");
  const ids = told.map((t) => t.id).join(" ");
  const toast = useMemo((): Toast | undefined => {
    if (!id || !text || asks || late !== id || closed === id) return undefined;
    const copy = () =>
      navigator.clipboard.writeText(text).then(
        () => (forget(ids.split(" ")), say("Copied. Paste it in Chat.")),
        () => say("Your message couldn't be copied.", true),
      );
    return { id: ID, text: "Your message isn't in Chat yet", detail: text.length > 60 ? `${text.slice(0, 60)}…` : text, action: { label: "Copy", run: () => void copy(), stays: true } };
  }, [id, ids, text, asks, late, closed]);
  return { toast, onClose: () => setClosed(id) };
}
/** Its toast's, apart from the others' (shell/panels/said.tsx). */
const ID = -2;
