import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Landing } from "./Landing";
import "./landing.css";

// The installed app opens Home: an install from when Home was at / still starts here (iOS keeps the start_url it had).
// Reached from Home (About appOS, src/components/HeaderMenus.tsx), it has a referrer and stays.
const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
if (installed && !document.referrer) location.replace(`/home${location.hash}`);
else {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Landing />
    </StrictMode>,
  );
}
