import { upgradeSheet } from "./update-text.ts";
import { CloudError } from "./cloud-error.ts";
import { ask, fromShell } from "./shell-ask.ts";
import { appName } from "./hello.ts";
import { liveWorkerJson } from "./live-workers.ts";

// --- Sheets the SDK shows by itself (sign in, update, approve)

let sheetHost: HTMLElement | undefined;
function closeSheet() {
  sheetHost?.remove();
  sheetHost = undefined;
}

/** A small question over the app's page, inside its frame, drawn as the kit's Confirm is. */
export function showSheet(opts: {
  title: string;
  text: string;
  actions?: { label: string; primary?: boolean; run: () => void | Promise<void> }[];
  dismissable?: boolean;
}) {
  closeSheet();
  const host = document.createElement("div");
  host.setAttribute("data-alto-sheet", "");
  const root = host.attachShadow({ mode: "open" });
  // The kit's Confirm (packages/ui/src/kit/kit.css .confirm, its buttons .outline-btn and .solid-btn), by its values:
  // the sheet shows in any app's page, with the kit's styles or without, so it brings its own.
  root.innerHTML = `<style>
    :host { all: initial; }
    .scrim { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; padding: 16px;
      background: #0000004d; font: 400 13px/18px "Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      animation: fade 150ms ease-out; }
    .sheet { box-sizing: border-box; width: min(360px, 100%); padding: 20px; border-radius: 20px; background: #ffffff; color: #171717;
      box-shadow: 0 14px 26px -5px #0000002e, 0 3px 6px -1px #00000017, 0 0 0 0.5px #00000012; overflow-wrap: anywhere;
      animation: rise 150ms cubic-bezier(0.22, 1, 0.36, 1); }
    h2 { margin: 0; font-weight: 500; font-size: 15px; line-height: 20px; } p { margin: 8px 0 0; color: #666666; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; margin-top: 20px; }
    button { height: 32px; padding: 0 14px; border: 0; border-radius: 999px; outline: 0; background: none; color: inherit; font: inherit;
      box-shadow: inset 0 0 0 1px #00000012; white-space: nowrap; cursor: pointer; }
    button:is(:hover, :focus-visible) { background: #f3f3f3; }
    button.primary { background: #171717; color: #ffffff; box-shadow: none; }
    button.primary:is(:hover, :focus-visible) { background: #171717; opacity: 0.88; }
    button:disabled { opacity: 0.5; cursor: default; }
    @keyframes fade { from { opacity: 0; } } @keyframes rise { from { opacity: 0; scale: 0.97; } }
    @media (prefers-color-scheme: dark) { .sheet { background: #262626; color: #f3f3f3;
        box-shadow: 0 14px 30px -5px #00000080, 0 3px 8px -1px #0000004d, 0 0 0 0.5px #ffffff2b; } p { color: #b0b0b0; }
      button { box-shadow: inset 0 0 0 1px #ffffff21; } button:is(:hover, :focus-visible) { background: #ffffff14; }
      button.primary, button.primary:is(:hover, :focus-visible) { background: #f3f3f3; color: #171717; } }
    @media (prefers-reduced-motion: reduce) { .scrim, .sheet { animation: none; } }
  </style><div class="scrim" role="dialog" aria-modal="true"><div class="sheet"><h2></h2><p></p><div class="row"></div></div></div>`;
  root.querySelector("h2")!.textContent = opts.title;
  root.querySelector("p")!.textContent = opts.text;
  const row = root.querySelector(".row")!;
  const actions = [...(opts.actions ?? [])];
  // "Not now" beside something to do; alone, the sheet only informs.
  if (opts.dismissable !== false) actions.unshift({ label: actions.length ? "Not now" : "OK", run: () => {} });
  for (const a of actions) {
    const b = document.createElement("button");
    b.textContent = a.label;
    if (a.primary) b.className = "primary";
    b.onclick = async () => {
      b.disabled = true;
      try {
        await a.run();
      } finally {
        // A sheet the action showed instead (why it failed) stays.
        if (sheetHost === host) closeSheet();
      }
    };
    row.append(b);
  }
  document.body.append(host);
  sheetHost = host;
}

/** The LiveWorker a backend path belongs to ("/actor/<id>"), if any. */
export const liveWorkerPathOf = (path: string) => /^\/actor\/[^/?#]+/.exec(path)?.[0];

/**
 * The owner's Approve or Deny of the newer build waiting on the LiveWorker at `liveWorkerPath`; `done` runs once the host
 * took it. A refusal shows the host's words in a sheet of its own, with Try again when the app's identity couldn't be
 * checked just then.
 */
export async function decideUpgrade(liveWorkerPath: string, approve: boolean, done?: () => void) {
  const open = sheetHost;
  try {
    await liveWorkerJson(`${liveWorkerPath}/_upgrade`, { method: "POST", json: { approve } });
  } catch (e) {
    // liveWorkerJson's explain() already put up its own sheet for it (Sign in).
    if (sheetHost && sheetHost !== open) return;
    const again = e instanceof CloudError && e.code === "identity-offline";
    showSheet({
      title: `Couldn't ${approve ? "approve" : "deny"} the update`,
      text: e instanceof Error ? e.message : String(e),
      dismissable: again,
      actions: [
        again
          ? { label: "Try again", primary: true, run: () => decideUpgrade(liveWorkerPath, approve, done) }
          : { label: "OK", primary: true, run: () => {} },
      ],
    });
    return;
  }
  done?.();
}

/** The sign-in sheet goes by itself once they are signed in again, from another tab too: Alto says so (alto:signed-in). */
function untilSignedIn(sheet: HTMLElement | undefined) {
  const heard = (e: MessageEvent<{ type?: unknown } | null>) => {
    if (sheetHost !== sheet) return removeEventListener("message", heard);
    if (!fromShell(e) || e.data?.type !== "alto:signed-in") return;
    removeEventListener("message", heard);
    closeSheet();
  };
  addEventListener("message", heard);
}

/** Shows the built-in sheet for a cloud problem the user can act on (`liveWorkerPath`: the LiveWorker the call went to). */
export function explain(error: CloudError, liveWorkerPath?: string) {
  switch (error.code) {
    case "signed-out":
      showSheet({
        title: "Sign in to continue",
        text: `Sign in to Alto to keep using ${appName}.`,
        actions: [{ label: "Sign in", primary: true, run: () => void ask("alto:sign-in").catch(() => {}) }],
      });
      untilSignedIn(sheetHost);
      break;
    case "upgrade-pending":
    case "upgrade-denied": {
      const sheet = upgradeSheet(appName, error.code, error.message, error.details);
      const reload = () => location.reload();
      showSheet({
        title: sheet.title,
        text: sheet.text,
        // The owner decides here, on the LiveWorker the call went to; once it's approved the page loads the new build.
        actions: liveWorkerPath
          ? sheet.actions.map((a) =>
              a === "approve"
                ? { label: "Approve", primary: true, run: () => decideUpgrade(liveWorkerPath, true, reload) }
                : { label: "Deny", run: () => decideUpgrade(liveWorkerPath, false) },
            )
          : [],
      });
      break;
    }
  }
}
