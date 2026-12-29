// @alto-os/shell: embed Alto apps in a website. The page is the app's shell:
// it provides services (AI, and data and actions of its own) and sets default permissions; the app runs
// unchanged, in Alto's sandbox, on its own origin.
//
//   embedApp(iframe, { src: "/apps/assistant.wbn", services: { ai: aiGateway({ url: "/api/ai" }) }, permissions: { ai: "granted" } });
//
// No React here: <AltoApp> is @alto-os/shell/react. The backend end of aiGateway
// is @alto-os/shell/server. README.md has the design and the security model.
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
export type { SpendLimit } from "../../ai/src/limits.ts";
export { AiError, type AiErrorCode, type AiErrorData } from "../../protocol/src/ai-call.ts";
export type { ColorScheme, ColorSchemePreference } from "./color-scheme.ts";
// Experimental: the person's Alto host's DBAT broker on this page, for apps' own tokens (embedApp's unstable_dbat).
export { unstable_dbatBroker, type DbatBroker, type DbatBrokerOptions } from "./dbat.ts";
// Experimental: the site's own data and actions, for the app it embeds (services.unstable_tools).
export { tool as unstable_tool, ToolError as unstable_ToolError } from "./tools.ts";
// Where an app runs for a page: its origin in the sandbox.
export { copyOrigin } from "./copies.ts";
// The rule every parent follows for an app whose DID may have dropped its keys (Alto, embeds, other shells such as nomOS).
export { checkKeys, type KeysCheck } from "./sandbox-frame.ts";
// The record checkKeys takes, and the DID read it answers with: what such a shell keeps for its copy.
export type { Trust, VerifiedIdentity } from "../../app-bundle/src/swbn/identity.ts";
