import { bindings, defineConfig, exports, triggers } from "cf/config";

// Production uses tagged migrations. Derive the local Durable Object classes from the same history.
export const migrations = [
  { tag: "v1", new_sqlite_classes: ["AppRunner", "AppStore", "KeyStore", "Inbox"] },
  { tag: "v2", new_sqlite_classes: ["ShareRoom"] },
  { tag: "v3", new_sqlite_classes: ["LiveFile", "FileQuota"] },
  { tag: "v4", new_sqlite_classes: ["AiAccount"] },
  { tag: "v5", new_sqlite_classes: ["HookRelay"] },
  { tag: "v6", new_sqlite_classes: ["SignInRenewals"] },
  { tag: "v7", new_sqlite_classes: ["Drive", "Directory"] },
  { tag: "v8", new_sqlite_classes: ["OAuthClients"] },
  { tag: "v9", new_sqlite_classes: ["Workspace"] },
  { tag: "v10", new_sqlite_classes: ["GithubAccount"] },
  { tag: "v11", new_sqlite_classes: ["MintStore"] },
  { tag: "v12", deleted_classes: ["ShareRoom"] },
  { tag: "v13", new_sqlite_classes: ["DbatStore"] },
  { tag: "v14", new_sqlite_classes: ["AgentSession"] },
  { tag: "v15", new_sqlite_classes: ["DidMoves"] },
  { tag: "v16", new_sqlite_classes: ["AgentbaseHost", "AgentTrace"] },
  { tag: "v17", new_sqlite_classes: ["RecoveryLog"] },
  { tag: "v18", new_sqlite_classes: ["Guest", "GuestCount"] },
  { tag: "v19", new_sqlite_classes: ["HookQueue"] },
];

const objects: Record<string, ReturnType<typeof exports.durableObject>> = {};
for (const step of migrations) {
  for (const name of step.new_sqlite_classes ?? []) objects[name] = exports.durableObject({ storage: "sqlite" });
  for (const name of step.deleted_classes ?? []) objects[name] = exports.durableObject({ state: "deleted" });
}

// The dashboard reaches the cloud only through service bindings. The Worker name owns the existing object namespaces.
export default defineConfig({
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "5c52327048f352f85fb041947c406ab4",
  worker: {
    name: "appos-cloud",
    compatibilityDate: "2026-12-01",
    entrypoint: "worker.ts",
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true, headSamplingRate: 1 },
    triggers: [triggers.scheduled({ schedule: "23 * * * *" }), triggers.scheduled({ schedule: "*/3 * * * *" })],
    env: {
      AUI_ISSUER: bindings.text("https://accounts.assistant-ui.com"),
      AUI_AUDIENCE: bindings.text("https://appos.assistant-ui.workers.dev https://alto-os.com"),
      ACCOUNTS_CLIENT_ID: bindings.text("appos-cloud-oidc"),
      // The first origin stays first. It is used to construct permanent links and sign-in callbacks.
      ALTO_SHELL_ORIGINS: bindings.text("https://appos.assistant-ui.workers.dev https://alto-os.com"),
      MINT_APP: bindings.text("did:web:appos.assistant-ui.workers.dev:apps:mint"),
      ALTO_DISCORD_CLIENT_ID: bindings.text("1585694217852952608"),
      // One account ID and public passkey per entry. An empty list grants no access.
      ALTO_ADMINS: bindings.text("user_31w07xSNqIuxsgMVHRXsWLrb87m=VjbRAFEeT5KbXjqQqM86CA.BP1m-JpzEKZat4l_w_1qfjwn1sPrn7KMYE1i8L09kELa29Lvg3B9AhCxIwSCZssMHEkqRff1EpOuJ7ejyelpSdU"),
      ALTO_GUEST_DRAFTS: bindings.text("1"),
      ALTO_HAND_OVER: bindings.text("1"),
      // Account IDs separated by spaces, or * for everyone. Keep ALTO_ASSISTANT_FILES a secret.
      ALTO_HOST_OWNERS: bindings.text("user_31w07xSNqIuxsgMVHRXsWLrb87m EKf4X5IT1NL0w7HDUuMelLRTdW91XgPZ"),
      ALTO_ASSISTANT_HOSTS: bindings.text("user_31w07xSNqIuxsgMVHRXsWLrb87m"),
      // Only BUNDLES has a public custom domain. BLOBS holds private files.
      BLOBS: bindings.r2({ name: "appos-blobs" }),
      BUNDLES: bindings.r2({ name: "appos-bundles" }),
      ACCOUNTS_KEYS: bindings.kv({ id: "2746a7731a07425d84800ecc1a83d1e6" }),
      ACCOUNTS_OIDC: bindings.oidcToken({ audience: "https://accounts.assistant-ui.com" }),
      // Store folders are read through the dashboard, never publicly.
      STORE_FILES: bindings.worker({ worker: "appos", exportName: "StoreFiles" }),
      VERSION: bindings.versionMetadata(),
      TIMINGS_LIMIT: bindings.rateLimit({ namespace: "4170205", simple: { limit: 30, period: 60 } }),
      LINKS_LIMIT: bindings.rateLimit({ namespace: "4170206", simple: { limit: 120, period: 60 } }),
      HANDLES_LIMIT: bindings.rateLimit({ namespace: "4170210", simple: { limit: 60, period: 60 } }),
      GUEST_LIMIT: bindings.rateLimit({ namespace: "4170207", simple: { limit: 3000, period: 60 } }),
      GUEST_SHELL_LIMIT: bindings.rateLimit({ namespace: "4170208", simple: { limit: 120, period: 60 } }),
      GUEST_NEW_LIMIT: bindings.rateLimit({ namespace: "4170209", simple: { limit: 150, period: 60 } }),
      LOADER: bindings.workerLoader(),
    },
    exports: objects,
  },
});
