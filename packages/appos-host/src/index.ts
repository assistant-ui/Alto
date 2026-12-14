// @assistant-ui/appos-host: embed appOS apps in a website. The page is the app's shell:
// it provides services (AI today) and sets default permissions; the app runs
// unchanged, in appOS's sandbox, on its own origin.
//
//   embedApp(iframe, { src: "/apps/assistant.swbn", services: { ai: aiGateway({ url: "/api/ai" }) }, permissions: { ai: "granted" } });
//
// No React here: <AppOSApp> is appos-host/react. The backend end of aiGateway
// is appos-host/server. README.md has the design and the security model.
export {
  DEFAULT_SANDBOX,
  EmbedError,
  embedApp,
  keepSalt,
  loadBundle,
  stageApp,
  type Capability,
  type Embed,
  type EmbedOptions,
  type EmbeddedApp,
  type KeepSaltOptions,
  type LiveOptions,
  type PermissionRequest,
  type PermissionState,
  type Permissions,
  type RemoteSrc,
  type Services,
  type StageOptions,
  type TrustStore,
} from "./embed.ts";
export { aiGateway, type AiGatewayOptions, type AiRequest, type AiService, type AiStreamPart, type SpendStore } from "./ai.ts";
export type { SpendLimit } from "../../../workers/dashboard/src/lib/ai-spend.ts";
export { AiError, type AiErrorCode, type AiErrorData } from "../../../workers/dashboard/src/lib/ai-call.ts";
export type { ColorScheme, ColorSchemePreference } from "../../../workers/dashboard/src/lib/color-scheme.ts";
// Experimental: the person's appOS host's DBAT broker on this page, for apps' own tokens (embedApp's unstable_dbat).
export { unstable_dbatBroker, type DbatBroker, type DbatBrokerOptions } from "./dbat.ts";
// Where an app runs for a page: its origin in the sandbox.
export { copyOrigin } from "./copies.ts";
// The rule every parent follows for an app whose DID may have dropped its keys (appOS, embeds, other shells such as nomOS).
export { checkKeys, type KeysCheck } from "../../../workers/dashboard/src/lib/sandbox-frame.ts";
// The record checkKeys takes, and the DID read it answers with: what such a shell keeps for its copy.
export type { Trust, VerifiedIdentity } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
