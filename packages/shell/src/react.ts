// @alto-os/shell/react: <AltoApp>, embedApp as a React component. Its own entry, so a
// site without React imports embedApp and loadBundle from "@alto-os/shell"
// with no React in what that entry loads (react is an optional peer).
//
//   import { AltoApp } from "@alto-os/shell/react";
//   <AltoApp src="/apps/assistant.wbn" services={{ ai: aiGateway({ url: "/api/ai" }) }} permissions={{ ai: "granted" }} />
export { AltoApp, type AltoAppProps } from "./alto-app.tsx";
