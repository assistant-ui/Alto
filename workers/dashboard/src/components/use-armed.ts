import { useEffect, useState } from "react";

/** How long a yes waits after it shows, so a click or key meant for the app can't answer it. */
const YES_DELAY_MS = 600;

/** Whether the person can see this page and it has focus (an app's frame in it counts: hasFocus takes nested frames in). */
const present = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * For the component that shows the one question, not one above it. False until YES_DELAY_MS after the component shows: a question's yes, or Settings' Allow. Only while the page is
 * visible and focused, and from the start again each time it is again: a page that opened this one in a popup or
 * another window over it can't time a click to land on a yes the person never saw.
 */
export function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let here = false;
    // Present again after being away (another window, a popup over it, a hidden tab): the delay starts over. Focus that
    // only moved between this page and a frame in it (an app's) keeps it, so a click from the app to a yes goes.
    const check = () => {
      const now = present();
      if (now && !here) {
        clearTimeout(t);
        setArmed(false);
        t = setTimeout(() => setArmed(present()), YES_DELAY_MS);
      } else if (!now) {
        clearTimeout(t);
        setArmed(false);
      }
      here = now;
    };
    check();
    window.addEventListener("focus", check);
    window.addEventListener("blur", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(t);
      window.removeEventListener("focus", check);
      window.removeEventListener("blur", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return armed;
}
