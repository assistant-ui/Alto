// The calls of alto.drafts (index.ts), which the build tools look for in an app's code (apis.ts), as agents-calls.ts
// lists alto.agents's. Nothing to import: index.ts reads it as a type, apis.ts in Node.

/** Every call of alto.drafts: index.ts fails to compile while this and alto.drafts differ. */
export const DRAFTS_CALLS = ["create", "read", "write", "open", "logs"] as const;
