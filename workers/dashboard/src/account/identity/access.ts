import { takenBack } from "../../lib/answer-limit";
import { cloudJson, readSoon } from "../../platform/cloud/request";

/** One of the person's agents in a file: what it is, where, and the file it reaches. */
export interface FileAgent {
  id: string;
  app: string;
  lw: string;
  /** The file's name. */
  file: string;
  name: string;
  /** What a CLI said it is and where it runs, when it signed in with a code. */
  device?: string;
  via: "mcp" | "cli" | "git";
  role: "owner" | "editor" | "viewer";
  resource: string;
  at: number;
  used?: number;
}

/** The Accounts page: the person's agents in files on the Alto cloud, newest first. */
export async function fileAgents(): Promise<FileAgent[]> {
  return (await readSoon<{ agents: FileAgent[] }>("/oauth/agents")).agents;
}

/** Ends one of them: its tokens are refused from the next request on, and what it has open closes. */
export async function endFileAgent(a: Pick<FileAgent, "app" | "lw" | "id">): Promise<void> {
  await takenBack("The Alto cloud", () => cloudJson("/oauth/agents", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: a.app, lw: a.lw, id: a.id }) }));
}

/** Another site's shell the person let open their apps with their account here. */
export interface AllowedShell {
  origin: string;
  at: number;
}
export const allowedShells = async (): Promise<AllowedShell[]> => (await readSoon<{ shells: AllowedShell[] }>("/shells")).shells;
/** Takes that back: the shell gets no more tokens for the person's apps, and has to ask again. */
export async function removeShell(origin: string): Promise<void> {
  await takenBack("The Alto cloud", () => cloudJson("/shells", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ origin }) }));
}

/** The provider's host a cloud file's sign-in goes to, as the cloud keeps it (its /dbcr start's `flow`), never as the app says. */
export const signInPage = async (app: string, flow: string): Promise<string> => (await cloudJson<{ host: string }>(`/sign-in-page?${new URLSearchParams({ app, flow })}`)).host;
