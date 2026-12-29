// The file an app by itself was last on (main.tsx), so that it opens on it at once: for one person at a time, gone with their sign-in.
import { accountNow } from "../account/session";
import { personStore } from "../lib/person-here";
import type { MiniApp } from "./apps";

const last = personStore<Readonly<Record<string, string>>>("alto:mini-last", (kept) => (kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Record<string, string>) : undefined));

export const lastFile = (app: MiniApp): string | undefined => {
  const id = last.read()?.[app.path];
  return typeof id === "string" ? id : undefined;
};
/** Keeps `id` as `owner`'s, whose file it is: only while they are the one signed in. */
export function keepLast(app: MiniApp, owner: string | undefined, id: string | undefined): void {
  const account = accountNow();
  if (account.status !== "signed-in" || account.user.id !== owner) return;
  const { [app.path]: _, ...rest } = last.read() ?? {};
  last.keep(account.user.id, id ? { ...rest, [app.path]: id } : rest);
}
