import { parseDid } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { dataText } from "../../../../../packages/protocol/src/embed-data";
import { cleanText } from "../../../../../packages/protocol/src/shown-name";
import { openPage } from "../../../../../packages/shell/src/external-link";
import { onAccount, personNow, signOutUnderWay } from "../../account/session";
import { publisherLabel } from "../../apps/catalog/publisher";
import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { getApp, listApps, onAppsChanged } from "../../apps/records/store";
import { ghostButton, pillButton } from "../../components/button";
import { iconTile, monogramTile } from "../../components/looks";
import { choiceKey, chooseScreen, chosen, installKey, onChoiceChanged } from "../../apps/records/screen-choices";
import { fileShellCount } from "../../platform/telemetry/error-filing";
import type { EmbedOf, EmbedShell } from "./embeds";
import { pushLog } from "./logs";

const nameOf = (a: { name: string }) => cleanText(a.name, 40) ?? "This app";
function maker(a: AppSummary) {
  const did = parseDid(a.bundleId);
  return did?.method === "web" ? did.host : publisherLabel(a).text;
}
const opens = (a: AppSummary, kind: string) => !a.brought && !a.remote && a.screens?.find((v) => v.opens.kind === kind);

function json(value: unknown) {
  try {
    const text = dataText(value);
    if (text !== undefined) return JSON.parse(text) as unknown;
  } catch {
    // Untrusted messages, including values the SDK would refuse.
  }
}

function part<K extends keyof HTMLElementTagNameMap>(tag: K, classes: string, text = "") {
  const el = document.createElement(tag);
  el.className = classes;
  el.textContent = text;
  return el;
}

const STEADY_MS = 600;

/** The showing app controls the slot's position, clipping and other slots. Check again in the click itself. */
function steady(box: HTMLElement) {
  let seen: DOMRectReadOnly | undefined;
  let slotY = 0;
  let since = Infinity;
  let lastRevealPress = -Infinity;
  let last = "";
  let frame = 0;
  const check = (button?: HTMLButtonElement, reveal?: (dy: number) => void) => {
    if (!box.isConnected) return false;
    const r = box.getBoundingClientRect();
    const layer = box.parentElement!;
    const bounds = layer.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0;
    const y = viewport?.offsetTop ?? 0;
    // A tall slot can't fit. Track both its position and the part inside the host, visual viewport and seen cut.
    const tall = r.height > Math.min(bounds.height, viewport?.height ?? innerHeight);
    const hostTop = Math.max(y, bounds.top);
    const hostBottom = Math.min(y + (viewport?.height ?? innerHeight), bounds.bottom);
    const left = Math.max(x, bounds.left, r.left, bounds.left + (seen?.left ?? 0));
    const top = Math.max(hostTop, r.top, bounds.top + (seen?.top ?? 0));
    const right = Math.min(x + (viewport?.width ?? innerWidth), bounds.right, r.right, bounds.left + (seen?.right ?? Infinity));
    const bottom = Math.min(hostBottom, r.bottom, bounds.top + (seen?.bottom ?? Infinity));
    const whole = (a: DOMRect) => a.width > 0 && a.height > 0 && a.left >= left && a.top >= top && a.right <= right && a.bottom <= bottom;
    const eligible = tall || (!seen && whole(r));
    // Reject any overlap by another slot. Also hit-test the corners and middle for shell UI.
    const clear = (x: number, y: number) => box.contains(document.elementFromPoint(x, y));
    const visible = !document.hidden && left < right && top < bottom &&
      box.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      ![...layer.children].some((s) => {
        if (s === box) return false;
        const other = s.getBoundingClientRect();
        return other.right > left && other.left < right && other.bottom > top && other.top < bottom;
      }) && clear(left + 1, top + 1) && clear(right - 1, top + 1) && clear(left + 1, bottom - 1) &&
      clear(right - 1, bottom - 1) && clear((left + right) / 2, (top + bottom) / 2);
    // Time spent cut off never counts as steady for unlocking.
    const positions = [Number(eligible), r.x, r.y, r.width, r.height, left, top, right, bottom];
    let shown = false;
    // The panel can scroll or reflow without the box moving.
    if (visible) for (const el of box.querySelectorAll("button")) {
      const a = el.getBoundingClientRect();
      positions.push(a.x, a.y, a.width, a.height);
      if (el === button) shown = (reveal && (tall || !eligible) ? a.bottom > top && a.top < bottom : whole(a)) &&
        el.contains(document.elementFromPoint((Math.max(left, a.left) + Math.min(right, a.right)) / 2, (Math.max(top, a.top) + Math.min(bottom, a.bottom)) / 2));
    }
    const key = visible ? positions.join() : "";
    if (key !== last) {
      last = key;
      since = key ? performance.now() : Infinity;
    }
    if (!shown) return false;
    const now = performance.now();
    if (!reveal || tall) return eligible && now - since >= STEADY_MS;
    // A burst of clicks can outlast the scroll and its steady check.
    if (now - lastRevealPress < STEADY_MS) {
      lastRevealPress = now;
      return false;
    }
    if (now - since < STEADY_MS) return false;
    if (eligible) return true;
    // The host measures seen before the shell rounds the slot to device pixels.
    const above = Math.max(hostTop - r.top, seen ? seen.top - slotY : 0);
    const below = Math.max(r.bottom - hostBottom, seen ? slotY + r.height - seen.bottom : 0);
    if (above > 0 || (below > 0 && r.height <= bottom - hostTop)) {
      lastRevealPress = now;
      reset();
      reveal(above > 0 ? -Math.ceil(above) : Math.ceil(below));
    }
    return false;
  };
  const watch = () => {
    check();
    frame = requestAnimationFrame(watch);
  };
  const reset = () => { last = ""; since = Infinity; };
  document.addEventListener("visibilitychange", reset);
  watch();
  return {
    check, reset,
    placed(rect: DOMRectInit | null, y: number) {
      seen = rect ? DOMRectReadOnly.fromRect(rect) : undefined;
      slotY = y;
      reset();
    },
    stop() {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", reset);
    },
  };
}

/** The cover takes the click and reports native scroll distances (wheel or touch, including inertia). */
function coverIn(box: HTMLElement, scroll: (dy: number) => void) {
  const cover = part("button", "absolute inset-0 size-full rounded-none border-0 bg-transparent text-kit-ink p-0 overflow-y-auto [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2");
  cover.setAttribute("aria-label", "Press to use");
  const space = part("span", "block");
  space.style.height = "100000px";
  cover.append(space);
  box.append(cover);
  cover.scrollTop = 50000;
  let last = cover.scrollTop;
  cover.onscroll = () => {
    const dy = cover.scrollTop - last;
    last = cover.scrollTop;
    if (dy) scroll(dy);
  };
  return cover;
}

type Slot = NonNullable<EmbedShell<InstalledApp>["slot"]>;

export function dataSlot(shell: EmbedShell<InstalledApp>): Slot {
  return (box, by, post) => {
    box.classList.add("z-10", "overflow-hidden", "bg-kit-surface", "text-kit-ink", "text-ui");
    const guard = steady(box);
    by = { did: by.did, name: nameOf(by) };
    let height: number | null = null;
    const size = (next: number | null) => {
      if (height === next) return;
      height = next;
      guard.reset();
      post({ type: "alto:embed-size", height });
    };
    // Each panel or pair of frames belongs to one generation. Clearing a slot also cancels pending opens.
    let kind = "";
    let wish: string | undefined;
    let data: unknown;
    let revision: number | undefined;
    let generation = 0;
    let key = "";
    let viewing: AppSummary | undefined;
    let update: (() => void) | undefined;
    const stops = new Set<() => void>();
    const accountKey = () => choiceKey(by.did, kind);
    const reset = () => {
      generation++;
      update = undefined;
      viewing = undefined;
      for (const stop of stops) stop();
      stops.clear();
      box.replaceChildren();
      guard.reset();
    };
    const panelInBox = () => {
      const scroll = part("div", "h-full overflow-auto");
      const panel = part("div", "p-3 space-y-2");
      scroll.append(panel);
      box.append(scroll);
      const sizes = new ResizeObserver(() => {
        if (box.contains(panel)) size(Math.ceil(panel.getBoundingClientRect().height));
      });
      sizes.observe(panel);
      stops.add(() => sizes.disconnect());
      return panel;
    };
    const failed = () => {
      reset();
      panelInBox().textContent = "Can't open this screen.";
    };
    const button = (text: string, act: () => void, classes = ghostButton) => {
      const el = part("button", classes, text);
      el.onclick = (e) => {
        if (e.isTrusted && guard.check(el) && key === accountKey() && !signOutUnderWay()) act();
      };
      return el;
    };
    const open = async (asked: AppSummary, choose: boolean) => {
      const turn = ++generation;
      const app = await getApp(asked.id).catch(() => null);
      if (generation !== turn || key !== accountKey() || signOutUnderWay()) return;
      if (app === null) return failed();
      if (!app) return refresh();
      const screen = opens(app, kind);
      if (!screen || installKey(app) !== installKey(asked) || app.hash !== asked.hash) return refresh();
      if (choose) chooseScreen(key, app);
      if (chosen(key) !== installKey(app)) return refresh();
      reset();
      viewing = app;
      const session = generation;
      const current = () => session === generation && key === accountKey() && !signOutUnderWay() && chosen(key) === installKey(app);
      const line = part("div", "flex h-7 items-center gap-1.5 px-2 text-caption whitespace-nowrap");
      const icon = part("span", iconTile + " [--icon:18px]");
      const name = nameOf(app);
      if (app.icon?.startsWith("data:image/")) {
        const img = document.createElement("img");
        img.alt = "";
        img.src = app.icon;
        icon.append(img);
      } else {
        icon.className += " " + monogramTile + " [--hue:255]";
        icon.textContent = name[0];
      }
      const status = part("span", "text-kit-ink-2", "Read-only");
      line.append(icon, part("bdi", "max-w-max flex-1 truncate font-medium", name), part("span", "mr-auto truncate text-kit-ink-2", maker(app)), status,
        button("Open with…", () => refresh(true)));
      const body = part("div", "absolute inset-x-0 top-7 bottom-0 overflow-hidden");
      box.append(line, body);

      // Scroll the page under the cover first. Only the remainder goes to the showing app.
      const pages = part("div", "absolute inset-0 overflow-y-auto");
      pages.onscroll = guard.reset;
      body.append(pages);
      const cover = coverIn(body, (dy) => {
        const before = pages.scrollTop;
        pages.scrollTop += dy;
        const rest = dy - (pages.scrollTop - before);
        if (rest) post({ type: "alto:embed-scroll", dy: rest });
      });
      let quietAt = 0;
      let timer = 0;
      let ready: (() => void) | undefined;
      const uncover = () => {
        clearTimeout(timer);
        if (!ready || !current()) return;
        const left = quietAt - performance.now();
        if (left > 0) {
          timer = window.setTimeout(uncover, left);
          return;
        }
        ready();
        cover.remove();
        status.remove();
      };
      stops.add(() => clearTimeout(timer));
      const again = () => {
        quietAt = performance.now() + STEADY_MS;
        uncover();
      };
      const start = async (viewer: boolean, replace?: () => void) => {
        const frame = part("div", "absolute inset-0 invisible");
        frame.inert = true;
        if (!viewer && height) frame.style.minHeight = height - line.offsetHeight + "px";
        pages.prepend(frame);
        let send: ((msg: unknown) => void) | undefined;
        let sent: unknown;
        let loaded = false;
        let askedHit = false;
        let stopped = false;
        let end: (() => void) | undefined;
        const stop = () => {
          stopped = true;
          stops.delete(stop);
          end?.();
          frame.remove();
        };
        stops.add(stop);
        const live = () => !stopped && current();
        // Reports can precede the first drawing. Keep the old size throughout the unlock swap.
        let reported: number | undefined;
        const fit = () => {
          if (!live() || !loaded || (viewer ? quietAt : frame.inert)) return;
          if (reported === undefined) {
            if (viewer) size(null);
            return;
          }
          frame.style.minHeight = reported + "px";
          size(Math.min(100_000, line.offsetHeight + reported));
        };
        const changed = () => {
          if (!live() || !send || sent === data) return;
          sent = data;
          send({ type: "alto:data", data });
        };
        const embed: EmbedOf = {
          by, selection: { get: () => null, subscribe: () => () => {} },
          onSize(height) {
            if (!height) return;
            reported = height;
            fit();
          },
          role: viewer ? "viewer" : undefined,
          screen: {
            kind, current: live,
            hello() {
              if (!live()) return;
              sent = data;
              return data;
            },
            message(msg, postToFrame, pressed) {
              if (!live()) return;
              if (msg.type === "alto:data") {
                send = postToFrame;
                changed();
              }
              if (msg.type === "alto:screen-press" && askedHit && typeof msg.control === "boolean") {
                askedHit = false;
                fileShellCount(msg.control ? "screen-press/control" : "screen-press/other", 1);
              }
              if (msg.type !== "alto:answer" || !pressed || viewer || frame.inert || !loaded || !screen.gives) return;
              const answer = json(msg.data);
              if (answer === undefined) return;
              const field = screen.gives.says;
              const words = field && answer && typeof answer === "object" && !Array.isArray(answer) && Object.hasOwn(answer, field)
                ? (answer as Record<string, unknown>)[field] : undefined;
              const says = cleanText(words, Infinity);
              if (!says || [...says].length > 120) {
                pushLog(app.id, { level: "warn", text: "Alto dropped an answer. The field named by gives.says must hold a string of 1 to 120 characters.", time: Date.now() });
                return;
              }
              post({ type: "alto:embed-answer", revision, data: answer, says, kind: screen.gives.kind, app: { did: app.bundleId, name } });
            },
          },
        };
        if (viewer) {
          cover.onpointerenter = cover.onpointerdown = cover.onfocus = () => { status.textContent = "Press to use"; };
          cover.onpointerleave = cover.onblur = () => { status.textContent = "Read-only"; };
          const reveal = (dy: number) => {
            cover.onkeydown = (e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
            post({ type: "alto:embed-scroll", dy });
          };
          cover.onclick = (e) => {
            if (!e.isTrusted || !live() || !loaded || !guard.check(cover, reveal)) return;
            cover.onpointerenter = cover.onfocus = cover.onpointerleave = cover.onblur = null;
            cover.onpointerdown = cover.onpointerup = cover.onkeydown = cover.onkeyup = cover.onclick = again;
            status.textContent = "Unlocking…";
            again();
            update = undefined;
            if (e.detail) {
              const r = frame.getBoundingClientRect();
              askedHit = true;
              send?.({ type: "alto:screen-press", x: e.clientX - r.x, y: e.clientY - r.y });
            }
            void start(false, stop);
          };
        }
        const fail = () => { if (live()) failed(); };
        try {
          // Pin URL installs too. A newer bundle may no longer list this path or kind.
          end = await shell.mount(frame, { ...app, followsUrl: undefined }, screen.path, embed, {
            fail,
            loaded(on) {
              if (!live()) return;
              loaded = on;
              frame.classList.toggle("invisible", !on);
              if (viewer) {
                if (on && !quietAt) {
                  guard.reset();
                  update = changed;
                  // Let the first drawing report its size before restoring the host's fallback after a panel.
                  if (reported === undefined) requestAnimationFrame(fit);
                  else fit();
                }
              } else if (on) {
                replace?.();
                replace = undefined;
                ready = () => {
                  frame.inert = false;
                  fit();
                  if (cover.matches(":focus-visible")) frame.querySelector("iframe")?.focus({ preventScroll: true });
                };
                uncover();
              } else ready = undefined;
            },
          });
          if (!live()) end();
        } catch {
          fail();
        }
      };
      void start(true);
    };

    const refresh = (menu = false) => {
      reset();
      if (!kind || personNow() === undefined || signOutUnderWay()) return;
      key = accountKey();
      const turn = generation;
      void listApps().then((all) => {
        if (turn !== generation || key !== accountKey() || signOutUnderWay()) return;
        const apps = all.filter((a) => opens(a, kind)).sort((a, b) => Number(b.bundleId === wish) - Number(a.bundleId === wish));
        const kept = chosen(key);
        const picked = apps.find((a) => installKey(a) === kept);
        if (kept && !picked) chooseScreen(key);
        box.style.visibility = "visible";
        if (picked && !menu) return open(picked, false);
        guard.reset();
        const panel = panelInBox();
        if (!apps.length) {
          panel.textContent = "Nothing here opens this kind yet.";
          const did = parseDid(wish);
          if (did) panel.append(button("Get " + (did.method === "web" ? did.host : did.id), () => openPage("/a/" + encodeURIComponent(did.id))));
          return;
        }
        const what = kind.slice(kind.lastIndexOf("/") + 1).replaceAll("-", " ");
        panel.append(part("div", "font-medium wrap-anywhere", "Open this " + what + " from " + by.name + " with"));
        for (const app of apps) {
          const name = nameOf(app);
          const pick = button("", () => void open(app, true), pillButton + " secondary max-w-full");
          pick.append(part("bdi", "max-w-max flex-1 truncate", name), part("span", "whitespace-normal wrap-anywhere text-kit-ink-2", maker(app)));
          if (app.bundleId === wish) pick.append(part("span", "shrink-0", "Suggested"));
          panel.append(pick, part("div", "text-kit-ink-2 wrap-anywhere", name + " gets what these entries hold, from now on, and may send it to its own server."));
        }
        if (picked) panel.append(button("Forget choice", () => { chooseScreen(key); refresh(); }));
      }).catch(() => { if (turn === generation) failed(); });
    };
    const offApps = onAppsChanged(() => {
      const was = viewing;
      if (!was) return refresh();
      void getApp(was.id).then((now) => {
        if (viewing === was && (!now || installKey(now) !== installKey(was) || now.hash !== was.hash || !opens(now, kind))) refresh();
      }, () => { if (viewing === was) failed(); });
    });
    const offChoice = onChoiceChanged(() => {
      if (viewing && chosen(key) !== installKey(viewing)) refresh();
    });
    const offAccount = onAccount(() => {
      // Never hand an entry left over from another account to this person's choice.
      if (key && key !== accountKey()) {
        kind = "";
        data = undefined;
        reset();
      } else if (!key && kind) refresh();
    });
    return {
      placed: guard.placed,
      receive(msg) {
        if (msg.type !== "alto:embed-data") return;
        const value = json(msg.data);
        const same = kind === msg.kind && wish === msg.app;
        kind = typeof msg.kind === "string" && msg.kind.length <= 318 && value !== undefined ? msg.kind : "";
        wish = typeof msg.app === "string" ? msg.app : undefined;
        data = value;
        revision = typeof msg.revision === "number" ? msg.revision : undefined;
        // Only a running viewer may take an update in place. Drop an unlocked or still starting frame.
        if (kind && same && update && key === accountKey()) {
          guard.reset();
          update();
        } else refresh();
      },
      stop() {
        offAccount();
        offChoice();
        offApps();
        guard.stop();
        reset();
      },
    };
  };
}
