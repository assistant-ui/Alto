// Lightbox: every screen of an app as live frames on one canvas, with pins.
// A scene source (src/source.ts) serves the registry and the pages; each
// frame is one of its pages in an iframe, at a device's size, in a scheme.
// Pan by scrolling or dragging, zoom with ⌘/Ctrl-scroll or a pinch (trackpad
// or touch). Press C (or Comment) and click a frame to pin a comment there:
// the page's reporter says what is under the point and sends a crop, and the
// pin goes to the source's feedback endpoint. Pins lists every pin by scene
// with its state.
import { appos } from "appos-client";
import {
  bounds,
  DEVICES,
  fit,
  frameSrc,
  framePoint,
  keepLoaded,
  layout,
  LAYOUT,
  LIVE_ZOOM,
  newPinId,
  normalizeUrl,
  panBy,
  parsePins,
  pinchBy,
  parseRegistry,
  pinsByScene,
  visible,
  wheelPixels,
  wheelZoom,
  zoomAt,
  type Camera,
  type PinState,
  type Placed,
  type Point,
  type Registry,
  type Scheme,
  type Section,
} from "./model";
import { fromUrl, openSource, type Opened, type Source } from "./source";
import "./styles.css";

const KEEP = 24;
const viewport = document.querySelector<HTMLElement>(".viewport")!;
const world = document.querySelector<HTMLElement>(".world")!;
const status = document.querySelector<HTMLElement>(".status")!;
const title = document.querySelector<HTMLElement>(".source-name")!;
const zoomLabel = document.querySelector<HTMLElement>(".zoom")!;
const commentButton = document.querySelector<HTMLButtonElement>("[data-action=comment]")!;
const pinsButton = document.querySelector<HTMLButtonElement>("[data-action=pins]")!;
const panel = document.querySelector<HTMLElement>(".pins-panel")!;
const panelList = panel.querySelector<HTMLElement>(".pins-list")!;
const draft = document.querySelector<HTMLFormElement>(".draft")!;
const draftText = draft.querySelector("textarea")!;
const openForm = document.querySelector<HTMLFormElement>(".open-source")!;

let opened: Opened | undefined;
let source: Source | undefined;
let registry: Registry | undefined;
let schemes: Scheme[] = readSchemes();
let sections: Section[] = [];
let frames: Placed[] = [];
let camera: Camera = { x: 0, y: 0, zoom: 0.2 };
let recent: string[] = [];
let commenting = false;
let using: string | undefined;
let pins: PinState[] = [];
let pending: { frame: Placed; x: number; y: number } | undefined;
/** Pages loading now, and how each one gives its slot back. */
let loading = 0;
const pendingLoad = new WeakMap<HTMLIFrameElement, () => void>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const { style, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (typeof style === "string") node.style.cssText = style;
  node.append(...kids);
  return node;
}

function say(text: string) {
  status.textContent = text;
}

function readSchemes(): Scheme[] {
  try {
    const v = localStorage.getItem("lightbox:schemes");
    if (v === "dark") return ["dark"];
    if (v === "both") return ["light", "dark"];
  } catch {
    /* default */
  }
  return ["light"];
}

// --- The source

/** A request to the source; once more with a fresh URL when a LiveWorker's has expired. */
async function sourceFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const go = () => fetch(new URL(path, source!.url), { ...init, credentials: "omit", cache: "no-store" });
  const res = await go();
  if (res.status === 401 && source?.refresh) {
    source = await source.refresh();
    keepFresh(source);
    return go();
  }
  return res;
}

async function load(src: Source) {
  source = src;
  title.textContent = src.name;
  openForm.hidden = true;
  say(`Loading ${src.name}…`);
  try {
    const res = await sourceFetch("lightbox.json");
    if (!res.ok) throw new Error(`${src.name} answered ${res.status} for lightbox.json.`);
    registry = parseRegistry(await res.json());
  } catch (e) {
    // A fetch that never got an answer: on Chrome, most often Local Network Access (the source is on a private
    // address and the browser's "local network" prompt was declined or never shown).
    const blocked = e instanceof TypeError;
    say(
      blocked
        ? `Couldn't reach ${src.name}. If it is on your local network or tailnet, allow appOS to access your local network (the browser's prompt, or the site settings), then reload.`
        : `Couldn't load the scenes: ${e instanceof Error ? e.message : String(e)}`,
    );
    openForm.hidden = false;
    return;
  }
  title.textContent = registry.name;
  void appos.setTitle(registry.name).catch(() => {});
  commentButton.disabled = !registry.feedback;
  commentButton.title = registry.feedback ? "Comment (C): click a frame to pin feedback there" : "This source takes no pins.";
  pinsButton.hidden = !registry.pins;
  say(registry.scenes.length ? "" : "This source has no scenes.");
  draw(true);
  void refreshPins();
  keepFresh(src);
}

/** A LiveWorker's source URL expires: a new one ten minutes before, so frames that load later still can. */
function keepFresh(src: Source) {
  if (!src.expires || !src.refresh) return;
  setTimeout(
    () =>
      void src.refresh!().then(
        (next) => {
          if (source !== src) return;
          source = next;
          keepFresh(next);
        },
        () => setTimeout(() => keepFresh(src), 60_000),
      ),
    Math.max(60_000, src.expires - Date.now() - 10 * 60_000),
  );
}

// --- The canvas

function draw(refit: boolean) {
  if (!registry || !source) return;
  sections = layout(registry.scenes, schemes);
  frames = sections.flatMap((s) => s.frames);
  for (const iframe of world.querySelectorAll("iframe")) pendingLoad.get(iframe)?.();
  world.replaceChildren(
    ...sections.map((s) => el("div", { className: "section-title", style: `left:${s.x}px;top:${s.y + LAYOUT.header / 2}px` }, s.surface)),
    ...frames.map((f) => {
      const box = el("div", { className: "frame", style: `left:${f.x}px;top:${f.y}px;width:${f.width}px;height:${f.height}px` });
      box.dataset.frame = f.id;
      box.dataset.scheme = f.scheme;
      const label = el("div", { className: "frame-label", style: `max-width:${f.width}px` }, el("strong", {}, f.scene.title), el("span", {}, `${DEVICES[f.device].label} · ${f.scheme}`));
      const hit = el("div", { className: "hit", title: f.scene.note ?? f.scene.title });
      hit.dataset.hit = f.id;
      box.append(label, el("div", { className: "placeholder" }, f.scene.title), hit);
      return box;
    }),
  );
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-schemes]")) b.setAttribute("aria-pressed", String(b.dataset.schemes === schemes.join("+")));
  if (refit && frames[0]) {
    // The first row's first few scenes, readable; the rest is a scroll away.
    const first = frames.filter((f) => f.y === frames[0]!.y && f.x < frames[0]!.x + 6000);
    camera = fit(bounds(first), viewport.clientWidth, viewport.clientHeight);
  }
  drawPins();
  apply();
}

let queued = false;
function apply() {
  world.style.transform = `translate(${-camera.x * camera.zoom}px, ${-camera.y * camera.zoom}px) scale(${camera.zoom})`;
  world.style.setProperty("--inv", String(1 / camera.zoom));
  zoomLabel.textContent = `${Math.round(camera.zoom * 100)}%`;
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    loadVisible();
  });
}

/** Pages loading at once: a canvas of live pages starts a few at a time, nearest the middle of the screen first. */
const AT_ONCE = 6;

function loadVisible() {
  if (!source) return;
  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  const mid = { x: camera.x + vw / 2 / camera.zoom, y: camera.y + vh / 2 / camera.zoom };
  const near = (f: Placed) => Math.hypot(f.x + f.width / 2 - mid.x, f.y + f.height / 2 - mid.y);
  const onScreen = camera.zoom < LIVE_ZOOM ? [] : visible(camera, vw, vh, frames).sort((a, b) => near(a) - near(b)).map((f) => f.id);
  recent = [...new Set([...onScreen, ...recent])].slice(0, 200);
  const keep = keepLoaded(onScreen, recent, KEEP);
  if (using && !keep.includes(using)) keep.unshift(using);
  const wanted = new Set(keep);
  for (const box of world.querySelectorAll<HTMLElement>(".frame[data-loaded]")) {
    if (wanted.has(box.dataset.frame!)) continue;
    const iframe = box.querySelector("iframe");
    if (iframe) pendingLoad.get(iframe)?.();
    iframe?.remove();
    delete box.dataset.loaded;
    delete box.dataset.ready;
  }
  for (const id of keep) {
    if (loading >= AT_ONCE) break;
    const box = world.querySelector<HTMLElement>(`[data-frame="${CSS.escape(id)}"]`);
    const f = frames.find((x) => x.id === id);
    if (!box || !f || box.dataset.loaded !== undefined) continue;
    const iframe = el("iframe", { src: frameSrc(source.url, f.scene, f.device, f.scheme), title: `${f.scene.title}, ${f.device}, ${f.scheme}`, referrerPolicy: "no-referrer" });
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    // A source on a private address (nomOS on a tailnet): the frame's navigation is a local network request too.
    iframe.allow = "local-network-access";
    iframe.width = String(f.width);
    iframe.height = String(f.height);
    loading++;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      pendingLoad.delete(iframe);
      loading--;
      if (iframe.isConnected) box.dataset.ready = "";
      apply();
    };
    pendingLoad.set(iframe, done);
    iframe.addEventListener("load", done, { once: true });
    setTimeout(done, 20_000);
    box.insertBefore(iframe, box.querySelector(".hit"));
    box.dataset.loaded = "";
  }
}

function fitAll() {
  camera = fit(bounds(frames), viewport.clientWidth, viewport.clientHeight);
  apply();
}

function focusOn(f: Placed, point?: { x: number; y: number }) {
  const zoom = Math.min(1, (viewport.clientWidth - 96) / f.width, (viewport.clientHeight - 96) / f.height);
  const cx = f.x + (point?.x ?? f.width / 2);
  const cy = f.y + (point?.y ?? f.height / 2);
  camera = { x: cx - viewport.clientWidth / 2 / zoom, y: cy - viewport.clientHeight / 2 / zoom, zoom };
  apply();
}

// --- Pins

async function refreshPins() {
  if (!registry?.pins) return;
  try {
    const res = await sourceFetch(registry.pins);
    if (res.ok) pins = parsePins(await res.json());
  } catch {
    /* keep what we have */
  }
  drawPins();
}

function drawPins() {
  for (const m of world.querySelectorAll(".pin")) m.remove();
  for (const p of pins) {
    const box = world.querySelector<HTMLElement>(`[data-frame="${CSS.escape(`${p.scene}@${p.device}-${p.scheme}`)}"]`);
    if (!box) continue;
    const marker = el("button", { type: "button", className: `pin ${p.state}`, style: `left:${p.x}px;top:${p.y}px`, title: `${p.comment}\n${p.label}` });
    marker.dataset.pin = p.id;
    marker.addEventListener("click", (e) => {
      e.stopPropagation();
      showPanel(true);
      panelList.querySelector(`[data-pin-item="${CSS.escape(p.id)}"]`)?.scrollIntoView({ block: "nearest" });
    });
    box.append(marker);
  }
  for (const box of world.querySelectorAll<HTMLElement>(".frame")) {
    const n = pins.filter((p) => `${p.scene}@${p.device}-${p.scheme}` === box.dataset.frame).length;
    box.querySelector(".frame-pins")?.remove();
    if (n) box.querySelector(".frame-label")!.append(el("span", { className: "frame-pins" }, ` · ${n} ${n === 1 ? "pin" : "pins"}`));
  }
  pinsButton.textContent = pins.length ? `Pins (${pins.length})` : "Pins";
  if (!registry) return;
  const groups = pinsByScene(registry.scenes, pins);
  panelList.replaceChildren(
    ...(groups.length
      ? groups.map((g) =>
          el(
            "section",
            { className: "pin-scene", ariaLabel: g.scene.title },
            el("h3", {}, el("span", {}, g.scene.title), el("span", { className: "surface" }, g.scene.surface)),
            el(
              "ul",
              {},
              ...g.pins.map((p) => {
                const item = el(
                  "li",
                  { className: "pin-item" },
                  el("p", { className: "comment" }, p.comment),
                  el(
                    "div",
                    { className: "meta" },
                    el("span", { className: `state ${p.state}` }, p.label),
                    el("span", {}, `${DEVICES[p.device].label} · ${p.scheme}`),
                    ...(p.url ? [el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, "Thread")] : []),
                  ),
                );
                item.dataset.pinItem = p.id;
                item.addEventListener("click", (e) => {
                  if ((e.target as HTMLElement).closest("a")) return;
                  const f = frames.find((x) => x.id === `${p.scene}@${p.device}-${p.scheme}`);
                  if (f) focusOn(f, p);
                });
                return item;
              }),
            ),
          ),
        )
      : [el("p", { className: "empty" }, registry.feedback ? "No pins yet. Press C and click a frame." : "This source takes no pins.")]),
  );
}

function showPanel(open = panel.hidden) {
  panel.hidden = !open;
  pinsButton.setAttribute("aria-pressed", String(open));
  if (open) void refreshPins();
}

function setCommenting(on: boolean) {
  commenting = on && !!registry?.feedback;
  document.body.classList.toggle("commenting", commenting);
  commentButton.setAttribute("aria-pressed", String(commenting));
  if (!commenting) closeDraft();
}

function openDraft(f: Placed, x: number, y: number, clientX: number, clientY: number) {
  pending = { frame: f, x, y };
  world.querySelector(".pin.pending")?.remove();
  const box = world.querySelector<HTMLElement>(`[data-frame="${CSS.escape(f.id)}"]`)!;
  box.append(el("div", { className: "pin pending", style: `left:${x}px;top:${y}px` }));
  draft.hidden = false;
  const r = viewport.getBoundingClientRect();
  draft.style.left = `${Math.min(clientX - r.left + 16, r.width - 336)}px`;
  draft.style.top = `${Math.min(clientY - r.top + 16, r.height - 200)}px`;
  draft.querySelector(".draft-where")!.textContent = `${f.scene.title} · ${DEVICES[f.device].label} · ${f.scheme} · ${x},${y}`;
  draftText.value = "";
  draftText.focus();
}

function closeDraft() {
  pending = undefined;
  draft.hidden = true;
  world.querySelector(".pin.pending")?.remove();
}

type Report = { element?: { element: string; text: string; path: string }; crop?: string };

/** Asks the frame's page (its reporter) what is under the point, and for a crop; {} when it doesn't answer. */
function inspect(iframe: HTMLIFrameElement, x: number, y: number, timeout = 15_000): Promise<Report> {
  const id = newPinId();
  const target = iframe.contentWindow;
  if (!target) return Promise.resolve({});
  return new Promise((resolve) => {
    const done = (r: Report) => {
      removeEventListener("message", on);
      clearTimeout(timer);
      resolve(r);
    };
    const on = (e: MessageEvent) => {
      const d = e.data as { type?: string; id?: string; element?: Record<string, unknown>; crop?: unknown } | null;
      if (e.source !== target || d?.type !== "lightbox:inspected" || d.id !== id) return;
      const el = d.element;
      const element = el && typeof el.element === "string" ? { element: el.element.slice(0, 200), text: String(el.text ?? "").slice(0, 200), path: String(el.path ?? "").slice(0, 600) } : undefined;
      const crop = typeof d.crop === "string" && d.crop.startsWith("data:image/png;base64,") && d.crop.length < 5_000_000 ? d.crop : undefined;
      done({ ...(element && { element }), ...(crop && { crop }) });
    };
    const timer = setTimeout(() => done({}), timeout);
    addEventListener("message", on as EventListener);
    target.postMessage({ type: "lightbox:inspect", id, x, y }, new URL(iframe.src).origin);
  });
}

async function send(comment: string) {
  if (!pending || !registry?.feedback || !comment.trim()) return;
  const { frame: f, x, y } = pending;
  const submit = draft.querySelector<HTMLButtonElement>("button[type=submit]")!;
  submit.disabled = true;
  say("Reading the spot…");
  try {
    const iframe = world.querySelector<HTMLIFrameElement>(`[data-frame="${CSS.escape(f.id)}"] iframe`);
    const report = iframe ? await inspect(iframe, x, y) : {};
    say("Sending…");
    const pin = { id: newPinId(), scene: f.scene.id, device: f.device, scheme: f.scheme, x, y, comment: comment.trim(), ...(report.element && { element: report.element }) };
    const res = await sourceFetch(registry.feedback, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin, ...(report.crop && { crop: report.crop }) }) });
    const body = (await res.json().catch(() => ({}))) as { pin?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `${registry.name} answered ${res.status}.`);
    const [sent] = parsePins({ pins: [body.pin ?? { ...pin, state: "open", label: "Sent" }] });
    if (sent) pins = [sent, ...pins.filter((p) => p.id !== sent.id)];
    closeDraft();
    drawPins();
    say(`Sent to ${registry.name}${report.crop ? ", with a crop" : ""}.`);
  } catch (e) {
    say(`Couldn't send: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    submit.disabled = false;
  }
}

// --- Input

// One pointer drags the canvas; two (fingers on a touch screen) pinch it.
const pointers = new Map<number, Point>();
viewport.addEventListener("pointerdown", (e) => {
  const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
  if (commenting && hit && !pointers.size) {
    const f = frames.find((x) => x.id === hit.dataset.hit);
    if (!f) return;
    const p = framePoint(hit.getBoundingClientRect(), f, e.clientX, e.clientY);
    openDraft(f, p.x, p.y, e.clientX, e.clientY);
    return;
  }
  if ((e.target as HTMLElement).closest(".pin, .draft, .open-source, iframe")) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  pointers.set(e.pointerId, local(e));
  viewport.setPointerCapture(e.pointerId);
  viewport.classList.add("dragging");
});
viewport.addEventListener("pointermove", (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const next = local(e);
  const [a, b] = [...pointers.keys()];
  if (pointers.size === 1) camera = panBy(camera, next.x - prev.x, next.y - prev.y);
  else if (e.pointerId === a || e.pointerId === b) {
    const from: [Point, Point] = [pointers.get(a!)!, pointers.get(b!)!];
    const to: [Point, Point] = e.pointerId === a ? [next, from[1]] : [from[0], next];
    camera = pinchBy(camera, from, to);
  }
  pointers.set(e.pointerId, next);
  apply();
});
const endDrag = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (!pointers.size) viewport.classList.remove("dragging");
};
viewport.addEventListener("pointerup", endDrag);
viewport.addEventListener("pointercancel", endDrag);

/** A point in the viewport's own pixels. */
function local(e: { clientX: number; clientY: number }): Point {
  const r = viewport.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

// Scroll pans; a trackpad pinch (ctrl+wheel in Chrome and Firefox) and
// ⌘/Ctrl-scroll zoom at the pointer. Not passive, so the page never zooms.
viewport.addEventListener(
  "wheel",
  (e) => {
    if ((e.target as HTMLElement).closest(".draft")) return;
    e.preventDefault();
    const p = local(e);
    camera =
      e.ctrlKey || e.metaKey
        ? zoomAt(camera, p.x, p.y, wheelZoom(e.deltaY, e.deltaMode))
        : panBy(camera, -wheelPixels(e.deltaX, e.deltaMode), -wheelPixels(e.deltaY, e.deltaMode));
    apply();
  },
  { passive: false },
);
// Safari's trackpad pinch: gesture events, with the scale since the gesture began.
// On a touch screen Safari sends them too, alongside the pointers that already pinch.
let gestureScale = 1;
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };
viewport.addEventListener("gesturestart", (e) => {
  e.preventDefault();
  gestureScale = 1;
});
viewport.addEventListener("gesturechange", (e) => {
  e.preventDefault();
  const g = e as GestureEvent;
  if (!(g.scale > 0) || pointers.size > 1) return;
  const p = local(g);
  camera = zoomAt(camera, p.x, p.y, g.scale / gestureScale);
  gestureScale = g.scale;
  apply();
});
viewport.addEventListener("gestureend", (e) => e.preventDefault());
// Double-click a frame to use it; Esc to leave it.
viewport.addEventListener("dblclick", (e) => {
  const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
  if (!hit || commenting) return;
  for (const b of world.querySelectorAll(".frame.using")) b.classList.remove("using");
  using = hit.dataset.hit;
  hit.parentElement!.classList.add("using");
  loadVisible();
});
addEventListener("keydown", (e: KeyboardEvent) => {
  const typing = (e.target as HTMLElement).closest("textarea, input");
  if (e.key === "Escape") {
    if (!draft.hidden) closeDraft();
    else if (using) {
      world.querySelector(".frame.using")?.classList.remove("using");
      using = undefined;
    } else setCommenting(false);
  } else if (!typing && !e.metaKey && !e.ctrlKey && (e.key === "c" || e.key === "C")) setCommenting(!commenting);
});

draft.addEventListener("submit", (e) => {
  e.preventDefault();
  void send(draftText.value);
});
draftText.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void send(draftText.value);
  }
});
draft.querySelector("[data-action=cancel]")!.addEventListener("click", closeDraft);
commentButton.addEventListener("click", () => setCommenting(!commenting));
pinsButton.addEventListener("click", () => showPanel());
document.querySelector("[data-action=fit]")!.addEventListener("click", fitAll);
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-schemes]"))
  b.addEventListener("click", () => {
    schemes = b.dataset.schemes!.split("+") as Scheme[];
    try {
      localStorage.setItem("lightbox:schemes", schemes.length === 2 ? "both" : schemes[0]!);
    } catch {
      /* this launch only */
    }
    draw(false);
  });
openForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const url = normalizeUrl(openForm.querySelector("input")!.value);
  if (!url) return say("That isn't an http(s) URL.");
  opened?.save(url);
  void load(fromUrl(url));
});
addEventListener("resize", apply);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refreshPins();
});
setInterval(() => document.visibilityState === "visible" && !panel.hidden && void refreshPins(), 60_000);

// --- Start

openSource().then(
  (o) => {
    opened = o;
    if (o.source) return load(o.source);
    say("");
    openForm.hidden = false;
    openForm.querySelector("input")!.focus();
  },
  (e: unknown) => {
    say(`Couldn't open the scenes: ${e instanceof Error ? e.message : String(e)}`);
    openForm.hidden = false;
  },
);
