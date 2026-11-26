// Files (01-spec/01-app-files.md, "The Files app"): every app's files,
// grouped by host, then by app, with where each is stored and its size.
// "Open in <app>" asks the shell to open the file in its own app; a file open
// to the web has "Close to web" (appos.files.closeOpenWeb). It reads only what
// appos.files.all() gives, which the shell gives this app alone.
import { appos, CloudError, type FileIndex } from "appos-client";
import { fileMeta, groupFiles, hostMeta } from "./group";
import "./styles.css";

const status = document.querySelector<HTMLElement>(".status")!;
const list = document.querySelector<HTMLElement>(".hosts")!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...kids: (Node | string)[]) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

function appIcon(name: string, icon?: string) {
  if (icon) return el("img", { className: "icon", src: icon, alt: "" });
  return el("span", { className: "icon monogram", ariaHidden: "true" }, name.slice(0, 1).toUpperCase());
}

function render(index: FileIndex) {
  const hosts = groupFiles(index);
  status.textContent = index.files.length ? "" : "No files yet. Open an app to make one.";
  list.replaceChildren(
    ...hosts.map((h) =>
      el(
        "section",
        { className: "host", ariaLabel: h.label },
        el("h2", {}, el("span", {}, h.label), el("span", { className: "host-meta" }, hostMeta(h))),
        ...(h.apps.length === 0
          ? [el("p", { className: "empty" }, "No files here.")]
          : h.apps.map((a) =>
              el(
                "div",
                { className: "app" },
                el("h3", {}, appIcon(a.name, a.icon), el("span", {}, a.name)),
                el(
                  "ul",
                  { ariaLabel: `${a.name} files on ${h.label}` },
                  ...a.files.map((f) => {
                    const open = el("button", { type: "button", className: "open" }, `Open in ${a.name}`);
                    open.addEventListener("click", () => {
                      open.disabled = true;
                      appos.files.openInApp(f.key).then(
                        () => (open.disabled = false),
                        (e: Error) => {
                          open.disabled = false;
                          status.textContent = `Couldn't open ${f.title}: ${e.message}`;
                        },
                      );
                    });
                    const actions = el("div", { className: "file-actions" }, open);
                    if (f.openWeb) {
                      const close = el("button", { type: "button", className: "open", ariaLabel: `Close ${f.title} to the web` }, "Close to web");
                      close.addEventListener("click", () => {
                        close.disabled = true;
                        appos.files.closeOpenWeb(f.key).then(
                          () => void load(),
                          (e: Error) => {
                            close.disabled = false;
                            status.textContent = `Couldn't close ${f.title}: ${e.message}`;
                          },
                        );
                      });
                      actions.prepend(close);
                    }
                    return el(
                      "li",
                      { className: "file" },
                      el("div", { className: "file-text" }, el("span", { className: "title" }, f.title), el("span", { className: "meta" }, fileMeta(f))),
                      actions,
                    );
                  }),
                ),
              ),
            )),
      ),
    ),
  );
}

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  try {
    render(await appos.files.all());
  } catch (e) {
    list.replaceChildren();
    status.textContent =
      e instanceof CloudError && e.code === "forbidden"
        ? "Only the Files app from the App Store can list your files."
        : `Couldn't list your files: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    loading = false;
  }
}

document.querySelector("[data-action=refresh]")!.addEventListener("click", () => void load());
// Back from another app: what changed there.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void load();
});
void load();
