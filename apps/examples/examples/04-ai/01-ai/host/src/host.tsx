import { AppOSApp } from "@assistant-ui/appos-host/react";
import { echoModel } from "./echo-model";

// services answers the app's capability calls; permissions answers "may it?" without asking the visitor.
export default function Host() {
  return <AppOSApp src="/apps/ai.wbn" services={{ ai: echoModel }} permissions={{ ai: "granted" }} style={{ flex: 1 }} />;
}
