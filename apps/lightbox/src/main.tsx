// Lightbox: every screen of an app as live frames on one canvas, with pins.
// A scene source (src/source.ts) serves the registry and the pages; each
// frame is one of its pages in an iframe, at a device's size, in a scheme.
// Pan by scrolling or dragging, zoom with ⌘/Ctrl-scroll or a pinch (trackpad
// or touch). Press C (or Comment) and click a frame to pin a comment there:
// the page's reporter says what is under the point and sends a crop, and the
// pin goes to the source's feedback endpoint. Pins lists every pin by scene
// with its state.
// The bar, the forms and Pins are React on alto-ui, as nomOS and the Board are.
// The canvas (frames, their pages and pins) is drawn straight into the DOM:
// it moves with every pointer event, and its pages load a few at a time.
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { Button, cn, Input, SEGMENT, SEGMENT_ON, SEGMENTS, Textarea } from "alto-ui";
import { commitFirst, escapes } from "alto-ui/keys";
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  bounds,
  DEVICES,
  fit,
  frameId,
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

const KEEP = 24;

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
/** The spot being commented on, and the last comment sent from it: sent again unchanged, it goes as the same pin. */
let pending: { frame: Placed; x: number; y: number; report?: Promise<Report>; sent?: { comment: string; id: string } } | undefined;
/** Pins this page sent: a read of the source's pins that started before one is older than what shows. */
let pinsSent = 0;
/** Reads of the source's pins started, and the one whose list shows: an older read that finishes later doesn't. */
let pinsRead = 0;
let pinsShown = 0;
/** The newest read that has answered, which `pinsFailed` is from. */
let pinsAnswered = 0;
/** The latest read of the pins failed: with none shown, Pins says so rather than that there are none. */
let pinsFailed = false;
/** Pages loading now, and how each one gives its slot back. */
let loading = 0;
const pendingLoad = new WeakMap<HTMLIFrameElement, () => void>();

/** What the bar, the forms and Pins show. */
let title = "Lightbox";
let status = "Loading…";
let asking = false;
/** What the open form shows: what was typed into it (kept when the source it named didn't load), else the file's URL. */
let typedUrl = "";
let panelOpen = false;
let sending = false;
/** The comment being written: where its box stands in the viewport, and what it's on. */
let draft: { n: number; left: number; top: number; where: string } | undefined;
let drafts = 0;

const snapshot = () => ({ title, status, asking, panelOpen, sending, draft, schemes, commenting, pins, pinsFailed, registry, typed: !!source && !source.refresh });
let shown = snapshot();
const redraws = new Set<() => void>();
function redraw() {
  shown = snapshot();
  for (const r of redraws) r();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const { style, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (typeof style === "string") node.style.cssText = style;
  node.append(...kids);
  return node;
}

function say(text: string) {
  status = text;
  redraw();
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
  // A URL the file keeps (not a host's signed one): the form starts from it, to fix it or point at another.
  if (!src.refresh) typedUrl ||= src.url;
  title = src.name;
  asking = false;
  say(`Loading ${src.name}…`);
  try {
    const res = await sourceFetch("lightbox.json");
    if (!res.ok) throw new Error(`${src.name} answered ${res.status} for lightbox.json.`);
    registry = parseRegistry(await res.json(), src.url);
  } catch (e) {
    // A fetch that never got an answer: on Chrome, most often Local Network Access (the source is on a private
    // address and the browser's "local network" prompt was declined or never shown).
    const blocked = e instanceof TypeError;
    asking = true;
    say(
      blocked
        ? `Couldn't reach ${src.name}. If it's on your local network, allow local network access for Alto, then reload.`
        : `Couldn't load the scenes: ${e instanceof Error ? e.message : String(e)}`,
    );
    return;
  }
  title = registry.name;
  void alto.setTitle(registry.name).catch(() => {});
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

// --- The canvas: the viewport, the world it moves, and the zoom in the bar (set on every move, so not redrawn by React).

let viewport!: HTMLElement;
let world!: HTMLElement;
let zoomLabel!: HTMLElement;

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
      const hit = el("button", { type: "button", className: "hit", title: f.scene.note ?? f.scene.title, ariaLabel: `${f.scene.title}, ${DEVICES[f.device].label}, ${f.scheme}` });
      hit.dataset.hit = f.id;
      box.append(label, el("div", { className: "placeholder" }, f.scene.title), hit);
      return box;
    }),
  );
  // The frame in use keeps its place in the new boxes, or stops being in use when it isn't drawn now.
  const usedBox = using && world.querySelector(`[data-frame="${CSS.escape(using)}"]`);
  if (usedBox) usedBox.classList.add("using");
  else using = undefined;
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
  zoomLabel.textContent = registry ? `${Math.round(camera.zoom * 100)}%` : "";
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
    // A page off the source's origin stays a placeholder.
    const src = frameSrc(source.url, f.scene, f.device, f.scheme);
    if (!src) continue;
    const iframe = el("iframe", { src, title: `${f.scene.title}, ${f.device}, ${f.scheme}`, referrerPolicy: "no-referrer" });
    iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    // Out of the tab order and the pointer's way until the frame is in use (use()).
    iframe.inert = f.id !== using;
    // A host's source on a private address (nomOS on a tailnet): the frame's navigation is a local network request too.
    // Only a host-served source (one with refresh) gets it: a link can name any host, so a URL is never taken as local.
    if (source.refresh) iframe.allow = "local-network-access";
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
  // On a narrow screen Pins covers the bottom of the canvas: center in what is left above it.
  const r = viewport.getBoundingClientRect();
  const panel = document.querySelector("aside[aria-label=Pins]")?.getBoundingClientRect();
  const covered = panel && panel.left < r.right && panel.right > r.left && panel.top > r.top ? Math.max(0, r.bottom - panel.top) : 0;
  const height = viewport.clientHeight - covered;
  // 48px of margin a side, but never more than half of what is left (a short window): the zoom stays above zero.
  const room = (n: number) => Math.max(1, n / 2, n - 96);
  const zoom = Math.max(0.02, Math.min(1, room(viewport.clientWidth) / f.width, room(height) / f.height));
  const cx = f.x + (point?.x ?? f.width / 2);
  const cy = f.y + (point?.y ?? f.height / 2);
  camera = { x: cx - viewport.clientWidth / 2 / zoom, y: cy - height / 2 / zoom, zoom };
  apply();
}

function setSchemes(next: Scheme[]) {
  schemes = next;
  try {
    localStorage.setItem("lightbox:schemes", schemes.length === 2 ? "both" : schemes[0]!);
  } catch {
    /* this launch only */
  }
  redraw();
  draw(false);
}

// --- Pins

async function refreshPins() {
  if (!registry?.pins) return;
  const sentBefore = pinsSent;
  const read = ++pinsRead;
  try {
    const res = await sourceFetch(registry.pins);
    const list = res.ok ? parsePins(await res.json()) : undefined;
    // Whether the pins could be read is told by the newest read that has answered, as the list is: an older one
    // answering late says nothing about now.
    if (read > pinsAnswered) [pinsAnswered, pinsFailed] = [read, !list];
    // Checked once its body is in, which can come long after its headers: by then this page may have sent a pin, or a
    // newer read may show already.
    if (list && pinsSent === sentBefore && read > pinsShown) {
      pins = list;
      pinsShown = read;
    }
  } catch {
    /* keep what we have */
    if (read > pinsAnswered) [pinsAnswered, pinsFailed] = [read, true];
  }
  drawPins();
}

/** The pins on the canvas, and each frame's count; Pins (React) reads `pins` too. */
function drawPins() {
  for (const m of world.querySelectorAll(".pin")) m.remove();
  for (const p of pins) {
    const box = world.querySelector<HTMLElement>(`[data-frame="${CSS.escape(frameId(p.scene, p.device, p.scheme))}"]`);
    if (!box) continue;
    const marker = el("button", { type: "button", className: `pin ${p.state}`, style: `left:${p.x}px;top:${p.y}px`, title: `${p.comment}\n${p.label}` });
    marker.dataset.pin = p.id;
    marker.addEventListener("click", (e) => {
      e.stopPropagation();
      showPanel(true);
      requestAnimationFrame(() => document.querySelector(`[data-pin-item="${CSS.escape(p.id)}"]`)?.scrollIntoView({ block: "nearest" }));
    });
    box.append(marker);
  }
  for (const box of world.querySelectorAll<HTMLElement>(".frame")) {
    const n = pins.filter((p) => frameId(p.scene, p.device, p.scheme) === box.dataset.frame).length;
    box.querySelector(".frame-pins")?.remove();
    if (n) box.querySelector(".frame-label")!.append(el("span", { className: "frame-pins" }, ` · ${n} ${n === 1 ? "pin" : "pins"}`));
  }
  redraw();
}

function showPanel(open = !panelOpen) {
  panelOpen = open;
  redraw();
  if (open) void refreshPins();
}

/** The comment's text box, while one is open. */
const draftBox = () => document.querySelector<HTMLTextAreaElement>("[data-over-canvas] textarea[name=comment]");

/** Esc and the Comment toggle only step out of a comment with words in it: Cancel is what throws it away. */
function keepDraft() {
  const box = draftBox();
  if (!box?.value.trim()) return false;
  box.blur();
  return true;
}

function setCommenting(on: boolean) {
  if (!on && keepDraft()) return;
  commenting = on && !!registry?.feedback;
  document.body.classList.toggle("commenting", commenting);
  if (!commenting) closeDraft();
  redraw();
}

function openDraft(f: Placed, x: number, y: number, clientX: number, clientY: number) {
  // The spot is read as it is now, so the element and crop sent are what the comment was written about, even when the
  // scene changes while it is typed.
  const iframe = world.querySelector<HTMLIFrameElement>(`[data-frame="${CSS.escape(f.id)}"][data-ready] iframe`);
  pending = { frame: f, x, y, ...(iframe && { report: inspect(iframe, x, y) }) };
  world.querySelector(".pin.pending")?.remove();
  const box = world.querySelector<HTMLElement>(`[data-frame="${CSS.escape(f.id)}"]`)!;
  box.append(el("div", { className: "pin pending", style: `left:${x}px;top:${y}px` }));
  const r = viewport.getBoundingClientRect();
  // The open box moves with its pin and keeps what's written (its key); otherwise a new one, empty.
  draft = {
    n: draft?.n ?? ++drafts,
    left: Math.max(8, Math.min(clientX - r.left + 16, r.width - 328)),
    top: Math.max(8, Math.min(clientY - r.top + 16, r.height - 200)),
    where: `${f.scene.title} · ${DEVICES[f.device].label} · ${f.scheme} · ${x},${y}`,
  };
  redraw();
  // After the press that placed the pin has moved focus to the frame.
  requestAnimationFrame(() => draftBox()?.focus());
}

function closeDraft() {
  pending = undefined;
  draft = undefined;
  world.querySelector(".pin.pending")?.remove();
  redraw();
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
  if (!pending || !registry?.feedback || !comment.trim() || sending) return;
  const spot = pending;
  const { frame: f, x, y } = spot;
  // A retry of the same words (its answer was lost) keeps the pin's id, so the source keeps it once.
  const id = spot.sent?.comment === comment.trim() ? spot.sent.id : newPinId();
  spot.sent = { comment: comment.trim(), id };
  sending = true;
  // The person may have started another comment meanwhile: only this one's box closes.
  const sentDraft = draft?.n;
  say("Reading the spot…");
  try {
    // Read when the pin was placed; now only if its page hadn't loaded by then.
    const iframe = world.querySelector<HTMLIFrameElement>(`[data-frame="${CSS.escape(f.id)}"] iframe`);
    const report: Report = await (spot.report ?? (iframe ? inspect(iframe, x, y) : {}));
    say("Sending…");
    const pin = { id, scene: f.scene.id, device: f.device, scheme: f.scheme, x, y, comment: comment.trim(), ...(report.element && { element: report.element }) };
    const res = await sourceFetch(registry.feedback, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin, ...(report.crop && { crop: report.crop }) }) });
    const body = (await res.json().catch(() => ({}))) as { pin?: unknown; error?: string };
    if (!res.ok) throw new Error(body.error ?? `${registry.name} answered ${res.status}.`);
    const [sent] = parsePins({ pins: [body.pin ?? { ...pin, state: "open", label: "Sent" }] });
    if (sent) pins = [sent, ...pins.filter((p) => p.id !== sent.id)];
    pinsSent++;
    // Its box closes, unless the person added to it while it went: that text stays, to send as a pin of its own.
    const now = draftBox()?.value.trim();
    if (draft?.n === sentDraft && (now === undefined || now === comment.trim())) closeDraft();
    else if (pending === spot) pending.sent = undefined;
    drawPins();
    say(`Sent to ${registry.name}${report.crop ? ", with a crop" : ""}.`);
  } catch (e) {
    say(`Couldn't send: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    sending = false;
    redraw();
  }
}

function openTyped(typed: string) {
  typedUrl = typed;
  const url = normalizeUrl(typed);
  if (!url) return say("Enter a URL that starts with http:// or https://.");
  opened?.save(url);
  void load(fromUrl(url));
}

// --- Input on the canvas

/** A point in the viewport's own pixels. */
function local(e: { clientX: number; clientY: number }): Point {
  const r = viewport.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function listen() {
  // One pointer drags the canvas; two (fingers on a touch screen) pinch it.
  const pointers = new Map<number, Point>();
  viewport.addEventListener("pointerdown", (e) => {
    // A frame in use has the keys once its page is clicked, so Esc may never reach this page: a press outside it
    // leaves it too.
    if (using && !(e.target as HTMLElement).closest(".frame.using, [data-over-canvas]")) leaveUsing();
    // Only the main button comments or drags: a right or middle click keeps the comment being written.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
    if (commenting && hit && !pointers.size) {
      const f = frames.find((x) => x.id === hit.dataset.hit);
      if (!f) return;
      const p = framePoint(hit.getBoundingClientRect(), f, e.clientX, e.clientY);
      openDraft(f, p.x, p.y, e.clientX, e.clientY);
      return;
    }
    if ((e.target as HTMLElement).closest(".pin, [data-over-canvas], iframe")) return;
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

  // Scroll pans; a trackpad pinch (ctrl+wheel in Chrome and Firefox) and
  // ⌘/Ctrl-scroll zoom at the pointer. Not passive, so the page never zooms.
  viewport.addEventListener(
    "wheel",
    (e) => {
      if ((e.target as HTMLElement).closest("[data-over-canvas]")) return;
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
  // Double-click a frame to use it; Esc or a press outside it leaves it.
  viewport.addEventListener("dblclick", (e) => {
    // Found under the pointer: a press captures the pointer for a drag, so the click lands on the viewport itself.
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".hit");
    if (hit && !commenting) use(hit);
  });
  // Enter or Space on a frame (a click with no pointer): a pin at its middle in comment mode, else it's used.
  viewport.addEventListener("click", (e) => {
    const hit = (e.target as HTMLElement).closest<HTMLElement>(".hit");
    const f = hit && e.detail === 0 && frames.find((x) => x.id === hit.dataset.hit);
    if (!f) return;
    const r = hit.getBoundingClientRect();
    if (commenting) openDraft(f, f.width / 2, f.height / 2, r.left + r.width / 2, r.top + r.height / 2);
    else use(hit);
  });
  world.addEventListener("focusin", (e) => {
    const target = e.target as HTMLElement;
    if (using && !target.closest(".frame.using")) leaveUsing();
    // A frame reached with Tab comes into view, big enough to read.
    const f = target.matches(".hit:focus-visible") && frames.find((x) => x.id === target.dataset.hit);
    if (f) focusOn(f);
  });
}

/** Uses a frame's page: it takes the pointer and the keys until Esc, or a press or focus outside it. */
function use(hit: HTMLElement) {
  leaveUsing();
  using = hit.dataset.hit;
  hit.parentElement!.classList.add("using");
  loadVisible();
  const iframe = hit.parentElement!.querySelector("iframe");
  if (!iframe) return;
  iframe.inert = false;
  iframe.focus();
}

function leaveUsing() {
  const box = world.querySelector(".frame.using");
  box?.classList.remove("using");
  const iframe = box?.querySelector("iframe");
  if (iframe) iframe.inert = true;
  using = undefined;
}

/** Keys on the canvas: arrows pan it a step, + and - zoom at its middle. */
const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [120, 0], ArrowRight: [-120, 0], ArrowUp: [0, 120], ArrowDown: [0, -120] };
const ZOOM_KEYS: Record<string, number> = { "+": 1.25, "=": 1.25, "-": 0.8 };

addEventListener("keydown", (e: KeyboardEvent) => {
  const target = e.target as HTMLElement;
  if (e.key === "Escape") {
    if (!escapes(e)) return;
    if (draft) {
      if (!keepDraft()) closeDraft();
    } else if (using) leaveUsing();
    else setCommenting(false);
    return;
  }
  if (target.closest("textarea, input") || e.metaKey || e.ctrlKey) return;
  if (e.key === "c" || e.key === "C") return setCommenting(!commenting);
  const pan = PAN_KEYS[e.key];
  const zoom = ZOOM_KEYS[e.key];
  if ((!pan && !zoom) || (target !== document.body && !target.closest(".viewport"))) return;
  e.preventDefault();
  camera = pan ? panBy(camera, ...pan) : zoomAt(camera, viewport.clientWidth / 2, viewport.clientHeight / 2, zoom!);
  apply();
});
addEventListener("resize", () => apply());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refreshPins();
});
setInterval(() => document.visibilityState === "visible" && panelOpen && void refreshPins(), 60_000);

// --- The page

const SCHEMES: { label: string; value: Scheme[] }[] = [
  { label: "Light", value: ["light"] },
  { label: "Dark", value: ["dark"] },
  { label: "Both", value: ["light", "dark"] },
];
/** A box over the canvas (the open form, a comment): the canvas leaves its pointer and wheel alone. */
const OVER = "surface cursor-auto rounded-surface p-4 ring-1 ring-foreground/10";

function Bar({ v }: { v: typeof shown }) {
  const feedback = !!v.registry?.feedback;
  return (
    <header className="flex min-h-bar shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-background px-gutter py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))]">
      <h1 className="mr-1 truncate text-title">{v.title}</h1>
      <div role="group" aria-label="Scheme" className={SEGMENTS}>
        {SCHEMES.map((s) => {
          const on = s.value.join("+") === v.schemes.join("+");
          return (
            <button key={s.label} type="button" aria-pressed={on} className={cn(SEGMENT, on && SEGMENT_ON)} onClick={() => setSchemes(s.value)}>
              {s.label}
            </button>
          );
        })}
      </div>
      {/* The tip on a wrapper: a disabled button takes no pointer. */}
      <span title={!v.registry ? undefined : feedback ? "Comment (C): click a frame to pin feedback there" : "This source takes no pins."}>
        <Button variant={v.commenting ? "default" : "ghost"} size="sm" aria-pressed={v.commenting} disabled={!feedback} onClick={() => setCommenting(!commenting)}>
          Comment
        </Button>
      </span>
      {v.registry?.pins && (
        <Button variant={v.panelOpen ? "secondary" : "ghost"} size="sm" aria-pressed={v.panelOpen} onClick={() => showPanel()}>
          {v.pins.length ? `Pins (${v.pins.length})` : "Pins"}
        </Button>
      )}
      <p role="status" aria-live="polite" title={v.status} className="min-w-0 flex-1 truncate text-meta text-muted-foreground max-sm:order-last max-sm:basis-full">
        {v.status}
      </p>
      <span
        aria-label="Zoom"
        className="ml-auto min-w-[3.5em] text-right text-meta text-muted-foreground tabular-nums"
        ref={(e) => {
          if (e) zoomLabel = e;
        }}
      />
      <Button variant="ghost" size="sm" onClick={fitAll}>
        Fit
      </Button>
      {v.typed && v.registry && !v.asking && (
        <Button variant="ghost" size="sm" onClick={() => ((asking = true), redraw())}>
          Change source
        </Button>
      )}
    </header>
  );
}

function OpenForm() {
  return (
    <form
      data-over-canvas
      className={cn(OVER, "absolute inset-0 m-auto grid h-fit w-[min(28rem,calc(100%-2rem))] gap-3")}
      onSubmit={(e) => {
        e.preventDefault();
        openTyped((e.currentTarget.elements.namedItem("url") as HTMLInputElement).value);
      }}
    >
      <div className="grid gap-1">
        <h2 className="text-title">Open scenes</h2>
        <p className="text-muted-foreground">
          The URL of a scene source: it serves <code className="inline-code">lightbox.json</code> and the pages it lists.
        </p>
      </div>
      <label className="grid gap-1.5 text-meta text-muted-foreground">
        Source URL
        <Input autoFocus type="url" name="url" defaultValue={typedUrl} placeholder="https://example.com/scenes/" required className="h-control-lg" />
      </label>
      <Button type="submit" className="justify-self-end">
        Open
      </Button>
    </form>
  );
}

function Draft({ d, sending }: { d: NonNullable<typeof shown.draft>; sending: boolean }) {
  return (
    <form
      data-over-canvas
      className={cn(OVER, "absolute z-10 grid w-80 max-w-[calc(100%-1rem)] gap-2 p-2.5")}
      // Kept inside the canvas when it narrows (Pins opening, a smaller window) after the box was placed.
      style={{ left: `max(8px, min(${d.left}px, 100% - 328px))`, top: `max(8px, min(${d.top}px, 100% - 200px))` }}
      onSubmit={(e) => {
        e.preventDefault();
        void send((e.currentTarget.elements.namedItem("comment") as HTMLTextAreaElement).value);
      }}
    >
      <p className="text-caption text-muted-foreground">{d.where}</p>
      <Textarea
        name="comment"
        rows={3}
        placeholder="What should change here?"
        aria-label="Comment"
        className="field-sizing-fixed resize-y"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !commitFirst(e)) {
            e.preventDefault();
            void send(e.currentTarget.value);
          }
        }}
      />
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={closeDraft}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={sending}>
          Send
        </Button>
      </div>
    </form>
  );
}

function Pins({ v }: { v: typeof shown }) {
  const registry = v.registry;
  const groups = registry ? pinsByScene(registry.scenes, v.pins) : [];
  return (
    <aside aria-label="Pins" className="w-80 shrink-0 overflow-auto border-l bg-background px-gutter py-3 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-20 max-sm:max-h-[55%] max-sm:w-auto max-sm:border-t max-sm:border-l-0">
      <h2 className="text-title">Pins</h2>
      {!groups.length && (
        <p className="mt-2 text-muted-foreground">
          {v.pinsFailed ? "Couldn't read the pins. Open Pins again to retry." : registry?.feedback ? "No pins yet. Choose Comment, then click a frame." : "This source takes no pins."}
        </p>
      )}
      {groups.map((g) => (
        <section key={g.scene.id} aria-label={g.scene.title} className="mt-4">
          <h3 className="mb-1.5 flex justify-between gap-2 font-medium">
            <span className="truncate">{g.scene.title}</span>
            <span className="shrink-0 font-normal text-muted-foreground">{g.scene.surface}</span>
          </h3>
          <ul className="grid gap-1.5">
            {g.pins.map((p) => (
              <li key={p.id} data-pin-item={p.id} className="relative">
                <button
                  type="button"
                  className="grid w-full cursor-pointer gap-1.5 rounded-control border px-2.5 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => {
                    const id = frameId(p.scene, p.device, p.scheme);
                    // A pin on a scheme the canvas hides shows both, so its frame is there to go to.
                    if (!frames.some((x) => x.id === id) && !schemes.includes(p.scheme)) setSchemes(["light", "dark"]);
                    const f = frames.find((x) => x.id === id);
                    if (f) focusOn(f, p);
                  }}
                >
                  <span className="line-clamp-3">{p.comment}</span>
                  <span className={cn("flex flex-wrap items-center gap-2 text-caption text-muted-foreground", p.url && "pr-12")}>
                    <span className={cn("rounded-full px-1.5 py-px font-medium", p.state === "done" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-rose-500/15 text-rose-600 dark:text-rose-400")}>{p.label}</span>
                    <span>{`${DEVICES[p.device].label} · ${p.scheme}`}</span>
                  </span>
                </button>
                {p.url && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="absolute right-2.5 bottom-2 text-caption inline-link">
                    Thread
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}

const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));

function Lightbox() {
  const v = useSyncExternalStore(subscribe, () => shown);
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-sidebar">
      <Bar v={v} />
      <div className="flex min-h-0 flex-1">
        {/* Not a scroll container: a scene page focusing its own input mustn't scroll the canvas. */}
        <main className="viewport relative min-w-0 flex-1" ref={(e) => void (e && (viewport = e))}>
          {/* The canvas's own: React never draws inside it. */}
          <div className="world" ref={(e) => void (e && (world = e))} />
          {v.asking && <OpenForm />}
          {v.draft && <Draft key={v.draft.n} d={v.draft} sending={v.sending} />}
        </main>
        {v.panelOpen && <Pins v={v} />}
      </div>
    </div>
  );
}

// Drawn at once, so the canvas's elements are there for what follows.
flushSync(() => createRoot(document.getElementById("root")!).render(<Lightbox />));
listen();

// --- Start

openSource().then(
  (o) => {
    opened = o;
    if (o.source) return load(o.source);
    asking = true;
    say("");
  },
  (e: unknown) => {
    asking = true;
    say(`Couldn't open the scenes: ${e instanceof Error ? e.message : String(e)}`);
  },
);
