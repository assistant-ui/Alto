/**
 * Where on the page each history entry was left. Back, Forward and a reload go there again: the browser would, but before
 * the page is drawn, so no further than what is there by then, and in an element that scrolls not at all. A new entry (a
 * link, a picker) has no place yet, and starts at its title or the heading it names. Kept for the tab, so also a visit to
 * another site comes back to it.
 */
type Where = {
  /** Where the places are in sessionStorage. */
  key: string;
  /** What is drawn at an address. Between two entries with the same nothing is drawn anew, so the way back goes at once. */
  page: () => string;
  /** What scrolls: the page itself, unless given. */
  scroller?: Element;
};
/** One page's places. A second copy of a page, drawn for a picture of it, keeps none, and so has nothing here that could move the one being read. */
export interface Places {
  /** Goes to where this entry was left, for a page that is drawn now. False for a new one, and nothing moved: where that starts is the page's to say, which may have gone to the heading in its address already. */
  goToPlace(): boolean;
  /** Notes where the page is, before a jump in it that isn't a click on a link. Returns the state for the entry the jump makes, which saves a write of its own. */
  leavePlace(): { entry: string };
  stop(): void;
}

/** The entry's id: ours, or the key a router (React Router) gave it. */
const entryHere = () => {
  const state = history.state as { entry?: string; key?: string } | null;
  return state?.entry ?? state?.key;
};

/** Keeps the places from now on, until `stop`. */
export function keepPlaces({ key, page, scroller }: Where): Places {
  const box = scroller ?? document.scrollingElement!;
  const target = scroller ?? window;
  let places: Record<string, number> = {};
  let entry = "";
  /** What the entry's state says it is: nothing for one that came without, until there is a place to remember. */
  let written: string | undefined;
  let place: number | undefined;
  let drawn = "";
  let soon: ReturnType<typeof setTimeout> | undefined;
  try {
    places = JSON.parse(sessionStorage.getItem(key) ?? "{}") as typeof places;
  } catch {
    // Storage blocked: the places last as long as the page.
  }

  function save() {
    clearTimeout(soon);
    soon = undefined;
    // A page left before its text came is too short to have been read anywhere: it keeps the place it had.
    if (box.scrollHeight - (scroller ? box.clientHeight : innerHeight) + 1 < (place ?? 2)) return;
    // Beside what a router keeps there. Safari takes 100 writes in 10 seconds, pushState's included, so an entry that is
    // only passed through gets none, and past those one goes without its place.
    if (!written) {
      try {
        history.replaceState({ ...(history.state as object | null), entry }, "");
        written = entry;
      } catch {
        return;
      }
    }
    places[entry] = box.scrollTop;
    try {
      sessionStorage.setItem(key, JSON.stringify(places));
    } catch {
      // As above.
    }
  }

  function arrive() {
    // Each entry has its own, and in WebKit one made by a link to a heading doesn't take it over from the one before.
    history.scrollRestoration = "manual";
    written = entryHere();
    entry = written ?? crypto.randomUUID();
    place = places[entry];
    drawn = page();
  }

  function leavePlace() {
    // Pushed since by the page itself, which no event tells.
    if (entryHere() !== written) arrive();
    save();
    return { entry: crypto.randomUUID() };
  }

  function goToPlace() {
    if (entryHere() !== written) arrive();
    if (place === undefined) return false;
    box.scrollTo({ top: place, behavior: "instant" });
    return true;
  }

  function back() {
    const known = !!entryHere();
    const same = page() === drawn;
    // What is on screen is still the entry that is left. But a link to a heading comes here too, once the page has jumped:
    // its click noted the place. Nor can one that was left be given its ID any more: it was only passed through.
    if (written && (known || !same)) save();
    arrive();
    if (same) goToPlace();
  }

  // While it is read, too: what a page in a frame, as in Alto, writes as it goes is lost in Chromium.
  const scrolled = () => void (soon ??= setTimeout(leavePlace, 100));

  arrive();
  // Before a router's own, and before hashchange, which draw the page.
  addEventListener("popstate", back, true);
  addEventListener("pagehide", leavePlace);
  // What leads on: a link, a picker.
  for (const event of ["click", "change"]) document.addEventListener(event, leavePlace, true);
  target.addEventListener("scroll", scrolled, { passive: true });
  return {
    goToPlace,
    leavePlace,
    stop() {
      clearTimeout(soon);
      history.scrollRestoration = "auto";
      removeEventListener("popstate", back, true);
      removeEventListener("pagehide", leavePlace);
      for (const event of ["click", "change"]) document.removeEventListener(event, leavePlace, true);
      target.removeEventListener("scroll", scrolled);
    },
  };
}

/**
 * How far `box` is scrolled, down and across, for a page with one address: an update of its app or a reload draws it anew, and it goes
 * there again, as it does after a print. Called once what `box` holds is drawn; `key` names the file. What comes later (a picture, a preview)
 * may make it long enough only then: till that, or until the person moves it, it goes on. Kept for the tab, but with no `key` (a text box,
 * which opens at its top each time): then only a print is gone back from. Answers how to stop.
 */
export function keepScroll(key: string | undefined, box: Element = document.scrollingElement!): () => void {
  const name = key === undefined ? undefined : `scroll:${key}`;
  const target = box === document.scrollingElement ? window : box;
  /** From the left and the top, until it is there. */
  let to: [number, number] | undefined;
  let at: [number, number] = [0, 0];
  /** `at` before the last scrolls, and till when a print goes back to it. */
  let before = at;
  let until = 0;
  /** Where it was, or was going, as a print began. */
  let printed = at;
  /** Runs for a second after a print: till then it is kept at `printed`. */
  let late: ReturnType<typeof setTimeout> | undefined;
  let soon: ReturnType<typeof setTimeout> | undefined;
  try {
    const kept: unknown = JSON.parse((name && sessionStorage.getItem(name)) || "null");
    // A build before this one kept a number, the top alone.
    to = Array.isArray(kept) ? (kept as [number, number]) : typeof kept === "number" ? [0, kept] : undefined;
  } catch {
    // Storage blocked: it opens at its top.
  }
  const save = () => {
    clearTimeout(soon);
    soon = undefined;
    try {
      if (name) sessionStorage.setItem(name, JSON.stringify(at));
    } catch {
      // As above.
    }
  };
  const scrolled = () => {
    // The browser may scroll to the caret as the frame gets its height back.
    if (late) return go();
    // On its way there, or in a frame that is hidden, which says 0.
    if (to || !box.clientHeight) return;
    const now = performance.now();
    if (now >= until) [before, until] = [at, now + 60];
    if (before[1] > box.scrollHeight - box.clientHeight + 1 || before[0] > box.scrollWidth - box.clientWidth + 1) until = now + 300;
    at = [box.scrollLeft, box.scrollTop];
    soon ??= setTimeout(save, 100);
  };
  const go = () => {
    if (!to) return;
    const [left, top] = to;
    box.scrollTo({ left, top, behavior: "instant" });
    if (!late && box.scrollLeft >= left - 1 && box.scrollTop >= top - 1) arrived();
  };
  const grown = new ResizeObserver(go);
  const arrived = () => {
    clearTimeout(late);
    late = to = undefined;
    grown.disconnect();
  };
  // Growing the frame for paper can send a scroll or two just before `beforeprint`: from a place that no longer fit, or
  // so short before that no person made them, as the frame may have its old height again by then.
  const printing = () => {
    clearTimeout(late);
    late = undefined;
    if (performance.now() < until) at = before;
    printed = to ?? at;
  };
  const onScreen = () => {
    to = printed;
    // The box may get its height back only after this. Where it is too short by then, it stays as near as it came.
    grown.observe(box);
    late = setTimeout(() => (arrived(), scrolled()), 1000);
    go();
  };
  const moves = ["wheel", "pointerdown", "keydown"];
  go();
  if (to) for (const child of box.children) grown.observe(child);
  target.addEventListener("scroll", scrolled, { passive: true });
  for (const type of moves) window.addEventListener(type, arrived, { capture: true, passive: true });
  window.addEventListener("beforeprint", printing);
  window.addEventListener("afterprint", onScreen);
  return () => {
    clearTimeout(late);
    if (soon) save();
    grown.disconnect();
    target.removeEventListener("scroll", scrolled);
    for (const type of moves) window.removeEventListener(type, arrived, { capture: true });
    window.removeEventListener("beforeprint", printing);
    window.removeEventListener("afterprint", onScreen);
  };
}
