// What a companion origin (config.ts) shows when its service worker has no page to serve: the first time, after the
// app updates, and on every navigation that didn't come through here. In a frame of its app only (messages go to and
// come from the app's origin, so under anyone else it waits), it asks the app's page (inject.ts) for the app's
// verified bundle, stores it once it checks out for the app's label, lets the service worker serve this one navigation
// with the bundle hash the app sent, and goes back to the URL it was opened with. When the app's boot page erases the
// app (boot.ts), it answers with appos:companion-erase instead, and this origin's storage goes too.
import { labelForUrl } from "../../src/lib/swbn/identity";
import { hex, sha256 } from "../../src/lib/swbn/range";
import { verifyStored, verifyStoredHead } from "../../src/lib/swbn/verify";
import { COMPANION_PARAM, RESERVED_PREFIX, companionOrigin, originLabel } from "./config";
import { type CompanionBundle, companionPin, openStore, parseBundle, readMeta, readRange, readUrlBundle, sha512Hex, writeBundle, writeRange, writeUrlBundle } from "./store";

interface Answer {
  type: "appos:companion-bundle" | "appos:companion-erase";
  companion?: CompanionBundle;
  bundle?: ArrayBuffer;
  error?: string;
}

/** Everything this origin stores, its service worker included. */
async function erase(): Promise<void> {
  for (const db of (await indexedDB.databases?.()) ?? []) {
    if (!db.name) continue;
    await new Promise((resolve) => {
      const del = indexedDB.deleteDatabase(db.name!);
      del.onsuccess = del.onerror = del.onblocked = () => resolve(undefined);
    });
  }
  for (const name of await caches.keys()) await caches.delete(name);
  for (const registration of await navigator.serviceWorker.getRegistrations()) await registration.unregister();
}

/**
 * Stores the bundle the app sent, as the app stores it, once it checks out for the app's label. For a range-loaded app
 * `bytes` is its integrity block: this origin then reads the files from the bundle's URL, checked against it.
 */
async function install(db: IDBDatabase, label: string, { kind, meta }: CompanionBundle, bytes: Uint8Array): Promise<void> {
  if (kind === "range") {
    if (`range:${hex(await sha256(bytes))}` !== meta.hash) throw new Error("The app's bundle head doesn't check out.");
    await verifyStoredHead(bytes, label, meta.identity);
    const { version, build } = meta;
    await writeRange(db, { ...meta, block: bytes }, { version, build });
    return;
  }
  if (kind === "signed") {
    const inner = await verifyStored(bytes, meta.bundleHash, label, meta.identity);
    const { version, build } = meta;
    await writeBundle(db, parseBundle(inner), meta.hash, meta.identity, { swbn: bytes, bundleHash: meta.bundleHash, version, build, highest: { version, build } });
    return;
  }
  if ((await labelForUrl(meta.url)) !== label || (await sha512Hex(bytes)) !== meta.bundleHash) throw new Error("The app's bundle from a URL doesn't check out.");
  await writeUrlBundle(db, parseBundle(bytes), meta, bytes);
}

export async function startCompanion(app: string, say: (text: string) => void): Promise<void> {
  say("This page runs only inside its app.");
  const label = originLabel(new URL(app).hostname);
  if (window.parent === window || !label) return;
  const registration = navigator.serviceWorker.register(`${RESERVED_PREFIX}sw.js`, { scope: "/" }).then(() => navigator.serviceWorker.ready);
  const db = await openStore();
  const have = (await readRange(db))?.hash ?? ((await readMeta(db)) ?? (await readUrlBundle(db)))?.bundleHash;
  const answer = await new Promise<Answer>((resolve) => {
    window.addEventListener("message", (e) => {
      if (e.source === window.parent && e.origin === app && (e.data?.type === "appos:companion-bundle" || e.data?.type === "appos:companion-erase")) resolve(e.data as Answer);
    });
    window.parent.postMessage({ type: "appos:companion-hello", have }, app);
  });
  if (answer.type === "appos:companion-erase") {
    db.close();
    await registration.catch(() => {});
    await erase();
    window.parent.postMessage({ type: "appos:companion-erased" }, app);
    return;
  }
  try {
    if (!answer.companion) throw new Error(answer.error ?? "The app sent no bundle.");
    const pin = companionPin(answer.companion);
    if (pin !== have) {
      if (!answer.bundle) throw new Error("The app sent no bundle.");
      await install(db, label, answer.companion, new Uint8Array(answer.bundle));
    }
    const active = (await registration).active;
    if (!active) throw new Error("The service worker didn't start.");
    const nonce = crypto.randomUUID();
    await new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = resolve;
      active.postMessage({ type: "appos:companion-allow", nonce, bundleHash: pin }, [port2]);
    });
    const url = new URL(location.href);
    url.searchParams.set(COMPANION_PARAM, nonce);
    location.replace(url);
  } catch (error) {
    console.error("[appos] companion origin", error);
    say(`Could not load: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** How long erasing waits for the app's companion origin. */
const ERASE_MS = 10_000;

/**
 * On the app's boot page (boot.ts), erasing the app: its companion origin goes too. A hidden frame of it asks this page
 * for the app's bundle (startCompanion) and gets appos:companion-erase instead. Its pages open only in frames of the
 * app, so this page frames it; one that never answers (offline, blocked) is given up on after ERASE_MS.
 */
export async function eraseCompanion(appOrigin: string): Promise<void> {
  const companion = companionOrigin(appOrigin);
  if (!companion) return;
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `${companion}/`;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, ERASE_MS);
    function done() {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve();
    }
    function onMessage(e: MessageEvent) {
      if (e.source !== frame.contentWindow || e.origin !== companion) return;
      if (e.data?.type === "appos:companion-hello") frame.contentWindow!.postMessage({ type: "appos:companion-erase" }, companion);
      else if (e.data?.type === "appos:companion-erased") done();
    }
    window.addEventListener("message", onMessage);
    document.body.append(frame);
  });
  frame.remove();
}
