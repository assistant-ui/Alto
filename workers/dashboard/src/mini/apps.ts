// The apps that open by themselves, without Alto's window: /app/<name>/ (src/mini/main.tsx). Alto's own alone: whoever installs
// one gets its name and icon on their screen, and no one else's app may choose those. Pure: the page, the worker and the
// build (scripts/build/mini.ts) read it. "app" is a reserved handle (src/lib/handles.ts), so no file's address is under it.
import { firstPartyDids } from "../../app-moves.ts";

export interface MiniApp {
  /** Its segment in the address, and its icons' names in public/icons/. */
  path: string;
  /** Its DID, as the catalog lists it. */
  did: string;
  name: string;
  description: string;
}

export const MINI_APPS: readonly MiniApp[] = [
  { path: "chat", did: "did:web:alto-os.com:apps:chat", name: "Chat", description: "Ask anything, and it answers. Say what you want to make, and it makes the app." },
  { path: "pages", did: "did:web:alto-os.com:apps:pages", name: "Pages", description: "Pages to write on, one per file, live for everyone on a page." },
];

/** The app whose own page `pathname` is, or is under. */
export const miniAt = (pathname: string): MiniApp | undefined => {
  const [app, name] = pathname.split("/").filter(Boolean);
  return app === "app" ? MINI_APPS.find((a) => a.path === name) : undefined;
};
/** Whether this page is an app's own (app/index.html says so of itself), not Alto's window: each starts by this, whatever files the build shares between them. */
export const ownPage = (): boolean => document.documentElement.dataset.page === "app";
/** Where its page is; every address of its own starts with it. */
export const miniRoot = (app: MiniApp): string => `/app/${app.path}/`;
/** The app with this DID, or another it has had. */
export const miniOf = (did: string): MiniApp | undefined => MINI_APPS.find((a) => a.did === did || firstPartyDids(a.did).includes(did));

/** An address under the root names a file by its live file's id, f/<id>, then the page of the app; one of an app with a home file, the page alone. */
const FILE = /^f\/([A-Za-z0-9_-]{1,80})(?:\/|$)/;
export function readAddress(app: MiniApp, { pathname, search, hash }: Pick<Location, "pathname" | "search" | "hash">): { file?: string; page?: string } {
  const rest = pathname.slice(miniRoot(app).length);
  const file = FILE.exec(rest);
  const page = `/${file ? rest.slice(file[0].length) : rest}${search}${hash}`;
  return { ...(file && { file: file[1] }), ...(page !== "/" && { page }) };
}
export const writeAddress = (app: MiniApp, file: string | undefined, page: string | undefined): string => `${miniRoot(app)}${file ? `f/${file}/` : ""}${(page ?? "/").replace(/^\/+/, "")}`;
