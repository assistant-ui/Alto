// A lazy import that failed every try. Each says which kind it is. Someone waits for it: LazyPart
// for a part of the page, waited() for what a click or an app loads, and the person is
// offered a reload; or its caller shows the error where the person looks. Nobody waits for it: background(), or a catch
// of its own, and it fails without a word. One that nobody caught is a caller that was missed, and is filed.
// The page never reloads by itself here: someone may be typing or drawing in it. (A page that never drew loads itself
// again.)
import { filesOf, isStaleChunk, onChunkFailed } from "./chunk-retry";

/** What a person reads when a part of Alto they asked for didn't load. */
export const CHUNK_FAILED = "Part of Alto didn't load. Reload to try again.";

/** And when its file is gone, which no reload of the part can bring back. */
export const CHUNK_GONE = "This tab runs an older version of Alto, and this part of it is gone.";
export const OPEN_CURRENT = "Open the current version";
/** The same page in a new tab, which is the current version: what is open in this one stays. */
export const openCurrent = () => void window.open(location.href, "_blank", "noopener");

/** What is shown now, by its key: each notice once, however often it is asked for, with the words and the button it was asked for with last. */
const shown = new Map<string, { says: (words: string, action: { label: string; run: () => void }) => void; away: () => void }>();
/** Takes the notice with this key away, if it is there: what it says is no longer so. */
export const noticeAway = (key: string): void => shown.get(key)?.away();
let stack: HTMLElement | undefined;

/**
 * A notice of the shell's own at the bottom of the page: `words` and a button (Reload, unless `action` says another),
 * until it is pressed; or, where it can be `dismissed`, Dismiss, which does nothing else. Several stand above each other. Styled only here, inline: it also shows when the stylesheet
 * didn't load. It looks like the shell's other notices. `key`: what it is about, where its words alone don't say.
 */
export function notice(words = CHUNK_FAILED, action = { label: "Reload", run: () => location.reload() }, dismissed = false, key = words) {
  const there = shown.get(key);
  if (there) return there.says(words, action);
  if (!stack?.isConnected) {
    stack = document.createElement("div");
    stack.style.cssText =
      "position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:50;" +
      "display:flex;flex-direction:column;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 32px)";
    document.body.append(stack);
  }
  const box = document.createElement("div");
  box.style.cssText =
    "display:flex;align-items:center;gap:8px;padding:8px 8px 8px 14px;" +
    "border:1px solid var(--border, GrayText);border-radius:10px;background:var(--bg, Canvas);color:var(--fg, CanvasText);" +
    "font:13px -apple-system, system-ui, sans-serif;box-shadow:0 4px 16px rgb(0 0 0 / 0.12)";
  box.setAttribute("role", "status");
  const text = document.createElement("span");
  const button = document.createElement("button");
  button.type = "button";
  const away = () => {
    box.remove();
    shown.delete(key);
  };
  const says = (words: string, { label, run }: typeof action) => {
    text.textContent = words;
    button.textContent = label;
    button.onclick = () => (away(), run());
  };
  says(words, action);
  shown.set(key, { says, away });
  box.append(text);
  if (dismissed) {
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.style.cssText = "border-color:transparent;background:none;color:inherit;font-weight:inherit";
    dismiss.textContent = "Dismiss";
    dismiss.onclick = away;
    box.append(dismiss);
  }
  box.append(button);
  stack.append(box);
}

/** Tells the person that something they asked for didn't load, and what helps. */
export async function offerCurrent(error: unknown): Promise<void> {
  if (await chunkGone(error)) notice(CHUNK_GONE, { label: OPEN_CURRENT, run: openCurrent });
  else notice();
}

/** A file of Alto's own didn't load, so nothing was asked of anybody: its words say what helps. Never a TypeError, which stands for a lost connection. */
export class PartError extends Error {}
/** `error` as one, where a lazy import failed and the site answers for its file. Without an answer it is the line that is down. */
export async function partError(error: unknown): Promise<PartError | undefined> {
  const gone = isStaleChunk(error) ? await chunkGone(error) : undefined;
  return gone === undefined ? undefined : new PartError(gone ? CHUNK_GONE : CHUNK_FAILED, { cause: error });
}

/** The failures waited() told the person of. */
const said = new WeakSet<object>();

/** An import a person waits for, or work that makes one, where nothing else tells them it failed. */
export function waited<T>(load: Promise<T>): Promise<T> {
  load.catch((error: unknown) => {
    if (!isStaleChunk(error)) return;
    if (error instanceof Error) said.add(error);
    void offerCurrent(error);
  });
  return load;
}

/** Work of the shell's own that makes an import: one that doesn't load ends it, and it is done again another time. */
export function background(work: Promise<unknown>): Promise<void> {
  return work.then(
    () => {},
    (error: unknown) => {
      if (!isStaleChunk(error)) throw error;
    },
  );
}

/**
 * The address of a file a failed lazy import needed that is gone from this site (404), false (all of them answer), or
 * undefined (no answer, or no file known). Built files stay 30 days after a deploy replaced them, so
 * gone means a tab open longer than that, or a file taken away.
 */
async function askGone(error: unknown): Promise<string | false | undefined> {
  const named = /(?:https?:\/\/[^\s'"]+?|\/(?:explore\/)?assets\/[^\s'"]+?)\.(?:js|css)\b/.exec(error instanceof Error ? error.message : String(error))?.[0];
  const urls = [...new Set([...(named ? [named] : []), ...filesOf(error)].map((file) => new URL(file, location.href).href))].filter((url) => new URL(url).origin === location.origin);
  if (!urls.length) return undefined;
  const found = await Promise.all(
    urls.map((url) =>
      fetch(url, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(5000) }).then(
        (res) => (res.status === 404 ? url : res.ok ? false : undefined),
        () => undefined,
      ),
    ),
  );
  return found.find((gone) => gone) || (found.includes(undefined) ? undefined : false);
}

const asked = new WeakMap<object, ReturnType<typeof askGone>>();
/** askGone, once for each failure. */
export function chunkGone(error: unknown): ReturnType<typeof askGone> {
  if (!(error instanceof Error)) return askGone(error);
  let answer = asked.get(error);
  if (!answer) asked.set(error, (answer = askGone(error)));
  return answer;
}

/** The built file a failed import names, for a report: its name alone, never the error's own words. */
const fileOf = (error: unknown) => /\/assets\/([\w.-]+\.(?:js|css))\b/.exec([error instanceof Error ? error.message : String(error), ...filesOf(error)].join(" "))?.[1] ?? "a file the browser doesn't name";

/**
 * Files a lazy import that failed every try though its file is there ("chunk"), one whose file is gone ("chunk-gone"),
 * and any whose failure nobody caught. One without an answer is the network's, and isn't filed.
 */
export function watchStaleChunks(fileError: (code: "chunk" | "chunk-gone", message: string) => void): void {
  onChunkFailed(async (error) => {
    const gone = await chunkGone(error);
    if (gone) fileError("chunk-gone", `A built file is gone: ${fileOf(gone)}`);
    if (gone === false) fileError("chunk", `A lazy import failed though its file is there: ${fileOf(error)}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    if (!isStaleChunk(e.reason)) return;
    e.preventDefault();
    if (!said.has(e.reason)) fileError("chunk", `A lazy import failed and its caller neither says so nor marks it background: ${fileOf(e.reason)}`);
  });
}
