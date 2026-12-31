import { readAnswer, screenType, screenTypes, type ScreenAction, type ScreenType } from "../../../../../packages/protocol/src/screen-types";
import { namedScreen } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { parseDid } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { dataText } from "../../../../../packages/protocol/src/embed-data";
import { cleanText } from "../../../../../packages/protocol/src/shown-name";
import { openPage } from "../../../../../packages/shell/src/external-link";
import { onAccount, personNow, signOutUnderWay } from "../../account/session";
import { publisherLabel } from "../../apps/catalog/publisher";
import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { appManifest } from "../../apps/bundles/manifest";
import { getApp, invalidateApps, listApps, onAppsChanged } from "../../apps/records/store";
import { ghostButton, pillButton } from "../../components/button";
import { iconTile, monogramTile } from "../../components/looks";
import { choiceKey, chooseScreen, chosen, installKey, onChoiceChanged } from "../../apps/records/screen-choices";
import { openApp } from "../../files/opening/open-app";
import { fileShellCount } from "../../platform/telemetry/error-filing";
import { failed as openFailed } from "../../shell/panels/say";
import { OPEN_LIVE_FILE } from "../../shell/shell-actions";
import { stillHere } from "../../shell/tabs/navigation/still-here";
import type { EmbedOf, EmbedShell } from "./embeds";
import { SCREEN_APPS } from "./app-screen-hosts";
import { pushLog } from "./logs";

const nameOf = (a: { name: string }) => cleanText(a.name, 40) ?? "This app";
function maker(a: AppSummary) {
  const did = parseDid(a.bundleId);
  return did?.method === "web" ? did.host : publisherLabel(a).text;
}
const warned = new Set<string>();
function screenFor(a: AppSummary, type: ScreenType, action: ScreenAction, path?: string) {
  if (a.brought || a.remote || !SCREEN_APPS.includes(a.bundleId)) return;
  const [screen, duplicate] = a.screens?.filter(v => "type" in v && v.type === type && v.action === action) ?? [];
  if (duplicate && !warned.has(a.id)) {
    warned.add(a.id);
    pushLog(a.id, { level: "warn", text: `Multiple screens declare ${type}/${action}. Alto offers none of them.`, time: Date.now() });
  }
  if (!duplicate && (path === undefined || screen?.path === path)) return screen;
}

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

const nothing = "Nothing here opens this yet.";
const pressToUse = "Press to use";
const STEADY_MS = 600;

/** The showing app controls the slot's position, clipping and other slots. Check again in the click itself. */
function steady(box: HTMLElement, scroll: (dy: number) => void) {
  let seen: DOMRectReadOnly | undefined;
  let slotY = 0;
  let since = Infinity;
  let lastRevealPress = -Infinity;
  let last = "";
  let frame = 0;
  const check = (button?: HTMLButtonElement, revealCover?: (dy: number) => void) => {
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
      if (el === button) shown = (!eligible || (tall && revealCover) ? a.bottom > top && a.top < bottom : whole(a)) &&
        el.contains(document.elementFromPoint((Math.max(left, a.left) + Math.min(right, a.right)) / 2, (Math.max(top, a.top) + Math.min(bottom, a.bottom)) / 2));
    }
    const key = visible ? positions.join() : "";
    if (key !== last) {
      last = key;
      since = key ? performance.now() : Infinity;
    }
    if (!button || !shown) return false;
    const now = performance.now();
    if (tall) return now - since >= STEADY_MS;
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
      button.onkeydown = (e) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
      const reveal = revealCover ?? scroll;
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
  cover.setAttribute("aria-label", pressToUse);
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
    const scroll = (dy: number) => post({ type: "alto:embed-scroll", dy });
    const guard = steady(box, scroll);
    by = { did: by.did, name: nameOf(by) };
    let height: number | null = null;
    const size = (next: number | null) => {
      if (height === next) return;
      height = next;
      guard.reset();
      post({ type: "alto:embed-size", height });
    };
    // Each panel or screen belongs to one generation. Clearing a slot also cancels pending opens.
    let type: ScreenType | undefined;
    let requested: ScreenAction = "view";
    let opened: ScreenAction | undefined;
    let wish: string | undefined;
    let data: unknown;
    let revision: number | undefined;
    let generation = 0;
    let key = "";
    let asking = false;
    let viewing: { app: AppSummary; path: string } | undefined;
    let update: (() => void) | undefined;
    const stops = new Set<() => void>();
    const accountKey = () => type ? choiceKey(by.did, type, opened ?? requested) : "";
    const sameScreen = (app: AppSummary) => viewing && type && opened &&
      installKey(app) === installKey(viewing.app) && screenFor(app, type, opened, viewing.path);
    const reset = (next?: typeof viewing) => {
      generation++;
      update = undefined;
      viewing = next;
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
        if (e.isTrusted && key === accountKey() && !signOutUnderWay() && guard.check(el)) act();
      };
      return el;
    };
    const open = async (asked: AppSummary, choose: boolean) => {
      if (!type || !opened) return;
      const offered = screenFor(asked, type, opened);
      if (!offered) return refresh(true);
      viewing = { app: asked, path: offered.path };
      const turn = ++generation;
      const app = await getApp(asked.id).then((a) => a && { ...a, screens: appManifest(a).screens }, () => null);
      if (generation !== turn || key !== accountKey() || signOutUnderWay()) return;
      if (app === null) return failed();
      const screen = app && sameScreen(app);
      if (!app || !screen || !("type" in screen) || (opened !== requested && screenFor(app, type, requested))) {
        invalidateApps();
        return refresh(true);
      }
      if (choose) chooseScreen(key, app);
      if (chosen(key) !== installKey(app)) return refresh(true);
      reset({ app, path: screen.path });
      asking = false;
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
      const launch = button("", () => {
        const still = stillHere();
        void openApp(app.id).then((id) => {
          if (id && current() && still()) window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
        }, (e) => { if (current() && still()) openFailed(e); });
      }, ghostButton + " max-w-max min-w-12 flex-1 gap-1.5 -mx-1.5 px-1.5! border-0! focus-visible:outline-2 focus-visible:-outline-offset-2");
      launch.setAttribute("aria-label", "Open " + name);
      launch.append(icon, part("bdi", "truncate font-medium text-kit-ink", name));
      const locked = "Locked";
      // Moving off the cover mustn't resize the button and restart its steady check.
      const status = part("span", "min-w-18 text-right text-kit-ink-2", screen.action === "view" ? "View" : locked);
      line.append(launch, part("span", "mr-auto truncate text-kit-ink-2", maker(app)), status,
        button("Open with…", () => refresh(true)));
      const body = part("div", "absolute inset-x-0 top-7 bottom-0 overflow-hidden");
      box.append(line, body);

      // Scroll the page under the cover first. Only the remainder goes to the showing app.
      const pages = part("div", "absolute inset-0 overflow-y-auto");
      pages.onscroll = guard.reset;
      body.append(pages);
      const cover = screen.action === "view" ? undefined : coverIn(body, (dy) => {
        const before = pages.scrollTop;
        pages.scrollTop += dy;
        const rest = dy - (pages.scrollTop - before);
        if (rest) scroll(rest);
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
        cover?.remove();
        status.textContent = "";
      };
      stops.add(() => clearTimeout(timer));
      const again = () => {
        quietAt = performance.now() + STEADY_MS;
        uncover();
      };
      const start = async (replace?: () => void) => {
        // View has no cover. The viewer role is its only guard and lasts for the whole frame.
        const viewer = screen.action === "view" || !replace;
        const frame = part("div", "absolute inset-0 invisible");
        frame.inert = !!cover;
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
            type: screen.type, action: screen.action, current: live,
            changed() {
              if (!live()) return;
              invalidateApps();
              refresh();
            },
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
              if (msg.type !== "alto:answer" || !pressed || viewer || frame.inert || !loaded || screen.action === "view") return;
              const value = json(msg.data);
              const answer = screen.action === "respond" ? readAnswer(screen.type, data, value)?.answer : value;
              if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
                pushLog(app.id, { level: "warn", text: `Alto dropped an invalid ${screen.type}/${screen.action} answer.`, time: Date.now() });
                return;
              }
              post({ type: "alto:embed-answer", revision, data: answer, screenType: screen.type, action: screen.action, app: { did: app.bundleId, name } });
            },
          },
        };
        if (viewer && cover) {
          cover.onpointerenter = cover.onpointerdown = cover.onfocus = () => { status.textContent = pressToUse; };
          cover.onpointerleave = cover.onblur = () => { status.textContent = locked; };
          const reveal = (dy: number) => {
            const top = box.getBoundingClientRect().top;
            scroll(dy);
            window.setTimeout(() => {
              if (!live() || quietAt || box.getBoundingClientRect().top !== top) return;
              status.textContent = "Scroll to see all of it";
              window.setTimeout(() => {
                if (!quietAt) status.textContent = cover.matches(":hover, :focus") ? pressToUse : locked;
              }, 1600);
            }, 350);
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
            void start(stop);
          };
        }
        const fail = () => { if (live()) failed(); };
        try {
          // Pin URL installs too. A newer bundle may no longer list this path, type and action.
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
                  if (cover?.matches(":focus-visible")) frame.querySelector("iframe")?.focus({ preventScroll: true });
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
      void start();
    };

    // refresh(true) asks for a press here. refresh() follows the choice for this key unless already asking or the screen changed.
    const refresh = (menu = asking) => {
      asking = menu;
      reset(asking ? undefined : viewing);
      if (!type) {
        box.style.visibility = "visible";
        panelInBox().textContent = nothing;
        return;
      }
      if (personNow() === undefined || signOutUnderWay()) return;
      const name = type;
      key = accountKey();
      const turn = generation;
      void listApps().then((all) => {
        if (turn !== generation || key !== accountKey() || signOutUnderWay()) return;
        let action = requested;
        let apps = all.filter(a => screenFor(a, name, action));
        if (!apps.length && action !== "view") {
          action = "view";
          apps = all.filter(a => screenFor(a, name, action));
        }
        if (opened && opened !== action) asking = true;
        opened = action;
        key = accountKey();
        const kept = chosen(key);
        const picked = apps.find((a) => installKey(a) === kept);
        box.style.visibility = "visible";
        if (viewing && (!picked || !sameScreen(picked))) asking = true;
        if (picked && !asking) return open(picked, false);
        viewing = undefined;
        if (kept && !picked) chooseScreen(key);
        guard.reset();
        const panel = panelInBox();
        if (!apps.length) {
          panel.textContent = nothing;
          const did = parseDid(wish);
          if (did && SCREEN_APPS.includes(did.id)) panel.append(button("Get " + (did.method === "web" ? did.host : did.id), () => openPage("/a/" + encodeURIComponent(did.id))));
          return;
        }
        const what = screenTypes[name].name.toLowerCase();
        const verb = opened === "respond" ? "Respond to" : opened === "edit" ? "Edit" : "View";
        panel.append(part("div", "font-medium wrap-anywhere", verb + " this " + what + " from " + by.name + " with"));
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
      if (!type) return;
      if (!was) return refresh();
      const name = type;
      void listApps().then((apps) => {
        if (viewing !== was) return;
        const now = apps.find(a => a.id === was.app.id);
        if (!now || !sameScreen(now) || (opened !== requested && apps.some(a => screenFor(a, name, requested)))) return refresh(true);
        if (now.hash !== was.app.hash) refresh();
      }, () => { if (viewing === was) failed(); });
    });
    const offChoice = onChoiceChanged(() => {
      if (!opened || key !== accountKey() || signOutUnderWay()) return;
      if (viewing) {
        if (chosen(key) !== installKey(viewing.app)) refresh(true);
      } else if (!asking && chosen(key)) refresh();
    });
    const offAccount = onAccount(() => {
      // Never hand an entry left over from another account to this person's choice.
      if (key && key !== accountKey()) {
        type = undefined;
        data = undefined;
        reset();
      } else if (!key && type) refresh();
    });
    return {
      placed: guard.placed,
      receive(msg) {
        if (msg.type !== "alto:embed-data") return;
        const value = json(msg.data);
        const request = namedScreen(screenType(msg.screenType), msg.action);
        const same = type === request?.type && requested === request?.action && wish === msg.app;
        if (!same) {
          opened = undefined;
          viewing = undefined;
        }
        type = value !== undefined ? request?.type : undefined;
        requested = request?.action ?? "view";
        wish = typeof msg.app === "string" ? msg.app : undefined;
        data = value;
        revision = typeof msg.revision === "number" ? msg.revision : undefined;
        // Only a running viewer may take an update in place. Drop an unlocked or still starting frame.
        if (type && same && update && key === accountKey()) {
          guard.reset();
          update();
        } else refresh(same && asking);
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
