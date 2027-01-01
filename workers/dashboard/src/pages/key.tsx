import { escapes } from "alto-ui/keys";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { ANSWER, ASK, CHANNEL, take, type KeyAsk } from "../account/key-ask";
import { pillButton } from "../components/button";

/**
 * /settings/key/<what for>#<token>: the one page a key is typed on, with no app and nothing else of Alto's around it
 * (the shell starts only this). It has a field only when Alto asked for this very page, and what is
 * typed goes back to that page alone, never into an address. It holds the key until Save.
 */
export function KeyPage() {
  const [token] = useState(() => {
    const token = location.hash.slice(1);
    history.replaceState(null, "", location.pathname);
    return token;
  });
  const [ask] = useState(() => (token && window.top === window ? take<KeyAsk>(localStorage, ASK + token) : undefined));
  const [key, setKey] = useState("");
  // Left once, it has nothing more to fill in, also when the browser shows it again as it was (Forward).
  const [over, setOver] = useState(false);
  const [channel] = useState(() => (ask && !ask.tab ? new BroadcastChannel(CHANNEL + token) : undefined));
  // Closed by its own button: who asked hears that too.
  useEffect(() => {
    const gone = () => channel?.postMessage({ closed: true });
    const again = (e: PageTransitionEvent) => e.persisted && setOver(true);
    window.addEventListener("pagehide", gone);
    window.addEventListener("pageshow", again);
    return () => (window.removeEventListener("pagehide", gone), window.removeEventListener("pageshow", again));
  }, [channel]);
  if (!ask || over) {
    return (
      <main className="flex flex-col gap-2 p-5 text-ui leading-ui text-muted-foreground">
        <p className="m-0">Nothing to fill in here. Alto opens this page when it asks you for a key.</p>
      </main>
    );
  }
  const leave = (answer?: string) => {
    flushSync(() => (setKey(""), setOver(true)));
    if (channel) {
      // Who asked closes the window as the answer comes; by itself if that page is gone.
      channel.postMessage(answer === undefined ? { closed: true } : { key: answer });
      return void setTimeout(() => window.close(), 300);
    }
    if (answer !== undefined) sessionStorage.setItem(ANSWER, JSON.stringify({ token, key: answer }));
    history.back();
  };
  return (
    <form
      className="flex flex-col gap-3 max-w-110 mx-auto p-5 text-ui leading-ui text-foreground"
      onSubmit={(e) => (e.preventDefault(), key.trim() && leave(key.trim()))}
      onKeyDown={(e) => escapes(e) && leave()}
    >
      <label htmlFor="key" className="text-heading leading-heading font-book">
        {ask.label}
      </label>
      <input id="key" type="password" autoFocus autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
      <p className="m-0 text-muted-foreground">Alto keeps it. No app sees it.</p>
      <div className="flex justify-end gap-2 mt-2">
        <button type="button" className={`${pillButton} secondary`} onClick={() => leave()}>
          Cancel
        </button>
        <button className={pillButton} disabled={!key.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}
