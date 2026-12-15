// appos-host/react: <AppOSApp>, embedApp as a React component. Its own entry, so a
// site without React imports embedApp and loadBundle from "@assistant-ui/appos-host"
// with no React in what that entry loads (react is an optional peer).
//
//   import { AppOSApp } from "@assistant-ui/appos-host/react";
//   <AppOSApp src="/apps/assistant.swbn" services={{ ai: aiGateway({ url: "/api/ai" }) }} permissions={{ ai: "granted" }} />
export { AppOSApp, type AppOSAppProps } from "./AppOSApp.tsx";
