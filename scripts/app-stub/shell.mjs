import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "../..");

/** The stand-in shell's page: the app's page at `src` framed, its embeds served by unstable_serveEmbeds. */
export function stubShell(src, by, files) {
  const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${by.name.replace(/[<&]/g, "")} in the stub's shell</title>
<style>html, body { margin: 0; height: 100%; } iframe { border: 0; display: block; width: 100%; height: 100%; }</style>
<iframe class="app" src="${src.replace(/"/g, "&quot;")}"></iframe>
<script type="module">
import { unstable_serveEmbeds } from "/@fs${join(repo, "packages/shell/src/embeds.ts")}";
import { fileToEmbed } from "/@fs${join(repo, "workers/dashboard/src/runtime/sandbox/embed-file.ts")}";
const by = ${json(by)};
const files = ${json(files)};
const frame = document.querySelector("iframe.app");
const post = (msg) => frame.contentWindow?.postMessage(msg, "*");
const answer = (to, d, body) => to.postMessage({ type: d.type + ":reply", id: d.id, ...body }, "*");
const refusal = { error: "unavailable", message: "The stub's shell doesn't do that." };
// The files' frames it shows, each with what embeds.ts gave it.
const shown = new Set();
const embeds = unstable_serveEmbeds(frame, by, post, {
  find: async (did) => (files[did] ? { ...(await (await fetch(new URL("/__alto/manifest", files[did]))).json()).alto, did } : null),
  mount(box, app, path, embed, { loaded }) {
    const f = document.createElement("iframe");
    f.src = new URL(path, files[app.did]).href;
    box.append(f);
    f.addEventListener("load", () => loaded(true), { once: true });
    const page = { f, embed };
    shown.add(page);
    return () => (shown.delete(page), f.remove());
  },
  report: (text) => console.warn("[stub shell]", text),
  async openFile(box, address, embed, { loaded, refuse }) {
    const url = files[address];
    const frame = (src) => {
      const f = document.createElement("iframe");
      f.src = src;
      box.append(f);
      f.addEventListener("load", () => loaded(true), { once: true });
      return f;
    };
    if (/^(use|try):/.test(address) && url) {
      const f = frame(url);
      return () => f.remove();
    }
    // One to see runs as a viewer, whatever its app says of other apps showing its files (inline-frames.ts SEE).
    const see = /^(see|pic):/.test(address);
    let origin = location.origin;
    try {
      origin = new URL(address).origin;
    } catch {}
    // As Alto's shell finds it (inline-frames.ts embedShell): the cloud's file at the address, then the app that opens it.
    const file = see ? (url ? { role: "viewer" } : { refused: "The stub was given no file for it." }) : await fileToEmbed(address, {
      origin,
      resolve: async () => {
        if (!url) throw Object.assign(new Error("not-found"), { code: "not-found" });
        return { app: "stub", id: "stub", role: new URL(url).searchParams.get("role") ?? "owner" };
      },
      app: async () => ({ ...(await (await fetch(new URL("/__alto/manifest", url))).json()).alto }),
    });
    if ("refused" in file) {
      refuse(file.refused);
      return () => {};
    }
    // The role it runs as is the shell's, whatever the person's: the stub's page reads it from ?role.
    const src = new URL(url);
    src.searchParams.set("role", file.role);
    const f = frame(src.href);
    const page = { f, embed };
    shown.add(page);
    const off = embed.selection.subscribe(() => f.contentWindow?.postMessage({ type: "alto:selection", selection: embed.selection.get() }, "*"));
    return () => (off(), shown.delete(page), f.remove());
  },
});
frame.addEventListener("load", () => embeds.reset());
addEventListener("message", (e) => {
  const d = e.data;
  if (!d || typeof d.type !== "string") return;
  if (e.source === frame.contentWindow) {
    if (d.type === "alto:embed" || d.type === "alto:embed-end" || d.type === "alto:selection") return embeds.handle(d);
    if (d.id !== undefined) answer(e.source, d, d.type === "alto:hello" ? { did: by.did, name: by.name, version: "0" } : refusal);
    return;
  }
  const page = [...shown].find((p) => p.f.contentWindow === e.source);
  if (!page) return;
  if (d.type === "alto:embed-size" && typeof d.height === "number") return page.embed.onSize(Math.round(d.height));
  if (d.id === undefined) return;
  if (d.type !== "alto:hello") return answer(e.source, d, refusal);
  answer(e.source, d, { did: "stub", name: "", version: "0", embedded: { app: page.embed.by, ...(page.embed.role && { role: page.embed.role }) }, selection: page.embed.selection.get() });
});
</script>
`;
}
