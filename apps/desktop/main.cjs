// appOS Desktop: the appOS dashboard in an Electron window, plus terminals.
//
// SECURITY. The one privileged thing here is a shell (node-pty). It is
// reachable only from the appOS shell page itself:
//   1. The preload (preload.cjs) exposes window.apposDesktop only when the
//      top-level page is on SHELL_ORIGIN. It never runs in subframes
//      (nodeIntegrationInSubFrames is off), and apps run in sandboxed,
//      cross-origin iframes that cannot read the parent's globals.
//   2. Every IPC handler below checks the sender again: the main frame of a
//      window we created, on SHELL_ORIGIN. Anything else is dropped.
//   3. contextIsolation and the renderer sandbox are on, nodeIntegration is
//      off; pages never see Node or ipcRenderer, only the small bridge.
//   4. window.open and links to other sites go to the default browser.
// The dashboard never relays app messages to the bridge, so a sandboxed app
// cannot ask for a terminal. Terminals are shell UI, not apps.
//
// BROWSER. The built-in Browser shows web pages in WebContentsViews laid over
// the shell page where its pane is. They use their own session partition
// (BROWSER_PARTITION: cookies and storage apart from the shell), never get
// the shell's preload (so never the bridge), and run with contextIsolation
// and the sandbox on. Their own preload (browser-preload.cjs) exposes
// nothing; it only sends trackpad pinches to main for the canvas. Only the shell's main frame can create, move or drive them,
// through the same trusted() check as terminals.

const { app, BrowserWindow, Menu, WebContentsView, dialog, ipcMain, nativeTheme, session, shell } = require("electron");
const { viewBounds } = require("./view-bounds.cjs");
const os = require("node:os");
const path = require("node:path");

const { DEMO_URL, startUrl } = require("./start-url.cjs");

function argValue(name) {
  const hit = process.argv.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : undefined;
}

const START_URL = startUrl({ argv: process.argv, env: process.env, packaged: app.isPackaged });
const SHELL_ORIGIN = START_URL.origin;
const SMOKE = process.env.APPOS_SMOKE === "1";
// The smoke test runs in a throwaway profile, never the person's own, removed when it ends (smoke's end).
const smokeProfile = SMOKE ? require("node:fs").mkdtempSync(path.join(os.tmpdir(), "appos-smoke-")) : undefined;
if (smokeProfile) app.setPath("userData", smokeProfile);
// --user-data=<dir>: another profile (tests).
if (argValue("--user-data")) app.setPath("userData", path.resolve(argValue("--user-data")));

// Updates (update.cjs). The release script stamps `appBuild` into the packaged
// package.json; dev runs are build 0 and never update (they would swap Electron.app).
const BUILD = Number(require("./package.json").appBuild) || 0;
const FEED_OVERRIDE = argValue("--update-feed") ?? process.env.APPOS_UPDATE_FEED;
const FEED_URL = FEED_OVERRIDE ?? require("./update.cjs").DEFAULT_FEED;
const UPDATE_AUTO = (argValue("--update-auto") ?? process.env.APPOS_UPDATE_AUTO) === "1";
/** @type {{ check(manual?: boolean): Promise<void> } | null} */
let updater = null;

/** Bytes of output kept per terminal, replayed when the page reattaches. */
const REPLAY_MAX = 512 * 1024;

/** @type {Map<string, { pty: import("node-pty").IPty | null, out: string, exited?: number | null, owner: Electron.WebContents, shell: string }>} */
const terminals = new Map();
/** Windows we made; only their main frames may use the bridge. */
const ours = new Set();

function trusted(event) {
  const frame = event.senderFrame;
  if (!frame || !ours.has(event.sender.id)) return false;
  if (frame !== event.sender.mainFrame) return false;
  return frame.origin === SHELL_ORIGIN;
}

function validId(id) {
  return typeof id === "string" && /^terminal-[0-9a-f]{4,32}$/.test(id);
}

function loginShell() {
  try {
    return process.env.SHELL || os.userInfo().shell || "/bin/zsh";
  } catch {
    return "/bin/zsh";
  }
}

function shellEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("ELECTRON_")) delete env[k];
  return { ...env, TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "appOS", LANG: env.LANG || "en_US.UTF-8" };
}

// --- Dropped files and folders (canvas icons)
//
// The shell page gets a real path only from a drop: the preload asks
// webUtils for the dropped File's path and reports it here, and main keeps
// it (in userData, so icons work after a restart). A terminal's cwd and
// "Reveal in Finder" accept only those paths (a file's folder for a file),
// and only when they still exist. A path is never run, only used as a cwd.

const fs = require("node:fs");
/** @type {Set<string> | null} */
let droppedSet = null;
const droppedFile = () => path.join(app.getPath("userData"), "dropped-paths.json");

function dropped() {
  if (droppedSet) return droppedSet;
  try {
    const list = JSON.parse(fs.readFileSync(droppedFile(), "utf8"));
    droppedSet = new Set(Array.isArray(list) ? list.filter((p) => typeof p === "string") : []);
  } catch {
    droppedSet = new Set();
  }
  return droppedSet;
}

function addDropped(...paths) {
  const set = dropped();
  for (const p of paths) set.add(p);
  try {
    fs.writeFileSync(droppedFile(), JSON.stringify([...set].slice(-500)));
  } catch {
    // Kept for this run only.
  }
}

/** A path from a real drop, as an existing directory, else null. */
function droppedDir(p) {
  if (typeof p !== "string" || !path.isAbsolute(p) || !dropped().has(p)) return null;
  try {
    return fs.statSync(p).isDirectory() ? p : null;
  } catch {
    return null;
  }
}

ipcMain.handle("files:dropped", (event, p) => {
  if (!trusted(event) || typeof p !== "string" || !path.isAbsolute(p)) return null;
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return null;
  }
  const dir = st.isDirectory();
  addDropped(...(dir ? [p] : [p, path.dirname(p)]));
  return { path: p, name: path.basename(p) || p, dir };
});

ipcMain.handle("files:menu", (event, p, opts) => {
  if (!trusted(event) || typeof p !== "string" || !dropped().has(p)) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  return new Promise((resolve) => {
    let done = false;
    const pick = (choice) => {
      if (done) return;
      done = true;
      resolve(choice);
    };
    const m = Menu.buildFromTemplate([
      { label: "Open in Terminal", click: () => pick("terminal") },
      {
        label: "Reveal in Finder",
        click: () => {
          if (fs.existsSync(p)) shell.showItemInFolder(p);
          pick("reveal");
        },
      },
      { type: "separator" },
      { label: "Remove from Canvas", click: () => pick("remove") },
    ]);
    const x = Number(opts?.x);
    const y = Number(opts?.y);
    m.popup({
      window: win ?? undefined,
      ...(Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : {}),
      // Clicks can land after the close callback on some platforms.
      callback: () => setTimeout(() => pick(null), 150),
    });
  });
});

function spawnTerminal(id, cols, rows, owner, cwd) {
  require("./fix-pty.cjs").fixPty();
  const pty = require("node-pty");
  const sh = loginShell();
  const p = pty.spawn(sh, ["-l"], {
    name: "xterm-256color",
    cols: Math.max(2, cols | 0) || 80,
    rows: Math.max(2, rows | 0) || 24,
    cwd: cwd ?? os.homedir(),
    env: shellEnv(),
  });
  const t = { pty: p, out: "", owner, shell: path.basename(sh) };
  terminals.set(id, t);
  p.onData((data) => {
    t.out = (t.out + data).slice(-REPLAY_MAX);
    if (!t.owner.isDestroyed()) t.owner.send("term:data", id, data);
  });
  p.onExit(({ exitCode }) => {
    t.exited = exitCode ?? null;
    t.pty = null;
    if (!t.owner.isDestroyed()) t.owner.send("term:exit", id, t.exited);
  });
  return t;
}

ipcMain.handle("term:open", (event, id, cols, rows, cwd) => {
  if (!trusted(event) || !validId(id)) throw new Error("Not allowed");
  // An optional working directory: only a dropped folder that still exists.
  const dir = cwd == null || cwd === "" ? undefined : droppedDir(cwd);
  if (dir === null) throw new Error("That folder is no longer available");
  const existing = terminals.get(id);
  if (existing) {
    existing.owner = event.sender;
    return { replay: existing.out, created: false, shell: existing.shell, exited: existing.exited };
  }
  const t = spawnTerminal(id, cols, rows, event.sender, dir);
  return { replay: "", created: true, shell: t.shell };
});

ipcMain.on("term:write", (event, id, data) => {
  if (!trusted(event) || typeof data !== "string") return;
  terminals.get(id)?.pty?.write(data);
});

ipcMain.on("term:resize", (event, id, cols, rows) => {
  if (!trusted(event)) return;
  const c = cols | 0;
  const r = rows | 0;
  if (c < 2 || r < 2 || c > 1000 || r > 1000) return;
  try {
    terminals.get(id)?.pty?.resize(c, r);
  } catch {
    // The shell just exited.
  }
});

ipcMain.on("term:close", (event, id) => {
  if (!trusted(event)) return;
  const t = terminals.get(id);
  if (!t) return;
  terminals.delete(id);
  try {
    t.pty?.kill();
  } catch {
    // Already gone.
  }
});

// --- Browser

const BROWSER_PARTITION = "persist:appos-browser";
/** @type {Map<string, { view: Electron.WebContentsView, win: Electron.BrowserWindow, pinch: boolean }>} */
const browsers = new Map();

function validBrowserId(id) {
  return typeof id === "string" && /^browser-[0-9a-f]{4,32}$/.test(id);
}

/** An http(s) URL, or null. */
function webUrl(u) {
  try {
    const x = new URL(String(u));
    return x.protocol === "http:" || x.protocol === "https:" ? x.href : null;
  } catch {
    return null;
  }
}

/** What was typed in the address bar: a URL, a host, or a search. */
function addressToUrl(input) {
  const text = String(input).trim();
  if (!text) return null;
  const direct = webUrl(text);
  if (direct) return direct;
  if (!/\s/.test(text) && /^[^/]+\.[a-z]{2,}(?::\d+)?(\/.*)?$/i.test(text)) return webUrl(`https://${text}`);
  if (/^localhost(:\d+)?(\/.*)?$/i.test(text)) return webUrl(`http://${text}`);
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

let browserSessionReady = false;
function browserSession() {
  const s = session.fromPartition(BROWSER_PARTITION);
  if (!browserSessionReady) {
    browserSessionReady = true;
    // Pages ask; only fullscreen is granted. No camera, mic, location, etc.
    s.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === "fullscreen"));
  }
  return s;
}

function browserState(id) {
  const b = browsers.get(id);
  if (!b || b.view.webContents.isDestroyed()) return null;
  const wc = b.view.webContents;
  return {
    url: wc.getURL(),
    title: wc.getTitle(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    loading: wc.isLoading(),
    background: b.background ?? null,
  };
}

// The page's own background (body, else html), so the pane behind the view
// and the view's own base match it instead of showing white at the edges.
// Transparent pages keep a white base: that's what they're drawn on.
const PAGE_BG = `(() => {
  const ok = (c) => c && c !== "transparent" && !/rgba\\([^)]*,\\s*0\\)$/.test(c);
  const b = document.body && getComputedStyle(document.body).backgroundColor;
  const h = getComputedStyle(document.documentElement).backgroundColor;
  return ok(b) ? b : ok(h) ? h : null;
})()`;

async function readPageBackground(id) {
  const b = browsers.get(id);
  if (!b || b.view.webContents.isDestroyed()) return;
  let bg = null;
  try {
    const v = await b.view.webContents.executeJavaScript(PAGE_BG, false);
    if (typeof v === "string" && /^rgba?\([\d.,\s%]+\)$/.test(v)) bg = v;
  } catch {}
  if (browsers.get(id) !== b || b.view.webContents.isDestroyed()) return;
  b.view.setBackgroundColor(bg ? cssToHex(bg) : "#ffffff");
  if (bg !== (b.background ?? null)) {
    b.background = bg;
    sendBrowserState(id);
  }
}

// "rgb(r, g, b)" / "rgba(r, g, b, a)" to #rrggbb (setBackgroundColor's form).
function cssToHex(c) {
  const [r, g, bl] = c.replace(/^rgba?\(|\)$/g, "").split(",").map((v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0))));
  return "#" + [r, g, bl].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function sendBrowserState(id) {
  const b = browsers.get(id);
  const state = browserState(id);
  if (b && state && !b.win.isDestroyed()) b.win.webContents.send("browser:state", id, state);
}

function createBrowser(id, url, win) {
  const view = new WebContentsView({
    webPreferences: {
      session: browserSession(),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webviewTag: false,
      preload: path.join(__dirname, "browser-preload.cjs"),
    },
  });
  view.setVisible(false);
  view.setBackgroundColor("#ffffff");
  win.contentView.addChildView(view);
  const entry = { view, win, pinch: false };
  browsers.set(id, entry);
  const wc = view.webContents;
  // Each new page's preload starts not forwarding: tell it who owns pinch.
  wc.on("dom-ready", () => {
    wc.send("browser:pinch-mode", entry.pinch);
    void readPageBackground(id);
  });
  wc.on("did-finish-load", () => void readPageBackground(id));
  // Links that open a window: a new Browser window in appOS.
  wc.setWindowOpenHandler(({ url: next }) => {
    const u = webUrl(next);
    if (u && !win.isDestroyed()) win.webContents.send("browser:new-window", u);
    return { action: "deny" };
  });
  wc.on("will-attach-webview", (e) => e.preventDefault());
  // Web pages only: no file:, chrome:, devtools: or custom schemes.
  const guard = (e, target) => {
    if (!webUrl(target) && target !== "about:blank") e.preventDefault();
  };
  wc.on("will-navigate", (e) => guard(e, e.url));
  wc.on("will-redirect", (e) => guard(e, e.url));
  for (const ev of ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-start-loading", "did-stop-loading"]) {
    wc.on(ev, () => sendBrowserState(id));
  }
  void wc.loadURL(webUrl(url) ?? "about:blank");
  return view;
}

function closeBrowser(id) {
  const b = browsers.get(id);
  if (!b) return;
  browsers.delete(id);
  try {
    if (!b.win.isDestroyed()) b.win.contentView.removeChildView(b.view);
    b.view.webContents.close();
  } catch {
    // Already gone.
  }
}

/** The shell reloaded or navigated: hide its views until panes place them again. */
function hideBrowsers(win) {
  for (const b of browsers.values()) if (b.win === win) b.view.setVisible(false);
}

function browserFor(event, id) {
  if (!trusted(event) || !validBrowserId(id)) return null;
  const b = browsers.get(id);
  return b && !b.view.webContents.isDestroyed() ? b : null;
}

ipcMain.handle("browser:open", (event, id, url) => {
  if (!trusted(event) || !validBrowserId(id)) throw new Error("Not allowed");
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) throw new Error("No window");
  const existing = browsers.get(id);
  if (existing) {
    if (existing.win !== win) {
      existing.win.contentView.removeChildView(existing.view);
      win.contentView.addChildView(existing.view);
      existing.win = win;
    }
    return { created: false, ...browserState(id) };
  }
  createBrowser(id, url, win);
  return { created: true, ...browserState(id) };
});

ipcMain.on("browser:navigate", (event, id, input) => {
  const b = browserFor(event, id);
  const url = b && addressToUrl(input);
  if (b && url) void b.view.webContents.loadURL(url);
});

ipcMain.on("browser:go", (event, id, action) => {
  const b = browserFor(event, id);
  if (!b) return;
  const wc = b.view.webContents;
  if (action === "back" && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  else if (action === "forward" && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  else if (action === "reload") wc.reload();
  else if (action === "stop") wc.stop();
});

// Where the pane is, in the shell page's CSS pixels, and the canvas zoom.
// Hidden panes (other tab, unfocused window, a menu over it) send visible: false.
ipcMain.on("browser:place", (event, id, place) => {
  const b = browserFor(event, id);
  if (!b || !place || typeof place !== "object") return;
  const pinch = place.pinch === true;
  if (pinch !== b.pinch) {
    b.pinch = pinch;
    b.view.webContents.send("browser:pinch-mode", pinch);
  }
  if (!place.visible) {
    b.view.setVisible(false);
    return;
  }
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const pageZoom = b.win.webContents.getZoomFactor();
  // Always covers the pane: no sliver of it at the right or bottom edge.
  b.view.setBounds(viewBounds(place, pageZoom));
  // A canvas window's rounded corners: clip the view's square ones.
  const radius = Math.max(0, Math.round(n(place.radius) * pageZoom));
  if (radius !== (b.radius ?? 0) && typeof b.view.setBorderRadius === "function") {
    b.view.setBorderRadius(radius);
    b.radius = radius;
  }
  const zoom = Math.min(5, Math.max(0.25, n(place.zoom) || 1));
  if (Math.abs(b.view.webContents.getZoomFactor() - zoom) > 1e-3) b.view.webContents.setZoomFactor(zoom);
  b.view.setVisible(true);
  if (place.focus) b.view.webContents.focus();
});

// A pinch over a Browser page in the canvas layout (browser-preload.cjs):
// to the shell, in its page's CSS pixels, for the canvas to zoom at.
ipcMain.on("browser:pinch", (event, p) => {
  let hit;
  for (const [id, b] of browsers) if (b.view.webContents === event.sender) hit = { id, b };
  if (!hit || event.senderFrame !== event.sender.mainFrame || !hit.b.pinch || hit.b.win.isDestroyed()) return;
  if (!p || typeof p !== "object") return;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const x = num(p.x);
  const y = num(p.y);
  const deltaY = num(p.deltaY);
  if (x === null || y === null || deltaY === null || Math.abs(deltaY) > 10000) return;
  const bounds = hit.b.view.getBounds();
  const viewZoom = hit.b.view.webContents.getZoomFactor();
  const pageZoom = hit.b.win.webContents.getZoomFactor() || 1;
  hit.b.win.webContents.send("browser:pinch", hit.id, {
    clientX: (bounds.x + x * viewZoom) / pageZoom,
    clientY: (bounds.y + y * viewZoom) / pageZoom,
    deltaY,
    deltaMode: p.deltaMode === 1 ? 1 : 0,
  });
});

/**
 * A picture of the page for the shell to show while the view is hidden (a
 * move, a menu): a JPEG data URL at the view's size in points (not device
 * pixels), which keeps it quick to make and to send. See snapshotBrowser.
 */
async function snapshotBrowser(b) {
  const image = await b.view.webContents.capturePage();
  if (image.isEmpty()) return null;
  return encodeSnapshot(image, b.view.getBounds().width);
}

/** At `width` points wide, as a JPEG data URL. */
function encodeSnapshot(image, width) {
  const small = width > 0 && image.getSize().width > width * 1.05 ? image.resize({ width, quality: "good" }) : image;
  return `data:image/jpeg;base64,${small.toJPEG(82).toString("base64")}`;
}

ipcMain.handle("browser:snapshot", async (event, id) => {
  const b = browserFor(event, id);
  if (!b) return null;
  try {
    return await snapshotBrowser(b);
  } catch {
    return null;
  }
});

/**
 * A picture of part of the shell page (a window on the canvas, app frames
 * included), for shared frames' previews: page CSS pixels in, a JPEG data
 * URL out, at most 960 points wide. Only what the page itself draws; native
 * Browser views are not in it (they have their own snapshot).
 */
ipcMain.handle("shell:capture", async (event, r) => {
  if (!trusted(event) || !r || typeof r !== "object") return null;
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : NaN);
  const rect = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) };
  if (Object.values(rect).some(Number.isNaN) || rect.width < 8 || rect.height < 8 || rect.width > 8000 || rect.height > 8000) return null;
  try {
    const image = await event.sender.capturePage(rect);
    if (image.isEmpty()) return null;
    return encodeSnapshot(image, Math.min(960, rect.width));
  } catch {
    return null;
  }
});

ipcMain.on("browser:close", (event, id) => {
  if (!trusted(event) || !validBrowserId(id)) return;
  closeBrowser(id);
});

function killAll() {
  for (const t of terminals.values()) {
    try {
      t.pty?.kill();
    } catch {
      // Already gone.
    }
  }
  terminals.clear();
  for (const id of [...browsers.keys()]) closeBrowser(id);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 480,
    minHeight: 360,
    title: "appOS",
    show: !SMOKE,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#ffffff",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webviewTag: false,
      additionalArguments: [`--appos-shell-origin=${SHELL_ORIGIN}`],
    },
  });
  ours.add(win.webContents.id);
  const wcId = win.webContents.id;
  win.on("closed", () => ours.delete(wcId));

  // New windows and links out: the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) hideBrowsers(win);
  });
  win.on("closed", () => {
    for (const [id, b] of browsers) if (b.win === win) closeBrowser(id);
  });

  win.webContents.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    const msg = `appOS could not load ${url} (${desc}).\n\nStart the dashboard (pnpm dev, pnpm sandbox) or run with APPOS_URL=${DEMO_URL}.`;
    void win.loadURL(`data:text/plain;charset=utf-8,${encodeURIComponent(msg)}`);
  });

  void win.loadURL(START_URL.href);
  return win;
}

// View → Tabs / Canvas. The page keeps the choice (src/canvas/layoutMode.ts)
// and reports it, so the checkmark follows the focused window.
const layouts = new Map(); // webContents id → "tabs" | "canvas"

function checkLayout(mode) {
  const item = Menu.getApplicationMenu()?.getMenuItemById(`layout-${mode}`);
  if (item) item.checked = true;
}

function sendLayout(mode) {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => ours.has(w.webContents.id));
  if (win && ours.has(win.webContents.id)) win.webContents.send("view:layout", mode);
}

ipcMain.on("view:layout", (event, mode) => {
  if (!trusted(event) || (mode !== "tabs" && mode !== "canvas")) return;
  layouts.set(event.sender.id, mode);
  if (BrowserWindow.getFocusedWindow()?.webContents === event.sender) checkLayout(mode);
});

app.on("browser-window-focus", (_e, win) => {
  const mode = layouts.get(win.webContents.id);
  if (mode) checkLayout(mode);
});

function menu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { label: "Check for Updates…", enabled: !!updater, click: () => void updater?.check(true) },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { id: "layout-tabs", label: "Tabs", type: "radio", checked: true, accelerator: "CmdOrCtrl+1", click: () => sendLayout("tabs") },
        { id: "layout-canvas", label: "Canvas", type: "radio", accelerator: "CmdOrCtrl+2", click: () => sendLayout("canvas") },
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function smokeBrowser(win) {
  const id = `browser-5a0e${Math.floor(Math.random() * 1e6).toString(16).padStart(5, "0")}`;
  try {
    await win.webContents.executeJavaScript(`(async () => {
      const b = window.apposDesktop;
      await b.browser.open(${JSON.stringify(id)}, "https://example.com/");
      b.browser.place(${JSON.stringify(id)}, { visible: true, x: 0, y: 48, width: 800, height: 600, zoom: 1 });
    })()`);
    const view = browsers.get(id)?.view;
    if (!view) return { ok: false, why: "no view" };
    const t0 = Date.now();
    while ((view.webContents.isLoading() || view.webContents.getTitle() === "") && Date.now() - t0 < 20000) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const title = view.webContents.getTitle();
    // A snapshot (what the pane shows while the view moves): how long it
    // takes through the bridge, and that it is an image. A hidden window has
    // no surface to capture, so it shows, fully transparent, meanwhile. With
    // no display at all (a locked or headless Mac) the capture can't run;
    // then only the encode is timed, on a page-sized image.
    win.setOpacity(0);
    win.showInactive();
    await new Promise((r) => setTimeout(r, 500));
    const snap = await win.webContents.executeJavaScript(`(async () => {
      const times = [];
      let src = null;
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        src = await window.apposDesktop.browser.snapshot(${JSON.stringify(id)});
        times.push(Math.round((performance.now() - t0) * 10) / 10);
      }
      return { times, kind: src && src.slice(0, 23), bytes: src ? src.length : 0 };
    })()`);
    win.hide();
    win.setOpacity(1);
    if (!snap.kind) {
      const { nativeImage } = require("electron");
      const w = 1800;
      const h = 1280;
      // Noise, like a page's detail (flat colour encodes in no time).
      const crypto = require("node:crypto");
      const big = nativeImage.createFromBitmap(crypto.randomBytes(w * h * 4), { width: w, height: h });
      const t0 = performance.now();
      const url = encodeSnapshot(big, w / 2);
      snap.encodeOnly = { ms: Math.round((performance.now() - t0) * 10) / 10, bytes: url.length, pngMs: 0 };
      const t1 = performance.now();
      big.toDataURL();
      snap.encodeOnly.pngMs = Math.round((performance.now() - t1) * 10) / 10;
    }
    console.log(`[smoke] browser snapshot ${JSON.stringify(snap)}`);
    const snapped = snap.kind ? snap.kind === "data:image/jpeg;base64," && snap.bytes > 1000 : snap.encodeOnly.bytes > 1000;
    const pageSees = await view.webContents.executeJavaScript(`typeof window.apposDesktop !== "undefined"`);
    const partition = view.webContents.session === session.fromPartition(BROWSER_PARTITION);
    // A pinch over the page (as a canvas window) reaches the shell, in its coordinates.
    await win.webContents.executeJavaScript(`(() => {
      window.__smokePinch = [];
      window.apposDesktop.browser.onPinch((id, p) => window.__smokePinch.push({ id, ...p }));
      window.apposDesktop.browser.place(${JSON.stringify(id)}, { visible: true, x: 0, y: 48, width: 800, height: 600, zoom: 1, pinch: true });
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    // (A hidden window gets no real input, so the page dispatches the wheel;
    // the preload's listener sees it the same way.)
    const blocked = await view.webContents.executeJavaScript(`(() => {
      const e = new WheelEvent("wheel", { ctrlKey: true, clientX: 100, clientY: 120, deltaY: -40, cancelable: true, bubbles: true });
      document.dispatchEvent(e);
      return e.defaultPrevented;
    })()`);
    let pinch = [];
    for (let i = 0; i < 30 && pinch.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      pinch = await win.webContents.executeJavaScript(`window.__smokePinch`);
    }
    const p = pinch[0];
    const pinched = blocked && !!p && p.id === id && Math.abs(p.clientX - 100) < 2 && Math.abs(p.clientY - 168) < 2;
    await win.webContents.executeJavaScript(`window.apposDesktop.browser.close(${JSON.stringify(id)})`);
    await new Promise((r) => setTimeout(r, 200));
    return {
      ok: title === "Example Domain" && !pageSees && partition && pinched && snapped && !browsers.has(id),
      title,
      pageSees,
      partition,
      snapped,
      pinch: p ?? null,
    };
  } catch (e) {
    return { ok: false, why: String(e) };
  }
}

async function smokeCwd(win) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "appos-smoke-cwd-")));
  try {
    // What the preload reports for a real drop.
    addDropped(dir);
    const r = await win.webContents.executeJavaScript(`(async () => {
      const b = window.apposDesktop;
      const id = "terminal-5c0e" + Math.floor(Math.random() * 1e6).toString(16).padStart(5, "0");
      let out = "";
      const off = b.terminal.onData((tid, d) => { if (tid === id) out += d; });
      await b.terminal.open(id, 100, 30, ${JSON.stringify(dir)});
      b.terminal.write(id, "echo appos-pwd:$(pwd):\\r");
      const want = "appos-pwd:" + ${JSON.stringify(dir)} + ":";
      const t0 = Date.now();
      while (!out.includes(want) && Date.now() - t0 < 20000) await new Promise((s) => setTimeout(s, 100));
      off();
      b.terminal.close(id);
      let refused = false;
      try {
        await b.terminal.open("terminal-5d0e" + Math.floor(Math.random() * 1e6).toString(16).padStart(5, "0"), 80, 24, "/usr");
      } catch {
        refused = true;
      }
      // A File the page made has no path: no icon, nothing registered.
      const madeUp = await b.files.dropped(new File(["x"], "made-up"));
      return { pwd: out.includes(want), refused, madeUp, tail: out.slice(-160) };
    })()`);
    return { ok: r.pwd && r.refused && r.madeUp === null, ...r };
  } catch (e) {
    return { ok: false, why: String(e) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * APPOS_SMOKE=1: load the shell hidden, open a terminal through the real
 * bridge from the page, wait for the shell to print, then quit. Exit 0 on
 * success. Used to check a build without a GUI session.
 */
async function smoke(win) {
  const end = (code) => {
    killAll();
    fs.rmSync(smokeProfile, { recursive: true, force: true });
    app.exit(code);
  };
  const fail = (why) => {
    console.error(`[smoke] FAIL ${why}`);
    end(1);
  };
  const timer = setTimeout(() => fail("timeout"), 45_000);
  await new Promise((r) => win.webContents.once("did-finish-load", r));
  try {
    const result = await win.webContents.executeJavaScript(`(async () => {
      const b = window.apposDesktop;
      if (!b) return { ok: false, why: "no bridge on " + location.origin };
      const id = "terminal-5a0e" + Math.floor(Math.random() * 1e6).toString(16).padStart(5, "0");
      let out = "";
      const off = b.terminal.onData((tid, d) => { if (tid === id) out += d; });
      const r = await b.terminal.open(id, 100, 30);
      b.terminal.write(id, "echo appos-smoke-$((6*7))\\r");
      const t0 = Date.now();
      while (!out.includes("appos-smoke-42") && Date.now() - t0 < 20000) await new Promise((s) => setTimeout(s, 100));
      off();
      b.terminal.close(id);
      // A sandboxed app frame must not see the bridge.
      const f = document.querySelector("iframe");
      let frameSees = null;
      try { frameSees = !!(f && f.contentWindow && f.contentWindow.apposDesktop); } catch { frameSees = false; }
      return { ok: out.includes("appos-smoke-42"), shell: r.shell, origin: location.origin, frameSees, tail: out.slice(-200) };
    })()`);
    console.log(`[smoke] ${JSON.stringify(result)}`);
    // A terminal in a dropped folder: pwd prints it. A folder never dropped is refused.
    const cwd = await smokeCwd(win);
    console.log(`[smoke] cwd ${JSON.stringify(cwd)}`);
    result.ok = result.ok && cwd.ok;
    // The Browser: a view loads example.com, and the page never sees the bridge.
    const browser = await smokeBrowser(win);
    console.log(`[smoke] browser ${JSON.stringify(browser)}`);
    result.ok = result.ok && browser.ok;
    // APPOS_SMOKE_SHOT=<file.png>: also open the Terminal app in the canvas
    // layout, run a command in it, and save a picture of the window.
    const shot = process.env.APPOS_SMOKE_SHOT;
    if (result.ok && shot) {
      const id = `terminal-5b0e${Date.now().toString(16).slice(-6)}`;
      await win.webContents.executeJavaScript(`localStorage.setItem("appos:layout", "canvas")`);
      win.setSize(1440, 920);
      await win.loadURL(new URL(`/apps/${id}`, START_URL).href);
      await new Promise((r) => setTimeout(r, 2500));
      await win.webContents.executeJavaScript(
        `window.apposDesktop.terminal.write(${JSON.stringify(id)}, "printf '\\\\e[1;32mappOS\\\\e[0m terminal: %s\\\\n' \\"$SHELL\\"; ls -G ~ | head -8\\r")`,
      );
      await new Promise((r) => setTimeout(r, 1500));
      const image = await win.webContents.capturePage();
      require("node:fs").writeFileSync(shot, image.toPNG());
      console.log(`[smoke] screenshot ${shot} ${image.getSize().width}x${image.getSize().height}`);
      // Then a Browser window through the real pane: where main put its view.
      const bid = `browser-5b0e${Date.now().toString(16).slice(-6)}`;
      await win.webContents.executeJavaScript(`localStorage.setItem("appos:browser:${bid}", "https://example.com/")`);
      await win.loadURL(new URL(`/apps/${bid}`, START_URL).href);
      await new Promise((r) => setTimeout(r, 4000));
      const b = browsers.get(bid);
      const pane = await win.webContents.executeJavaScript(
        `(() => { const r = document.querySelector('.browser-view').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, tab: document.querySelector('.canvas-window.focused .canvas-window-name')?.textContent }; })()`,
      );
      console.log(`[smoke] browser pane ${JSON.stringify(pane)} view ${JSON.stringify(b && { bounds: b.view.getBounds(), visible: b.view.getVisible(), zoom: b.view.webContents.getZoomFactor(), title: b.view.webContents.getTitle(), background: b.background ?? null, radius: b.radius ?? 0 })}`);
    }
    clearTimeout(timer);
    end(result.ok ? 0 : 1);
  } catch (e) {
    fail(String(e));
  }
}

app.whenReady().then(() => {
  app.setAboutPanelOptions({ applicationName: "appOS Desktop", applicationVersion: app.getVersion(), version: `build ${BUILD}` });
  if (!SMOKE && app.isPackaged) {
    // Flags the relaunched copy needs too (open drops the environment).
    const forwardArgs = process.argv.filter((a) => /^--(url|user-data|update-feed|update-auto|update-interval)=/.test(a));
    if (FEED_OVERRIDE && !argValue("--update-feed")) forwardArgs.push(`--update-feed=${FEED_OVERRIDE}`);
    if (UPDATE_AUTO && !argValue("--update-auto")) forwardArgs.push("--update-auto=1");
    updater = require("./update.cjs").startUpdater({
      app,
      dialog,
      current: { version: app.getVersion(), build: BUILD },
      feedUrl: FEED_URL,
      auto: UPDATE_AUTO,
      // --update-interval=<seconds>: check more often (tests).
      intervalMs: Number(argValue("--update-interval")) * 1000 || undefined,
      forwardArgs,
    });
  }
  menu();
  // Clipboard read (terminal paste) for the shell only; nothing else asks.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const origin = (() => {
      try {
        return new URL(details.requestingUrl).origin;
      } catch {
        return "";
      }
    })();
    const shellOnly = ["clipboard-read", "clipboard-sanitized-write"];
    if (shellOnly.includes(permission)) return cb(origin === SHELL_ORIGIN && ours.has(wc.id));
    // The microphone, never the camera: the shell's voice capability, or an
    // app frame the shell delegated it to (allow="microphone", only after
    // the user granted it in appOS's own prompt; src/lib/permissions.ts).
    if (permission === "media") {
      const types = details.mediaTypes ?? [];
      return cb(ours.has(wc.id) && types.length > 0 && types.every((t) => t === "audio"));
    }
    cb(["notifications", "fullscreen"].includes(permission));
  });
  const win = createWindow();
  if (SMOKE) void smoke(win);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  killAll();
  app.quit();
});

app.on("before-quit", killAll);
