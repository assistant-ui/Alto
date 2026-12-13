// Auto-update without Squirrel (which needs a Developer ID signature we
// don't have). The feed is a latest.json next to the zip:
//   { "version": "0.0.1", "build": 12, "url": "appOS-Desktop-0.0.1-b12.zip", "sha256": "…", "notes": "…", "signature": "…" }
// `url` may be relative to the feed. Only a feed signed by a key this build
// pins (release-key.cjs) is read, so whoever serves it can't name another
// zip or hash. When the feed's build is newer than ours: download the zip,
// check its sha256, unzip it, strip quarantine, and
// ask to restart. A detached shell script waits for us to quit, swaps the
// .app bundle we run from for the new one, and (if asked) relaunches it.
// "Later" swaps on the next quit. Network errors are logged, never shown,
// unless the person asked via "Check for Updates…".

const { execFile, spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { verifyFeed } = require("./release-key.cjs");

const DEFAULT_FEED = "https://mac-mini.taile68139.ts.net:10063/latest.json";
const INTERVAL_MS = 30 * 60 * 1000;

/** A validated feed, signed by a pinned release key, or throws. `url` comes back absolute. */
function parseFeed(text, feedUrl) {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== "object") throw new Error("feed is not an object");
  if (!verifyFeed(raw)) throw new Error("feed: not signed by a release key this build trusts");
  const { version, build, url, sha256, notes } = raw;
  if (typeof version !== "string" || !version) throw new Error("feed: bad version");
  if (!Number.isInteger(build) || build < 1) throw new Error("feed: bad build");
  if (typeof url !== "string" || !url) throw new Error("feed: bad url");
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) throw new Error("feed: bad sha256");
  const abs = new URL(url, feedUrl);
  if (abs.protocol !== "https:" && abs.protocol !== "http:") throw new Error("feed: url must be http(s)");
  return { version, build, url: abs.href, sha256: sha256.toLowerCase(), notes: typeof notes === "string" ? notes : "" };
}

/** True when the feed offers something newer than (version, build). */
function isNewer(feed, current) {
  const v = compareVersions(feed.version, current.version);
  if (v !== 0) return v > 0;
  return feed.build > (current.build | 0);
}

/** Numeric dotted compare: -1, 0 or 1. Missing parts count as 0. */
function compareVersions(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** The .app bundle containing an executable path, or null. */
function bundleOf(execPath) {
  const app = path.resolve(execPath, "../../..");
  return app.endsWith(".app") ? app : null;
}

const SWAP_SCRIPT = `#!/bin/sh
# appOS Desktop update: wait for the app to quit, swap the bundle, relaunch.
pid="$1"; new="$2"; target="$3"; relaunch="$4"; shift 4
i=0
while kill -0 "$pid" 2>/dev/null; do
  sleep 0.2; i=$((i+1))
  [ "$i" -gt 600 ] && exit 1
done
old="$target.old-$$"
if mv "$target" "$old"; then
  if mv "$new" "$target"; then rm -rf "$old"; else mv "$old" "$target"; fi
fi
[ "$relaunch" = 1 ] && open "$target" --args "$@"
exit 0
`;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err, _out, stderr) => (err ? reject(new Error(`${cmd}: ${stderr || err.message}`)) : resolve()));
  });
}

/**
 * Starts checking. `opts`: { app, dialog, current: {version, build},
 * feedUrl, auto (restart without asking), intervalMs, forwardArgs }.
 * Returns { check(manual) }.
 */
function startUpdater(opts) {
  const { app, dialog, current, feedUrl } = opts;
  const logFile = path.join(app.getPath("userData"), "update.log");
  const log = (msg) => {
    const line = `${new Date().toISOString()} ${msg}\n`;
    process.stdout.write(`[update] ${msg}\n`);
    try {
      fs.appendFileSync(logFile, line);
    } catch {
      // No log; keep going.
    }
  };
  const target = bundleOf(process.execPath);
  /** @type {{ build: number, version: string, app: string } | null} */
  let staged = null;
  let busy = false;
  let swapping = false;

  log(`start ${current.version} (build ${current.build}) at ${target ?? process.execPath}, feed ${feedUrl}`);

  function swap(relaunch) {
    if (!staged || !target || swapping) return;
    swapping = true;
    const script = path.join(path.dirname(path.dirname(staged.app)), "swap.sh");
    fs.writeFileSync(script, SWAP_SCRIPT, { mode: 0o755 });
    const child = spawn("/bin/sh", [script, String(process.pid), staged.app, target, relaunch ? "1" : "0", ...opts.forwardArgs], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    log(`swap to build ${staged.build} (relaunch ${relaunch})`);
  }

  app.on("will-quit", () => swap(false));

  async function download(feed) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "appos-update-"));
    try {
      return await unpack(feed, dir);
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw e;
    }
  }

  async function unpack(feed, dir) {
    const res = await fetch(feed.url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
    if (!res.ok) throw new Error(`download ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const sum = crypto.createHash("sha256").update(buf).digest("hex");
    if (sum !== feed.sha256) throw new Error(`sha256 mismatch: got ${sum}`);
    const zip = path.join(dir, "update.zip");
    fs.writeFileSync(zip, buf);
    const out = path.join(dir, "app");
    fs.mkdirSync(out);
    await run("/usr/bin/ditto", ["-x", "-k", zip, out]);
    fs.rmSync(zip);
    const name = fs.readdirSync(out).find((n) => n.endsWith(".app"));
    if (!name) throw new Error("no .app in the zip");
    const appPath = path.join(out, name);
    await run("/usr/bin/xattr", ["-cr", appPath]);
    return appPath;
  }

  async function prompt(manual) {
    if (!staged) return;
    if (opts.auto) {
      log("auto restart");
      return restart();
    }
    const { response } = await dialog.showMessageBox({
      type: "info",
      message: "Update ready",
      detail: `appOS Desktop ${staged.version} (build ${staged.build}) is downloaded.${staged.notes ? `\n\n${staged.notes}` : ""}\n\nRestart now, or it installs when you quit.`,
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) restart();
    else if (manual) log("later");
  }

  function restart() {
    swap(true);
    app.quit();
  }

  async function check(manual = false) {
    if (busy) return;
    // Already downloaded: ask again only when asked; otherwise it waits for quit.
    if (staged) return manual ? prompt(manual) : undefined;
    busy = true;
    try {
      if (!target) throw new Error(`not running from an .app bundle (${process.execPath})`);
      if (target.includes("/AppTranslocation/")) throw new Error("app is translocated; run xattr -cr on it once");
      fs.accessSync(path.dirname(target), fs.constants.W_OK);
      const res = await fetch(feedUrl, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`feed ${res.status}`);
      const feed = parseFeed(await res.text(), feedUrl);
      if (!isNewer(feed, current)) {
        log(`up to date (feed build ${feed.build})`);
        if (manual) {
          await dialog.showMessageBox({ type: "info", message: "You're up to date", detail: `appOS Desktop ${current.version} (build ${current.build}) is the latest.` });
        }
        return;
      }
      log(`found build ${feed.build}, downloading ${feed.url}`);
      const appPath = await download(feed);
      staged = { build: feed.build, version: feed.version, notes: feed.notes, app: appPath };
      log(`staged build ${feed.build} at ${appPath}`);
    } catch (e) {
      log(`check failed: ${e instanceof Error ? e.message : String(e)}`);
      if (manual) await dialog.showMessageBox({ type: "warning", message: "Couldn't check for updates", detail: e instanceof Error ? e.message : String(e) });
      return;
    } finally {
      busy = false;
    }
    await prompt(manual);
  }

  setTimeout(() => void check(), 3000);
  setInterval(() => void check(), opts.intervalMs || INTERVAL_MS).unref?.();
  return { check };
}

module.exports = { DEFAULT_FEED, startUpdater };
