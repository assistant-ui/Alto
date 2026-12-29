// Whether an app holds the person's AI gateway role, which other models than Claude need (models.ts). Alto tells Chat
// alone, with a message that the SDK doesn't have (workers/dashboard/src/runtime/sandbox/messages/watches.ts alto:ai-gateway): once asked, now
// and each time it changes.
import { useEffect, useState } from "react";
import { keep, kept } from "alto-ui/kept";

/** As Alto said last, in this browser: undefined until it ever did. */
export function useGateway(): boolean | undefined {
  const [held, setHeld] = useState(() => kept<boolean>("gateway"));
  useEffect(() => {
    if (window.parent === window) return;
    const hear = (e: MessageEvent) => {
      if (e.source !== window.parent || e.data?.type !== "alto:ai-gateway" || typeof e.data.held !== "boolean") return;
      keep("gateway", e.data.held);
      setHeld(e.data.held);
    };
    addEventListener("message", hear);
    window.parent.postMessage({ type: "alto:ai-gateway" }, "*");
    return () => removeEventListener("message", hear);
  }, []);
  return held;
}
