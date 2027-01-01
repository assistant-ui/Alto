/**
 * In a frame of another site browsers leave out the `rootMargin` of an IntersectionObserver that names no `root`, so that
 * the frame learns nothing about the page around it. In Alto a list of contents then marks the wrong section, a feed loads
 * on only at its very end, and a header never hears that it is stuck. With the page's own document as the root the margins
 * count: a second observer measures like that for each such one of the app's, and the app hears it as its own.
 *
 * Not in a frame that may be out of sight, as what waits to be seen has to wait there, or be as tall as its page, where
 * the end of a feed would be in view for ever: a widget on Home, what another app shows (`embedded` in the shell's answer to
 * hello), and every frame on another site (`inAlto` in inject.ts). The others have a size of their own: a tab, the side
 * window, an app by itself, one to try. Only on paper is a tab's as tall as its page: in Chrome, a feed loads on once at
 * each print. An observer that names a root, also `null`, or has an option that goes with the browser's viewport stays the
 * browser's own everywhere.
 *
 * Runs inside the agent, before the app's own scripts. Kept free of imports, as the agent is: it is stringified.
 */
export function keepMargins(wrongParent: (e: MessageEvent) => boolean) {
  if (typeof IntersectionObserver !== "function") return;
  const Native = IntersectionObserver;
  const methods = Native.prototype;
  const { observe, unobserve, disconnect, takeRecords } = methods;
  /** What measures for an observer of the app's. Until it has: what the app watches, and how much of it was in view as the app last heard. */
  type Margins = { page: IntersectionObserver; was?: Map<Element, number | undefined> };
  const withMargins = new WeakMap<IntersectionObserver, Margins>();
  /** Those made before the shell has said what this frame is. The browser's own measures do until then. */
  let early: Set<IntersectionObserver> | undefined = new Set();
  let whole = false;

  const heard = (e: MessageEvent) => {
    if (wrongParent(e)) return;
    const d = e.data as { type?: unknown; did?: unknown; embedded?: unknown } | null;
    // An answer without the app's DID says nothing of the frame. A tab also hears who owns its history, whatever that says.
    if (d?.type !== "alto:own-history" && (d?.type !== "alto:hello:reply" || typeof d.did !== "string")) return;
    window.removeEventListener("message", heard);
    whole = !d.embedded;
    for (const observer of early!) {
      const { page, was } = withMargins.get(observer)!;
      if (!whole) withMargins.delete(observer);
      else
        for (const el of was!.keys()) {
          if (el.ownerDocument !== document) continue;
          unobserve.call(observer, el);
          page.observe(el);
        }
    }
    early = undefined;
  };
  window.addEventListener("message", heard);

  /** 0 for nothing in view, else one more than the thresholds reached: the browser tells the app when this changes. */
  const inView = (observer: IntersectionObserver, e: IntersectionObserverEntry) =>
    e.isIntersecting ? 1 + observer.thresholds.filter((t) => t <= e.intersectionRatio).length : 0;
  const noted = (observer: IntersectionObserver, told: IntersectionObserverEntry[]) => {
    const was = withMargins.get(observer)?.was;
    for (const e of told) if (was?.has(e.target)) was.set(e.target, inView(observer, e));
    return told;
  };
  window.IntersectionObserver = new Proxy(Native, {
    construct(target, args: ConstructorParameters<typeof Native>, newTarget) {
      const [tell, options] = args;
      const { root, rootMargin, scrollMargin, trackVisibility, delay }: IntersectionObserverInit & { trackVisibility?: boolean; delay?: number } = options ?? {};
      if (!(early || whole) || typeof tell !== "function" || root !== undefined || !/[1-9]/.test(String(rootMargin)) || scrollMargin || trackVisibility || delay)
        return Reflect.construct(target, args, newTarget);
      const own: IntersectionObserver = Reflect.construct(target, [(told: IntersectionObserverEntry[]) => tell.call(own, noted(own, told), own), options], newTarget);
      const page = new Native(
        (told) => {
          const margins = withMargins.get(own)!;
          const { was } = margins;
          margins.was = undefined;
          // Its first word repeats all there is, as a list of contents goes by the last section it hears of. But not if
          // none of it is new: a feed would load the same twice.
          if (!was || told.some((e) => was.get(e.target) !== inView(own, e))) tell.call(own, told, own);
        },
        { root: document, rootMargin: own.rootMargin, threshold: [...own.thresholds] },
      );
      withMargins.set(own, { page, was: early && new Map() });
      early?.add(own);
      return own;
    },
  });
  methods.constructor = window.IntersectionObserver;

  methods.observe = new Proxy(observe, {
    apply(target, self: IntersectionObserver, args: [Element]) {
      const margins = withMargins.get(self);
      const [el] = args;
      // The page's document isn't around what is in a frame of its own: that stays the browser's.
      if (margins && whole && el?.ownerDocument === document) return margins.page.observe(el);
      Reflect.apply(target, self, args);
      if (early && margins && !margins.was!.has(el)) margins.was!.set(el, undefined);
    },
  });
  methods.unobserve = new Proxy(unobserve, {
    apply(target, self: IntersectionObserver, args: [Element]) {
      Reflect.apply(target, self, args);
      const margins = withMargins.get(self);
      margins?.page.unobserve(args[0]);
      margins?.was?.delete(args[0]);
    },
  });
  methods.disconnect = new Proxy(disconnect, {
    apply(target, self: IntersectionObserver, args) {
      Reflect.apply(target, self, args);
      const margins = withMargins.get(self);
      margins?.page.disconnect();
      margins?.was?.clear();
    },
  });
  methods.takeRecords = new Proxy(takeRecords, {
    apply(target, self: IntersectionObserver, args) {
      const margins = withMargins.get(self);
      const told = Reflect.apply(target, self, args);
      return margins ? noted(self, [...told, ...margins.page.takeRecords()]) : told;
    },
  });
}
