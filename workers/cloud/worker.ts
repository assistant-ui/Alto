// Alto cloud: runs app backends that signed bundles carry, one supervised
// instance per LiveWorker, each with its own SQLite.
//
// The dashboard and alto.town use service bindings. The Worker has no public route.
//   AppEntry    the dashboard worker, for an app's requests: /api/cloud/app/* (the backend handle, with the app's
//               token), a CLI's /api/cloud/cli/app/* (as /v1/<rest>), and a file's address (as /v1/at/…). No app
//               origin has a path to it.
//   ShellEntry  the dashboard worker, for the rest of /api/cloud/* (token minting, bundle upload, notifications,
//               the drive, relays, Mint), with the person's assistant-ui access token when signed in.
//   TownEntry   alto.town's Worker reads only what people published there.

import type { CloudExports } from "./platform/rpc";
export { OAuthClients } from "./identity/oauth/clients";
// One quota per client IP and kind. Each live file has its own object, with the link as its key.
export { FileQuota, LiveFile } from "./files/live/livefile";
import { liveSessions } from "./agents/sessions/agentbase";
// One queue per webhook relay for deliveries waiting for a personal host.
export { HookRelay } from "./agents/relay/relay";
export { SignInRenewals } from "./integrations/renewals";
export { AiAccount } from "./ai/account";
export { MintStore } from "./apps/publishing/mint-store";
// The person's connections. Bound under the name it began with: renaming a Durable Object class is a migration of
// every person's account (wrangler's renamed_classes), which is Simon's to run.
export { ConnectionsAccount as GithubAccount } from "./integrations/connections/account";
import { settleAdminChanges } from "./identity/accounts/admin-changes";
import { amount } from "./files/storage/person-storage";
import { log } from "./platform/log";
import type { Env } from "./platform/config";

export { Tail, InstanceApi, FacetAttach } from "./runtime/runner/entrypoints";
export { Gateway } from "./runtime/network/gateway";
// Each person's sessions, Agentbase hosts, files shared with agents and OS roles.
export { Workspace } from "./identity/accounts/workspace";
// One directory of handles, memberships and admin changes.
export { Directory } from "./identity/accounts/directory";
// Each person's folders and the names and locations of their files.
export { Drive } from "./files/drive/owner";
export { KeyStore } from "./identity/keys";
export { Inbox } from "./files/sharing/inbox";

// One supervisor per LiveWorker. The app runs as a facet with its own SQLite.
export { AppRunner } from "./runtime/runner/app-runner";
export { DbatStore } from "./identity/auth/dbat";
// One draft holder per browser and one count across browsers.
export { Guest, GuestCount } from "./files/guests/guest";
export { AgentSession } from "./agents/sessions/agent-session";
// Each host keeps its sessions. Each session has a separate log of raw chunks.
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
async function sweepSessions(exports: CloudExports): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const people = await dir.sweep(SWEEP_PEOPLE);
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
async function storageHour(exports: CloudExports): Promise<void> {
  const dir = exports.Directory.getByName("all");
  const { fast, ...now } = await dir.storageHour();
  log("storage-total", now);
  if (fast) console.error(JSON.stringify({ src: "alto-cloud", event: "storage-all-error", message: `Everyone's storage together grew unusually fast in 24 hours (${amount(now.grew)} more: ${amount(now.files)} of files and ${amount(now.builds)} of builds of ${now.people} people now)` }));
  for (const user of (await dir.storageUncounted(200)) as string[]) await exports.Workspace.getByName(user).countStorage(user).catch(() => {});
}

// One store of verified bundles and LiveWorker quotas per app DID.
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
  async scheduled(_event: unknown, _env: Env, ctx: { exports: CloudExports }): Promise<void> {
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
