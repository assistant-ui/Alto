// The file an app shows inside its own (alto.embedFile), and the app that opens it. The shell, never the
// app that shows it, reads the address and asks the cloud for the file as the person here: only its owner and the
// people it is shared with get an answer, as when they open the address itself. The cloud's
// answer names the app that opens the file. That app's frame runs it only when the app lets its files be shown inside
// other apps (its manifest's alto.embeddableFiles: true), and read-only: a viewer's role, whatever the person's, so
// another app can't lay a file's editor under the person's pointer and have a click change it. The app that shows it
// learns none of this. A file that won't open is a refusal, in words for the person, shown in the slot.
import { splitAddress } from "../../shell/tabs/navigation/addresses";
import { cleanHandle } from "../../../../../packages/protocol/src/handles";
import { parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { cloudWord } from "../live-workers/hosts";

/** The cloud's answer for an address (resolvePath): the file's app (DID), its LiveWorker, the person's role. */
export type FileAt = { app: string; id: string; role: string; hash?: string };

const NOT_A_FILE = "This isn't the address of a file in Alto.";
const NOT_HERE = "Nothing is at this address, or it isn't shared with you.";
const signInToSee = () => `Sign in to ${cloudWord()} to see this file.`;
const NOT_NOW = "This file can't be reached right now.";
const NOT_EMBEDDABLE = "This app doesn't allow its files to be shown in other apps.";

/**
 * The path of a file's address, as the cloud resolves it: a URL on this shell's `origin` or a path, naming a handle and
 * at least a name. The app's page after "/-" is not the file and is left off. Undefined for anything else.
 */
export function addressPath(address: string, origin: string): string | undefined {
  const path = pathHere(address, origin);
  if (!path) return undefined;
  const [handle, ...rest] = path.split("/").filter(Boolean);
  if (!rest.length) return undefined;
  try {
    cleanHandle(decodeURIComponent(handle));
  } catch {
    return undefined;
  }
  return path;
}

/** The path of a URL on this shell's `origin`, or of a path, without the app's page after "/-". Undefined for a URL elsewhere. */
function pathHere(address: string, origin: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address, origin);
  } catch {
    return undefined;
  }
  return url.origin !== origin || address.startsWith("//") ? undefined : splitAddress(url.pathname).address;
}

/** The LiveWorker a file's link (/a/<DID>/<id>) names. Its DID is only the link's word. */
export function linkedFile(address: string, origin: string): string | undefined {
  const [, id] = /^\/a\/[^/]+\/([^/]+)$/.exec(pathHere(address, origin) ?? "") ?? [];
  try {
    return id && parseLiveWorkerId(decodeURIComponent(id)) ? decodeURIComponent(id) : undefined;
  } catch {
    return undefined;
  }
}

/** The app's say, from its manifest: alto.embeddableFiles. */
type MayEmbed = { embeddableFiles?: boolean };

/** What fileToEmbed needs of the shell. */
export type EmbedFileDeps<App extends MayEmbed> = {
  /** The shell's origin: a file's address is on it. */
  origin: string;
  /** The file at an address, for the person signed in here (resolvePath). Throws the cloud's refusal (`code`). */
  resolve(path: string): Promise<FileAt>;
  /** The file's app, ready to run (the build its `hash` names, when this device has none). Throws when it can't be got. */
  app(file: FileAt): Promise<App | null>;
};

/**
 * The file at `address` and the app that opens it, for the person here, with the role its frame runs as: always
 * "viewer" (a shown file is read-only). Or why it won't open, for them to read.
 */
export async function fileToEmbed<App extends MayEmbed>(address: string, deps: EmbedFileDeps<App>): Promise<{ app: App; actor: string; role: "viewer" } | { refused: string }> {
  const path = addressPath(address, deps.origin);
  if (!path) return { refused: NOT_A_FILE };
  let file: FileAt;
  try {
    file = await deps.resolve(path);
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return { refused: code === "not-found" ? NOT_HERE : code === "signed-out" ? signInToSee() : NOT_NOW };
  }
  let app: App | null;
  try {
    app = await deps.app(file);
  } catch (e) {
    return { refused: e instanceof Error && e.message ? e.message : NOT_NOW };
  }
  if (!app) return { refused: "The app this file opens in couldn't be found." };
  // The file's app consents, as alto.embeddable's pages do: a frame of it over another app's is its call.
  if (app.embeddableFiles !== true) return { refused: NOT_EMBEDDABLE };
  // Read-only, whatever file.role says: the owner's own file too.
  return { app, actor: file.id, role: "viewer" };
}
