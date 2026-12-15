import { AppOSApp } from "@assistant-ui/appos-host/react";
import { echoModel } from "./echo-model";

// "prompt" without onPermissionRequest: <AppOSApp> asks the visitor itself, in a small dialog over the frame.
export default function Host() {
  return <AppOSApp src="/apps/permission-dialog.wbn" services={{ ai: echoModel }} permissions={{ ai: "prompt" }} style={{ flex: 1 }} />;
}
