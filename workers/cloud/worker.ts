// Alto cloud: runs app backends that signed bundles carry, one supervised
// instance per LiveWorker, each with its own SQLite.
//
// The worker has no public route. Two callers reach it over service bindings:
//   AppEntry    the dashboard worker, for an app's requests: /api/cloud/app/* (the backend handle, with the app's
//               token), a CLI's /api/cloud/cli/app/* (as /v1/<rest>), and a file's address (as /v1/at/…). No app
//               origin has a path to it.
//   ShellEntry  the dashboard worker, for the rest of /api/cloud/* (token minting, bundle upload, notifications,
//               the drive, relays, Mint), with the person's assistant-ui access token when signed in.
//   TownEntry   alto.town's Worker (workers/town), for what people published there: public, and it only reads (town.ts).
//
// Durable Objects (wrangler.jsonc's migrations):
//   AppRunner       the supervisor of one instance; the app's class runs inside it as a facet (Worker Loader +
//                   ctx.facets) with its own SQLite
//   AppStore        one per app DID: verified bundles by hash, LiveWorker quotas
//   KeyStore        one: the platform key that signs app tokens
//   Inbox           one per user: notifications apps sent them, the apps they have files of, their profile
//   Drive           one per user: their folders, and the name and folder of each file they own (drive/tree.ts)
//   Directory       one: handles, each person's unique name here, and their latest sign-in's membership, email
//                   included, for members-only checks (handles.ts); the Discord gate's links (discord.ts); what admins
//                   changed for others (admin-changes.ts)
//   Workspace       one per user: their webhook relays' count, which files they let an agent into, their agent
//                   sessions and Agentbase hosts, and which app holds each of their OS roles (roles.ts)
//   AiAccount       one per user: their AI key (encrypted) and each app's spend limit (ai/account.ts)
//   GithubAccount   one per user: their connections (ConnectionsAccount, connections/account.ts)
//   LiveFile        one per live file: no owner, the link is the key; text + live sync (livefile.ts)
//   FileQuota       one per client IP and kind: how many live files, or drafts without an account, it made lately (livefile.ts)
//   Guest           one per browser with drafts and no account: which they are, and their end (guest.ts)
//   GuestCount      one: how many of those drafts there are (guest.ts)
//   HookRelay       one per webhook relay: deliveries waiting for a personal host (relay.ts)
//   SignInRenewals  one: sign-in renewals in flight, and installed apps' sign-in hand-offs (renewals.ts)
//   OAuthClients    one: registered OAuth clients and their rate limits (oauth/clients.ts)
//   MintStore       one per Mint store (mint.ts)
//   AgentSession    one per agent session: its agents' grants, its open files and its lane (agent-session.ts)
//   AgentbaseHost   one per Agentbase host, a person's machine that runs agents for them: its socket and its
//                   sessions' state (agentbase.ts)
//   AgentTrace      one per agent session on an Agentbase host: its agent's log as raw chunks (agentbase.ts)

import { OAuthClients } from "./identity/oauth/clients";
import { FileQuota, LiveFile } from "./files/live/livefile";
import { liveSessions } from "./agents/sessions/agentbase";
import { HookRelay } from "./agents/relay/relay";
import { SignInRenewals } from "./integrations/renewals";
import { AiAccount } from "./ai/account";
import { MintStore } from "./apps/publishing/mint";
import { ConnectionsAccount } from "./integrations/connections/account";
import { settleAdminChanges } from "./identity/accounts/admin-changes";
import { AllStorage, amount } from "./files/storage/person-storage";
import { log } from "./platform/log";
import type { Env } from "./platform/config";

export { Tail, InstanceApi, FacetAttach } from "./runtime/runner/entrypoints";
export { Gateway } from "./runtime/network/gateway";
export { Workspace } from "./identity/accounts/workspace";
export { Directory } from "./identity/accounts/directory";
export { Drive } from "./files/drive/owner";
export { KeyStore } from "./identity/keys";
export { Inbox } from "./files/sharing/inbox";

// The person's connections. Bound under the name it began with: renaming a Durable Object class is a migration of
// every person's account (wrangler's renamed_classes), which is Simon's to run.
export { ConnectionsAccount as GithubAccount };
export { AppRunner } from "./runtime/runner/app-runner";
export { LiveFile, FileQuota, AiAccount, HookRelay, SignInRenewals, OAuthClients, MintStore };
export { DbatStore } from "./identity/auth/dbat";
export { Guest, GuestCount } from "./files/guests/guest";
export { AgentSession } from "./agents/sessions/agent-session";
export { AgentbaseHost, AgentTrace } from "./agents/sessions/agentbase";
export { DidMoves } from "./identity/did/did-moves";
export { RecoveryLog } from "./identity/recovery/recovery-log";
export { RestoreEntry } from "./identity/recovery/restore";

/** People whose ended sessions one run of sweepSessions looks for. */
const SWEEP_PEOPLE = 25;
/**
 * Once over everyone, SWEEP_PEOPLE an hour: the agent sessions that ended before ending moved them to Trash (Dec 24,
 * 2026) go there, for 30 days from then, instead of waiting for their person to open the Agents page. It deletes none.
 * Remove it, and Directory sweep and swept, on Jan 12, 2027.
 */
async function sweepSessions(exports: any): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const people: string[] | null = await dir.sweep(SWEEP_PEOPLE);
  if (!people) return;
  let failed = 0;
  for (const user of people) {
    try {
      const { sessions, unread } = await liveSessions(exports, user);
      if (unread.length || sessions.some((s) => "unread" in s)) failed++;
    } catch {
      // The next person still gets their turn; what is left of this one's goes when their list is read.
      failed++;
    }
  }
  await dir.swept(people.at(-1) ?? null);
  log(failed ? "session-sweep-failed" : "retention", { what: "agent-sessions", people: people.length, ...(failed ? { failed } : {}) });
}

/** Everyone's storage once an hour (person-storage.ts): a line, an error line when it grew fast, and a first count of whoever has none. */
async function storageHour(exports: any): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const { fast, ...now }: ReturnType<AllStorage["hour"]> = await dir.storageHour();
  log("storage-total", now);
  if (fast) console.error(JSON.stringify({ src: "alto-cloud", event: "storage-all-error", message: `Everyone's storage together grew unusually fast in 24 hours (${amount(now.grew)} more: ${amount(now.files)} of files and ${amount(now.builds)} of builds of ${now.people} people now)` }));
  for (const user of (await dir.storageUncounted(200)) as string[]) await exports.Workspace.getByName(user).countStorage(user).catch(() => {});
}

export { AppStore } from "./apps/store/app-store";
export { AppEntry } from "./app-entry";
export { ShellEntry } from "./shell-entry";
export { TownEntry } from "./town";
export { Operator } from "./identity/accounts/operator";

export default {
  fetch(): Response {
    // No public route: the cloud is reached only through service bindings.
    return new Response("Not found\n", { status: 404 });
  },
  /**
   * The cloud's cleanup (wrangler.jsonc triggers): OAuth client registrations no consent page has used for 90 days
   * go, what the Discord gate no longer needs, and the records of accounts deleted 6 months ago. And what an admin's change
   * still needs, when it was cut off.
   */
  async scheduled(_event: unknown, _env: Env, ctx: { exports: any }): Promise<void> {
    const r = await ctx.exports.OAuthClients.getByName("dcr").sweep();
    log("retention", { what: "oauth-registrations", ...r });
    await ctx.exports.Directory.getByName("all").discordSweep();
    await sweepSessions(ctx.exports);
    await storageHour(ctx.exports);
    log("retention", { what: "closings", ...(await ctx.exports.Directory.getByName("all").closingsForget()) });
    // Last: a Directory from before it, for minutes after a deploy, throws, and the rest is done by then.
    await settleAdminChanges(ctx.exports);
  },
};
