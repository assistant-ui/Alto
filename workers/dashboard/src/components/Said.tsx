import { useEffect, useMemo, useState } from "react";
import { Toasts, type Toast } from "alto-ui/kit/toasts";
import { SAY, SAY_WHILE, type Going } from "../lib/say";

/** What the shell says (lib/say.ts), at the top of the page: what is going on for as long as it does, and one thing just done. */
export function Said() {
  const [message, setMessage] = useState<Toast | null>(null);
  const [going, setGoing] = useState<Toast[]>([]);
  useEffect(() => {
    let last = 0;
    const onSay = (e: Event) => setMessage({ id: ++last, ...(e as CustomEvent<{ text: string; problem: boolean }>).detail });
    const onWhile = (e: Event) => {
      const { text, cancel, signal } = (e as CustomEvent<Going>).detail;
      const id = ++last;
      setGoing((all) => [...all, { id, text, busy: true, action: { label: "Cancel", run: cancel } }]);
      signal.addEventListener("abort", () => setGoing((all) => all.filter((t) => t.id !== id)));
    };
    window.addEventListener(SAY, onSay);
    window.addEventListener(SAY_WHILE, onWhile);
    return () => {
      window.removeEventListener(SAY, onSay);
      window.removeEventListener(SAY_WHILE, onWhile);
    };
  }, []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), message.problem ? 6000 : 2500);
    return () => clearTimeout(t);
  }, [message]);
  // One list for the same messages: Toasts takes a new list as a change.
  const toasts = useMemo(() => (message ? [...going, message] : going), [going, message]);
  return <Toasts toasts={toasts} top="calc(var(--header-h) + 8px)" onClose={(id) => setMessage((m) => (m?.id === id ? null : m))} />;
}
