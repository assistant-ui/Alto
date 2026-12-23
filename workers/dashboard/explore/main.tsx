import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ds/tokens.css";
import "./ds/bundle.css";
import { Explore } from "./Explore";
import "./explore.css";
import "../../../apps/examples/gallery/diagram.css";
import "./dark.css";
import { setTheme, theme } from "./strings";
import { resumeHandoff } from "../src/lib/sign-in";

setTheme(theme(), false);
// An installed app that came back from signing in through Safari, started over here (members-only's guest Home): back to paste its code.
resumeHandoff();
// The scrollbar's width, which the page keeps as room while a dialog holds it still (explore.css html:has).
document.documentElement.style.setProperty("--scrollbar", `${innerWidth - document.documentElement.clientWidth}px`);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Explore />
  </StrictMode>,
);
