// What a companion origin (config.ts) shows when its service worker has no page to serve: the first time, after the
// app updates, and on every navigation that didn't come through here. In a frame of its app only (messages go to and
// come from the app's origin, so under anyone else it waits), it asks the app's page (inject.ts) for the app's
// verified bundle, stores it once it checks out as the bundle the app's record names (the app's origin, which may be
// salted or made for a parent, is what ties it to the app: only this origin's app can answer), lets the service worker serve this one navigation
// with the bundle hash the app sent, and goes back to the URL it was opened with. When the app's boot page erases the
// app (boot.ts), it answers with alto:companion-erase instead, and this origin's storage goes too.
import { rangeHash } from "../../../packages/app-bundle/src/swbn/range";
import { sha512Hex } from "../../../packages/app-bundle/src/swbn/digest";
import { verifyStoredHead } from "../../../packages/app-bundle/src/swbn/verify";
import { COMPANION_PARAM, companionOrigin } from "./config";
import { registerAppWorker } from "./service-worker";
import { eraseOrigin } from "./erase";
import { type CompanionBundle, companionPin, openStore, parseBundle, readRange, readUrlBundle, writeRange, writeUrlBundle } from "./store";

interface Answer {
  type: "alto:companion-bundle" | "alto:companion-erase";
  companion?: CompanionBundle;
  bundle?: ArrayBuffer;
  error?: string;
}

/**
 * Stores the bundle the app sent, as the app stores it, once it checks out: signed as the app the record names, by a
 * key the record's DID listed, with the hash the record gives. For a range-loaded app `bytes` is its signed head: this
 * origin then reads the files from the bundle's URL, checked against it.
 */
async function install(db: IDBDatabase, { kind, meta }: CompanionBundle, bytes: Uint8Array): Promise<void> {
  if (kind === "range") {
    if ((await rangeHash(bytes)) !== meta.hash) throw new Error("The app's bundle head doesn't check out.");
    await verifyStoredHead(bytes, meta.identity);
    await writeRange(db, { ...meta, block: bytes });
    return;
  }
  if ((await sha512Hex(bytes)) !== meta.bundleHash) throw new Error("The app's bundle from a URL doesn't check out.");
  await writeUrlBundle(db, parseBundle(bytes), meta, bytes);
}

export async function startCompanion(app: string, say: (text: string) => void): Promise<void> {
  say("This page runs only inside its app.");
  if (window.parent === window) return;
  const db = await openStore();
  const have = (await readRange(db))?.hash ?? (await readUrlBundle(db))?.bundleHash;
  const answer = await new Promise<Answer>((resolve) => {
    window.addEventListener("message", (e) => {
      if (e.source === window.parent && e.origin === app && (e.data?.type === "alto:companion-bundle" || e.data?.type === "alto:companion-erase")) resolve(e.data as Answer);
    });
    window.parent.postMessage({ type: "alto:companion-hello", have }, app);
  });
  if (answer.type === "alto:companion-erase") {
    db.close();
    const error = await eraseOrigin().then(
      () => undefined,
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    );
    window.parent.postMessage({ type: "alto:companion-erased", ...(error ? { error } : {}) }, app);
    return;
  }
  try {
    if (!answer.companion) throw new Error(answer.error ?? "The app sent no bundle.");
    const pin = companionPin(answer.companion);
    const bundle = pin === have ? undefined : answer.bundle;
    if (pin !== have && !bundle) throw new Error("The app sent no bundle.");
    const [{ active }] = await Promise.all([registerAppWorker(), bundle && install(db, answer.companion, new Uint8Array(bundle))]);
    if (!active) throw new Error("The service worker didn't start.");
    const nonce = crypto.randomUUID();
    await new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = resolve;
      active.postMessage({ type: "alto:companion-allow", nonce, bundleHash: pin }, [port2]);
    });
    const url = new URL(location.href);
    url.searchParams.set(COMPANION_PARAM, nonce);
    location.replace(url);
  } catch (error) {
    console.error("[alto] companion origin", error);
    say(`Could not load: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** How long erasing waits for the app's companion origin. */
const ERASE_MS = 10_000;

/**
 * On the app's boot page (boot.ts), erasing the app: its companion origin goes too, whole (erase.ts). A hidden frame of
 * it asks this page for the app's bundle (startCompanion) and gets alto:companion-erase instead. Its pages open only in
 * frames of the app, so this page frames it; one that never answers (offline: its page comes from the network) is given
 * up on after ERASE_MS, and one that answers it couldn't erase everything fails the erase.
 */
export async function eraseCompanion(appOrigin: string): Promise<void> {
  const companion = companionOrigin(appOrigin);
  if (!companion) return;
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `${companion}/`;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, ERASE_MS);
    function done(error?: unknown) {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      if (typeof error === "string") reject(new Error(error));
      else resolve();
    }
    function onMessage(e: MessageEvent) {
      if (e.source !== frame.contentWindow || e.origin !== companion) return;
      if (e.data?.type === "alto:companion-hello") frame.contentWindow!.postMessage({ type: "alto:companion-erase" }, companion);
      else if (e.data?.type === "alto:companion-erased") done(e.data.error);
    }
    window.addEventListener("message", onMessage);
    document.body.append(frame);
  });
}
