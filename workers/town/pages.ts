// alto.town's pages: HTML drawn here and nowhere else, with no script, image or font. What a person wrote (an app's
// name, description and version) goes in as text, on one line, through `html`, which escapes every value.
import { firstLetter } from "alto-ui/first-letter";
import { cleanText } from "../../packages/protocol/src/shown-name";
import { TOWN, townPage } from "../cloud/town-did";
import type { ShownApp } from "../cloud/apps/publishing/mint";

const ALTO = "https://alto-os.com";
const CONTACT = "contact@assistant-ui.com";

/** Markup made here. A plain string is never markup. */
class Html {
  constructor(readonly text: string) {}
}
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
type Value = string | Html | Html[] | undefined;
const put = (v: Value): string => (v === undefined ? "" : v instanceof Html ? v.text : Array.isArray(v) ? v.map(put).join("") : v.replace(/[&<>"']/g, (c) => ESCAPES[c]!));
const html = (parts: TemplateStringsArray, ...values: Value[]): Html => new Html(parts.reduce((out, part, i) => out + put(values[i - 1]) + part));

// The shell's design in the few rules these pages need.
export const STYLE = `:root{color-scheme:light dark;--bg:#fff;--ink:#171717;--muted:#686868;--line:#eee;--fill:#f3f3f3;--solid:#303030;--on:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--ink:#ededed;--muted:#8f8f8f;--line:#262626;--fill:#1c1c1c;--solid:#ededed;--on:#0a0a0a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/20px system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:560px;min-height:100vh;min-height:100dvh;margin:0 auto;padding:72px 24px 32px;display:flex;flex-direction:column}
@media(max-width:480px){main{padding:40px 16px 24px}}
h1{margin:0;font-size:24px;line-height:30px;font-weight:500;letter-spacing:-.01em}
p{margin:8px 0 0}a{color:inherit}.muted,footer{color:var(--muted)}
header{display:flex;align-items:center;gap:16px}header p{margin:2px 0 0}header>div{min-width:0}
.tile{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:22.5%;background:var(--fill);font-size:17px;overflow:hidden}
header .tile{width:64px;height:64px;font-size:27px}
ul{list-style:none;margin:28px 0 0;padding:0;border-top:1px solid var(--line)}
li a{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);text-decoration:none}
li a:hover b{text-decoration:underline;text-underline-offset:2px}li span:last-child{min-width:0}b{font-weight:500}li small{display:block;font-size:13px;line-height:18px;color:var(--muted)}
.says{margin-top:24px}.says:empty{display:none}
.button{align-self:flex-start;margin-top:24px;padding:8px 18px;border-radius:999px;background:var(--solid);color:var(--on);text-decoration:none}
a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
footer{margin-top:auto;padding-top:56px;font-size:13px;line-height:18px}`;

function page(title: string, body: Html): string {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>${new Html(STYLE)}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`.text;
}

const line = (v: string | undefined, max: number) => cleanText(v, max);
const appName = (app: ShownApp) => line(app.name, 60) ?? app.slug;
const tile = (name: string) => html`<span class="tile" aria-hidden="true">${firstLetter(name)}</span>`;
const report = (what: string) => html`<a href="mailto:${CONTACT}?subject=${encodeURIComponent(`Report ${what}`)}">Report</a>`;

export function personPage(name: string, apps: ShownApp[]): string {
  const host = `${name}.${TOWN}`;
  return page(
    host,
    html`<header>${tile(name)}<div><h1>${host}</h1><p class="muted">${apps.length === 1 ? "1 app" : `${apps.length} apps`} on Alto</p></div></header>
<ul>
${apps.map((app) => html`<li><a href="/apps/${app.slug}">${tile(appName(app))}<span><b>${appName(app)}</b><small>${line(app.description, 140)}</small></span></a></li>
`)}</ul>
<footer>Published by the person behind this name. Not reviewed by Alto. ${report(host)}</footer>`,
  );
}

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function appPage(name: string, app: ShownApp): string {
  const host = `${name}.${TOWN}`;
  const title = appName(app);
  return page(
    `${title} by ${host}`,
    html`<header>${tile(title)}<div><h1>${title}</h1><p class="muted">By <a href="/">${host}</a></p></div></header>
<p class="says">${line(app.description, 200)}</p>
<a class="button" href="${ALTO}/a/${app.did}">Open in Alto</a>
<p class="muted">Version ${line(app.version, 40)}, ${day(app.updated)}</p>
<footer>Not reviewed by Alto. It opens in a sandbox, apart from your other apps. ${report(townPage(name, app.slug).slice("https://".length))}</footer>`,
  );
}

/** One page for every address that is nothing, so it says nothing of why: no such name, not published, taken down. */
export function nothingPage(): string {
  return page("Nothing here", html`<h1>Nothing here</h1><p class="muted">There is no page at this address.</p>`);
}
