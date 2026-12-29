// The conversations as Alto's panel lists them (workers/dashboard/src/agents/assistant/history.ts): History, in the
// panel's head, so this page has no list of its own there. A message of its own that the SDK doesn't have, as said.ts's:
//
//   Chat → Alto  alto:chats { hello }  this page says what it has
//   Alto → Chat  alto:chats {}         it is in the panel, whose head has History
//   Chat → Alto  alto:chats Listed     now, and as it changes
//   Alto → Chat  alto:chats { go }     a conversation was picked there, or null: a new one
//
// Only Alto's own page is heard. An Alto from before History doesn't answer: the list stays in this page then.
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Listed } from "../shared/chat";

let inPanel = false;
let now: Listed | undefined;
const listeners = new Set<() => void>();
let picked: (id: string | undefined) => void = () => {};

const tell = () => inPanel && now && window.parent.postMessage({ type: "alto:chats", ...now }, "*");

if (window.parent !== window) {
  addEventListener("message", (e: MessageEvent<{ type?: unknown; go?: unknown } | null>) => {
    if (e.source !== window.parent || e.data?.type !== "alto:chats") return;
    const { go } = e.data;
    if (go === undefined) {
      inPanel = true;
      tell();
      for (const l of [...listeners]) l();
    } else if (go === null || typeof go === "string") picked(go ?? undefined);
  });
  window.parent.postMessage({ type: "alto:chats", hello: true }, "*");
}

const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

/** Whether Alto lists the conversations over this page, which tells it `listed`; `onPick` hears what is picked there. */
export function useHistory(listed: Listed, onPick: (id: string | undefined) => void): boolean {
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    picked = (id) => pick.current(id);
    return () => void (picked = () => {});
  }, []);
  useEffect(() => {
    now = listed;
    tell();
  }, [listed]);
  return useSyncExternalStore(subscribe, () => inPanel);
}
