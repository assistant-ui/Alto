import { AltoApp } from "@alto-os/shell/react";
import { echoModel } from "./echo-model";

// services answers the app's capability calls; permissions answers "may it?" without asking the visitor.
export default function Host() {
  return <AltoApp src="/apps/ai.wbn" services={{ ai: echoModel }} permissions={{ ai: "granted" }} style={{ flex: 1 }} />;
}
