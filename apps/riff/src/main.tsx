import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { appos } from "appos-client";
import { TooltipProvider } from "@/components/ui/tooltip";
import App from "./App";
import "./index.css";

appos.setName("Riff");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
