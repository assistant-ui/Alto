import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Landing } from "./Landing";
import "./landing.css";

// The installed app opens Home: an install from when Home was at /home (Dec 14-15, 2026) still starts here, as iOS keeps
// the start_url it had. Only for someone Home lets in (worker.ts landingPage): anyone else is sent back here from /.
// Reached from Home (About appOS, src/components/HeaderMenus.tsx), it has a referrer and stays.
const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const member = document.documentElement.hasAttribute("data-signed-in");
if (installed && member && !document.referrer) location.replace(`/${location.hash}`);
else {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Landing />
    </StrictMode>,
  );
}
