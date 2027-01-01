// Hiring's LiveWorker: one file's candidates (store.ts), their files (files.ts), and the Statewire host (host.ts). Its doors:
//
//   /sw      the page, with a person at it: the list, and what a person does
//   /mcp     agents
//   /files/  the files candidates sent
//
// Applicants' names, addresses and words are in here, so all of them are the owner's and editors' alone: a viewer gets nothing.
import { canWrite, fileEvents } from "@alto-os/sdk/statewire";
import { statewireApp } from "../../../shared/statewire-app";
import { Files, type Blobs } from "./files";
import { hiringHost, type HiringFile } from "./host";
import { Store } from "./store";

/** What this reads of env.alto. */
type Platform = { alto: { caller(): { user?: string; roles: string[] } | undefined; origins?: readonly string[]; blobs?: Blobs } };
const platform = (env: unknown) => (env as Platform).alto;

const refuse = (error: string, message: string) => Response.json({ error, message }, { status: 403 });

/** All that the platform says of a page's person. Whatever else it says of a caller (via, agent, session, client...) is no page's. */
const PERSON = new Set(["user", "roles", "role", "until"]);
/** Whether this comes from the app's page, with a person at it: by what the platform says of the caller, and from an origin of its own. A via the runtime doesn't know is only in the header. */
function fromPage(env: unknown, request: Request): boolean {
  const caller = platform(env).caller();
  const origin = request.headers.get("origin");
  return !!caller && "user" in caller && !request.headers.has("x-alto-via") && Object.keys(caller).every((name) => PERSON.has(name)) && !!origin && !!platform(env).origins?.includes(origin);
}

export const Hiring = statewireApp(
  (query, sql, atomic) => ({ store: new Store(query), events: fileEvents(sql), atomic }),
  (kept, env, sql) => {
    const files = new Files(kept.store, () => platform(env).blobs);
    const file: HiringFile = { ...kept, files, changed: () => {} };
    const serve = hiringHost(file, env, sql);
    void files.sweep();
    return async (request) => {
      if (!canWrite(platform(env).caller()?.roles ?? [])) return refuse("forbidden", "Only the file's owner and editors see its candidates.");
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/files/")) return files.fetch(request, (key) => file.changed(key));
      if (pathname !== "/mcp" && !fromPage(env, request)) return refuse("page-only", "Only the app's page comes in here. Agents use the file's MCP server (/mcp).");
      return serve(request);
    };
  },
);
