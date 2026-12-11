import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { appos } from "@assistant-ui/appos";
import { TooltipProvider } from "appos-ui";
import { EMBED_PATH } from "@/lib/embed";
import "./index.css";

// /embed shows a conversation another page sends (embed-view.tsx) and never
// loads the recording store, so it opens no file and asks the shell nothing.
const embedded = location.pathname === EMBED_PATH;
if (!embedded) appos.setName("Riff");

const View: ComponentType = embedded ? (await import("./embed-view")).EmbedApp : (await import("./App")).default;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider>
      <View />
    </TooltipProvider>
  </StrictMode>,
);
