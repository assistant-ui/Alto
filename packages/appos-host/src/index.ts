// @assistant-ui/appos: embed appOS apps in a website. The page is the app's shell:
// it provides services (AI today) and sets default permissions; the app runs
// unchanged, in appOS's sandbox, on its own origin.
//
//   <AppOSApp src="/apps/assistant.swbn" services={{ ai: aiGateway({ url: "/api/ai" }) }} permissions={{ ai: "granted" }} spendLimit={5} colorScheme={theme} />
//
// The backend end of aiGateway is @assistant-ui/appos/server. README.md has the
// design and the security model.
export { AppOSApp, type AppOSAppProps } from "./AppOSApp.tsx";
export {
  DEFAULT_SANDBOX,
  EmbedError,
  embedApp,
  loadBundle,
  type Capability,
  type Embed,
  type EmbedOptions,
  type EmbeddedApp,
  type LiveOptions,
  type PermissionRequest,
  type PermissionState,
  type Permissions,
  type Services,
} from "./embed.ts";
export { aiGateway, type AiGatewayOptions, type AiRequest, type AiService, type AiStreamPart, type SpendStore } from "./ai.ts";
export type { SpendLimit } from "../../../src/lib/ai-spend.ts";
export { AiError, type AiErrorCode, type AiErrorData } from "./ai-call.ts";
export type { ColorScheme, ColorSchemePreference } from "../../../src/lib/color-scheme.ts";
