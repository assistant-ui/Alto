import { sha256Hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { r2Objects, type BlobInfo, type Blobs } from "../../files/storage/blobs";
import type { appRunner, StorageDid } from "../../identity/did/did-alias";
import type { Env } from "../../platform/config";
import { instanceName } from "../../routing";
import type { Meta } from "./app-runner";

type Fork = NonNullable<Meta["forking"]>;

interface ForkDestination {
  forking(from: Fork["from"]): Meta | undefined;
  storageDid(did: string): Promise<StorageDid>;
  source(file: Fork["from"] & { app: StorageDid }): Pick<ReturnType<typeof appRunner>, "platformForkBlobIndex">;
  bucket(): Env["BLOBS"];
  blobs(): Promise<Pick<Blobs, "head" | "adoptPart" | "dropParts" | "adopt">>;
  keep(meta: Meta, after: { at: number; key: string } | undefined, part: number, of: { at: number; key: string } | undefined): void;
  purging(): boolean | undefined;
}

/**
 * Copies up to `budget` parts of the blobs of the file this fork is of, from where the last call stopped: each
 * blob's parts, then its row. A blob that went from that file meanwhile is left out, and one replaced there after it
 * was copied stays as it was copied. `done` once none is left.
 */
export async function copyForkBlobs(destination: ForkDestination, from: Fork["from"], budget: number): Promise<{ done: boolean } | null> {
  const meta = destination.forking(from);
  if (!meta) return null;
  // The file this is a fork of, as the forking runner named it: mapped, as any DID this runner is handed.
  const file = { ...from, app: await destination.storageDid(from.app) };
  const source = destination.source(file);
  const theirs = r2Objects(destination.bucket(), await sha256Hex(new TextEncoder().encode(instanceName(file.app, file))));
  const mine = await destination.blobs();
  let { after, part = 0, of } = meta.forking!.blobs ?? {};
  // Not once another call has finished the fork: it would be one under way again.
  const keep = () => destination.forking(from) && destination.keep(meta, after, part, of);
  /** The blob under way isn't copied after all: what there is of it goes, as it never gets a row here that names it. */
  const giveUp = async (key: string | undefined) => {
    if (key !== undefined) await mine.dropParts(key, part);
    part = 0;
  };
  for (;;) {
    const page: (BlobInfo & { first?: string })[] = await source.platformForkBlobIndex(after, 50);
    // The blob the last call stopped in went or was replaced (a new `at`): none of its parts are the next one's.
    if (part && (of?.key !== page[0]?.key || of?.at !== page[0]?.at)) await giveUp(of?.key);
    if (!page.length) return { done: true };
    for (const info of page) {
      let gone = false;
      // Replaced there after it was copied: the new one's parts would go over those the row here names.
      const had = mine.head(info.key);
      if (had) part = info.parts;
      for (; part < info.parts; part++) {
        if (budget-- <= 0) {
          of = { at: info.at, key: info.key };
          keep();
          return { done: false };
        }
        const bytes = await theirs.get(part === 0 && info.first ? info.first : `${info.key}/${part}`);
        if (!bytes) {
          gone = true;
          break;
        }
        // Given up meanwhile (#purge).
        if (!destination.forking(from) || destination.purging()) return null;
        await mine.adoptPart(info.key, part, bytes);
      }
      if (!gone && !had) {
        // Replaced there while it was copied: the parts here may be of both. The new one comes later in the list.
        const [now]: BlobInfo[] = await source.platformForkBlobIndex(after, 1);
        gone = now?.key !== info.key || now.at !== info.at;
        if (!destination.forking(from) || destination.purging()) return null;
      }
      if (gone) await giveUp(info.key);
      else mine.adopt(info);
      after = { at: info.at, key: info.key };
      part = 0;
      keep();
    }
  }
}
