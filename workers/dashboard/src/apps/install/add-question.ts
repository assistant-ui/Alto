// Alto's one question before an app that something else than the person names is added: an install link, or an app that
// hands one over without a press or with a newer build of one they have. It is Alto's own dialog
// (PermissionPrompts' AddDialog), and all it says of the app is what Alto read in its signed bundle: its name and icon, who
// made it, what it may ask for, and whether it is the app the person takes it for. Whoever asks gives none of its words but
// their own name. What is asked about by its address first: UrlInstallDialog.
import { movedApp } from "../moves/did-moves";
import { fetchBundle } from "../bundles/bytes";
import { listApps } from "../records/store";
import type { AppSummary, InstalledApp } from "../records/model";
import { mine } from "../records/brought";
import { readBundleMeta } from "../../../../../packages/shell/src/bundle-meta";
import { addedByPerson } from "../../runtime/permissions/first-open";
import { installFrom } from "./install-hosted";
import { offered } from "./offered";
import { FOR_EVERYONE } from "../catalog/public-apps";
import { authorLine, publisherLabel, type PublisherOf } from "../catalog/publisher";
import { promptQueue } from "../../runtime/permissions/prompt-queue";
import { looksLike, shownName } from "../../../../../packages/protocol/src/shown-name";
import { isSigned } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { declares, type AskedApi, type FramePermission, type ManifestInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { hostsText } from "../../../../../packages/app-bundle/src/swbn/network";
import { compareReleases, releaseLabel } from "../../../../../packages/app-bundle/src/swbn/release";
import { appNamed, committedMoves } from "../updates/identities";
import { installBundle, verifySigned } from "./install-bundle";
import { readHosted, servedFrom } from "../bundles/hosted";

/** What a signed bundle says it is, its keys checked against its DID. */
export interface Found {
  did: string;
  name: string;
  icon?: string;
  manifest: ManifestInfo;
}

export interface AddPrompt {
  id: number;
  did: string;
  /** Its name in Alto's words. */
  name: string;
  icon?: string;
  /** Who made it, as Alto checked it. */
  by: string;
  /** What it may ask for once it runs, and what its server may reach. */
  uses: string[];
  /** Another app the person has, or one of Alto's own, whose name reads the same: who that one is by. */
  twin?: string;
  /** They have it: a newer build of it, or nothing newer. */
  have?: { kind: "update"; from: string; to: string } | { kind: "same" };
  /** The app that asks, as Home shows it; none for a link. */
  asker?: string;
  answer: (yes: boolean) => void;
}

const prompts = promptQueue<AddPrompt>();
export const currentAddPrompt = prompts.current;
export const onAddPrompts = prompts.on;
/** The dialog's answer; dismissed is a no. */
export const answerAddPrompt = prompts.answer;

const ASKED: Record<AskedApi, string> = { ai: "AI", microphone: "your microphone", notifications: "sending you notifications", agents: "your agent sessions" };
const FRAME: Record<FramePermission, string> = { "clipboard-read": "your clipboard", "local-network": "your local network" };
/** What the app may ask the person for, in their words, and what its server may reach. */
function usesOf(m: ManifestInfo): string[] {
  const asks = [...(Object.keys(ASKED) as AskedApi[]).filter((api) => declares(m.apis, api)).map((api) => ASKED[api]), ...(m.permissions ?? []).map((p) => FRAME[p]), m.connections && "access to accounts you connect"].filter((w): w is string => !!w);
  const list = asks.length > 1 ? `${asks.slice(0, -1).join(", ")} and ${asks.at(-1)}` : asks[0];
  return [list ? `It may ask for ${list}.` : "It asks for nothing beyond its own files.", ...(m.network?.length ? [`Its server can reach ${hostsText(m.network === "public" ? ["public"] : m.network)}.`] : [])];
}

/** Whether `found` is a newer build of the very app that is here. */
const isNewer = (found: Pick<Found, "did" | "manifest">, here: AppSummary) => here.bundleId === found.did && compareReleases(found.manifest, here) > 0;

/** The app here that `found` is of, under any address it has, had or gets, and what the bundle is to it. One only opened isn't the person's yet. */
export async function haveOf(found: Pick<Found, "did" | "manifest">): Promise<{ here?: AppSummary; have?: AddPrompt["have"] }> {
  // The committed moves are read first, whether the app is here or not: read only for one that isn't, they would tell an asking app.
  const moves = await committedMoves().catch(() => new Map());
  const here = (await movedApp(found.did, moves)).app;
  if (!here || here.brought) return { here };
  return { here, have: isNewer(found, here) ? { kind: "update", from: releaseLabel(here), to: releaseLabel(found.manifest) } : { kind: "same" } };
}

/** Asks. `have`: what haveOf said. */
export async function askToAdd(found: Found, have: AddPrompt["have"], asker?: InstalledApp): Promise<boolean> {
  const made: PublisherOf = { bundleId: found.did, verifiedId: found.did };
  const others = [...mine(await listApps()), ...FOR_EVERYONE.map((e) => ({ bundleId: e.id, name: e.name, verifiedId: e.id }))];
  const twin = have ? undefined : others.find((a) => looksLike(a.name, found.name) && !appNamed([a], found.did));
  const [yes] = await prompts.ask({
    did: found.did,
    name: shownName(found.name, found.did),
    icon: found.icon,
    by: authorLine(made),
    uses: usesOf(found.manifest),
    ...(twin && { twin: publisherLabel(twin).text }),
    have,
    ...(asker && { asker: shownName(asker.name, asker.bundleId) }),
  });
  return yes;
}

/** A signed bundle's bytes, read as its sandbox checks them. Throws for one that isn't signed by a key its DID lists. */
export async function foundIn(bytes: ArrayBuffer): Promise<Found> {
  const { identity, manifest, inner } = await verifySigned(new Uint8Array(bytes));
  const { name, icon } = readBundleMeta(inner);
  return { did: identity.id, name: name?.trim().slice(0, 80) || "An app", icon, manifest };
}

/**
 * An install link's app: read at its address, asked about, then added, the very build that was read. Answers the app to
 * open, or undefined for a no. "unsigned": downloaded whole (its host isn't one an app is read from), and
 * nothing says who made it, so it is asked about by its address instead. `yes`: called as the person says it.
 */
export async function addFromLink(url: string, yes: () => void): Promise<AppSummary | undefined | "unsigned"> {
  let found: Found;
  let add: () => Promise<AppSummary>;
  if (servedFrom(url)) {
    // One nobody signed is refused here, before any question: read from its host, it could never be added.
    const read = await readHosted(url).catch((e: unknown) => {
      throw (e as { code?: string }).code === "unsigned" ? new Error("its maker hasn't signed it, and Alto adds only signed apps from the web.") : e;
    });
    found = { did: read.did, name: read.name ?? "An app", icon: read.icon, manifest: read.manifest };
    add = () => installFrom(url, { allowed: offered, did: read.did, hash: read.hash });
  } else {
    const bytes = await fetchBundle(url);
    if (!isSigned(new Uint8Array(bytes))) return "unsigned";
    found = await foundIn(bytes);
    add = () => installBundle(bytes, { kind: "url", value: url });
  }
  await offered(found.did);
  if (!(await askToAdd(found, (await haveOf(found)).have))) return undefined;
  yes();
  return addAsked(found, add);
}

/**
 * After the question's yes: the app to open, now the person's. `add` brings the build in where the app isn't here or is
 * older; where the one here is this build or newer, theirs or only opened, that one stays. Looked up again, as the
 * question may have stood for a while.
 */
export async function addAsked(found: Found, add: () => Promise<AppSummary>): Promise<AppSummary> {
  const { here } = await haveOf(found);
  const app = !here || isNewer(found, here) ? await add() : here;
  await addedByPerson(app.id);
  return app;
}
