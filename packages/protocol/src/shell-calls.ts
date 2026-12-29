// The calls on an app's backend that only Alto's shell makes, never an app (Home's Delete, Restore, Trash, Fork and Export data, sharing,
// opening a file to the web, its agents and room, the build it runs): the shell refuses them from an app's handle (workers/dashboard/src/runtime/backend/requests.ts),
// and the cloud refuses them from an app's own DBAT token (workers/cloud/app-entry.ts). `path` is the backend path
// ("/actor/<id>/_delete"), with or without its query.
export const shellOnlyCall = (path: string, method: string) =>
  // The build the shell runs, whose alto.network the person allowed (workers/cloud/runtime/network/server-network.ts).
  /^\/network(?:[/?]|$)/.test(path) ||
  // The person's yes to the app knowing who they are (workers/cloud/identity/accounts/people.ts).
  /^\/agree(?:[/?]|$)/.test(path) ||
  // _people names people by their account's id and handle, which no app hears (workers/cloud/identity/accounts/people.ts): it has _profiles.
  /^\/trash(?:[/?]|$)|^\/actor\/[^/?]+\/_(?:delete|restore|purge|openweb|agents|people|storage|links|invite|invitation|join|fork|export|blank)(?:[/?]|$)/.test(path) ||
  // Who is on a file the app may read, and the owner's app may take someone off it (liveWorkers.revoke): only adding
  // someone or changing a role is the Share sheet's.
  (/^\/actor\/[^/?]+\/_members(?:[/?]|$)/.test(path) && method !== "GET" && method !== "DELETE");
