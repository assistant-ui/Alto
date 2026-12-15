/**
 * What a page reports as errors, one rule for an app's page and the shell: each uncaught error, unhandled rejection,
 * console.error and .warn, Content-Security-Policy violation and resource (script, style, image, font) that didn't
 * load is handed to `report` as a code ("uncaught", "rejection", "console-error", "console-warn", "csp", "resource")
 * and a message. Only what an error is, never what people wrote: a console line is its first argument's text and the
 * other arguments' types, a URL is without its query (a data: or blob: URL by its scheme). Another site's script's
 * errors and a browser extension's are noise: not reported. `skip` leaves out what the page files its own way (the
 * shell's stale chunks). Console lines are still printed.
 *
 * Kept free of imports and of anything outside it: an app's page runs it stringified (inject.ts), the shell as it is
 * (workers/dashboard/src/lib/error-filing.ts).
 */
export function watchPageReports(report: (code: string, message: string) => void, skip: (reason: unknown) => boolean = () => false): void {
  const text = (e: unknown) => {
    try {
      return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    } catch {
      return typeof e;
    }
  };
  const urlShape = (u: string) => (/^(data|blob):/i.test(u) ? `${u.split(":", 1)[0]}:` : u.split(/[?#]/, 1)[0]);
  const foreign = (u: unknown) => {
    if (typeof u !== "string" || !/^[a-z][\w+.-]*:/i.test(u)) return false;
    try {
      return new URL(u).origin !== location.origin;
    } catch {
      return false;
    }
  };
  /** The origin of a stack's first frame ("at f (https://host:1/a.js:1:2)", "f@https://host/a.js:1:2"). */
  const firstFrame = (e: unknown) => (e instanceof Error ? /(?:\(|@|at\s)((?:https?|[a-z]+-extension):\/\/[^\s)/]+)/.exec(e.stack ?? "")?.[1] : undefined);
  window.addEventListener(
    "error",
    (e) => {
      const el = e.target as (Element & { src?: unknown; href?: unknown }) | null;
      if (el && (el as unknown) !== window && "tagName" in el) {
        // An SVG element's href is an object, not a string.
        const url = [el.src, el.href].find((u): u is string => typeof u === "string" && !!u) ?? "";
        if (/-extension:/i.test(url) || skip(url)) return;
        report("resource", `${el.tagName.toLowerCase()} ${urlShape(url)}`.trim());
        return;
      }
      const reason = e.error ?? e.message;
      if (skip(reason) || foreign(e.filename) || foreign(firstFrame(e.error))) return;
      report("uncaught", text(reason));
    },
    true,
  );
  // A promise the browser rejected because the page is going away (Safari: "Promise was rejected because the browsing
  // context is going away", ER-3482): whatever was still awaited as the tab or frame left. Nothing is lost then.
  const goingAway = (r: unknown) => r instanceof DOMException && r.name === "AbortError" && /browsing context is going away/i.test(r.message);
  window.addEventListener("unhandledrejection", (e) => {
    if (!skip(e.reason) && !goingAway(e.reason) && !foreign(firstFrame(e.reason))) report("rejection", text(e.reason));
  });
  window.addEventListener("securitypolicyviolation", (e) => {
    const blocked = e.blockedURI || "inline";
    if (/-extension/i.test(blocked) || /-extension/i.test(e.sourceFile || "")) return;
    report("csp", `${e.disposition === "report" ? "would block" : "blocked"} ${e.effectiveDirective || e.violatedDirective}: ${urlShape(blocked)}`);
  });
  let inside = false;
  const out = console as unknown as Record<"error" | "warn", (...a: unknown[]) => void>;
  for (const level of ["error", "warn"] as const) {
    const original = out[level];
    out[level] = function (this: unknown, ...args: unknown[]) {
      if (!inside) {
        inside = true;
        try {
          if (!foreign(firstFrame(args.find((a) => a instanceof Error))))
            report(`console-${level}`, args.map((a, i) => (a instanceof Error ? text(a) : i === 0 && typeof a === "string" ? a : `[${a === null ? "null" : Array.isArray(a) ? "array" : typeof a}]`)).join(" "));
        } catch {
          // A line that can't be read is let go.
        } finally {
          inside = false;
        }
      }
      return original.apply(this, args);
    };
  }
}
