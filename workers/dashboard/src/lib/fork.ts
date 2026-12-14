// Fork: the person makes an app their own, any time. The shell takes the build the app runs, rewrites its manifest
// (fork-bundle.ts) and signs it with a new key made on this device: a new did:key, so a new origin, with the person as
// its publisher ("Made on this device"). The original stays installed and keeps updating. Nothing the original kept
// under its DID comes along: the fork starts with empty storage, signed out, and asks for its permissions again.
import { appWithBundleId, getApp, installBundle, type AppSummary, type InstalledApp } from "./apps";
import { appBytes } from "./hosted";
import { innerBundle } from "./swbn/integrity";

/** The one confirm before a fork, on every screen that offers it. */
export function forkConfirm(app: Pick<InstalledApp, "name">): { title: string; text: string; action: string } {
  return {
    title: `Fork ${app.name}?`,
    text: "It becomes your own app. Nobody checks it or updates it, and it starts signed out of your accounts.",
    action: "Fork",
  };
}

/** Why an app can't be forked, or undefined when it can be tried. */
export function forkRefusal(app: Pick<InstalledApp, "remote" | "name">): string | undefined {
  return app.remote ? `${app.name} runs from a website, so there is no app file to fork.` : undefined;
}

/**
 * Forks the installed app `id`: installs the build it runs as a new app of the person's own, beside it. Needs the whole
 * build (kept here, or still at its host), packed by appOS's packer.
 */
export async function forkApp(id: string): Promise<AppSummary> {
  const app = await getApp(id);
  if (!app) throw new Error("This app is no longer installed.");
  const refusal = forkRefusal(app);
  if (refusal) throw new Error(refusal);
  let bytes: ArrayBuffer;
  try {
    bytes = await appBytes(app);
  } catch (e) {
    throw new Error(`${app.name} can't be forked now: its build isn't on this device and couldn't be fetched (${e instanceof Error ? e.message : String(e)}).`);
  }
  if (!bytes.byteLength) throw new Error(`${app.name} can't be forked: its build isn't on this device.`);
  // Loaded here only: it brings the packer, which the home screen has no other use for.
  const { forkWbn } = await import("./fork-bundle");
  const wbn = forkWbn(innerBundle(new Uint8Array(bytes)), { did: app.bundleId, name: app.name, version: app.version, build: app.build });
  if (!wbn) throw new Error(`${app.name} can't be forked yet: its bundle wasn't packed with appOS's packer.`);
  const fork = await installBundle(wbn.buffer.slice(wbn.byteOffset, wbn.byteOffset + wbn.byteLength) as ArrayBuffer, { kind: "fork", value: `Fork of ${app.name}` });
  // A new key each time, so never the original or an earlier fork.
  if (fork.bundleId === app.bundleId || (await appWithBundleId(fork.bundleId))?.id !== fork.id) throw new Error("The fork didn't get its own identity.");
  return fork;
}
