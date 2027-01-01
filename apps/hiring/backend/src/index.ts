// Hiring's LiveWorker: one file's candidates (store.ts), their files (files.ts), and the Statewire host (host.ts). Its doors:
//
//   /sw      the page, with a person at it: the list, and what a person does
//   /mcp     agents
//   /files/  the files candidates sent
//   /export, /import   all of it, for its owner in person (whole.ts)
//   /decided           a stage its owner in person moved somebody to elsewhere, as a host of theirs says it (host.ts)
//
// Applicants' names, addresses and words are in here, so all of them are the owner's and editors' alone: a viewer gets nothing.
import { canWrite, fileEvents } from "@alto-os/sdk/statewire";
import { statewireApp } from "../../../shared/statewire-app";
import { Files, type Blobs } from "./files";
import { decided, hiringHost, type HiringFile } from "./host";
import { Store } from "./store";
import { exported, imported } from "./whole";

/** What this reads of env.alto. */
type Platform = { alto: { caller(): { user?: string; roles: string[] } | undefined; origins?: readonly string[]; blobs?: Blobs } };
const platform = (env: unknown) => (env as Platform).alto;

const refuse = (error: string, message: string) => Response.json({ error, message }, { status: 403 });

/** All that the platform says of a page's person. Whatever else it says of a caller (via, agent, session, client...) is no page's. */
const PERSON = new Set(["user", "roles", "role", "until"]);
/** Whether a person calls and no agent, by what the platform says of the caller. A via the runtime doesn't know is only in the header. */
function person(env: unknown, request: Request): boolean {
  const caller = platform(env).caller();
  return !!caller && "user" in caller && !request.headers.has("x-alto-via") && Object.keys(caller).every((name) => PERSON.has(name));
}
/** From an origin of the app's own. */
const ownOrigin = (env: unknown, origin: string | null) => !!origin && !!platform(env).origins?.includes(origin);
/** Whether this comes from the app's page, with a person at it. */
const fromPage = (env: unknown, request: Request) => person(env, request) && ownOrigin(env, request.headers.get("origin"));
/** Whether this is the file's owner in person: on the page, or through a host of theirs, whose own calls have no origin. */
const byOwner = (env: unknown, request: Request) => person(env, request) && !!platform(env).caller()?.roles.includes("owner") && (!request.headers.has("origin") || fromPage(env, request));

export const Hiring = statewireApp(
  (query, sql, atomic) => ({ store: new Store(query), events: fileEvents(sql), atomic }),
  (kept, env, sql) => {
    const files = new Files(kept.store, () => platform(env).blobs);
    const file: HiringFile = { ...kept, files, changed: () => {}, loaded: () => {} };
    const serve = hiringHost(file, env, sql);
    void files.sweep();
    return async (request) => {
      if (!canWrite(platform(env).caller()?.roles ?? [])) return refuse("forbidden", "Only the file's owner and editors see its candidates.");
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/files/")) return files.fetch(request, (key) => file.changed(key));
      if (pathname === "/export" || /^\/import(?:\/|$)/.test(pathname)) {
        if (!byOwner(env, request)) return refuse("owner-only", "Only the file's owner takes all of it out or brings it in, and no agent for them.");
        return pathname === "/export" ? exported(request, kept.store) : imported(request, file);
      }
      if (pathname === "/decided") return byOwner(env, request) ? decided(request, file) : refuse("owner-only", "Only the file's owner says what they decided, and no agent for them.");
      if (pathname !== "/mcp" && !fromPage(env, request)) return refuse("page-only", "Only the app's page comes in here. Agents use the file's MCP server (/mcp).");
      return serve(request);
    };
  },
);
