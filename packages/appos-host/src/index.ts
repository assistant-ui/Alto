// appos-host: embed appOS apps in a website. The page is the app's shell:
// it provides services (AI today) and sets default permissions; the app runs
// unchanged, in appOS's sandbox, on its own origin.
//
//   <AppOSApp src="/apps/assistant.swbn" services={{ ai: aiGateway({ url: "/api/ai" }) }} permissions={{ ai: "granted" }} colorScheme={theme} />
//
// The backend end of aiGateway is appos-host/server. README.md has the
// design and the security model.
export { AppOSApp, type AppOSAppProps } from "./AppOSApp";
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
} from "./embed";
export { aiGateway, type AiGatewayOptions, type AiRequest, type AiService, type AiStreamPart } from "./ai";
export { AiError, type AiErrorCode, type AiErrorData } from "./ai-call";
export type { ColorScheme, ColorSchemePreference } from "../../../src/lib/color-scheme";
