import { parseLiveWorkerId, type Role } from "../../../dashboard/src/lib/live-workers/model";
import { cleanText } from "../../../dashboard/src/lib/shown-name";
import { aliasFrom } from "./protocol";
import { appStore, storageDid } from "../../identity/did/did-alias";
import { capRole } from "../../identity/oauth/oauth";
import { fileAtAddress } from "../../files/drive/tree";

/** What to open in a session: a file by its app and LiveWorker, or by its address (path); the rest is optional. */
export interface FileAsk {
  app?: unknown;
  lw?: unknown;
  path?: unknown;
  name?: unknown;
  alias?: unknown;
  role?: unknown;
}

/**
 * The file `user` asks to open, as AgentSession.openFile takes it: only one they may open, at most at their own role
 * on it (the page's open and an agent's files.open alike). Undefined: nothing there, or not theirs to open.
 */
export async function fileToOpen(ask: FileAsk, user: string, origin: string, exports: any): Promise<{ alias: string; suggested?: true; app: string; lw: string; name: string; role: Role; viewing?: true; own: true; aud: string } | undefined> {
  let app: string | undefined;
  let lw: string | undefined;
  let name = cleanText(ask.name, 120);
  if (typeof ask.path === "string") {
    const found = await fileAtAddress(exports, ask.path);
    if (found) {
      app = found.hit.app;
      lw = found.hit.id;
      // Its own, which may differ from the address as typed: case and an extension don't count there.
      name ??= cleanText(found.hit.name, 120);
    }
  } else if (typeof ask.app === "string" && typeof ask.lw === "string") {
    app = ask.app;
    lw = ask.lw;
  }
  const ref = lw ? parseLiveWorkerId(lw) : undefined;
  if (!app || !lw || !ref || ref.host !== "cloud") return undefined;
  // The DID the file's data is kept under (did-alias.ts): the session calls its runner by it.
  const kept = await storageDid(exports, app);
  app = kept;
  const mine: Role | null = await appStore(exports, kept).roleOf(ref.name, ref.key, user);
  if (!mine) return undefined;
  const asked = ask.role === "viewer" || ask.role === "editor" || ask.role === "owner" ? (ask.role as Role) : mine;
  const role = capRole(asked, mine);
  // An alias nobody asked for is the file's name, and the session takes the next free one if that is taken (openFile).
  const named = typeof ask.alias === "string" && ask.alias ? ask.alias : undefined;
  return { alias: named ?? aliasFrom(name ?? ref.name), ...(named ? {} : { suggested: true as const }), app, lw, name: name ?? ref.name, role, ...(role === "viewer" && mine !== "viewer" ? { viewing: true as const } : {}), own: true, aud: `${origin}/api/cloud/cli/app/${encodeURIComponent(app)}/actor/${lw}/mcp` };
}
