/**
 * The attribute on the agent's script element. The element stays in the page even when the browser refused to run it,
 * so the SDK's parentOrigin knows Alto served the page and its agent should have
 * checked the parent: without the agent's word it trusts no parent.
 */
const AGENT_MARK = "data-alto-agent";

/**
 * A page of the app as this origin serves it: `body` with the agent's script (`script`: its source inline, or on a
 * companion origin the relay's `src` on this origin) first in it, and the page's own `headers` with each Content-Security-Policy letting that one script
 * run (allowNonce). The app's policy may refuse inline scripts, or every script but its own nonce's, and the agent must
 * run before anything of the app's: it is what stops a page framed by a parent this origin wasn't made for. A policy in
 * a <meta> of the page can't refuse it: that applies only to what comes after it, and the agent goes first.
 */
export function withAgent(
  body: string,
  type: string,
  headers: Record<string, string>,
  script: { source: string } | { src: string },
  nonce = newNonce(),
): { html: string; headers: Headers } {
  const xml = /^\s*application\/xhtml\+xml/i.test(type);
  // The mark only on the agent: a companion origin's relay checks no parent.
  const attrs = `nonce="${nonce}"${"src" in script ? "" : ` ${AGENT_MARK}=""`}`;
  const tag =
    "src" in script
      ? `<script src="${script.src}" ${attrs}></script>`
      : // XHTML is XML: the source kept out of the markup.
        xml
        ? `<script ${attrs}>//<![CDATA[\n${script.source}\n//]]></script>`
        : `<script ${attrs}>${script.source.replace(/<\/(script)/gi, "<\\/$1")}</script>`;
  // WebKit takes the referrer policy on a page's frame for the page's own requests too, where the page names none, and
  // shells frame apps with no-referrer: a server that asks which site a request is from then refuses (YouTube's player). So
  // each page names the browsers' default. The last policy a browser knows counts: the app's own header or <meta>, if any.
  const out = new Headers({ "referrer-policy": "strict-origin-when-cross-origin" });
  for (const [k, v] of Object.entries(headers)) {
    const name = k.toLowerCase();
    if (name === "content-length") continue;
    out.append(k, name === "content-security-policy" || name === "content-security-policy-report-only" ? allowNonce(v, nonce) : v);
  }
  return { html: injectIntoHtml(body, tag, xml), headers: out };
}

/** A fresh nonce for one response: 128 random bits, base64. */
function newNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

/**
 * `value`, one Content-Security-Policy header (several policies, comma-separated, when the page sent the header more
 * than once), with each policy letting a <script> carrying `nonce` run. In each, the directive the browser checks a
 * script element against: script-src-elem, and script-src (which browsers without script-src-elem read), else
 * default-src. A list that already runs any inline script ('unsafe-inline' with no nonce, hash or 'strict-dynamic',
 * which would turn it off) stays as it is; 'none' gives way to the nonce. Nothing else changes.
 */
function allowNonce(value: string, nonce: string): string {
  return value
    .split(",")
    .map((policy) => {
      const directives = policy.split(";");
      const names = directives.map((d) => d.trim().split(/[\t\n\f\r ]+/)[0].toLowerCase());
      // A directive named twice counts once, the first time.
      const at = (name: string) => names.indexOf(name);
      const scripts = [at("script-src-elem"), at("script-src")].filter((i) => i >= 0);
      const targets = scripts.length ? scripts : [at("default-src")].filter((i) => i >= 0);
      for (const i of targets) directives[i] = withSource(directives[i], `'nonce-${nonce}'`);
      return directives.join(";");
    })
    .join(",");
}

function withSource(directive: string, source: string): string {
  const [name, ...sources] = directive.trim().split(/[\t\n\f\r ]+/);
  const lower = sources.map((s) => s.toLowerCase());
  const inlineRuns =
    lower.includes("'unsafe-inline'") && !lower.some((s) => s.startsWith("'nonce-") || /^'sha(256|384|512)-/.test(s) || s === "'strict-dynamic'");
  if (inlineRuns) return directive;
  return ` ${[name, ...sources.filter((_, i) => lower[i] !== "'none'"), source].join(" ")}`;
}

/** Puts `script` first in the document's head, or as early as it can (agentPlace). */
function injectIntoHtml(html: string, script: string, xml = false): string {
  const at = agentPlace(html, xml);
  return html.slice(0, at) + script + html.slice(at);
}

const SPACE = /[\t\n\f\r ]/;

/**
 * Where the agent goes in `html`: right after the document's <head> start tag when that is the first thing after
 * <html>, else before whatever comes first (a <meta>, a <script>, text: the parser opens the head for the agent there
 * itself, and for anything before an explicit <head>). Read as the browser's tokenizer reads the start of a document:
 * a byte-order mark, spaces, comments (with their "<!-->" and "--!>" forms), the doctype and bogus comments are passed over,
 * and the tags' attribute values, quoted, may hold ">". Never inside a comment, a script's string or a <template>: it
 * stops at the first other tag, before any of those can start. Never before the doctype, which would put the page in
 * quirks mode. In XHTML (`xml`), never outside the root <html> element.
 */
function agentPlace(html: string, xml = false): number {
  let i = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  let inRoot = -1;
  for (;;) {
    while (i < html.length && SPACE.test(html[i])) i++;
    if (html.startsWith("<!--", i)) {
      const body = i + 4;
      if (html.startsWith(">", body)) i = body + 1;
      else if (html.startsWith("->", body)) i = body + 2;
      else {
        const ends = [html.indexOf("-->", body), html.indexOf("--!>", body)].filter((e) => e >= 0);
        // Unterminated: the rest of the document is that comment.
        if (!ends.length) return inRoot >= 0 ? inRoot : html.length;
        const end = Math.min(...ends);
        i = end + (html.startsWith("-->", end) ? 3 : 4);
      }
      continue;
    }
    if (html[i] === "<" && (html[i + 1] === "!" || html[i + 1] === "?")) {
      // The doctype, or in HTML a bogus comment (<?...>, <![CDATA[...>): to the first ">". In XML a declaration or
      // processing instruction ends at "?>", a CDATA section at "]]>", and a doctype's internal subset may hold ">".
      const close = !xml ? ">" : html[i + 1] === "?" ? "?>" : html.startsWith("<![CDATA[", i) ? "]]>" : html.indexOf("[", i) >= 0 && html.indexOf("[", i) < html.indexOf(">", i) ? "]>" : ">";
      const end = html.indexOf(close, i);
      if (end < 0) return inRoot >= 0 ? inRoot : html.length;
      i = end + close.length;
      continue;
    }
    const tag = /^<(html|head)(?=[\t\n\f\r />]|$)/i.exec(html.slice(i, i + 6));
    if (!tag) break;
    const end = tagEnd(html, i + tag[0].length);
    if (end < 0) break;
    if (tag[1].toLowerCase() === "head") return end;
    inRoot = end;
    i = end;
  }
  return xml && inRoot >= 0 ? inRoot : i;
}

/** The index just past the start tag whose attributes begin at `i`: its ">", outside quoted attribute values. -1 when none. */
function tagEnd(html: string, i: number): number {
  while (i < html.length) {
    const c = html[i];
    if (c === ">") return i + 1;
    if (c === "=") {
      i++;
      while (i < html.length && SPACE.test(html[i])) i++;
      const q = html[i];
      if (q === '"' || q === "'") {
        const close = html.indexOf(q, i + 1);
        if (close < 0) return -1;
        i = close + 1;
        continue;
      }
      continue;
    }
    i++;
  }
  return -1;
}
