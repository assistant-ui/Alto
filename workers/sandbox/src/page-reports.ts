/** What a page reports: workers/dashboard/src/platform/telemetry/error-reports.ts SHELL_CODES holds each. */
export type PageCode = "uncaught" | "rejection" | "console-error" | "console-warn" | "csp" | "resource";

/**
 * What a page reports as errors, one rule for an app's page and the shell: each uncaught error, unhandled rejection,
 * console.error and .warn, Content-Security-Policy violation and resource (script, style, image, font) that didn't
 * load is handed to `report` as a code ("uncaught", "rejection", "console-error", "console-warn", "csp", "resource")
 * and a message; an app's page leaves its console-warn out (inject.ts: its own log panel's). Only what an error is,
 * never what people wrote: a console line is its first argument's text and the other arguments' types, a URL is
 * without its query (a data: or blob: URL by its scheme). Another site's script's errors, a browser extension's, and
 * another site's fonts and pictures the CSP keeps out are noise: not reported. `skip` leaves out what the page files
 * its own way (the shell's stale chunks). Console lines are still printed. React's word that it drew the page again
 * after an error (#520) names none: the error it came from (its cause) is reported in its place, with where it was thrown.
 *
 * An uncaught error and a rejection come with where they were thrown (`at`), apart from the message.
 *
 * Kept free of imports and of anything outside it: an app's page runs it stringified (inject.ts), the shell as it is
 * (workers/dashboard/src/lib/error-filing.ts).
 */
export function watchPageReports(report: (code: PageCode, message: string, at?: string) => void, skip: (reason: unknown) => boolean = () => false): void {
  const text = (e: unknown) => {
    try {
      return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    } catch {
      return typeof e;
    }
  };
  const urlShape = (u: string) => (/^(data|blob):/i.test(u) ? `${u.split(":", 1)[0]}:` : u.split(/[?#]/, 1)[0]);
  /**
   * Where an error was thrown: the function, and the file's name, line and column. From its stack's first line with an
   * address ("at f (https://host/a.js:1:2)", "f@https://host/a.js:1:2"). Never the address itself: an inline script's is
   * the page's own, with its path and query.
   */
  const place = (e: unknown) => {
    const line = e instanceof Error ? /^(?:.*[\s(@])?[a-z][\w+.-]*:\/\/\S+:\d+:\d+\)?$/m.exec(e.stack ?? "")?.[0] : undefined;
    if (!line) return "";
    const fn = /^\s*(?:at (?:async |new )?([\w$.]{1,60}) \(|([\w$.]{1,60})@)/.exec(line);
    const file = /\/([\w.-]{1,80}\.[cm]?js)$/.exec(urlShape(/[a-z][\w+.-]*:\/\/.*(?=:\d+:\d+\)?$)/.exec(line)![0]))?.[1] ?? "inline";
    return `${fn?.[1] ?? fn?.[2] ?? ""} ${file}${/:\d+:\d+(?=\)?$)/.exec(line)![0]}`.trim();
  };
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
      const again = e.error instanceof Error && /React error #520;|error during concurrent rendering/.test(e.error.message) && e.error.cause;
      const reason = again || (e.error ?? e.message);
      if (skip(reason) || foreign(e.filename) || foreign(firstFrame(reason))) return;
      // In parentheses: detail, which a case isn't told apart by.
      const at = place(again);
      report("uncaught", again ? `${text(again).split("\n", 1)[0]!.slice(0, 180)} (React drew again after it${at && `; ${at}`})` : text(reason), place(reason) || (e.filename ? `${e.filename.split(/[?#]/, 1)[0]!.split("/").pop() || "inline"}:${e.lineno}:${e.colno}` : ""));
    },
    true,
  );
  // A promise the browser rejected because the page is going away (Safari: "Promise was rejected because the browsing
  // context is going away", ER-3482): whatever was still awaited as the tab or frame left. Nothing is lost then.
  const goingAway = (r: unknown) => r instanceof DOMException && r.name === "AbortError" && /browsing context is going away/i.test(r.message);
  window.addEventListener("unhandledrejection", (e) => {
    if (!skip(e.reason) && !goingAway(e.reason) && !foreign(firstFrame(e.reason))) report("rejection", text(e.reason), place(e.reason));
  });
  window.addEventListener("securitypolicyviolation", (e) => {
    const blocked = e.blockedURI || "inline";
    if (/-extension/i.test(blocked) || /-extension/i.test(e.sourceFile || "")) return;
    // A font or picture from another site that the page's CSP keeps out: what an extension or injected CSS asked for
    // (a shopping extension's fonts, ER-3700), not a script of ours.
    const directive = e.effectiveDirective || e.violatedDirective || "";
    if (/^(font|img)-src/.test(directive) && foreign(blocked)) return;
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
            report(`console-${level}` as const, args.map((a, i) => (a instanceof Error ? text(a) : i === 0 && typeof a === "string" ? a : `[${a === null ? "null" : Array.isArray(a) ? "array" : typeof a}]`)).join(" "));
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
