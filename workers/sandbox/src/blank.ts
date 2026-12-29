export interface BlankError {
  /** The error's name and first line. */
  message: string;
  /** Where it was thrown: function, file name, line and column; "" when the browser doesn't say. */
  at: string;
}

/**
 * Whether the page threw and stayed empty: `say` gets the error then, for the shell's notice over the empty frame, and
 * null as soon as the page shows something after all. In doubt the page counts as showing something, or as still at
 * work: a notice must never cover an app that runs. It is said only when, for QUIET_MS after the error, nothing in the
 * document changed and nothing arrived, nothing is still `loading`, and
 *
 *   - the page never painted (`painted`: text, a picture, a canvas; inject.ts), and
 *   - nothing in it could be seen: no text, picture, canvas, frame, field, component with a shadow root, border, shadow
 *     or pseudo-element. A plain color over the whole page is no content.
 *
 * Returns what to call with each error. It costs nothing until the first. Kept free of imports and of anything outside
 * it: it is stringified into the page (inject.ts).
 */
export function watchBlank(say: (error: BlankError | null) => void, painted: () => boolean, loading: () => Promise<boolean>): (error: BlankError) => void {
  const QUIET_MS = 3000;
  /** How often a page said to be empty is looked at again, for what no change of its document tells (a style, a picture). */
  const AGAIN_MS = 500;
  /** A document with more elements than this isn't read through: it counts as showing something. */
  const MANY = 2000;
  const DRAWS = "canvas, svg, img, picture, video, audio, iframe, object, embed, input, button, select, textarea, progress, meter, hr";

  const shows = (): boolean => {
    if (painted()) return true;
    const nodes = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let n: Node | null = nodes.currentNode; n; n = nodes.nextNode()) {
      if (++count > MANY) return true;
      const el = n instanceof Element ? n : /\S/.test((n as Text).data) ? n.parentElement : null;
      if (!el || !(el.checkVisibility?.({ visibilityProperty: true }) ?? true)) continue;
      if (n !== el) return true;
      for (const pseudo of ["::before", "::after"]) if (!/^(none|normal|)$/.test(getComputedStyle(el, pseudo).content)) return true;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (el.matches(DRAWS) || el.shadowRoot || (el.localName.includes("-") && el.matches(":defined"))) return true;
      const s = getComputedStyle(el);
      if (s.backgroundImage !== "none" || s.boxShadow !== "none" || /[1-9]/.test(s.borderWidth)) return true;
      const whole = r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight;
      if (!whole && el !== document.body && el !== document.documentElement && !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor)) return true;
    }
    return false;
  };

  let error: BlankError | undefined;
  let said = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Stops watching the document; set only from an error until the page shows something. */
  let unwatch: (() => void) | undefined;
  const done = () => {
    clearTimeout(timer);
    unwatch?.();
    timer = unwatch = error = undefined;
    said = false;
  };
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void check(), ms);
  };
  const check = async () => {
    const now = timer;
    if (said) {
      if (!shows()) return later(AGAIN_MS);
      done();
      return say(null);
    }
    if (!error) return;
    if (shows()) return done();
    const busy = document.readyState !== "complete" || document.visibilityState !== "visible" || (await loading());
    // Something changed while it was asked.
    if (timer !== now) return;
    if (busy) return later(QUIET_MS);
    said = true;
    say(error);
    later(AGAIN_MS);
  };
  const changed = () => {
    if (!said && painted()) done();
    else later(said ? 0 : QUIET_MS);
  };
  return (e) => {
    if (said || painted()) return;
    error ??= e;
    if (!unwatch) {
      const nodes = new MutationObserver(changed);
      nodes.observe(document, { subtree: true, childList: true, characterData: true });
      let files: PerformanceObserver | undefined;
      try {
        files = new PerformanceObserver(changed);
        files.observe({ type: "resource" });
      } catch {
        // `loading` still tells.
      }
      unwatch = () => {
        nodes.disconnect();
        files?.disconnect();
      };
    }
    later(QUIET_MS);
  };
}
