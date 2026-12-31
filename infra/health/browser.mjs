// What every check of Alto's that starts a browser shares (the health check here, scripts/check-app-load.mjs,
// scripts/checks/check-shell-load.mjs), so that they test a browser people have and agree on what an app that shows is.
// It imports nothing: the health check's container has playwright-core, the repo playwright, and each hands in its own.

/** Playwright's own --disable-features for this browser, once it has been looked up. */
let found;

/**
 * `options` for chromium.launch or launchPersistentContext, changed so that the browser keeps third-party storage
 * partitioned, as every person's does. Playwright starts Chromium with ThirdPartyStoragePartitioning among its
 * --disable-features: an app's frame, which is on another site than the shell, then gets storage no person's browser
 * gives it, and a check passes or fails for a browser nobody has. Only that one entry is left out: the browser is
 * started once to read the line Playwright gives it.
 */
export async function asPeopleHaveIt(chromium, options = {}) {
  // A start that fails isn't kept: the next call looks again.
  found ??= (async () => {
    // The browser tells its own line only when it is automated.
    const browser = await chromium.launch({ ...options, args: [...(options.args ?? []), "--enable-automation"] });
    try {
      const { arguments: line } = await (await browser.newBrowserCDPSession()).send("Browser.getBrowserCommandLine");
      return line.find((a) => a.startsWith("--disable-features=") && a.slice(19).split(",").includes("ThirdPartyStoragePartitioning"));
    } finally {
      await browser.close();
    }
  })().catch((e) => {
    found = undefined;
    throw e;
  });
  const theirs = await found;
  // A Playwright that no longer turns it off needs nothing.
  if (!theirs) return options;
  const ours = `--disable-features=${theirs.slice(19).split(",").filter((f) => f !== "ThirdPartyStoragePartitioning").join(",")}`;
  return { ...options, ignoreDefaultArgs: [theirs], args: [...(options.args ?? []), ours] };
}

/** An app's own origin. Not the one the shell keeps warm for the next app (workers/sandbox KEEP_LABEL), which is a boot page and no app. */
export const APP_HOST = /^(?!appos-keep\.).+\.apps\.auiusercontent\.com$/;

/** The app's own page among `page`'s frames: on an app's origin, and past all of /__alto/ (the boot page that checks and installs it, and the sandbox's other pages). */
export const appFrame = (page) => page.frames().find((f) => URL.canParse(f.url()) && APP_HOST.test(new URL(f.url()).hostname) && !new URL(f.url()).pathname.startsWith("/__alto/"));

/**
 * Run in an app's own page (frame.evaluate): whether it shows something to see, words or a picture. An element alone is
 * none: every page has the empty one its app draws into. Nor is the sandbox's alto:painted: its script sends that for
 * a page whose own scripts never ran.
 */
export const drew = () => !!document.body && (!!document.body.innerText.trim() || [...document.body.querySelectorAll("canvas, svg, img, video, input, textarea, iframe")].some((e) => e.getClientRects().length > 0));
