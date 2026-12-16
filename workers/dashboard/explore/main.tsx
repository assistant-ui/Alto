import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Explore } from "./Explore";
import "./explore.css";
import "./dark.css";
import { setTheme, theme } from "./strings";

setTheme(theme(), false);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Explore />
  </StrictMode>,
);
