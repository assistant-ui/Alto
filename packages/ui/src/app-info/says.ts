// What Alto says of an app, for the panel that shows it all (index.tsx): in Library (apps/browse), and beside Explore in
// Alto itself (workers/dashboard/src/apps/catalog/explore-info.tsx). Each is asked for by a key, its kind before the app's
// key ("tools:app:…"), and answered by the shell (its files/library.ts appSays): Library's through alto.files.openInApp().
// What was said is kept, once a version of the app.

let ask = (_: string): Promise<unknown> => Promise.reject(new Error("Nobody answers here (answerWith)."));
/** Who answers here. Called once, as the page starts. */
export const answerWith = (how: typeof ask) => void (ask = how);

/** An app: one on this device (the shell's `apps`), or one the person could have too. In no SDK type yet. */
export interface ListedApp {
  /** What ask() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  /** Who it is by, in Alto's words, such as "by example.com ✓". Not from an older shell. */
  by?: string;
  /** Alto checked that its publisher signed it, and that the publisher's name is theirs: the ✓ of `by`. Not from an older shell. */
  verified?: true;
  description?: string;
  version?: string;
  /** The host its build is read from. Not for one kept here whole, or from an older shell. */
  servedBy?: string;
  /** Where it came from: a DID, else in words. Not from an older shell. */
  source?: string;
  /** The store's category for it, null for an app the store doesn't list. Not where the store's list can't be read, or from an older shell. */
  category?: string | null;
  /** Where it is from. Not where the lists can't be read, or from an older shell. */
  from?: From;
  /** When it was added here. Not for one that wasn't. */
  added?: number;
  /** It isn't here: opening it adds it. */
  away?: true;
  /** It isn't here, and has no build to open yet. */
  soon?: true;
  onHome?: true;
  /** It isn't here, and is on the person's Home from another device of theirs. */
  otherDevice?: true;
  /** Home has no icon for it, and none can be put there. */
  tucked?: true;
  /** It can be removed from here. Not from an older shell. */
  drop?: "remove";
  /** It can be forked from here. Not from an older shell. */
  forkable?: true;
  /** Its files' data can't be exported. Not from an older shell. */
  noExport?: true;
  /** Whether it opens on a start page, where a file is picked or made. Not from an older shell. */
  startPage?: boolean;
  /** It has a sandbox: a copy to try, and its code. Not from an older shell. */
  sandbox?: true;
}
/** Where an app is from, in the order Applications groups them. "repo": in Alto's repository, and not in the store's catalog yet. */
export type From = "draft" | "catalog" | "repo" | "dev" | "fork" | "file" | "link";
export const FROMS: Record<From, string> = { draft: "Draft", catalog: "Catalog", repo: "Repo", dev: "Dev build", fork: "Fork", file: "File", link: "Link" };
/** A tool an app's files give agents, as the shell answers it, in no SDK type yet. */
export interface AppTool {
  name: string;
  title?: string;
  description?: string;
  does?: "reads" | "destroys";
}
/** Something an app's files tell agents of as it happens. */
export interface AppEvent {
  name: string;
  description?: string;
}
const toolsRead = new Map<string, AppTool[]>();
const eventsRead = new Map<string, AppEvent[]>();
/** The events of an app, once its tools are read: they come together. */
export const eventsKnown = (app: ListedApp) => eventsRead.get(toolsKey(app)) ?? [];
/** The apps, by the same key, whose tools can't be counted: their build doesn't list them, or they couldn't be read. */
const uncounted = new Set<string>();
/** Whether an app that isn't here has a start page: its build says so, read with its tools. */
const starts = new Map<string, boolean>();
export const startsOn = (app: ListedApp): boolean | undefined => app.startPage ?? starts.get(toolsKey(app));
const toolsReading = new Map<string, Promise<AppTool[]>>();
const toolsKey = (app: ListedApp) => `${app.key} ${app.version ?? ""}`;
export const toolsKnown = (app: ListedApp) => toolsRead.get(toolsKey(app));
/** The tools of an app here, but the one every app has, which only waits for its events. Read once a version. */
export function readTools(app: ListedApp): Promise<AppTool[]> {
  const key = toolsKey(app);
  const read = async () => {
    try {
      const { tools, events, unlisted, startPage } = (await ask(`tools:${app.key}`)) as { tools: AppTool[]; events?: AppEvent[]; unlisted?: true; startPage?: boolean };
      if (startPage !== undefined) starts.set(key, startPage);
      const shown = tools.filter((t) => t.name !== "wait_for_events");
      toolsRead.set(key, shown);
      eventsRead.set(key, events ?? []);
      if (unlisted) uncounted.add(key);
      else uncounted.delete(key);
      return shown;
    } catch (e) {
      uncounted.add(key);
      throw e;
    } finally {
      toolsReading.delete(key);
    }
  };
  const reading = toolsReading.get(key) ?? read();
  if (!toolsRead.has(key) && !uncounted.has(key)) toolsReading.set(key, reading);
  return reading;
}
/** How many tools an app gives agents. Undefined until they are read (readTools), null where nothing says. */
export const toolCount = (app: ListedApp): number | null | undefined => (uncounted.has(toolsKey(app)) ? null : toolsKnown(app)?.length);
/** What the shell last said of an app, each once it was asked, for a table's columns and what they filter by. Null where it couldn't be read. */
export interface Said {
  permissions: AppPermission[];
  connections: AppConnection[];
  dependencies: { name: string; version: string }[] | "unlisted";
  updates: AppUpdates;
  publisher: { verified?: boolean };
}
export type Told = keyof Said;
const said = new Map<string, unknown>();
const hearers = new Set<() => void>();
/** Calls back as more is said of an app, until the function it gives is called. */
export const onSaid = (heard: () => void) => (hearers.add(heard), () => void hearers.delete(heard));
const saidKey = (what: Told, app: ListedApp) => `${what} ${toolsKey(app)}`;
export const saidOf = <W extends Told>(what: W, app: ListedApp) => said.get(saidKey(what, app)) as Said[W] | null | undefined;
function hear<W extends Told>(what: W, app: ListedApp, now: Said[W] | null) {
  said.set(saidKey(what, app), now);
  hearers.forEach((heard) => heard());
}
/** Asks for one, and keeps the answer: a try that fails leaves the last one. */
async function keepSaid<W extends Told>(what: W, app: ListedApp, answer: Promise<Said[W]>): Promise<Said[W]> {
  try {
    const now = await answer;
    hear(what, app, now);
    return now;
  } catch (e) {
    if (!saidOf(what, app)) hear(what, app, null);
    throw e;
  }
}
/** Whether it can be said of this one: an app with no build says nothing, and one that isn't here gets no updates. Whether its publisher is checked is asked only of that one: one here says so itself. */
export const canSay = (what: Told, app: ListedApp) => !app.soon && (what === "updates" ? !app.away : what !== "publisher" || !!app.away);
const askings = new Map<string, Promise<unknown>>();
/** Asks it for a table, once at a time. */
export function askFor(what: Told, app: ListedApp): Promise<unknown> {
  const key = saidKey(what, app);
  const asking = askings.get(key) ?? (what === "permissions" ? permissionsOf(app, "brief") : what === "connections" ? connectionsOf(app) : what === "dependencies" ? dependenciesOf(app) : what === "publisher" ? publisherOf(app) : updatesOf(app, "read")).catch(() => {}).finally(() => askings.delete(key));
  askings.set(key, asking);
  return asking;
}

/** How an app gets its updates, as the shell answers it, in no SDK type yet. With no `mode` it follows no feed. */
export interface AppUpdates {
  mode?: "auto" | "ask" | "off";
  /** The address it follows instead, for an app opened by URL: it is the build served there. */
  address?: string;
  /** What needs the person's attention, in Alto's words. */
  status?: string;
  /** Why the last check or install failed: the `status` too, where there is nothing else to say. */
  error?: string;
  /** The build there is to install. */
  available?: string;
  lastCheck?: number;
  updated?: { to: string; from?: string; at: number };
  feed?: string;
  /** The channel followed, "custom" for a feed of the person's own, and the ones there are. */
  channel?: string;
  channels?: string[];
}
/** Reads them, after checking for one, installing it, or choosing how they are installed or where they come from. */
export const updatesOf = (app: ListedApp, op: "read" | "check" | "install" | NonNullable<AppUpdates["mode"]> | `channel=${string}` | `feed=${string}`) =>
  keepSaid("updates", app, (ask(`updates:${op}:${app.key}`) as Promise<{ updates: AppUpdates }>).then((a) => a.updates));

/** Something an app may use, as the shell answers it, in no SDK type yet. */
export interface AppPermission {
  /** What it is taken back by. */
  cap: string;
  name: string;
  detail: string;
  state: "granted" | "denied" | "asks" | "unread";
  /** AI's, once allowed: its daily limit (null: none), what it spent today where that is known, and the limits there are to pick beside an amount of one's own. */
  spend?: { limit: number | null; label: string; spent?: string; choices: { limit: number | null; label: string }[] };
}
/** What the question for a daily AI limit of one's own says. */
export const customLimitText = (name: string) => `About how much ${name} can spend on AI each day, in dollars. Alto estimates the cost.`;
/** Reads them ("brief" without what AI spent, for a table), after taking one back: "off" for good, "ask" until its next use, or after setting AI's "limit", in dollars a day. Allowing one is Alto's own to ask. */
export const permissionsOf = (app: ListedApp, op: "read" | "brief" | `off=${string}` | `ask=${string}` | `limit=${number | "none"}`) =>
  keepSaid("permissions", app, (ask(`permissions:${op}:${app.key}`) as Promise<{ permissions: AppPermission[] }>).then((a) => a.permissions));

/** Something outside itself that an app uses, as the shell answers it, in no SDK type yet. */
export interface AppConnection {
  kind: "app" | "github" | "atproto" | "server" | "site";
  name: string;
  /** What it is to the app, or whose account it is. */
  detail: string;
  /** An app's: its key in the listing, and its icon. */
  key?: string;
  icon?: string;
}
export const connectionsOf = (app: ListedApp) => keepSaid("connections", app, (ask(`connections:${app.key}`) as Promise<{ connections: AppConnection[] }>).then((a) => a.connections));

/** The packages an app's build lists, as the shell answers it, in no SDK type yet. "unlisted": its build has no list. */
export const dependenciesOf = (app: ListedApp) =>
  keepSaid("dependencies", app, (ask(`dependencies:${app.key}`) as Promise<{ dependencies?: { name: string; version: string }[] }>).then((a) => a.dependencies ?? "unlisted"));

/** Has Alto check that the publisher of an app that isn't here signed it. */
const publisherOf = (app: ListedApp) => keepSaid("publisher", app, ask(`publisher:${app.key}`) as Promise<{ verified?: boolean }>);
/** Whether Alto checked that its publisher signed it, and that the publisher's name is theirs. */
export const isVerified = (app: ListedApp) => !!(app.verified || saidOf("publisher", app)?.verified);

/** Whether there is a copy of it to try: on this device, or for an app whose files are in the cloud alone, on a temporary file there (`cloud`), which only someone signed in has (`signIn`: once they are, in the words of the button that does it; true from an older Alto). */
export interface Tries {
  preview: boolean;
  cloud?: true;
  signIn?: true | string;
}
export const readTries = async (app: ListedApp) => (await ask(`sandbox:${app.key}`)) as Tries;
/** A file of an app's build: its `text`, or a small picture or font as a data: address (`image`, `font`), or none of them. */
export interface CodeFile {
  path: string;
  size: number;
  text?: string;
  image?: string;
  font?: string;
}
export const readCode = async (app: ListedApp) => ((await ask(`code:${app.key}`)) as { files: CodeFile[] }).files;

/** "add_slide" as "Add slide", and "newGame" as "New game". */
export const toolName = (t: { name: string; title?: string }) =>
  t.title ??
  t.name
    .replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)
    .replace(/[_-]+/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
/** The first sentence of what it says of itself: the rest is for agents. */
export const toolWords = (t: { description?: string }) => t.description?.replace(/`/g, "").split(/(?<=\.)\s|: |\s\(/)[0]!.replace(/\.$/, "");

/** The address of an app's DID document, where its publisher lists the keys that may sign it (packages/app-bundle/src/swbn/identity.ts reads the same one). A did:key has none: it is its key. */
export function didDocument(did: string): string | undefined {
  if (did.startsWith("did:plc:")) return `https://plc.directory/${did}`;
  if (!did.startsWith("did:web:")) return;
  const [host, ...path] = did.slice("did:web:".length).split(":");
  return `https://${[host, ...(path.length ? path : [".well-known"]), "did.json"].join("/")}`;
}
